// A trail renderer (content/arena.ts ArenaTrail): the ribbon its object leaves as it moves, as the engine's trail
// renderer builds it. Each frame drawn the object's place is read: a point is left once it is at least the minimum
// vertex distance from the last one (the newest point follows the object), points older than the trail's time go;
// the ribbon through them (newest first) faces the camera, as wide as the width curve and in the colour gradient along
// the trail (0 at the object, 1 at its end by the points' age), the texture stretched once along it. Points are kept in
// world space, so the ribbon stays behind where the object went. Preallocated buffers: no allocation per frame.
import * as THREE from "three";
import type { ArenaTrail } from "../content/arena";
import { evalCurve, evalGradient } from "./particles";

/** the most points a trail keeps */
const MAX_POINTS = 128;
const at = new THREE.Vector3();
const eye = new THREE.Vector3();
const dir = new THREE.Vector3();
const side = new THREE.Vector3();
const COLOR = new Float32Array(4);

export class TrailRibbon {
  /** the ribbon (world space: its own matrix stays the identity) */
  readonly mesh: THREE.Mesh;
  /** the object it follows (placed at the trail's matrix under the scene it belongs to) */
  readonly anchor = new THREE.Object3D();
  private readonly geometry = new THREE.BufferGeometry();
  private readonly points = new Float32Array(MAX_POINTS * 3);
  private readonly times = new Float64Array(MAX_POINTS);
  /** committed points, oldest first */
  private count = 0;
  private time = 0;
  private last = -Infinity;

  /** `bind` runs the material's program for the camera before each draw */
  constructor(
    private readonly data: ArenaTrail,
    material: THREE.Material,
    bind?: (renderer: THREE.WebGLRenderer, object: THREE.Object3D, camera: THREE.Camera, geometry: THREE.BufferGeometry) => void,
  ) {
    this.anchor.name = data.name;
    this.anchor.matrixAutoUpdate = false;
    this.anchor.matrix.fromArray(data.matrix);
    const quads = MAX_POINTS;
    this.geometry.setAttribute("in_POSITION0", new THREE.BufferAttribute(new Float32Array(quads * 12), 3).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute("in_COLOR0", new THREE.BufferAttribute(new Float32Array(quads * 16), 4).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute("in_TEXCOORD0", new THREE.BufferAttribute(new Float32Array(quads * 8), 2).setUsage(THREE.DynamicDrawUsage));
    const index = new Uint32Array(quads * 6);
    for (let i = 0; i < quads; i++) index.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3], i * 6);
    this.geometry.setIndex(new THREE.BufferAttribute(index, 1));
    this.geometry.setDrawRange(0, 0);
    this.mesh = new THREE.Mesh(this.geometry, material);
    this.mesh.name = `${data.name} trail`;
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.matrixWorldAutoUpdate = false;
    this.mesh.onBeforeRender = (renderer, _s, camera) => {
      this.follow();
      this.build(camera);
      bind?.(renderer, this.mesh, camera, this.geometry);
    };
  }

  /** the scene's clock (seconds); a clock going back (a reused object starting over) clears the trail */
  setTime(seconds: number): void {
    if (seconds < this.time) this.clear();
    this.time = seconds;
  }

  clear(): void {
    this.count = 0;
    this.last = -Infinity;
  }

  /** reads the object's place: a new point when it moved far enough, old points dropped */
  private follow(): void {
    at.setFromMatrixPosition(this.anchor.matrixWorld);
    let drop = 0;
    while (drop < this.count && this.time - this.times[drop]! > this.data.time) drop++;
    if (drop) {
      this.points.copyWithin(0, drop * 3, this.count * 3);
      this.times.copyWithin(0, drop, this.count);
      this.count -= drop;
    }
    if (!this.data.emitting || this.time === this.last) return;
    const n = this.count;
    const far = n === 0 || Math.hypot(at.x - this.points[(n - 1) * 3]!, at.y - this.points[(n - 1) * 3 + 1]!, at.z - this.points[(n - 1) * 3 + 2]!) >= this.data.minVertexDistance;
    if (!far) return;
    if (n === MAX_POINTS) {
      this.points.copyWithin(0, 3, n * 3);
      this.times.copyWithin(0, 1, n);
      this.count--;
    }
    at.toArray(this.points, this.count * 3);
    this.times[this.count] = this.time;
    this.count++;
    this.last = this.time;
  }

  /** the ribbon from the object (its place now) through the points left, facing `camera` */
  private build(camera: THREE.Camera): void {
    const pos = (this.geometry.getAttribute("in_POSITION0") as THREE.BufferAttribute).array as Float32Array;
    const col = (this.geometry.getAttribute("in_COLOR0") as THREE.BufferAttribute).array as Float32Array;
    const uv = (this.geometry.getAttribute("in_TEXCOORD0") as THREE.BufferAttribute).array as Float32Array;
    eye.setFromMatrixPosition(camera.matrixWorld);
    const n = this.count;
    const total = n + 1; // the object's place now, then the points newest first
    let quads = 0;
    for (let i = 0; i + 1 < total && quads < MAX_POINTS; i++) {
      const a = i === 0 ? -1 : n - i;
      const b = n - i - 1;
      const ax = a < 0 ? at.x : this.points[a * 3]!;
      const ay = a < 0 ? at.y : this.points[a * 3 + 1]!;
      const az = a < 0 ? at.z : this.points[a * 3 + 2]!;
      const bx = this.points[b * 3]!;
      const by = this.points[b * 3 + 1]!;
      const bz = this.points[b * 3 + 2]!;
      dir.set(bx - ax, by - ay, bz - az);
      if (dir.lengthSq() < 1e-12) continue;
      side.set(eye.x - ax, eye.y - ay, eye.z - az).cross(dir).normalize();
      // along the trail by the points' age (0 at the object, 1 at the trail's time)
      const ka = a < 0 ? 0 : Math.min(1, (this.time - this.times[a]!) / this.data.time);
      const kb = Math.min(1, (this.time - this.times[b]!) / this.data.time);
      const wa = evalCurve(this.data.width, ka) / 2;
      const wb = evalCurve(this.data.width, kb) / 2;
      const o = quads * 12;
      pos[o] = ax - side.x * wa;
      pos[o + 1] = ay - side.y * wa;
      pos[o + 2] = az - side.z * wa;
      pos[o + 3] = ax + side.x * wa;
      pos[o + 4] = ay + side.y * wa;
      pos[o + 5] = az + side.z * wa;
      pos[o + 6] = bx + side.x * wb;
      pos[o + 7] = by + side.y * wb;
      pos[o + 8] = bz + side.z * wb;
      pos[o + 9] = bx - side.x * wb;
      pos[o + 10] = by - side.y * wb;
      pos[o + 11] = bz - side.z * wb;
      // the texture once along the trail (stretch), or once per segment
      const ua = this.data.textureMode === 0 ? i / (total - 1) : 0;
      const ub = this.data.textureMode === 0 ? (i + 1) / (total - 1) : 1;
      const q = quads * 8;
      uv[q] = ua;
      uv[q + 1] = 0;
      uv[q + 2] = ua;
      uv[q + 3] = 1;
      uv[q + 4] = ub;
      uv[q + 5] = 1;
      uv[q + 6] = ub;
      uv[q + 7] = 0;
      evalGradient(this.data.color, ka, COLOR);
      for (let c = 0; c < 4; c++) col[quads * 16 + c] = col[quads * 16 + 4 + c] = COLOR[c]!;
      evalGradient(this.data.color, kb, COLOR);
      for (let c = 0; c < 4; c++) col[quads * 16 + 8 + c] = col[quads * 16 + 12 + c] = COLOR[c]!;
      quads++;
    }
    this.geometry.setDrawRange(0, quads * 6);
    (this.geometry.getAttribute("in_POSITION0") as THREE.BufferAttribute).needsUpdate = true;
    (this.geometry.getAttribute("in_COLOR0") as THREE.BufferAttribute).needsUpdate = true;
    (this.geometry.getAttribute("in_TEXCOORD0") as THREE.BufferAttribute).needsUpdate = true;
  }

  dispose(): void {
    this.geometry.dispose();
    this.mesh.removeFromParent();
    this.anchor.removeFromParent();
  }
}
