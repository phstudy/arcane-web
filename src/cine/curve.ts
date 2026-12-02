// An AnimationCurve as the engine evaluates it between keys: a cubic Hermite segment from each key's value and out
// tangent to the next key's value and in tangent; held at the end values outside its keys (the clamp wrap modes the
// curves read here use). Keys are flat: time, value, in tangent, out tangent per key.

export type CurveKeys = Float32Array | readonly number[];

/** a curve's keys from its serialized form (`m_Curve` of keyframes) */
export function curveKeys(curve: unknown): Float32Array {
  const keys = ((curve as { m_Curve?: unknown[] } | null)?.m_Curve ?? []) as { time: number; value: number; inSlope: number; outSlope: number }[];
  const out = new Float32Array(keys.length * 4);
  keys.forEach((k, i) => out.set([k.time, k.value, k.inSlope, k.outSlope], i * 4));
  return out;
}

/** the curve's value at `t` (no keys: 0) */
export function evalKeys(keys: CurveKeys, t: number): number {
  const n = keys.length >> 2;
  if (!n) return 0;
  if (t <= keys[0]!) return keys[1]!;
  const last = (n - 1) * 4;
  if (t >= keys[last]!) return keys[last + 1]!;
  let i = 0;
  while (i + 1 < n && keys[(i + 1) * 4]! < t) i++;
  const k0 = i * 4;
  const k1 = k0 + 4;
  const t0 = keys[k0]!;
  const dt = keys[k1]! - t0;
  const v0 = keys[k0 + 1]!;
  const v1 = keys[k1 + 1]!;
  if (dt <= 0) return v1;
  const o0 = keys[k0 + 3]!;
  const i1 = keys[k1 + 2]!;
  // a key with an infinite tangent steps
  if (!Number.isFinite(o0) || !Number.isFinite(i1)) return v0;
  const s = (t - t0) / dt;
  const s2 = s * s;
  const s3 = s2 * s;
  return (2 * s3 - 3 * s2 + 1) * v0 + (s3 - 2 * s2 + s) * o0 * dt + (-2 * s3 + 3 * s2) * v1 + (s3 - s2) * i1 * dt;
}

/** a curve from (0, 0) to (1, 1) with these end tangents */
export const unitCurve = (outTangent0: number, inTangent1: number): Float32Array => Float32Array.of(0, 0, 0, outTangent0, 1, 1, inTangent1, 0);
/** the engine's ease in-out curve from (0, 0) to (1, 1): flat at both ends */
export const EASE_IN_OUT = unitCurve(0, 0);
/** a straight line from (0, 0) to (1, 1) */
export const LINEAR = unitCurve(1, 1);
