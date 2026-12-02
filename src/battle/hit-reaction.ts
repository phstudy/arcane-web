// A unit's hit reaction, as the original's: a hit of at least 1 damage on a unit not already reacting shrinks it to
// 0.95 of its size and lights its rim white over its whole body (rim from 0 to 1) for 0.15 s of real time, then both go
// back. A hit during the reaction does not start it again.

/** the unit's scale while it reacts */
export const HIT_SCALE = 0.95;
/** how long the reaction lasts (real seconds) */
export const HIT_S = 0.15;
/** the unit material's rim properties and the values the reaction sets */
export const HIT_RIM = { min: ["_RimMin", 0], max: ["_RimMax", 1], color: ["_RimColor", [1, 1, 1, 1]] } as const;
export const HIT_RIM_PROPS = [HIT_RIM.min[0], HIT_RIM.max[0], HIT_RIM.color[0]] as const;

/** Whether a hit of `amount` starts a reaction on a unit reacting for `left` more seconds. */
export const startsReaction = (amount: number, left: number): boolean => amount >= 1 && left <= 0;
