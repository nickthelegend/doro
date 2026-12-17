// Renders the Doro app icon (ticket stub with a green admit dot) to PNG without any image library.
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
function png(size, pad) {
  const S = size / 64, raw = Buffer.alloc(size * (size * 4 + 1));
  const ink = [0x12, 0x11, 0x10], paper = [0xf4, 0xef, 0xe6], green = [0x18, 0xb2, 0x6b];
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      // sample 4x4 for anti-aliasing
      let acc = [0, 0, 0, 0];
      for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) {
        const u = ((x + (sx + 0.5) / 4) / S - 32) / (1 - pad) + 32, v = ((y + (sy + 0.5) / 4) / S - 32) / (1 - pad) + 32;
        const px = (x + (sx + 0.5) / 4) / S, py = (y + (sy + 0.5) / 4) / S;
        const r = 14, inRound = (() => { const cx = Math.min(Math.max(px, r), 64 - r), cy = Math.min(Math.max(py, r), 64 - r); return pad > 0 || (px - cx) ** 2 + (py - cy) ** 2 <= r * r; })();
        let col = null, a = 0;
        if (inRound) { col = ink; a = 1; }
        const inStub = u >= 14 && u <= 50 && v >= 18 && v <= 46 && !((u - 14) ** 2 + (v - 32) ** 2 < 25) && !((u - 50) ** 2 + (v - 32) ** 2 < 25);
        if (inStub) col = paper;
        if ((u - 32) ** 2 + (v - 32) ** 2 <= 36) col = green;
        if (col && a) { acc[0] += col[0]; acc[1] += col[1]; acc[2] += col[2]; acc[3] += 255; }
      }
      const o = y * (size * 4 + 1) + 1 + x * 4;
      const n = acc[3] / 255;
      raw[o] = n ? acc[0] / n : 0; raw[o + 1] = n ? acc[1] / n : 0; raw[o + 2] = n ? acc[2] / n : 0; raw[o + 3] = acc[3] / 16;
    }
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const out = process.argv[2];
writeFileSync(`${out}/icon-192.png`, png(192, 0));
writeFileSync(`${out}/icon-512.png`, png(512, 0));
writeFileSync(`${out}/icon-maskable-512.png`, png(512, 0.2));
console.log('icons written to', out);
