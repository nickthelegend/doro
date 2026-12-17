// The browser-node path end to end, in a real (headless) Chromium against the hosted app:
// a Fiber node (fnn 0.10.1, WASM) in the tab → faucet → its own channel to bottle → buys a seat →
// the preimage comes from that node's get_payment → the ticket QR → the door verifier admits it once →
// the door PWA (in a second tab) decodes a photo of the QR on screen with its QR library: ADMIT, then already used.
//
// Pages are awaited to DOMContentLoaded: the 7 MB (brotli) node chunk can take 5–50 s on a slow link and is waited for explicitly.
// The node lives in a persistent browser profile (.e2e-profile/, gitignored), so the ~2.5 min setup
// (faucet + channel) happens on the first run only; later runs reuse the same node and channel.
//
//   pnpm e2e:browser
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Page } from 'playwright-core';
import { decodePresentation, paymentHashOf, verifyAtDoor, verifyManifest, type SignedManifest, type UsedEntry } from '../packages/core/src/index.ts';

const API = (process.env.DORO_API ?? 'https://doro.201-18-198-162.sslip.io').replace(/\/$/, '');
const WEB = (process.env.DORO_WEB ?? 'https://doro-fiber.vercel.app').replace(/\/$/, '');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const profile = join(root, '.e2e-profile');
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const log = (...a: unknown[]) => console.log(new Date().toISOString().slice(11, 23), ...a);

function chromePath(): string | undefined {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const base = join(homedir(), 'Library/Caches/ms-playwright');
  if (!existsSync(base)) return undefined;
  for (const d of readdirSync(base).filter((x) => /^chromium-\d+$/.test(x)).sort().reverse()) {
    const p = join(base, d, 'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing');
    if (existsSync(p)) return p;
  }
  return undefined;
}

async function api<T>(path: string, body?: unknown): Promise<T> {
  const r = await fetch(API + path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : undefined);
  const j = await r.json();
  if (!r.ok) throw new Error(`${path}: ${(j as { error?: string }).error}`);
  return j as T;
}

type WalletSummary = { pubkey: string; channelReady?: boolean; channelId?: string; fundingTx?: string; localCkb?: number };
const walletOf = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('doro.wallet') ?? 'null') as WalletSummary | null);

async function ensureNode(page: Page) {
  await page.goto(`${WEB}/wallet`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  const before = await walletOf(page);
  if (before?.channelReady) {
    log('reusing the node in this profile', before.pubkey.slice(0, 12), 'channel', before.channelId?.slice(0, 12));
    return { reused: true, setupMs: 0, wallet: before };
  }
  const t0 = Date.now();
  const clicked = new Set<string>();
  const buttons = ['Start my node', 'Get 10,000 testnet CKB from the faucet', 'Open a 600 CKB channel'];
  while (Date.now() - t0 < 8 * 60_000) {
    const w = await walletOf(page);
    if (w?.channelReady) {
      log(`node set up in ${((Date.now() - t0) / 1000).toFixed(0)} s`, w.pubkey.slice(0, 12), 'funding tx', w.fundingTx);
      return { reused: false, setupMs: Date.now() - t0, wallet: w };
    }
    const err = page.locator('.error');
    if (await err.count()) throw new Error(`wallet setup: ${(await err.first().innerText()).trim()}`);
    for (const name of buttons) {
      if (clicked.has(name)) continue;
      const b = page.getByRole('button', { name, exact: true });
      if ((await b.count()) && (await b.isEnabled())) {
        log('click', name);
        await b.click();
        clicked.add(name);
      }
    }
    await page.waitForTimeout(2000);
  }
  throw new Error('browser node setup did not reach ChannelReady in 8 min');
}

async function main() {
  const health = await api<{ organiserKey: { pub: string } }>('/api/health');
  const ev = await api<{ event: { id: string; name: string; gates: string[] }; doorToken: string }>('/api/events', {
    name: `e2e browser ${stamp.slice(11, 19)}`,
    date: new Date(Date.now() + 7200_000).toISOString(),
    venue: 'a browser tab',
    seats: 2,
    priceCkb: 5,
    gates: ['A'],
  });
  log('event', ev.event.id);

  mkdirSync(profile, { recursive: true });
  const ctx = await chromium.launchPersistentContext(profile, { executablePath: chromePath(), headless: true, viewport: { width: 1200, height: 900 } });
  const errors: string[] = [];
  try {
    const page = ctx.pages()[0] ?? (await ctx.newPage());
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text().replace(/%c/g, '').slice(0, 300));
    });
    const node = await ensureNode(page);

    await page.goto(`${WEB}/e/${ev.event.id}`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    const isolated = await page.evaluate(() => crossOriginIsolated);
    if (!isolated) throw new Error('event page is not cross-origin isolated (COOP/COEP missing)');
    await page.getByRole('button', { name: /^Buy seat/ }).click();
    const payBtn = page.getByRole('button', { name: /from my browser node$/ });
    await payBtn.waitFor({ timeout: 15_000 });
    const tClick = Date.now();
    await payBtn.click();
    const done = page.getByText('s from pay to ticket');
    const failed = page.locator('.error');
    await Promise.race([done.waitFor({ timeout: 150_000 }), failed.waitFor({ timeout: 150_000 })]);
    if (await failed.count()) throw new Error(`browser node payment: ${(await failed.first().innerText()).trim()}`);
    const clickToTicketMs = Date.now() - tClick;
    const card = (await page.locator('.card', { has: page.getByText('s from pay to ticket') }).first().innerText()).replace(/\s+/g, ' ');
    log('ticket on the page:', card.slice(0, 200));

    // the organiser's watcher polls its node every 700 ms and the tab posts its receipt after showing the ticket
    type Sale = { seat: number; status: string; paymentHash: string; payerKind: string | null; feeCkb: number | null; latencyMs: number | null };
    let sale: Sale | undefined;
    for (let i = 0; i < 40 && !(sale?.status === 'paid' && sale.payerKind); i++) {
      if (i) await new Promise((r) => setTimeout(r, 500));
      sale = (await api<{ sales: Sale[] }>(`/api/events/${ev.event.id}/sales`)).sales.find((x) => x.status === 'paid');
    }
    if (!sale) throw new Error('organiser does not see a paid seat after 20 s');
    if (sale.payerKind !== 'browser') throw new Error(`paid seat payer is ${sale.payerKind}, expected browser`);
    log('organiser sees seat', sale.seat, 'paid', sale.paymentHash, `${sale.latencyMs} ms`, `fee ${sale.feeCkb} CKB`);

    await page.goto(`${WEB}/t`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    await page.locator('.ticket .qr').first().waitFor({ timeout: 15_000 });
    const tab = page.getByRole('button', { name: `${ev.event.name} · seat ${sale.seat}` });
    if (await tab.count()) await tab.click(); // the picker only shows when the phone holds more than one ticket
    const qr = await page.locator('.ticket .qr').getAttribute('data-code');
    if (!qr) throw new Error('no ticket QR on /t');
    const pres = decodePresentation(qr);
    if (pres.eventId !== ev.event.id) throw new Error(`/t shows a ticket for ${pres.eventId}, expected ${ev.event.id}`);
    if (paymentHashOf(pres.preimage) !== sale.paymentHash) throw new Error('ticket preimage does not hash to the paid payment hash');

    const manifest = await api<SignedManifest>(`/api/events/${ev.event.id}/manifest`);
    const mv = verifyManifest(manifest, health.organiserKey.pub);
    if (!mv.ok) throw new Error(`manifest: ${mv.reason}`);
    const used: UsedEntry[] = [];
    const d1 = verifyAtDoor({ manifest, gate: 'A', qr, now: Date.now(), used });
    if (!d1.admit) throw new Error(`door refused the browser-node ticket: ${d1.code} ${d1.reason}`);
    used.push({ paymentHash: d1.paymentHash!, seat: d1.seat!, gate: 'A', at: Date.now() });
    const d2 = verifyAtDoor({ manifest, gate: 'A', qr, now: Date.now(), used });
    if (d2.code !== 'already_used') throw new Error(`re-scan gave ${d2.code}`);
    log('door verifier: admit, then re-scan refused (already_used)');

    // the door PWA itself, decoding a picture of the ticket on screen ("Scan a photo", same qr-scanner as the camera path)
    const tmp = mkdtempSync(join(tmpdir(), 'doro-qr-'));
    const doorPage = await ctx.newPage();
    const photoVerdicts: string[] = [];
    // a door phone from an earlier run may still hold unsynced scans for another event: it asks before replacing them
    doorPage.on('dialog', (d) => void d.accept());
    try {
      await doorPage.goto(`${WEB}/door#load=${encodeURIComponent(API)}&e=${ev.event.id}&k=${health.organiserKey.pub}&t=${ev.doorToken}&g=A`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
      await doorPage.getByText('Manifest loaded and verified').waitFor({ timeout: 20_000 });
      for (const name of ['first', 'again']) {
        await page.bringToFront();
        const png = join(tmp, `${name}.png`);
        await page.locator('.ticket .qr').first().screenshot({ path: png });
        await doorPage.bringToFront();
        const details = doorPage.locator('details');
        if (!(await details.evaluate((d) => (d as HTMLDetailsElement).open))) await doorPage.locator('details summary').click();
        await doorPage.locator('input[type=file]').setInputFiles(png);
        const v = doorPage.locator('.verdict');
        await v.waitFor({ timeout: 10_000 });
        photoVerdicts.push((await v.innerText()).replace(/\s+/g, ' '));
        await v.click();
      }
      await doorPage.getByRole('button', { name: /^Sync/ }).click();
      await doorPage.getByText(/Synced \d+ scans/).waitFor({ timeout: 10_000 });
    } finally {
      rmSync(tmp, { recursive: true, force: true }); // the PNGs hold a live ticket secret
      await doorPage.close();
    }
    if (!photoVerdicts[0]?.startsWith('ADMIT')) throw new Error(`door PWA on a photo of the QR: ${photoVerdicts[0]}`);
    if (!/Already used/.test(photoVerdicts[1] ?? '')) throw new Error(`door PWA on the second photo: ${photoVerdicts[1]}`);
    log('door PWA from a photo of the screen:', photoVerdicts.join(' | '));
    const doorLog = await api<{ admitted: number; refused: number }>(`/api/events/${ev.event.id}/door-log`);
    if (doorLog.admitted !== 1 || doorLog.refused !== 1) throw new Error(`door log after sync: ${doorLog.admitted} admitted, ${doorLog.refused} refused`);
    log('door synced: organiser sees 1 admitted, 1 refused');

    const out = {
      at: new Date().toISOString(),
      pass: true,
      web: WEB,
      api: API,
      event: ev.event.id,
      browserNode: { pubkey: node.wallet.pubkey, channelId: node.wallet.channelId, fundingTx: node.wallet.fundingTx, reused: node.reused, setupMs: node.setupMs },
      payment: {
        paymentHash: sale.paymentHash,
        seat: sale.seat,
        payerKind: sale.payerKind,
        feeCkb: sale.feeCkb,
        nodeSendToSuccessMs: sale.latencyMs,
        clickToTicketMs,
        route: /trampoline/.test(card) ? 'browser node → bottle (trampoline) → doro-organiser' : 'browser node → bottle → doro-organiser',
        preimageFromBrowserNodeMatchesHash: true,
      },
      door: { first: d1.code, rescan: d2.code, pwaPhotoScan: photoVerdicts },
    };
    const file = join(root, 'runs', `e2e-browser-${stamp}.json`);
    writeFileSync(file, JSON.stringify(out, null, 2) + '\n');
    log('E2E BROWSER NODE PASS', file.replace(root + '/', ''));
  } catch (e) {
    console.error('E2E BROWSER NODE FAIL', (e as Error).message);
    if (errors.length) console.error('last page errors:\n ', errors.slice(-6).join('\n  '));
    writeFileSync(join(root, 'runs', `e2e-browser-${stamp}.json`), JSON.stringify({ at: new Date().toISOString(), pass: false, error: (e as Error).message }, null, 2) + '\n');
    process.exitCode = 1;
  } finally {
    await ctx.close();
  }
}

void main();
