// Textures for the GPU: the stored levels as they are (rows bottom first), decoded by the WebAssembly decoder only
// where the GPU cannot sample their blocks, in the worker's answers and in baked files alike.
import { describe, expect, test } from "vitest";
import { cubemapImages, decodeImage, flipRows, levelBytes, textureImage, type GpuImage } from "../../src/unity/texture";
import { forGpu } from "../../src/content/gpu-textures";
import { Transfer } from "../../src/content/rpc";
import { decodeGpu, encodeGpu, isGpuFile } from "../../src/content/bake/image";
import { noStream } from "../support/make-atlas";

// one ETC1 block, individual mode, base (136, 68, 34), every pixel index 0 (+2): (138, 70, 36)
const etcBlock = () => new Uint8Array([0x84, 0x42, 0x20, 0x00, 0, 0, 0, 0]);

describe("texture data", () => {
  test("a mipmapped ETC1 texture: its levels as stored, the smallest levels a block each", () => {
    // 8 × 8 with 4 levels: 4 blocks, then 1, 1, 1
    const data = new Uint8Array(levelBytes("etc1", 8, 8) + 3 * 8);
    const img = textureImage({ m_Width: 8, m_Height: 8, m_TextureFormat: 34, m_MipCount: 4, "image data": data, m_StreamData: noStream });
    expect(img.format).toBe("etc1");
    expect(img.levels.map((l) => l.length)).toEqual([32, 8, 8, 8]);
  });

  test("RGB24 is widened to RGBA, rows kept bottom first", () => {
    const img = textureImage({ m_Width: 1, m_Height: 2, m_TextureFormat: 3, "image data": new Uint8Array([1, 2, 3, 4, 5, 6]), m_StreamData: noStream });
    expect(img.format).toBe("rgba8");
    expect([...img.levels[0]!]).toEqual([1, 2, 3, 255, 4, 5, 6, 255]);
  });

  test("a cube map is six faces", () => {
    const data = new Uint8Array(6 * 4).map((_, i) => i);
    const faces = cubemapImages({ m_Width: 1, m_Height: 1, m_TextureFormat: 4, "image data": data, m_StreamData: noStream });
    expect(faces.map((f) => f.levels[0]![0])).toEqual([0, 4, 8, 12, 16, 20]);
  });

  test("ETC1 blocks decode to RGBA with the WebAssembly decoder", async () => {
    const d = await decodeImage({ width: 4, height: 4, format: "etc1", levels: [etcBlock()] });
    expect([...d.rgba.slice(0, 4)]).toEqual([138, 70, 36, 255]);
    expect(d.rgba.length).toBe(64);
  });

  test("rows flip between bottom first and top first", () => {
    expect([...flipRows(new Uint8Array([1, 1, 1, 1, 2, 2, 2, 2]), 1, 2)]).toEqual([2, 2, 2, 2, 1, 1, 1, 1]);
  });
});

describe("answers for the GPU at hand", () => {
  const etc: GpuImage = { width: 4, height: 4, format: "etc1", levels: [etcBlock()] };
  const answer = () => new Transfer({ textures: [{ name: "t", width: 4, height: 4, gpu: [etc] }], other: 1 }, [etc.levels[0]!.buffer]);

  test("a GPU that samples the blocks gets them as they are", async () => {
    const a = answer();
    expect(await forGpu(a, new Set(["etc1", "etc2-rgba8"]))).toBe(a);
  });

  test("one that does not gets RGBA (top row first), the blocks no longer moved", async () => {
    const out = await forGpu(answer(), new Set());
    const t = (out.value as unknown as { textures: { rgba: Uint8Array; gpu?: unknown; height: number }[] }).textures[0]!;
    expect(t.gpu).toBeUndefined();
    expect([...t.rgba.slice(0, 4)]).toEqual([138, 70, 36, 255]);
    expect(out.transfer).toEqual([t.rgba.buffer]);
    expect((out.value as { other: number }).other).toBe(1);
  });
});

describe("GPU data files", () => {
  test("a texture's levels round trip", () => {
    const img: GpuImage = { width: 8, height: 4, format: "etc2-rgba8", levels: [new Uint8Array(32).fill(7), new Uint8Array(16).fill(9)] };
    const file = encodeGpu(img);
    expect(isGpuFile(file)).toBe(true);
    const back = decodeGpu(file);
    expect(back).toEqual(img);
  });
});
