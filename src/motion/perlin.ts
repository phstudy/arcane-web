// The engine's 2D Perlin noise (Mathf.PerlinNoise): Ken Perlin's improved noise on the plane z = 0 over the absolute
// coordinates, with his reference permutation, shifted and scaled into about 0..1 as (n + 0.69) / 1.483. Single
// precision throughout, as the engine computes it (the result feeds rounding, e.g. a tile turned to a quarter turn).

const f = Math.fround;

/** Ken Perlin's reference permutation of 0..255, repeated once */
const P = (() => {
  const base = [
    151, 160, 137, 91, 90, 15, 131, 13, 201, 95, 96, 53, 194, 233, 7, 225, 140, 36, 103, 30, 69, 142, 8, 99, 37, 240, 21, 10, 23, 190, 6, 148, 247, 120, 234, 75, 0, 26, 197, 62, 94, 252, 219, 203, 117, 35, 11, 32, 57, 177, 33, 88, 237, 149, 56, 87, 174, 20, 125, 136, 171, 168, 68, 175, 74, 165, 71, 134, 139, 48, 27, 166, 77, 146, 158, 231, 83, 111, 229, 122, 60, 211, 133, 230, 220, 105, 92, 41, 55, 46, 245, 40, 244, 102, 143, 54, 65, 25, 63, 161, 1, 216, 80, 73, 209, 76, 132, 187, 208, 89, 18, 169, 200, 196, 135, 130, 116, 188, 159, 86, 164, 100, 109, 198, 173, 186, 3, 64, 52, 217, 226, 250, 124, 123, 5, 202, 38, 147, 118, 126, 255, 82, 85, 212, 207, 206, 59, 227, 47, 16, 58, 17, 182, 189, 28, 42, 223, 183, 170, 213, 119, 248, 152, 2, 44, 154, 163, 70, 221, 153, 101, 155, 167, 43, 172, 9, 129, 22, 39, 253, 19, 98, 108, 110, 79, 113, 224, 232, 178, 185, 112, 104, 218, 246, 97, 228, 251, 34, 242, 193, 238, 210, 144, 12, 191, 179, 162, 241, 81, 51, 145, 235, 249, 14, 239, 107, 49, 192, 214, 31, 181, 199, 106, 157, 184, 84, 204, 176, 115, 121, 50, 45, 127, 4, 150, 254, 138, 236, 205, 93, 222, 114, 67, 29, 24, 72, 243, 141, 128, 195, 78, 66, 215, 61, 156, 180,
  ];
  return Int32Array.from([...base, ...base]);
})();

/** 6t⁵ − 15t⁴ + 10t³ */
function fade(t: number): number {
  return f(f(f(t * t) * t) * f(f(t * f(f(t * 6) - 15)) + 10));
}

function lerp(t: number, a: number, b: number): number {
  return f(a + f(t * f(b - a)));
}

/** the improved noise's gradient for `hash` at (x, y, 0) */
function grad(hash: number, x: number, y: number): number {
  const h = hash & 15;
  const u = h < 8 ? x : y;
  const v = h < 4 ? y : h === 12 || h === 14 ? x : 0;
  return f((h & 1) === 0 ? u : -u) + ((h & 2) === 0 ? v : -v);
}

/** the raw noise at (|x|, |y|, 0), in about −0.69..0.79 */
function noise(x: number, y: number): number {
  x = f(Math.abs(x));
  y = f(Math.abs(y));
  const xi = Math.trunc(x);
  const yi = Math.trunc(y);
  const X = xi & 255;
  const Y = yi & 255;
  const xf = f(x - xi);
  const yf = f(y - yi);
  const u = fade(Math.min(xf, 1));
  const v = fade(Math.min(yf, 1));
  const A = P[X]! + Y;
  const B = P[X + 1]! + Y;
  const g1 = f(grad(P[P[A]!]!, xf, yf));
  const g2 = f(grad(P[P[B]!]!, f(xf - 1), yf));
  const g3 = f(grad(P[P[A + 1]!]!, xf, f(yf - 1)));
  const g4 = f(grad(P[P[B + 1]!]!, f(xf - 1), f(yf - 1)));
  return lerp(v, lerp(u, g1, g2), lerp(u, g3, g4));
}

/** The engine's Perlin noise at (x, y): about 0..1 (0.4652731 at whole coordinates). */
export function perlinNoise(x: number, y: number): number {
  return f(f(noise(x, y) + f(0.69)) / f(1.483));
}

/** The engine's rounding to a whole number: halves go to the even neighbour. */
export function roundHalfEven(x: number): number {
  const r = Math.round(x);
  return r - x === 0.5 && r % 2 !== 0 ? r - 1 : r;
}
