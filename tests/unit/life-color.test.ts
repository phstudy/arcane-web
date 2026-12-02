// A particle's colour over its life in every mode of the module: a gradient, two gradients (each particle at its own
// point between them), a colour, two colours, a random point of the gradient held for the whole life.
import { describe, expect, test } from "vitest";
import { lifeColor } from "../../src/content/particles";
import { evalLifeColor } from "../../src/three/particles";

const key = (r: number, g: number, b: number, a: number) => ({ r, g, b, a });
/** a serialized gradient from white transparent to white at `peak` alpha half way, back to transparent */
const grad = (peak: number) => ({ key0: key(1, 1, 1, 0), key1: key(1, 1, 1, peak), key2: key(1, 1, 1, 0), ctime0: 0, ctime1: 65535, atime0: 0, atime1: 32767, atime2: 65535, m_Mode: 0, m_NumColorKeys: 2, m_NumAlphaKeys: 3 });
const at = (c: ReturnType<typeof lifeColor>, u: number, k: number) => {
  const out = new Float32Array(4);
  evalLifeColor(c, u, k, out);
  return Array.from(out, (x) => Math.round(x * 1000) / 1000);
};

describe("colour over the life", () => {
  test("two gradients: each particle between them by its own random; the alpha fades in and out", () => {
    const c = lifeColor({ minMaxState: 3, maxGradient: grad(0.7), minGradient: grad(0.5), minColor: key(1, 1, 1, 1), maxColor: key(1, 1, 1, 1) } as never);
    expect(at(c, 0, 0.5)[3]).toBe(0);
    expect(at(c, 0.5, 0)[3]).toBeCloseTo(0.5, 2);
    expect(at(c, 0.5, 1)[3]).toBeCloseTo(0.7, 2);
    expect(at(c, 1, 1)[3]).toBe(0);
  });
  test("a gradient, a colour, two colours, a random point", () => {
    expect(at(lifeColor({ minMaxState: 1, maxGradient: grad(0.6) } as never), 0.5, 0.9)[3]).toBeCloseTo(0.6, 2);
    expect(at(lifeColor({ minMaxState: 0, maxColor: key(0.5, 0.25, 1, 0.5) } as never), 0.7, 0.3)).toEqual([0.5, 0.25, 1, 0.5]);
    expect(at(lifeColor({ minMaxState: 2, minColor: key(0, 0, 0, 0), maxColor: key(1, 1, 1, 1) } as never), 0.1, 0.25)).toEqual([0.25, 0.25, 0.25, 0.25]);
    // a random point of the gradient, the same whatever the age
    const r = lifeColor({ minMaxState: 4, maxGradient: grad(0.8) } as never);
    expect(at(r, 0, 0.5)).toEqual(at(r, 0.9, 0.5));
    expect(at(r, 0.1, 0.5)[3]).toBeCloseTo(0.8, 2);
  });
});
