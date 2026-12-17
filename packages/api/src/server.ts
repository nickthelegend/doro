// doro-api: events, seats, Fiber invoices whose preimage is the ticket, payment watching,
// organiser signatures, signed door manifests, door sync and live sales (SSE).
import { serve } from '@hono/node-server';
import { getConnInfo } from '@hono/node-server/conninfo';
import { Hono, type Context } from 'hono';
import { cors } from 'hono/cors';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import { streamSSE } from 'hono/streaming';
import { randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import {
  fromHex,
  keyFingerprint,
  normHash,
  organiserPubOf,
  paymentHashOf,
  receiptMessage,
  releaseMessage,
  signBinding,
  signManifest,
  verifyBuyerSig,
  type ManifestBody,
  type SignedManifest,
} from '@doro/core';
import { openDb, tx, type EventRow, type PayerKind, type ReservationRow, type ScanRow, type SlotRow } from './db.ts';
import { Fnn, FnnError, SHANNONS, ckb, hexToBig } from './fnn.ts';

// ---------------------------------------------------------------- config

const env = process.env;
const PORT = Number(env.DORO_PORT ?? 8795);
const HOST = env.DORO_HOST ?? '127.0.0.1';
const DB_PATH = env.DORO_DB ?? './data/doro.sqlite';
const KEY_FILE = env.DORO_ORGANISER_KEY_FILE ?? './data/organiser.key';
const SLOTS_PER_SEAT = 3;
const RES_TTL_SEC = Number(env.DORO_RES_TTL_SEC ?? 600);
const MAX_PRICE_CKB = 10;
const DEMO_PER_IP_10MIN = Number(env.DORO_DEMO_PER_IP ?? 6);
const DEMO_PER_DAY = Number(env.DORO_DEMO_PER_DAY ?? 300);
const FAUCET_PER_IP_HOUR = 2;
const FAUCET_PER_DAY = 40;
const BOTTLE = '02b6d4e3ab86a2ca2fad6fae0ecb2e1e559e0b911939872a90abdda6d20302be71';
const STARTED = Date.now();
const VERSION = env.DORO_VERSION ?? 'dev';

const org = new Fnn('organiser', env.DORO_ORG_RPC ?? 'http://127.0.0.1:8267');
const demo = new Fnn('demo-buyer', env.DORO_BUYER_RPC ?? 'http://127.0.0.1:8277');

function loadOrganiserKey(): Uint8Array {
  if (!existsSync(KEY_FILE)) {
    if (env.DORO_DEV !== '1') throw new Error(`organiser key missing at ${KEY_FILE} (generate it with: openssl rand -hex 32 > ${KEY_FILE}; chmod 600)`);
    writeFileSync(KEY_FILE, randomBytes(32).toString('hex') + '\n', { mode: 0o600 });
  }
  const k = fromHex(readFileSync(KEY_FILE, 'utf8').trim());
  if (k.length !== 32) throw new Error('organiser key must be 32 bytes of hex');
  return k;
}

const ORG_SK = loadOrganiserKey();
const ORG_PUB = organiserPubOf(ORG_SK);
const db = openDb(DB_PATH);
let orgNodePub = '';
let demoNodePub = '';

// ---------------------------------------------------------------- helpers

const now = () => Date.now();
const rid = (n: number) => {
  const a = 'abcdefghjkmnpqrstuvwxyz23456789';
  return Array.from(randomBytes(n), (b) => a[b % a.length]).join('');
};
const bad = (msg: string, status: 400 | 403 | 404 | 409 | 410 | 429 | 502 | 503 = 400): never => {
  throw new HTTPException(status, { message: msg });
};

function clientIp(c: Context): string {
  return c.req.header('x-real-ip') ?? c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ?? getConnInfo(c).remote.address ?? 'unknown';
}

const windows = new Map<string, { n: number; reset: number }>();
function limit(key: string, max: number, windowMs: number, what: string) {
  const t = now();
  const w = windows.get(key);
  if (!w || w.reset < t) {
    windows.set(key, { n: 1, reset: t + windowMs });
    return;
  }
  if (w.n >= max) bad(`${what}: limit reached, try again in ${Math.ceil((w.reset - t) / 1000)} s`, 429);
  w.n++;
}

async function body<T>(c: Context): Promise<T> {
  try {
    return (await c.req.json()) as T;
  } catch {
    return bad('body must be JSON');
  }
}

const q = {
  event: db.prepare('SELECT * FROM events WHERE id = ?'),
  res: db.prepare('SELECT * FROM reservations WHERE payment_hash = ?'),
  openRes: db.prepare("SELECT * FROM reservations WHERE status = 'open'"),
  slot: db.prepare('SELECT * FROM slots WHERE payment_hash = ?'),
  slotsOf: db.prepare('SELECT * FROM slots WHERE event_id = ? ORDER BY seat, slot'),
  resOf: db.prepare("SELECT * FROM reservations WHERE event_id = ? AND status IN ('open','paid') ORDER BY seat"),
  activeByKey: db.prepare("SELECT * FROM reservations WHERE event_id = ? AND buyer_pub = ? AND status = 'open'"),
  pick: db.prepare(`SELECT s.* FROM slots s WHERE s.event_id = ? AND s.state = 'free'
      AND NOT EXISTS (SELECT 1 FROM slots t WHERE t.event_id = s.event_id AND t.seat = s.seat AND t.state IN ('reserved','paid'))
      ORDER BY s.seat, s.slot LIMIT 1`),
  setSlot: db.prepare('UPDATE slots SET state = ? WHERE payment_hash = ?'),
  counts: db.prepare(`SELECT
      (SELECT COUNT(*) FROM reservations WHERE event_id = ?1 AND status = 'paid') AS sold,
      (SELECT COUNT(*) FROM reservations WHERE event_id = ?1 AND status = 'open') AS reserved`),
  scans: db.prepare('SELECT * FROM door_scans WHERE event_id = ? ORDER BY at DESC LIMIT 300'),
  scanCounts: db.prepare(`SELECT
      SUM(CASE WHEN code = 'admit' THEN 1 ELSE 0 END) AS admitted,
      SUM(CASE WHEN code != 'admit' THEN 1 ELSE 0 END) AS refused FROM door_scans WHERE event_id = ?`),
};

const eventOf = (id: string) => (q.event.get(id) as unknown as EventRow | undefined) ?? bad('no such event', 404);
const resOf = (hash: string) => (q.res.get(normHash(hash)) as unknown as ReservationRow | undefined) ?? bad('no such ticket', 404);

function publicEvent(e: EventRow) {
  const c = q.counts.get(e.id) as { sold: number; reserved: number };
  return {
    id: e.id,
    name: e.name,
    date: e.date,
    venue: e.venue,
    priceCkb: e.price_ckb,
    seats: e.seats,
    gates: JSON.parse(e.gates) as string[],
    createdAt: e.created_at,
    sold: c.sold,
    reserved: c.reserved,
    available: e.seats - c.sold - c.reserved,
    organiserPub: ORG_PUB,
    organiserFingerprint: keyFingerprint(ORG_PUB),
    organiserNode: e.organiser_node,
  };
}

function publicSale(r: ReservationRow) {
  return {
    seat: r.seat,
    gate: r.gate,
    status: r.status,
    paymentHash: r.payment_hash,
    amountCkb: ckb(BigInt(r.amount_shannons)),
    createdAt: r.created_at,
    expiresAt: r.expires_at,
    paidAt: r.paid_at,
    payerKind: r.payer_kind,
    feeCkb: r.fee_shannons ? ckb(BigInt(r.fee_shannons)) : null,
    latencyMs: r.latency_ms,
    buyerKey: r.buyer_pub.slice(0, 10) + '…',
  };
}

function manifestFor(e: EventRow): SignedManifest {
  const slots = q.slotsOf.all(e.id) as unknown as SlotRow[];
  const seats = new Map<number, { seat: number; gate: string; hashes: string[] }>();
  for (const s of slots) {
    const m = seats.get(s.seat) ?? { seat: s.seat, gate: s.gate, hashes: [] };
    m.hashes.push(s.payment_hash);
    seats.set(s.seat, m);
  }
  const body: ManifestBody = {
    v: 1,
    kind: 'doro-manifest',
    event: { id: e.id, name: e.name, date: e.date, venue: e.venue, priceCkb: e.price_ckb, seats: e.seats, gates: JSON.parse(e.gates) },
    organiserPub: ORG_PUB,
    organiserNode: e.organiser_node,
    seats: [...seats.values()],
    issuedAt: e.created_at,
  };
  return signManifest(ORG_SK, body);
}

// ---------------------------------------------------------------- live sales (SSE)

type Sub = (event: string, data: unknown) => void;
const subs = new Map<string, Set<Sub>>();
function broadcast(eventId: string, event: string, data: unknown) {
  for (const s of subs.get(eventId) ?? []) s(event, data);
}

// ---------------------------------------------------------------- payment state

function markPaid(hash: string, patch: { payerKind?: PayerKind; fee?: string; latencyMs?: number } = {}) {
  const changed = tx(db, () => {
    const r = db
      .prepare("UPDATE reservations SET status = 'paid', paid_at = ? WHERE payment_hash = ? AND status = 'open'")
      .run(now(), hash);
    if (r.changes) q.setSlot.run('paid', hash);
    if (patch.payerKind)
      db.prepare('UPDATE reservations SET payer_kind = COALESCE(payer_kind, ?), fee_shannons = COALESCE(?, fee_shannons), latency_ms = COALESCE(?, latency_ms) WHERE payment_hash = ?').run(
        patch.payerKind,
        patch.fee ?? null,
        patch.latencyMs ?? null,
        hash,
      );
    return r.changes > 0;
  });
  const r = q.res.get(hash) as unknown as ReservationRow;
  if (changed || patch.payerKind) broadcast(r.event_id, 'sale', publicSale(r));
  return changed;
}

function markExpired(hash: string, status: 'expired' | 'cancelled') {
  const r = q.res.get(hash) as unknown as ReservationRow;
  const changed = tx(db, () => {
    const u = db.prepare("UPDATE reservations SET status = ? WHERE payment_hash = ? AND status = 'open'").run(status, hash);
    if (u.changes) q.setSlot.run('burned', hash);
    return u.changes > 0;
  });
  if (changed) broadcast(r.event_id, 'expire', { seat: r.seat, paymentHash: hash });
}

let watching = false;
async function watchOnce() {
  if (watching) return;
  watching = true;
  try {
    for (const r of q.openRes.all() as unknown as ReservationRow[]) {
      try {
        const inv = await org.getInvoice(r.payment_hash);
        if (inv.status === 'Paid') markPaid(r.payment_hash);
        else if (inv.status === 'Expired' || inv.status === 'Cancelled') markExpired(r.payment_hash, inv.status === 'Expired' ? 'expired' : 'cancelled');
        else if (now() > r.expires_at + 3000 && inv.status === 'Open') {
          await org.cancelInvoice(r.payment_hash).catch(() => undefined);
          markExpired(r.payment_hash, 'expired');
        }
      } catch (e) {
        console.error('[watch]', r.payment_hash, (e as Error).message);
      }
    }
  } finally {
    watching = false;
  }
}

// Keep the organiser able to receive: bottle adds only ~150 CKB of inbound per channel.
// When inbound runs low, the organiser keysends part of its takings back to the demo buyer through bottle.
let rebalancing = false;
async function rebalanceOnce() {
  if (rebalancing || !demoNodePub) return;
  rebalancing = true;
  try {
    const ch = (await org.listChannels()).find((c) => c.pubkey === BOTTLE && c.state.state_name === 'ChannelReady');
    if (!ch) return;
    const inbound = hexToBig(ch.remote_balance);
    const local = hexToBig(ch.local_balance);
    if (inbound >= 60n * SHANNONS || local < 200n * SHANNONS) return;
    const amount = 100n * SHANNONS;
    const ins = db.prepare("INSERT INTO rebalances (at, amount_shannons, status) VALUES (?, ?, 'sent')").run(now(), amount.toString());
    try {
      const p = await org.sendPayment({ target_pubkey: demoNodePub, amount: '0x' + amount.toString(16), keysend: true });
      let st = p;
      for (let i = 0; i < 600 && st.status !== 'Success' && st.status !== 'Failed'; i++) {
        await new Promise((r) => setTimeout(r, 100));
        st = await org.getPayment(p.payment_hash);
      }
      db.prepare('UPDATE rebalances SET payment_hash = ?, status = ?, fee_shannons = ?, error = ? WHERE id = ?').run(
        p.payment_hash,
        st.status,
        hexToBig(st.fee).toString(),
        st.failed_error,
        ins.lastInsertRowid,
      );
      console.log('[rebalance]', st.status, p.payment_hash, st.failed_error ?? '');
    } catch (e) {
      db.prepare("UPDATE rebalances SET status = 'error', error = ? WHERE id = ?").run((e as Error).message, ins.lastInsertRowid);
      console.error('[rebalance]', (e as Error).message);
    }
  } catch (e) {
    console.error('[rebalance]', (e as Error).message);
  } finally {
    rebalancing = false;
  }
}

// ---------------------------------------------------------------- app

const app = new Hono();
app.use('*', cors({ origin: '*', allowMethods: ['GET', 'POST', 'OPTIONS'], allowHeaders: ['content-type'], maxAge: 600 }));
app.use('/api/*', bodyLimit({ maxSize: 256 * 1024, onError: (c) => c.json({ error: 'body too large' }, 413) }));

app.onError((err, c) => {
  if (err instanceof HTTPException) return c.json({ error: err.message }, err.status);
  if (err instanceof FnnError) {
    console.error('[fnn]', err.message);
    return c.json({ error: err.message }, 502);
  }
  console.error('[error]', err);
  return c.json({ error: `internal error: ${(err as Error).message}` }, 500);
});

let healthCache: { at: number; body: unknown } | null = null;
app.get('/api/health', async (c) => {
  if (healthCache && now() - healthCache.at < 4000) return c.json(healthCache.body);
  const node = async (f: Fnn) => {
    try {
      const [info, chans] = await Promise.all([f.nodeInfo(), f.listChannels()]);
      return {
        ok: true,
        pubkey: info.pubkey,
        name: info.node_name,
        version: info.version,
        channels: chans.map((ch) => ({
          peer: ch.pubkey === BOTTLE ? 'bottle' : ch.pubkey.slice(0, 12),
          state: ch.state.state_name,
          outpoint: ch.channel_outpoint,
          localCkb: ckb(hexToBig(ch.local_balance)),
          remoteCkb: ckb(hexToBig(ch.remote_balance)),
        })),
      };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  };
  const [o, d] = await Promise.all([node(org), node(demo)]);
  const b = {
    ok: o.ok && d.ok,
    version: VERSION,
    uptimeS: Math.round((now() - STARTED) / 1000),
    organiserKey: { pub: ORG_PUB, fingerprint: keyFingerprint(ORG_PUB) },
    organiserNode: o,
    demoBuyerNode: d,
    network: 'CKB testnet (Fibt), fnn v0.10.1, peer hub: bottle',
  };
  healthCache = { at: now(), body: b };
  return c.json(b);
});

app.post('/api/events', async (c) => {
  limit(`ev:${clientIp(c)}`, 12, 3600_000, 'event creation');
  const b = await body<{ name?: string; date?: string; venue?: string; seats?: number; priceCkb?: number; gates?: string[] }>(c);
  const name = String(b.name ?? '').trim();
  const venue = String(b.venue ?? '').trim();
  const date = String(b.date ?? '').trim();
  const seats = Number(b.seats);
  const price = Number(b.priceCkb);
  const gates = Array.isArray(b.gates) && b.gates.length ? b.gates.map((g) => String(g).trim().toUpperCase()) : ['A'];
  if (!name || name.length > 60) bad('name: 1–60 characters');
  if (!venue || venue.length > 60) bad('venue: 1–60 characters');
  if (!date || Number.isNaN(Date.parse(date))) bad('date: ISO date/time');
  if (!Number.isInteger(seats) || seats < 1 || seats > 200) bad('seats: 1–200');
  if (!Number.isInteger(price) || price < 1 || price > MAX_PRICE_CKB) bad(`price: 1–${MAX_PRICE_CKB} CKB (testnet liquidity through the public node is small)`);
  if (gates.length > 4 || gates.some((g) => !/^[A-Z0-9]{1,3}$/.test(g)) || new Set(gates).size !== gates.length) bad('gates: up to 4 distinct short labels like A, B');
  if (!orgNodePub) orgNodePub = (await org.nodeInfo()).pubkey;
  const id = rid(8);
  const e: EventRow = {
    id,
    name,
    date: new Date(date).toISOString(),
    venue,
    price_ckb: price,
    seats,
    gates: JSON.stringify(gates),
    created_at: now(),
    admin_token: randomBytes(16).toString('hex'),
    door_token: randomBytes(16).toString('hex'),
    organiser_node: orgNodePub,
  };
  tx(db, () => {
    db.prepare(
      'INSERT INTO events (id, name, date, venue, price_ckb, seats, gates, created_at, admin_token, door_token, organiser_node) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    ).run(e.id, e.name, e.date, e.venue, e.price_ckb, e.seats, e.gates, e.created_at, e.admin_token, e.door_token, e.organiser_node);
    const ins = db.prepare("INSERT INTO slots (event_id, seat, slot, gate, preimage, payment_hash, state) VALUES (?,?,?,?,?,?,'free')");
    for (let seat = 1; seat <= seats; seat++) {
      const gate = gates[(seat - 1) % gates.length]!;
      for (let slot = 0; slot < SLOTS_PER_SEAT; slot++) {
        const pre = randomBytes(32);
        ins.run(id, seat, slot, gate, '0x' + pre.toString('hex'), paymentHashOf(pre));
      }
    }
  });
  return c.json({ event: publicEvent(e), adminToken: e.admin_token, doorToken: e.door_token }, 201);
});

app.get('/api/events', (c) => {
  const rows = db
    .prepare("SELECT * FROM events WHERE name NOT LIKE 'e2e %' ORDER BY created_at DESC LIMIT 12")
    .all() as unknown as EventRow[];
  return c.json({ events: rows.map(publicEvent) });
});

app.get('/api/events/:id', (c) => c.json(publicEvent(eventOf(c.req.param('id')))));

app.get('/api/events/:id/sales', (c) => {
  const e = eventOf(c.req.param('id'));
  return c.json({ event: publicEvent(e), sales: (q.resOf.all(e.id) as unknown as ReservationRow[]).map(publicSale) });
});

app.get('/api/events/:id/manifest', (c) => c.json(manifestFor(eventOf(c.req.param('id')))));

app.get('/api/events/:id/live', (c) => {
  const e = eventOf(c.req.param('id'));
  return streamSSE(c, async (stream) => {
    const sub: Sub = (event, data) => void stream.writeSSE({ event, data: JSON.stringify(data) }).catch(() => undefined);
    const set = subs.get(e.id) ?? new Set();
    set.add(sub);
    subs.set(e.id, set);
    stream.onAbort(() => {
      set.delete(sub);
    });
    await stream.writeSSE({ event: 'hello', data: JSON.stringify({ event: publicEvent(e), sales: (q.resOf.all(e.id) as unknown as ReservationRow[]).map(publicSale) }) });
    while (!stream.aborted) {
      await stream.sleep(15_000);
      await stream.writeSSE({ event: 'ping', data: String(now()) }).catch(() => undefined);
    }
    set.delete(sub);
  });
});

app.post('/api/events/:id/reserve', async (c) => {
  const e = eventOf(c.req.param('id'));
  limit(`res:${clientIp(c)}`, 30, 600_000, 'reservations');
  const b = await body<{ buyerPub?: string }>(c);
  const buyerPub = String(b.buyerPub ?? '').toLowerCase();
  if (!/^0[23][0-9a-f]{64}$/.test(buyerPub)) bad('buyerPub: compressed P-256 public key (66 hex)');
  const existing = q.activeByKey.get(e.id, buyerPub) as unknown as ReservationRow | undefined;
  if (existing && existing.expires_at > now()) return c.json(reservationView(e, existing));
  const slot = tx(db, () => {
    const s = q.pick.get(e.id) as unknown as SlotRow | undefined;
    if (s) q.setSlot.run('reserved', s.payment_hash);
    return s;
  });
  if (!slot) return bad('sold out', 410);
  const amount = BigInt(e.price_ckb) * SHANNONS;
  let invoice: string;
  try {
    const inv = await org.newInvoice({ amount, description: `Doro · ${e.name} · seat ${slot.seat}`, expirySec: RES_TTL_SEC, preimage: slot.preimage });
    if (normHash(inv.invoice.data.payment_hash) !== slot.payment_hash) throw new Error('organiser node returned a different payment hash');
    invoice = inv.invoice_address;
  } catch (err) {
    q.setSlot.run(/already exists/i.test((err as Error).message) ? 'burned' : 'free', slot.payment_hash);
    throw err;
  }
  const sig = signBinding(ORG_SK, { eventId: e.id, seat: slot.seat, paymentHash: slot.payment_hash, buyerPub, gate: slot.gate });
  const t = now();
  db.prepare(
    "INSERT INTO reservations (payment_hash, event_id, seat, gate, buyer_pub, organiser_sig, invoice, amount_shannons, created_at, expires_at, status) VALUES (?,?,?,?,?,?,?,?,?,?,'open')",
  ).run(slot.payment_hash, e.id, slot.seat, slot.gate, buyerPub, sig, invoice, amount.toString(), t, t + RES_TTL_SEC * 1000);
  const r = q.res.get(slot.payment_hash) as unknown as ReservationRow;
  broadcast(e.id, 'reserve', publicSale(r));
  return c.json(reservationView(e, r), 201);
});

function reservationView(e: EventRow, r: ReservationRow) {
  return {
    eventId: e.id,
    eventName: e.name,
    seat: r.seat,
    gate: r.gate,
    paymentHash: r.payment_hash,
    invoice: r.invoice,
    amountCkb: ckb(BigInt(r.amount_shannons)),
    expiresAt: r.expires_at,
    buyerPub: r.buyer_pub,
    organiserSig: r.organiser_sig,
    organiserPub: ORG_PUB,
    organiserNode: e.organiser_node,
    status: r.status,
  };
}

app.get('/api/tickets/:hash', (c) => {
  const r = resOf(c.req.param('hash'));
  return c.json({ ...publicSale(r), eventId: r.event_id, invoice: r.invoice });
});

// Demo wallet: the Doro VPS's own buyer node pays the invoice for the visitor. Clearly labelled in the UI.
let demoInFlight = 0;
app.post('/api/demo-pay', async (c) => {
  const b = await body<{ paymentHash?: string }>(c);
  const r = resOf(String(b.paymentHash ?? ''));
  if (r.status === 'paid') bad('already paid', 409);
  if (r.status !== 'open' || r.expires_at < now()) bad('reservation expired; reserve again', 410);
  if (BigInt(r.amount_shannons) > BigInt(MAX_PRICE_CKB) * SHANNONS) bad('demo wallet pays at most 10 CKB');
  limit(`demo:${clientIp(c)}`, DEMO_PER_IP_10MIN, 600_000, 'demo wallet');
  limit('demo:day', DEMO_PER_DAY, 86_400_000, 'demo wallet (daily)');
  if (demoInFlight >= 4) bad('demo wallet busy, retry in a few seconds', 503);
  demoInFlight++;
  try {
    const t0 = performance.now();
    const sent = await demo.sendPayment({ invoice: r.invoice });
    let p = sent;
    const deadline = Date.now() + 60_000;
    while (p.status !== 'Success' && p.status !== 'Failed' && Date.now() < deadline) {
      await new Promise((res) => setTimeout(res, 20));
      p = await demo.getPayment(r.payment_hash);
    }
    const latencyMs = Math.round(performance.now() - t0);
    if (p.status !== 'Success') bad(`payment ${p.status === 'Failed' ? 'failed' : 'timed out'}: ${p.failed_error ?? 'no result after 60 s'}`, 502);
    if (!p.payment_preimage || paymentHashOf(fromHex(p.payment_preimage)) !== r.payment_hash) bad('payment succeeded but the preimage does not match the hash', 502);
    const fee = hexToBig(p.fee).toString();
    markPaid(r.payment_hash, { payerKind: 'demo', fee, latencyMs });
    return c.json({
      status: 'Success',
      paymentHash: r.payment_hash,
      preimage: p.payment_preimage,
      feeShannons: fee,
      feeCkb: ckb(BigInt(fee)),
      latencyMs,
      payer: { kind: 'demo', node: demoNodePub, label: 'Demo wallet: a Fiber node on the Doro server paid for you' },
      route: ['doro-demo-buyer', 'bottle (public testnet node)', 'doro-organiser'],
    });
  } finally {
    demoInFlight--;
  }
});

// Any wallet: once the organiser node sees the invoice Paid, it hands the preimage to the key the seat was bound to.
app.post('/api/tickets/:hash/release', async (c) => {
  const r = resOf(c.req.param('hash'));
  const b = await body<{ ts?: number; sig?: string }>(c);
  const ts = Number(b.ts);
  if (!Number.isFinite(ts) || Math.abs(now() - ts) > 120_000) bad('ts must be within 2 minutes of now');
  let sig: Uint8Array;
  try {
    sig = fromHex(String(b.sig ?? ''));
  } catch {
    return bad('sig: hex');
  }
  if (!verifyBuyerSig(r.buyer_pub, releaseMessage(r.payment_hash, ts), sig)) bad('signature does not match the key this seat was reserved for', 403);
  const inv = await org.getInvoice(r.payment_hash);
  if (inv.status !== 'Paid') bad(`organiser node reports the invoice as ${inv.status ?? 'unknown'}, not Paid`, 409);
  markPaid(r.payment_hash, { payerKind: 'external' });
  db.prepare('UPDATE reservations SET released_at = COALESCE(released_at, ?) WHERE payment_hash = ?').run(now(), r.payment_hash);
  const slot = q.slot.get(r.payment_hash) as unknown as SlotRow;
  return c.json({ paymentHash: r.payment_hash, preimage: slot.preimage, source: 'released by the organiser after its Fiber node saw the invoice Paid' });
});

// The buyer's own node reports its payer-side receipt (fee and latency only it can see).
app.post('/api/tickets/:hash/receipt', async (c) => {
  const r = resOf(c.req.param('hash'));
  const b = await body<{ feeShannons?: string; latencyMs?: number; ts?: number; sig?: string; payerKind?: string; preimage?: string }>(c);
  const fee = String(b.feeShannons ?? '0');
  const latency = Math.round(Number(b.latencyMs ?? 0));
  const ts = Number(b.ts);
  if (!/^\d{1,20}$/.test(fee) || !Number.isFinite(latency) || latency < 0) bad('feeShannons / latencyMs');
  if (!Number.isFinite(ts) || Math.abs(now() - ts) > 120_000) bad('ts must be within 2 minutes of now');
  let sig: Uint8Array;
  try {
    sig = fromHex(String(b.sig ?? ''));
  } catch {
    return bad('sig: hex');
  }
  if (!verifyBuyerSig(r.buyer_pub, receiptMessage(r.payment_hash, fee, latency, ts), sig)) bad('signature does not match the seat key', 403);
  const kind: PayerKind = b.payerKind === 'browser' ? 'browser' : 'external';
  // the payer learns the preimage a moment before the last hop settles at the organiser node: give it a few seconds
  let inv = await org.getInvoice(r.payment_hash);
  for (let i = 0; i < 40 && (inv.status === 'Open' || inv.status === 'Received'); i++) {
    await sleep(150);
    inv = await org.getInvoice(r.payment_hash);
  }
  if (inv.status !== 'Paid') bad(`organiser node reports the invoice as ${inv.status}, not Paid`, 409);
  markPaid(r.payment_hash, { payerKind: kind, fee, latencyMs: latency });
  return c.json({ ok: true });
});

app.post('/api/events/:id/door-sync', async (c) => {
  const e = eventOf(c.req.param('id'));
  const b = await body<{ doorToken?: string; deviceId?: string; gate?: string; scans?: { paymentHash?: string; seat?: number; code?: string; at?: number }[] }>(c);
  if (b.doorToken !== e.door_token) bad('door token does not match this event', 403);
  const device = String(b.deviceId ?? '').slice(0, 40);
  const gate = String(b.gate ?? '').slice(0, 3);
  if (!device || !gate) bad('deviceId and gate required');
  const scans = (b.scans ?? []).slice(0, 1000);
  const ins = db.prepare(
    'INSERT OR IGNORE INTO door_scans (event_id, device_id, gate, payment_hash, seat, code, at, synced_at) VALUES (?,?,?,?,?,?,?,?)',
  );
  let stored = 0;
  const t = now();
  tx(db, () => {
    for (const s of scans) {
      const code = String(s.code ?? '').slice(0, 20);
      const at = Number(s.at);
      if (!code || !Number.isFinite(at)) continue;
      const hash = s.paymentHash && /^0x[0-9a-f]{64}$/i.test(s.paymentHash) ? normHash(s.paymentHash) : null;
      stored += Number(ins.run(e.id, device, gate, hash, Number.isInteger(s.seat) ? s.seat! : null, code, at, t).changes);
    }
  });
  const counts = q.scanCounts.get(e.id) as { admitted: number | null; refused: number | null };
  broadcast(e.id, 'door', { device, gate, stored, admitted: counts.admitted ?? 0, refused: counts.refused ?? 0 });
  return c.json({ stored, received: scans.length, admitted: counts.admitted ?? 0, refused: counts.refused ?? 0 });
});

app.get('/api/events/:id/door-log', (c) => {
  const e = eventOf(c.req.param('id'));
  const counts = q.scanCounts.get(e.id) as { admitted: number | null; refused: number | null };
  return c.json({ admitted: counts.admitted ?? 0, refused: counts.refused ?? 0, scans: q.scans.all(e.id) as unknown as ScanRow[] });
});

// Browser-node funding: the CKB testnet faucet (no CAPTCHA) has no CORS, so the API forwards one claim.
app.post('/api/faucet', async (c) => {
  const b = await body<{ address?: string }>(c);
  const address = String(b.address ?? '');
  if (!/^ckt1[02-9ac-hj-np-z]{40,120}$/.test(address)) bad('address: a ckt1… testnet address');
  limit(`faucet:${clientIp(c)}`, FAUCET_PER_IP_HOUR, 3600_000, 'faucet');
  limit('faucet:day', FAUCET_PER_DAY, 86_400_000, 'faucet (daily)');
  const res = await fetch('https://faucet-api.nervos.org/claim_events', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'user-agent': 'doro-api/0.1' },
    body: JSON.stringify({ claim_event: { address_hash: address, amount: '10000' } }),
    signal: AbortSignal.timeout(20_000),
  });
  const text = await res.text();
  if (!res.ok) bad(`faucet answered HTTP ${res.status}: ${text.slice(0, 200)}`, 502);
  return c.json({ ok: true, faucet: JSON.parse(text) });
});

// Read-only CKB indexer call for the browser node's balance (testnet RPC lacks CORS for some origins).
app.post('/api/ckb/capacity', async (c) => {
  const b = await body<{ script?: { code_hash: string; hash_type: string; args: string } }>(c);
  const s = b.script;
  if (!s || !/^0x[0-9a-f]{64}$/.test(s.code_hash) || !/^(type|data|data1|data2)$/.test(s.hash_type) || !/^0x[0-9a-f]{0,200}$/.test(s.args)) bad('script');
  limit(`cap:${clientIp(c)}`, 120, 600_000, 'balance checks');
  const res = await fetch('https://testnet.ckbapp.dev/', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'user-agent': 'doro-api/0.1' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'get_cells_capacity', params: [{ script: s, script_type: 'lock' }] }),
    signal: AbortSignal.timeout(15_000),
  });
  const j = (await res.json()) as { result?: { capacity: string } | null; error?: unknown };
  if (j.error) bad(`ckb rpc: ${JSON.stringify(j.error).slice(0, 200)}`, 502);
  return c.json({ capacityShannons: j.result ? BigInt(j.result.capacity).toString() : '0' });
});

app.get('/', (c) => c.json({ name: 'doro-api', docs: 'GET /api/health', web: env.DORO_WEB_URL ?? null }));

// ---------------------------------------------------------------- start

async function boot() {
  try {
    orgNodePub = (await org.nodeInfo()).pubkey;
    demoNodePub = (await demo.nodeInfo()).pubkey;
  } catch (e) {
    console.error('[boot] fnn not reachable yet:', (e as Error).message);
  }
  setInterval(() => void watchOnce(), 700);
  setInterval(() => void rebalanceOnce(), 30_000);
  setInterval(async () => {
    if (!orgNodePub) orgNodePub = (await org.nodeInfo().catch(() => null))?.pubkey ?? '';
    if (!demoNodePub) demoNodePub = (await demo.nodeInfo().catch(() => null))?.pubkey ?? '';
  }, 10_000);
  serve({ fetch: app.fetch, port: PORT, hostname: HOST }, (i) =>
    console.log(`doro-api ${VERSION} on http://${HOST}:${i.port} organiser key ${keyFingerprint(ORG_PUB)} org node ${orgNodePub.slice(0, 12)}`),
  );
}

void boot();
