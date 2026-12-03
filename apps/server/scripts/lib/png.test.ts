import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { decodePng } from "./png.js";

function chunk(type: string, body: Uint8Array): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.length, 0);
  head.write(type, 4, "ascii");
  return Buffer.concat([head, body, Buffer.alloc(4)]); // CRC unchecked by the decoder
}

/** Encode an 8-bit image, filtering row y with `filters[y]` (0–4). */
function encode(width: number, rows: number[][], channels: 3 | 4, filters: number[]): Buffer {
  const bpp = channels;
  const stride = width * bpp;
  const raw: number[] = [];
  rows.forEach((row, y) => {
    const f = filters[y]!;
    raw.push(f);
    for (let x = 0; x < stride; x++) {
      const left = x >= bpp ? row[x - bpp]! : 0;
      const up = y > 0 ? rows[y - 1]![x]! : 0;
      const upLeft = x >= bpp && y > 0 ? rows[y - 1]![x - bpp]! : 0;
      const p = left + up - upLeft;
      const [pa, pb, pc] = [Math.abs(p - left), Math.abs(p - up), Math.abs(p - upLeft)];
      const paeth = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
      const pred = [0, left, up, (left + up) >> 1, paeth][f]!;
      raw.push((row[x]! - pred) & 0xff);
    }
  });
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(rows.length, 4);
  ihdr[8] = 8;
  ihdr[9] = channels === 3 ? 2 : 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(Buffer.from(raw))),
    chunk("IEND", new Uint8Array()),
  ]);
}

describe("decodePng", () => {
  // 3×5 RGB with varied values so every predictor actually matters.
  const rows = Array.from({ length: 5 }, (_, y) =>
    Array.from({ length: 9 }, (_, x) => (x * 37 + y * 91 + x * y * 13) & 0xff),
  );

  it("reverses all five scanline filters", () => {
    const png = decodePng(encode(3, rows, 3, [0, 1, 2, 3, 4]));
    expect(png).toMatchObject({ width: 3, height: 5, channels: 3 });
    expect([...png.data]).toEqual(rows.flat());
  });

  it("decodes RGBA", () => {
    const rgba = rows.map((r) => [...r, 1, 2, 3].slice(0, 12));
    const png = decodePng(encode(3, rgba, 4, [4, 3, 2, 1, 0]));
    expect(png.channels).toBe(4);
    expect([...png.data]).toEqual(rgba.flat());
  });

  it("rejects non-PNGs and unsupported formats", () => {
    expect(() => decodePng(new Uint8Array(16))).toThrow("not a PNG");
    const palette = encode(3, rows, 3, [0, 0, 0, 0, 0]);
    palette[8 + 8 + 9] = 3; // IHDR colour type → indexed
    expect(() => decodePng(palette)).toThrow("unsupported PNG");
  });
});
