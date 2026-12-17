// The buyer key: ECDSA P-256 made by WebCrypto with extractable=false, kept in IndexedDB.
// The page can ask it to sign, but nothing (not even this code) can read the private key out.
import { createStore, get, set } from 'idb-keyval';
import { compressP256 } from '@doro/core';

const keys = createStore('doro-keys', 'keys');

export async function newBuyerKey(): Promise<string> {
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
  const pub = compressP256(new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey)));
  await set(pub, kp, keys);
  return pub;
}

export async function signWith(pub: string, msg: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  const kp = await get<CryptoKeyPair>(pub, keys);
  if (!kp) throw new Error('This ticket\'s key is not on this phone.');
  return new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, kp.privateKey, msg));
}

export async function keyIsLocked(pub: string): Promise<boolean> {
  const kp = await get<CryptoKeyPair>(pub, keys);
  return !!kp && kp.privateKey.extractable === false;
}
