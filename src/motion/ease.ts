// The tween engine's ease curves: the ease ids the content's tween data names (its Ease enum, in its order) and the
// value 0..1 each gives `time` seconds into `duration`. The standard curves are Robert Penner's easing equations (BSD
// licence); the flash eases, the zero-duration ease and a keyed curve ease are the tween engine's own extras.
import type { Curve } from "../content/particles";
import { evalCurve } from "../three/particles";

/** the ease ids, as the content's tween data stores them */
export const Ease = {
  Unset: 0,
  Linear: 1,
  InSine: 2,
  OutSine: 3,
  InOutSine: 4,
  InQuad: 5,
  OutQuad: 6,
  InOutQuad: 7,
  InCubic: 8,
  OutCubic: 9,
  InOutCubic: 10,
  InQuart: 11,
  OutQuart: 12,
  InOutQuart: 13,
  InQuint: 14,
  OutQuint: 15,
  InOutQuint: 16,
  InExpo: 17,
  OutExpo: 18,
  InOutExpo: 19,
  InCirc: 20,
  OutCirc: 21,
  InOutCirc: 22,
  InElastic: 23,
  OutElastic: 24,
  InOutElastic: 25,
  InBack: 26,
  OutBack: 27,
  InOutBack: 28,
  InBounce: 29,
  OutBounce: 30,
  InOutBounce: 31,
  Flash: 32,
  InFlash: 33,
  OutFlash: 34,
  InOutFlash: 35,
  /** a tween of no duration: at its end at once */
  Zero: 36,
  /** the tween's own curve (an animation curve, or a function) */
  Custom: 37,
} as const;
export type EaseId = (typeof Ease)[keyof typeof Ease];

// The tween engine's defaults for a tween that sets none: the app package's tween settings' (useTweenDefaults), else
// the engine's own (OutQuad, 1.70158, 0). Read where a tween is made, so settings taken later reach later tweens.
/** the default ease */
export let DEFAULT_EASE: EaseId = Ease.OutQuad;
/** the default overshoot (back eases) / amplitude (elastic eases) */
export let DEFAULT_OVERSHOOT = 1.70158;
/** the default period (elastic eases) */
export let DEFAULT_PERIOD = 0;

/** Takes the tween settings' defaults (the app package's settings asset). */
export function useTweenDefaults(d: { ease: number; overshoot: number; period: number }): void {
  if (d.ease > Ease.Unset && d.ease < Ease.Custom) DEFAULT_EASE = d.ease as EaseId;
  DEFAULT_OVERSHOOT = d.overshoot;
  DEFAULT_PERIOD = d.period;
}

/** The tween settings in the app package, when it is imported: their default ease, overshoot and period. */
export async function loadTweenDefaults(assets: { hasPlayerData(): Promise<boolean>; playerObject(path: string): Promise<Record<string, unknown>> }): Promise<void> {
  if (!(await assets.hasPlayerData())) return;
  const s = await assets.playerObject("dotweensettings");
  useTweenDefaults({ ease: Number(s.defaultEaseType), overshoot: Number(s.defaultEaseOvershootOrAmplitude), period: Number(s.defaultEasePeriod) });
}

/** a custom ease: the value at `time` of `duration` */
export type EaseFn = (time: number, duration: number, overshootOrAmplitude: number, period: number) => number;

const HALF_PI = Math.PI / 2;
const TWO_PI = Math.PI * 2;

function bounceOut(time: number, duration: number): number {
  let t = time / duration;
  if (t < 1 / 2.75) return 7.5625 * t * t;
  if (t < 2 / 2.75) return 7.5625 * (t -= 1.5 / 2.75) * t + 0.75;
  if (t < 2.5 / 2.75) return 7.5625 * (t -= 2.25 / 2.75) * t + 0.9375;
  return 7.5625 * (t -= 2.625 / 2.75) * t + 0.984375;
}
const bounceIn = (time: number, duration: number) => 1 - bounceOut(duration - time, duration);

/** the elastic curves' shift: a quarter period, or the arc for an amplitude above 1 */
const elasticShift = (amplitude: number, period: number) => (amplitude < 1 ? period / 4 : (period / TWO_PI) * Math.asin(1 / amplitude));

/**
 * The flash eases: `overshoot` flashes (back and forth steps) over the duration, each eased by `shape` (0 linear,
 * 1 in, 2 out, 3 in-out); `period` weighs them: above 0 they fade towards the end, below 0 they grow.
 */
function flash(shape: 0 | 1 | 2 | 3, time: number, duration: number, overshoot: number, period: number): number {
  let step = Math.ceil((time / duration) * overshoot);
  const stepDuration = duration / overshoot;
  time -= stepDuration * (step - 1);
  const dir = step % 2 !== 0 ? 1 : -1;
  if (dir < 0) time -= stepDuration;
  time *= dir;
  let res: number;
  if (shape === 0) res = time / stepDuration;
  else if (shape === 1) res = (time / stepDuration) ** 2;
  else if (shape === 2) {
    const t = time / stepDuration;
    res = -t * (t - 2);
  } else {
    let t = time / (stepDuration * 0.5);
    res = t < 1 ? 0.5 * t * t : -0.5 * (--t * (t - 2) - 1);
  }
  // the step weighting
  let eased = 0;
  let decimals = 0;
  if (dir > 0 && Math.trunc(overshoot) % 2 === 0) step++;
  else if (dir < 0 && Math.trunc(overshoot) % 2 !== 0) step++;
  if (period > 0) {
    const whole = Math.trunc(overshoot);
    decimals = overshoot - whole;
    if (whole % 2 > 0) decimals = 1 - decimals;
    decimals = (decimals * step) / overshoot;
    eased = (res * (overshoot - step)) / overshoot;
  } else if (period < 0) {
    period = -period;
    eased = (res * step) / overshoot;
  }
  res += (eased - res) * period + decimals;
  return res > 1 ? 1 : res;
}

/** The ease's value (0 at the start, 1 at the end; elastic and back eases go past them) `time` seconds into `duration`. */
export function evaluate(ease: number, time: number, duration: number, overshoot = DEFAULT_OVERSHOOT, period = DEFAULT_PERIOD, custom?: EaseFn): number {
  let t = time;
  const a = overshoot;
  switch (ease) {
    case Ease.Linear:
      return t / duration;
    case Ease.InSine:
      return -Math.cos((t / duration) * HALF_PI) + 1;
    case Ease.OutSine:
      return Math.sin((t / duration) * HALF_PI);
    case Ease.InOutSine:
      return -0.5 * (Math.cos((Math.PI * t) / duration) - 1);
    case Ease.InQuad:
      return (t /= duration) * t;
    case Ease.InOutQuad:
      if ((t /= duration * 0.5) < 1) return 0.5 * t * t;
      return -0.5 * (--t * (t - 2) - 1);
    case Ease.InCubic:
      return (t /= duration) * t * t;
    case Ease.OutCubic:
      return (t = t / duration - 1) * t * t + 1;
    case Ease.InOutCubic:
      if ((t /= duration * 0.5) < 1) return 0.5 * t * t * t;
      return 0.5 * ((t -= 2) * t * t + 2);
    case Ease.InQuart:
      return (t /= duration) * t * t * t;
    case Ease.OutQuart:
      return -((t = t / duration - 1) * t * t * t - 1);
    case Ease.InOutQuart:
      if ((t /= duration * 0.5) < 1) return 0.5 * t * t * t * t;
      return -0.5 * ((t -= 2) * t * t * t - 2);
    case Ease.InQuint:
      return (t /= duration) * t * t * t * t;
    case Ease.OutQuint:
      return (t = t / duration - 1) * t * t * t * t + 1;
    case Ease.InOutQuint:
      if ((t /= duration * 0.5) < 1) return 0.5 * t * t * t * t * t;
      return 0.5 * ((t -= 2) * t * t * t * t + 2);
    case Ease.InExpo:
      return t === 0 ? 0 : 2 ** (10 * (t / duration - 1));
    case Ease.OutExpo:
      return t === duration ? 1 : -(2 ** ((-10 * t) / duration)) + 1;
    case Ease.InOutExpo:
      if (t === 0) return 0;
      if (t === duration) return 1;
      if ((t /= duration * 0.5) < 1) return 0.5 * 2 ** (10 * (t - 1));
      return 0.5 * (-(2 ** (-10 * --t)) + 2);
    case Ease.InCirc:
      return -(Math.sqrt(1 - (t /= duration) * t) - 1);
    case Ease.OutCirc:
      return Math.sqrt(1 - (t = t / duration - 1) * t);
    case Ease.InOutCirc:
      if ((t /= duration * 0.5) < 1) return -0.5 * (Math.sqrt(1 - t * t) - 1);
      return 0.5 * (Math.sqrt(1 - (t -= 2) * t) + 1);
    case Ease.InElastic: {
      if (t === 0) return 0;
      if ((t /= duration) === 1) return 1;
      const p = period || duration * 0.3;
      const s = elasticShift(a, p);
      return -(Math.max(1, a) * 2 ** (10 * (t -= 1)) * Math.sin(((t * duration - s) * TWO_PI) / p));
    }
    case Ease.OutElastic: {
      if (t === 0) return 0;
      if ((t /= duration) === 1) return 1;
      const p = period || duration * 0.3;
      const s = elasticShift(a, p);
      return Math.max(1, a) * 2 ** (-10 * t) * Math.sin(((t * duration - s) * TWO_PI) / p) + 1;
    }
    case Ease.InOutElastic: {
      if (t === 0) return 0;
      if ((t /= duration * 0.5) === 2) return 1;
      const p = period || duration * (0.3 * 1.5);
      const s = elasticShift(a, p);
      const amp = Math.max(1, a);
      if (t < 1) return -0.5 * (amp * 2 ** (10 * (t -= 1)) * Math.sin(((t * duration - s) * TWO_PI) / p));
      return amp * 2 ** (-10 * (t -= 1)) * Math.sin(((t * duration - s) * TWO_PI) / p) * 0.5 + 1;
    }
    case Ease.InBack:
      return (t /= duration) * t * ((a + 1) * t - a);
    case Ease.OutBack:
      return (t = t / duration - 1) * t * ((a + 1) * t + a) + 1;
    case Ease.InOutBack: {
      const s = a * 1.525;
      if ((t /= duration * 0.5) < 1) return 0.5 * (t * t * ((s + 1) * t - s));
      return 0.5 * ((t -= 2) * t * ((s + 1) * t + s) + 2);
    }
    case Ease.InBounce:
      return bounceIn(t, duration);
    case Ease.OutBounce:
      return bounceOut(t, duration);
    case Ease.InOutBounce:
      return t < duration * 0.5 ? bounceIn(t * 2, duration) * 0.5 : bounceOut(t * 2 - duration, duration) * 0.5 + 0.5;
    case Ease.Flash:
      return flash(0, t, duration, a, period);
    case Ease.InFlash:
      return flash(1, t, duration, a, period);
    case Ease.OutFlash:
      return flash(2, t, duration, a, period);
    case Ease.InOutFlash:
      return flash(3, t, duration, a, period);
    case Ease.Zero:
      return 1;
    case Ease.Custom:
      if (custom) return custom(t, duration, a, period);
      return -(t /= duration) * (t - 2);
    default:
      // unset, and out quad itself: the default ease
      return -(t /= duration) * (t - 2);
  }
}

/** A keyed animation curve as an ease: the curve over its own length, stretched over the tween's duration. */
export function curveEase(curve: Curve): EaseFn {
  const length = curve.length >= 4 ? curve[curve.length - 4]! : 0;
  return (time, duration) => evalCurve(curve, (time / duration) * length);
}
