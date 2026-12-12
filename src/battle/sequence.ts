// Plays a visual sequence (content/visuals.ts) on the battle's units: the actions that move, turn or animate a unit.
// Timing: the sequence lasts the visual's duration (an action may replace it, e.g. a run up lasts as long as the run);
// actions play once, in order: those at the start at once, then those at a time (or a time before the end) as their
// moment passes, then those at the end; every playing action is updated each frame with the battle's delta; after the
// end (and the sequence's exit duration) every action exits.
//
// Sound actions play and stop their clip groups (a looping one stops when the sequence exits).
//
// Effects: a play makes the sequence's effect objects once (its host spawns each prefab at the battle's origin, its
// particles running from then), shared by the actions naming them, and lets them go when the sequence is done. A vfx
// action plays or stops an object's particles (a play also stops them when it exits); copying a transform puts one
// object where another is (position plus an offset, its rotation, its local scale), once or every frame; an impact
// puts its object on the target's hit point (from the source, at least at the standard source height), turned toward
// the source, and plays it until it exits; a projectile arcs its object to the target's hit point. Camera shakes,
// ability cameras and flying texts go to the host.
import * as THREE from "three";
import type { FieldValue, VisualAction, VisualSequence } from "../content/visuals";
import { sound } from "../audio/sound";
import { gameTime, TimeScalePriority } from "../motion/time-scale";
import { Ease, evaluate } from "../motion/ease";
import type { Curve } from "../content/particles";
import { evalCurve } from "../three/particles";
import { materialStackOf, type MaterialAccess } from "../three/material-stack";

/** What a sequence needs of a battle unit. */
export interface Actor {
  readonly object3d: THREE.Object3D;
  readonly animator: { setTrigger(name: string): void; setFloat(name: string, v: number): void } | null;
  alive(): boolean;
  /** dead or dying: only the death trigger reaches its animator */
  dead(): boolean;
  /** where the battle has the unit (its battle position, in the scene) */
  simPosition(): THREE.Vector3;
  /** the object its sub-object references name by `id` (its default reference for an unknown id or none) */
  subObject?(id: string): THREE.Object3D | null;
  /** where a shot from `from` hits it (scene space) into `out`; false when it has no hit volume */
  hitPosition?(from: THREE.Vector3, out: THREE.Vector3): boolean;
  /** its material property stack (a unit's: the renderers its material controller names) */
  materials?: MaterialAccess;
  /** it takes another form (while alive): the unit prefab `form` ("<bundle>/@<path id>"), or a copy of another
   *  unit's form as it is now; a form it already took ends first */
  polymorph?(form: string | Actor): void;
  /** it goes back to its own form (none taken: nothing) */
  polymorphEnd?(): void;
}

/** an effect object a play made (a spawned effect prefab) */
export interface EffectObject {
  readonly object3d: THREE.Object3D;
  /** its particles start (again, if they had stopped or finished) */
  play(): void;
  /** its particles stop emitting (those alive live on) */
  stop(): void;
  /** `dt` seconds of battle time pass for its particles */
  tick(dt: number): void;
  dispose(): void;
}

/** what an ability camera action hands the battle's camera */
export interface AbilityCameraCue {
  source: THREE.Object3D | null;
  sourcePos: THREE.Vector3 | null;
  target: THREE.Object3D | null;
  targetPos: THREE.Vector3 | null;
  /** the camera rig objects for a caster on the left and on the right side */
  leftCamera: THREE.Object3D | null;
  rightCamera: THREE.Object3D | null;
  lookAtOverride: THREE.Object3D | null;
  sourceLooksAtTarget: boolean;
  targetLooksAtSource: boolean;
  flat: boolean;
  applyBattleCameraTransform: boolean;
  fovZoomPercent: number;
  cullingMode: number;
  cullingOffset: number;
  /** the object a reference-point culling plane goes through */
  cullingReference: THREE.Object3D | null;
}

/** What a sequence needs of the battle beyond its units: effect objects, the camera and the flying texts. */
export interface EffectHost {
  /** spawns the effect prefab `key` ("<bundle>:<path id>") for one play; null when it is not there (yet) */
  spawn(key: string): EffectObject | null;
  /** a camera shake of the sequence's intensity */
  cameraShake(intensity: number): void;
  /** an ability camera starts (`cue`), and ends when the action exits */
  abilityCamera(cue: AbilityCameraCue): { exit(): void } | null;
  /** a flying text over a unit, or at a position: the localized key's text in the text type's look */
  flyingText(target: Actor | null, at: THREE.Vector3 | null, locKey: string, type: number): void;
  /** a unit's health bar shows or hides */
  showHealthBar?(target: Actor, visible: boolean): void;
  /** the alert text shows the localized key's text */
  alertText?(locKey: string): void;
}

/**
 * What an object a sequence names may do beyond being placed (units, effect objects, a view's nodes): its own
 * switch, its animator, its materials, its line, its tally label, its animation clip. Absent: the action does nothing
 * on it.
 */
export interface SequenceNode {
  readonly object3d: THREE.Object3D;
  readonly animator?: { setTrigger(name: string): void } | null;
  setActive?(on: boolean): void;
  materials?: MaterialAccess;
  /** a line renderer's two ends (scene space); null: the renderer is off */
  setLine?(from: THREE.Vector3 | null, to?: THREE.Vector3): void;
  /** its tally label counts over `seconds` */
  tally?(seconds: number): void;
  /** its animation component plays its clip */
  playClip?(): void;
  /** the part its sub-object reference component names `id` (a stage object's), null: none of that id */
  subNode?(id: string): SequenceNode | null;
}

export interface PlayContext {
  /** the effects' host (none: effects are not shown) */
  host?: EffectHost | null;
  /** the play's effect objects by slot (filled by the player) */
  objects?: (EffectObject | null)[];
  /** a view's node a binding names (by the sequencer component's field path) */
  node?: (path: string) => SequenceNode | null;
  /** the runtime bindings a view fills in, by name (a node, a position as a Vector3, a number) */
  runtime?: Readonly<Record<string, unknown>>;
  caster: Actor | null;
  target: Actor | null;
  targetPos: THREE.Vector3 | null;
  originPos: THREE.Vector3 | null;
  /** the visual's duration, seconds */
  duration: number;
}

/** default turn rate of a look at (rad/s) */
const TURN_RATE = 5 * Math.PI;
const UP = new THREE.Vector3(0, 1, 0);
const EPS = 1e-5;
const DEATH_TRIGGER = "die";

/** The rotation that turns a unit's forward (+z) toward `dir` with `up` kept up. */
export function lookRotation(dir: THREE.Vector3, up: THREE.Vector3 = UP): THREE.Quaternion {
  const z = dir.clone().normalize();
  const x = new THREE.Vector3().crossVectors(up, z);
  if (x.lengthSq() < 1e-12) x.set(1, 0, 0);
  x.normalize();
  const y = new THREE.Vector3().crossVectors(z, x);
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
}

interface Running {
  play(): void;
  tick(dt: number, exiting: boolean): void;
  exit(): void;
  /** replaces the sequence's duration once played */
  overrideDuration?: () => number | null;
}

const MODE = { start: 0, atTime: 1, atEnd: 2, beforeEnd: 3 } as const;
const MODE_ORDER: Record<number, number> = { [MODE.start]: 0, [MODE.atTime]: 1, [MODE.beforeEnd]: 2, [MODE.atEnd]: 3 };

export class SequencePlayer {
  duration: number;
  elapsed = 0;
  done = false;
  private readonly order: { action: VisualAction; run: Running | null }[];
  private cursor = 0;
  private readonly playing: Running[] = [];
  private ending = false;

  constructor(
    readonly sequence: VisualSequence,
    private readonly ctx: PlayContext,
  ) {
    this.duration = Math.max(0, ctx.duration);
    ctx.objects = (sequence.objects ?? []).map((k) => ctx.host?.spawn(k) ?? null);
    this.order = [...sequence.actions]
      .map((action, i) => ({ action, i }))
      .sort((a, b) => {
        const ma = MODE_ORDER[a.action.mode] ?? 0;
        const mb = MODE_ORDER[b.action.mode] ?? 0;
        if (ma !== mb) return ma - mb;
        if (a.action.mode === MODE.atTime) return a.action.time - b.action.time || a.i - b.i;
        if (a.action.mode === MODE.beforeEnd) return b.action.time - a.action.time || a.i - b.i;
        return a.i - b.i;
      })
      .map(({ action }) => ({ action, run: runnerOf(action, ctx) }));
    this.playUpTo(MODE.start, Infinity);
  }

  private moment(a: VisualAction): number {
    return a.mode === MODE.beforeEnd ? this.duration - a.time : a.time;
  }

  private playUpTo(mode: number, now: number): void {
    while (this.cursor < this.order.length) {
      const { action, run } = this.order[this.cursor]!;
      if (action.mode !== mode || now <= this.moment(action)) return;
      this.cursor++;
      if (!run) continue;
      run.play();
      this.playing.push(run);
      const d = run.overrideDuration?.();
      if (d !== undefined && d !== null) this.duration = d;
    }
  }

  /** past its duration: its exit has begun (its tail actions are running out) */
  get exiting(): boolean {
    return this.ending || this.done;
  }

  /** Lets `dt` seconds of battle time pass. */
  tick(dt: number): void {
    if (this.done) return;
    this.elapsed += dt;
    for (const o of this.ctx.objects ?? []) o?.tick(dt);
    for (const r of this.playing) r.tick(dt, this.ending);
    if (this.elapsed >= this.duration) {
      if (!this.ending) {
        this.playUpTo(MODE.atTime, Infinity);
        this.playUpTo(MODE.beforeEnd, Infinity);
        this.playUpTo(MODE.atEnd, Infinity);
        this.ending = true;
      }
    } else {
      this.playUpTo(MODE.atTime, this.elapsed);
      this.playUpTo(MODE.beforeEnd, this.elapsed);
    }
    if (this.duration + this.sequence.exitDuration < this.elapsed) this.stop();
  }

  /** Ends the sequence now: every playing action exits. */
  stop(): void {
    if (this.done) return;
    for (const r of this.playing) r.exit();
    for (const o of this.ctx.objects ?? []) o?.dispose();
    this.ctx.objects = [];
    this.done = true;
  }
}

function bound(ctx: PlayContext, f: FieldValue | undefined): unknown {
  if (f === undefined || typeof f !== "object") return f;
  if ("curve" in f) return null;
  const b = f;
  if ("value" in b) return b.value;
  if ("object" in b) return ctx.objects?.[b.object] ?? null;
  if ("node" in b) return ctx.node?.(b.node) ?? null;
  if ("runtime" in b) return ctx.runtime?.[b.runtime] ?? null;
  if ("sub" in b) {
    const base = bound(ctx, b.sub);
    if (!base || typeof base !== "object" || !("object3d" in base)) return null;
    const part = (base as SequenceNode).subNode?.(b.id);
    if (part) return part;
    const sub = (base as Actor).subObject?.(b.id);
    return sub ? { object3d: sub } : base;
  }
  switch (b.role) {
    case "caster":
      return ctx.caster;
    case "target":
      return ctx.target;
    case "targetPos":
      return ctx.targetPos;
    case "originPos":
      return ctx.originPos;
    case "duration":
      return ctx.duration;
    default:
      return null;
  }
}

function runnerOf(a: VisualAction, ctx: PlayContext): Running | null {
  const f = a.fields;
  const actorOf = (k: string): Actor | null => {
    const v = bound(ctx, f[k]);
    return v && typeof v === "object" && "alive" in v ? (v as Actor) : null;
  };
  /** what a field names that has a place in the scene: a unit, a sub-object of one or an effect object */
  const nodeOf = (k: string): { object3d: THREE.Object3D } | null => {
    const v = bound(ctx, f[k]);
    return v && typeof v === "object" && "object3d" in v ? (v as { object3d: THREE.Object3D }) : null;
  };
  const seqNodeOf = (k: string): SequenceNode | null => nodeOf(k) as SequenceNode | null;
  /** a vector field as the original stores it (scales, angles: not mirrored like a position) */
  const unityVec = (k: string): THREE.Vector3 | null => {
    const v = vec(k);
    if (v) v.x = -v.x;
    return v;
  };
  const color = (k: string): [number, number, number, number] | null => {
    const v = bound(ctx, f[k]);
    return Array.isArray(v) && v.length === 4 ? (v as [number, number, number, number]) : null;
  };
  const effectOf = (k: string): EffectObject | null => {
    const v = bound(ctx, f[k]);
    return v && typeof v === "object" && "play" in v ? (v as EffectObject) : null;
  };
  const num = (k: string, d = 0): number => {
    const v = bound(ctx, f[k]);
    return typeof v === "number" ? v : typeof v === "boolean" ? (v ? 1 : 0) : d;
  };
  const str = (k: string): string => {
    const v = bound(ctx, f[k]);
    return typeof v === "string" ? v : "";
  };
  const vec = (k: string): THREE.Vector3 | null => {
    const v = bound(ctx, f[k]);
    if (v instanceof THREE.Vector3) return v.clone();
    if (Array.isArray(v) && v.length === 3) return new THREE.Vector3(v[0], v[1], v[2]);
    return null;
  };
  const flag = (k: string): boolean => num(k) !== 0;
  const noop = { tick() {}, exit() {} };

  switch (a.kind) {
    case "TriggerAnimationAction": {
      const node = seqNodeOf("_gameObject");
      const unit = actorOf("_gameObject");
      return {
        ...noop,
        play() {
          const name = str("_triggerName");
          if (!node?.animator || !name) return;
          if (unit?.dead() && name !== DEATH_TRIGGER) return;
          node.animator.setTrigger(name);
        },
      };
    }
    // a unit's form changes for good (the sequence's end does not undo it): into a unit prefab, into a copy of the
    // target's form as it is now, or back to its own
    case "PolymorphAction": {
      const unit = actorOf("_target");
      const form = str("_polymorphUnitPrefab");
      return unit && form ? { ...noop, play: () => unit.polymorph?.(form) } : null;
    }
    case "PolymorphIntoTargetAction": {
      const unit = actorOf("_caster");
      const into = actorOf("_target");
      return unit && into ? { ...noop, play: () => unit.polymorph?.(into) } : null;
    }
    case "PolymorphEndAction": {
      const unit = actorOf("_target");
      return unit ? { ...noop, play: () => unit.polymorphEnd?.() } : null;
    }
    case "SetActiveAction": {
      const node = seqNodeOf("_gameObject");
      if (!node) return null;
      const on = flag("_active");
      return { ...noop, play: () => (node.setActive ? node.setActive(on) : (node.object3d.visible = on)) };
    }
    case "SetScaleAction": {
      const node = seqNodeOf("_gameObject");
      const to = unityVec("_scaleRef");
      if (!node || !to) return null;
      const set = () => void node.object3d.scale.copy(to);
      return { ...noop, play: set, tick: () => (flag("_everyFrame") ? set() : undefined) };
    }
    case "ScaleToAction": {
      const node = seqNodeOf("_gameObject");
      const to = unityVec("_targetScale");
      if (!node || !to) return null;
      const start = new THREE.Vector3();
      let total = 0;
      let t = 0;
      return {
        ...noop,
        play() {
          start.copy(node.object3d.scale);
          total = num("_duration");
        },
        tick(dt) {
          t += dt;
          const k = Math.min(1, Math.max(0, ease(total > 0 ? t / total : 1, num("_easing"))));
          node.object3d.scale.lerpVectors(start, to, k);
        },
      };
    }
    case "RotateAction": {
      const node = seqNodeOf("_gameObject");
      const speed = unityVec("_rotationSpeed");
      if (!node || !speed) return null;
      const turn = new THREE.Quaternion();
      const step = new THREE.Euler(0, 0, 0, "YXZ");
      const stepQ = new THREE.Quaternion();
      return {
        ...noop,
        play: () => void node.object3d.getWorldQuaternion(turn),
        tick(dt) {
          // the original's Euler step (degrees, z then x then y) after the rotation so far, mirrored into the scene
          step.set(speed.x * dt * DEG, speed.y * dt * DEG, speed.z * dt * DEG);
          stepQ.setFromEuler(step);
          stepQ.copy(mirrorQ(stepQ));
          turn.multiply(stepQ);
          setWorldQuaternion(node.object3d, turn);
        },
      };
    }
    case "JumpAction": {
      const node = seqNodeOf("_gameObject");
      if (!node) return null;
      const start = new THREE.Vector3();
      let total = 0;
      let t = 0;
      return {
        ...noop,
        play() {
          total = num("_duration");
          node.object3d.getWorldPosition(start);
        },
        tick(dt) {
          t += dt;
          if (total <= 0) return;
          // up and down: the sine of the eased step across 0..π, times the height
          const a = Math.PI * ease(Math.min(1, Math.max(0, t / total)), num("_easing"));
          jumpAt.set(start.x, start.y + Math.sin(a) * num("_height"), start.z);
          setWorldPosition(node.object3d, jumpAt);
        },
      };
    }
    case "StretchAction": {
      const node = seqNodeOf("_gameObject");
      if (!node) return null;
      const from = nodeOf("_from");
      const to = nodeOf("_to");
      const fromPos = vec("_fromPos");
      const toPos = vec("_toPos");
      const a = new THREE.Vector3();
      const b = new THREE.Vector3();
      const stretch = () => {
        if (from) from.object3d.getWorldPosition(a);
        else if (fromPos) a.copy(fromPos);
        if (to) to.object3d.getWorldPosition(b);
        else if (toPos) b.copy(toPos);
        stretchDir.subVectors(b, a);
        const length = stretchDir.length();
        stretchDir.divideScalar(length === 0 ? 1 : length);
        // along the line from the start, as long as the line less the offset, as wide as the width
        const reach = length - num("_toPosOffset");
        const o = node.object3d;
        o.scale.set(num("_width"), o.scale.y, reach);
        jumpAt.copy(a).addScaledVector(stretchDir, reach * 0.5);
        setWorldPosition(o, jumpAt);
        if (stretchDir.lengthSq() > 0) setWorldQuaternion(o, lookRotation(stretchDir));
      };
      return { ...noop, play: stretch, tick: stretch };
    }
    case "LinePositionAction": {
      const line = seqNodeOf("_lineRendererGo");
      if (!line?.setLine) return null;
      const source = nodeOf("_source");
      const target = nodeOf("_target");
      const sourcePos = vec("_sourcePos");
      const targetPos = vec("_targetPos");
      const offset = vec("_targetPosOffset");
      const a = new THREE.Vector3();
      const b = new THREE.Vector3();
      return {
        play: () => line.setLine!(a, b),
        tick() {
          if (source) source.object3d.getWorldPosition(a);
          else if (sourcePos) a.copy(sourcePos);
          if (target) target.object3d.getWorldPosition(b);
          else if (targetPos) b.copy(targetPos);
          if (offset) b.add(offset);
          line.setLine!(a, b);
        },
        exit: () => line.setLine!(null),
      };
    }
    case "ShowHealthBarAction": {
      const unit = actorOf("_target");
      const host = ctx.host;
      // the visibility enum: 0 visible, 1 hidden
      return unit && host?.showHealthBar ? { ...noop, play: () => host.showHealthBar!(unit, num("_healthBarVisibility") === 0) } : null;
    }
    case "BuffIconTimerAction":
      // the original sends a start / end of a buff icon timer that nothing listens to (its icon type has no values)
      return null;
    case "TallyLabelAction": {
      const node = seqNodeOf("_gameObject");
      return node?.tally ? { ...noop, play: () => node.tally!(num("_duration")) } : null;
    }
    case "PlayAnimationClipAction": {
      const node = seqNodeOf("_gameObject");
      return node?.playClip ? { ...noop, play: () => node.playClip!() } : null;
    }
    case "AlertTextSequenceAction": {
      const host = ctx.host;
      return host?.alertText ? { ...noop, play: () => host.alertText!(str("_locKey")) } : null;
    }
    case "LookAtAction": {
      const unit = actorOf("_gameObject");
      const target = actorOf("_target");
      const behaviour = num("_optionalRotateBehavior");
      const rate = behaviour === 2 ? num("_optionalRotateSpeed", TURN_RATE) : TURN_RATE;
      const flat = flag("_2dRotate");
      const duringExit = flag("_rotateDuringExit");
      const pos = vec("_targetPos");
      return {
        ...noop,
        play() {},
        tick(dt, exiting) {
          if (!unit || (exiting && !duringExit)) return;
          const to = target ? target.object3d.position : pos;
          if (!to) return;
          const dir = to.clone().sub(unit.object3d.position);
          if (flat) dir.y = 0;
          if (dir.lengthSq() <= EPS) return;
          const want = lookRotation(dir);
          if (behaviour === 1) unit.object3d.quaternion.copy(want);
          else unit.object3d.quaternion.slerp(want, Math.min(1, rate * dt));
        },
      };
    }
    case "LookAtPosAction": {
      const unit = actorOf("_gameObject");
      const look = () => {
        const to = vec("_target");
        if (!unit || !to) return;
        const dir = to.sub(unit.object3d.position);
        if (dir.lengthSq() > EPS) unit.object3d.quaternion.copy(lookRotation(dir));
      };
      return { ...noop, play: look, tick: look };
    }
    case "RunUpAction": {
      const unit = actorOf("_unitGo");
      const target = actorOf("_targetGo");
      const speed = num("_speed");
      let start = new THREE.Vector3();
      let goal = new THREE.Vector3();
      let duration = 0;
      let t = 0;
      return {
        play() {
          if (!unit) return;
          start = unit.object3d.position.clone();
          goal = target ? target.object3d.position.clone() : (vec("_targetVec3") ?? start.clone());
          const back = start.clone().sub(goal).setY(0);
          if (back.lengthSq() > EPS) goal.add(back.normalize().multiplyScalar(num("_offsetFromTarget")));
          if (flag("_lockYPos")) goal.y = start.y;
          duration = speed > 0 ? goal.distanceTo(start) / speed : 0;
        },
        overrideDuration: () => (unit ? duration : null),
        tick(dt) {
          if (!unit || !unit.alive()) return;
          t += dt;
          const k = duration > 0 ? Math.min(1, t / duration) : 1;
          unit.object3d.position.lerpVectors(start, goal, k);
          const dir = goal.clone().sub(unit.object3d.position).setY(0);
          if (dir.lengthSq() > EPS) unit.object3d.quaternion.slerp(lookRotation(dir), Math.min(1, TURN_RATE * dt));
          unit.animator?.setFloat("Speed", speed);
        },
        exit() {
          unit?.animator?.setFloat("Speed", 0);
        },
      };
    }
    case "ArcMoveToAction":
      return arcMove(a, nodeOf, num, vec, flag, null);
    case "ProjectileAction": {
      // the target unit's hit point from where the shot starts (at least at the standard source height)
      const target = actorOf("_targetGameObject");
      return arcMove(a, nodeOf, num, vec, flag, target?.hitPosition ? (start, out) => target.hitPosition!(fromHeight(start), out) : null);
    }
    case "VfxAction": {
      const vfx = effectOf("_vfxGameObject");
      if (!vfx) return null;
      const stop = num("_actionType") === VFX_STOP;
      return { ...noop, play: () => (stop ? vfx.stop() : vfx.play()), exit: () => (stop ? undefined : vfx.stop()) };
    }
    case "CopyTransformAction": {
      const from = nodeOf("_copyFrom");
      const to = nodeOf("_copyTo");
      if (!from || !to) return null;
      const offset = vec("_worldPosOffset");
      const copy = () => copyTransform(from.object3d, to.object3d, offset, flag("_position"), flag("_rotation"), flag("_scale"));
      const every = flag("_everyFrame");
      return { ...noop, play: copy, tick: () => (every ? copy() : undefined) };
    }
    case "ImpactAction": {
      const vfx = effectOf("_vfxGameObject");
      if (!vfx) return null;
      const target = nodeOf("_targetGameObject");
      const source = nodeOf("_sourceGameObject");
      return {
        ...noop,
        play() {
          if (source) source.object3d.getWorldPosition(impactFrom);
          else impactFrom.copy(vec("_sourcePos") ?? impactFrom.set(0, 0, 0));
          fromHeight(impactFrom);
          const o = vfx.object3d;
          if (target) {
            const unit = actorOf("_targetGameObject");
            target.object3d.getWorldPosition(impactAt);
            target.object3d.getWorldQuaternion(impactTurn);
            if (unit?.hitPosition) unit.hitPosition(impactFrom, impactAt);
            impactDir.subVectors(impactFrom, impactAt);
            if (impactDir.lengthSq() > 0) impactTurn.copy(lookRotation(impactDir));
            o.position.copy(impactAt);
            o.quaternion.copy(impactTurn);
          }
          vfx.play();
        },
        exit: () => vfx.stop(),
      };
    }
    case "CameraShakeAction": {
      const host = ctx.host;
      return host ? { ...noop, play: () => host.cameraShake(num("_intensity")) } : null;
    }
    case "AbilityCameraAction": {
      const host = ctx.host;
      if (!host) return null;
      let shot: { exit(): void } | null = null;
      const obj = (k: string) => nodeOf(k)?.object3d ?? null;
      return {
        ...noop,
        play() {
          shot = host.abilityCamera({
            source: obj("_sourceUnit"),
            sourcePos: vec("_sourcePos"),
            target: obj("_targetUnit"),
            targetPos: vec("_targetPos"),
            leftCamera: obj("_leftSideCameraGo"),
            rightCamera: obj("_rightSideCameraGo"),
            lookAtOverride: obj("_lookAtOverride"),
            sourceLooksAtTarget: flag("_sourceLooksAtTarget"),
            targetLooksAtSource: flag("_targetLooksAtSource"),
            flat: flag("_2dRotate"),
            applyBattleCameraTransform: flag("_applyBattleCamTransform"),
            fovZoomPercent: num("_fovZoomPercent"),
            cullingMode: num("_cullingMode"),
            cullingOffset: num("_cullingOffset"),
            cullingReference: obj("_cullingReference"),
          });
        },
        exit() {
          shot?.exit();
          shot = null;
        },
      };
    }
    case "FlyingTextAction": {
      const host = ctx.host;
      if (!host) return null;
      // a unit when the target is one, else the position; the type when bound, else the default look
      return { ...noop, play: () => host.flyingText(actorOf("_target"), actorOf("_target") ? null : vec("_targetPos"), str("_locKey"), num("_flyingTextType")) };
    }
    case "MoveToPosAction": {
      // any placed object: a unit, or a view's object (a pack's card moving to its place)
      const unit = nodeOf("_gameObject");
      let start = new THREE.Vector3();
      let goal = new THREE.Vector3();
      let t = 0;
      return {
        ...noop,
        play() {
          if (!unit) return;
          start = unit.object3d.position.clone();
          goal = (vec("_target") ?? start.clone()).add(vec("_worldPosOffset") ?? new THREE.Vector3());
        },
        tick(dt) {
          if (!unit) return;
          t += dt;
          const duration = num("_duration");
          unit.object3d.position.lerpVectors(start, goal, duration <= 0 ? 1 : Math.min(1, t / duration));
          if (flag("_rotateToTarget")) {
            const dir = goal.clone().sub(unit.object3d.position);
            if (dir.lengthSq() > EPS) unit.object3d.quaternion.slerp(lookRotation(dir), Math.min(1, TURN_RATE * dt));
          }
        },
      };
    }
    case "UnitTeleportToRealPosAction": {
      const unit = actorOf("_unitGameObject");
      return {
        ...noop,
        play() {
          if (unit) unit.object3d.position.copy(unit.simPosition());
        },
      };
    }
    case "MaterialSetFloatAction":
    case "MaterialSetColorAction": {
      const node = seqNodeOf("_gameObject");
      if (!node) return null;
      const mats = node.materials ?? materialStackOf(node.object3d);
      const name = str("_name");
      const isColor = a.kind === "MaterialSetColorAction";
      const from = new THREE.Vector4();
      let fromFloat = 0;
      let total = 0;
      let t = 0;
      let entry = 0;
      return {
        play() {
          if (isColor) mats.getColor(name, from);
          else fromFloat = mats.getFloat(name);
          total = num("_durationS");
        },
        tick(dt) {
          t += dt;
          // from the shown value to the action's over its duration (eased, held within the ends), or at once
          const k = total > 0 ? Math.min(1, Math.max(0, ease(t / total, num("_easing")))) : 1;
          if (isColor) {
            const c = color("_value") ?? [0, 0, 0, 0];
            entry = mats.setColor(entry, name, from.x + (c[0] - from.x) * k, from.y + (c[1] - from.y) * k, from.z + (c[2] - from.z) * k, from.w + (c[3] - from.w) * k);
          } else entry = mats.setFloat(entry, name, fromFloat + (num("_value") - fromFloat) * k);
        },
        exit() {
          if (entry) mats.end(entry, name);
          entry = 0;
        },
      };
    }
    case "PlayAudioAction": {
      const group = str("_audioClipGroup");
      if (!group) return null;
      // played from its source object (when bound): a group placed in the world follows where that object is
      const from = nodeOf("_audioSourceGameObject")?.object3d ?? null;
      const at = new THREE.Vector3();
      const source = from ? (): readonly [number, number, number] | null => (from.parent ? from.getWorldPosition(at).toArray() : null) : null;
      return { ...noop, play: () => sound.play(group, source), exit: () => sound.stopLooping(group) };
    }
    case "StopAudioAction": {
      const group = str("_audioClipGroup");
      return group ? { ...noop, play: () => sound.stop(group) } : null;
    }
    case "TimeScaleAction": {
      // the game's time at this scale while the action lasts (both its scale and its duration above 0), at the
      // sequencer's priority: ended once its time has run past its duration (strictly) or the sequence stops
      const scale = num("_timeScale");
      const length = num("_duration");
      let id = 0;
      let lasted = 0;
      const end = () => {
        if (id) gameTime.end(id);
        id = 0;
      };
      return {
        play() {
          if (scale > 0 && length > 0) id = gameTime.begin(scale, TimeScalePriority.Sequencer);
        },
        tick(dt) {
          lasted += dt;
          if (lasted > length) end();
        },
        exit: end,
      };
    }
    default:
      return null;
  }
}

const arcPrev = new THREE.Vector3();
const jumpAt = new THREE.Vector3();
const stretchDir = new THREE.Vector3();
const DEG = Math.PI / 180;
const parentAt = new THREE.Matrix4();

/** an original-space rotation mirrored into the scene (x mirrored) */
function mirrorQ(q: THREE.Quaternion): THREE.Quaternion {
  return q.set(q.x, -q.y, -q.z, q.w);
}

function setWorldPosition(o: THREE.Object3D, p: THREE.Vector3): void {
  o.position.copy(p);
  if (o.parent) {
    o.parent.updateWorldMatrix(true, false);
    o.position.applyMatrix4(parentAt.copy(o.parent.matrixWorld).invert());
  }
}

function setWorldQuaternion(o: THREE.Object3D, q: THREE.Quaternion): void {
  o.quaternion.copy(q);
  if (o.parent) o.quaternion.premultiply(o.parent.getWorldQuaternion(parentTurn).invert());
}
const impactFrom = new THREE.Vector3();
const impactAt = new THREE.Vector3();
const impactDir = new THREE.Vector3();
const impactTurn = new THREE.Quaternion();
const copyAt = new THREE.Vector3();
const copyTurn = new THREE.Quaternion();
const parentTurn = new THREE.Quaternion();

/** the vfx action's types */
const VFX_STOP = 1;
/** the height a shot leaves from at the least (a unit's standard source height) */
export const STANDARD_SOURCE_HEIGHT = 1.3;

/** `p` raised to the standard source height when below it */
function fromHeight(p: THREE.Vector3): THREE.Vector3 {
  p.y = Math.max(STANDARD_SOURCE_HEIGHT, p.y);
  return p;
}

/** Puts `to` where `from` is (scene space): its position plus `offset`, its rotation, its local scale, as asked. */
function copyTransform(from: THREE.Object3D, to: THREE.Object3D, offset: THREE.Vector3 | null, position: boolean, rotation: boolean, scale: boolean): void {
  if (position) {
    from.getWorldPosition(copyAt);
    if (offset) copyAt.add(offset);
    if (to.parent) to.parent.worldToLocal(copyAt);
    to.position.copy(copyAt);
  }
  if (rotation) {
    from.getWorldQuaternion(copyTurn);
    if (to.parent) copyTurn.premultiply(to.parent.getWorldQuaternion(parentTurn).invert());
    to.quaternion.copy(copyTurn);
  }
  if (scale) to.scale.copy(from.scale);
  to.updateMatrixWorld();
}
const arcDelta = new THREE.Vector3();

/**
 * Moves a unit (or an effect object) along an arc to a target: the target object's position, else the bound target
 * position, plus the offset, read again every frame until the move ends (`end` replaces that: a projectile's hit
 * point). Over the bound duration plus its adjustment: across by the eased progress (held within the ends), up by the
 * height (sine of the eased progress times π, or the height curve, times the arc height) over the line between the
 * start and end heights; at the end it sits on the end. Turning along the way when asked.
 */
function arcMove(
  a: VisualAction,
  nodeOf: (k: string) => { object3d: THREE.Object3D } | null,
  num: (k: string, d?: number) => number,
  vec: (k: string) => THREE.Vector3 | null,
  flag: (k: string) => boolean,
  end: ((start: THREE.Vector3, out: THREE.Vector3) => boolean) | null,
): Running | null {
  const unit = nodeOf("_gameObject");
  if (!unit) return null;
  const target = nodeOf("_targetGameObject");
  const curveField = a.fields._heightCurve;
  const curve = flag("_useCurve") && curveField && typeof curveField === "object" && "curve" in curveField ? (curveField.curve as unknown as Curve) : null;
  const offset = vec("_worldPosOffset");
  const at = vec("_targetPos");
  const start = new THREE.Vector3();
  const goal = new THREE.Vector3();
  const prev = new THREE.Vector3();
  let duration = 0;
  let t = 0;
  let turning = false;
  const updateEnd = () => {
    if (end?.(start, goal)) return;
    if (target) goal.copy(target.object3d.position);
    else if (at) goal.copy(at);
    else return;
    if (offset) goal.add(offset);
  };
  return {
    play() {
      start.copy(unit.object3d.position);
      prev.copy(start);
      goal.copy(start);
      updateEnd();
      duration = num("_duration") + num("_durationAdjustS");
    },
    tick(dt) {
      t += dt;
      const o = unit.object3d.position;
      if (t < duration) {
        updateEnd();
        const e = ease(duration === 0 ? 1 : Math.min(1, Math.max(0, t / duration)), num("_easing"));
        const k = Math.min(1, Math.max(0, e));
        const lift = (curve ? evalCurve(curve, e) : Math.sin(e * Math.PI)) * num("_arcHeight");
        o.set(start.x + (goal.x - start.x) * k, lift + start.y + (goal.y - start.y) * k, start.z + (goal.z - start.z) * k);
      } else o.copy(goal);
      if (!flag("_rotateToTarget")) return;
      arcDelta.subVectors(o, prev);
      prev.copy(o);
      if (arcDelta.lengthSq() === 0) return;
      if (flag("_2dRotate")) arcDelta.y = 0;
      if (arcDelta.lengthSq() <= EPS * EPS) return;
      arcPrev.copy(arcDelta);
      const want = lookRotation(arcPrev);
      // the first turn snaps, the next ones turn at the rate
      if (turning) unit.object3d.quaternion.slerp(want, Math.min(1, TURN_RATE * dt));
      else unit.object3d.quaternion.copy(want);
      turning = true;
    },
    exit() {},
  };
}

/** The sequencer's own easing enum (linear, in / out elastic, in / out bounce, in quint) as the tween engine's eases;
 *  any other value is linear. Evaluated as the engine's eased value from 0 to 1 at the default overshoot and period. */
export const SEQUENCE_EASES: readonly number[] = [Ease.Linear, Ease.InElastic, Ease.OutElastic, Ease.InBounce, Ease.OutBounce, Ease.InQuint];

/** A sequence action's easing at `k` (0..1) of its time. */
export function ease(k: number, easing: number): number {
  return evaluate(SEQUENCE_EASES[easing] ?? Ease.Linear, k, 1);
}

/** the actions with a duration of their own, and the field holding it (the others last no time) */
const DURATION_FIELD: Readonly<Record<string, string>> = {
  ArcMoveToAction: "_duration",
  ProjectileAction: "_duration",
  JumpAction: "_duration",
  JumpHoldReleaseAction: "_duration",
  MoveToAction: "_duration",
  MoveToPosAction: "_duration",
  ScaleToAction: "_duration",
  SetGraphicColorAction: "_duration",
  MaterialSetFloatAction: "_durationS",
  MaterialSetColorAction: "_durationS",
  BuffIconTimerAction: "_durationS",
};

/**
 * How long a sequence lasts on its own (a unit's death, a view's sequence), as the sequencer works it out: the longest
 * of the actions' durations (one at a time counts its time too) plus the longest tail (an action at the end, or one a
 * time before the end lasting longer than that time). A duration bound at run time counts as none.
 */
export function sequenceLength(seq: VisualSequence): number {
  let main = 0;
  let tail = 0;
  for (const a of seq.actions) {
    const field = DURATION_FIELD[a.kind];
    const f = field ? a.fields[field] : undefined;
    let d = f && typeof f === "object" && "value" in f && typeof f.value === "number" ? f.value : 0;
    if (a.mode === MODE.atEnd && d > tail) tail = d;
    else if (a.mode === MODE.atTime) d += a.time;
    else if (a.mode === MODE.beforeEnd && d - a.time > tail) tail = d - a.time;
    if (d > main) main = d;
  }
  return main + tail;
}
