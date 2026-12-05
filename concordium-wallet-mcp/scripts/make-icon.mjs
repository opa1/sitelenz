// Draws the extension icon (512x512 PNG) from scratch: an original mark, a
// coin ring open on the right, with a payment dot, on a teal-to-indigo tile.
// No dependencies: pixels are computed here and written as a PNG.
import { deflateSync, crc32 } from 'node:zlib';
import { writeFileSync } from 'node:fs';

const SIZE = 512;
const SS = 3; // samples per axis, for smooth edges

const mix = (a, b, t) => a + (b - a) * t;
const clamp = (x) => Math.max(0, Math.min(1, x));

function sample(x, y) {
  // tile with rounded corners
  const r = 110;
  const dx = Math.max(Math.abs(x - SIZE / 2) - (SIZE / 2 - r), 0);
  const dy = Math.max(Math.abs(y - SIZE / 2) - (SIZE / 2 - r), 0);
  if (dx * dx + dy * dy > r * r) return [0, 0, 0, 0];

  const t = clamp((x + y) / (2 * SIZE));
  let color = [mix(12, 62, t), mix(148, 52, t), mix(136, 160, t)]; // teal to indigo

  const cx = SIZE / 2;
  const cy = SIZE / 2;
  const dist = Math.hypot(x - cx, y - cy);
  const angle = Math.atan2(y - cy, x - cx); // 0 = right
  const gap = Math.abs(angle) < 0.62; // the opening of the C
  if (dist > 128 && dist < 178 && !gap) color = [250, 250, 252];
  // round the two ends of the ring
  for (const sign of [-1, 1]) {
    const ex = cx + 153 * Math.cos(sign * 0.62);
    const ey = cy + 153 * Math.sin(sign * 0.62);
    if (Math.hypot(x - ex, y - ey) < 25) color = [250, 250, 252];
  }
  // the payment dot, in the opening
  if (Math.hypot(x - (cx + 150), y - cy) < 34) color = [255, 196, 64];
  return [color[0], color[1], color[2], 255];
}

const raw = Buffer.alloc((SIZE * 4 + 1) * SIZE);
for (let y = 0; y < SIZE; y++) {
  raw[y * (SIZE * 4 + 1)] = 0; // filter: none
  for (let x = 0; x < SIZE; x++) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let sy = 0; sy < SS; sy++) {
      for (let sx = 0; sx < SS; sx++) {
        const [pr, pg, pb, pa] = sample(x + (sx + 0.5) / SS, y + (sy + 0.5) / SS);
        r += pr * pa; g += pg * pa; b += pb * pa; a += pa;
      }
    }
    const o = y * (SIZE * 4 + 1) + 1 + x * 4;
    if (a > 0) {
      raw[o] = Math.round(r / a);
      raw[o + 1] = Math.round(g / a);
      raw[o + 2] = Math.round(b / a);
      raw[o + 3] = Math.round(a / (SS * SS));
    }
  }
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body) >>> 0);
  return Buffer.concat([length, body, crc]);
}

const header = Buffer.alloc(13);
header.writeUInt32BE(SIZE, 0);
header.writeUInt32BE(SIZE, 4);
header[8] = 8; // bit depth
header[9] = 6; // RGBA
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', header),
  chunk('IDAT', deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0)),
]);
writeFileSync(new URL('../icon.png', import.meta.url), png);
console.log(`icon.png: ${png.length} bytes`);
