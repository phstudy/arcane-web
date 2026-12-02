// The tween engine: tweens of a value (1 to 4 numbers: a position, a scale, a rotation, a colour, an alpha, a fill)
// and sequences of them, run by one clock. It keeps the semantics of the tween engine the content's data was made
// for: a delay before the first loop only, loops that restart, go back and forth (yoyo: the ease runs backwards on
// the way back) or add up (incremental), the start value read when the tween starts (after its delay), "from"
// tweens that jump to their start at once, relative end values, punches (a path of shrinking swings), sequences
// whose children are placed on a timeline (append, join, insert, intervals, callbacks) and play by the sequence's
// own clock, auto-kill on completion and ids. Nothing allocates per frame: values live in preallocated arrays.
// A tween goes on its clock saying which time it runs on (`TweenTime`): the game's time, which the game's time scale
// slows, speeds up or stops (a battle's speed, its pause), or real time, which runs on whatever the scale (the engine's
// time-scale independent tweens); a tween in a sequence runs on its sequence's.
import { DEFAULT_EASE, DEFAULT_OVERSHOOT, DEFAULT_PERIOD, Ease, evaluate, type EaseFn } from "./ease";

/** how a tween with loops goes on after a loop */
export const LoopType = { Restart: 0, Yoyo: 1, Incremental: 2 } as const;
export type LoopTypeId = (typeof LoopType)[keyof typeof LoopType];

/** A value of a target the tweens drive: `size` numbers read into / written from a buffer. */
export interface Channel<T> {
  readonly size: number;
  get(target: T, out: Float64Array): void;
  set(target: T, value: Float64Array): void;
}

/** which time a tween runs on: "scaled", the game's time (at the game's time scale, motion/time-scale.ts); "unscaled",
 *  real time (on at its own pace while the game's time is slowed or stopped) */
export type TweenTime = "scaled" | "unscaled";

/** below this a step of time is no step */
const EPSILON = 0.0001;

export abstract class Tween {
  id: string | number | null = null;
  /** the object the tween drives (kill by target) */
  target: unknown = null;
  delay = 0;
  duration = 0;
  /** -1: forever */
  loops = 1;
  loopType: LoopTypeId = LoopType.Restart;
  ease: number = DEFAULT_EASE;
  overshoot = DEFAULT_OVERSHOOT;
  period = DEFAULT_PERIOD;
  customEase: EaseFn | undefined;
  autoKill = true;
  onStart: (() => void) | undefined;
  onUpdate: (() => void) | undefined;
  onStepComplete: (() => void) | undefined;
  onComplete: (() => void) | undefined;

  /** seconds into the current loop */
  position = 0;
  completedLoops = 0;
  isPlaying = true;
  isComplete = false;
  /** gone: killed, or completed with auto-kill */
  killed = false;
  /** it runs on real time (set when it goes on a clock: `Motion.add`) */
  unscaled = false;
  /** it plays towards its start (`playBackwards`) */
  isBackwards = false;
  /** where (seconds played, `elapsed`) it was when it last began to play backwards */
  private backwardsFrom = 0;
  /** inside a sequence: placed on its timeline, run by it */
  parent: Sequence | null = null;
  sequencedPosition = 0;
  sequencedEndPosition = 0;
  protected elapsedDelay = 0;
  protected delayComplete = true;
  protected startupDone = false;
  private playedOnce = false;

  setDelay(seconds: number): this {
    this.delay = seconds;
    this.delayComplete = seconds <= 0;
    return this;
  }
  setLoops(loops: number, type: LoopTypeId = this.loopType): this {
    this.loops = loops === 0 ? 1 : loops;
    this.loopType = type;
    return this;
  }
  setEase(ease: number, overshoot = DEFAULT_OVERSHOOT, period = DEFAULT_PERIOD): this {
    this.ease = ease;
    this.overshoot = overshoot;
    this.period = period;
    return this;
  }
  setCustomEase(fn: EaseFn): this {
    this.ease = Ease.Custom;
    this.customEase = fn;
    return this;
  }
  setAutoKill(on: boolean): this {
    this.autoKill = on;
    return this;
  }
  setId(id: string | number | null): this {
    this.id = id;
    return this;
  }
  setTarget(target: unknown): this {
    this.target = target;
    return this;
  }
  onCompleted(fn: () => void): this {
    this.onComplete = fn;
    return this;
  }

  get hasLoops(): boolean {
    return this.loops === -1 || this.loops > 1;
  }
  /** all loops' length (one loop's for an endless tween) */
  get fullDuration(): number {
    return this.loops === -1 ? this.duration : this.duration * this.loops;
  }
  /** seconds played since the first loop began (delay not counted) */
  get elapsed(): number {
    return this.completedLoops * this.duration + (this.isComplete ? 0 : this.position);
  }

  pause(): this {
    this.isPlaying = false;
    return this;
  }
  play(): this {
    if (!this.killed && !this.isComplete) this.isPlaying = true;
    return this;
  }
  /**
   * Plays towards its end again after `playBackwards` (or plays a paused tween): nothing for a completed one, which is
   * already there.
   */
  playForward(): this {
    if (this.killed) return this;
    this.isBackwards = false;
    if (!this.isComplete) this.isPlaying = true;
    return this;
  }
  /**
   * Plays towards its start from where it is (its loops undone one by one), then stops there; nothing for a tween that
   * never started (it is at its start) or stands at its start already.
   */
  playBackwards(): this {
    if (this.killed) return this;
    this.isBackwards = true;
    this.backwardsFrom = this.played;
    this.isPlaying = this.startupDone && this.backwardsFrom > 0;
    return this;
  }
  /** seconds of its loops played (its end when complete) */
  private get played(): number {
    return this.isComplete ? this.fullDuration : this.completedLoops * this.duration + this.position;
  }

  /** back to its start (its target's start value, delay included) and playing */
  restart(): this {
    if (this.killed) return this;
    this.isBackwards = false;
    this.isComplete = false;
    this.goto(0, false);
    // the delay waits again
    this.elapsedDelay = 0;
    this.delayComplete = this.delay <= 0;
    this.isPlaying = true;
    return this;
  }
  /** to its end now (an endless tween stays where it is) */
  complete(): void {
    if (this.killed || this.loops === -1) return;
    this.goto(this.fullDuration, false);
  }
  kill(): void {
    this.killed = true;
    this.isPlaying = false;
  }

  /** Moves to `to` seconds (loops included) at once. */
  goto(to: number, andPlay = this.isPlaying): void {
    this.isPlaying = andPlay;
    this.delayComplete = true;
    this.elapsedDelay = this.delay;
    let loops = this.duration <= 0 ? 1 : Math.floor(to / this.duration);
    let pos = this.duration <= 0 ? 0 : to % this.duration;
    if (this.loops !== -1 && loops >= this.loops) {
      loops = this.loops;
      pos = this.duration;
    } else if (pos >= this.duration) pos = 0;
    this.doGoto(pos, loops, false);
  }

  /** Puts a playing tween where it is `seconds` after it was started, its delay counted (a paused one stays). */
  poseAt(seconds: number): void {
    if (this.killed || !this.isPlaying) return;
    if (this.isBackwards) {
      this.toPlayed(Math.max(0, this.backwardsFrom - seconds));
      return;
    }
    if (seconds < this.delay) {
      this.restart();
      this.elapsedDelay = seconds;
    } else this.goto(seconds - this.delay, true);
  }

  /** whether it has started (read its start value) */
  get startedOnce(): boolean {
    return this.startupDone;
  }

  /** A sequence moves its child to `at` seconds of the child's own time. */
  gotoChild(at: number): void {
    let loops = this.duration <= 0 ? 1 : Math.floor(at / this.duration);
    let pos = this.duration <= 0 ? 0 : at % this.duration;
    if (this.loops !== -1 && loops >= this.loops) {
      loops = this.loops;
      pos = this.duration;
    } else if (pos >= this.duration) pos = 0;
    this.isPlaying = false;
    this.doGoto(pos, loops, false);
  }

  /** Goes back to `played` seconds of its loops (playing backwards), stopping at its start. */
  private toPlayed(played: number): void {
    const d = this.duration;
    let loops = d <= 0 ? 0 : Math.floor(played / d);
    let pos = d <= 0 ? 0 : played - loops * d;
    // the end of a loop, not the start of the next
    if (loops > 0 && pos < EPSILON) {
      loops--;
      pos = d;
    }
    this.isComplete = false;
    this.doGoto(pos, loops, true);
    if (played <= 0) this.isPlaying = false;
  }

  /** Lets `dt` seconds pass; true when the tween is done and should be dropped. */
  update(dt: number): boolean {
    if (this.killed) return true;
    if (!this.isPlaying || (dt < EPSILON && dt > -EPSILON)) return false;
    if (this.isBackwards) {
      this.toPlayed(Math.max(0, this.played - dt));
      return false;
    }
    if (!this.delayComplete) {
      this.elapsedDelay += dt;
      if (this.elapsedDelay < this.delay) return false;
      dt = this.elapsedDelay - this.delay;
      this.elapsedDelay = this.delay;
      this.delayComplete = true;
    }
    if (!this.startupDone) this.startup();
    let pos = this.position;
    const wasEnd = pos >= this.duration;
    let loops = this.completedLoops;
    if (this.duration <= 0) {
      pos = 0;
      loops = this.loops === -1 ? this.completedLoops + 1 : this.loops;
    } else {
      pos += dt;
      while (pos >= this.duration && (this.loops === -1 || loops < this.loops)) {
        pos -= this.duration;
        loops++;
      }
      if (wasEnd) loops--;
      if (this.loops !== -1 && loops >= this.loops) pos = this.duration;
    }
    return this.doGoto(pos, loops, true) || this.killed;
  }

  /** Goes to `position` of loop `completedLoops`; true when the tween completed and kills itself. */
  doGoto(toPosition: number, toCompletedLoops: number, updating: boolean): boolean {
    if (!this.startupDone) this.startup();
    if (!this.playedOnce && updating) {
      this.playedOnce = true;
      this.onStart?.();
    }
    const prevPosition = this.position;
    const prevLoops = this.completedLoops;
    this.completedLoops = toCompletedLoops;
    const wasComplete = this.isComplete;
    if (this.loops !== -1) this.isComplete = this.completedLoops === this.loops;
    const newSteps = updating && this.completedLoops > prevLoops ? this.completedLoops - prevLoops : 0;
    this.position = toPosition;
    if (this.position > this.duration) this.position = this.duration;
    else if (this.position <= 0) this.position = this.completedLoops > 0 || this.isComplete ? this.duration : 0;
    if (this.isPlaying) this.isPlaying = !this.isComplete;
    const inverse = this.hasLoops && this.loopType === LoopType.Yoyo && (this.position < this.duration ? this.completedLoops % 2 !== 0 : this.completedLoops % 2 === 0);
    this.apply(prevPosition, prevLoops, newSteps, inverse, updating);
    this.onUpdate?.();
    if (updating) for (let i = 0; i < newSteps; i++) this.onStepComplete?.();
    if (this.isComplete && !wasComplete) this.onComplete?.();
    return this.autoKill && this.isComplete && !this.parent;
  }

  /** reads what it needs at its first update (after the delay) */
  protected startup(): void {
    this.startupDone = true;
  }

  /** the eased share (0 → 1, overshooting for some eases) at `position` seconds into a loop */
  protected easeAt(position: number): number {
    return evaluate(this.ease, position, this.duration, this.overshoot, this.period, this.customEase);
  }

  /** puts the target at the tween's position */
  protected abstract apply(prevPosition: number, prevLoops: number, newSteps: number, inverse: boolean, updating: boolean): void;
}

/** A tween of a channel of a target from its value at the start to an end value (or along a punch's path). */
export class Tweener<T> extends Tween {
  private readonly start: Float64Array;
  private readonly change: Float64Array;
  private readonly end: Float64Array;
  private readonly value: Float64Array;
  private relative = false;
  private isFrom = false;
  /** tweens only this one of the channel's numbers (an axis constraint: the others stay as the target has them) */
  axis = -1;
  /** rotation in degrees by the short way round (an absolute rotation tween) */
  shortestAngle = false;
  /** a punch: the offsets from the start each leg ends at, and each leg's seconds */
  private path: { to: Float64Array[]; legs: Float64Array } | null = null;

  constructor(
    target: T,
    readonly channel: Channel<T>,
    end: ArrayLike<number>,
    duration: number,
  ) {
    super();
    this.target = target;
    this.duration = duration;
    const n = channel.size;
    this.start = new Float64Array(n);
    this.change = new Float64Array(n);
    this.end = Float64Array.from({ length: n }, (_, i) => end[i] ?? 0);
    this.value = new Float64Array(n);
    if (duration <= 0) this.ease = Ease.Zero;
  }

  /** the end value is an offset from the start value */
  setRelative(on = true): this {
    this.relative = on;
    return this;
  }

  /**
   * Plays from the end value to the target's current one: the target jumps to the end value now. `relative`: the end
   * value is an offset from the current one. A punch takes no from setup (the engine's punches and shakes ignore it):
   * it stays a punch about the target's value.
   */
  from(relative = this.relative): this {
    if (this.path) return this;
    const t = this.target as T;
    this.channel.get(t, this.value);
    for (let i = 0; i < this.value.length; i++) {
      const cur = this.value[i]!;
      this.start[i] = relative ? cur + this.end[i]! : this.end[i]!;
      this.end[i] = cur;
    }
    this.isFrom = true;
    this.relative = false;
    this.channel.set(t, this.start);
    return this;
  }

  /** Makes this a punch: legs of `legs` seconds ending at the start plus `to[i]` (the last leg rests at the start). */
  setPath(to: Float64Array[], legs: Float64Array): this {
    this.path = { to, legs };
    return this;
  }

  protected override startup(): void {
    super.startup();
    const t = this.target as T;
    if (this.path) {
      // a punch always eases its legs out (quad), from where the target is at its start
      this.ease = Ease.OutQuad;
      this.customEase = undefined;
      this.relative = false;
    }
    if (!this.isFrom) this.channel.get(t, this.start);
    for (let i = 0; i < this.start.length; i++) {
      if (this.relative && !this.isFrom) this.end[i] = this.start[i]! + this.end[i]!;
      let d = this.end[i]! - this.start[i]!;
      if (this.shortestAngle && !this.relative) {
        const endA = this.end[i]! > 360 ? this.end[i]! % 360 : this.end[i]!;
        d = endA - this.start[i]!;
        const abs = Math.abs(d);
        if (abs > 180) d = d > 0 ? -(360 - abs) : 360 - abs;
      }
      this.change[i] = d;
    }
  }

  protected apply(_prevPosition: number, _prevLoops: number, _newSteps: number, inverse: boolean): void {
    const pos = inverse ? this.duration - this.position : this.position;
    // incremental loops add a whole change each (also a parent sequence's incremental loops)
    let increments = this.loopType === LoopType.Incremental ? (this.isComplete ? this.completedLoops - 1 : this.completedLoops) : 0;
    const p = this.parent;
    if (p && p.loopType === LoopType.Incremental) increments += (this.loopType === LoopType.Incremental ? this.loops : 1) * (p.isComplete ? p.completedLoops - 1 : p.completedLoops);
    const v = this.value;
    if (this.path) {
      // the leg the position falls in, eased on its own
      const { to, legs } = this.path;
      let at = 0;
      let i = 0;
      for (; i < legs.length - 1; i++) {
        if (pos <= at + legs[i]!) break;
        at += legs[i]!;
      }
      const e = evaluate(this.ease, pos - at, legs[i]!, this.overshoot, this.period, this.customEase);
      const from = i > 0 ? to[i - 1]! : null;
      for (let k = 0; k < v.length; k++) {
        const a = from ? from[k]! : 0;
        v[k] = this.start[k]! + a + (to[i]![k]! - a) * e;
      }
    } else {
      const e = evaluate(this.ease, pos, this.duration, this.overshoot, this.period, this.customEase);
      for (let k = 0; k < v.length; k++) v[k] = this.start[k]! + this.change[k]! * (e + increments);
    }
    if (this.axis >= 0) {
      // the other numbers as the target has them now
      const a = v[this.axis]!;
      this.channel.get(this.target as T, v);
      v[this.axis] = a;
    }
    this.channel.set(this.target as T, v);
  }
}

interface SequencedCallback {
  kind: "callback";
  sequencedPosition: number;
  sequencedEndPosition: number;
  fn: () => void;
}
type Sequenced = Tween | SequencedCallback;
const isCallback = (s: Sequenced): s is SequencedCallback => "kind" in s;

/** Tweens on one timeline: placed at a time (appended after the last, joined with it, inserted at a time), with gaps
 *  and callbacks, played (with its own delay, loops and ease) as one tween. */
export class Sequence extends Tween {
  private readonly items: Sequenced[] = [];
  /** where the last tween placed starts (join places the next one there) */
  private lastInsert = 0;

  constructor() {
    super();
    this.ease = Ease.Linear;
  }

  /** places `t` at `at` seconds (after its own delay, which becomes part of the timeline) */
  insert(at: number, t: Tween): this {
    at += t.delay;
    this.lastInsert = at;
    t.parent = this;
    if (t.loops === -1) t.loops = 2 ** 31 - 1;
    t.autoKill = false;
    t.setDelay(0);
    t.isPlaying = true;
    t.sequencedPosition = at;
    t.sequencedEndPosition = at + t.duration * t.loops;
    if (t.sequencedEndPosition > this.duration) this.duration = t.sequencedEndPosition;
    this.items.push(t);
    return this;
  }
  append(t: Tween): this {
    return this.insert(this.duration, t);
  }
  join(t: Tween): this {
    return this.insert(this.lastInsert, t);
  }
  prepend(t: Tween): this {
    const full = t.delay + t.duration * t.loops;
    this.shift(full);
    return this.insert(0, t);
  }
  appendInterval(seconds: number): this {
    this.lastInsert = this.duration;
    this.duration += seconds;
    return this;
  }
  prependInterval(seconds: number): this {
    this.lastInsert = 0;
    this.shift(seconds);
    return this;
  }
  insertCallback(at: number, fn: () => void): this {
    this.lastInsert = at;
    this.items.push({ kind: "callback", sequencedPosition: at, sequencedEndPosition: at, fn });
    if (this.duration < at) this.duration = at;
    return this;
  }
  appendCallback(fn: () => void): this {
    return this.insertCallback(this.duration, fn);
  }

  private shift(by: number): void {
    this.duration += by;
    for (const s of this.items) {
      s.sequencedPosition += by;
      s.sequencedEndPosition += by;
    }
  }

  override kill(): void {
    super.kill();
    for (const s of this.items) if (!isCallback(s)) s.kill();
  }

  protected apply(prevPosition: number, prevLoops: number, newSteps: number, inverse: boolean, updating: boolean): void {
    let prevPos = prevPosition;
    let newPos = this.position;
    if (this.ease !== Ease.Linear) {
      prevPos = this.duration * evaluate(this.ease, prevPos, this.duration, this.overshoot, this.period, this.customEase);
      newPos = this.duration * evaluate(this.ease, newPos, this.duration, this.overshoot, this.period, this.customEase);
    }
    let prevInverse = this.hasLoops && this.loopType === LoopType.Yoyo && (prevPos < this.duration ? prevLoops % 2 !== 0 : prevLoops % 2 === 0);
    let to = 0;
    if (newSteps > 0 && updating) {
      // finish each loop passed through first
      let from = prevPos;
      for (let i = 0; i < newSteps; i++) {
        if (i > 0) from = to;
        else if (prevInverse) from = this.duration - from;
        to = prevInverse ? 0 : this.duration;
        this.cycle(from, to, prevInverse, updating);
        if (this.hasLoops && this.loopType === LoopType.Yoyo) prevInverse = !prevInverse;
      }
    }
    if (newSteps === 1 && this.isComplete) return;
    let from: number;
    if (newSteps > 0 && !this.isComplete) {
      from = inverse ? this.duration : 0;
      // a restarting loop puts its tweens back at their starts
      if (this.loopType === LoopType.Restart && to > 0) this.cycle(this.duration, 0, false, false);
    } else from = inverse ? this.duration - prevPos : prevPos;
    this.cycle(from, inverse ? this.duration - newPos : newPos, prevInverse, updating);
  }

  /** moves the children from timeline time `from` to `to` */
  private cycle(from: number, to: number, prevInverse: boolean, updating: boolean): void {
    if (to < from) {
      for (let i = this.items.length - 1; i >= 0; i--) {
        const s = this.items[i]!;
        if (s.sequencedEndPosition < to || s.sequencedPosition > from) continue;
        if (isCallback(s)) {
          if (updating && prevInverse) s.fn();
          continue;
        }
        if (!s.startedOnce) continue;
        s.gotoChild(Math.max(0, to - s.sequencedPosition));
      }
      return;
    }
    for (const s of this.items) {
      if (s.sequencedPosition > to || (s.sequencedPosition > 0 && s.sequencedEndPosition <= from) || (s.sequencedPosition <= 0 && s.sequencedEndPosition < from)) continue;
      if (isCallback(s)) {
        if (updating && !prevInverse) s.fn();
        continue;
      }
      let at = Math.max(0, to - s.sequencedPosition);
      if (to >= s.sequencedEndPosition && at < s.fullDuration) at = s.fullDuration;
      s.gotoChild(at);
    }
  }
}

/**
 * The clock every tween runs by: `update(dt)` lets time pass for the playing tweens (a frame's seconds; tests pass
 * their own). Tweens are added by `add` (the helpers in ./shortcuts do it) and dropped when they complete with
 * auto-kill or are killed.
 */
export class Motion {
  private tweens: Tween[] = [];
  private spare: Tween[] = [];
  /** seconds the clock has run, the game's time */
  time = 0;
  /** seconds the clock has run, real time */
  realTime = 0;

  /** Puts `t` on the clock, running on the `time` it says (TweenTime). */
  add<T extends Tween>(t: T, time: TweenTime): T {
    t.unscaled = time === "unscaled";
    this.tweens.push(t);
    return t;
  }

  /** a tween of `channel` of `target` to `end` over `duration` seconds on `time`, playing from the next update */
  to<T>(target: T, channel: Channel<T>, end: ArrayLike<number>, duration: number, time: TweenTime): Tweener<T> {
    return this.add(new Tweener(target, channel, end, duration), time);
  }

  /** an empty sequence on `time`, playing from the next update (put tweens made with `new Tweener` or `tween` in it) */
  sequence(time: TweenTime): Sequence {
    return this.add(new Sequence(), time);
  }

  /** whether any tween is playing (a frame is wanted) */
  get busy(): boolean {
    for (const t of this.tweens) if (t.isPlaying && !t.killed) return true;
    return false;
  }

  /** Lets `dt` seconds of the game's time pass (`unscaledDt` of real time, the same unless the time is scaled). */
  update(dt: number, unscaledDt = dt): void {
    this.time += dt;
    this.realTime += unscaledDt;
    // a callback may add tweens: they wait for the next update
    const list = this.tweens;
    this.tweens = this.spare;
    let keep = 0;
    for (let i = 0; i < list.length; i++) {
      const t = list[i]!;
      if (!t.update(t.unscaled ? unscaledDt : dt)) list[keep++] = t;
      else t.killed = true;
    }
    list.length = keep;
    for (const t of this.tweens) list.push(t);
    this.tweens.length = 0;
    this.spare = this.tweens;
    this.tweens = list;
  }

  /** puts every playing tween where it is `seconds` after it started (Tween.poseAt) */
  pose(seconds: number): void {
    for (const t of this.tweens) {
      t.poseAt(seconds);
      if (t.autoKill && t.isComplete) t.kill();
    }
  }

  /** kills the tweens of `target` (or with id `id`); `complete`: puts them at their ends first */
  kill(target: unknown, complete = false): void {
    for (const t of this.tweens) {
      if (t.target !== target && t.id !== target) continue;
      if (complete) t.complete();
      t.kill();
    }
  }

  /** the tweens playing on `target` (or with id `id`) */
  of(target: unknown): Tween[] {
    return this.tweens.filter((t) => !t.killed && (t.target === target || t.id === target));
  }
}

/** a tween not yet on a clock (to go in a sequence) */
export const tween = <T>(target: T, channel: Channel<T>, end: ArrayLike<number>, duration: number) => new Tweener(target, channel, end, duration);
