// The block formats a GPU's extensions give the 3D scenes and the 2D layer: the ETC extension gives ETC1 and ETC2 to
// both; the ETC1 extension alone gives ETC1 to the 2D layer only (three.js uploads ETC1 through the ETC extension).
import { describe, expect, test } from "vitest";
import { formatsOf } from "../../src/ui/gl/gpu-formats";

describe("gpu formats", () => {
  test("by extension", () => {
    const has = (...list: string[]) => (e: string) => list.includes(e);
    expect(formatsOf(has("WEBGL_compressed_texture_etc", "WEBGL_compressed_texture_etc1"), false)).toEqual({ scene: ["etc1", "etc2-rgba8"], ui: ["etc1", "etc2-rgba8"] });
    expect(formatsOf(has("WEBGL_compressed_texture_etc1"), false)).toEqual({ scene: [], ui: ["etc1"] });
    expect(formatsOf(has(), true)).toEqual({ scene: ["astc-4x4"], ui: ["astc-4x4"] });
  });
});
