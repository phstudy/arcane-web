// The app's one motion clock: every view's tweens run on `motion`, which `tickMotion` advances by the time since its
// last tick. Screens draw on animation frames and tick it before drawing; several canvases drawing in one frame
// advance it once. A gap longer than a stalled frame (nothing drew: nothing moved) does not count, so tweens started
// after an idle while begin at their start. Tests replace `motionClock.now`. The clock runs on the game's time: at the
// game's time scale (motion/time-scale.ts), as the engine's scaled time does; tweens that run on real time (TweenTime
// "unscaled") take the step unscaled.
//
// Posed (test pages: a screenshot compared run to run): every tween is put where it is `seconds` after it started,
// particles and time-driven shaders as `seconds` after theirs, and the clock stops until released, so a picture
// catches the same phase of the spinners, pulses and scrolls every time.
import { Motion } from "./tween";
import { gameTime } from "./time-scale";

export const motion = new Motion();

/** seconds on a monotonic clock */
export const motionClock = { now: (): number => performance.now() / 1000 };

/** the game's time: `scaledAt` seconds at `realAt` on the monotonic clock, running at the game's time scale since */
let realAt = Number.NaN;
let scaledAt = 0;
let scale = gameTime.value;

/** the game's time at monotonic time `real` (the same as it, until the time scale first changes) */
function scaledTime(real: number): number {
  if (Number.isNaN(realAt)) {
    realAt = real;
    scaledAt = real;
  }
  return scaledAt + (real - realAt) * scale;
}

gameTime.onChange((s) => {
  const real = motionClock.now();
  scaledAt = scaledTime(real);
  realAt = real;
  scale = s;
});

/** the engine's longest frame step (its maximum delta time, a third of a second) */
export const ENGINE_MAX_STEP = 1 / 3;

/**
 * The time a frame moves things by, from the real seconds since the last one: as the engine counts a frame, at most its
 * longest step. A longer gap (a frame that took long, a pause in the drawing) moves by that much, never by nothing, so
 * tweens and sequences still end on a browser whose frames take longer (a loaded machine), only later. Every frame
 * loop takes its step from here.
 */
export const frameStep = (seconds: number): number => (seconds > 0 ? Math.min(seconds, ENGINE_MAX_STEP) : 0);
let last = Number.NaN;
/** NaN: running; else the seconds every animated thing is posed at */
let posed = Number.NaN;

/** Advances the motion clock to now (nothing while posed). */
export function tickMotion(): void {
  const now = motionClock.now();
  const gap = now - last;
  const dt = frameStep(gap);
  last = now;
  if (dt > 0 && Number.isNaN(posed)) motion.update(dt * scale, dt);
}

/** seconds on the clock time-driven drawing reads (shaders' time, particles), the game's time: fixed while posed */
export function motionNow(): number {
  return Number.isNaN(posed) ? scaledTime(motionClock.now()) : posed;
}

/** seconds on the real clock (time-driven drawing that ignores the game's time scale: _UnscaledTime): fixed while posed */
export function realNow(): number {
  return Number.isNaN(posed) ? motionClock.now() : posed;
}

/** seconds since `start` (a time `motionNow` gave) for something that runs by itself from then: `seconds` while posed */
export function motionSince(start: number, now = motionNow()): number {
  return Number.isNaN(posed) ? now - start : posed;
}

/** whether the clock is posed: time-driven things that advance by themselves (a model's animation) hold still */
export function isPosed(): boolean {
  return !Number.isNaN(posed);
}

const posers = new Set<(seconds: number) => void>();

/** `fn(seconds)` runs when the clock is posed, to put something that is not a tween (a model's animator) where it is
 *  `seconds` after it started; returns the call that stops it */
export function onPose(fn: (seconds: number) => void): () => void {
  posers.add(fn);
  return () => void posers.delete(fn);
}

/** Puts every tween where it is `seconds` after it started and stops the clock there (see the head comment). */
export function poseMotion(seconds: number): void {
  posed = seconds;
  motion.pose(seconds);
  for (const fn of posers) fn(seconds);
}

/** Lets the clock run again after `poseMotion`. */
export function releaseMotion(): void {
  posed = Number.NaN;
  last = Number.NaN;
}

declare global {
  interface Window {
    /** on pages opened with ?e2e: pose the motion clock for a screenshot (poseMotion) and release it */
    __arcaneMotion?: { pose(seconds: number): void; release(): void };
  }
}
if (typeof window !== "undefined" && typeof location !== "undefined" && new URLSearchParams(location.search).has("e2e"))
  window.__arcaneMotion = { pose: poseMotion, release: releaseMotion };
