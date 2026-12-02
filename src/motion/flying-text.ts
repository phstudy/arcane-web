// The battle's flying texts (damage, heal, crit numbers, effect texts): the sequence the original builds for each
// animation type, and how fast each type rises. A flying text's label and header fade in while its tween root grows from
// a fifth of its scale with an overshoot, hold, then fade out while shrinking; a crit punches its scale first.
import type { UiNode } from "../ui/tree";
import { Ease } from "./ease";
import { Sequence, tween } from "./tween";
import { alpha, scale } from "./ui";

/** the animation types (the battle names them by these numbers) */
export const FlyingAnim = { Text: 0, Damage: 1, CritDamage: 2, StrongDamage: 3, WeakDamage: 4, Proc: 5 } as const;
export type FlyingAnimId = (typeof FlyingAnim)[keyof typeof FlyingAnim];

/** the flying text's own scale fields: every type's scale, the crit's punch */
export interface FlyingScales {
  general: number;
  damage: number;
  crit: number;
  critPunch: number;
  proc: number;
}

/** screen pixels a second each type rises (a type not listed stays) */
export const FLYING_RISE: Readonly<Partial<Record<FlyingAnimId, number>>> = { 1: 65, 2: 40, 3: 65, 4: 65 };

/** grow-in seconds (and the start scale's share), when the fade out starts by type, its seconds and the end scale's share */
const IN_S = 0.2;
const START_SHARE = 0.2;
const OUT_AT_S: Record<FlyingAnimId, number> = { 0: 0.7, 1: 0.9, 2: 1.6, 3: 0.9, 4: 0.9, 5: 0.7 };
const OUT_S = 0.3;
const END_SHARE = 0.7;
/** the crit's punch: up to the punch scale, then back to its scale, each over this long */
const PUNCH_S = 0.1;

const scaleOf = (anim: FlyingAnimId, s: FlyingScales): number =>
  anim === FlyingAnim.Text ? s.general : anim === FlyingAnim.CritDamage ? s.crit : anim === FlyingAnim.Proc ? s.proc : s.damage;

/**
 * The sequence of an animation type over a flying text's label, header and tween root: at once both labels hidden and
 * the root at a fifth of the type's scale; both fade in over 0.2 s (out cubic) while the root grows to the scale (out
 * back; a crit instead punches to the punch scale over 0.1 s and back over 0.1 s, out cubic); from the type's fade time
 * (0.7 s text and proc, 0.9 s damage, 1.6 s crit) both fade out linearly over 0.3 s while the root shrinks to 0.7 of the
 * scale (in cubic). Kept and paused: restart it to show a text.
 */
export function flyingTextSequence(anim: FlyingAnimId, label: UiNode, header: UiNode, root: UiNode, scales: FlyingScales): Sequence {
  const s = scaleOf(anim, scales);
  const out = OUT_AT_S[anim];
  const seq = new Sequence()
    .setAutoKill(false)
    .insert(0, tween(label, alpha, [0], 0))
    .insert(0, tween(header, alpha, [0], 0))
    .insert(0, tween(root, scale, [s * START_SHARE, s * START_SHARE], 0))
    .insert(0, tween(label, alpha, [1], IN_S).setEase(Ease.OutCubic))
    .insert(0, tween(header, alpha, [1], IN_S).setEase(Ease.OutCubic));
  if (anim === FlyingAnim.CritDamage) {
    seq.insert(0, tween(root, scale, [scales.critPunch, scales.critPunch], PUNCH_S).setEase(Ease.OutCubic));
    seq.insert(PUNCH_S, tween(root, scale, [s, s], PUNCH_S).setEase(Ease.OutCubic));
  } else seq.insert(0, tween(root, scale, [s, s], IN_S).setEase(Ease.OutBack));
  return seq
    .insert(out, tween(label, alpha, [0], OUT_S).setEase(Ease.Linear))
    .insert(out, tween(header, alpha, [0], OUT_S).setEase(Ease.Linear))
    .insert(out, tween(root, scale, [s * END_SHARE, s * END_SHARE], OUT_S).setEase(Ease.InCubic))
    .pause();
}
