// The campaign backdrop's camera follows the map's sideways scroll along its dolly (three/campaign-backdrop-world.ts).
import { describe, expect, test } from "vitest";
import { backdropCameraX } from "../../src/three/campaign-backdrop-world";

describe("campaign backdrop camera", () => {
  test("x runs from the dolly's start to its end as the map scrolls, clamped", () => {
    expect(backdropCameraX([90, -90], 0)).toBe(90);
    expect(backdropCameraX([90, -90], 0.5)).toBe(0);
    expect(backdropCameraX([90, -90], 1)).toBe(-90);
    expect(backdropCameraX([90, -90], 2)).toBe(-90);
    expect(backdropCameraX([90, -90], -1)).toBe(90);
  });
});
