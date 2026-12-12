import { deflateSync } from "node:zlib";
import { mkdir, writeFile } from "node:fs/promises";
const crc = (b) => {
  let c = 0xffffffff;
  for (const n of b) {
    c ^= n;
    for (let j = 0; j < 8; j++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  }
  return (c ^ 0xffffffff) >>> 0;
};
function chunk(type, data) {
  const name = Buffer.from(type),
    length = Buffer.alloc(4),
    check = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  check.writeUInt32BE(crc(Buffer.concat([name, data])));
  return Buffer.concat([length, name, data, check]);
}
const n = 128,
  raw = Buffer.alloc(n * (n * 4 + 1));
for (let y = 0; y < n; y++)
  for (let x = 0; x < n; x++) {
    const i = y * (n * 4 + 1) + 1 + x * 4;
    const corner = Math.hypot(
      Math.max(24 - x, 0, x - 103),
      Math.max(24 - y, 0, y - 103),
    );
    const ring = Math.abs(Math.hypot(x - 61, y - 59) - 29) < 5;
    const tail = x > 75 && x < 99 && y > 75 && y < 100 && Math.abs(x - y) < 4;
    const white = ring || tail;
    raw[i] = white ? 255 : Math.round(132 - y * 0.32);
    raw[i + 1] = white ? 255 : Math.round(146 - y * 0.3);
    raw[i + 2] = white ? 255 : 227;
    raw[i + 3] = corner > 24 ? 0 : 255;
  }
const h = Buffer.alloc(13);
h.writeUInt32BE(n, 0);
h.writeUInt32BE(n, 4);
h[8] = 8;
h[9] = 6;
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk("IHDR", h),
  chunk("IDAT", deflateSync(raw)),
  chunk("IEND", Buffer.alloc(0)),
]);
await mkdir("src-tauri/icons", { recursive: true });
await writeFile("src-tauri/icons/icon.png", png);
const ico = Buffer.alloc(22);
ico.writeUInt16LE(1, 2);
ico.writeUInt16LE(1, 4);
ico[6] = 128;
ico[7] = 128;
ico.writeUInt16LE(1, 10);
ico.writeUInt16LE(32, 12);
ico.writeUInt32LE(png.length, 14);
ico.writeUInt32LE(22, 18);
await writeFile("src-tauri/icons/icon.ico", Buffer.concat([ico, png]));
