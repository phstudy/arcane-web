// The pipeline's post-processing CPU side: what it computes from a volume for the content's programs.
import { describe, expect, test } from "vitest";
import { bloomMips, bokehKernel, colorBalanceToLms, evalTextureCurve, liftGammaGain, trackball } from "../../src/three/unity-post";

describe("post-processing constants", () => {
  test("bloom runs down a mip chain from half the picture's size, one level less per skipped iteration", () => {
    // 2272 x 1080: half is 1136 wide, log2 10.15: 9 levels, one skipped
    expect(bloomMips(2272, 1080, 1)).toBe(8);
    expect(bloomMips(2272, 1080, 0)).toBe(9);
    expect(bloomMips(4, 4, 1)).toBe(1);
  });

  test("a trackball is made linear and moved by its weight (a raise counts four times)", () => {
    expect(trackball([1, 1, 1, 0])).toEqual([1, 1, 1, 0]);
    expect(trackball([1, 1, 1, -0.5])[0]).toBeCloseTo(0.5);
    expect(trackball([1, 1, 1, 0.25])[0]).toBeCloseTo(2);
    expect(trackball([0, 0, 0, -1])).toEqual([0, 0, 0, 0]);
  });

  test("neutral white balance and lift / gamma / gain leave colours alone", () => {
    for (const c of colorBalanceToLms(0, 0)) expect(c).toBeCloseTo(1, 2);
    const [lift, gamma, gain] = liftGammaGain([1, 1, 1, 0], [1, 1, 1, 0], [1, 1, 1, 0]);
    for (const c of lift.slice(0, 3)) expect(c).toBeCloseTo(0, 6);
    for (const c of gamma.slice(0, 3)) expect(c).toBeCloseTo(1, 6);
    for (const c of gain.slice(0, 3)) expect(c).toBeCloseTo(1, 6);
  });

  test("colour curves: a curve's keys (Hermite), the zero value without keys, a hue curve wrapping round", () => {
    const identity = { keys: [0, 0, 1, 1, 1, 1, 1, 1], zero: 0, loop: false, range: 1 };
    for (const t of [0, 0.25, 0.7, 1]) expect(evalTextureCurve(identity, t)).toBeCloseTo(t, 6);
    expect(evalTextureCurve({ keys: [], zero: 0.5, loop: true, range: 1 }, 0.3)).toBe(0.5);
    // one key at 0.5 looping: flat (its copies a range before and after)
    const hue = { keys: [0.25, 0.8, 0, 0, 0.75, 0.2, 0, 0], zero: 0.5, loop: true, range: 1 };
    // past the last key it heads to the first key's copy one range later: back up towards 0.8
    expect(evalTextureCurve(hue, 1)).toBeGreaterThan(0.2);
    expect(evalTextureCurve(hue, 1)).toBeCloseTo(evalTextureCurve(hue, 0), 6);
  });

  test("the bokeh kernel: 42 points on three rings, a round aperture at full curvature", () => {
    const k = bokehKernel(5, 1, 0);
    expect(k).toHaveLength(42);
    const r = (i: number) => Math.hypot(k[i]!.x, k[i]!.y);
    expect(r(0)).toBeCloseTo((1 + 1 / 7) / (3 + 1 / 7), 6);
    expect(r(41)).toBeCloseTo((3 + 1 / 7) / (3 + 1 / 7), 6);
    // no curvature: the polygon's sides pull the points in between the blades
    const flat = bokehKernel(5, 0, 0);
    expect(Math.hypot(flat[2]!.x, flat[2]!.y)).toBeLessThan(r(2));
  });
});
