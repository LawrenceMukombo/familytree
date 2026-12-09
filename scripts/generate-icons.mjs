import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

// Pure-Node PNG encoder for crisp PWA & launcher icons
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crcBuf]);
}

function createIconPng(size) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const cx = size / 2;
  const cy = size / 2;

  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 4 + 1);
    raw[rowStart] = 0; // filter none
    for (let x = 0; x < size; x++) {
      const idx = rowStart + 1 + x * 4;
      // Warm forest emerald background (#1B4332) with soft rounded inner tree emblem (#D8F3DC & #95D5B2)
      let r = 27, g = 67, b = 50, a = 255;

      const nx = (x - cx) / (size * 0.42);
      const ny = (y - cy) / (size * 0.42);
      const dist = Math.hypot(nx, ny);

      if (dist < 0.85) {
        r = 35; g = 87; b = 64;
      }
      // Trunk
      if (Math.abs(nx) < 0.08 && ny > -0.15 && ny < 0.58) {
        r = 244; g = 232; b = 209;
      }
      // 3 connected family canopy nodes
      const dTop = Math.hypot(nx, ny + 0.36);
      const dLeft = Math.hypot(nx + 0.34, ny - 0.02);
      const dRight = Math.hypot(nx - 0.34, ny - 0.02);
      if (dTop < 0.24 || dLeft < 0.21 || dRight < 0.21) {
        r = 149; g = 213; b = 178;
      }
      if (dTop < 0.13 || dLeft < 0.11 || dRight < 0.11) {
        r = 232; g = 248; b = 238;
      }

      raw[idx] = r;
      raw[idx + 1] = g;
      raw[idx + 2] = b;
      raw[idx + 3] = a;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = zlib.deflateSync(raw);
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', idat),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

const outDir = path.join(process.cwd(), 'web', 'public', 'icons');
fs.mkdirSync(outDir, { recursive: true });
for (const size of [192, 512]) {
  fs.writeFileSync(path.join(outDir, `icon-${size}.png`), createIconPng(size));
}
console.log('Generated PWA PNG icons in web/public/icons/');
