// What moves on the expedition floor select (Unity space, seconds; three/expedition-floor-world.ts draws it): the
// camera rig the drag slides along the entrances and the tweens that move it (the opening zoom, a scroll back to a
// floor, the zoom into a picked floor), the floor the rig is at, and the seeker that flies from one entrance to the
// next when a floor unlocks, lighting the new entrance from where it lands.
import type { Vec3 } from "../unity/skeleton";
import { DEFAULT_EASE, evaluate } from "./ease";

const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
const clamp01 = (k: number) => Math.min(1, Math.max(0, k));
const len = (v: Vec3) => Math.hypot(v[0], v[1], v[2]);

/** the engine's spherical interpolation of two vectors: the direction turns along the arc, the length is lerped */
export function slerp3(a: Vec3, b: Vec3, t: number): Vec3 {
  const k = clamp01(t);
  const la = len(a);
  const lb = len(b);
  if (la < 1e-6 || lb < 1e-6) return [lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)];
  const ua: Vec3 = [a[0] / la, a[1] / la, a[2] / la];
  const ub: Vec3 = [b[0] / lb, b[1] / lb, b[2] / lb];
  const dot = Math.min(1, Math.max(-1, ua[0] * ub[0] + ua[1] * ub[1] + ua[2] * ub[2]));
  const angle = Math.acos(dot) * k;
  // the part of b perpendicular to a, as the turn's second axis
  let rel: Vec3 = [ub[0] - ua[0] * dot, ub[1] - ua[1] * dot, ub[2] - ua[2] * dot];
  const lr = len(rel);
  const l = lerp(la, lb, k);
  if (lr < 1e-6) return [lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)];
  rel = [rel[0] / lr, rel[1] / lr, rel[2] / lr];
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return [(ua[0] * c + rel[0] * s) * l, (ua[1] * c + rel[1] * s) * l, (ua[2] * c + rel[2] * s) * l];
}

/** The floor whose entrance is nearest the rig along x (the first of equals). */
export function nearestFloor(entranceX: readonly number[], x: number): number {
  let best = 0;
  let dist = Infinity;
  entranceX.forEach((ex, i) => {
    const d = Math.abs(ex - x);
    if (d < dist) {
      dist = d;
      best = i;
    }
  });
  return best;
}

interface RigTween {
  from: Vec3;
  to: Vec3;
  duration: number;
  time: number;
  /** a call at a time into the tween (at most its end) */
  call?: { at: number; fn: () => void; done?: boolean };
  /** the drag works again once it ends */
  unlocksDrag: boolean;
  /** seconds it waits (where it starts) before it moves */
  delay?: number;
  /** the tween that starts when it ends */
  next?: RigTween;
}

/** The camera rig: dragged within the entrances' range, moved by tweens (the drag waits while one runs). */
export class FloorRig {
  position: Vec3 = [0, 0, 0];
  private min: Vec3 = [0, 0, 0];
  private max: Vec3 = [0, 0, 0];
  private canDrag = false;
  private tween: RigTween | null = null;

  constructor(
    private readonly axes: { x: boolean; z: boolean; sensitivity: number },
  ) {}

  configure(min: Vec3, max: Vec3, initial: Vec3): void {
    this.min = min;
    this.max = max;
    this.position = [...initial];
  }

  get dragging(): boolean {
    return this.canDrag;
  }

  /** a drag of (dx right, dy up) screen pixels: the rig slides by the sensitivity, kept in range */
  drag(dx: number, dy: number): void {
    if (!this.canDrag) return;
    const k = this.axes.sensitivity;
    const x = this.axes.x ? Math.min(this.max[0], Math.max(this.min[0], this.position[0] + k * dx)) : this.position[0];
    const z = this.axes.z ? Math.min(this.max[2], Math.max(this.min[2], this.position[2] + k * dy)) : this.position[2];
    this.position = [x, this.position[1], z];
  }

  /** the opening: the rig comes from `offset` away to where it stands */
  zoomIn(offset: Vec3, duration: number, then: () => void): void {
    const to = this.position;
    this.start({ from: [to[0] + offset[0], to[1] + offset[1], to[2] + offset[2]], to, duration, time: 0, call: { at: duration, fn: then }, unlocksDrag: true });
  }

  /**
   * The expedition's first visit: the rig zooms in from `offset` away onto the last floor (`last`) over `zoom`
   * seconds, holds, and goes back to the first floor (`first`) over `back` seconds; the drag works from then.
   */
  firstTimeIntro(first: Vec3, last: Vec3, offset: Vec3, zoom: number, hold: number, back: number, then: () => void): void {
    const goBack: RigTween = { from: [...last], to: [...first], duration: back, time: 0, delay: hold, call: { at: back, fn: then }, unlocksDrag: true };
    this.start({ from: [last[0] + offset[0], last[1] + offset[1], last[2] + offset[2]], to: [...last], duration: zoom, time: 0, unlocksDrag: false, next: goBack });
  }

  /**
   * moves to `to` over `duration`; `call` runs `at` seconds in; `unlocksDrag`: the drag works again at its end. A move
   * asked while another runs takes over from where the rig is (the other one and its call are dropped), as the
   * game's floor select does: a pick or a scroll back is never refused because the camera still moves.
   */
  moveTo(to: Vec3, duration: number, unlocksDrag: boolean, call?: { at: number; fn: () => void }): void {
    this.start({ from: [...this.position], to, duration, time: 0, ...(call ? { call } : {}), unlocksDrag });
  }

  /** sets the place at once (no tween) */
  set(to: Vec3): void {
    this.tween = null;
    this.position = [...to];
  }

  private start(t: RigTween): void {
    this.canDrag = false;
    this.tween = t;
    this.position = [...t.from];
  }

  update(dt: number): void {
    const t = this.tween;
    if (!t) return;
    if (t.delay && t.delay > 0) {
      t.delay -= dt;
      if (t.delay > 0) return;
      dt = -t.delay;
    }
    t.time = Math.min(t.duration, t.time + dt);
    const k = t.duration > 0 ? evaluate(DEFAULT_EASE, t.time, t.duration) : 1;
    this.position = [lerp(t.from[0], t.to[0], k), lerp(t.from[1], t.to[1], k), lerp(t.from[2], t.to[2], k)];
    if (t.call && !t.call.done && t.time >= Math.min(t.call.at, t.duration)) {
      t.call.done = true;
      t.call.fn();
    }
    if (t.time >= t.duration) {
      this.tween = null;
      if (t.next) this.start(t.next);
      else if (t.unlocksDrag) this.canDrag = true;
    }
  }
}

/** a reveal's state for an entrance: how far its glow has spread and from where (Unity space) */
export interface Emission {
  distance: number;
  origin: Vec3;
}

/** the glow of a dark entrance (no spread, from far below) and of a lit part (spread from the part) */
export const DARK: Emission = { distance: -5, origin: [0, -999, 0] };
export const LIT_DISTANCE = 1.1;

export interface SeekerSettings {
  speed: number;
  swirl: number;
  maxEmission: number;
}

/** what a frame of the seeker asks of the entrance it flies to */
export interface SeekerFrame {
  /** the glow to show (null: unchanged) */
  emission: Emission | null;
  /** switch on the entrance's unlocked-only objects */
  showUnlocked: boolean;
  /** the burst at the seeker shows */
  burst: boolean;
}

/**
 * The seeker's flight: each frame the trail turns towards the landing point along the arc (a third of the speed's
 * share of the way), the seeker's body closes in on it, the speed grows by a tenth per frame; once landed the glow
 * spreads from it (faster, four times the speed's share each frame), the unlocked objects showing past half of the
 * full spread and the burst ending at the full spread.
 */
export class SeekerFlight {
  trail: Vec3;
  body: Vec3;
  /** the swirl the body turns to (degrees on each axis), drawn anew at each flight */
  turn = 0;
  private emission: number = DARK.distance;
  private flying = false;
  private lighting = false;
  private maxSpeed: number;
  private end: Vec3 = [0, 0, 0];
  private landed: (() => void) | null = null;

  constructor(
    private readonly s: SeekerSettings,
    rest: Vec3,
    private readonly random: () => number = Math.random,
  ) {
    this.trail = [...rest];
    this.body = [...rest];
    this.maxSpeed = s.speed;
  }

  get busy(): boolean {
    return this.flying || this.lighting;
  }

  /** flies from `from` to `to`; `landed` runs on landing */
  fly(from: Vec3, to: Vec3, landed: () => void): void {
    this.emission = DARK.distance;
    this.trail = [...from];
    this.body = [...from];
    this.end = [...to];
    this.flying = true;
    this.lighting = false;
    this.maxSpeed = this.s.speed;
    this.turn = (this.random() * 2 - 1) * this.s.swirl;
    this.landed = landed;
  }

  update(dt: number): SeekerFrame {
    const out: SeekerFrame = { emission: null, showUnlocked: false, burst: false };
    if (this.flying) {
      out.emission = { distance: this.emission, origin: [...this.trail] };
      const k = clamp01(dt * this.maxSpeed);
      this.body = [lerp(this.body[0], this.end[0], k), lerp(this.body[1], this.end[1], k), lerp(this.body[2], this.end[2], k)];
      this.trail = slerp3(this.trail, this.end, (dt * this.maxSpeed) / 3);
      const d = Math.hypot(this.body[0] - this.end[0], this.body[1] - this.end[1], this.body[2] - this.end[2]);
      if (d <= 1e-4) {
        this.emission = lerp(this.emission, this.s.maxEmission, dt * this.maxSpeed * 3);
        this.lighting = true;
        this.body = [...this.end];
        this.trail = [...this.end];
        this.flying = false;
        this.maxSpeed = this.s.speed;
        this.turn = (this.random() * 2 - 1) * this.s.swirl;
        const f = this.landed;
        this.landed = null;
        f?.();
      }
      this.maxSpeed += 0.1;
    }
    if (this.lighting) {
      out.burst = true;
      this.emission = lerp(this.emission, this.s.maxEmission, dt * this.maxSpeed * 4);
      out.emission = { distance: this.emission, origin: [...this.trail] };
      if (this.emission >= this.s.maxEmission * 0.5) out.showUnlocked = true;
      if (this.emission >= this.s.maxEmission - 0.001) {
        this.lighting = false;
        out.burst = false;
      }
    }
    return out;
  }
}
