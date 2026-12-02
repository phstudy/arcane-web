import { describe, expect, it } from "vitest";
import { perlinNoise, roundHalfEven } from "../../src/motion/perlin";
import { battleTileTurn } from "../../src/three/expedition-board-world";

// Ken Perlin's improved noise (his 2002 reference, 3D, double precision): the engine's noise is its plane z = 0
const perm = [151, 160, 137, 91, 90, 15, 131, 13, 201, 95, 96, 53, 194, 233, 7, 225, 140, 36, 103, 30, 69, 142, 8, 99, 37, 240, 21, 10, 23, 190, 6, 148, 247, 120, 234, 75, 0, 26, 197, 62, 94, 252, 219, 203, 117, 35, 11, 32, 57, 177, 33, 88, 237, 149, 56, 87, 174, 20, 125, 136, 171, 168, 68, 175, 74, 165, 71, 134, 139, 48, 27, 166, 77, 146, 158, 231, 83, 111, 229, 122, 60, 211, 133, 230, 220, 105, 92, 41, 55, 46, 245, 40, 244, 102, 143, 54, 65, 25, 63, 161, 1, 216, 80, 73, 209, 76, 132, 187, 208, 89, 18, 169, 200, 196, 135, 130, 116, 188, 159, 86, 164, 100, 109, 198, 173, 186, 3, 64, 52, 217, 226, 250, 124, 123, 5, 202, 38, 147, 118, 126, 255, 82, 85, 212, 207, 206, 59, 227, 47, 16, 58, 17, 182, 189, 28, 42, 223, 183, 170, 213, 119, 248, 152, 2, 44, 154, 163, 70, 221, 153, 101, 155, 167, 43, 172, 9, 129, 22, 39, 253, 19, 98, 108, 110, 79, 113, 224, 232, 178, 185, 112, 104, 218, 246, 97, 228, 251, 34, 242, 193, 238, 210, 144, 12, 191, 179, 162, 241, 81, 51, 145, 235, 249, 14, 239, 107, 49, 192, 214, 31, 181, 199, 106, 157, 184, 84, 204, 176, 115, 121, 50, 45, 127, 4, 150, 254, 138, 236, 205, 93, 222, 114, 67, 29, 24, 72, 243, 141, 128, 195, 78, 66, 215, 61, 156, 180];
const p = [...perm, ...perm];
const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
const lerp = (t: number, a: number, b: number) => a + t * (b - a);
function grad(hash: number, x: number, y: number, z: number): number {
  const h = hash & 15;
  const u = h < 8 ? x : y;
  const v = h < 4 ? y : h === 12 || h === 14 ? x : z;
  return ((h & 1) === 0 ? u : -u) + ((h & 2) === 0 ? v : -v);
}
function reference(x: number, y: number, z: number): number {
  const X = Math.floor(x) & 255, Y = Math.floor(y) & 255, Z = Math.floor(z) & 255;
  x -= Math.floor(x); y -= Math.floor(y); z -= Math.floor(z);
  const u = fade(x), v = fade(y), w = fade(z);
  const A = p[X]! + Y, AA = p[A]! + Z, AB = p[A + 1]! + Z, B = p[X + 1]! + Y, BA = p[B]! + Z, BB = p[B + 1]! + Z;
  return lerp(w,
    lerp(v, lerp(u, grad(p[AA]!, x, y, z), grad(p[BA]!, x - 1, y, z)), lerp(u, grad(p[AB]!, x, y - 1, z), grad(p[BB]!, x - 1, y - 1, z))),
    lerp(v, lerp(u, grad(p[AA + 1]!, x, y, z - 1), grad(p[BA + 1]!, x - 1, y, z - 1)), lerp(u, grad(p[AB + 1]!, x, y - 1, z - 1), grad(p[BB + 1]!, x - 1, y - 1, z - 1))));
}

describe("perlinNoise", () => {
  it("is the improved noise on z = 0, shifted and scaled", () => {
    for (const [x, y] of [[0.3, 0], [1.7, 2.2], [12.9, 0.6], [100.25, 33.3], [3.14, 42]] as const) {
      expect(perlinNoise(x, y)).toBeCloseTo((reference(x, y, 0) + 0.69) / 1.483, 5);
    }
  });
  it("is 0.4652731 at whole coordinates", () => {
    expect(perlinNoise(0, 0)).toBeCloseTo(0.4652731, 6);
    expect(perlinNoise(7, 3)).toBeCloseTo(0.4652731, 6);
  });
  it("reads negative coordinates by their size", () => {
    expect(perlinNoise(-1.7, -2.2)).toBe(perlinNoise(1.7, 2.2));
  });
});

describe("roundHalfEven", () => {
  it("takes halves to the even neighbour", () => {
    expect([0.5, 1.5, 2.5, -0.5, -1.5, 2.4, 2.6].map(roundHalfEven)).toEqual([0, 2, 2, -0, -2, 2, 3]);
  });
});

describe("battleTileTurn", () => {
  it("is a whole number of quarter turns from the noise at 0.3 × the cell", () => {
    for (let x = 0; x < 6; x++)
      for (let y = 0; y < 6; y++) {
        const turn = battleTileTurn(x, y);
        expect(turn % 90).toBe(0);
        expect(turn).toBe(roundHalfEven((perlinNoise(x * 0.3, y * 0.3) * 600) / 90) * 90);
      }
    // the cell (0, 0) sits at the noise's whole point: 0.4652731 × 600 / 90 = 3.10 → 270
    expect(battleTileTurn(0, 0)).toBe(270);
  });
});
