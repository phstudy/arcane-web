// The expedition floor select in 3D behind the floor select view: the scene, an entrance per floor (`width` apart
// along x, each showing the variant of its four groups of parts a .NET generator seeded with the floor's index
// picks), filmed by the camera on the rig the drag moves, and the seeker that flies to a floor as it unlocks. A part
// of a dark floor hides its unlocked-only objects and its glow; its glow spreads from a point (the materials'
// emission distance and origin, Unity space). The motion itself is motion/expedition-floor.ts; the floor widgets are
// the screen's, pinned over `widgetAt`. The difficulty select scene (no floors) plays its entrance's door sequence as
// the club's expedition is first entered (`playSequence`).
import { isPosed } from "../motion/clock";
import * as THREE from "three";
import type { EntrancePart, ExpeditionFloorSceneData } from "../content/expedition-floor-scene";
import { DARK, LIT_DISTANCE, type Emission } from "../motion/expedition-floor";
import { DotNetRandom } from "../motion/dotnet-random";
import type { Vec3 } from "../unity/skeleton";
import { buildArena, type Arena } from "./arena";
import { SceneSequence, type SceneSequenceData } from "./scene-sequence";
import { pipelines } from "./pipeline-assets";
import { projectPoint } from "./tower-world";
import { UnityCamera } from "./unity-camera";
import { SCENE_CANVAS } from "./unity-post";

/** Unity cameras look along +z, three.js cameras along -z: a half turn about y on the camera's own pose */
const LOOK = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
/** Unity space ↔ three.js space (x mirrored) */
const three = (v: Vec3): Vec3 => [-v[0], v[1], v[2]];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const tmpQ = new THREE.Quaternion();
const tmpQ2 = new THREE.Quaternion();
const tmpV = new THREE.Vector3();
const tmpE = new THREE.Euler();

/** The variant of each group an entrance shows: the game's seeded pick (seed + the floor's index, one draw per group). */
export function entranceVariants(groupSizes: readonly number[], seed: number, floor: number): number[] {
  const rand = new DotNetRandom(seed + floor);
  return groupSizes.map((n) => rand.next(n));
}

interface BuiltPart {
  part: EntrancePart;
  arena: Arena;
  /** the objects shown only while unlocked */
  unlockedOnly: THREE.Object3D[];
  /** the materials that glow from a point */
  emissive: THREE.ShaderMaterial[];
}

interface BuiltEntrance {
  /** Unity space */
  at: Vec3;
  group: THREE.Group;
  parts: BuiltPart[];
}

export class ExpeditionFloorWorld {
  readonly camera = new THREE.PerspectiveCamera(34, 1, 0.1, 5000);
  private renderer: THREE.WebGLRenderer | null = null;
  private pipeline: UnityCamera | null = null;
  private readonly scene = new THREE.Scene();
  private arena: Arena | null = null;
  private data: ExpeditionFloorSceneData | null = null;
  private entrances: BuiltEntrance[] = [];
  private seeker: { group: THREE.Group; trail: Arena | null; burst: Arena | null } | null = null;
  private size = { w: 1, h: 1 };
  /** the scene's own sequence (the entrance's door), when it has one */
  private sequence: SceneSequence | null = null;
  /** the scene time last drawn */
  private lastSeconds = 0;

  constructor(private readonly canvas: HTMLCanvasElement) {}

  /** where entrance `floor` stands (Unity space) */
  entranceAt(floor: number): Vec3 {
    const d = this.data;
    if (!d) return [0, 0, 0];
    return add(d.container, [d.entrance.width * floor, 0, 0]);
  }

  /** Builds the scene with `numFloors` entrances, those at or below `highestUnlocked` lit. */
  show(data: ExpeditionFloorSceneData, numFloors: number, highestUnlocked: number): void {
    this.data = data;
    // a world that fails to build stays unshown (no data): the per-frame calls skip it, so the screen over it keeps working
    try {
      this.renderer ??= new THREE.WebGLRenderer({ canvas: this.canvas, ...SCENE_CANVAS });
      this.renderer.setPixelRatio(1);
      this.pipeline ??= new UnityCamera(this.renderer, pipelines.scene);
      this.renderer.setSize(this.size.w, this.size.h, false);
      this.arena = buildArena(data.arena);
      this.scene.add(this.arena.object3d);
      this.scene.background = new THREE.Color(0x000000);
      this.camera.fov = data.camera.fov;
      this.camera.near = data.camera.near;
      this.camera.far = data.camera.far;
      this.camera.quaternion.fromArray(data.camera.quaternion).multiply(LOOK);
      this.camera.updateProjectionMatrix();
      const env = this.arena.env;
      const sizes = data.entrance.groups.map((g) => g.length);
      for (let floor = 0; floor < numFloors; floor++) {
        const at = this.entranceAt(floor);
        const group = new THREE.Group();
        group.position.fromArray(three(at));
        const picks = entranceVariants(sizes, 0, floor);
        const parts = data.entrance.groups.flatMap((options, gi) => {
          const part = options[picks[gi]!];
          if (!part) return [];
          const arena = buildArena(part.model, env);
          arena.object3d.position.fromArray(three(part.offset));
          group.add(arena.object3d);
          return [this.indexPart(part, arena)];
        });
        this.scene.add(group);
        const e = { at, group, parts };
        this.entrances.push(e);
        this.setUnlocked(floor, floor <= highestUnlocked);
      }
      const s = data.seeker;
      if (s) {
        const group = new THREE.Group();
        const trail = s.trail ? buildArena(s.trail, env) : null;
        const burst = s.activated ? buildArena(s.activated, env) : null;
        if (trail) group.add(trail.object3d);
        if (burst) {
          burst.object3d.visible = false;
          group.add(burst.object3d);
        }
        group.position.fromArray(three(s.position));
        this.scene.add(group);
        this.seeker = { group, trail, burst };
      }
      void this.pipeline.precompile(this.scene, this.camera);
    } catch (e) {
      this.data = null;
      throw e;
    }
  }

  /** a built part's switched objects and glowing materials */
  private indexPart(part: EntrancePart, arena: Arena): BuiltPart {
    const unlocked = new Set(part.unlockedOnly);
    const emissive = new Set(part.emissive);
    const out: BuiltPart = { part, arena, unlockedOnly: [], emissive: [] };
    arena.object3d.traverse((o) => {
      const mesh = o.userData.mesh as number | undefined;
      const particles = o.userData.particles as number | undefined;
      const node = mesh !== undefined ? part.model.meshes[mesh]?.node : particles !== undefined ? part.model.particles[particles]?.node : undefined;
      if (!node) return;
      if (unlocked.has(node)) out.unlockedOnly.push(o);
      if (mesh !== undefined && emissive.has(node)) {
        const m = (o as THREE.Mesh).material;
        for (const mat of Array.isArray(m) ? m : [m]) if ((mat as THREE.ShaderMaterial).uniforms) out.emissive.push(mat as THREE.ShaderMaterial);
      }
    });
    return out;
  }

  /** a floor lit (its unlocked-only objects, its parts glowing from themselves) or dark */
  setUnlocked(floor: number, unlocked: boolean): void {
    const e = this.entrances[floor];
    if (!e) return;
    for (const p of e.parts) {
      for (const o of p.unlockedOnly) o.visible = unlocked;
      this.glow(p, unlocked ? { distance: LIT_DISTANCE, origin: add(e.at, p.part.origin) } : DARK);
    }
  }

  /** the glow of every part of a floor spread `distance` from `origin` (Unity space) */
  setEmission(floor: number, emission: Emission): void {
    for (const p of this.entrances[floor]?.parts ?? []) this.glow(p, emission);
  }

  /** switches a floor's unlocked-only objects on */
  showUnlocked(floor: number): void {
    for (const p of this.entrances[floor]?.parts ?? []) for (const o of p.unlockedOnly) o.visible = true;
  }

  private glow(p: BuiltPart, e: Emission): void {
    for (const m of p.emissive) {
      const d = m.uniforms._EmissionDistance;
      if (d) d.value = e.distance;
      const o = m.uniforms._EmissionWorldOrgin;
      if (o?.value instanceof THREE.Vector4) o.value.set(e.origin[0], e.origin[1], e.origin[2], 1);
    }
  }

  /** the seeker's place (Unity space) and whether its burst shows */
  setSeeker(at: Vec3, burst: boolean): void {
    if (!this.seeker) return;
    this.seeker.group.position.fromArray(three(at));
    if (this.seeker.burst) this.seeker.burst.object3d.visible = burst;
  }

  /**
   * Poses the camera on the rig (Unity space), shaken by the virtual camera's noise when given: a position offset
   * along the camera's own axes and an orientation offset (degrees about its own x, y, z; Unity space).
   */
  setRig(rig: Vec3, noise?: { position: THREE.Vector3; orientation: THREE.Vector3 }): void {
    const d = this.data;
    if (!d) return;
    const base = tmpQ.fromArray(d.camera.quaternion);
    this.camera.position.fromArray(three(add(rig, d.camera.offset)));
    this.camera.quaternion.copy(base);
    if (noise) {
      this.camera.position.add(tmpV.set(-noise.position.x, noise.position.y, noise.position.z).applyQuaternion(base));
      // Unity's z, x, then y turn, mirrored on x
      this.camera.quaternion.multiply(tmpQ2.setFromEuler(tmpE.set(THREE.MathUtils.degToRad(noise.orientation.x), -THREE.MathUtils.degToRad(noise.orientation.y), -THREE.MathUtils.degToRad(noise.orientation.z), "YXZ")));
    }
    this.camera.quaternion.multiply(LOOK);
    this.camera.updateMatrixWorld(true);
  }

  resize(w: number, h: number): void {
    if (!w || !h) return;
    this.size = { w, h };
    this.renderer?.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** where a point (Unity space) shows on the canvas (pixels), or null behind the camera */
  project(p: Vec3): { x: number; y: number } | null {
    return projectPoint(this.camera, three(p), this.size.w, this.size.h);
  }

  /** where floor `floor`'s widget hangs (Unity space) */
  widgetAt(floor: number): Vec3 {
    return add(this.entranceAt(floor), this.data?.entrance.widgetAnchor ?? [0, 0, 0]);
  }

  /** where the seeker rests at floor `floor` (Unity space) */
  seekerAt(floor: number): Vec3 {
    return add(this.entranceAt(floor), this.data?.entrance.seekerAnchor ?? [0, 0, 0]);
  }

  /** The scene's own sequence (the entrance's door), shown as the scene holds it until it plays. */
  setSequence(data: SceneSequenceData | null): void {
    this.sequence?.dispose();
    this.sequence = data && this.arena ? new SceneSequence(data, this.arena.env) : null;
    if (this.sequence) this.scene.add(this.sequence.object3d);
  }

  /** Plays the scene's sequence from its start (on the scene's clock); `onEnd` once it has run (at once without one). */
  playSequence(onEnd: () => void): void {
    if (!this.sequence) return onEnd();
    this.sequence.play(onEnd);
  }

  /** draws a frame at scene time `seconds` (the effects' clock) */
  render(seconds: number): void {
    if (!this.renderer || !this.data) return;
    // a posed picture shows the scene at a fixed time; the sequence holds where it is, its own time untouched
    if (!isPosed()) {
      this.sequence?.update(Math.max(0, seconds - this.lastSeconds));
      this.lastSeconds = seconds;
    }
    this.arena?.setTime(seconds);
    for (const e of this.entrances) for (const p of e.parts) p.arena.setTime(seconds);
    this.seeker?.trail?.setTime(seconds);
    this.seeker?.burst?.setTime(seconds);
    this.scene.updateMatrixWorld(true);
    this.pipeline?.render(this.scene, this.camera, this.arena?.env ?? null);
  }

  dispose(): void {
    this.sequence?.dispose();
    this.sequence = null;
    for (const e of this.entrances) for (const p of e.parts) p.arena.dispose();
    this.entrances = [];
    this.seeker?.trail?.dispose();
    this.seeker?.burst?.dispose();
    this.seeker = null;
    this.arena?.dispose();
    this.arena = null;
    this.pipeline?.dispose();
    this.pipeline = null;
    this.renderer?.dispose();
    this.renderer?.forceContextLoss();
    this.renderer = null;
  }
}
