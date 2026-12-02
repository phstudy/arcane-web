// The battle in 3D: the arena, a model per battle unit, the units' animators and visual sequences, and the battle
// camera.
//
// - Units stand where the battle puts them (battle/placement.ts); a position update snaps them, and so does the start
//   of every turn (whatever a sequence moved). Each frame a living unit turns toward its auto-attack target, else
//   along its side's travel direction, at a fixed rate of battle time.
// - Animation is data: the battle server's visuals play sequences (battle/sequence.ts) that set animator triggers, run
//   a unit up to its target and back, turn it; each unit's AnimatorController (battle/animator.ts) decides which clips
//   play. A unit at 40% health or less idles damaged; a hit shrinks it for a moment; a death plays the death sequence,
//   then the unit goes.
// - The camera is the arena's battle camera prefab on the camera system (battle-camera.ts): its battle camera frames the
//   units' spawn points with the battle composer, shakes, and hands over to the victory cameras.
import { mainCameraDraws } from "./main-camera";
import * as THREE from "three";
import { ModelClipMaterials } from "./model-clip-materials";
import { Animator } from "../battle/animator";
import { BattleCamera } from "./battle-camera";
import { facingDirection, TURN_RATE } from "../battle/placement";
import { HIT_RIM, HIT_RIM_PROPS, HIT_S, HIT_SCALE, startsReaction } from "../battle/hit-reaction";
import { lookRotation, SequencePlayer, sequenceLength, type Actor } from "../battle/sequence";
import { materialStackOf, type MaterialPropertyStack } from "./material-stack";
import { BattleEffects } from "./battle-effects";
import type { ArenaCamera } from "../content/arena";
import { DEFAULT_COMPOSER } from "../content/plain";
import type { VisualSequence } from "../content/visuals";
import type { Arena } from "./arena";
import type { Unit } from "./unit";
import type { PostShaders } from "../content/post-shaders";
import { SCENE_CANVAS, UnityPost } from "./unity-post";
import { UnityCamera } from "./unity-camera";
import { pipelines } from "./pipeline-assets";
import { SCRIM_CLEAR, SCRIM_DIM } from "./unity-material";
import { nearestTouched, touchDistance } from "../battle/unit-touch";

/** whether two casting highlights name the same units (no allocation: called every frame) */
export function sameHighlight(a: readonly number[] | null, b: readonly number[] | null): boolean {
  if (a === null || b === null) return a === b;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** the unit shader's tint and outline colour, which the casting highlight sets */
const CAST_TINT = "_ColorTint";
const CAST_OUTLINE = "_OutlineColor";
/** the game's highlight tints: a valid target, a dimmed unit, an enemy left undimmed */
const CAST_ALLY_TINT = [0.36470589, 1, 0.5411765, 0.8039216] as const;
const CAST_DIM_TINT = [0, 0, 0, 0.73333335] as const;
const CAST_ENEMY_TINT = [1, 0.36470589, 0.5411765, 0.8039216] as const;

/** the battle camera of the arenas measured in the content set, for an arena without one (or the neutral floor) */
export const DEFAULT_CAMERA: ArenaCamera = {
  position: [6.06, 4.27, -9.85],
  quaternion: [0.2669, -0.1467, 0.0412, 0.9516],
  fov: 60,
  composer: DEFAULT_COMPOSER,
  rig: null,
  brainBlend: null,
  intro: null,
};
/** a placeholder's health bar stands this far above its top */
const BAR_GAP = 0.25;
/** health share at or below which a unit idles damaged */
const DAMAGED_AT = 0.4;
/** the animator parameter for a damaged idle */
const DAMAGED = "damaged";

interface SceneUnit {
  id: number;
  team: number;
  model: Unit;
  animator: Animator | null;
  /** the model's clip actions by controller clip index */
  actions: Map<number, THREE.AnimationAction>;
  /** the material values its clips drive, set on its renderers after each pose */
  clipMaterials: ModelClipMaterials;
  /** where the battle has it (scene space) */
  sim: THREE.Vector3;
  /** the bootstrap unit's type */
  unitType: number;
  /** its spawn point (scene space, on the ground): what the camera frames */
  spawn: THREE.Vector3;
  autoTarget: number | null;
  /** dying: only the death trigger reaches it; null: alive */
  dyingFor: number | null;
  /** how long its death lasts (s) */
  dyingTotal: number;
  /** its death sequence while it plays (null: none) */
  death: SequencePlayer | null;
  /** its death played out: gone from the scene */
  gone: boolean;
  tracked: boolean;
  /** real seconds its hit reaction lasts on */
  hitFor: number;
  /** its material property stack, and the hit reaction's entries in it */
  materials: MaterialPropertyStack;
  hitEntries: number[];
  /** the casting highlight's tint and outline entries on its material stack (0: none) */
  castEntries: number[];
  /** model height in the bind pose */
  height: number;
  actor: Actor;
}

export interface VisualPlay {
  caster?: number;
  target?: number;
  targetPos?: THREE.Vector3;
  originPos?: THREE.Vector3;
  /** seconds */
  duration: number;
  source: number;
}

export class BattleScene {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(60, 1, 0.1, 2000);
  private readonly units = new Map<number, SceneUnit>();
  /** the arena's battle camera prefab on the camera system: framing, shake, the victory cameras */
  readonly cameraRig: BattleCamera;
  private readonly sequences: { source: number; player: SequencePlayer }[] = [];
  /** the effect objects the sequences spawn, and what they show outside the scene (set by the screen) */
  readonly effects: BattleEffects;
  private focus: number | null = null;
  private openSpawns: THREE.Vector3[] = [];
  /** draws the battle as the pipeline draws the game's main camera (shadows, depth texture, post-processing) */
  private readonly pipeline: UnityCamera;
  /** the arena's volume, run by the main camera (it renders post-processing) */
  private readonly post: UnityPost | null;

  constructor(
    readonly canvas: HTMLCanvasElement,
    readonly arena: Arena,
    /** the battle is drawn from team 1's side (PvP-style, the local player on another team): travel flips too */
    private readonly reversed = false,
    /** the pipeline's post-processing programs (null: the battle without post-processing) */
    postShaders: PostShaders | null = null,
  ) {
    this.renderer = new THREE.WebGLRenderer({ canvas, ...SCENE_CANVAS, preserveDrawingBuffer: false });
    this.renderer.setPixelRatio(1); // the canvas is sized in device pixels by the screen
    this.pipeline = new UnityCamera(this.renderer, pipelines.scene);
    this.post = arena.post && postShaders ? new UnityPost(this.renderer, arena.post, postShaders, pipelines.scene()) : null;
    this.scene.add(arena.object3d);
    this.scene.background = new THREE.Color(0x101018);
    const cam = arena.camera ?? DEFAULT_CAMERA;
    this.camera.position.fromArray(cam.position);
    this.camera.quaternion.fromArray(cam.quaternion);
    this.camera.fov = cam.fov;
    this.effects = new BattleEffects(this.scene, arena.env);
    this.cameraRig = new BattleCamera(cam, { fov: cam.fov, physical: null });
    this.effects.cues.cameraShake = (intensity) => this.cameraRig.shake.shake(intensity);
  }

  /** Dims the arena's scrimable materials while the player picks a target or a spawn point (as the game does). */
  setScrim(on: boolean): void {
    this.arena.env.setScrimColor(on ? SCRIM_DIM : SCRIM_CLEAR);
  }

  private highlighted: number[] | null = null;
  private highlightDims = false;

  /**
   * The casting highlight while the player aims a card (`targets`: the units it can be cast on; null: none aimed): the
   * arena dims (the scrim), the valid targets take the ally highlight tint and a white outline, the others the dim tint
   * (`dimOthers`) or the enemy highlight tint without outline. Cleared, every unit's tint and outline go back.
   */
  setCastHighlight(targets: readonly number[] | null, dimOthers: boolean): void {
    if (sameHighlight(this.highlighted, targets) && dimOthers === this.highlightDims) return;
    this.highlighted = targets && [...targets];
    this.highlightDims = dimOthers;
    for (const u of this.units.values()) {
      const e = u.castEntries;
      if (!targets) {
        u.materials.end(e[0]!, CAST_TINT);
        u.materials.end(e[1]!, CAST_OUTLINE);
        e[0] = e[1] = 0;
        continue;
      }
      const valid = targets.includes(u.id);
      const tint = valid ? CAST_ALLY_TINT : dimOthers ? CAST_DIM_TINT : CAST_ENEMY_TINT;
      e[0] = u.materials.setColor(e[0]!, CAST_TINT, tint[0], tint[1], tint[2], tint[3]);
      if (valid) e[1] = u.materials.setColor(e[1]!, CAST_OUTLINE, 1, 1, 1, 1);
      else {
        u.materials.end(e[1]!, CAST_OUTLINE);
        e[1] = 0;
      }
    }
  }

  /** Sizes the drawing buffer (device pixels). */
  resize(width: number, height: number): void {
    if (!width || !height) return;
    this.renderer.setSize(width, height, false);
    this.post?.setSize(width, height);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  /** the unit models in the scene (everything but the arena) */
  modelCount(): number {
    return this.scene.children.filter((c) => c !== this.arena.object3d).length;
  }

  /** Where the target reticle stands on a unit and its scale: on its spawn point (mode 0), or centred on it (mode 1:
   *  its references' reticle point, else its middle); null when it is gone. */
  reticleAt(id: number, mode: number): { position: THREE.Vector3; scale: number } | null {
    const u = this.units.get(id);
    if (!u) return null;
    const refs = u.model.refs;
    const scale = refs?.reticleScale ?? 1;
    if (mode !== 1) return { position: u.spawn.clone(), scale };
    const p = new THREE.Vector3();
    if (!refs?.reticlePosition(p)) p.copy(u.model.object3d.position).add(new THREE.Vector3(0, u.height * 0.6, 0));
    return { position: p, scale };
  }

  has(id: number): boolean {
    return this.units.has(id);
  }

  /** where a unit's model stands now (scene space) */
  positionOf(id: number): THREE.Vector3 | null {
    return this.units.get(id)?.model.object3d.position.clone() ?? null;
  }

  /** the way a unit's model faces (scene space, unit length) */
  facingOf(id: number): THREE.Vector3 | null {
    const u = this.units.get(id);
    return u ? new THREE.Vector3(0, 0, 1).applyQuaternion(u.model.object3d.quaternion) : null;
  }

  /** the state a unit's animator is in (its base layer), for tests */
  animationOf(id: number): string {
    return this.units.get(id)?.animator?.stateName(0) ?? "";
  }

  /** Puts a unit's model at its battle position (scene space), facing its side's travel direction; a unit of the same
   *  id goes first. `spawn` is its spawn point (null: the world origin). */
  /** `unitType`: the bootstrap unit's type (0 a unit of the squad; others e.g. hidden by an intro cinematic) */
  addUnit(id: number, team: number, model: Unit, at: THREE.Vector3, spawn: THREE.Vector3 | null, unitType = 0): void {
    this.removeUnit(id);
    model.object3d.position.copy(at);
    model.object3d.quaternion.copy(lookRotation(this.travel(team)));
    this.scene.add(model.object3d);
    model.object3d.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(model.object3d);
    const height = Number.isFinite(box.max.y) && box.max.y > at.y + 0.2 ? box.max.y - at.y : 2;
    const animator = model.controller ? animatorOf(model) : null;
    const u: SceneUnit = {
      id,
      team,
      model,
      animator,
      actions: new Map(),
      clipMaterials: new ModelClipMaterials(model),
      sim: at.clone(),
      spawn: spawn ? spawn.clone() : new THREE.Vector3(),
      autoTarget: null,
      dyingFor: null,
      death: null,
      gone: false,
      dyingTotal: 0,
      tracked: true,
      unitType,
      hitFor: 0,
      materials: materialStackOf(model.object3d, model.stackIncludes),
      hitEntries: [0, 0, 0],
      castEntries: [0, 0],
      height,
      actor: null as unknown as Actor,
    };
    u.actor = {
      object3d: model.object3d,
      animator: animator && { setTrigger: (n) => animator.setTrigger(n), setFloat: (n, v) => animator.setFloat(n, v) },
      alive: () => u.dyingFor === null,
      dead: () => u.dyingFor !== null,
      simPosition: () => u.sim.clone(),
      ...(model.refs ? { subObject: model.refs.subObject, hitPosition: model.refs.hitPosition } : {}),
      materials: u.materials,
    };
    this.units.set(id, u);
    this.pose(u);
  }

  removeUnit(id: number): void {
    this.cameraRig.release(id);
    const u = this.units.get(id);
    if (!u) return;
    u.model.object3d.removeFromParent(); // whatever the model's own dispose does
    u.model.dispose();
    this.units.delete(id);
  }

  removeAll(): void {
    for (const id of [...this.units.keys()]) this.removeUnit(id);
    for (const s of this.sequences.splice(0)) s.player.stop();
  }

  /** A position update: the unit stands there at once. */
  setPosition(id: number, at: THREE.Vector3): void {
    const u = this.units.get(id);
    if (!u) return;
    u.sim.copy(at);
    u.model.object3d.position.copy(at);
  }

  /** A turn starts: every unit stands on its battle position again. */
  teleportAll(): void {
    for (const u of this.units.values()) u.model.object3d.position.copy(u.sim);
  }

  /** whether something holds a unit's model hidden whatever the battle says (a cinematic hiding it) */
  hiddenBy: (model: THREE.Object3D) => boolean = () => false;

  setVisible(id: number, visible: boolean): void {
    const u = this.units.get(id);
    if (u && u.dyingFor === null) u.model.object3d.visible = visible && !this.hiddenBy(u.model.object3d);
  }

  setAutoTarget(id: number, target: number | null): void {
    const u = this.units.get(id);
    if (u) u.autoTarget = target;
  }

  setHealth(id: number, share: number): void {
    this.units.get(id)?.animator?.setBool(DAMAGED, share <= DAMAGED_AT);
  }

  /** A hit of `amount` damage: the unit reacts (battle/hit-reaction.ts). */
  hit(id: number, amount: number): void {
    const u = this.units.get(id);
    if (!u || u.dyingFor !== null || !startsReaction(amount, u.hitFor)) return;
    u.hitFor = HIT_S;
    u.model.object3d.scale.setScalar(HIT_SCALE);
    const c = HIT_RIM.color[1];
    u.hitEntries[0] = u.materials.setFloat(u.hitEntries[0]!, HIT_RIM.min[0], HIT_RIM.min[1]);
    u.hitEntries[1] = u.materials.setFloat(u.hitEntries[1]!, HIT_RIM.max[0], HIT_RIM.max[1]);
    u.hitEntries[2] = u.materials.setColor(u.hitEntries[2]!, HIT_RIM.color[0], c[0], c[1], c[2], c[3]);
  }

  private endHit(u: SceneUnit): void {
    u.hitFor = 0;
    u.model.object3d.scale.setScalar(1);
    HIT_RIM_PROPS.forEach((p, i) => {
      u.materials.end(u.hitEntries[i]!, p);
      u.hitEntries[i] = 0;
    });
  }

  /** The unit whose turn it is, or the target being picked: the camera leans toward it. */
  setFocus(id: number | null): void {
    this.focus = id;
  }

  /** The spawn points shown while a summon is placed (scene space), framed by the camera too. */
  setOpenSpawnPoints(points: THREE.Vector3[]): void {
    this.openSpawns = points.map((p) => p.clone());
  }

  /** A death: the death sequence plays on the unit (it lasts `duration` s), then the unit goes. */
  die(id: number, sequence: VisualSequence | null, duration: number): void {
    const u = this.units.get(id);
    if (!u || u.dyingFor !== null) return;
    u.dyingFor = 0;
    u.dyingTotal = duration;
    this.endHit(u);
    if (sequence) {
      u.death = new SequencePlayer(sequence, { host: this.effects, caster: u.actor, target: null, targetPos: null, originPos: null, duration });
      this.sequences.push({ source: -1, player: u.death });
    } else u.animator?.setTrigger("die");
  }

  /** The battle ended: every death still playing ends at once (its sequence stopped), its unit gone. */
  finishDeaths(): void {
    for (const [id, u] of this.units) {
      if (u.dyingFor === null || u.gone) continue;
      u.death?.stop();
      u.dyingFor = u.dyingTotal;
      this.deathOver(id, u);
    }
  }

  /** a death played out: the unit is gone from the scene and from what the camera frames (its victory group too) */
  private deathOver(id: number, u: SceneUnit): void {
    u.model.object3d.visible = false;
    u.tracked = false;
    u.death = null;
    u.gone = true;
    this.cameraRig.release(id);
  }

  /** A unit's own visual (its boss intro) plays on it: the unit is the sequence's caster. */
  playOnUnit(id: number, sequence: VisualSequence): void {
    const u = this.units.get(id);
    if (!u) return;
    this.sequences.push({ source: -1, player: new SequencePlayer(sequence, { host: this.effects, caster: u.actor, target: null, targetPos: null, originPos: null, duration: sequenceLength(sequence) }) });
  }

  /** A visual of the battle server: its sequence plays with the units and positions it names. */
  playVisual(sequence: VisualSequence, v: VisualPlay): void {
    const actor = (id: number | undefined) => (id === undefined ? null : (this.units.get(id)?.actor ?? null));
    const player = new SequencePlayer(sequence, {
      host: this.effects,
      caster: actor(v.caster),
      target: actor(v.target),
      targetPos: v.targetPos ?? null,
      originPos: v.originPos ?? null,
      duration: v.duration,
    });
    this.sequences.push({ source: v.source, player });
  }

  /** Stops the visuals of a source (an interrupted cast). */
  interrupt(source: number): void {
    for (const s of this.sequences) if (s.source === source) s.player.stop();
  }

  /** The canvas pixel (y down) a unit's health bar (the HUD's) stands at: its x from the bar's horizontal reference
   *  when the unit names one; null when it is gone or behind the camera. */
  barAt(id: number, width: number, height: number): { x: number; y: number } | null {
    const p = this.barWorld(id);
    const at = p ? this.project(p, width, height) : null;
    const horizontal = at && this.units.get(id)?.model.refs?.healthBarHorizontal;
    const hx = horizontal ? this.project(horizontal.getWorldPosition(new THREE.Vector3()), width, height) : null;
    return at && hx ? { x: hx.x, y: at.y } : at;
  }

  /**
   * Where a unit's health bar stands in the scene (also where its flying numbers start); null when it is gone. A unit
   * that names no health bar reference has it on its references' default (else their own node), as the game does;
   * a placeholder (a model that did not convert) above its top.
   */
  barWorld(id: number): THREE.Vector3 | null {
    const u = this.units.get(id);
    if (!u || !u.model.object3d.visible) return null;
    const p = new THREE.Vector3();
    if (u.model.refs) return u.model.refs.healthBarPosition(u.model.object3d, p) ? p : p.set(0, 0, 0);
    return p.copy(u.model.object3d.position).add(new THREE.Vector3(0, u.height + BAR_GAP, 0));
  }

  /** The canvas pixel (y down) of a scene point; null when it is behind the camera. */
  screenAt(p: THREE.Vector3, width: number, height: number): { x: number; y: number } | null {
    return this.project(p.clone(), width, height);
  }

  /** The battle unit a sequence's actor is, or null. */
  unitOf(actor: Actor | null): number | null {
    if (actor) for (const u of this.units.values()) if (u.actor === actor) return u.id;
    return null;
  }

  /** The canvas pixel of a unit's middle (taps, flying numbers). */
  middleAt(id: number, width: number, height: number): { x: number; y: number } | null {
    const u = this.units.get(id);
    if (!u) return null;
    return this.project(u.model.object3d.position.clone().add(new THREE.Vector3(0, u.height * 0.6, 0)), width, height);
  }

  /**
   * The unit a tap (or, `longPress`, a hold) at a canvas pixel is on: the nearest by its touch area within `radius`
   * canvas pixels, leaving out dying units and those `skip` names (a model without touch references is never touched).
   */
  unitAt(x: number, y: number, width: number, height: number, radius: number, longPress = false, skip: (id: number) => boolean = () => false): number | null {
    const point = new THREE.Vector3();
    const candidates = [...this.units.values()].filter((u) => u.dyingFor === null && !u.gone && !skip(u.id));
    const project = (p: readonly [number, number, number]) => this.project(new THREE.Vector3(p[0], p[1], p[2]), width, height);
    const hit = nearestTouched(candidates, radius, (u) => (this.touchPoint(u, longPress, point) ? touchDistance({ x, y }, [point.x, point.y, point.z], u.model.refs?.touchArea, project) : Infinity));
    return hit ? hit.id : null;
  }

  /** The canvas pixel a tap on a unit is measured from (its touch point); null when it has none or is behind the camera. */
  touchAt(id: number, width: number, height: number): { x: number; y: number } | null {
    const u = this.units.get(id);
    const p = new THREE.Vector3();
    return u && this.touchPoint(u, false, p) ? this.project(p, width, height) : null;
  }

  /** a unit's touch point (scene space) into `out`; false: it has none */
  private touchPoint(u: SceneUnit, longPress: boolean, out: THREE.Vector3): boolean {
    const refs = u.model.refs;
    if (refs) return refs.touchPoint(longPress, out);
    // a placeholder (a model that did not convert) is touched at its middle
    if (u.model.failed === undefined) return false;
    out.copy(u.model.object3d.position).add(new THREE.Vector3(0, u.height * 0.6, 0));
    return true;
  }

  private project(p: THREE.Vector3, width: number, height: number): { x: number; y: number } | null {
    const v = p.project(this.camera);
    if (v.z > 1 || v.z < -1) return null;
    return { x: ((v.x + 1) / 2) * width, y: ((1 - v.y) / 2) * height };
  }

  /** the scene direction a side travels along */
  private travel(team: number): THREE.Vector3 {
    return new THREE.Vector3(-facingDirection(team, this.reversed), 0, 0); // scene x is the battle's mirrored
  }

  /** Lets `dt` seconds of battle time (`realDt` of real time) pass (facing, sequences, animation, hit reactions, camera) and draws. */
  frame(dt: number, realDt = dt): void {
    for (const u of this.units.values()) {
      if (u.dyingFor !== null) continue;
      const target = u.autoTarget === null ? undefined : this.units.get(u.autoTarget);
      const dir = target ? target.sim.clone().sub(u.sim) : this.travel(u.team);
      dir.y = 0;
      if (dir.lengthSq() > 1e-6) u.model.object3d.quaternion.slerp(lookRotation(dir), Math.min(1, TURN_RATE * dt));
    }
    for (const s of this.sequences) s.player.tick(dt);
    for (let i = this.sequences.length - 1; i >= 0; i--) if (this.sequences[i]!.player.done) this.sequences.splice(i, 1);
    for (const [id, u] of this.units) {
      if (u.dyingFor !== null && !u.gone) {
        u.dyingFor += dt;
        if (u.dyingFor >= u.dyingTotal) this.deathOver(id, u);
      }
      if (u.hitFor > 0) {
        u.hitFor -= realDt;
        if (u.hitFor <= 0) this.endHit(u);
      }
      u.animator?.update(u.model.animatorUnscaled ? realDt : dt);
      this.pose(u);
    }
    this.frameCamera(dt);
    if (mainCameraDraws()) this.pipeline.render(this.scene, this.camera, this.arena.env, this.post);
  }

  /** the animator's clips on the model's mixer */
  private pose(u: SceneUnit): void {
    const a = u.animator;
    if (!a) return;
    for (const action of u.actions.values()) action.setEffectiveWeight(0);
    for (const p of a.pose()) {
      let action = u.actions.get(p.clip);
      if (!action) {
        const clip = u.model.clips.get(a.clipName(p.clip));
        if (!clip) continue;
        action = u.model.mixer.clipAction(clip);
        action.setLoop(THREE.LoopRepeat, Infinity);
        action.timeScale = 0;
        action.play();
        u.actions.set(p.clip, action);
      }
      action.enabled = true;
      action.setEffectiveWeight(action.getEffectiveWeight() + p.weight);
      action.time = Math.min(p.time, Math.max(0, action.getClip().duration - 1e-4));
    }
    u.model.mixer.update(0);
    u.clipMaterials.apply();
  }

  private frameCamera(dt: number): void {
    const focus = this.focus === null ? undefined : this.units.get(this.focus);
    this.cameraRig.frame(this.units, this.openSpawns, focus ?? null, dt, this.camera, this.camera.aspect);
  }

  /**
   * Prepares the GPU for the arena and these units before the battle shows them: their textures uploaded (shared with every unit
   * later built from the same data) and their shaders compiled, so a unit spawning mid-battle costs no long frame.
   * The units are kept (unseen) until the scene is disposed, which keeps their textures on the GPU.
   */
  warm(units: Unit[]): void {
    const stage = new THREE.Scene();
    const upload = (root: THREE.Object3D) =>
      root.traverse((o) => {
        const mats = (o as THREE.Mesh).material;
        for (const m of Array.isArray(mats) ? mats : mats ? [mats] : []) {
          for (const v of Object.values((m as THREE.ShaderMaterial).uniforms ?? {})) if (v.value instanceof THREE.Texture) this.renderer.initTexture(v.value);
        }
      });
    // the arena too: its textures and shaders would otherwise be uploaded and compiled by the first frame
    upload(this.scene);
    this.renderer.compile(this.scene, this.camera);
    for (const u of units) {
      this.warmed.push(u);
      stage.add(u.object3d);
      upload(u.object3d);
    }
    this.renderer.compile(stage, this.camera, this.scene);
    // their shadow caster and depth passes and the post-processing too
    void this.pipeline.precompile(stage, this.camera);
    void this.pipeline.precompile(this.scene, this.camera, this.post);
    for (const u of units) u.object3d.removeFromParent();
  }

  private readonly warmed: Unit[] = [];

  dispose(): void {
    for (const u of this.warmed.splice(0)) u.dispose();
    this.removeAll();
    this.effects.dispose();
    this.cameraRig.dispose();
    this.arena.dispose();
    this.post?.dispose();
    this.pipeline.dispose();
    this.renderer.dispose();
    // the browser keeps only a few WebGL contexts: give this one back now, not when the canvas is collected
    this.renderer.forceContextLoss();
  }
}

/** a unit's animator over its controller and the model's clips */
function animatorOf(model: Unit): Animator {
  const c = model.controller!;
  const clip = (i: number) => model.clips.get(c.clips[i] ?? "");
  return new Animator(
    c,
    (i) => clip(i)?.duration ?? 0,
    (i) => clip(i)?.userData.loop === true,
  );
}
