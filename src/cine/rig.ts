// A prefab's cameras brought to life (main thread): its object tree with each object's placement (local, and world
// once a frame), its virtual cameras, blend lists, target groups, dolly paths and carts built on that tree, and its
// brain. Timelines (timeline.ts) and code move the tree; `update` places everything and runs the brain.
import * as THREE from "three";
import type { CineRig as RigData, RigCamera } from "../content/cinematic";
import { BlendListCamera } from "./blend-list";
import { ClearShotCamera } from "./clear-shot";
import { Brain } from "./brain";
import { Pose, VirtualCamera, type CineCamera, type CineComponent } from "./camera";
import { Composer, GroupComposer, HardLookAt, MultiChannelPerlin, Transposer } from "./components";
import { DollyCart, DollyPath } from "./path";
import { ShakeExtension } from "./shake";
import { TargetGroup } from "./target-group";
import type { CameraState } from "./state";
import type { LensSettings } from "./state";

export interface RigNodeState {
  readonly name: string;
  readonly parent: number;
  readonly position: THREE.Vector3;
  readonly rotation: THREE.Quaternion;
  readonly scale: THREE.Vector3;
  active: boolean;
}

/** how a rig's battle composer finds the units it frames (battle-composer.ts) */
export type ComposerFactory = (cam: RigCamera & { kind: "vcam" }) => CineComponent | null;

const tmpV = new THREE.Vector3();
const tmpQ = new THREE.Quaternion();

/**
 * Each object's world placement (engine space) as the prefab itself puts it, its root at its own placement: what the
 * prefab's content was built at (as placeNodes composes them: position, rotation, scale per axis down the tree).
 */
export function prefabRest(data: RigData): THREE.Matrix4[] {
  const pos: THREE.Vector3[] = [];
  const rot: THREE.Quaternion[] = [];
  const scale: THREE.Vector3[] = [];
  return data.nodes.map((n, i) => {
    const p = new THREE.Vector3(...n.position);
    const q = new THREE.Quaternion(...n.rotation);
    const s = new THREE.Vector3(...n.scale);
    if (n.parent >= 0) {
      p.multiply(scale[n.parent]!).applyQuaternion(rot[n.parent]!).add(pos[n.parent]!);
      q.premultiply(rot[n.parent]!);
      s.multiply(scale[n.parent]!);
    }
    pos[i] = p;
    rot[i] = q;
    scale[i] = s;
    return new THREE.Matrix4().compose(p, q, s);
  });
}

export class CameraRig {
  readonly nodes: RigNodeState[];
  /** each node's world placement (Unity space); a target group's node holds the group itself */
  readonly poses: Pose[];
  private readonly worldScale: THREE.Vector3[];
  readonly cameras: (CineCamera | null)[] = [];
  readonly groups: TargetGroup[] = [];
  readonly carts: DollyCart[] = [];
  readonly brain: Brain;
  /** cameras queued with the brain (enabled, their object active) */
  private readonly queued = new Set<CineCamera>();
  private readonly cameraEnabled: boolean[];

  constructor(
    readonly data: RigData,
    options: { shake?: { offset: THREE.Vector3 }; battleComposer?: ComposerFactory; random?: () => number; brain?: Brain } = {},
  ) {
    this.nodes = data.nodes.map((n) => ({
      name: n.name,
      parent: n.parent,
      position: new THREE.Vector3(...n.position),
      rotation: new THREE.Quaternion(...n.rotation),
      scale: new THREE.Vector3(...n.scale),
      active: n.active,
    }));
    const groupNodes = new Map(data.groups.map((g) => [g.node, g]));
    this.poses = data.nodes.map((n, i) => (groupNodes.has(i) ? new TargetGroup(n.name) : new Pose(n.name)));
    this.worldScale = data.nodes.map(() => new THREE.Vector3(1, 1, 1));
    for (const g of data.groups) {
      const tg = this.poses[g.node] as TargetGroup;
      tg.positionMode = g.positionMode;
      tg.members = g.members.filter((m) => m.node >= 0).map((m) => ({ target: this.poses[m.node]!, weight: m.weight, radius: m.radius }));
      this.groups.push(tg);
    }
    const paths = data.paths.map((p) => new DollyPath(this.poses[p.node]!, p.waypoints.map((w) => ({ position: new THREE.Vector3(...w.position), tangent: new THREE.Vector3(...w.tangent), roll: w.roll })), p.looped, p.resolution));
    for (const c of data.carts) this.carts.push(new DollyCart(this.poses[c.node]!, c.path >= 0 ? paths[c.path]! : null, c.position, c.speed, c.units));
    // a prefab played into a scene's camera (a cinematic) shares that camera's brain
    this.brain = options.brain ?? new Brain(data.brain ? { style: data.brain.defaultBlend.style, time: data.brain.defaultBlend.time, curve: data.brain.defaultBlend.curve } : undefined);
    const pose = (i: number) => (i >= 0 ? this.poses[i]! : null);
    // cameras first (blend lists name them), then parents
    for (const c of data.cameras) {
      if (c.kind === "vcam") {
        const v = new VirtualCamera(c.name, c.priority, this.poses[c.node]!, { ...c.lens }, pose(c.lookAt), pose(c.follow));
        if (c.body) v.add(new Transposer({ bindingMode: c.body.bindingMode, followOffset: c.body.followOffset, damping: c.body.damping, angularDamping: c.body.angularDamping }));
        if (c.aim?.kind === "composer") v.add(new Composer(c.aim));
        else if (c.aim?.kind === "group") v.add(new GroupComposer(c.aim));
        else if (c.aim?.kind === "hardLookAt") v.add(new HardLookAt());
        else if (c.aim?.kind === "battle") {
          const comp = options.battleComposer?.(c);
          if (comp) v.add(comp);
        }
        if (c.noise) v.add(new MultiChannelPerlin({ position: c.noise.position as never, orientation: c.noise.orientation as never }, c.noise.amplitudeGain, c.noise.frequencyGain, options.random));
        if (c.shake && options.shake) v.extensions.push(new ShakeExtension(options.shake));
        this.cameras.push(v);
      } else if (c.kind === "clearShot") {
        const cs = new ClearShotCamera(c.name, c.priority, { style: c.defaultBlend.style, time: c.defaultBlend.time, curve: c.defaultBlend.curve }, pose(c.lookAt), pose(c.follow));
        if (c.shake && options.shake) cs.extensions.push(new ShakeExtension(options.shake));
        this.cameras.push(cs);
      } else {
        const l = new BlendListCamera(c.name, c.priority, pose(c.lookAt), pose(c.follow));
        if (c.shake && options.shake) l.extensions.push(new ShakeExtension(options.shake));
        this.cameras.push(l);
      }
    }
    data.cameras.forEach((c, i) => {
      const cam = this.cameras[i]!;
      if (c.kind === "blendList") {
        const l = cam as BlendListCamera;
        l.instructions = c.instructions.map((ins) => ({ camera: this.cameras[ins.camera]!, hold: ins.hold, blend: { style: ins.blend.style, time: ins.blend.time, curve: ins.blend.curve } }));
      }
    });
    // a camera directly under another camera's object is that camera's child
    const camOfNode = new Map<number, CineCamera>();
    data.cameras.forEach((c, i) => camOfNode.set(c.node, this.cameras[i]!));
    data.cameras.forEach((c, i) => {
      const parentCam = camOfNode.get(data.nodes[c.node]!.parent);
      if (!parentCam) return;
      this.cameras[i]!.parent = parentCam;
      if (parentCam instanceof ClearShotCamera) parentCam.children.push({ camera: this.cameras[i]!, active: () => this.poses[c.node]!.active });
    });
    this.cameraEnabled = data.cameras.map((c) => c.enabled);
  }

  /** a node by its path from the root's children ("A/B"), -1 if none */
  find(path: string): number {
    const parts = path.split("/");
    let at = 0;
    for (const p of parts) {
      const next = this.nodes.findIndex((n, i) => n.parent === at && n.name === p && i > at);
      if (next < 0) return -1;
      at = next;
    }
    return at;
  }

  /** a camera by its object's name */
  camera(name: string): CineCamera | null {
    const i = this.data.cameras.findIndex((c) => c.name === name);
    return i >= 0 ? this.cameras[i]! : null;
  }

  activeInHierarchy(node: number): boolean {
    for (let n = node; n >= 0; n = this.nodes[n]!.parent) if (!this.nodes[n]!.active) return false;
    return true;
  }

  /** world placements from the local ones (parents come before their children) */
  placeNodes(): void {
    const n = this.nodes.length;
    for (let i = 0; i < n; i++) {
      const node = this.nodes[i]!;
      const pose = this.poses[i]!;
      const ws = this.worldScale[i]!;
      if (node.parent < 0) {
        if (!(pose instanceof TargetGroup) || pose.isEmpty) pose.position.copy(node.position);
        pose.rotation.copy(node.rotation);
        ws.copy(node.scale);
      } else {
        const pp = this.poses[node.parent]!;
        const ps = this.worldScale[node.parent]!;
        if (!(pose instanceof TargetGroup) || pose.isEmpty) pose.position.copy(tmpV.copy(node.position).multiply(ps).applyQuaternion(pp.rotation).add(pp.position));
        pose.rotation.copy(pp.rotation).multiply(node.rotation);
        ws.copy(ps).multiply(node.scale);
      }
      pose.active = node.parent < 0 ? node.active : node.active && this.poses[node.parent]!.active;
    }
  }

  /** a node's world matrix (engine space, scale included), as of the last placement */
  worldMatrix(node: number, out: THREE.Matrix4): THREE.Matrix4 {
    const p = this.poses[node]!;
    return out.compose(p.position, p.rotation, this.worldScale[node]!);
  }

  /** a node's world scale, as of the last placement */
  worldScaleOf(node: number): THREE.Vector3 {
    return this.worldScale[node]!;
  }

  /** sets a node's local placement from a world one (a cart riding its path) */
  setWorld(node: number, position: THREE.Vector3, rotation: THREE.Quaternion): void {
    const n = this.nodes[node]!;
    if (n.parent < 0) {
      n.position.copy(position);
      n.rotation.copy(rotation);
      return;
    }
    const pp = this.poses[n.parent]!;
    const inv = tmpQ.copy(pp.rotation).invert();
    n.position.copy(position).sub(pp.position).applyQuaternion(inv).divide(this.worldScale[n.parent]!);
    n.rotation.copy(inv).multiply(rotation);
  }

  /** the lens settings of a virtual camera (a timeline can animate its field of view) */
  lensOf(node: number): LensSettings | null {
    const i = this.data.cameras.findIndex((c) => c.node === node && c.kind === "vcam");
    return i >= 0 ? (this.cameras[i] as VirtualCamera).lens : null;
  }

  /** One frame: places the tree, moves the carts, refreshes the groups, queues the live cameras and runs the brain. */
  update(dt: number, now: number, aspect: number): CameraState {
    this.prepare(dt, aspect);
    return this.brain.update(dt, now);
  }

  /** One frame without running the brain (a rig sharing another's brain): places, moves, refreshes and queues. */
  prepare(dt: number, aspect: number): void {
    this.placeNodes();
    for (let i = 0; i < this.carts.length; i++) {
      const c = this.carts[i]!;
      if (!c.transform.active) continue;
      if (this.data.carts[i]!.updateMethod !== 2) c.update(dt);
      else c.place(c.position);
      this.setWorld(this.data.carts[i]!.node, c.transform.position, c.transform.rotation);
    }
    if (this.carts.length) this.placeNodes();
    for (const g of this.groups) g.refresh();
    for (let i = 0; i < this.cameras.length; i++) {
      const cam = this.cameras[i]!;
      if (cam instanceof VirtualCamera) cam.lens.aspect = aspect;
      const on = this.cameraEnabled[i]! && this.poses[this.data.cameras[i]!.node]!.active;
      if (on && !this.queued.has(cam)) {
        this.queued.add(cam);
        this.brain.enable(cam);
      } else if (!on && this.queued.has(cam)) {
        this.queued.delete(cam);
        this.brain.disable(cam);
        if (cam instanceof VirtualCamera) cam.invalidate();
      }
    }
  }

  /** takes the rig's cameras out of its brain (a cinematic leaving a shared brain) */
  release(): void {
    for (const cam of this.queued) this.brain.disable(cam);
    this.queued.clear();
  }

  /** a camera's component switched on or off by code */
  setCameraEnabled(cam: CineCamera, on: boolean): void {
    const i = this.cameras.indexOf(cam);
    if (i >= 0) this.cameraEnabled[i] = on;
  }
}
