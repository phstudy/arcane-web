// What a pack card of shards is for, as the original's card loads it: a unit's shards show that unit's model, a
// spell's shards the spell's model, a skin item the skin's model; and the player's progress the card's shard bar
// counts up: the shards its next step needs (a unit's next star or its unlock, a spell's next level, a skin's own
// count) and all it can still use (to the unit's last star, the spell's last level; a skin: its count). Other items
// have none.
import type { Gamedata, Row } from "../content/gamedata";
import type { Player } from "../gen/serverproto_pb";
import { spellMaterial, spellShardsRequired } from "./spell-collection";
import { promotionMaterialRequired, promotionTable } from "./unit-upgrades";

export interface ShardTarget {
  /** the model the card shows ("<bundle>/<prefab>") */
  model: string;
  /** shards the next step needs (0: none left) */
  goal: number;
  /** shards it can still use in all: from that many owned on, the card says MAX */
  max: number;
}

const rows = (v: unknown): Row[] => (v as Row[] | undefined) ?? [];

/** The unit, spell or skin item `itemId` (of inventory type `type`) is for, with the player's progress; null for other items. */
export function shardTarget(gd: Gamedata, player: Player, itemId: number, type: string): ShardTarget | null {
  if (type === "UNIT_PROMOTION_MATERIAL") {
    const def = gd.table("unit").find((u) => Number(u.promotionMaterial ?? 0) === itemId);
    if (!def) return null;
    const unit = player.unitInventory.find((u) => Number(u.definitionId) === Number(def.id));
    const t = promotionTable(gd);
    const last = t.recipe.length - 1;
    const from = unit ? Number(unit.rarity) : 0;
    const max = t.recipe.slice(from + 1, last + 1).reduce((n, r) => n + r.tokens, 0);
    return { model: String(def.prefab ?? ""), goal: promotionMaterialRequired(def, unit, t), max };
  }
  if (type === "SPELL_MATERIAL") {
    const def = gd.table("spell").find((s) => spellMaterial(gd, s) === itemId);
    if (!def) return null;
    const level = Number(player.spellInventory.find((s) => Number(s.definitionId) === Number(def.id))?.level ?? 0);
    let max = 0;
    for (let l = level; l < rows(def.levels).length; l++) max += spellShardsRequired(gd, def, l);
    return { model: String(def.prefab ?? ""), goal: spellShardsRequired(gd, def, level), max };
  }
  if (type === "UNIT_SKIN") {
    for (const u of gd.table("unit")) {
      const skin = rows(u.skins).find((s) => Number(s.skinItemId ?? 0) === itemId);
      if (!skin) continue;
      const need = Number(skin.skinItemRequiredCount ?? 0);
      return { model: String(skin.prefab ?? ""), goal: need, max: need };
    }
  }
  return null;
}
