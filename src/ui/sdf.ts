// A signed distance field from a glyph's coverage (an anti-aliased drawing of it), as a dynamic font asset makes the
// glyphs its atlas lacks: each pixel's distance to the glyph's edge, 0.5 on the edge, rising inside, falling outside,
// spread over `spread` pixels each way (the gradient scale). Distances by an exact Euclidean distance transform of the
// pixels inside and outside, the edge pixels' coverage refining them below a pixel.

const INF = 1e20;

/** the squared distance transform of one row or column in place (lower envelope of parabolas) */
function edt1d(f: Float64Array, n: number, v: Int32Array, z: Float64Array, d: Float64Array): void {
  let k = 0;
  v[0] = 0;
  z[0] = -INF;
  z[1] = INF;
  for (let q = 1; q < n; q++) {
    let s = (f[q]! + q * q - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!);
    while (s <= z[k]!) {
      k--;
      s = (f[q]! + q * q - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = INF;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1]! < q) k++;
    const dq = q - v[k]!;
    d[q] = dq * dq + f[v[k]!]!;
  }
  for (let q = 0; q < n; q++) f[q] = d[q]!;
}

/** squared distances to the nearest pixel where `seed` holds (0 there) */
function edt(seed: (i: number) => boolean, w: number, h: number): Float64Array {
  const out = new Float64Array(w * h);
  for (let i = 0; i < w * h; i++) out[i] = seed(i) ? 0 : INF;
  const n = Math.max(w, h);
  const f = new Float64Array(n);
  const d = new Float64Array(n);
  const v = new Int32Array(n);
  const z = new Float64Array(n + 1);
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) f[y] = out[y * w + x]!;
    edt1d(f, h, v, z, d);
    for (let y = 0; y < h; y++) out[y * w + x] = f[y]!;
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) f[x] = out[y * w + x]!;
    edt1d(f, w, v, z, d);
    for (let x = 0; x < w; x++) out[y * w + x] = f[x]!;
  }
  return out;
}

/**
 * The distance field of a coverage bitmap (0..255 a pixel, rows top first) as atlas bytes (rows bottom first, as the
 * font atlases are stored).
 */
export function distanceField(coverage: Uint8Array | Uint8ClampedArray, w: number, h: number, spread: number): Uint8Array {
  const inside = (i: number) => coverage[i]! >= 128;
  const toInside = edt(inside, w, h);
  const toOutside = edt((i) => !inside(i), w, h);
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const c = coverage[i]! / 255;
      // an edge pixel's coverage says how far the edge lies within it
      const adj = c > 0 && c < 1 ? c - 0.5 : 0;
      const sd = (inside(i) ? Math.sqrt(toOutside[i]!) - 0.5 : 0.5 - Math.sqrt(toInside[i]!)) + adj;
      const v = 0.5 + sd / (2 * spread);
      out[(h - 1 - y) * w + x] = Math.round(Math.min(1, Math.max(0, v)) * 255);
    }
  return out;
}
