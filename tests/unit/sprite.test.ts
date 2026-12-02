import { describe, expect, test } from "vitest";
import { Assets, type WorkerPort } from "../../src/content/assets";
import { assetHandlers } from "../../src/content/handlers";
import { serve, type Request } from "../../src/content/rpc";
import type { World } from "../../src/content/world";
import { decodeTexture } from "../../src/unity/texture";
import { spriteImage, spriteUvs } from "../../src/unity/sprite";
import { load, noStream, pixels, unityRows } from "../support/make-atlas";

describe("decodeTexture", () => {
  test("RGB24 and RGBA32 come out top row first", async () => {
    const rgb = await decodeTexture({ m_Width: 2, m_Height: 2, m_TextureFormat: 3, "image data": unityRows([[[1, 2, 3], [4, 5, 6]], [[7, 8, 9], [10, 11, 12]]]), m_StreamData: noStream });
    expect(pixels(rgb)).toEqual([
      [[1, 2, 3, 255], [4, 5, 6, 255]],
      [[7, 8, 9, 255], [10, 11, 12, 255]],
    ]);
    const top = [[1, 2, 3, 4], [5, 6, 7, 8]];
    const bottom = [[9, 10, 11, 12], [13, 14, 15, 16]];
    const rgba = await decodeTexture({ m_Width: 2, m_Height: 2, m_TextureFormat: 4, "image data": unityRows([top, bottom]), m_StreamData: noStream });
    expect(pixels(rgba)).toEqual([top, bottom]);
  });

  test("an unsupported format is named", async () => {
    await expect(decodeTexture({ m_Width: 1, m_Height: 1, m_TextureFormat: 13, "image data": new Uint8Array(2), m_StreamData: noStream })).rejects.toThrow("texture format 13");
  });

  test("streamed data needs its resource file", async () => {
    const tex = { m_Width: 1, m_Height: 1, m_TextureFormat: 4, "image data": new Uint8Array(0), m_StreamData: { offset: 0n, size: 4, path: "archive:/CAB-x/CAB-x.resS" } };
    await expect(decodeTexture(tex, () => undefined)).rejects.toThrow("CAB-x.resS");
  });
});

// A 4x4 RGBA32 atlas (top row first): letters mark pixels.
const C = (n: number) => [n, n, n, 255];
const [a, b, c, d, e, f, z] = [C(10), C(20), C(30), C(40), C(50), C(60), C(0)];

describe("spriteImage", () => {
  test("crops a plain sprite and a rotated one upright, streamed from the .resS", async () => {
    // plain sprite: the 2x1 [a b] at the top left (Unity rect: x 0, y 3 from the bottom)
    // rotated sprite (kSPRRotate90): the upright 3x2 [[a b c] [d e f]] stored turned clockwise in the bottom right 2x3
    const atlas = [
      [a, b, z, z],
      [z, z, d, a],
      [z, z, e, b],
      [z, z, f, c],
    ];
    const world = await load(
      [{ id: 10n, width: 4, height: 4, format: 4, data: unityRows(atlas), streamAt: 16 }],
      [
        { id: 20n, texture: 10n, rect: [0, 3, 2, 1], border: [1, 2, 3, 4] },
        { id: 21n, texture: 10n, rect: [2, 0, 2, 3], settingsRaw: 64 | (4 << 2) | 1 },
      ],
    );
    const plain = await spriteImage(world, world.locate("atlas", 20n));
    expect(pixels(plain)).toEqual([[a, b]]);
    expect(plain.border).toEqual([1, 2, 3, 4]);
    expect(plain.ppu).toBe(100);
    const rotated = await spriteImage(world, world.locate("atlas", 21n));
    expect(pixels(rotated)).toEqual([
      [a, b, c],
      [d, e, f],
    ]);
  });

  test("the other packing rotations and fractional rects", async () => {
    const atlas = [
      [a, b, z, z],
      [c, d, z, z],
      [z, z, z, z],
      [z, z, z, z],
    ];
    const tex = [{ id: 10n, width: 4, height: 4, format: 4, data: unityRows(atlas) }];
    const rect: [number, number, number, number] = [0.2, 2.1, 1.7, 1.8]; // rounds to x 0..2, y 2..4
    const world = await load(tex, [1, 2, 3, 0].map((rot, i) => ({ id: BigInt(30 + i), texture: 10n, rect, settingsRaw: (rot << 2) | 1 })));
    const img = async (id: bigint) => pixels(await spriteImage(world, world.locate("atlas", id)));
    expect(await img(30n)).toEqual([[b, a], [d, c]]); // flip horizontal: mirrored left to right
    expect(await img(31n)).toEqual([[c, d], [a, b]]); // flip vertical
    expect(await img(32n)).toEqual([[d, c], [b, a]]); // rotate 180
    expect(await img(33n)).toEqual([[a, b], [c, d]]); // not rotated
  });

  test("a decoded atlas is decoded once, kept with its bundle and counted in the world's bytes", async () => {
    const atlas = [
      [a, b],
      [c, d],
    ];
    const world = await load([{ id: 10n, width: 2, height: 2, format: 4, data: unityRows(atlas) }], [
      { id: 40n, texture: 10n, rect: [0, 0, 1, 1] },
      { id: 41n, texture: 10n, rect: [1, 1, 1, 1] },
    ]);
    await spriteImage(world, world.locate("atlas", 40n));
    const once = world.bytesHeld;
    const parses = world.parses;
    await spriteImage(world, world.locate("atlas", 41n));
    expect(world.parses).toBe(parses + 1); // the second sprite, not the texture again
    const sprite41 = world.locate("atlas", 41n);
    expect(world.bytesHeld - once).toBe(sprite41.sf.objects.get(41n)!.byteSize); // the sprite parsed, no second atlas
    const fresh = await load([{ id: 10n, width: 2, height: 2, format: 4, data: unityRows(atlas) }], [{ id: 40n, texture: 10n, rect: [0, 0, 1, 1] }]);
    const before = fresh.bytesHeld;
    fresh.read(fresh.locate("atlas", 10n).sf, 10n);
    fresh.read(fresh.locate("atlas", 40n).sf, 40n);
    const parsed = fresh.bytesHeld;
    await spriteImage(fresh, fresh.locate("atlas", 40n));
    expect(parsed).toBeGreaterThan(before);
    expect(fresh.bytesHeld - parsed).toBe(2 * 2 * 4); // the decoded atlas
  });

  test("an ETC1 texture takes its alpha from the alpha texture's red channel", async () => {
    // one ETC1 block, individual mode, base (136, 68, 34), every pixel index 0 (+2)
    const etc = new Uint8Array([0x84, 0x42, 0x20, 0x00, 0, 0, 0, 0]);
    const alphaRows = [0, 1, 2, 3].map((y) => [0, 1, 2, 3].map((x) => [x * 60 + y, 7, 7]));
    const world = await load(
      [
        { id: 10n, width: 4, height: 4, format: 34, data: etc },
        { id: 11n, width: 4, height: 4, format: 3, data: unityRows(alphaRows) },
      ],
      [{ id: 20n, texture: 10n, alpha: 11n, rect: [0, 0, 2, 2] }],
    );
    const img = await spriteImage(world, world.locate("atlas", 20n));
    expect(pixels(img)).toEqual([
      [[138, 70, 36, 2], [138, 70, 36, 62]],
      [[138, 70, 36, 3], [138, 70, 36, 63]],
    ]);
  });
});

describe("Assets.image", () => {
  /** the asset handlers over `world` on a port in this thread; bitmaps are fakes that keep their pixels */
  function assetsOver(world: World) {
    const made: { width: number; height: number; rgba: Uint8ClampedArray; closed: boolean }[] = [];
    const fakeBitmap = async (rgba: Uint8ClampedArray, width: number, height: number) => {
      const m = { width, height, rgba, closed: false };
      made.push(m);
      return { width, height, close: () => (m.closed = true) } as unknown as ImageBitmap;
    };
    const transfers: Transferable[][] = [];
    const handlers = assetHandlers(world, fakeBitmap);
    const port: WorkerPort = {
      onmessage: null,
      postMessage(msg) {
        void serve(handlers, { postMessage: (m, t = []) => (transfers.push(t), port.onmessage?.({ data: m } as MessageEvent)) })(msg as Request);
      },
    };
    return { assets: new Assets(port), made, transfers };
  }

  test("a sprite comes as its atlas's bitmap and its rectangle in it; a Texture2D whole, without border", async () => {
    const atlas = [[a, b], [c, d]];
    const world = await load([{ id: 10n, width: 2, height: 2, format: 4, data: unityRows(atlas) }], [{ id: 20n, texture: 10n, rect: [0, 0, 2, 1], border: [1, 0, 1, 0] }]);
    const { assets, made, transfers } = assetsOver(world);
    const out = await assets.image("atlas", "20");
    expect(out.rect).toEqual([0, 1, 2, 1]); // the bottom row (Unity's y counts from the bottom)
    expect(out.border).toEqual([1, 0, 1, 0]);
    expect(out.ppu).toBe(100);
    expect(pixels(made[0]!)).toEqual(atlas); // the whole atlas, decoded once
    expect(transfers.at(-1)).toContain(out.bitmap);
    const tex = await assets.image("atlas", 10n);
    expect(tex.bitmap).toBe(out.bitmap); // the same texture: the same bitmap
    expect([tex.rect, tex.border, tex.ppu]).toEqual([[0, 0, 2, 2], [0, 0, 0, 0], 100]);
    expect(made).toHaveLength(1);
  });

  test("a tight sprite (its transparent margins trimmed off by the packer) says what was trimmed on each side", async () => {
    // the whole sprite is 4 × 4; the packer kept its 2 × 3 middle, 1 from the left and 1 from the bottom (Unity's y up)
    const world = await load([{ id: 10n, width: 4, height: 4, format: 4, data: unityRows([[a, b, c, d], [a, b, c, d], [a, b, c, d], [a, b, c, d]]) }], [
      { id: 20n, texture: 10n, rect: [1, 1, 2, 3], whole: [4, 4], offset: [1, 1], border: [2, 2, 2, 1] },
    ]);
    const { assets } = assetsOver(world);
    const out = await assets.image("atlas", 20n);
    expect(out.rect).toEqual([1, 0, 2, 3]);
    expect(out.pad).toEqual([1, 1, 1, 0]); // left, bottom, right, top
    expect(out.border).toEqual([2, 2, 2, 1]); // of the whole sprite
  });

  test("the texture's bitmap is closed when the last sprite drawn from it is closed, and fetched again after", async () => {
    const world = await load([{ id: 10n, width: 2, height: 2, format: 4, data: unityRows([[a, b], [c, d]]) }], [
      { id: 20n, texture: 10n, rect: [0, 0, 1, 1] },
      { id: 21n, texture: 10n, rect: [1, 1, 1, 1] },
    ]);
    const { assets, made } = assetsOver(world);
    const [one, two] = await Promise.all([assets.image("atlas", 20n), assets.image("atlas", 21n)]);
    expect(made).toHaveLength(1);
    one.close();
    one.close(); // twice: once counted
    expect(made[0]!.closed).toBe(false);
    two.close();
    await Promise.resolve();
    expect(made[0]!.closed).toBe(true);
    await assets.image("atlas", 20n);
    expect(made).toHaveLength(2);
  });

  test("a turned sprite comes upright as a texture of its own; an alpha texture is merged into its atlas", async () => {
    const etc = new Uint8Array([0x84, 0x42, 0x20, 0x00, 0, 0, 0, 0]);
    const alphaRows = [0, 1, 2, 3].map((y) => [0, 1, 2, 3].map((x) => [x * 60 + y, 7, 7]));
    const atlas = [
      [a, b, z, z],
      [z, z, d, a],
      [z, z, e, b],
      [z, z, f, c],
    ];
    const world = await load(
      [
        { id: 10n, width: 4, height: 4, format: 4, data: unityRows(atlas) },
        { id: 11n, width: 4, height: 4, format: 34, data: etc },
        { id: 12n, width: 4, height: 4, format: 3, data: unityRows(alphaRows) },
      ],
      [
        { id: 21n, texture: 10n, rect: [2, 0, 2, 3], settingsRaw: 64 | (4 << 2) | 1 },
        { id: 22n, texture: 11n, alpha: 12n, rect: [0, 0, 2, 2] },
      ],
    );
    const { assets, made } = assetsOver(world);
    const turned = await assets.image("atlas", 21n);
    expect(turned.rect).toEqual([0, 0, 3, 2]);
    expect(pixels(made[0]!)).toEqual([
      [a, b, c],
      [d, e, f],
    ]);
    const merged = await assets.image("atlas", 22n);
    expect(merged.rect).toEqual([0, 2, 2, 2]);
    // the bottom left 2 × 2 of the whole merged texture: the sprite's own pixels as the cropping drew them before
    const whole = made[1]!;
    const crop = pixels(whole).slice(2).map((row) => row.slice(0, 2));
    expect(crop).toEqual(pixels(await spriteImage(world, world.locate("atlas", 22n))));
  });
});

describe("a tight sprite mesh's texture coordinates", () => {
  test("each vertex maps onto the texture at its position in units times the pixels per unit, from the rect's centre", () => {
    // 50 pixels a unit, the rect's centre at (494.5, 395) on a 1024 × 2048 texture
    const uv = spriteUvs(new Float32Array([0, 0, 0, 1, -2, 0]), { x: 50, y: 494.5, z: 50, w: 395 }, 1024, 2048);
    expect(Array.from(uv)).toEqual([494.5 / 1024, 395 / 2048, 544.5 / 1024, 295 / 2048].map(Math.fround));
  });
});
