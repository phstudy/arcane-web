// A camera's post-processing from its stack of volumes: each override moves the value from what the volumes below left
// (or the effect's default) by the volume's weight; a volume at weight 0 changes nothing; modes switch; a local volume
// reaches a point inside its box (or within its blend distance outside it).
import { describe, expect, test } from "vitest";
import { postFromStack } from "../../src/content/post-stack";
import { boxReach } from "../../src/content/arena";

const lit = { Bloom: { intensity: 2, threshold: 0.9, tint: { r: 1, g: 0.5, b: 0, a: 1 } }, Vignette: { intensity: 0.3 } };
const dark = { ColorAdjustments: { postExposure: -2, saturation: -80 }, Tonemapping: { mode: 2 } };

describe("a volume stack", () => {
  test("weights blend each override over what is below; weight 0 adds nothing", () => {
    const off = postFromStack([{ overrides: lit, weight: 1 }, { overrides: dark, weight: 0 }])!;
    expect(off.bloom?.intensity).toBe(2);
    expect(off.colorAdjustments.postExposure).toBe(0);
    expect(off.tonemapping).toBe(0);
    const half = postFromStack([{ overrides: lit, weight: 1 }, { overrides: dark, weight: 0.5 }])!;
    expect(half.colorAdjustments.postExposure).toBeCloseTo(-1);
    expect(half.colorAdjustments.saturation).toBeCloseTo(-40);
    expect(half.tonemapping).toBe(2); // a mode switches once the weight is above 0
    expect(half.bloom?.tint).toEqual([1, 0.5, 0]);
    const quarterBloom = postFromStack([{ overrides: lit, weight: 0.25 }])!;
    expect(quarterBloom.bloom?.intensity).toBeCloseTo(0.5);
    expect(quarterBloom.bloom?.tint[1]).toBeCloseTo(0.875); // white towards (1, .5, 0)
    expect(postFromStack([])).toBeNull();
  });
});

describe("a local volume's reach", () => {
  // a box of size 2 centred 1 above its object, the object at (10, 0, 0) turned a quarter about y
  const c = Math.SQRT1_2;
  const q = { x: 0, y: c, z: 0, w: c };
  const m = [1 - 2 * q.y * q.y, 0, -2 * q.w * q.y, 0, 0, 1, 0, 0, 2 * q.w * q.y, 0, 1 - 2 * q.y * q.y, 0, 10, 0, 0, 1];
  const box = { m, center: { x: 0, y: 1, z: 0 }, size: { x: 2, y: 2, z: 2 } };
  test("inside the box it reaches fully; outside only within the blend distance", () => {
    expect(boxReach(box, { x: 10.5, y: 1.5, z: -0.5 }, 0)).toBe(1);
    expect(boxReach(box, { x: 10, y: 3, z: 0 }, 0)).toBe(0);
    expect(boxReach(box, { x: 10, y: 3, z: 0 }, 4)).toBeCloseTo(0.75);
  });
});
