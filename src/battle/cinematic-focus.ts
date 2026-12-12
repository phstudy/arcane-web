// A boss cinematic's focus: the unit it is about. Which unit it is follows the cinematic's focus type; a cinematic with
// no focus unit is not played. What the focus does to the other units follows the type as well: "hide everyone" hides
// all units, "hide all except focus" every one but the focus.

/** a boss cinematic's focus type */
export const FocusType = { Boss: 0, CpuAlly: 1, HideEveryone: 2, EnemyFromDefId: 3 } as const;
/** the unit slot type of a battle's boss unit */
export const BOSS_SLOT = 1;

export interface FocusCandidate {
  id: number;
  team: number;
  player: number;
  definitionId: unknown;
  /** the bootstrap unit's slot type is the boss slot */
  boss: boolean;
  /** the bootstrap unit is a primary cinematics unit */
  primary: boolean;
}

/**
 * The focus unit of a cinematic with focus type `type`; null when there is none.
 * - computer ally: of the local team, the last unit of another player, else the first of the local player's;
 * - enemy from definition id: the enemy whose definition id comes first in the priority list;
 * - boss and hide everyone: the enemy in the boss slot (the last primary one first), else the first enemy.
 */
export function focusUnit(units: readonly FocusCandidate[], type: number, priority: readonly string[], local: { team: number; player: number }): FocusCandidate | null {
  if (type === FocusType.EnemyFromDefId) {
    let best = Infinity;
    let found: FocusCandidate | null = null;
    for (const u of units) {
      if (u.team === local.team) continue;
      const rank = priority.indexOf(String(u.definitionId));
      if (rank >= 0 && rank < best) {
        best = rank;
        found = u;
      }
    }
    return found;
  }
  if (type === FocusType.CpuAlly) {
    let found: FocusCandidate | null = null;
    for (const u of units) if (u.team === local.team && (u.player !== local.player || !found)) found = u;
    return found;
  }
  let candidate: FocusCandidate | null = null;
  let primary: FocusCandidate | null = null;
  for (const u of units) {
    if (u.team === local.team) continue;
    if (u.boss) {
      candidate = u;
      if (u.primary) primary = u;
    } else candidate ??= u;
  }
  return primary ?? candidate;
}

/** a battle unit, as far as a cinematic's focus goes */
export interface FocusUnitState {
  id: number;
  team: number;
  player: number;
  definitionId: unknown;
  alive: boolean;
}

/** what a battle unit's bootstrap unit tells a cinematic's focus */
export interface FocusBootstrap {
  unitSlotType?: number;
  isPrimaryCinematicsUnit?: boolean;
}

/**
 * The focus unit of a cinematic with focus type `type` among the battle's units (see focusUnit): only the units
 * still in the battle count. A unit that died has left it, as it leaves the client's unit list, so a wave's cinematic
 * is never about a unit of an earlier wave.
 */
export function battleFocus<U extends FocusUnitState>(units: Iterable<U>, of: (u: U) => FocusBootstrap | undefined, type: number, priority: readonly string[], local: { team: number; player: number }): U | null {
  const byId = new Map<number, U>();
  const candidates: FocusCandidate[] = [];
  for (const u of units) {
    if (!u.alive) continue;
    const b = of(u);
    byId.set(u.id, u);
    candidates.push({ id: u.id, team: u.team, player: u.player, definitionId: u.definitionId, boss: b?.unitSlotType === BOSS_SLOT, primary: !!b?.isPrimaryCinematicsUnit });
  }
  const found = focusUnit(candidates, type, priority, local);
  return found ? byId.get(found.id)! : null;
}

/** the units a cinematic hides while it plays (by their ids), given its focus unit */
export function hiddenByFocus(ids: readonly number[], focus: number, type: number, hideAllExceptFocus: boolean): number[] {
  if (type === FocusType.HideEveryone) return [...ids];
  return hideAllExceptFocus ? ids.filter((id) => id !== focus) : [];
}
