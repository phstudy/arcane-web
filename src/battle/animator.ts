// A unit's AnimatorController (content/animator.ts) run like the engine's state machine: parameters and triggers,
// per layer a current state and at most one crossfade, Any-State transitions checked before the current state's,
// exit times, sub state machine entry / exit selectors, random parameters set by behaviours on state enter, 1D blend
// trees, and override layers on top of the base layer. `pose()` gives the clips to sample with their times and
// weights; the scene applies them to the model's mixer.
import { COND, SELECTOR_BASE, type AnimatorCondition, type AnimatorLayer, type AnimatorMachine, type AnimatorState, type AnimatorTransition, type ControllerData } from "../content/animator";

export interface PoseClip {
  clip: number;
  /** seconds into the clip */
  time: number;
  weight: number;
}

interface Playing {
  state: number;
  /** seconds of state time (speed applied) */
  time: number;
  prevTime: number;
}

interface LayerRun {
  layer: AnimatorLayer;
  machine: AnimatorMachine;
  current: Playing;
  next: (Playing & { elapsed: number; duration: number }) | null;
}

/** a state without a motion lasts this long (seconds) */
const EMPTY_LENGTH = 1;

export class Animator {
  private readonly values: number[];
  private readonly layers: LayerRun[];
  /** a playback speed multiplier for the whole animator */
  speed = 1;

  constructor(
    readonly data: ControllerData,
    private readonly clipLength: (clip: number) => number,
    private readonly clipLoops: (clip: number) => boolean,
    private readonly random: () => number = Math.random,
  ) {
    this.values = data.params.map((p) => p.value);
    this.layers = data.layers.flatMap((layer) => {
      const machine = data.machines[layer.machine];
      return machine ? [{ layer, machine, current: { state: machine.defaultState, time: 0, prevTime: 0 }, next: null }] : [];
    });
    this.reset();
  }

  clipName(clip: number): string {
    return this.data.clips[clip] ?? "";
  }

  private param(name: string): number {
    return this.data.params.findIndex((p) => p.name === name);
  }

  has(name: string): boolean {
    return this.param(name) >= 0;
  }

  setTrigger(name: string): void {
    const i = this.param(name);
    if (i >= 0) this.values[i] = 1;
  }

  resetTrigger(name: string): void {
    const i = this.param(name);
    if (i >= 0 && this.data.params[i]!.type === "trigger") this.values[i] = 0;
  }

  setFloat(name: string, v: number): void {
    const i = this.param(name);
    if (i >= 0) this.values[i] = v;
  }

  setInt(name: string, v: number): void {
    this.setFloat(name, Math.trunc(v));
  }

  setBool(name: string, v: boolean): void {
    this.setFloat(name, v ? 1 : 0);
  }

  get(name: string): number | undefined {
    const i = this.param(name);
    return i >= 0 ? this.values[i] : undefined;
  }

  /** Every layer back to its default state from the start; triggers cleared. */
  reset(): void {
    this.data.params.forEach((p, i) => {
      if (p.type === "trigger") this.values[i] = 0;
    });
    for (const l of this.layers) {
      l.current = { state: l.machine.defaultState, time: 0, prevTime: 0 };
      l.next = null;
      this.enter(l.machine.states[l.current.state]);
    }
  }

  /**
   * The base layer straight to state `name` (by its name or full path) at `normalizedTime` of its length, no crossfade
   * (as Animator.Play does); false when the controller has no such state.
   */
  play(name: string, normalizedTime = 0): boolean {
    const l = this.layers[0];
    const to = l ? l.machine.states.findIndex((s) => s.name === name || s.path === name) : -1;
    if (!l || to < 0) return false;
    const time = normalizedTime * this.length(l.machine.states[to]);
    this.enter(l.machine.states[to]);
    l.current = { state: to, time, prevTime: time };
    l.next = null;
    return true;
  }

  stateName(layer: number): string {
    const l = this.layers[layer];
    if (!l) return "";
    const s = l.next ?? l.current;
    return l.machine.states[s.state]?.name ?? "";
  }

  /** Lets `dt` seconds pass: state times, crossfades, then transitions. */
  update(dt: number): void {
    const step = dt * this.speed;
    for (const l of this.layers) {
      this.advance(l, l.current, step);
      if (l.next) {
        this.advance(l, l.next, step);
        l.next.elapsed += step;
        if (l.next.elapsed >= l.next.duration) {
          l.current = { state: l.next.state, time: l.next.time, prevTime: l.next.prevTime };
          l.next = null;
        }
      }
      if (!l.next) this.transitions(l);
    }
  }

  private advance(l: LayerRun, p: Playing, step: number): void {
    p.prevTime = p.time;
    p.time += step * (l.machine.states[p.state]?.speed ?? 1);
  }

  private length(state: AnimatorState | undefined): number {
    if (!state) return EMPTY_LENGTH;
    const m = state.motion;
    if (m.kind === "clip") return this.clipLength(m.clip) || EMPTY_LENGTH;
    if (m.kind === "blend1d") return this.blend(m).reduce((s, c) => s + c.weight * (this.clipLength(c.clip) || EMPTY_LENGTH), 0) || EMPTY_LENGTH;
    return EMPTY_LENGTH;
  }

  private loops(state: AnimatorState | undefined): boolean {
    const m = state?.motion;
    if (!m || m.kind === "none") return true;
    if (m.kind === "clip") return this.clipLoops(m.clip);
    return m.children.some((c) => this.clipLoops(c.clip));
  }

  private blend(m: Extract<AnimatorState["motion"], { kind: "blend1d" }>): { clip: number; weight: number }[] {
    const kids = [...m.children].sort((a, b) => a.threshold - b.threshold);
    if (!kids.length) return [];
    const v = this.values[m.param] ?? 0;
    if (v <= kids[0]!.threshold) return [{ clip: kids[0]!.clip, weight: 1 }];
    const last = kids[kids.length - 1]!;
    if (v >= last.threshold) return [{ clip: last.clip, weight: 1 }];
    for (let i = 0; i + 1 < kids.length; i++) {
      const a = kids[i]!;
      const b = kids[i + 1]!;
      if (v >= a.threshold && v <= b.threshold) {
        const t = b.threshold === a.threshold ? 1 : (v - a.threshold) / (b.threshold - a.threshold);
        return [{ clip: a.clip, weight: 1 - t }, { clip: b.clip, weight: t }];
      }
    }
    return [{ clip: last.clip, weight: 1 }];
  }

  private passes(conds: readonly AnimatorCondition[]): boolean {
    return conds.every((c) => {
      const v = this.values[c.param] ?? 0;
      switch (c.mode) {
        case COND.If:
          return v !== 0;
        case COND.IfNot:
          return v === 0;
        case COND.Greater:
          return v > c.threshold;
        case COND.Less:
          return v < c.threshold;
        case COND.Equals:
          return v === c.threshold;
        case COND.NotEqual:
          return v !== c.threshold;
        default:
          return false;
      }
    });
  }

  private consume(conds: readonly AnimatorCondition[]): void {
    for (const c of conds) if (this.data.params[c.param]?.type === "trigger") this.values[c.param] = 0;
  }

  private exitReached(l: LayerRun, t: AnimatorTransition): boolean {
    const state = l.machine.states[l.current.state];
    const len = this.length(state);
    const prev = l.current.prevTime / len;
    const cur = l.current.time / len;
    if (!this.loops(state)) return cur >= t.exitTime;
    // a looping state passes its exit time once per loop
    const k = Math.floor(cur - t.exitTime);
    return cur >= t.exitTime && prev < t.exitTime + Math.max(0, k);
  }

  private transitions(l: LayerRun): void {
    const fire = (t: AnimatorTransition): boolean => {
      const to = this.resolve(l.machine, t.to);
      if (to === null) return false;
      this.consume(t.conditions);
      this.start(l, to, t);
      return true;
    };
    for (const t of l.machine.any) {
      if (!this.passes(t.conditions) || !t.conditions.length) continue;
      if (!t.canSelf && this.resolve(l.machine, t.to) === l.current.state) continue;
      if (fire(t)) return;
    }
    for (const t of l.machine.states[l.current.state]?.transitions ?? []) {
      if (!t.conditions.length && !t.hasExitTime) continue;
      if (t.hasExitTime && !this.exitReached(l, t)) continue;
      if (!this.passes(t.conditions)) continue;
      if (fire(t)) return;
    }
  }

  /** a destination's state, following selectors (sub state machine entries and exits) */
  private resolve(m: AnimatorMachine, to: number, depth = 0): number | null {
    if (to < SELECTOR_BASE) return m.states[to] ? to : null;
    if (depth > 8) return null;
    const sel = m.selectors[to - SELECTOR_BASE];
    if (!sel) return null;
    for (const t of sel.transitions) {
      if (!this.passes(t.conditions)) continue;
      this.consume(t.conditions);
      return this.resolve(m, t.to, depth + 1);
    }
    return m.defaultState;
  }

  private start(l: LayerRun, to: number, t: AnimatorTransition): void {
    const source = l.machine.states[l.current.state];
    const dest = l.machine.states[to];
    const duration = t.fixed ? t.duration : t.duration * this.length(source);
    const time = t.offset * this.length(dest);
    this.enter(dest);
    if (duration <= 0) {
      l.current = { state: to, time, prevTime: time };
      l.next = null;
      return;
    }
    l.next = { state: to, time, prevTime: time, elapsed: 0, duration };
  }

  private enter(state: AnimatorState | undefined): void {
    for (const b of state?.behaviours ?? []) {
      if (b.kind === "randomInt") this.values[b.param] = Math.min(b.max - 1, Math.floor(this.random() * b.max));
      else this.values[b.param] = b.min + this.random() * (b.max - b.min);
    }
  }

  /** The clips to sample now, their times (s) and weights; override layers replace the layers under them by their weight. */
  pose(): PoseClip[] {
    let out: PoseClip[] = [];
    for (const [i, l] of this.layers.entries()) {
      const parts: PoseClip[] = [];
      const add = (p: Playing, w: number) => {
        if (w <= 0) return;
        const state = l.machine.states[p.state];
        if (!state) return;
        const len = this.length(state);
        const norm = p.time / len;
        const m = state.motion;
        const clips = m.kind === "clip" ? [{ clip: m.clip, weight: 1 }] : m.kind === "blend1d" ? this.blend(m) : [];
        for (const c of clips) {
          const cl = this.clipLength(c.clip) || 0;
          const loop = this.clipLoops(c.clip);
          const raw = norm * cl;
          const time = cl <= 0 ? 0 : loop ? raw - Math.floor(raw / cl) * cl : Math.min(raw, cl);
          parts.push({ clip: c.clip, time, weight: c.weight * w });
        }
      };
      const f = l.next ? Math.min(1, l.next.elapsed / l.next.duration) : 0;
      add(l.current, 1 - f);
      if (l.next) add(l.next, f);
      if (i === 0) {
        out = parts;
        continue;
      }
      const covered = Math.min(1, parts.reduce((s, p) => s + p.weight, 0) * l.layer.weight);
      if (covered <= 0) continue;
      out = out.map((p) => ({ ...p, weight: p.weight * (1 - covered) })).concat(parts.map((p) => ({ ...p, weight: p.weight * l.layer.weight })));
    }
    return out.filter((p) => p.weight > 1e-6);
  }
}
