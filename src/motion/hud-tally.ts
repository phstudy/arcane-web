// A currency header item's count changing (the header's item component): its label counts from the old count to the
// new one, out circ, over log base 200 of the change in seconds (at least 0.1 s), and while it counts the label plays
// the item's own reaction from the prefab's tween parameters: a rise squashes and stretches it (x and y out of phase),
// a drop punches it sideways. A reaction plays only when the count takes longer than it; a new one rewinds the other.
import type { UiNode, UiOf } from "../ui/tree";
import { motion as appMotion } from "./clock";
import { Ease, evaluate } from "./ease";
import { type Motion, Sequence, tween, Tween } from "./tween";
import { localPosition, punch, scale } from "./ui";

/** the base of the count's duration: log base 200 of the change, in seconds */
const DURATION_LOG_BASE = 200;
const MIN_DURATION_S = 0.1;

/** the item component's reaction timings (its "_tweenParams") */
export interface TallyParams {
  idle: number;
  scaleS: number;
  scaleX: number;
  scaleY: number;
  yPhase: number;
  punchS: number;
  punchVibrato: number;
  punch: [number, number];
}

/** The reaction timings an item component carries (its number fields), or null for a component without them. */
export function tallyParams(c: UiOf<"Other"> | undefined): TallyParams | null {
  const n = c?.numberRefs;
  const p = (k: string) => n?.[`_tweenParams.${k}`];
  if (!n || p("IncreaseScaleDuration") === undefined) return null;
  return {
    idle: p("IncreaseIdleDuration") ?? 0,
    scaleS: p("IncreaseScaleDuration") ?? 0,
    scaleX: p("IncreaseScaleXMagnitude") ?? 1,
    scaleY: p("IncreaseScaleYMagnitude") ?? 1,
    yPhase: p("IncreaseScaleYPhaseOffset") ?? 0,
    punchS: p("DecreasePunchDuration") ?? 0,
    punchVibrato: p("DecreasePunchVibrato") ?? 10,
    punch: [p("DecreasePunch.x") ?? 0, p("DecreasePunch.y") ?? 0],
  };
}

/** seconds a count takes to go from `from` to `to` */
export function tallySeconds(from: number, to: number): number {
  const change = Math.abs(to - from);
  return Math.max(MIN_DURATION_S, change > 0 ? Math.log(change) / Math.log(DURATION_LOG_BASE) : 0);
}

/** the count `share` (0..1, already eased) of the way from `from` to `to`, as the label shows it (whole steps toward the end) */
export function tallyValue(from: number, to: number, share: number): number {
  if (share <= 0) return from;
  if (share >= 1) return to;
  return from + Math.trunc((to - from) * share);
}

const scaleAxis = (label: UiNode, axis: 0 | 1, end: number, seconds: number) => {
  const t = tween(label, scale, [end, end], seconds);
  t.axis = axis;
  return t;
};

/** the rise's reaction: x and y back to 1, then out to their magnitudes and back, y a little behind, then a rest */
export function riseSequence(label: UiNode, p: TallyParams): Sequence {
  const half = p.scaleS * 0.5;
  return new Sequence()
    .setAutoKill(false)
    .append(scaleAxis(label, 0, 1, 0))
    .append(scaleAxis(label, 1, 1, 0))
    .append(scaleAxis(label, 0, p.scaleX, half))
    .append(scaleAxis(label, 1, p.scaleY, half + p.yPhase))
    .append(scaleAxis(label, 0, 1, p.scaleS))
    .append(scaleAxis(label, 1, 1, p.scaleS + p.yPhase))
    .append(scaleAxis(label, 0, 1, p.idle))
    .append(scaleAxis(label, 1, 1, p.idle - p.yPhase))
    .pause();
}

/** the drop's reaction: a punch of the label's position */
export function dropSequence(label: UiNode, p: TallyParams): Sequence {
  return new Sequence().setAutoKill(false).append(punch(label, localPosition, p.punch, p.punchS, p.punchVibrato, 1)).pause();
}

/** The count running on a label: `show` puts each step's count on it. */
class CountTween extends Tween {
  from = 0;
  to = 0;
  constructor(private readonly show: (count: number) => void) {
    super();
    this.setEase(Ease.Linear).setAutoKill(false);
  }
  protected apply(): void {
    const share = evaluate(Ease.OutCirc, this.position, this.duration);
    this.show(tallyValue(this.from, this.to, share));
  }
}

/** One header item's count: `set` shows a new count, counting to it from the one shown (the first is shown at once). */
export class HudTally {
  private readonly count: CountTween;
  private readonly rise: Sequence | null;
  private readonly drop: Sequence | null;
  private shown: number | null = null;

  constructor(
    label: UiNode,
    private readonly show: (count: number) => void,
    params: TallyParams | null,
    clock: Motion = appMotion,
  ) {
    this.count = clock.add(new CountTween(show).pause(), "scaled");
    this.rise = params ? clock.add(riseSequence(label, params), "scaled") : null;
    this.drop = params ? clock.add(dropSequence(label, params), "scaled") : null;
  }

  set(count: number): void {
    const from = this.shown;
    this.shown = count;
    if (from === null || from === count) {
      if (!this.count.isPlaying) this.show(count);
      return;
    }
    const c = this.count;
    c.from = c.isPlaying ? tallyValue(c.from, c.to, evaluate(Ease.OutCirc, c.position, c.duration)) : from;
    this.run(from, count, tallySeconds(c.from, count));
  }

  /** Counts from `from` to `count` over `seconds` now (a view that sets its own count time), with the reaction. */
  countBetween(from: number, count: number, seconds: number): void {
    this.shown = count;
    this.count.from = from;
    this.run(from, count, seconds);
  }

  private run(from: number, count: number, seconds: number): void {
    const c = this.count;
    c.to = count;
    c.duration = seconds;
    c.restart();
    const [play, other] = count > from ? [this.rise, this.drop] : [this.drop, this.rise];
    if (play && c.duration > play.duration && (!play.isPlaying || play.isComplete)) play.restart();
    if (other?.isPlaying) other.goto(0, false);
  }

  /** the count and the reactions (a screen draws while they play) */
  get tweens(): Tween[] {
    return [this.count, ...(this.rise ? [this.rise] : []), ...(this.drop ? [this.drop] : [])];
  }

  dispose(): void {
    this.count.kill();
    this.rise?.kill();
    this.drop?.kill();
  }
}
