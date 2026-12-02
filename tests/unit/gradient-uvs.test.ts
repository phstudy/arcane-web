import { describe, expect, test } from "vitest";
import { gradientUvs } from "../../src/ui/draw";
import { UiMesh, VERTEX_FLOATS } from "../../src/ui/gl/mesh";

describe("animated gradient mesh", () => {
  test("each vertex carries its place across the graphic (x, or y for a vertical gradient) as uv1.x, rotation and scale undone", () => {
    const m = new UiMesh();
    // a 100 x 50 rect turned a quarter clockwise and doubled, at (10, 20)
    const xf = { a: 0, b: -2, c: 2, d: 0, e: 10, f: 20 };
    m.quad(xf, 0, 0, 100, 50, [1, 1, 1, 1], 0, 0, 1, 1);
    gradientUvs(m, 0, xf, 100, 50, false);
    const u1 = Array.from({ length: 4 }, (_, i) => m.f32[i * VERTEX_FLOATS + 6]);
    expect(u1.map((v) => Math.round(v! * 100) / 100)).toEqual([0, 0, 1, 1]);
    gradientUvs(m, 0, xf, 100, 50, true);
    const v = Array.from({ length: 4 }, (_, i) => m.f32[i * VERTEX_FLOATS + 6]);
    expect(v.map((x) => Math.round(x! * 100) / 100)).toEqual([0, 1, 1, 0]);
  });
});
