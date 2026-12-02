// Dolly paths and carts: a path of waypoints joined by cubic Bezier segments (each waypoint's tangent sets the
// control points), rolled per waypoint, looped or not; positions along it in path units (waypoint index + fraction),
// distance or 0..1, distance mapped through a table sampled `resolution` times a segment. A cart stands on its path at
// its position (moved by its speed each frame, or set by a timeline) and faces along it.
import * as THREE from "three";
import { almostZero, angleAxis, EPSILON, FORWARD, lookRotation, UP } from "./math";
import type { Pose } from "./camera";

export interface Waypoint {
  position: THREE.Vector3;
  tangent: THREE.Vector3;
  roll: number;
}

export const PositionUnits = { PathUnits: 0, Distance: 1, Normalized: 2 } as const;

const a = new THREE.Vector3();
const b = new THREE.Vector3();
const c = new THREE.Vector3();
const d = new THREE.Vector3();
const q = new THREE.Quaternion();
const rollQ = new THREE.Quaternion();
const up = new THREE.Vector3();

function bezier(t: number, p0: THREE.Vector3, p1: THREE.Vector3, p2: THREE.Vector3, p3: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
  t = Math.min(1, Math.max(0, t));
  const s = 1 - t;
  return out
    .copy(p0)
    .multiplyScalar(s * s * s)
    .addScaledVector(p1, 3 * s * s * t)
    .addScaledVector(p2, 3 * s * t * t)
    .addScaledVector(p3, t * t * t);
}

function bezierTangent(t: number, p0: THREE.Vector3, p1: THREE.Vector3, p2: THREE.Vector3, p3: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
  t = Math.min(1, Math.max(0, t));
  const k2 = t * t;
  out.set(0, 0, 0);
  out.addScaledVector(p0, -3 * k2 + 6 * t - 3);
  out.addScaledVector(p1, 9 * k2 - 12 * t + 3);
  out.addScaledVector(p2, -9 * k2 + 6 * t);
  out.addScaledVector(p3, 3 * k2);
  return out;
}

export class DollyPath {
  private distanceToPos: Float32Array | null = null;
  private posToDistance: Float32Array | null = null;
  private length = 0;
  private posStep = 0;
  private distanceStep = 0;

  constructor(
    /** the path's own transform (waypoints are in its space) */
    readonly transform: Pose,
    readonly waypoints: Waypoint[],
    readonly looped: boolean,
    readonly resolution: number,
  ) {}

  get maxPos(): number {
    const n = this.waypoints.length - 1;
    if (n < 1) return 0;
    return this.looped ? n + 1 : n;
  }

  standardizePos(pos: number): number {
    const max = this.maxPos;
    if (max === 0) return 0;
    if (this.looped) {
      pos %= max;
      if (pos < 0) pos += max;
      return pos;
    }
    return Math.min(Math.max(pos, 0), max);
  }

  private bounds(pos: number): [number, number, number] {
    pos = this.standardizePos(pos);
    const n = this.waypoints.length;
    const rounded = Math.round(pos);
    if (Math.abs(pos - rounded) < EPSILON) {
      const i = rounded === n ? 0 : rounded;
      return [pos, i, i];
    }
    let ia = Math.floor(pos);
    if (ia >= n) {
      pos -= this.maxPos;
      ia = 0;
    }
    let ib = Math.ceil(pos);
    if (ib >= n) ib = 0;
    return [pos, ia, ib];
  }

  /** a point on the path (path units), world */
  position(pos: number, out: THREE.Vector3): THREE.Vector3 {
    if (!this.waypoints.length) return out.copy(this.transform.position);
    const [p, ia, ib] = this.bounds(pos);
    const wa = this.waypoints[ia]!;
    const wb = this.waypoints[ib]!;
    if (ia === ib) out.copy(wa.position);
    else bezier(p - ia, wa.position, a.copy(wa.position).add(wa.tangent), b.copy(wb.position).sub(wb.tangent), wb.position, out);
    return out.applyQuaternion(this.transform.rotation).add(this.transform.position);
  }

  /** the path's direction there, world */
  tangent(pos: number, out: THREE.Vector3): THREE.Vector3 {
    if (!this.waypoints.length) return out.copy(FORWARD).applyQuaternion(this.transform.rotation);
    const [p, ia, ib] = this.bounds(pos);
    const wa = this.waypoints[ia]!;
    const wb = this.waypoints[ib]!;
    if (ia === ib) out.copy(wa.tangent);
    else bezierTangent(p - ia, wa.position, a.copy(wa.position).add(wa.tangent), b.copy(wb.position).sub(wb.tangent), wb.position, out);
    return out.applyQuaternion(this.transform.rotation);
  }

  /** facing along the path, rolled */
  orientation(pos: number, out: THREE.Quaternion): THREE.Quaternion {
    out.copy(this.transform.rotation);
    if (!this.waypoints.length) return out;
    const [p, ia, ib] = this.bounds(pos);
    let roll: number;
    if (ia === ib) roll = this.waypoints[ia]!.roll;
    else {
      let ra = this.waypoints[ia]!.roll;
      let rb = this.waypoints[ib]!.roll;
      if (ib === 0) {
        ra %= 360;
        rb %= 360;
      }
      roll = ra + (rb - ra) * Math.min(1, Math.max(0, p - ia));
    }
    const fwd = this.tangent(p, c);
    if (!almostZero(fwd)) {
      up.copy(UP).applyQuaternion(this.transform.rotation);
      lookRotation(fwd, up, q);
      out.copy(q).multiply(angleAxis(roll, FORWARD as THREE.Vector3, rollQ));
    }
    return out;
  }

  get pathLength(): number {
    if (this.resolution < 1) return 0;
    if (!this.posToDistance) this.resample();
    return this.length;
  }

  private resample(): void {
    const step = 1 / Math.max(1, this.resolution);
    const n = Math.round(this.maxPos / step) + 1;
    const p2d = new Float32Array(n);
    this.posStep = step;
    this.length = 0;
    this.position(0, d);
    let pos = 0;
    for (let i = 1; i < n; i++) {
      pos += step;
      this.position(pos, c);
      this.length += d.distanceTo(c);
      d.copy(c);
      p2d[i] = this.length;
    }
    const d2p = new Float32Array(n);
    if (n > 1) {
      const dstep = this.length / (n - 1);
      this.distanceStep = dstep;
      let dist = 0;
      let pi = 1;
      for (let i = 1; i < n; i++) {
        dist += dstep;
        let dd = p2d[pi]!;
        while (dd < dist && pi < n - 1) dd = p2d[++pi]!;
        const d0 = p2d[pi - 1]!;
        d2p[i] = step * ((dist - d0) / (dd - d0) + pi - 1);
      }
    }
    this.posToDistance = p2d;
    this.distanceToPos = d2p;
  }

  standardizeDistance(distance: number): number {
    const len = this.pathLength;
    if (len < 1e-5) return 0;
    if (this.looped) {
      distance %= len;
      if (distance < 0) distance += len;
    }
    return Math.min(Math.max(distance, 0), len);
  }

  standardizeUnit(pos: number, units: number): number {
    if (units === PositionUnits.PathUnits) return this.standardizePos(pos);
    if (units === PositionUnits.Distance) return this.standardizeDistance(pos);
    const len = this.pathLength;
    if (len < EPSILON) return 0;
    return this.standardizeDistance(pos * len) / len;
  }

  /** a position in `units` as path units */
  toPathUnits(pos: number, units: number): number {
    if (units === PositionUnits.PathUnits) return pos;
    const len = this.pathLength;
    if (this.resolution < 1 || len < EPSILON) return 0;
    if (units === PositionUnits.Normalized) pos *= len;
    pos = this.standardizeDistance(pos);
    const table = this.distanceToPos!;
    const k = pos / this.distanceStep;
    const i = Math.floor(k);
    if (i >= table.length - 1) return this.maxPos;
    return table[i]! + (table[i + 1]! - table[i]!) * (k - i);
  }
}

/** A transform that rides a path. */
export class DollyCart {
  constructor(
    readonly transform: Pose,
    public path: DollyPath | null,
    public position: number,
    public speed: number,
    readonly units: number,
  ) {}

  /** moves by its speed over `dt` seconds and stands there */
  update(dt: number): void {
    this.place(this.position + this.speed * dt);
  }

  place(at: number): void {
    const p = this.path;
    if (!p) return;
    this.position = p.standardizeUnit(at, this.units);
    const native = p.toPathUnits(this.position, this.units);
    p.position(native, this.transform.position);
    p.orientation(native, this.transform.rotation);
  }
}
