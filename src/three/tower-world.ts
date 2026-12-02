// A tower's 3D scene behind the tower view: its arena, filmed by the scene's camera posed by the dolly clip at the
// time the view's scroll gives. The floor banners of the view stand on the floor markers projected through that
// camera (`project`). Time comes from the caller (the scroll), so the pose is testable without WebGL. The
// progression chest is the scene's animated model, played by its controller (closed, opening, open).
import * as THREE from "three";
import type { TowerCamera, TowerSceneData } from "../content/tower-scene";
import type { Vec3 } from "../unity/skeleton";
import { buildArena, type Arena } from "./arena";
import type { PostShaders } from "../content/post-shaders";
import { SCENE_CANVAS, UnityPost } from "./unity-post";
import { UnityCamera } from "./unity-camera";
import { pipelines } from "./pipeline-assets";
import { ModelAnimator } from "./model-animator";
import { buildUnit, type Unit } from "./unit";
import type { UnitData } from "../content/unit";

/** Unity cameras look along +z, three.js cameras along -z: a half turn about y on the camera's own pose */
const LOOK = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);

/** The camera's world position and rotation (three.js camera terms) at clip time `t` (clamped to the clip). */
export function cameraPoseAt(cam: TowerCamera, t: number): { position: THREE.Vector3; quaternion: THREE.Quaternion } {
  const pos = new THREE.Vector3().fromArray(cam.position);
  const rot = new THREE.Quaternion().fromArray(cam.quaternion);
  const n = cam.times.length;
  if (n) {
    const time = Math.min(Math.max(t, 0), cam.times[n - 1]!);
    let i = 0;
    while (i < n - 2 && cam.times[i + 1]! <= time) i++;
    const j = Math.min(i + 1, n - 1);
    const span = cam.times[j]! - cam.times[i]!;
    const k = span > 0 ? Math.min(1, Math.max(0, (time - cam.times[i]!) / span)) : 0;
    if (cam.positions.length >= n * 3) {
      const a = new THREE.Vector3().fromArray(cam.positions, i * 3);
      pos.copy(a.lerp(new THREE.Vector3().fromArray(cam.positions, j * 3), k));
    }
    if (cam.quaternions.length >= n * 4) {
      const a = new THREE.Quaternion().fromArray(cam.quaternions, i * 4);
      rot.copy(a.slerp(new THREE.Quaternion().fromArray(cam.quaternions, j * 4), k));
    }
  }
  const world = new THREE.Matrix4().fromArray(cam.parent).multiply(new THREE.Matrix4().compose(pos, rot, new THREE.Vector3(1, 1, 1)));
  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  world.decompose(position, quaternion, new THREE.Vector3());
  return { position, quaternion: quaternion.multiply(LOOK) };
}

/** A point of the scene (three.js space) on a canvas of `w` × `h` pixels through `camera`; null behind it. */
export function projectPoint(camera: THREE.PerspectiveCamera, p: Vec3, w: number, h: number): { x: number; y: number } | null {
  const v = new THREE.Vector3(...p).project(camera);
  if (v.z > 1 || v.z < -1) return null;
  return { x: ((v.x + 1) / 2) * w, y: ((1 - v.y) / 2) * h };
}

export class TowerWorld {
  readonly camera = new THREE.PerspectiveCamera(60, 1, 0.3, 3000);
  private renderer: THREE.WebGLRenderer | null = null;
  private readonly scene = new THREE.Scene();
  private arena: Arena | null = null;
  private data: TowerSceneData | null = null;
  private size = { w: 1, h: 1 };
  /** the progression chest's model, its controller and what places it */
  private chest: { unit: Unit; anim: ModelAnimator; holder: THREE.Group } | null = null;

  /** the scene's post-processing (its global volume) */
  private post: UnityPost | null = null;
  /** draws the scene as the pipeline draws its camera (shadows, depth texture) */
  private pipeline: UnityCamera | null = null;

  constructor(private readonly canvas: HTMLCanvasElement) {}

  /** the dolly clip's length (seconds; 0 before a scene shows) */
  get duration(): number {
    return this.data?.camera.duration ?? 0;
  }

  /** `post`: the pipeline's post-processing programs (the scene's camera runs its volume; null: none) */
  show(data: TowerSceneData, post: PostShaders | null): void {
    this.data = data;
    // a world that fails to build stays unshown (no data): the per-frame calls skip it, so the screen over it keeps working
    try {
      this.renderer ??= new THREE.WebGLRenderer({ canvas: this.canvas, ...SCENE_CANVAS });
      this.renderer.setPixelRatio(1); // the canvas is sized in device pixels by the screen
      this.pipeline ??= new UnityCamera(this.renderer, pipelines.scene);
      this.renderer.setSize(this.size.w, this.size.h, false);
      this.arena?.dispose();
      this.arena = buildArena(data.arena);
      this.post?.dispose();
      this.post = data.arena.post && post ? new UnityPost(this.renderer, data.arena.post, post, pipelines.scene()) : null;
      this.post?.setSize(this.size.w, this.size.h);
      this.scene.add(this.arena.object3d);
      this.scene.background = new THREE.Color(0x101018);
      this.camera.fov = data.camera.fov;
      this.camera.near = data.camera.near;
      this.camera.far = data.camera.far;
      this.camera.updateProjectionMatrix();
      // the programs compile while the screen loads, not on its first frame
      void this.pipeline?.precompile(this.scene, this.camera, this.post);
    } catch (e) {
      this.data = null;
      throw e;
    }
  }

  /** Puts the progression chest (its model, under its parent's world matrix) in the scene. */
  setChest(data: UnitData, parent: Float32Array): void {
    this.removeChest();
    const unit = buildUnit(data, this.arena?.env);
    const holder = new THREE.Group();
    holder.matrixAutoUpdate = false;
    holder.matrix.fromArray(parent);
    holder.add(unit.object3d);
    this.scene.add(holder);
    this.chest = { unit, anim: new ModelAnimator(unit, undefined), holder };
    this.chest.anim.update(0);
  }

  /** a trigger of the chest's controller ("opening", "open") */
  chestState(trigger: string): void {
    this.chest?.anim.setTrigger(trigger);
  }

  /** the chest's animation `dt` seconds on */
  tick(dt: number): void {
    this.chest?.anim.update(dt);
  }

  private removeChest(): void {
    if (!this.chest) return;
    this.scene.remove(this.chest.holder);
    this.chest.unit.dispose();
    this.chest = null;
  }

  resize(w: number, h: number): void {
    if (!w || !h) return;
    this.size = { w, h };
    this.renderer?.setSize(w, h, false);
    this.post?.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** Poses the camera at clip time `t`. */
  setTime(t: number): void {
    if (!this.data) return;
    const pose = cameraPoseAt(this.data.camera, t);
    this.camera.position.copy(pose.position);
    this.camera.quaternion.copy(pose.quaternion);
    this.camera.updateMatrixWorld(true);
  }

  /** where a scene point shows on the canvas (pixels), or null behind the camera */
  project(p: Vec3): { x: number; y: number } | null {
    return projectPoint(this.camera, p, this.size.w, this.size.h);
  }

  render(): void {
    if (!this.renderer || !this.data) return;
    this.pipeline?.render(this.scene, this.camera, this.arena?.env ?? null, this.post);
  }

  dispose(): void {
    this.removeChest();
    this.arena?.dispose();
    this.arena = null;
    this.post?.dispose();
    this.post = null;
    this.pipeline?.dispose();
    this.pipeline = null;
    this.renderer?.dispose();
    this.renderer?.forceContextLoss();
    this.renderer = null;
  }
}
