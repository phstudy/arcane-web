// The battle's effect objects: the prefabs visual sequences spawn (projectiles, impact bursts, auras) built from their
// scene data (Assets.effectObject) and drawn in the battle's scene with its light. Built objects are kept per prefab
// and handed out again (a battle spawns the same few again and again), so a spawn costs no upload.
//
// An object's particles run on the battle's clock from its spawn (its systems play on awake); stopped, they are born no
// more and those alive live out their lives; played again after stopping or finishing, they start over.
import * as THREE from "three";
import type { ArenaData } from "../content/arena";
import type { AbilityCameraCue, Actor, EffectHost, EffectObject } from "../battle/sequence";
import { buildArena, type Arena, type LineDraw } from "./arena";
import type { UnityEnv } from "./unity-material";

/** what the battle shows of the effects outside its scene */
export interface EffectCues {
  cameraShake?(intensity: number): void;
  abilityCamera?(cue: AbilityCameraCue): { exit(): void } | null;
  flyingText?(target: Actor | null, at: THREE.Vector3 | null, locKey: string, type: number): void;
  showHealthBar?(target: Actor, visible: boolean): void;
}

class Spawned implements EffectObject {
  readonly object3d = new THREE.Group();
  private t = 0;
  private stopAt = Infinity;
  /** when its last non-looping system stops emitting by itself (Infinity: one loops) */
  private readonly ends: number;

  constructor(
    readonly arena: Arena,
    data: ArenaData,
    private readonly release: (o: Spawned) => void,
  ) {
    this.object3d.name = data.name;
    // an ability camera's rig reads its cameras from here (three/battle-ability-camera.ts)
    if (data.cinematic) this.object3d.userData.cinematic = data.cinematic;
    this.object3d.add(arena.object3d);
    this.ends = data.particles.reduce((m, p) => Math.max(m, p.looping ? Infinity : p.delay + p.duration), 0);
    data.lines.forEach((l, i) => {
      const draw = arena.lineDraws[i];
      if (draw) this.lines.push(new LineStrip(l.width, l.color, draw));
    });
    for (const l of this.lines) this.object3d.add(l.mesh);
  }

  private readonly lines: LineStrip[] = [];

  disposeLines(): void {
    for (const l of this.lines) l.dispose();
  }

  /** its line renderers' two ends (scene space); null: the renderers are off */
  setLine(from: THREE.Vector3 | null, to?: THREE.Vector3): void {
    for (const l of this.lines) l.set(from, to);
  }

  /** set up for a new spawn: at the origin, its particles starting */
  reset(): void {
    this.object3d.position.set(0, 0, 0);
    this.object3d.quaternion.identity();
    this.object3d.scale.set(1, 1, 1);
    this.t = 0;
    this.stopAt = Infinity;
    this.arena.setTime(0);
    for (const l of this.lines) l.set(null);
  }

  play(): void {
    if (this.stopAt !== Infinity || this.t >= this.ends) {
      this.t = 0;
      this.stopAt = Infinity;
    }
  }

  stop(): void {
    if (this.stopAt === Infinity) this.stopAt = this.t;
  }

  tick(dt: number): void {
    this.t += dt;
    this.arena.setTime(this.t, this.stopAt);
  }

  dispose(): void {
    this.object3d.removeFromParent();
    this.release(this);
  }
}

const toLocal = new THREE.Matrix4();
const along = new THREE.Vector3();
const side = new THREE.Vector3();
const eye = new THREE.Vector3();
const lineA = new THREE.Vector3();
const lineB = new THREE.Vector3();

/**
 * A two-point line renderer: a strip as wide as the line across the view (its corners turned to face the camera, as the
 * engine's line renderer faces it), u along the line, v across, the line's colour; drawn with its material's program.
 */
class LineStrip {
  readonly mesh: THREE.Mesh;
  private readonly geometry = new THREE.BufferGeometry();
  private readonly position = new Float32Array(12);
  private readonly from = new THREE.Vector3();
  private readonly to = new THREE.Vector3();

  constructor(
    private readonly width: number,
    color: readonly number[],
    draw: LineDraw,
  ) {
    const colors = new Float32Array(16);
    for (let i = 0; i < 4; i++) colors.set(color, i * 4);
    this.geometry.setAttribute("in_POSITION0", new THREE.BufferAttribute(this.position, 3).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute("in_TEXCOORD0", new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 1, 0, 1, 1]), 2));
    this.geometry.setAttribute("in_COLOR0", new THREE.BufferAttribute(colors, 4));
    this.geometry.setIndex([0, 2, 1, 1, 2, 3]);
    this.mesh = new THREE.Mesh(this.geometry, draw.material);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.onBeforeRender = (renderer, _s, camera) => {
      this.layout(camera);
      draw.bind(renderer, this.mesh, camera, this.geometry);
    };
  }

  set(from: THREE.Vector3 | null, to?: THREE.Vector3): void {
    this.mesh.visible = !!from && !!to;
    if (from && to) {
      this.from.copy(from);
      this.to.copy(to);
    }
  }

  /** the strip's corners in the mesh's space, across the line as seen from the camera */
  private layout(camera: THREE.Camera): void {
    toLocal.copy(this.mesh.matrixWorld).invert();
    lineA.copy(this.from).applyMatrix4(toLocal);
    lineB.copy(this.to).applyMatrix4(toLocal);
    eye.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(toLocal);
    along.subVectors(lineB, lineA);
    side.subVectors(eye, lineA).cross(along).normalize().multiplyScalar(this.width / 2);
    const p = this.position;
    p.set([lineA.x + side.x, lineA.y + side.y, lineA.z + side.z, lineA.x - side.x, lineA.y - side.y, lineA.z - side.z], 0);
    p.set([lineB.x + side.x, lineB.y + side.y, lineB.z + side.z, lineB.x - side.x, lineB.y - side.y, lineB.z - side.z], 6);
    (this.geometry.getAttribute("in_POSITION0") as THREE.BufferAttribute).needsUpdate = true;
  }

  dispose(): void {
    this.geometry.dispose();
  }
}

export class BattleEffects implements EffectHost {
  private readonly data = new Map<string, ArenaData>();
  private readonly free = new Map<string, Spawned[]>();
  private readonly built: Spawned[] = [];

  constructor(
    private readonly scene: THREE.Scene,
    /** the arena's light and fog, which the effects' programs read too */
    private readonly env: UnityEnv,
    readonly cues: EffectCues = {},
    private readonly build: (data: ArenaData, env: UnityEnv) => Arena = buildArena,
  ) {}

  /** The scene data of an effect object a sequence names. */
  add(key: string, data: ArenaData): void {
    this.data.set(key, data);
  }

  spawn(key: string): EffectObject | null {
    const data = this.data.get(key);
    if (!data) return null;
    let o = this.free.get(key)?.pop();
    if (!o) {
      const list = this.free.get(key) ?? [];
      this.free.set(key, list);
      o = new Spawned(this.build(data, this.env), data, (s) => list.push(s));
      this.built.push(o);
    }
    o.reset();
    this.scene.add(o.object3d);
    return o;
  }

  cameraShake(intensity: number): void {
    this.cues.cameraShake?.(intensity);
  }

  abilityCamera(cue: AbilityCameraCue): { exit(): void } | null {
    return this.cues.abilityCamera?.(cue) ?? null;
  }

  flyingText(target: Actor | null, at: THREE.Vector3 | null, locKey: string, type: number): void {
    this.cues.flyingText?.(target, at, locKey, type);
  }

  showHealthBar(target: Actor, visible: boolean): void {
    this.cues.showHealthBar?.(target, visible);
  }

  dispose(): void {
    for (const o of this.built.splice(0)) {
      o.object3d.removeFromParent();
      o.disposeLines();
      o.arena.dispose();
    }
    this.free.clear();
  }
}
