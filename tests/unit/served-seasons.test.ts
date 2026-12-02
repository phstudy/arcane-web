import { sha256 } from "@noble/hashes/sha2.js";
import { describe, expect, test } from "vitest";
import { applyGamedataDelta, readSeasonWindows, servedSeasonWindows } from "../../src/content/served-seasons";

/** A tiny gamedata .bin: a root table whose field 14 is a vector of season tables (id: field 0, begin: 5, end: 13). */
function gamedataBin(seasons: { id: bigint; begin: number; end: number }[]): Uint8Array {
  const buf = new Uint8Array(4096);
  const dv = new DataView(buf.buffer);
  // root vtable at 8: 15 fields; root table at 48 (soffset, then the vector's uoffset at +4)
  const rootVt = 8;
  dv.setUint16(rootVt, 4 + 2 * 15, true);
  dv.setUint16(rootVt + 2, 8, true);
  dv.setUint16(rootVt + 4 + 2 * 14, 4, true);
  const root = 48;
  dv.setUint32(0, root, true);
  dv.setInt32(root, root - rootVt, true);
  const vec = 64;
  dv.setUint32(root + 4, vec - (root + 4), true);
  dv.setUint32(vec, seasons.length, true);
  // one season vtable shared by every season table: id at +4, begin at +12, end at +16
  const vt = 128;
  dv.setUint16(vt, 4 + 2 * 14, true);
  dv.setUint16(vt + 2, 20, true);
  dv.setUint16(vt + 4 + 2 * 0, 4, true);
  dv.setUint16(vt + 4 + 2 * 5, 12, true);
  dv.setUint16(vt + 4 + 2 * 13, 16, true);
  seasons.forEach((s, i) => {
    const t = 256 + i * 32;
    const slot = vec + 4 + 4 * i;
    dv.setUint32(slot, t - slot, true);
    dv.setInt32(t, t - vt, true);
    dv.setBigUint64(t + 4, s.id, true);
    dv.setUint32(t + 12, s.begin, true);
    dv.setUint32(t + 16, s.end, true);
  });
  return buf;
}

/** A delta in the server's format: the changed runs of `served` against `original`. */
function deltaOf(original: Uint8Array, served: Uint8Array, runs: [number, number][]): Uint8Array {
  const parts: number[] = [0x41, 0x47, 0x44, 0x31, ...sha256(original)];
  const u32 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
  parts.push(...u32(served.length), ...u32(runs.length));
  for (const [off, len] of runs) parts.push(...u32(off), ...u32(len), ...served.subarray(off, off + len));
  return Uint8Array.from(parts);
}

const ORIGINAL = [
  { id: 11n, begin: 1_600_000_000, end: 1_601_000_000 },
  { id: 9_007_199_254_740_993n, begin: 1_602_000_000, end: 1_603_000_000 },
];

describe("served passholder seasons", () => {
  test("reads every season's id and window in order (ids past 2^53 kept exact)", () => {
    expect(readSeasonWindows(gamedataBin(ORIGINAL))).toEqual(ORIGINAL);
  });

  test("the server's delta rewrites the windows; the content set's own copy is not changed", () => {
    const original = gamedataBin(ORIGINAL);
    const rotated = [ORIGINAL[0]!, { ...ORIGINAL[1]!, begin: 1_790_000_000, end: 1_791_000_000 }];
    const served = gamedataBin(rotated);
    const at = 256 + 32 + 12;
    const delta = deltaOf(original, served, [[at, 8]]);
    expect(servedSeasonWindows(original, delta)).toEqual(rotated);
    expect(readSeasonWindows(original)).toEqual(ORIGINAL);
    expect(servedSeasonWindows(original, null)).toEqual(ORIGINAL);
  });

  test("a delta may append past the original's end", () => {
    const original = gamedataBin(ORIGINAL);
    const served = new Uint8Array(original.length + 4);
    served.set(original);
    served.set([1, 2, 3, 4], original.length);
    expect([...applyGamedataDelta(original, deltaOf(original, served, [[original.length, 4]])).subarray(original.length)]).toEqual([1, 2, 3, 4]);
  });

  test("a delta of another gamedata, a cut one or one with bytes after its runs is refused", () => {
    const original = gamedataBin(ORIGINAL);
    const served = gamedataBin([{ ...ORIGINAL[0]!, end: 1 }, ORIGINAL[1]!]);
    const good = deltaOf(original, served, [[256 + 16, 4]]);
    expect(() => applyGamedataDelta(gamedataBin([ORIGINAL[0]!]), good)).toThrow(/another gamedata/);
    expect(() => applyGamedataDelta(original, good.subarray(0, good.length - 2))).toThrow(/out of range|cut short/);
    expect(() => applyGamedataDelta(original, Uint8Array.from([...good, 0]))).toThrow(/after the gamedata delta/);
    expect(() => applyGamedataDelta(original, Uint8Array.from([1, 2, 3]))).toThrow(/not a gamedata delta/);
  });
});
