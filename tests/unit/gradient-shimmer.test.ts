import { describe, expect, test } from "vitest";
import { gradientShimmer, type ShimmerMode } from "../../src/motion/gradient-shimmer";

describe("gradient shimmer", () => {
  test("sweeps across (-1 → 1) in 0.325 s, again with its colours swapped, rests 3 s, and again", () => {
    const at = (t: number) => ({ ...gradientShimmer(t, { mode: 0 as ShimmerMode, offset: 0 }) });
    expect(at(0)).toEqual({ mode: 1, offset: -1 });
    expect(at(0.1625).offset).toBeCloseTo(0, 9);
    expect(at(0.1625).mode).toBe(1);
    expect(at(0.4)).toMatchObject({ mode: 2, offset: expect.closeTo(-1 + (2 * 0.075) / 0.325, 9) });
    expect(at(0.66)).toEqual({ mode: 0, offset: 0 });
    expect(at(3.649).mode).toBe(0);
    expect(at(3.65 + 0.1)).toMatchObject({ mode: 1, offset: expect.closeTo(-1 + 0.2 / 0.325, 9) });
  });
});
