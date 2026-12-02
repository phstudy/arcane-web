import { describe, expect, test } from "vitest";
import { UvScrolls } from "../../src/motion/scrolling-uvs";

describe("scrolling texture offsets", () => {
  test("the offset moves at its rate from the scene's first frame and replaces the material's own", () => {
    const st = { x: 2, y: 2, z: 0.3, w: 0.4 };
    const other = { x: 1, y: 1, z: 0.5, w: 0.5 };
    const s = new UvScrolls();
    s.add({ _MainTex_ST: { value: st }, _Mask_ST: { value: other } }, { material: 0, texture: "_MainTex", rate: [0.1, -0.02] });
    s.add({}, { material: 0, texture: "_Detail", rate: [1, 1] }); // a texture the program does not read: nothing to move
    s.update(10);
    expect(Math.abs(st.z) + Math.abs(st.w)).toBe(0);
    s.update(12.5);
    expect(st.z).toBeCloseTo(0.25, 9);
    expect(st.w).toBeCloseTo(-0.05, 9);
    expect([st.x, st.y, other.z]).toEqual([2, 2, 0.5]);
  });
});
