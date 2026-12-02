// Where battle units stand and which way they look. A battle position (x, y) is the world's (x, h, y), h the current
// encounter's height; there is no other offset (units stand at the scene root). A unit's spawn point is the n-th spawn
// point of its team in the encounter's environment. Without an auto-attack target a unit looks along its side's travel
// direction, and turns toward where it should look at a fixed rate of battle time.
import type { BattleLib_Bootstrap, BattleLib_Bootstrap_Environment } from "../gen/serverproto_pb";

/** how fast a unit turns to where it looks (slerp factor per second of battle time) */
export const TURN_RATE = 8;

/**
 * A battle position in the scene (three.js space: x mirrored). `reversed`: the battle is drawn from team 1's side
 * (a PvP-style battle whose local player is not on team 0): its x is negated first.
 */
export function scenePosition(x: number, y: number, height: number, reversed = false): [number, number, number] {
  return [reversed ? x : -x, height, y];
}

export function encounterVerticality(b: BattleLib_Bootstrap | undefined, encounter: number | null): number {
  return b?.environment?.map?.encounters[encounter ?? 0]?.verticality ?? 0;
}

/** the encounter's environment: its own, else the closest earlier encounter's, else the battle's */
function environmentOf(b: BattleLib_Bootstrap, encounter: number): BattleLib_Bootstrap_Environment | undefined {
  for (let i = Math.min(encounter, b.environments.length - 1); i >= 0; i--) {
    const e = b.environments[i];
    if (e && (e.prefabs.length || e.spawnPoints.length)) return e;
  }
  return b.environment;
}

export function spawnPoints(b: BattleLib_Bootstrap | undefined, encounter: number | null): { team: number; x: number; y: number }[] {
  const env = b && environmentOf(b, encounter ?? 0);
  return (env?.spawnPoints ?? []).map((s) => ({ team: s.teamId, x: s.x, y: s.y }));
}

/** a unit's spawn point (battle space), null when its team has no such point */
export function spawnPoint(b: BattleLib_Bootstrap | undefined, encounter: number | null, team: number, index: number): { x: number; y: number } | null {
  const p = spawnPoints(b, encounter).filter((s) => s.team === team)[index];
  return p ? { x: p.x, y: p.y } : null;
}

/** the battle x a side travels along: team 0 +1, other teams -1, flipped when positions are reversed */
export function facingDirection(team: number, reversed = false): number {
  return (team !== 0 ? -1 : 1) * (reversed ? -1 : 1);
}
