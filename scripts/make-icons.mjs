// Renders the Doro app icon (the doorway mark: a QR finder square open at the bottom) to PNG without any image library.
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
const inRR = (x, y, x0, y0, x1, y1, r) => {
  const cx = Math.min(Math.max(x, x0 + r), x1 - r), cy = Math.min(Math.max(y, y0 + r), y1 - r);
  return x >= x0 && x <= x1 && y >= y0 && y <= y1 && (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
};
function png(size, pad) {
  const S = size / 64, raw = Buffer.alloc(size * (size * 4 + 1));
  const night = [0x1a, 0x15, 0x17], paper = [0xfb, 0xf7, 0xf5], pink = [0xff, 0x7a, 0xa8];
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const acc = [0, 0, 0, 0];
      for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) {
        const px = (x + (sx + 0.5) / 4) / S, py = (y + (sy + 0.5) / 4) / S;
        // maskable icons keep the mark inside the safe zone
        const u = (px - 32) / (1 - pad) + 32, v = (py - 32) / (1 - pad) + 32;
        if (!(pad > 0 || inRR(px, py, 0, 0, 64, 64, 14))) continue;
        let col = night;
        const ring = inRR(u, v, 9, 9, 55, 55, 11) && !inRR(u, v, 17, 17, 47, 47, 3) && !(v >= 46 && u > 26 && u < 38);
        if (ring) col = pink;
        if (inRR(u, v, 24.5, 23.5, 39.5, 38.5, 3.5)) col = paper;
        acc[0] += col[0]; acc[1] += col[1]; acc[2] += col[2]; acc[3] += 255;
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
