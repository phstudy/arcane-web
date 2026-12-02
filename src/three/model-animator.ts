// A detail model played by its own AnimatorController (battle/animator.ts) on the views' stages, as the original's
// Animator does: from the controller's default state (a detail model's store intro, then its store idle loop), through
// its transitions; triggers (e.g. a celebration) go to the controller. Models without a controller loop their idle.
// An Animator in the unscaled update mode steps on real time, whatever the game's time scale. Animators further down
// the model (UnitData.subAnimators) play while their object shows, from their default state each time it comes on.
// A clip's material swaps (a renderer's material reference curves) are posed as the engine poses object references:
// not blended, the clip with the most weight that drives a slot sets it; a slot no playing clip drives shows its own.
import * as THREE from "three";
import { Animator } from "../battle/animator";
import { showSlotMaterial, type ClipMaterialSwap, type Unit } from "./unit";
import { isPosed, motionClock, frameStep } from "../motion/clock";
import { ModelClipMaterials } from "./model-clip-materials";

const FRAME = 1 / 30;

export class ModelAnimator {
  private animator: Animator | null;
  /** the motion clock's real time at the last step (an unscaled Animator's) */
  private lastReal = Number.NaN;
  /** the mixer's action per controller clip index */
  private readonly actions = new Map<number, THREE.AnimationAction>();
  /** the Animators below the first: each with its object, whether it showed at the last step, its actions */
  private readonly subs: { animator: Animator; object: THREE.Object3D; shown: boolean; actions: Map<number, THREE.AnimationAction> }[];

  /** the slots its clips swap materials in ("node:slot"), and this step's posed clips with their weight and time */
  private readonly swapSlots: Set<string>;
  private posed: { clip: THREE.AnimationClip; weight: number; time: number }[] = [];

  /** the material values its clips drive (none: its stage sets them itself) */
  private readonly materials: ModelClipMaterials | null;

  /**
   * `fallbackIdle`: the clip a model without a controller loops; `clipMaterials`: the animator sets the material values
   * its clips drive (false: the stage sets them, as a view's stage does through its tree)
   */
  constructor(
    private readonly unit: Unit,
    fallbackIdle: string | undefined,
    clipMaterials = true,
  ) {
    this.materials = clipMaterials ? new ModelClipMaterials(unit) : null;
    this.swapSlots = new Set([...unit.clips.values()].flatMap((c) => ((c.userData.materialSwaps as ClipMaterialSwap[] | undefined) ?? []).map((w) => `${w.node}:${w.slot}`)));
    const c = unit.controller;
    const clip = (i: number) => unit.clips.get(c?.clips[i] ?? "");
    this.animator = c && c.layers.length ? new Animator(c, (i) => clip(i)?.duration ?? 0, (i) => clip(i)?.userData.loop === true) : null;
    this.subs = (unit.subAnimators ?? []).flatMap((s) => {
      if (!s.controller.layers.length) return [];
      const sc = (i: number) => unit.clips.get(s.controller.clips[i] ?? "");
      return [{ animator: new Animator(s.controller, (i) => sc(i)?.duration ?? 0, (i) => sc(i)?.userData.loop === true), object: s.object, shown: false, actions: new Map() }];
    });
    if (!this.animator) {
      const idle = fallbackIdle ? unit.clips.get(fallbackIdle) : undefined;
      if (idle) unit.mixer.clipAction(idle).setLoop(THREE.LoopRepeat, Infinity).play();
    }
  }

  /** the controller's current state on its base layer ("" without a controller) */
  get state(): string {
    return this.animator?.stateName(0) ?? "";
  }

  setTrigger(name: string): void {
    if (this.animator?.has(name)) this.animator.setTrigger(name);
  }

  /** the first Animator straight to state `name` at `normalizedTime` of it (as Animator.Play does), posed at once */
  play(name: string, normalizedTime = 0): void {
    if (this.animator?.play(name, normalizedTime)) this.advance(0);
  }

  /**
   * every Animator below the first that has state `name`: to it at `normalizedTime`, held there (speed 0) or played on
   * (`speed`); posed at once. Such an Animator starts from its default state when its object comes on: call this after
   * the first Animator's pose shows it.
   */
  playSub(name: string, normalizedTime: number, speed: number): void {
    for (const s of this.subs) {
      if (!s.animator.play(name, normalizedTime)) continue;
      s.animator.speed = speed;
      s.shown = shownInTree(s.object);
    }
    this.advance(0);
  }

  /** back to the start, then `seconds` on (in frame-sized steps, so the controller's transitions happen as they do
   *  when played): the model as it is that long after it began */
  restart(seconds: number): void {
    if (!this.animator) {
      this.unit.mixer.setTime(seconds);
      return;
    }
    this.animator.reset();
    for (let left = seconds; left > 0; left -= FRAME) this.advance(Math.min(FRAME, left));
  }

  /**
   * advances `dt` seconds (the stage's step) and poses the model; a model whose Animator runs on real time (its
   * unscaled update mode) advances by the real time since its last step instead, whatever the game's time scale
   */
  update(dt: number): void {
    this.advance(this.unit.animatorUnscaled ? this.realStep() : dt);
  }

  /** real seconds since the last step (none the first time, nor while the motion clock is posed) */
  private realStep(): number {
    const now = motionClock.now();
    const step = Number.isNaN(this.lastReal) || isPosed() ? 0 : frameStep(now - this.lastReal);
    this.lastReal = now;
    return step;
  }

  private advance(dt: number): void {
    const a = this.animator;
    if (!a) {
      this.unit.mixer.update(dt);
      this.materials?.apply();
      return;
    }
    this.posed = [];
    a.update(dt);
    this.pose(a, this.actions);
    this.unit.mixer.update(0);
    if (this.subs.length) {
      // the Animators below play while their object shows (the first one's pose may just have switched it), each from
      // its default state when it comes on
      for (const s of this.subs) {
        const shown = shownInTree(s.object);
        const cameOn = shown && !s.shown;
        if (cameOn) {
          s.animator.reset();
          s.animator.speed = 1;
        }
        s.shown = shown;
        // one that just came on starts at its start (it steps from the next frame)
        if (shown) s.animator.update(cameOn ? 0 : dt);
        this.pose(shown ? s.animator : null, s.actions);
      }
      this.unit.mixer.update(0);
    }
    this.materials?.apply();
    if (this.swapSlots.size) this.applySwaps();
  }

  /** each swapped slot: the material of the posed clip with the most weight that drives it, else the slot's own */
  private applySwaps(): void {
    const best = new Map<string, { weight: number; material: number }>();
    for (const p of this.posed) {
      for (const w of (p.clip.userData.materialSwaps as ClipMaterialSwap[] | undefined) ?? []) {
        const key = `${w.node}:${w.slot}`;
        if ((best.get(key)?.weight ?? -1) >= p.weight) continue;
        best.set(key, { weight: p.weight, material: w.values[sampleAt(w.times, p.time)] ?? -1 });
      }
    }
    for (const key of this.swapSlots) {
      const [node, slot] = key.split(":").map(Number) as [number, number];
      showSlotMaterial(this.unit, node, slot, best.get(key)?.material ?? -1);
    }
  }

  /** an Animator's pose on its actions (null: its actions off) */
  private pose(a: Animator | null, actions: Map<number, THREE.AnimationAction>): void {
    for (const action of actions.values()) action.setEffectiveWeight(0);
    if (!a) return;
    for (const p of a.pose()) {
      let action = actions.get(p.clip);
      if (!action) {
        const clip = this.unit.clips.get(a.clipName(p.clip));
        if (!clip) continue;
        action = this.unit.mixer.clipAction(clip);
        action.setLoop(THREE.LoopRepeat, Infinity);
        action.timeScale = 0;
        action.play();
        actions.set(p.clip, action);
      }
      action.enabled = true;
      action.setEffectiveWeight(action.getEffectiveWeight() + p.weight);
      action.time = Math.min(p.time, Math.max(0, action.getClip().duration - 1e-4));
      if (p.weight > 0) this.posed.push({ clip: action.getClip(), weight: p.weight, time: action.time });
    }
  }
}

/** the object and every parent up to the root show */
function shownInTree(o: THREE.Object3D): boolean {
  for (let p: THREE.Object3D | null = o; p; p = p.parent) if (!p.visible) return false;
  return true;
}

/** the last sample at or before `time` (a reference curve steps) */
function sampleAt(times: Float32Array, time: number): number {
  let i = 0;
  while (i + 1 < times.length && times[i + 1]! <= time + 1e-6) i++;
  return i;
}
