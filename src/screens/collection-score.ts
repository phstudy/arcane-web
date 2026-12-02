// A unit's collection score, as the game counts it (gamedata constants.collectionScore): every table is cumulative (a
// value at level N scores entries 1..N). Level; rarity times the unit's rarity modifier (1 without one), truncated;
// each ability's level (only the unit's own ability ids when its gamedata says so); six slots of every gear tier below
// the current one and the equipped slots of the current one.
import type { Gamedata, Row } from "../content/gamedata";
import type { Unit } from "../gen/serverproto_pb";

const GEAR_SLOTS = 6;

const nums = (v: unknown): number[] => ((v as unknown[] | undefined) ?? []).map(Number);
/** table[1] + … + table[n] */
const cumulative = (table: readonly number[], n: number): number => {
  let s = 0;
  for (let i = 1; i <= Math.min(n, table.length - 1); i++) s += table[i]!;
  return s;
};

export function unitCollectionScore(u: Pick<Unit, "definitionId" | "level" | "rarity" | "abilityLevel" | "gearTier" | "gearSlotEquipped">, gd: Gamedata): number {
  const cs = (gd.single("constants").collectionScore as Row | undefined) ?? {};
  let score = cumulative(nums(cs.unitLevel), Number(u.level));
  const modifier = ((cs.unitRarityModifier as Row[] | undefined) ?? []).find((m) => Number(m.unit) === Number(u.definitionId));
  // a float sum times the modifier, truncated
  score += Math.trunc(Math.fround(cumulative(nums(cs.unitRarity), Number(u.rarity))) * Math.fround(modifier ? Number(modifier.value) : 1));
  const row = gd.byId("unit").get(Number(u.definitionId));
  const ids = row?.useAbilityIds ? new Set(((row.abilities as Row[] | undefined) ?? []).map((a) => Number(a.id ?? 0))) : null;
  const abilityTable = nums(cs.abilityLevel);
  u.abilityLevel.forEach((lv, i) => {
    if (!ids || ids.has(i)) score += cumulative(abilityTable, Number(lv));
  });
  const tiers = nums(cs.gearTier);
  const tier = Number(u.gearTier);
  for (let t = 1; t <= Math.min(tier, tiers.length - 1); t++) score += t === tier ? tiers[t]! * u.gearSlotEquipped.filter(Boolean).length : GEAR_SLOTS * tiers[t]!;
  return score;
}
