// The app-wide gradient shimmer that animated-gradient graphics (store and offer backgrounds, buttons) share: one
// clock for all of them. It sweeps, then rests: the gradient runs across each graphic (its offset from -1 to 1) over
// a third of a second with its start and end colours, runs across again with the two colours swapped, and then rests
// for 3 s, when the graphics draw with their own material; and so on, starting with a sweep.

/** seconds of one sweep, of the rest between the pairs of sweeps */
const SWEEP_S = 0.325;
const REST_S = 3;
const PERIOD_S = 2 * SWEEP_S + REST_S;

/** 0: resting (the graphic's own material), 1: sweeping with its colours, 2: sweeping with its colours swapped */
export type ShimmerMode = 0 | 1 | 2;

/** The shimmer `seconds` after it began: its mode, and where the gradient is (-1 → 1 across a sweep; 0 at rest). */
export function gradientShimmer(seconds: number, out: { mode: ShimmerMode; offset: number }): { mode: ShimmerMode; offset: number } {
  let t = seconds % PERIOD_S;
  if (t < 0) t += PERIOD_S;
  if (t >= 2 * SWEEP_S) {
    out.mode = 0;
    out.offset = 0;
  } else {
    out.mode = t < SWEEP_S ? 1 : 2;
    out.offset = -1 + (2 * (t % SWEEP_S)) / SWEEP_S;
  }
  return out;
}
