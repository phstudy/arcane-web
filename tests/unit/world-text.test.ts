import { expect, test } from "vitest";
import { fallbackFloats } from "../../src/ui/draw";
import type { AlphaTexture } from "../../src/ui/gl/renderer";
import { atlasTexture, syncAtlas } from "../../src/three/world-text";

test("a fallback asset's material takes its gradient scale, atlas size and weights over the label's, the rest stays", () => {
  const label = { _GradientScale: 5, _TextureWidth: 1024, _TextureHeight: 1024, _WeightNormal: 0, _WeightBold: 0.5, _OutlineWidth: 0.2 };
  expect(fallbackFloats(label, { _GradientScale: 9, _TextureWidth: 2048, _OutlineWidth: 0.9 })).toEqual({ _GradientScale: 9, _TextureWidth: 2048, _TextureHeight: 1024, _WeightNormal: 0, _WeightBold: 0.5, _OutlineWidth: 0.2 });
  expect(label._GradientScale).toBe(5);
});

test("an atlas page that gained characters is uploaded again, one that did not is not", () => {
  const page: AlphaTexture = { width: 2, height: 2, alpha: new Uint8Array([1, 2, 3, 4]), version: 0 };
  const held = { texture: atlasTexture(page), version: page.version };
  const uploaded = held.texture.version;
  expect(syncAtlas(held, page)).toBe(false);
  expect(held.texture.version).toBe(uploaded);
  page.alpha[3] = 200;
  page.version++;
  expect(syncAtlas(held, page)).toBe(true);
  expect(held.texture.version).toBeGreaterThan(uploaded);
  expect(Array.from((held.texture.image as { data: Uint8Array }).data).filter((_, i) => i % 4 === 3)).toEqual([1, 2, 3, 200]);
  expect(syncAtlas(held, page)).toBe(false);
});
