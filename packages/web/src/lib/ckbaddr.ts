// CKB full-format address (RFC 0021, bech32m) from a lock script. Testnet hrp "ckt".
const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
function polymod(values: number[]) {
  const gen = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let chk = 1;
  for (const v of values) {
    const b = chk >>> 25;
    chk = (((chk & 0x1ffffff) << 5) ^ v) >>> 0;
    for (let i = 0; i < 5; i++) if ((b >>> i) & 1) chk = (chk ^ gen[i]!) >>> 0;
  }
  return chk;
}
const hrpExpand = (h: string) => [...[...h].map((c) => c.charCodeAt(0) >> 5), 0, ...[...h].map((c) => c.charCodeAt(0) & 31)];
function toWords(data: Uint8Array) {
  let acc = 0;
  let bits = 0;
  const out: number[] = [];
  for (const v of data) {
    acc = (acc << 8) | v;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out.push((acc >> bits) & 31);
    }
    acc &= (1 << bits) - 1;
  }
  if (bits) out.push((acc << (5 - bits)) & 31);
  return out;
}
const hex = (h: string) => Uint8Array.from((h.replace(/^0x/, '').match(/../g) ?? []).map((x) => parseInt(x, 16)));
export function scriptToAddress(s: { code_hash: string; hash_type: string; args: string }, hrp = 'ckt'): string {
  const ht = { data: 0, type: 1, data1: 2, data2: 4 }[s.hash_type as 'data'] ?? 1;
  const ch = hex(s.code_hash);
  const args = hex(s.args);
  const payload = new Uint8Array(1 + ch.length + 1 + args.length);
  payload[0] = 0;
  payload.set(ch, 1);
  payload[33] = ht;
  payload.set(args, 34);
  const words = toWords(payload);
  const pm = polymod([...hrpExpand(hrp), ...words, 0, 0, 0, 0, 0, 0]) ^ 0x2bc830a3;
  const chk = Array.from({ length: 6 }, (_, i) => (pm >>> (5 * (5 - i))) & 31);
  return hrp + '1' + [...words, ...chk].map((w) => CHARSET[w]).join('');
}
