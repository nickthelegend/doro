// The door with the network OFF, in a real browser, against the hosted PWA:
// load the manifest while online → cut the network → reload /door (served by the service worker) →
// a seat is bought over Fiber after the door went offline → the offline door admits it, refuses the
// re-scan and a stale code → network back → sync → the organiser's door log shows the admit.
//
//   pnpm tsx scripts/door-offline.ts        (uses the Playwright Chromium in ~/Library/Caches/ms-playwright)
import { webcrypto } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { compressP256, fromHex, paymentHashOf, present } from '../packages/core/src/index.ts';

const API = (process.env.DORO_API ?? 'https://doro.201-18-198-162.sslip.io').replace(/\/$/, '');
const WEB = (process.env.DORO_WEB ?? 'https://doro-fiber.vercel.app').replace(/\/$/, '');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const shots = join(root, 'runs', `door-offline-${stamp}`);
mkdirSync(shots, { recursive: true });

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

const steps: { step: string; ok: boolean; detail?: string; ms?: number }[] = [];
const ok = (step: string, cond: boolean, detail?: string) => {
  steps.push({ step, ok: cond, detail });
  console.log(cond ? 'PASS' : 'FAIL', step, detail ?? '');
  if (!cond) throw new Error(`failed: ${step} ${detail ?? ''}`);
};

async function main() {
  const health = await api<{ organiserKey: { pub: string } }>('/api/health');
  const ev = await api<{ event: { id: string; name: string }; doorToken: string }>('/api/events', {
    name: `e2e door offline ${stamp.slice(11, 19)}`,
    date: new Date(Date.now() + 7200_000).toISOString(),
    venue: 'airplane mode',
    seats: 2,
    priceCkb: 5,
    gates: ['A'],
  });
  const loadLink = `${WEB}/door#load=${encodeURIComponent(API)}&e=${ev.event.id}&k=${health.organiserKey.pub}&t=${ev.doorToken}&g=A`;

  const browser = await chromium.launch({ executablePath: chromePath(), headless: true });
  const context = await browser.newContext({ viewport: { width: 430, height: 900 } });
  const page = await context.newPage();
  try {
    await page.goto(loadLink);
    await page.getByText('Manifest loaded and verified').waitFor({ timeout: 20_000 });
    ok('door loads and verifies the signed manifest while online', true, ev.event.id);
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
    await page.reload();
    const controlled = await page.evaluate(() => !!navigator.serviceWorker.controller);
    ok('service worker controls /door', controlled);
    await page.screenshot({ path: join(shots, '1-online-loaded.png') });

    await context.setOffline(true);
    await page.reload();
    await page.getByText(ev.event.name).first().waitFor({ timeout: 10_000 });
    const onlineFlag = await page.evaluate(() => navigator.onLine);
    ok('with the network off, /door reloads from the service worker with the manifest', !onlineFlag, `navigator.onLine=${onlineFlag}`);
    await page.screenshot({ path: join(shots, '2-offline-reloaded.png') });

    // A guest buys a seat now, after the door went offline (the API and Fiber are reached from this script, not the door).
    const kp = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
    const pub = compressP256(new Uint8Array(await webcrypto.subtle.exportKey('raw', kp.publicKey)));
    const sign = async (m: Uint8Array<ArrayBuffer>) => new Uint8Array(await webcrypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, kp.privateKey, m));
    const res = await api<{ seat: number; gate: string; paymentHash: string; organiserSig: string }>(`/api/events/${ev.event.id}/reserve`, { buyerPub: pub });
    const paid = await api<{ preimage: string; latencyMs: number; feeShannons: string }>('/api/demo-pay', { paymentHash: res.paymentHash });
    const preimage = fromHex(paid.preimage);
    ok('seat paid over Fiber after the door went offline', paymentHashOf(preimage) === res.paymentHash, `${res.paymentHash} in ${paid.latencyMs} ms`);
    const ticket = { eventId: ev.event.id, seat: res.seat, gate: res.gate, paymentHash: res.paymentHash, preimage, buyerPub: pub, organiserSig: res.organiserSig };

    const check = async (code: string, name: string) => {
      await page.locator('details summary').click();
      await page.locator('textarea').fill(code);
      await page.getByRole('button', { name: 'Check', exact: true }).click();
      const v = page.locator('.verdict');
      await v.waitFor({ timeout: 5000 });
      const text = (await v.innerText()).replace(/\s+/g, ' ');
      await page.screenshot({ path: join(shots, `${name}.png`) });
      await v.click();
      await page.locator('details').evaluate((d) => ((d as HTMLDetailsElement).open = false));
      return text;
    };
    const t1 = await check(await present(ticket, Date.now(), sign), '3-offline-admit');
    ok('offline door admits the fresh ticket', t1.startsWith('ADMIT'), t1);
    const t2 = await check(await present(ticket, Date.now(), sign), '4-offline-rescan');
    ok('offline door refuses the re-scan', /Already used at/.test(t2), t2);
    const t3 = await check(await present(ticket, Date.now() - 30_000, sign), '5-offline-stale');
    ok('offline door refuses a 30 s old code (screenshot)', /Code expired/.test(t3), t3);

    await context.setOffline(false);
    await page.waitForFunction(() => navigator.onLine);
    await page.getByRole('button', { name: /^Sync/ }).click();
    await page.getByText(/Synced \d+ scans/).waitFor({ timeout: 10_000 });
    await page.screenshot({ path: join(shots, '6-synced.png') });
    const log = await api<{ admitted: number; refused: number }>(`/api/events/${ev.event.id}/door-log`);
    ok('back online, sync uploads the used list; organiser sees it', log.admitted === 1 && log.refused === 2, `admitted ${log.admitted}, refused ${log.refused}`);

    const out = { at: new Date().toISOString(), web: WEB, api: API, event: ev.event.id, paymentHash: res.paymentHash, fiberLatencyMs: paid.latencyMs, feeShannons: paid.feeShannons, steps, screenshots: shots.replace(root + '/', '') };
    writeFileSync(join(root, 'runs', `door-offline-${stamp}.json`), JSON.stringify(out, null, 2) + '\n');
    console.log('DOOR OFFLINE PASS', join('runs', `door-offline-${stamp}.json`));
  } finally {
    await browser.close();
  }
}

main().catch((e) => {
  console.error('DOOR OFFLINE FAIL', (e as Error).message);
  writeFileSync(join(root, 'runs', `door-offline-${stamp}.json`), JSON.stringify({ at: new Date().toISOString(), pass: false, error: (e as Error).message, steps }, null, 2) + '\n');
  process.exit(1);
});
