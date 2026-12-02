// The promotion celebration's new star, as its view sets it up with its data: hidden at once at its start scale, shown
// after the view's star delay and grown to its end scale over the view's star duration with the view's star ease.
// The timings are the view's own fields.
import type { UiNode } from "../ui/tree";
import { Sequence, tween } from "./tween";
import { scale } from "./ui";

/** the view's star fields */
export interface StarTiming {
  delay: number;
  duration: number;
  startScale: number;
  endScale: number;
  ease: number;
}

/** the view component's star fields, null when it has none */
export function starTiming(view: UiNode): StarTiming | null {
  const n = view.components.find((c) => c.numberRefs?.["_serializedFields.StarTweenDelay"] !== undefined)?.numberRefs;
  if (!n) return null;
  const f = (k: string, d = 0) => n[`_serializedFields.${k}`] ?? d;
  return { delay: f("StarTweenDelay"), duration: f("StarTweenDuration"), startScale: f("StarTweenStartScale", 1), endScale: f("StarTweenEndScale", 1), ease: f("StarTweenEase", 0) };
}

/** The new star's sequence: `show` switches the star on or off. */
export function newStarSequence(star: UiNode, t: StarTiming, show: (on: boolean) => void): Sequence {
  return new Sequence()
    .insertCallback(0, () => show(false))
    .insert(0, tween(star, scale, [t.startScale, t.startScale], 0))
    .insertCallback(t.delay, () => show(true))
    .insert(t.delay, tween(star, scale, [t.endScale, t.endScale], t.duration).setEase(t.ease));
}
