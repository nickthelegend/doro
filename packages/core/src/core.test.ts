import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import {
  compressP256,
  decodePresentation,
  organiserPubOf,
  paymentHashOf,
  present,
  signBinding,
  signManifest,
  verifyAtDoor,
  verifyManifest,
  type SignedManifest,
  type UsedEntry,
} from './index.ts';

const subtle = webcrypto.subtle;

async function buyerKey() {
  const kp = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
  const raw = new Uint8Array(await subtle.exportKey('raw', kp.publicKey));
  const pub = compressP256(raw);
  const sign = async (m: Uint8Array<ArrayBuffer>) => new Uint8Array(await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, kp.privateKey, m));
  return { pub, sign };
}

const orgSk = webcrypto.getRandomValues(new Uint8Array(32));
const orgPub = organiserPubOf(orgSk);
const preimage = webcrypto.getRandomValues(new Uint8Array(32));
const hash = paymentHashOf(preimage);
const other = paymentHashOf(webcrypto.getRandomValues(new Uint8Array(32)));

const manifest: SignedManifest = signManifest(orgSk, {
  v: 1,
  kind: 'doro-manifest',
  event: { id: 'ev1', name: 'Builders Night', date: '2026-12-18T19:00:00Z', venue: 'Roof', priceCkb: 5, seats: 2, gates: ['A', 'B'] },
  organiserPub: orgPub,
  organiserNode: '02aa',
  seats: [
    { seat: 1, gate: 'A', hashes: [hash] },
    { seat: 2, gate: 'B', hashes: [other] },
  ],
  issuedAt: 1,
});

test('manifest signature verifies and pins', () => {
  assert.deepEqual(verifyManifest(manifest), { ok: true });
  assert.equal(verifyManifest(manifest, '00'.repeat(32)).ok, false);
  const tampered = { ...manifest, seats: [{ seat: 1, gate: 'A', hashes: [other] }] };
  assert.equal(verifyManifest(tampered).ok, false);
});

test('door decisions', async () => {
  const k = await buyerKey();
  const sig = signBinding(orgSk, { eventId: 'ev1', seat: 1, paymentHash: hash, buyerPub: k.pub, gate: 'A' });
  const t = { eventId: 'ev1', seat: 1, gate: 'A', paymentHash: hash, preimage, buyerPub: k.pub, organiserSig: sig };
  const now = Date.now();
  const used: UsedEntry[] = [];

  const qr = await present(t, now - 1000, k.sign);
  assert.ok(qr.length < 400, `qr length ${qr.length}`);
  assert.equal(decodePresentation(qr).seat, 1);
  const ok = verifyAtDoor({ manifest, gate: 'A', qr, now, used });
  assert.equal(ok.code, 'admit');
  used.push({ paymentHash: hash, seat: 1, gate: 'A', at: now });

  const again = verifyAtDoor({ manifest, gate: 'A', qr: await present(t, now, k.sign), now, used });
  assert.equal(again.code, 'already_used');

  const stale = verifyAtDoor({ manifest, gate: 'A', qr: await present(t, now - 25_000, k.sign), now, used: [] });
  assert.equal(stale.code, 'expired');

  const thief = await buyerKey();
  const wrongKey = verifyAtDoor({ manifest, gate: 'A', qr: await present(t, now, thief.sign), now, used: [] });
  assert.equal(wrongKey.code, 'not_your_ticket');

  const swapped = verifyAtDoor({ manifest, gate: 'A', qr: await present({ ...t, buyerPub: thief.pub }, now, thief.sign), now, used: [] });
  assert.equal(swapped.code, 'forged');

  const unpaid = verifyAtDoor({ manifest, gate: 'A', qr: await present({ ...t, preimage: new Uint8Array(32) }, now, k.sign), now, used: [] });
  assert.equal(unpaid.code, 'not_paid');

  const gateB = verifyAtDoor({ manifest, gate: 'B', qr: await present(t, now, k.sign), now, used: [] });
  assert.equal(gateB.code, 'wrong_gate');

  const otherEvent = verifyAtDoor({ manifest: { ...manifest, event: { ...manifest.event, id: 'ev2' } }, gate: 'A', qr: await present(t, now, k.sign), now, used: [] });
  assert.equal(otherEvent.code, 'wrong_event');

  assert.equal(verifyAtDoor({ manifest, gate: 'A', qr: 'hello', now, used: [] }).code, 'not_doro');
});
