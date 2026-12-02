// The squad select's 3D stage behind the squad view (content/squad-scene.ts): the hall filmed by its camera, and the
// squad's units standing on the five slot markers — each its detail model placed by its squad offset, playing its
// idle, lit by the hall's light; a slot's empty slot indicator shows only while no unit stands there. The view's slot
// side info (stats, leader) stands where a marker shows (`project`).
// Effect objects the view puts on a marker (the friendly brawl's bolster effects) play there until the stage goes.
// Time comes from the caller (`render(now)`, seconds).
import * as THREE from "three";
import type { ArenaData } from "../content/arena";
import type { SquadSceneData } from "../content/squad-scene";
import type { UnitStage, V3 } from "../content/unit-stage";
import { buildArena, type Arena } from "./arena";
import type { PostShaders } from "../content/post-shaders";
import { UnityPost, SCENE_CANVAS } from "./unity-post";
import { applyLens } from "./lens";
import { isPosed, onPose, frameStep } from "../motion/clock";
import { ModelAnimator } from "./model-animator";
import { projectPoint } from "./tower-world";
import type { Unit } from "./unit";
import { stageIdleClip } from "./unit-details-stage";
import { UnityEnv } from "./unity-material";
import { UnityCamera } from "./unity-camera";
import { pipelines } from "./pipeline-assets";

/** Unity cameras look along +z, three.js cameras along -z: a half turn about y on the camera's own pose */
const LOOK = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
const DEG = Math.PI / 180;
/** a Unity rotation (Euler degrees, applied z, x, y), mirrored on x */
const unityQuat = (e: V3) => {
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(e[0] * DEG, e[1] * DEG, e[2] * DEG, "YXZ"));
  return new THREE.Quaternion(q.x, -q.y, -q.z, q.w);
};

export class SquadWorld {
  readonly camera = new THREE.PerspectiveCamera(60, 1, 0.3, 3000);
  private renderer: THREE.WebGLRenderer | null = null;
  private readonly scene = new THREE.Scene();
  private arena: Arena | null = null;
  private data: SquadSceneData | null = null;
  /** the hall's post-processing (its global volume) */
  private post: UnityPost | null = null;
  /** draws the hall as the pipeline draws its camera (shadows, depth texture) */
  private pipeline: UnityCamera | null = null;
  private size = { w: 1, h: 1 };
  private readonly slots: ({ unit: Unit; holder: THREE.Group; anim: ModelAnimator } | null)[] = [];
  /** effect objects standing on markers: each its own time since it was put there */
  private readonly effects: { arena: Arena; holder: THREE.Group; t: number }[] = [];
  private last: number | null = null;

  /** the seconds the motion clock is posed at (while it is): the units' idles played again from the start for that
   *  long, so a picture compared run to run catches the same pose */
  private posedAt = 0;
  private readonly unpose = onPose((seconds) => {
    this.posedAt = seconds;
    for (const s of this.slots) s?.anim.restart(seconds);
  });

  constructor(private readonly canvas: HTMLCanvasElement) {}

  /** what the hall's original programs read (its lights, ambient, fog), for the units standing in it */
  get env(): UnityEnv {
    return this.arena?.env ?? (this.fallbackEnv ??= new UnityEnv());
  }

  private fallbackEnv: UnityEnv | null = null;

  /** `post`: the pipeline's post-processing programs (null: the picture without post-processing) */
  show(data: SquadSceneData, post: PostShaders | null): void {
    this.data = data;
    // a world that fails to build stays unshown (no data): the per-frame calls skip it, so the screen over it keeps working
    try {
      this.renderer ??= new THREE.WebGLRenderer({ canvas: this.canvas, ...SCENE_CANVAS });
      this.renderer.setPixelRatio(1); // the canvas is sized in device pixels by the screen
      this.pipeline ??= new UnityCamera(this.renderer, pipelines.scene);
      this.renderer.setSize(this.size.w, this.size.h, false);
      this.arena?.dispose();
      this.arena = buildArena(data.arena);
      this.scene.add(this.arena.object3d);
      this.scene.background = new THREE.Color(0, 0, 0);
      this.post?.dispose();
      this.post = data.arena.post && post ? new UnityPost(this.renderer, data.arena.post, post, pipelines.scene()) : null;
      this.post?.setSize(this.size.w, this.size.h);
      const c = data.camera;
      this.camera.position.fromArray(c.position);
      this.camera.quaternion.fromArray(c.quaternion).multiply(LOOK);
      this.camera.near = c.near;
      this.camera.far = c.far;
      this.resize(this.size.w, this.size.h);
      // the programs compile while the screen loads, not on its first frame
      void this.pipeline?.precompile(this.scene, this.camera, this.post);
    } catch (e) {
      this.data = null;
      throw e;
    }
  }

  get shown(): boolean {
    return this.data !== null;
  }

  resize(w: number, h: number): void {
    if (!w || !h) return;
    if (w !== this.size.w || h !== this.size.h) this.post?.setSize(w, h);
    this.size = { w, h };
    this.renderer?.setSize(w, h, false);
    if (this.data) applyLens(this.camera, this.data.camera.lens, w / h);
    else {
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
    }
    this.camera.updateMatrixWorld(true);
  }

  /** Puts a model on slot `slot`'s marker (the one standing there is disposed); null empties the slot. */
  setUnit(slot: number, unit: Unit | null, stage: UnitStage | null): void {
    const old = this.slots[slot];
    if (old) {
      old.unit.dispose();
      old.holder.removeFromParent();
    }
    this.slots[slot] = null;
    const marker = this.data?.markers[slot];
    if (!unit || !marker) {
      unit?.dispose();
      this.showEmptyIndicator(slot, true);
      return;
    }
    const holder = new THREE.Group();
    holder.matrixAutoUpdate = false;
    holder.matrix.fromArray(marker);
    const o = unit.object3d;
    const off = stage?.squadOffset ?? { position: [0, 0, 0] as V3, euler: [0, 0, 0] as V3, scale: [1, 1, 1] as V3 };
    o.position.set(-off.position[0], off.position[1], off.position[2]);
    o.quaternion.copy(unityQuat(off.euler));
    o.scale.fromArray(off.scale);
    holder.add(o);
    this.scene.add(holder);
    this.slots[slot] = { unit, holder, anim: new ModelAnimator(unit, stageIdleClip([...unit.clips.keys()])) };
    this.showEmptyIndicator(slot, false);
  }

  /** The slot's empty slot indicator (the hall's "+" and its glow), shown while no unit stands there, as the game does. */
  private showEmptyIndicator(slot: number, shown: boolean): void {
    const meshes = new Set(this.data?.emptyIndicators[slot] ?? []);
    if (!meshes.size) return;
    this.arena?.object3d.traverse((o) => {
      const i = o.userData.mesh as number | undefined;
      if (i !== undefined && meshes.has(i)) o.visible = shown;
    });
  }

  /**
   * An effect object on slot `slot`'s marker (its root at the marker, as the view's code places its copy), its
   * particles starting now; it plays until the stage goes.
   */
  addSlotEffect(slot: number, data: ArenaData): void {
    const marker = this.data?.markers[slot];
    if (!marker) return;
    const holder = new THREE.Group();
    holder.matrixAutoUpdate = false;
    holder.matrix.fromArray(marker);
    const arena = buildArena(data, this.env);
    arena.setTime(0);
    holder.add(arena.object3d);
    this.scene.add(holder);
    this.effects.push({ arena, holder, t: 0 });
  }

  /** how many effect objects stand on the markers */
  get effectCount(): number {
    return this.effects.length;
  }

  /** where slot `slot`'s marker shows on the canvas (pixels), or null */
  project(slot: number): { x: number; y: number } | null {
    const m = this.data?.markers[slot];
    if (!m) return null;
    return projectPoint(this.camera, [m[12]!, m[13]!, m[14]!], this.size.w, this.size.h);
  }

  /** Advances the units' idles to `now` (seconds) and draws. */
  render(now: number): void {
    const dt = this.last === null || isPosed() ? 0 : frameStep(now - this.last);
    this.last = now;
    for (const s of this.slots) s?.anim.update(dt);
    for (const e of this.effects) {
      e.t += dt;
      e.arena.setTime(isPosed() ? this.posedAt : e.t);
    }
    this.arena?.setTime(isPosed() ? this.posedAt : now);
    if (!this.renderer || !this.data) return;
    this.pipeline?.render(this.scene, this.camera, this.arena?.env ?? null, this.post);
  }

  dispose(): void {
    this.unpose();
    for (let i = 0; i < this.slots.length; i++) this.setUnit(i, null, null);
    for (const e of this.effects.splice(0)) {
      e.arena.dispose();
      e.holder.removeFromParent();
    }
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
