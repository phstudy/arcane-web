import { deflateSync, inflateSync } from "node:zlib";
import { describe, expect, test } from "vitest";
import { BakedCache, encodeJob, recordPath, texturePath, type BakedStore, type EncodeJob } from "../../src/content/bake/cache";
import { pngImages } from "../../src/content/bake/image";
import { encodeRecord } from "../../src/content/bake/record";
import type { HomeSceneData } from "../../src/content/home-scene";
import type { Deflate } from "../../src/content/bake/png";
import { assetHandlers } from "../../src/content/handlers";
import { Transfer } from "../../src/content/rpc";
import { World } from "../../src/content/world";
import { load, pixels, unityRows } from "../support/make-atlas";
import { unitBundle } from "../support/make-unit";
import { bakeBundle } from "../../src/content/bake/plan";

const zlib: Deflate = { deflate: async (d) => new Uint8Array(deflateSync(d)), inflate: async (d) => new Uint8Array(inflateSync(d)) };

function memoryStore(): Required<BakedStore> & { files: Map<string, Uint8Array> } {
  const files = new Map<string, Uint8Array>();
  return { files, get: async (p) => files.get(p) ?? null, put: async (p, d) => void files.set(p, d) };
}

const C = (n: number) => [n, n, n, 255];
const [a, b, c, d] = [C(10), C(20), C(30), C(40)];

/** fake bitmaps that keep their pixels */
const fakeBitmap = async (rgba: Uint8ClampedArray, width: number, height: number) => ({ width, height, rgba, close() {} }) as unknown as ImageBitmap;
/** baked images as PNGs, bitmaps faked from their pixels */
const images = pngImages(zlib, (p) => fakeBitmap(new Uint8ClampedArray(p.rgba), p.width, p.height));
const pixelsOf = (bitmap: ImageBitmap) => pixels(bitmap as unknown as { width: number; height: number; rgba: Uint8ClampedArray });

describe("BakedCache", () => {
  test("a result made once is baked and answered from the store after, the same value, a Transfer either way", async () => {
    const store = memoryStore();
    const cache = new BakedCache(store, images);
    let made = 0;
    const make = () => (made++, { bundle: "b", pathId: 12345678901234567890n });
    const first = await cache.record("named", ["b", "x"], make);
    expect(first).toBeInstanceOf(Transfer); // as a baked answer is: a caller works on .value, whichever it got
    await cache.flush();
    expect(store.files.has(recordPath("named", ["b", "x"]))).toBe(true);
    const again = await cache.record("named", ["b", "x"], make);
    expect(made).toBe(1);
    expect(again).toBeInstanceOf(Transfer);
    expect(again.value).toEqual(first.value);
    expect([cache.hits, cache.misses]).toEqual([1, 1]);
  });

  test("arguments name the record: a bigint and its decimal string, a trailing undefined, are the same call", () => {
    expect(recordPath("sprite", ["b", 5n])).toBe(recordPath("sprite", ["b", "5"]));
    expect(recordPath("prefab", ["v", undefined])).toBe(recordPath("prefab", ["v"]));
    expect(recordPath("prefab", ["v", "a"])).not.toBe(recordPath("prefab", ["v"]));
  });

  test("a result's arrays are kept as they were when it was made, though the answer moves them away right after", async () => {
    const store = memoryStore();
    const cache = new BakedCache(store, images);
    const positions = new Float32Array([1, 2, 3]);
    const out = await cache.record("unit", ["u/x"], () => new Transfer({ positions }, [positions.buffer]));
    structuredClone(out.value, { transfer: out.transfer as ArrayBuffer[] }); // posted: the buffer is detached here
    expect(positions.length).toBe(0);
    await cache.flush();
    const back = (await cache.get("unit", ["u/x"]))!.value as { positions: Float32Array };
    expect([...back.positions]).toEqual([1, 2, 3]);
  });

  test("a failed write is told, the answer stands", async () => {
    const warned: string[] = [];
    const cache = new BakedCache({ get: async () => null, put: async () => Promise.reject(new Error("quota")) }, images, (m) => warned.push(m));
    expect((await cache.record("named", ["b", "y"], () => 7)).value).toBe(7);
    await cache.flush();
    expect(warned).toEqual([expect.stringContaining("quota")]);
  });
});

describe("asset handlers over baked results", () => {
  test("sprites and textures baked on use answer a world without the bundles (as a web pack does)", async () => {
    const atlas = [[a, b], [c, d]];
    const world = await load([{ id: 10n, width: 2, height: 2, format: 4, data: unityRows(atlas) }], [{ id: 20n, texture: 10n, rect: [0, 1, 1, 1], border: [0, 0, 0, 0] }]);
    const store = memoryStore();
    const cache = new BakedCache(store, images);
    const baking = assetHandlers(world, fakeBitmap, undefined, { cache });
    const rec = (await baking.sprite("atlas", 20n)).value;
    const tex = await baking.texture(rec.texture);
    await cache.flush();
    expect(store.files.has(texturePath(rec.texture))).toBe(true);

    const empty = new World(async () => null);
    const reading = new BakedCache(store, images);
    const packed = assetHandlers(empty, fakeBitmap, undefined, { cache: reading });
    const again = await packed.sprite("atlas", "20"); // baked or made, the answer is a Transfer
    expect(again.value).toEqual(rec);
    const bitmap = (await packed.texture(rec.texture)).value as ImageBitmap;
    expect(pixelsOf(bitmap)).toEqual(pixelsOf(tex.value as ImageBitmap));
    expect(pixelsOf(bitmap)).toEqual(atlas);
    await expect(packed.sprite("atlas", 21n)).rejects.toThrow(/atlas is not in the content set/);
  });

  test("visual sequences are baked one asset at a time", async () => {
    const store = memoryStore();
    const cache = new BakedCache(store, images);
    const empty = new World(async () => null);
    const handlers = assetHandlers(empty, fakeBitmap, undefined, { cache });
    expect(await handlers.visuals(["noslash"])).toEqual({ noslash: null });
    await cache.flush();
    expect(store.files.has(recordPath("visual", ["noslash"]))).toBe(true);
    expect(await handlers.visuals(["noslash"])).toEqual({ noslash: null });
    expect(cache.hits).toBe(1);
  });
});

describe("baking a bundle ahead", () => {
  test("loads it once for all its calls, even when it is larger than the World keeps", async () => {
    const bytes = unitBundle({ hierarchy: false });
    let reads = 0;
    const world = new World(async (name) => (name === "unit_test" ? (reads++, bytes) : null), { maxBytes: 1 });
    const cache = new BakedCache(memoryStore(), images);
    const report = await bakeBundle(world, assetHandlers(world, fakeBitmap, undefined, { cache }), cache, "unit_test");
    expect(report.calls).toBeGreaterThan(2);
    expect(reads).toBe(1);
  });
});

describe("encoding off the asset worker", () => {
  test("results are handed on (copied) instead of encoded here; written by encodeJob, they read back the same", async () => {
    const store = memoryStore();
    const jobs: EncodeJob[] = [];
    const cache = new BakedCache(store, images, undefined, (job) => jobs.push(structuredClone(job)));
    const positions = new Float32Array([1, 2, 3]);
    const out = await cache.record("unit", ["u/y"], () => new Transfer({ positions }, [positions.buffer]));
    structuredClone(out.value, { transfer: out.transfer as ArrayBuffer[] }); // posted to the main thread right after
    expect(store.files.size).toBe(0);
    expect(jobs.map((j) => j.path)).toEqual([recordPath("unit", ["u/y"])]);
    for (const job of jobs) await encodeJob(job, images, store);
    expect([...((await cache.get("unit", ["u/y"]))!.value as { positions: Float32Array }).positions]).toEqual([1, 2, 3]);
  });
});

describe("a call that fails", () => {
  test("is baked as failing: it fails again, with its message, without making it again", async () => {
    const cache = new BakedCache(memoryStore(), images);
    let made = 0;
    const make = () => {
      made++;
      throw new Error("b: no asset named x");
    };
    await expect(cache.record("named", ["b", "x"], make)).rejects.toThrow("b: no asset named x");
    await cache.flush();
    await expect(cache.record("named", ["b", "x"], make)).rejects.toThrow("b: no asset named x");
    expect(made).toBe(1);
  });

  test("for the moment's sake (memory, a read that failed) is not baked: it is made again next time", async () => {
    for (const err of [new RangeError("Array buffer allocation failed"), new DOMException("read failed", "NotReadableError"), Object.assign(new Error("aborted"), { name: "AbortError" })]) {
      const store = memoryStore();
      const cache = new BakedCache(store, images);
      let made = 0;
      const make = () => {
        if (made++ === 0) throw err;
        return 5;
      };
      await expect(cache.record("named", ["b", "y"], make)).rejects.toBe(err);
      await cache.flush();
      expect(store.files.size, err.name).toBe(0);
      expect((await cache.record("named", ["b", "y"], make)).value).toBe(5);
    }
  });
});

describe("a damaged baked file", () => {
  test("a record that does not read is made again (and baked again)", async () => {
    const store = memoryStore();
    const warned: string[] = [];
    const cache = new BakedCache(store, images, (m) => warned.push(m));
    store.files.set(recordPath("named", ["b", "x"]), new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9]));
    expect((await cache.record("named", ["b", "x"], () => 7)).value).toBe(7);
    await cache.flush();
    expect(warned).toEqual([expect.stringContaining("unreadable")]);
    expect(((await cache.get("named", ["b", "x"]))!.value)).toBe(7);
  });

  test("a texture that does not decode is made again from its bundle", async () => {
    const atlas = [[a, b], [c, d]];
    const world = await load([{ id: 10n, width: 2, height: 2, format: 4, data: unityRows(atlas) }], [{ id: 20n, texture: 10n, rect: [0, 1, 1, 1], border: [0, 0, 0, 0] }]);
    const store = memoryStore();
    const cache = new BakedCache(store, { ...images, bitmap: () => Promise.reject(new Error("bad image")) }, () => {});
    const handlers = assetHandlers(world, fakeBitmap, undefined, { cache });
    const rec = (await handlers.sprite("atlas", 20n)).value;
    store.files.set(texturePath(rec.texture), new Uint8Array([0x89, 0x50, 0x4e, 0x47]));
    expect(pixelsOf((await handlers.texture(rec.texture)).value as ImageBitmap)).toEqual(atlas);
  });

  test("a write that fails is counted (background baking then does not mark its bundle done)", async () => {
    const cache = new BakedCache({ get: async () => null, put: async () => Promise.reject(new Error("quota")) }, images, () => {});
    await cache.record("named", ["b", "z"], () => 1);
    await cache.flush();
    expect(cache.failedWrites).toBe(1);
  });
});

describe("the converter version", () => {
  test("covers the bake's code and what it imports, not the importer or the main thread's side", async () => {
    const { converterSources, converterVersion } = await import("../../tools/web-pack/converter-version");
    const files = converterSources();
    for (const f of ["src/content/handlers.ts", "src/content/prefab.ts", "src/content/images.ts", "src/unity/lzma.ts", "src/unity/texture-decoder.ts", "src/content/bake/record.ts", "src/content/bake/png.ts", "src/content/world.ts"]) expect(files).toContain(f);
    for (const f of ["src/content/importer.ts", "src/content/assets.ts", "src/content/store.ts", "src/content/perf.ts"]) expect(files).not.toContain(f);
    expect(converterVersion()).toMatch(/^[0-9a-f]{16}$/);
    expect((await import("../../tools/web-pack/converter-version")).converterPackages()).toContain("@noble/hashes");
    expect((await import("../../tools/web-pack/converter-version")).converterPackages()).toContain("texture2ddecoder-wasm");
  });

  test("follows every way a module loads code: imports, re-exports, side-effect and dynamic imports, workers; not types", async () => {
    const { specifiers } = await import("../../tools/web-pack/converter-version");
    const text = [
      'import { a } from "./a";',
      'import type { B } from "./b";',
      'export * from "./c";',
      'import "./d";',
      'const e = await import("./e");',
      'new Worker(new URL("./f.ts", import.meta.url));',
      'import { sha256 } from "@noble/hashes/sha2.js";',
    ].join("\n");
    expect(specifiers(text).sort()).toEqual(["./a", "./c", "./d", "./e", "./f.ts", "@noble/hashes/sha2.js"]);
  });
});

describe("every asset method is answered without bundles", () => {
  test("each one the handlers classify as baked is baked ahead by the plan, and baked on use", async () => {
    const { HANDLER_BAKING } = await import("../../src/content/handlers");
    const { PLANNED } = await import("../../src/content/bake/plan");
    const { BAKED_METHODS } = await import("../../src/content/bake/cache");
    const baked = Object.entries(HANDLER_BAKING).flatMap(([m, how]) => (how === "baked" ? [m] : []));
    expect([...PLANNED].sort()).toEqual([...baked].sort());
    // on use: each has its record kind (sprite textures and visual sequences are kept under their own kinds)
    for (const m of baked.filter((m) => m !== "texture" && m !== "visuals")) expect(BAKED_METHODS).toContain(m);
  });
});

describe("answers worked on after they are read", () => {
  test("a baked scene whose textures the GPU cannot sample comes back as the scene, its textures decoded (not as the wrapper the baked answer came in)", async () => {
    const store = memoryStore();
    const texture = { name: "t", width: 4, height: 4, gpu: [{ width: 4, height: 4, format: "etc1", levels: [new Uint8Array(8)] }] };
    const scene = { camera: { position: [1, 2, 3] }, arena: { textures: [texture] } };
    store.files.set(recordPath("homeScene", ["env_home_screen"]), await encodeRecord(scene, images));
    const handlers = assetHandlers(new World(async () => null), fakeBitmap, undefined, { cache: new BakedCache(store, images) });
    // no block format told (setGpuFormats): every texture is decoded, so the answer is rebuilt
    const got = await handlers.homeScene("env_home_screen");
    expect(got).toBeInstanceOf(Transfer);
    const value = got.value as unknown as HomeSceneData & { arena: { textures: { rgba?: Uint8Array }[] } };
    expect(value.camera.position).toEqual([1, 2, 3]);
    expect(value.arena.textures[0]!.rgba).toBeInstanceOf(Uint8Array);
  });
});
