import { deflateSync, inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { decodePng, encodePng, PngError, type Deflate } from "../../src/content/bake/png";
import { pngImages } from "../../src/content/bake/image";
import { decodeRecord, encodeRecord, RecordError } from "../../src/content/bake/record";

const zlib: Deflate = { deflate: async (d) => new Uint8Array(deflateSync(d)), inflate: async (d) => new Uint8Array(inflateSync(d)) };
const images = pngImages(zlib);

/** a w × h image whose pixels differ in every channel (all five filters get used) */
function pattern(w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h * 4);
  for (let i = 0; i < out.length; i++) out[i] = (i * 31 + ((i / (w * 4)) | 0) * 17) & 0xff;
  return out;
}

describe("baked PNG", () => {
  it("decodes what it encodes, pixel for pixel", async () => {
    for (const [w, h] of [[1, 1], [3, 2], [17, 9], [64, 64]] as const) {
      const rgba = pattern(w, h);
      const png = await encodePng(rgba, w, h, zlib);
      expect(png.subarray(1, 4)).toEqual(new TextEncoder().encode("PNG"));
      const back = await decodePng(png, zlib);
      expect([back.width, back.height]).toEqual([w, h]);
      expect(back.rgba).toEqual(rgba);
    }
  });

  it("round-trips flat and gradient images (filters 1 to 4 chosen)", async () => {
    const w = 32;
    const h = 8;
    const grad = new Uint8Array(w * h * 4).map((_, i) => ((i >> 2) % w) * 8 + ((i >> 2) / w) * 3);
    for (const rgba of [new Uint8Array(w * h * 4).fill(200), grad]) expect((await decodePng(await encodePng(rgba, w, h, zlib), zlib)).rgba).toEqual(rgba);
  });

  it("refuses pixels that are not width × height × 4 bytes, and files that are not PNGs", async () => {
    await expect(encodePng(new Uint8Array(5), 1, 1, zlib)).rejects.toThrow(PngError);
    await expect(decodePng(new Uint8Array(20), zlib)).rejects.toThrow(PngError);
  });
});

describe("baked record", () => {
  it("gives back plain data, typed arrays, bigints, undefined and Maps", async () => {
    const shared = new Float32Array([1, 2.5, -3]);
    const value = {
      name: "x",
      n: 3,
      list: [1, "a", null, true],
      id: 123456789012345678901n,
      missing: undefined,
      arrays: { f: shared, again: shared, i: new Uint16Array([1, 65535]), b: new Uint8Array(0), big: new BigInt64Array([-5n]) },
      map: new Map<unknown, unknown>([["k", { v: 1n }], [2, [shared]]]),
      dollars: { $a: 1, $p: "x", $f: "NaN" },
      odd: [NaN, Infinity, -Infinity, -0.5],
    };
    const { value: back, transfer: buffers } = await decodeRecord(await encodeRecord(value, images), images);
    expect(back).toEqual(value);
    const b = back as typeof value;
    expect(b.arrays.again).toBe(b.arrays.f); // stored once, one array again
    expect("missing" in b).toBe(true);
    expect(b.arrays.f).toBeInstanceOf(Float32Array);
    expect(new Set(buffers).size).toBe(buffers.length); // each buffer once: a transfer list
  });

  it("stores an RGBA image's pixels as an image file and reads them back exactly", async () => {
    const rgba = new Uint8ClampedArray(pattern(40, 30));
    const tex = { name: "t", width: 40, height: 30, rgba };
    const file = await encodeRecord({ textures: [tex] }, images);
    expect(file.length).toBeLessThan(rgba.length); // compressed, not raw
    const { value } = await decodeRecord(file, images);
    const back = (value as { textures: (typeof tex)[] }).textures[0]!;
    expect(back.rgba).toBeInstanceOf(Uint8ClampedArray);
    expect(back.rgba).toEqual(rgba);
  });

  it("refuses values it cannot give back the same, naming where", async () => {
    await expect(encodeRecord({ a: [new Set([1])] }, images)).rejects.toThrow(/value\.a\[0\]: Set/);
    await expect(decodeRecord(new Uint8Array(12), images)).rejects.toThrow(RecordError);
  });
});
