// End-to-end against real Fiber testnet through the hosted doro-api:
// organiser creates an event → door loads the signed manifest (then works offline) →
// buyer key (WebCrypto P-256, non-extractable) reserves a seat → the demo-buyer fnn node pays the
// invoice through the public node bottle → the preimage comes back → the door verifier
// (the same @doro/core module the PWA runs) decides offline:
//   unpaid refused, stale signature refused, wrong key refused, wrong gate refused, valid admitted, re-scan refused.
// Writes runs/e2e-<ts>.json. Exit code 1 on any mismatch.
//
//   pnpm e2e                      # against https://doro.201-18-198-162.sslip.io
//   DORO_API=http://... pnpm e2e
import { webcrypto } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  compressP256,
  fromHex,
  keyFingerprint,
  paymentHashOf,
  present,
  verifyAtDoor,
  verifyBinding,
  verifyManifest,
  type DoorCode,
  type SignedManifest,
  type UsedEntry,
} from '../packages/core/src/index.ts';

const API = (process.env.DORO_API ?? 'https://doro.201-18-198-162.sslip.io').replace(/\/$/, '');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const subtle = webcrypto.subtle;

async function api<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const res = await fetch(API + path, {
    method: init?.method ?? (init?.body ? 'POST' : 'GET'),
    headers: init?.body ? { 'content-type': 'application/json' } : undefined,
    body: init?.body ? JSON.stringify(init.body) : undefined,
  });
  const text = await res.text();
  let j: unknown;
  try {
    j = JSON.parse(text);
  } catch {
    throw new Error(`${path}: HTTP ${res.status} ${text.slice(0, 200)}`);
  }
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status} ${(j as { error?: string }).error ?? text.slice(0, 200)}`);
  return j as T;
}

async function newBuyerKey() {
  const kp = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
  const pub = compressP256(new Uint8Array(await subtle.exportKey('raw', kp.publicKey)));
  const sign = async (m: Uint8Array<ArrayBuffer>) => new Uint8Array(await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, kp.privateKey, m));
  return { pub, sign, extractable: kp.privateKey.extractable };
}

interface Reservation {
  eventId: string;
  seat: number;
  gate: string;
  paymentHash: string;
  invoice: string;
  amountCkb: number;
  organiserSig: string;
  organiserPub: string;
  organiserNode: string;
}

const t = () => performance.now();
const ms = (a: number) => Math.round(t() - a);

async function main() {
  const startedAt = new Date().toISOString();
  const log = (...a: unknown[]) => console.log(new Date().toISOString().slice(11, 23), ...a);

  const health = await api<{ ok: boolean; version: string; organiserKey: { pub: string; fingerprint: string }; organiserNode: { pubkey: string; channels: unknown[] }; demoBuyerNode: { pubkey: string; channels: unknown[] } }>('/api/health');
  if (!health.ok) throw new Error('api health not ok: ' + JSON.stringify(health).slice(0, 300));
  log('api', health.version, 'organiser key', health.organiserKey.fingerprint);

  // 1. organiser creates the event
  const created = await api<{ event: { id: string; name: string; gates: string[] }; doorToken: string }>('/api/events', {
    body: { name: `e2e ${startedAt.slice(0, 19)}`, date: new Date(Date.now() + 3600_000).toISOString(), venue: 'e2e runner', seats: 3, priceCkb: 5, gates: ['A', 'B'] },
  });
  const ev = created.event;
  log('event', ev.id);

  // 2. door loads the signed manifest while online, pins the organiser key, then needs nothing else
  const manifest = await api<SignedManifest>(`/api/events/${ev.id}/manifest`);
  const mv = verifyManifest(manifest, health.organiserKey.pub);
  if (!mv.ok) throw new Error('manifest: ' + mv.reason);
  log('manifest ok', manifest.seats.length, 'seats', manifest.seats.reduce((a, s) => a + s.hashes.length, 0), 'committed hashes');

  // 3. buyer: fresh non-extractable key, reserve, pay with the demo-buyer node
  const buyer = await newBuyerKey();
  const tReserve = t();
  const res = await api<Reservation>(`/api/events/${ev.id}/reserve`, { body: { buyerPub: buyer.pub } });
  const reserveMs = ms(tReserve);
  if (!verifyBinding(manifest.organiserPub, { eventId: ev.id, seat: res.seat, paymentHash: res.paymentHash, buyerPub: buyer.pub, gate: res.gate }, res.organiserSig))
    throw new Error('organiser signature on the reservation does not verify');
  log('reserved seat', res.seat, 'gate', res.gate, res.paymentHash);

  const tPay = t();
  const paid = await api<{ status: string; preimage: string; feeShannons: string; latencyMs: number; route: string[] }>('/api/demo-pay', { body: { paymentHash: res.paymentHash } });
  const payRoundTripMs = ms(tPay);
  const reserveToTicketMs = ms(tReserve);
  const preimage = fromHex(paid.preimage);
  if (paymentHashOf(preimage) !== res.paymentHash) throw new Error('preimage does not hash to the payment hash');
  log('paid', paid.status, 'node send→Success', paid.latencyMs, 'ms; fee', paid.feeShannons, 'shannons; API round trip', payRoundTripMs, 'ms');

  // second buyer reserves but never pays
  const lurker = await newBuyerKey();
  const unpaidRes = await api<Reservation>(`/api/events/${ev.id}/reserve`, { body: { buyerPub: lurker.pub } });

  // organiser side saw it
  const sales = await api<{ sales: { paymentHash: string; status: string; payerKind: string | null }[] }>(`/api/events/${ev.id}/sales`);
  const sale = sales.sales.find((s) => s.paymentHash === res.paymentHash);
  if (sale?.status !== 'paid') throw new Error('organiser sales list does not show the seat as paid: ' + JSON.stringify(sale));

  // 4. the door, offline: only `manifest`, the QR strings and the clock
  const ticket = { eventId: ev.id, seat: res.seat, gate: res.gate, paymentHash: res.paymentHash, preimage, buyerPub: buyer.pub, organiserSig: res.organiserSig };
  const used: UsedEntry[] = [];
  const thief = await newBuyerKey();
  const otherGate = ev.gates.find((g) => g !== res.gate)!;
  const cases: { name: string; expected: DoorCode; gate: string; qr: () => Promise<string>; burn?: boolean }[] = [
    {
      name: 'unpaid refused',
      expected: 'not_paid',
      gate: unpaidRes.gate,
      qr: () => present({ eventId: ev.id, seat: unpaidRes.seat, gate: unpaidRes.gate, paymentHash: unpaidRes.paymentHash, preimage: webcrypto.getRandomValues(new Uint8Array(32)), buyerPub: lurker.pub, organiserSig: unpaidRes.organiserSig }, Date.now(), lurker.sign),
    },
    { name: 'stale signature refused (25 s old screenshot)', expected: 'expired', gate: res.gate, qr: () => present(ticket, Date.now() - 25_000, buyer.sign) },
    { name: 'wrong key refused (forwarded code re-signed by another phone)', expected: 'not_your_ticket', gate: res.gate, qr: () => present(ticket, Date.now(), thief.sign) },
    { name: 'wrong gate refused', expected: 'wrong_gate', gate: otherGate, qr: () => present(ticket, Date.now(), buyer.sign) },
    { name: 'valid ticket admitted', expected: 'admit', gate: res.gate, qr: () => present(ticket, Date.now(), buyer.sign), burn: true },
    { name: 're-scan refused', expected: 'already_used', gate: res.gate, qr: () => present(ticket, Date.now(), buyer.sign) },
  ];
  const door = [];
  let pass = true;
  for (const c of cases) {
    const qr = await c.qr();
    const t0 = t();
    const d = verifyAtDoor({ manifest, gate: c.gate, qr, now: Date.now(), used });
    const verifyMs = +(t() - t0).toFixed(2);
    if (c.burn && d.admit) used.push({ paymentHash: d.paymentHash!, seat: d.seat!, gate: c.gate, at: Date.now() });
    const ok = d.code === c.expected;
    pass &&= ok;
    door.push({ case: c.name, expected: c.expected, got: d.code, title: d.title, reason: d.reason, pass: ok, verifyMs, qrChars: qr.length });
    log(ok ? 'PASS' : 'FAIL', c.name.padEnd(62), d.code, `${verifyMs} ms`);
  }

  // 5. door comes back online and syncs its log
  const sync = await api<{ stored: number; admitted: number; refused: number }>(`/api/events/${ev.id}/door-sync`, {
    body: { doorToken: created.doorToken, deviceId: 'e2e-door', gate: res.gate, scans: door.map((d, i) => ({ paymentHash: i >= 4 ? res.paymentHash : undefined, seat: res.seat, code: d.got, at: Date.now() + i })) },
  });
  if (sync.admitted !== 1) pass = false;
  log('door sync', sync);

  const out = {
    startedAt,
    finishedAt: new Date().toISOString(),
    pass,
    api: API,
    apiVersion: health.version,
    network: 'CKB testnet (Fibt), fnn v0.10.1, one hop through the public node bottle',
    organiser: { fiberNode: health.organiserNode.pubkey, signingKey: health.organiserKey.pub, fingerprint: keyFingerprint(health.organiserKey.pub) },
    demoBuyerNode: health.demoBuyerNode.pubkey,
    event: { id: ev.id, name: ev.name, gates: ev.gates, manifestSeats: manifest.seats.length, manifestSig: manifest.sig },
    buyerKey: { pub: buyer.pub, extractable: buyer.extractable },
    payment: {
      paymentHash: res.paymentHash,
      amountCkb: res.amountCkb,
      seat: res.seat,
      gate: res.gate,
      status: paid.status,
      preimageMatchesHash: true,
      feeShannons: paid.feeShannons,
      route: paid.route,
      nodeSendToSuccessMs: paid.latencyMs,
      apiPayRoundTripMs: payRoundTripMs,
      reserveMs,
      reserveToTicketMs,
    },
    unpaidReservation: { paymentHash: unpaidRes.paymentHash, seat: unpaidRes.seat },
    door,
    doorSync: sync,
  };
  mkdirSync(join(root, 'runs'), { recursive: true });
  const file = join(root, 'runs', `e2e-${startedAt.replace(/[:.]/g, '-')}.json`);
  writeFileSync(file, JSON.stringify(out, null, 2) + '\n');
  log(pass ? 'E2E PASS' : 'E2E FAIL', file);
  process.exit(pass ? 0 : 1);
}

main().catch((e) => {
  console.error('E2E ERROR', (e as Error).message);
  process.exit(1);
});
