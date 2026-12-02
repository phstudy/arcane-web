import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { decodeLz4Block } from "../../src/unity/lz4";
import { decodeLzma } from "../../src/unity/lzma";

// Vectors: synthetic payloads compressed by Python's lzma (FORMAT_ALONE, header stripped) and lz4.block
// (tests/fixtures/make_vectors.py); only the compressed bytes and the payload's sha256 are stored.
interface Vector {
  name: string;
  props?: string;
  data: string;
  size: number;
  sha256: string;
}
const vectors = JSON.parse(readFileSync(new URL("../fixtures/lzma-vectors.json", import.meta.url), "utf8")) as {
  lzma: Vector[];
  lz4: Vector[];
};
const b64 = (s: string) => new Uint8Array(Buffer.from(s, "base64"));
const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

describe("decodeLzma", () => {
  test.each(vectors.lzma.map((v) => [v.name, v] as const))("%s", (_name, v) => {
    const out = decodeLzma(b64(v.props!), b64(v.data), v.size);
    expect(out.length).toBe(v.size);
    expect(sha256(out)).toBe(v.sha256);
  });

  const text = vectors.lzma.find((v) => v.name === "text")!;

  test("a corrupted stream throws instead of returning garbage", () => {
    const data = b64(text.data);
    data[0] = 1; // the range coder's first byte is always 0
    expect(() => decodeLzma(b64(text.props!), data, text.size)).toThrow(/lzma/i);
    const flipped = b64(text.data);
    for (let i = 40; i < flipped.length; i += 7) flipped[i]! ^= 0x5a;
    expect(() => decodeLzma(b64(text.props!), flipped, text.size)).toThrow(/lzma/i);
  });

  test("a truncated stream throws", () => {
    const data = b64(text.data);
    expect(() => decodeLzma(b64(text.props!), data.subarray(0, data.length >> 1), text.size)).toThrow(/lzma/i);
  });

  test("bad properties throw", () => {
    expect(() => decodeLzma(new Uint8Array([225, 0, 0, 1, 0]), b64(text.data), text.size)).toThrow(/lzma/i);
    expect(() => decodeLzma(new Uint8Array(4), b64(text.data), text.size)).toThrow(/lzma/i);
  });

  test("an end marker before the expected size throws", () => {
    const short = vectors.lzma.find((v) => v.name === "short")!;
    expect(() => decodeLzma(b64(short.props!), b64(short.data), short.size + 1)).toThrow(/lzma/i);
  });
});

describe("decodeLz4Block", () => {
  test.each(vectors.lz4.map((v) => [v.name, v] as const))("%s", (_name, v) => {
    const out = decodeLz4Block(b64(v.data), v.size);
    expect(out.length).toBe(v.size);
    expect(sha256(out)).toBe(v.sha256);
  });

  test("a block that does not fill the expected size, or overruns it, throws", () => {
    const v = vectors.lz4.find((x) => x.name === "text high_compression")!;
    expect(() => decodeLz4Block(b64(v.data), v.size + 1)).toThrow(/lz4/i);
    expect(() => decodeLz4Block(b64(v.data), v.size - 1)).toThrow(/lz4/i);
    const data = b64(v.data);
    expect(() => decodeLz4Block(data.subarray(0, data.length - 3), v.size)).toThrow(/lz4/i);
  });

  test("an offset pointing before the start throws", () => {
    // token: 1 literal, match length 4; literal 'a'; offset 9
    expect(() => decodeLz4Block(new Uint8Array([0x10, 0x61, 9, 0, 0x00]), 10)).toThrow(/lz4/i);
  });
});
