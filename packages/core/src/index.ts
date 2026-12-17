// @doro/core: the one module the API, the PWA door and the e2e script share.
// Everything here is pure and offline: message formats, the ticket QR codec,
// manifest signing/verification and the door decision.
import { ed25519 } from '@noble/curves/ed25519.js';
import { p256 } from '@noble/curves/nist.js';
import { sha256 } from '@noble/hashes/sha2.js';

// ---------------------------------------------------------------- bytes

export const enc = new TextEncoder();

export function toHex(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i++) s += b[i]!.toString(16).padStart(2, '0');
  return s;
}

export function fromHex(h: string): Uint8Array {
  const s = h.startsWith('0x') || h.startsWith('0X') ? h.slice(2) : h;
  if (s.length % 2 !== 0 || /[^0-9a-fA-F]/.test(s)) throw new Error('bad hex');
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function concat(...parts: Uint8Array[]): Uint8Array {
  const n = parts.reduce((a, p) => a + p.length, 0);
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

export function b64url(b: Uint8Array): string {
  let s = '';
  let i = 0;
  for (; i + 2 < b.length; i += 3) {
    const n = (b[i]! << 16) | (b[i + 1]! << 8) | b[i + 2]!;
    s += B64[(n >> 18) & 63]! + B64[(n >> 12) & 63]! + B64[(n >> 6) & 63]! + B64[n & 63]!;
  }
  const rest = b.length - i;
  if (rest === 1) {
    const n = b[i]! << 16;
    s += B64[(n >> 18) & 63]! + B64[(n >> 12) & 63]!;
  } else if (rest === 2) {
    const n = (b[i]! << 16) | (b[i + 1]! << 8);
    s += B64[(n >> 18) & 63]! + B64[(n >> 12) & 63]! + B64[(n >> 6) & 63]!;
  }
  return s;
}

export function fromB64url(s: string): Uint8Array {
  const clean = s.replace(/=+$/, '');
  if (/[^A-Za-z0-9\-_]/.test(clean)) throw new Error('bad base64url');
  const out: number[] = [];
  let buf = 0;
  let bits = 0;
  for (const ch of clean) {
    buf = (buf << 6) | B64.indexOf(ch);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((buf >> bits) & 0xff);
    }
  }
  return Uint8Array.from(out);
}

/** 0x-prefixed lowercase sha256, the payment hash format fnn uses for `hash_algorithm: sha256`. */
export function paymentHashOf(preimage: Uint8Array): string {
  return '0x' + toHex(sha256(preimage));
}

export function normHash(h: string): string {
  const s = h.toLowerCase();
  return s.startsWith('0x') ? s : '0x' + s;
}

// ---------------------------------------------------------------- messages
// Plain UTF-8 lines so anyone can re-check a signature with any library.

export const PROTOCOL = 'doro/v1';

export interface Binding {
  eventId: string;
  seat: number;
  paymentHash: string; // 0x + 64 hex
  buyerPub: string; // compressed P-256, 66 hex, no 0x
  gate: string;
}

/** What the organiser signs (Ed25519) when it reserves a seat for a buyer key. */
export function bindMessage(b: Binding): Uint8Array<ArrayBuffer> {
  return enc.encode(
    [`${PROTOCOL}/bind`, b.eventId, String(b.seat), normHash(b.paymentHash), b.buyerPub.toLowerCase(), b.gate].join('\n'),
  );
}

/** What the buyer's phone signs (ECDSA P-256 / SHA-256) every ~10 s while showing the ticket. */
export function presentMessage(eventId: string, paymentHash: string, ts: number): Uint8Array<ArrayBuffer> {
  return enc.encode([`${PROTOCOL}/present`, eventId, normHash(paymentHash), String(ts)].join('\n'));
}

/** Buyer asks the organiser to release the preimage after the organiser node saw the invoice Paid. */
export function releaseMessage(paymentHash: string, ts: number): Uint8Array<ArrayBuffer> {
  return enc.encode([`${PROTOCOL}/release`, normHash(paymentHash), String(ts)].join('\n'));
}

/** Buyer reports the payer-side receipt (fee, latency) of a payment its own node made. */
export function receiptMessage(paymentHash: string, feeShannons: string, latencyMs: number, ts: number): Uint8Array<ArrayBuffer> {
  return enc.encode([`${PROTOCOL}/receipt`, normHash(paymentHash), feeShannons, String(latencyMs), String(ts)].join('\n'));
}

export function canonicalJson(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(canonicalJson).join(',') + ']';
  const o = v as Record<string, unknown>;
  return (
    '{' +
    Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => JSON.stringify(k) + ':' + canonicalJson(o[k]))
      .join(',') +
    '}'
  );
}

// ---------------------------------------------------------------- manifest

export interface EventInfo {
  id: string;
  name: string;
  date: string; // ISO
  venue: string;
  priceCkb: number;
  seats: number;
  gates: string[];
}

export interface ManifestSeat {
  seat: number;
  gate: string;
  /** Payment hashes the organiser committed to for this seat. Only one can ever be paid and admitted. */
  hashes: string[];
}

export interface ManifestBody {
  v: 1;
  kind: 'doro-manifest';
  event: EventInfo;
  organiserPub: string; // Ed25519, 64 hex
  organiserNode: string; // Fiber node pubkey that receives the payments
  seats: ManifestSeat[];
  issuedAt: number;
}

export interface SignedManifest extends ManifestBody {
  sig: string; // Ed25519 over manifestMessage(body), 128 hex
}

export function manifestMessage(body: ManifestBody): Uint8Array<ArrayBuffer> {
  const { sig: _drop, ...rest } = body as SignedManifest;
  return enc.encode(`${PROTOCOL}/manifest\n` + canonicalJson(rest));
}

export function signManifest(organiserSecret: Uint8Array, body: ManifestBody): SignedManifest {
  return { ...body, sig: toHex(ed25519.sign(manifestMessage(body), organiserSecret)) };
}

export function organiserPubOf(secret: Uint8Array): string {
  return toHex(ed25519.getPublicKey(secret));
}

export function signBinding(organiserSecret: Uint8Array, b: Binding): string {
  return toHex(ed25519.sign(bindMessage(b), organiserSecret));
}

export function verifyBinding(organiserPub: string, b: Binding, sigHex: string): boolean {
  try {
    return ed25519.verify(fromHex(sigHex), bindMessage(b), fromHex(organiserPub));
  } catch {
    return false;
  }
}

/** Short, human-checkable fingerprint of the organiser key (shown on the door and the organiser page). */
export function keyFingerprint(pubHex: string): string {
  const h = toHex(sha256(fromHex(pubHex))).slice(0, 12);
  return `${h.slice(0, 4)}-${h.slice(4, 8)}-${h.slice(8, 12)}`;
}

export function verifyManifest(m: SignedManifest, pinnedOrganiserPub?: string): { ok: true } | { ok: false; reason: string } {
  if (!m || m.kind !== 'doro-manifest' || m.v !== 1) return { ok: false, reason: 'not a Doro manifest' };
  if (pinnedOrganiserPub && pinnedOrganiserPub.toLowerCase() !== m.organiserPub.toLowerCase())
    return { ok: false, reason: 'manifest signed by a different organiser key than the load code' };
  try {
    if (!ed25519.verify(fromHex(m.sig), manifestMessage(m), fromHex(m.organiserPub)))
      return { ok: false, reason: 'manifest signature is invalid' };
  } catch {
    return { ok: false, reason: 'manifest signature is malformed' };
  }
  return { ok: true };
}

// ---------------------------------------------------------------- buyer keys (P-256)

/** WebCrypto exports a P-256 public key as 65 raw bytes; the ticket carries the 33-byte compressed form. */
export function compressP256(raw: Uint8Array): string {
  return toHex(p256.Point.fromBytes(raw).toBytes(true));
}

export function verifyBuyerSig(buyerPub: string, msg: Uint8Array, sig: Uint8Array): boolean {
  try {
    // WebCrypto ECDSA: SHA-256 prehash, IEEE-P1363 r||s, any S.
    return p256.verify(sig, msg, fromHex(buyerPub), { lowS: false, prehash: true, format: 'compact' });
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- ticket QR

export interface Presentation {
  eventId: string;
  seat: number;
  gate: string;
  paymentHash: string;
  preimage: Uint8Array; // 32 bytes; the payment proof
  buyerPub: string;
  organiserSig: string;
  ts: number; // ms
  buyerSig: Uint8Array; // 64 bytes
}

export const QR_PREFIX = 'DORO1:';

function lp(s: string): Uint8Array {
  const b = enc.encode(s);
  if (b.length > 255) throw new Error('field too long');
  return concat(Uint8Array.of(b.length), b);
}

export function encodePresentation(p: Presentation): string {
  if (p.preimage.length !== 32) throw new Error('preimage must be 32 bytes');
  const seat = new Uint8Array(2);
  new DataView(seat.buffer).setUint16(0, p.seat);
  const ts = new Uint8Array(8);
  new DataView(ts.buffer).setBigUint64(0, BigInt(p.ts));
  const bytes = concat(
    Uint8Array.of(1),
    lp(p.eventId),
    seat,
    lp(p.gate),
    fromHex(p.paymentHash),
    p.preimage,
    fromHex(p.buyerPub),
    fromHex(p.organiserSig),
    ts,
    p.buyerSig,
  );
  return QR_PREFIX + b64url(bytes);
}

export function decodePresentation(s: string): Presentation {
  const t = s.trim();
  if (!t.startsWith(QR_PREFIX)) throw new Error('not a Doro ticket');
  const b = fromB64url(t.slice(QR_PREFIX.length));
  let o = 0;
  const take = (n: number) => {
    if (o + n > b.length) throw new Error('ticket code is truncated');
    const r = b.slice(o, o + n);
    o += n;
    return r;
  };
  const dec = new TextDecoder();
  if (take(1)[0] !== 1) throw new Error('unknown ticket version');
  const eventId = dec.decode(take(take(1)[0]!));
  const seat = new DataView(take(2).buffer).getUint16(0);
  const gate = dec.decode(take(take(1)[0]!));
  const paymentHash = '0x' + toHex(take(32));
  const preimage = take(32);
  const buyerPub = toHex(take(33));
  const organiserSig = toHex(take(64));
  const ts = Number(new DataView(take(8).buffer).getBigUint64(0));
  const buyerSig = take(64);
  if (o !== b.length) throw new Error('ticket code has trailing bytes');
  return { eventId, seat, gate, paymentHash, preimage, buyerPub, organiserSig, ts, buyerSig };
}

/** Build a fresh QR string. `sign` is the buyer key (WebCrypto ECDSA P-256 / SHA-256 → 64-byte r||s). */
export async function present(
  t: Omit<Presentation, 'ts' | 'buyerSig'>,
  ts: number,
  sign: (msg: Uint8Array<ArrayBuffer>) => Promise<Uint8Array>,
): Promise<string> {
  const buyerSig = await sign(presentMessage(t.eventId, t.paymentHash, ts));
  return encodePresentation({ ...t, ts, buyerSig });
}

// ---------------------------------------------------------------- the door

export type DoorCode =
  | 'admit'
  | 'not_doro'
  | 'wrong_event'
  | 'unknown_ticket'
  | 'not_paid'
  | 'forged'
  | 'wrong_gate'
  | 'not_your_ticket'
  | 'expired'
  | 'clock_ahead'
  | 'already_used'
  | 'seat_used';

export interface UsedEntry {
  paymentHash: string;
  seat: number;
  gate: string;
  at: number;
}

export interface DoorDecision {
  admit: boolean;
  code: DoorCode;
  /** Short line for the big screen. */
  title: string;
  /** One sentence of detail. */
  reason: string;
  seat?: number;
  gate?: string;
  paymentHash?: string;
  ageMs?: number;
  usedAt?: number;
}

export const DEFAULT_MAX_AGE_MS = 20_000;
export const DEFAULT_MAX_SKEW_MS = 5_000;

const hhmm = (ms: number) => {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

/**
 * Decide ADMIT or REFUSED with no network. Checks, in order:
 * code parses → right event → payment hash is in the signed manifest for that seat →
 * sha256(preimage) = payment hash (paid) → organiser signature binds hash, seat, gate and buyer key →
 * right gate → buyer's signature over (event, hash, ts) → signature is fresh → not used yet.
 * The caller burns the ticket (adds a UsedEntry) when this returns admit.
 */
export function verifyAtDoor(opts: {
  manifest: SignedManifest;
  gate: string;
  qr: string;
  now: number;
  used: UsedEntry[];
  maxAgeMs?: number;
  maxSkewMs?: number;
}): DoorDecision {
  const { manifest: m, gate, now } = opts;
  const maxAge = opts.maxAgeMs ?? DEFAULT_MAX_AGE_MS;
  const maxSkew = opts.maxSkewMs ?? DEFAULT_MAX_SKEW_MS;
  let p: Presentation;
  try {
    p = decodePresentation(opts.qr);
  } catch (e) {
    return { admit: false, code: 'not_doro', title: 'Not a ticket', reason: (e as Error).message };
  }
  const base = { seat: p.seat, gate: p.gate, paymentHash: p.paymentHash };
  if (p.eventId !== m.event.id)
    return { ...base, admit: false, code: 'wrong_event', title: 'Wrong event', reason: `This ticket is for another event (${p.eventId}).` };
  const seat = m.seats.find((s) => s.seat === p.seat);
  if (!seat || !seat.hashes.map(normHash).includes(normHash(p.paymentHash)))
    return { ...base, admit: false, code: 'unknown_ticket', title: 'Unknown ticket', reason: 'Its payment hash is not in this door\'s signed manifest. Reload the manifest if sales opened after loading.' };
  if (paymentHashOf(p.preimage) !== normHash(p.paymentHash))
    return { ...base, admit: false, code: 'not_paid', title: 'Not paid', reason: 'No payment proof: the preimage does not open this payment hash.' };
  if (!verifyBinding(m.organiserPub, { eventId: p.eventId, seat: p.seat, paymentHash: p.paymentHash, buyerPub: p.buyerPub, gate: p.gate }, p.organiserSig))
    return { ...base, admit: false, code: 'forged', title: 'Forged ticket', reason: 'The organiser never bound this seat to this key.' };
  if (p.gate !== seat.gate)
    return { ...base, admit: false, code: 'forged', title: 'Forged ticket', reason: 'The gate on the ticket does not match the manifest.' };
  if (p.gate !== gate)
    return { ...base, admit: false, code: 'wrong_gate', title: 'Wrong gate', reason: `This is gate ${gate}. This ticket enters at gate ${p.gate}.` };
  if (!verifyBuyerSig(p.buyerPub, presentMessage(p.eventId, p.paymentHash, p.ts), p.buyerSig))
    return { ...base, admit: false, code: 'not_your_ticket', title: 'Not your ticket', reason: 'The code was not signed by the key this ticket was sold to.' };
  const age = now - p.ts;
  if (age > maxAge)
    return { ...base, ageMs: age, admit: false, code: 'expired', title: 'Code expired', reason: `Signed ${Math.round(age / 1000)} s ago (limit ${maxAge / 1000} s). A screenshot or a forwarded code?` };
  if (age < -maxSkew)
    return { ...base, ageMs: age, admit: false, code: 'clock_ahead', title: 'Clock mismatch', reason: `The phone's clock is ${Math.round(-age / 1000)} s ahead of the door. Ask the guest to sync time.` };
  const byHash = opts.used.find((u) => normHash(u.paymentHash) === normHash(p.paymentHash));
  if (byHash)
    return { ...base, ageMs: age, usedAt: byHash.at, admit: false, code: 'already_used', title: `Already used at ${hhmm(byHash.at)}`, reason: `Seat ${p.seat} came in at ${hhmm(byHash.at)} through gate ${byHash.gate}.` };
  const bySeat = opts.used.find((u) => u.seat === p.seat);
  if (bySeat)
    return { ...base, ageMs: age, usedAt: bySeat.at, admit: false, code: 'seat_used', title: `Seat used at ${hhmm(bySeat.at)}`, reason: `Seat ${p.seat} was already admitted with another payment.` };
  return { ...base, ageMs: age, admit: true, code: 'admit', title: 'Admit', reason: `Seat ${p.seat} · gate ${p.gate} · paid over Fiber.` };
}
