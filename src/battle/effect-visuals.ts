// Which ability effects a battle loads before it starts, as the original decides it: by abilityEffect id, from the
// battle's bootstrap and the gamedata's common effects. An effect the battle later names outside this set plays
// nothing (the original logs "Couldn't find ability effect with id" and skips it).
import type { BattleLib_Bootstrap, BattleLib_Bootstrap_Unit } from "../gen/serverproto_pb";

/**
 * Every unit a battle may show, as the original walks them: each squad unit, the unit each of its abilities adds (one
 * level: an added unit's own added units are not walked), and the unit each spell's ability adds (Trigger, the clock
 * tower's pumpkin) with the units its abilities add.
 */
export function battleUnits(b: BattleLib_Bootstrap): BattleLib_Bootstrap_Unit[] {
  const out: BattleLib_Bootstrap_Unit[] = [];
  for (const p of b.players) {
    for (const sq of p.squads)
      for (const u of sq.units) {
        out.push(u);
        for (const a of u.abilities) if (a.addUnit) out.push(a.addUnit);
      }
    for (const s of p.spells) {
      const added = s.ability?.addUnit;
      if (!added) continue;
      out.push(added);
      for (const a of added.abilities) if (a.addUnit) out.push(a.addUnit);
    }
  }
  return out;
}

/**
 * The abilityEffect ids a battle loads at its start, as the original gathers them: the gamedata's `constants.commonAbilityEffects`,
 * every battle unit's `effectDefIds`, every spell's `effectDefIds` and the bootstrap's `visualEffectIds`.
 */
export function effectVisualIds(b: BattleLib_Bootstrap, common: Iterable<number | bigint | string>): Set<string> {
  const ids = new Set<string>();
  for (const id of common) ids.add(String(id));
  for (const u of battleUnits(b)) for (const id of u.effectDefIds) ids.add(String(id));
  for (const p of b.players) for (const s of p.spells) for (const id of s.effectDefIds) ids.add(String(id));
  for (const id of b.visualEffectIds) ids.add(String(id));
  return ids;
}

/** The abilityEffect table by id: each row's asset ("<bundle>/<prefab>"); a row without one is left out. */
export function effectAssetsById(rows: Iterable<{ id?: unknown; assetId?: unknown }>): Map<string, string> {
  const out = new Map<string, string>();
  for (const row of rows) if (row.id !== undefined && typeof row.assetId === "string" && row.assetId) out.set(String(row.id), row.assetId);
  return out;
}

/** The effect assets a battle loads (effectVisualIds by `assetOf`, effectAssetsById); an id without an asset is left out. */
export function battleEffectAssets(b: BattleLib_Bootstrap, common: Iterable<number | bigint | string>, assetOf: ReadonlyMap<string, string>): string[] {
  const out = new Set<string>();
  for (const id of effectVisualIds(b, common)) {
    const asset = assetOf.get(id);
    if (asset) out.add(asset);
  }
  return [...out];
}
