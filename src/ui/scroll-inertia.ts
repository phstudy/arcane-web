// A scroll rect's content moved as the engine's scroll rect moves it, along one axis:
// - dragged: it follows the pointer; past either end an elastic list goes on with a rubber band (the further past, the
//   less it follows: the engine's RubberDelta over the viewport's size), a clamped one stops at the end;
// - its velocity follows its movement each frame (eased towards the frame's movement over a tenth of a second);
// - let go: past an end an elastic list springs back to it (the engine's SmoothDamp, its elasticity the spring's time),
//   otherwise it keeps moving at its velocity, slowed to `decelerationRate` of it each second, and stops under one
//   canvas unit a second. A new press stops it.
// Offsets and velocities are in canvas units.
//
// Every list moves this way through the view canvas's pointer handling (screens/view-canvas.ts): a drag that moves a
// scroll rect (it says so: `scrolled`) keeps moving it by the same drag handler after the release, so what a screen
// does as its list moves still happens. The handler's movement is mapped back to the drag's (the same sign and scale
// as the drag that moved it).
import type { ScrollMotion, UiNode } from "./tree";

/** the engine's defaults for a scroll rect (elastic, inertia on, 0.135 of the speed kept each second) */
export const DEFAULT_SCROLL_MOTION: ScrollMotion = { inertia: true, decelerationRate: 0.135, elasticity: 0.1, movementType: 1, horizontal: true };

/** the scroll rect's movement types */
export const UNRESTRICTED = 0;
export const ELASTIC = 1;
export const CLAMPED = 2;

/** under this speed (canvas units a second) an axis stops */
export const STOP_SPEED = 1;
/** an elastic list this close to its end (canvas units) after springing back is at it */
const AT_END = 0.01;

/** The scroll rect's motion of a scroll view whose viewport is `viewport` (the component on it or its ancestors). */
export function scrollMotionOf(viewport: UiNode): ScrollMotion {
  for (let n: UiNode | null = viewport; n; n = n.parent) {
    for (const c of n.components) if (c.kind === "Other" && c.scroll) return c.scroll;
  }
  return DEFAULT_SCROLL_MOTION;
}

/** The velocity a dragged content takes on after a frame of `dt` seconds in which it moved `moved` units. */
export function dragVelocity(velocity: number, moved: number, dt: number): number {
  if (dt <= 0) return velocity;
  const t = Math.min(1, dt * 10); // the engine lerps with a clamped factor
  return velocity + (moved / dt - velocity) * t;
}

/** One frame of `dt` seconds of a released content: its new velocity and how far it moves (units). */
export function glide(velocity: number, rate: number, dt: number): { velocity: number; moved: number } {
  let v = velocity * Math.pow(rate, dt);
  if (Math.abs(v) < STOP_SPEED) v = 0;
  return { velocity: v, moved: v * dt };
}

/** How far a content dragged `over` units past its end goes past it, in a viewport `view` units long (the engine's rubber band). */
export function rubberDelta(over: number, view: number): number {
  if (view <= 0) return 0;
  return (1 - 1 / ((Math.abs(over) * 0.55) / view + 1)) * view * Math.sign(over);
}

/** The engine's critically damped spring towards `target` over `smoothTime` seconds: the new value and velocity. */
export function smoothDamp(current: number, target: number, velocity: number, smoothTime: number, dt: number): { value: number; velocity: number } {
  const time = Math.max(0.0001, smoothTime);
  const omega = 2 / time;
  const x = omega * dt;
  const exp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
  const change = current - target;
  const temp = (velocity + omega * change) * dt;
  let v = (velocity - omega * temp) * exp;
  let out = target + (change + temp) * exp;
  // it does not pass its target
  if (target - current > 0 === out > target) {
    out = target;
    v = dt > 0 ? (out - target) / dt : 0;
  }
  return { value: out, velocity: v };
}

/**
 * One axis of a scroll rect's content: where it is (`offset`, 0 at the start, `range` at the far end) and how it
 * moves; `place` puts the content where an offset says.
 */
export class ScrollAxis {
  offset = 0;
  range = 0;
  /** the viewport's length along the axis (canvas units): the rubber band's scale */
  viewSize = 0;
  velocity = 0;
  /** where the pointer has taken the content while dragged, before the rubber band (null: not dragged) */
  private raw: number | null = null;
  private prev = 0;
  /** dragged or still moving after a release: an elastic content may be past its ends */
  private free = false;

  constructor(
    readonly motion: ScrollMotion,
    private readonly place: (offset: number) => void = () => undefined,
  ) {}

  /** how far past an end it is (positive: past the far end; negative: before the start) */
  get past(): number {
    return this.offset < 0 ? this.offset : this.offset > this.range ? this.offset - this.range : 0;
  }

  private set(offset: number): boolean {
    const moved = offset !== this.offset;
    this.offset = offset;
    this.place(offset);
    return moved;
  }

  private clamp(offset: number): number {
    return Math.min(this.range, Math.max(0, offset));
  }

  /** a drag begins moving it: its velocity starts again from rest */
  beginDrag(): void {
    this.raw = this.offset;
    this.prev = this.offset;
    this.velocity = 0;
    this.free = true;
  }

  /** the drag moved the pointer `units` along the axis; whether the content moved */
  drag(units: number): boolean {
    if (this.raw === null) this.beginDrag();
    this.raw! += units;
    const raw = this.raw!;
    const type = this.motion.movementType;
    if (type === UNRESTRICTED) return this.set(raw);
    const inside = this.clamp(raw);
    if (type === CLAMPED) return this.set(inside);
    return this.set(inside + rubberDelta(raw - inside, this.viewSize));
  }

  /** a frame of `dt` seconds passed while dragged: the velocity follows its movement */
  sample(dt: number): void {
    this.velocity = dragVelocity(this.velocity, this.offset - this.prev, dt);
    this.prev = this.offset;
  }

  /** the drag let go (it moves on in `step`) */
  endDrag(): void {
    this.raw = null;
    if (!this.motion.inertia) this.velocity = 0;
  }

  /** a press: it stops (an elastic content past an end still springs back after the release) */
  stop(): void {
    this.velocity = 0;
  }

  /** whether it still moves after the release */
  get moving(): boolean {
    return this.raw === null && this.free && (this.velocity !== 0 || (this.motion.movementType === ELASTIC && this.past !== 0));
  }

  /** The offset after a frame of `dt` seconds after the release (the content is not placed: `moveBy` does that). */
  next(dt: number): number {
    let offset = this.offset;
    const past = this.past;
    if (this.motion.movementType === ELASTIC && past !== 0) {
      const s = smoothDamp(offset, offset - past, this.velocity, this.motion.elasticity, dt);
      offset = s.value;
      this.velocity = Math.abs(s.velocity) < STOP_SPEED ? 0 : s.velocity;
      const left = offset < 0 ? offset : offset > this.range ? offset - this.range : 0;
      if (Math.abs(left) < AT_END) offset -= left;
    } else if (this.motion.inertia) {
      const g = glide(this.velocity, this.motion.decelerationRate, dt);
      this.velocity = g.velocity;
      offset += g.moved;
    } else this.velocity = 0;
    if (this.motion.movementType === CLAMPED) offset = this.clamp(offset);
    return offset;
  }

  /** Moves the content by `units` after the release (as `next` said), past an end only while it may be. */
  moveBy(units: number): boolean {
    const offset = this.offset + units;
    const moved = this.set(this.free && this.motion.movementType !== CLAMPED ? offset : this.clamp(offset));
    if (!this.moving) this.settle();
    return moved;
  }

  /** At rest: within its range again. */
  settle(): void {
    this.free = false;
    this.velocity = 0;
    if (this.motion.movementType !== UNRESTRICTED) this.set(this.clamp(this.offset));
  }

  /** Moved by the code (not a drag): within the range. */
  to(offset: number): boolean {
    this.raw = null;
    this.free = false;
    this.velocity = 0;
    return this.set(this.clamp(offset));
  }

  /** The range changed (a new layout): a content at rest stays within it; one dragged or moving keeps its place. */
  setRange(range: number): void {
    this.range = range;
    if (!this.free) this.set(this.clamp(this.offset));
  }
}

/** What a scroll rect tells the drag moving it: its axis's motion, and how many screen pixels a canvas unit is. */
export interface ScrollTarget {
  readonly axis: ScrollAxis;
  /** the drag direction that moves it: "x" or "y" */
  readonly along: "x" | "y";
  readonly pixelsPerUnit: number;
}

/** the drag (or the glide after it) under way that scroll rects report their movement to */
interface DragContext {
  /** the scroll rects moved, with the drag movement that moves them (its axis, and the drag pixels one of their pixels takes) */
  moved: Map<ScrollTarget, DragLink>;
  /** the drag's movement this event (pixels) */
  dx: number;
  dy: number;
  /** "drag": the pointer moves them (rubber band past the ends); "glide": the release's movement */
  phase: "drag" | "glide";
}

/** which of the drag's axes moves a scroll rect, and how many drag pixels one of its pixels takes (sign and scale) */
interface DragLink {
  from: "x" | "y";
  k: number;
}

let current: DragContext | null = null;

/**
 * A scroll rect moved by a drag handler: by `pixels` (screen pixels along its axis, forward: further into its
 * content); whether it moved. Inside a drag the pointer drags it (rubber band past an elastic list's ends); inside the
 * glide after it, it takes the glide's movement; outside both (the code, a wheel) it moves within its range.
 */
export function scrollBy(target: ScrollTarget, pixels: number): boolean {
  const units = pixels / (target.pixelsPerUnit || 1);
  const ctx = current;
  if (!ctx) return target.axis.to(target.axis.offset + units);
  if (!ctx.moved.has(target)) {
    // the drag's axis along the list's own, else the other (a screen may move a list by either)
    const own = target.along === "y" ? ctx.dy : ctx.dx;
    const from = own !== 0 ? target.along : target.along === "y" ? "x" : "y";
    const d = from === "y" ? ctx.dy : ctx.dx;
    if (d === 0 || pixels === 0) return false;
    if (ctx.phase === "drag") target.axis.beginDrag();
    ctx.moved.set(target, { from, k: d / pixels });
  }
  return ctx.phase === "drag" ? target.axis.drag(units) : target.axis.moveBy(units);
}

/** Runs `fn` (a drag handler, given the drag's movement in pixels) noting the scroll rects it moves. */
function within(ctx: DragContext, fn: () => void): void {
  const before = current;
  current = ctx;
  try {
    fn();
  } finally {
    current = before;
  }
}

/**
 * A pointer's drag on the scroll rects it moves: the drag handler moves them (noted by `scrollBy`), frames sample
 * their velocity, and the release moves them on (`step`, each frame's movement in drag pixels, through the same
 * handler) until they rest. Used by the view canvas for every scroll rect a drag moves.
 */
export class DragInertia {
  /** the scroll rects the drag moved, each with the drag movement that moves it */
  readonly moved = new Map<ScrollTarget, DragLink>();
  /** the scroll rect the last release moved on (a press stops it; still past an end, it springs back after the next release) */
  private last: { target: ScrollTarget; link: DragLink } | null = null;

  /** a new press: the list moving stops; nothing moved yet */
  reset(): void {
    this.last?.target.axis.stop();
    this.moved.clear();
  }

  /** The drag handler `fn` runs for a pointer movement of (dx, dy) pixels. */
  drag(dx: number, dy: number, fn: () => void): void {
    within({ moved: this.moved, dx, dy, phase: "drag" }, fn);
  }

  /** a frame of `dt` seconds passed while dragging: the velocities follow the movement */
  frame(dt: number): void {
    for (const t of this.moved.keys()) t.axis.sample(dt);
  }

  /** the drag let go: the scroll rects it moved move on by themselves */
  release(): void {
    for (const t of this.moved.keys()) t.axis.endDrag();
    const first = [...this.moved][0];
    if (first) this.last = { target: first[0], link: first[1] };
    for (const t of this.moved.keys()) if (t !== this.last?.target && !t.axis.moving) t.axis.settle();
  }

  /** whether a list still moves after the release */
  get gliding(): boolean {
    return !!this.last && this.last.target.axis.moving;
  }

  /**
   * One frame of `dt` seconds after the release: the drag movement (pixels) that moves the list on, for `fn` (the
   * drag handler) to apply; null once it rests.
   */
  step(dt: number, fn: (dx: number, dy: number) => void): boolean {
    const l = this.last;
    if (!l || !l.target.axis.moving) {
      l?.target.axis.settle();
      return false;
    }
    const a = l.target.axis;
    const pixels = (a.next(dt) - a.offset) * (l.target.pixelsPerUnit || 1);
    const d = pixels * l.link.k;
    const dx = l.link.from === "x" ? d : 0;
    const dy = l.link.from === "y" ? d : 0;
    const ctx: DragContext = { moved: new Map([[l.target, l.link]]), dx, dy, phase: "glide" };
    const before = a.offset;
    if (pixels !== 0) within(ctx, () => fn(dx, dy));
    // the handler did not move it (or there was nothing to move): it rests where it is
    if (a.offset === before) a.moveBy(0);
    if (pixels !== 0 && a.offset === before) a.settle();
    return a.moving;
  }
}
