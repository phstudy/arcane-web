// A renderer's light from the scene's light probes as the original's programs read it: the probes' spherical harmonics
// blended at the renderer's bounds centre, by barycentric weights in the tetrahedron that holds the point, or, outside
// the probes' hull, in the hull triangle whose cell (the triangle swept outwards along its corners' hull rays) holds
// it, as the spherical harmonics constants (SHAr..SHC). The probes
// stand in the world's frame; a drawing space whose frame differs from it (a view instantiated with its own root
// place and turn) gets the probes' light turned into its own frame, so its normals read the light they would read in
// the world.
import * as THREE from "three";
import type { LightProbeSet } from "../content/light-probes";

/** the probes and the drawing space's frame in their world (Unity space; null: the same) */
export interface ProbeLighting {
  set: LightProbeSet;
  /** drawing space (Unity) → the probes' world (Unity): a place and a turn */
  frame: THREE.Matrix4 | null;
}

/** 27 coefficients (r, g, b × 9, linear) as the programs' seven constants SHAr, SHAg, SHAb, SHBr, SHBg, SHBb, SHC */
export function shConstants(sh: ArrayLike<number>, out: THREE.Vector4[]): void {
  for (let c = 0; c < 3; c++) {
    const k = (i: number) => sh[c * 9 + i] ?? 0;
    out[c]!.set(k(3), k(1), k(2), k(0) - k(6));
    out[c + 3]!.set(k(4), k(5), k(6) * 3, k(7));
  }
  out[6]!.set(sh[8] ?? 0, sh[17] ?? 0, sh[26] ?? 0, 1);
}

// The constants' nine functions of the normal: x, y, z, 1, xy, yz, zz, zx, xx - yy (independent on the sphere, and a
// turn maps them onto each other), fitted again after a turn from their values on fixed directions.
const basis = (n: readonly number[], out: number[]) => {
  const [x, y, z] = n as [number, number, number];
  out[0] = x;
  out[1] = y;
  out[2] = z;
  out[3] = 1;
  out[4] = x * y;
  out[5] = y * z;
  out[6] = z * z;
  out[7] = z * x;
  out[8] = x * x - y * y;
};
const DIRS: number[][] = (() => {
  const d: number[][] = [];
  for (const a of [-1, 1]) d.push([a, 0, 0], [0, a, 0], [0, 0, a]);
  for (const a of [-1, 1]) for (const b of [-1, 1]) for (const c of [-1, 1]) d.push([a / Math.sqrt(3), b / Math.sqrt(3), c / Math.sqrt(3)]);
  return d;
})();
/** (BᵀB)⁻¹Bᵀ for the directions' basis values B (9 × DIRS.length, row major) */
const FIT: number[] = (() => {
  const n = DIRS.length;
  const B = DIRS.map((d) => {
    const r: number[] = [];
    basis(d, r);
    return r;
  });
  const m = Array.from({ length: 9 }, (_, i) => Array.from({ length: 18 }, (_, j) => (j < 9 ? B.reduce((s, r) => s + r[i]! * r[j]!, 0) : j - 9 === i ? 1 : 0)));
  for (let c = 0; c < 9; c++) {
    let p = c;
    for (let r = c + 1; r < 9; r++) if (Math.abs(m[r]![c]!) > Math.abs(m[p]![c]!)) p = r;
    [m[c], m[p]] = [m[p]!, m[c]!];
    const pv = m[c]![c]!;
    for (let j = 0; j < 18; j++) m[c]![j]! /= pv;
    for (let r = 0; r < 9; r++) {
      if (r === c) continue;
      const f = m[r]![c]!;
      if (f) for (let j = 0; j < 18; j++) m[r]![j]! -= f * m[c]![j]!;
    }
  }
  const out: number[] = [];
  for (let i = 0; i < 9; i++) for (let k = 0; k < n; k++) out.push(B[k]!.reduce((s, v, j) => s + m[i]![9 + j]! * v, 0));
  return out;
})();

const coeffs = new Float32Array(27);
const tmp = [0, 0, 0, 0, 0, 0, 0, 0, 0];
const turned = [0, 0, 0];
const values = new Float64Array(DIRS.length);
const rot = new THREE.Matrix3();
const v = new THREE.Vector3();

/**
 * The probes' light at `center` (the drawing space, Unity) as the programs' constants into `out` (seven vectors);
 * false when the probes hold nothing for the point (out unchanged).
 */
export function probeConstants(p: ProbeLighting, center: THREE.Vector3, out: THREE.Vector4[]): boolean {
  v.copy(center);
  if (p.frame) v.applyMatrix4(p.frame);
  if (!probeLightAt(p.set, [v.x, v.y, v.z], coeffs)) return false;
  shConstants(coeffs, out);
  if (p.frame) turnConstants(out, rot.setFromMatrix4(p.frame));
  return true;
}

/** constants of f(n) → constants of f(R n) (R: the drawing space's turn into the probes' world) */
function turnConstants(c: THREE.Vector4[], R: THREE.Matrix3): void {
  const e = R.elements; // column-major
  for (let ch = 0; ch < 3; ch++) {
    const a = c[ch]!;
    const b = c[ch + 3]!;
    const k = c[6]!.getComponent(ch);
    DIRS.forEach((d, i) => {
      turned[0] = e[0]! * d[0]! + e[3]! * d[1]! + e[6]! * d[2]!;
      turned[1] = e[1]! * d[0]! + e[4]! * d[1]! + e[7]! * d[2]!;
      turned[2] = e[2]! * d[0]! + e[5]! * d[1]! + e[8]! * d[2]!;
      basis(turned, tmp);
      values[i] = a.x * tmp[0]! + a.y * tmp[1]! + a.z * tmp[2]! + a.w + b.x * tmp[4]! + b.y * tmp[5]! + b.z * tmp[6]! + b.w * tmp[7]! + k * tmp[8]!;
    });
    const f = (i: number) => {
      let s = 0;
      for (let j = 0; j < DIRS.length; j++) s += FIT[i * DIRS.length + j]! * values[j]!;
      return s;
    };
    a.set(f(0), f(1), f(2), f(3));
    b.set(f(4), f(5), f(6), f(7));
    c[6]!.setComponent(ch, f(8));
  }
}

const EPS = 1e-4;

/**
 * The probes' light at `p` (Unity space) into `out` (27 coefficients); false when no cell holds the point (out is
 * then left as it was).
 */
export function probeLightAt(set: LightProbeSet, p: readonly [number, number, number], out: Float32Array): boolean {
  const w = [0, 0, 0, 0];
  const n = set.tetrahedra.length / 4;
  for (let t = 0; t < n; t++) {
    if (set.tetrahedra[t * 4 + 3]! < 0) continue;
    if (insideTetrahedron(set, t, p, w)) return blend(set, t, w, 4, out);
  }
  // outside the hull: the outer cell holding the point nearest its hull triangle
  let best = -1;
  let bestT = Infinity;
  const bw = [0, 0, 0];
  const cw = [0, 0, 0];
  for (let t = 0; t < n; t++) {
    if (set.tetrahedra[t * 4 + 3]! >= 0) continue;
    const s = outerCell(set, t, p, cw);
    if (s !== null && s < bestT) {
      bestT = s;
      best = t;
      bw[0] = cw[0]!;
      bw[1] = cw[1]!;
      bw[2] = cw[2]!;
    }
  }
  if (best < 0) return false;
  return blend(set, best, bw, 3, out);
}

function blend(set: LightProbeSet, t: number, w: readonly number[], corners: number, out: Float32Array): true {
  out.fill(0);
  for (let k = 0; k < corners; k++) {
    const i = set.tetrahedra[t * 4 + k]!;
    for (let c = 0; c < 27; c++) out[c]! += w[k]! * set.coefficients[i * 27 + c]!;
  }
  return true;
}

const at = (a: Float32Array, i: number): [number, number, number] => [a[i * 3]!, a[i * 3 + 1]!, a[i * 3 + 2]!];
const sub = (a: readonly number[], b: readonly number[]): [number, number, number] => [a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!];
const dot = (a: readonly number[], b: readonly number[]) => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
const cross = (a: readonly number[], b: readonly number[]): [number, number, number] => [a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!];

/** barycentric weights of p in tetrahedron t (into w), true when all are >= 0 */
function insideTetrahedron(set: LightProbeSet, t: number, p: readonly number[], w: number[]): boolean {
  const ix = set.tetrahedra.subarray(t * 4, t * 4 + 4);
  const d = at(set.positions, ix[3]!);
  const a = sub(at(set.positions, ix[0]!), d);
  const b = sub(at(set.positions, ix[1]!), d);
  const c = sub(at(set.positions, ix[2]!), d);
  const q = sub(p, d);
  const det = dot(a, cross(b, c));
  if (Math.abs(det) < 1e-12) return false;
  w[0] = dot(q, cross(b, c)) / det;
  w[1] = dot(a, cross(q, c)) / det;
  w[2] = dot(a, cross(b, q)) / det;
  w[3] = 1 - w[0]! - w[1]! - w[2]!;
  return w[0]! >= -EPS && w[1]! >= -EPS && w[2]! >= -EPS && w[3]! >= -EPS;
}

/**
 * Outer cell t (hull triangle a b c, each corner swept along its hull ray): the sweep s >= 0 at which the swept
 * triangle's plane passes through p and p's barycentric weights in it (into w); null when p is not in the cell.
 */
function outerCell(set: LightProbeSet, t: number, p: readonly number[], w: number[]): number | null {
  const ix = set.tetrahedra.subarray(t * 4, t * 4 + 3);
  const a0 = at(set.positions, ix[0]!);
  const ra = at(set.hullRays, ix[0]!);
  const u0 = sub(at(set.positions, ix[1]!), a0);
  const u1 = sub(at(set.hullRays, ix[1]!), ra);
  const v0 = sub(at(set.positions, ix[2]!), a0);
  const v1 = sub(at(set.hullRays, ix[2]!), ra);
  const w0 = sub(p, a0);
  const w1: [number, number, number] = [-ra[0], -ra[1], -ra[2]];
  // det(u(s), v(s), w(s)) with u = u0 + s u1 etc.: a cubic in s
  const c00 = cross(u0, v0);
  const cmid = sub(cross(u0, v1), cross(v0, u1));
  const c11 = cross(u1, v1);
  const k0 = dot(c00, w0);
  const k1 = dot(c00, w1) + dot(cmid, w0);
  const k2 = dot(cmid, w1) + dot(c11, w0);
  const k3 = dot(c11, w1);
  let best: number | null = null;
  for (const s of cubicRoots(k3, k2, k1, k0)) {
    if (s < -EPS || (best !== null && s >= best)) continue;
    const a = [a0[0] + s * ra[0], a0[1] + s * ra[1], a0[2] + s * ra[2]];
    const e0 = [u0[0] + s * u1[0], u0[1] + s * u1[1], u0[2] + s * u1[2]];
    const e1 = [v0[0] + s * v1[0], v0[1] + s * v1[1], v0[2] + s * v1[2]];
    const e2 = sub(p, a);
    const d00 = dot(e0, e0);
    const d01 = dot(e0, e1);
    const d11 = dot(e1, e1);
    const d20 = dot(e2, e0);
    const d21 = dot(e2, e1);
    const den = d00 * d11 - d01 * d01;
    if (Math.abs(den) < 1e-12) continue;
    const wb = (d11 * d20 - d01 * d21) / den;
    const wc = (d00 * d21 - d01 * d20) / den;
    const wa = 1 - wb - wc;
    if (wa < -EPS || wb < -EPS || wc < -EPS) continue;
    best = Math.max(0, s);
    w[0] = wa;
    w[1] = wb;
    w[2] = wc;
  }
  return best;
}

/** the real roots of k3 s³ + k2 s² + k1 s + k0 (lower degrees when the leading terms vanish) */
export function cubicRoots(k3: number, k2: number, k1: number, k0: number): number[] {
  const scale = Math.max(Math.abs(k3), Math.abs(k2), Math.abs(k1), Math.abs(k0));
  if (scale === 0) return [];
  const tiny = 1e-12 * scale;
  if (Math.abs(k3) <= tiny) {
    if (Math.abs(k2) <= tiny) return Math.abs(k1) <= tiny ? [] : [-k0 / k1];
    const disc = k1 * k1 - 4 * k2 * k0;
    if (disc < 0) return [];
    const r = Math.sqrt(disc);
    return [(-k1 - r) / (2 * k2), (-k1 + r) / (2 * k2)];
  }
  // depressed cubic t³ + p t + q with s = t - b / 3
  const b = k2 / k3;
  const c = k1 / k3;
  const d = k0 / k3;
  const p = c - (b * b) / 3;
  const q = (2 * b * b * b) / 27 - (b * c) / 3 + d;
  const off = -b / 3;
  const disc = (q * q) / 4 + (p * p * p) / 27;
  if (disc > 0) {
    const r = Math.sqrt(disc);
    return [Math.cbrt(-q / 2 + r) + Math.cbrt(-q / 2 - r) + off];
  }
  if (p === 0) return [off];
  const m = 2 * Math.sqrt(-p / 3);
  const theta = Math.acos(Math.max(-1, Math.min(1, ((3 * q) / (p * m)) ))) / 3;
  return [0, 1, 2].map((k) => m * Math.cos(theta - (2 * Math.PI * k) / 3) + off);
}
