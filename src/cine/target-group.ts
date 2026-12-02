// A group of targets framed as one: each member counts by its weight (a lighter one is drawn toward the group's
// average and shrinks), the group's box holds the members' spheres, and the group stands at the box's centre (or the
// weighted average). Seen from a camera, the members' spheres give the angles the group spans.
import * as THREE from "three";
import { Pose, type TargetGroupLike } from "./camera";
import { cameraRotationToTarget, DEG, EPSILON } from "./math";

export interface GroupMember {
  target: Pose;
  weight: number;
  radius: number;
}

const v = new THREE.Vector3();
const p = new THREE.Vector3();
const rot = new THREE.Vector2();
const ident = new THREE.Quaternion();
const up = new THREE.Vector3(0, 1, 0);

export class TargetGroup extends Pose implements TargetGroupLike {
  readonly isGroup = true as const;
  members: GroupMember[] = [];
  /** 0: the box's centre, 1: the weighted average */
  positionMode = 0;
  private averageWeight = 0;
  private readonly average = new THREE.Vector3();
  readonly box = new THREE.Box3();

  /** the members' weighted average (as of the last refresh) */
  get averagePosition(): THREE.Vector3 {
    return this.average;
  }

  get isEmpty(): boolean {
    for (const m of this.members) if (m.target.active && m.weight > EPSILON) return false;
    return true;
  }

  /** a member's sphere as it counts (position and radius into `out`: xyz + w) */
  memberSphere(m: GroupMember, out: THREE.Vector4): THREE.Vector4 {
    let w = 0;
    if (m.target.active) {
      w = Math.max(0, m.weight);
      w = this.averageWeight > EPSILON && w < this.averageWeight ? w / this.averageWeight : 1;
    }
    v.copy(this.average).lerp(m.target.position, w);
    return out.set(v.x, v.y, v.z, m.radius * w);
  }

  /** Recomputes the group from its members (once a frame, before cameras look at it). */
  refresh(): void {
    if (this.isEmpty) return;
    const pos = this.average.set(0, 0, 0);
    let weight = 0;
    let n = 0;
    for (const m of this.members) {
      if (!m.target.active || m.weight <= EPSILON) continue;
      n++;
      weight += m.weight;
      pos.addScaledVector(m.target.position, m.weight);
    }
    if (weight > EPSILON) {
      pos.divideScalar(weight);
      this.averageWeight = weight / n;
    } else {
      this.averageWeight = 0;
      pos.copy(this.position);
    }
    this.box.min.copy(pos);
    this.box.max.copy(pos);
    if (this.averageWeight > EPSILON) {
      for (const m of this.members) {
        if (!m.target.active) continue;
        this.memberSphere(m, s4);
        v.set(s4.w, s4.w, s4.w);
        this.box.expandByPoint(p.set(s4.x, s4.y, s4.z).sub(v));
        this.box.expandByPoint(p.set(s4.x, s4.y, s4.z).add(v));
      }
    }
    if (this.positionMode === 1) this.position.copy(this.average);
    else this.box.getCenter(this.position);
  }

  /** the group's bounding sphere: centre into `out`, radius returned */
  sphere(out: THREE.Vector3): number {
    this.box.getCenter(out);
    return this.box.getSize(v).multiplyScalar(0.5).length();
  }

  /**
   * The angles (degrees: x vertical, y horizontal) the members span seen from `observer` (a camera's world matrix), and
   * the depth range they cover.
   */
  angularBounds(observer: THREE.Matrix4, minA: THREE.Vector2, maxA: THREE.Vector2, zRange: THREE.Vector2): void {
    inverse.copy(observer).invert();
    minA.set(0, 0);
    maxA.set(0, 0);
    zRange.set(0, 0);
    let first = true;
    for (const m of this.members) {
      this.memberSphere(m, s4);
      p.set(s4.x, s4.y, s4.z).applyMatrix4(inverse);
      const r = p.length();
      let extra = 0;
      if (r > EPSILON && s4.w > EPSILON) extra = Math.atan2(s4.w, r) / DEG;
      cameraRotationToTarget(ident, p, up, rot);
      if (first) {
        minA.set(rot.x - extra, rot.y - extra);
        maxA.set(rot.x + extra, rot.y + extra);
        zRange.set(p.z - s4.w, p.z + s4.w);
        first = false;
      } else {
        minA.set(Math.min(minA.x, rot.x - extra), Math.min(minA.y, rot.y - extra));
        maxA.set(Math.max(maxA.x, rot.x + extra), Math.max(maxA.y, rot.y + extra));
        zRange.set(Math.min(zRange.x, p.z - s4.w), Math.max(zRange.y, p.z + s4.w));
      }
    }
  }
}

const s4 = new THREE.Vector4();
const inverse = new THREE.Matrix4();
