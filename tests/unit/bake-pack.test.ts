import { createHash } from "node:crypto";
import { deflateSync, inflateSync } from "node:zlib";
import { describe, expect, test } from "vitest";
import type { BakedStore } from "../../src/content/bake/cache";
import { pngImages } from "../../src/content/bake/image";
import { PACK_INDEX, packedStore, type PackIndex } from "../../src/content/bake/pack";
import type { Deflate } from "../../src/content/bake/png";
import { decodeRecord, encodeRecord } from "../../src/content/bake/record";
import { PackWriter, type PackOut } from "../../tools/web-pack/pack-writer";

const zlib: Deflate = { deflate: async (d) => new Uint8Array(deflateSync(d)), inflate: async (d) => new Uint8Array(inflateSync(d)) };
const images = pngImages(zlib);
const hash = (b: Uint8Array) => createHash("sha256").update(b).digest("base64");

/** packs written by PackWriter, read back by packedStore over Blobs (as OPFS files) */
function pack(files: Record<string, Uint8Array>, target?: number) {
  const out: PackOut[] = [];
  const writer = new PackWriter((p) => out.push(p), hash, target);
  for (const [path, data] of Object.entries(files)) writer.add(path, data);
  const index = writer.finish();
  const blobs = new Map(out.map((p) => [p.name, new Blob(p.parts as Uint8Array<ArrayBuffer>[])]));
  blobs.set(index.name, new Blob([index.bytes as Uint8Array<ArrayBuffer>]));
  const loose = new Map<string, Uint8Array>();
  const store = packedStore({ get: async (p) => loose.get(p) ?? null, put: async (p, d) => void loose.set(p, d) }, async (name) => blobs.get(name) ?? null);
  return { store, out, writer, loose, index: JSON.parse(new TextDecoder().decode(index.bytes)) as PackIndex };
}

const ramp = (n: number, seed: number) => Float32Array.from({ length: n }, (_, i) => i * 0.5 + seed);

describe("packs", () => {
  test("every file reads back as it was written: records whole, textures, small records", async () => {
    const shared = ramp(4000, 1);
    const recA = await encodeRecord({ name: "a", positions: shared, uv: ramp(3000, 2), rgba: undefined }, images);
    const recB = await encodeRecord({ name: "b", positions: shared, tex: { width: 8, height: 4, rgba: new Uint8Array(128).fill(7) } }, images);
    const small = await encodeRecord({ n: 1, a: new Uint16Array([1, 2]) }, images);
    const png = await images.encode({ width: 2, height: 2, rgba: new Uint8Array(16).fill(9) }, "ui");
    const files = { "r/unit/a": recA, "r/unit/b": recB, "r/named/s": small, "t/x": png };
    const { store, out, writer } = pack(files);
    for (const [path, data] of Object.entries(files)) expect(await store.get(path), path).toEqual(data);
    // the array both records hold is stored once
    expect(writer.saved).toBe(shared.byteLength);
    // images go to an image pack (stored as they are), the rest to a data pack
    expect(out.map((p) => p.name).sort()).toEqual(["d0", "i0"]);
    const back = (await decodeRecord((await store.get("r/unit/b"))!, images)).value as { positions: Float32Array; tex: { rgba: Uint8Array } };
    expect([...back.positions]).toEqual([...shared]);
    expect(back.tex.rgba).toEqual(new Uint8Array(128).fill(7));
  });

  test("small packs: a record's chunks may lie in packs before its own", async () => {
    const shared = ramp(5000, 3);
    const files: Record<string, Uint8Array> = {};
    for (let i = 0; i < 6; i++) files[`r/unit/${i}`] = await encodeRecord({ i, shared, own: ramp(2000, i) }, images);
    const { store, out, index } = pack(files, 16 << 10);
    expect(out.length).toBeGreaterThan(3);
    expect(index.packs.length).toBe(out.length);
    for (const [path, data] of Object.entries(files)) expect(await store.get(path), path).toEqual(data);
  });

  test("a path not in the packs is read from (and written to) the loose files; a set without packs reads loose only", async () => {
    const { store, loose } = pack({ "t/x": new Uint8Array([1, 2, 3]) });
    expect(await store.get("r/named/none")).toBeNull();
    await store.put!("r/named/new", new Uint8Array([5]));
    expect(loose.get("r/named/new")).toEqual(new Uint8Array([5]));
    expect(await store.get("r/named/new")).toEqual(new Uint8Array([5]));
    const files = new Map([["t/y", new Uint8Array([4])]]);
    const plain: BakedStore = { get: async (p) => files.get(p) ?? null };
    expect(await packedStore(plain, async () => null).get("t/y")).toEqual(new Uint8Array([4]));
  });

  test("an index of another format is refused", async () => {
    const index = new Blob([JSON.stringify({ format: 9, packs: [], entries: {} })]);
    const store = packedStore({ get: async () => null }, async (name) => (name === PACK_INDEX ? index : null));
    await expect(store.get("t/x")).rejects.toThrow(/format 9/);
  });
});
