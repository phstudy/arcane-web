import { describe, expect, test } from "vitest";
import { planarRotation } from "../../src/content/prefab";

const about = (axis: "x" | "y" | "z", deg: number) => {
  const h = (deg * Math.PI) / 360;
  return { x: 0, y: 0, z: 0, [axis]: Math.sin(h), w: Math.cos(h) } as { x: number; y: number; z: number; w: number };
};

describe("a node's rotation on the flat canvas", () => {
  test("a turn about z stays a turn, unscaled", () => {
    expect(planarRotation(about("z", 0))).toEqual({ rotZ: 0, sx: 1, sy: 1 });
    expect(planarRotation(about("z", 30))).toEqual({ rotZ: 30, sx: 1, sy: 1 });
  });
  test("a half turn about y mirrors x; about x mirrors y", () => {
    expect(planarRotation(about("y", 180))).toEqual({ rotZ: 0, sx: -1, sy: 1 });
    // seen as a matrix (turn, then scale): x kept, y mirrored
    const r = planarRotation(about("x", 180));
    const c = Math.cos((r.rotZ * Math.PI) / 180);
    const sn = Math.sin((r.rotZ * Math.PI) / 180);
    expect([c * r.sx, sn * r.sx, -sn * r.sy, c * r.sy].map((v) => Math.round(v) + 0)).toEqual([1, 0, 0, -1]);
  });
  test("a partial turn about y foreshortens x", () => {
    const r = planarRotation(about("y", 60));
    expect(r.rotZ).toBe(0);
    expect(r.sx).toBeCloseTo(0.5, 5);
    expect(r.sy).toBe(1);
  });
});
