// A spell in the ability upgrade view (the view the unit abilities use): the spell's card, one row per level (its
// upgrade preview and icon, a check on levels owned), the current level and its description, the spell's origin
// category, and for the selected level its ingredients and UNLOCK / UPGRADE (spells have no level or gear
// requirement). The cycle buttons move through the spells in the order the collection listed them.
import type { Gamedata, Row } from "../content/gamedata";
import type { Loc } from "../content/loc";
import type { Player } from "../gen/serverproto_pb";
import { fraction } from "../ui/number-format";
import { formatText, type AbilityModel } from "./ability-upgrade-bindings";
import { canConvert } from "./gem-conversion";
import { spellRecipe } from "./spell-collection";
import type { AbilityRow } from "./unit-details-bindings";
import type { AbilityLevelRow, AbilityPrevent, Owned } from "./unit-upgrades";

/** a spell's levels as the view's level rows */
function spellLevels(def: Row): AbilityLevelRow[] {
  return ((def.levels as Row[] | undefined) ?? []).map((l, i) => ({
    description: String(l.description ?? ""),
    preview: String(l.previewUpgradeDescription ?? ""),
    upgradeIcon: String(l.upgradeIcon ?? ""),
    requirements: { level: 0, gearTier: 0 },
    ingredients: spellRecipe(def, i),
  }));
}

function spellRow(def: Row, level: number, loc: Loc, index: number): AbilityRow {
  return {
    index,
    id: Number(def.id),
    name: loc.t(String(def.nameKey ?? "")),
    type: "",
    level,
    levelText: loc.t("UNIT_ABILITY_LEVEL", level),
    icon: String(def.icon ?? ""),
    leader: false,
    charged: 0,
    charges: 0,
    unitId: BigInt(Number(def.id)),
  };
}

/** The spell's origin category (its first ORIGIN category). */
function originOf(gd: Gamedata, def: Row): Row | undefined {
  const cats = gd.byId("spellCategory");
  return ((def.categories as number[] | undefined) ?? []).map((id) => cats.get(Number(id))).find((c) => c?.type === "ORIGIN");
}

/** The view's model for the spell at `at` of `cycle` (spell definition ids); `selected`: the level row chosen. */
export function spellModel(gd: Gamedata, player: Player, cycle: readonly bigint[], at: number, loc: Loc, owned: Owned, selected?: number): AbilityModel {
  const spells = gd.byId("spell");
  const levelOf = (id: bigint) => Number(player.spellInventory.find((s) => s.definitionId === id)?.level ?? 0);
  const rows = cycle.map((id, i) => {
    const def = spells.get(Number(id));
    if (!def) throw new Error(`no spell ${id} in the gamedata`);
    return spellRow(def, levelOf(id), loc, i);
  });
  const def = spells.get(Number(cycle[at]))!;
  const levels = spellLevels(def);
  const current = levelOf(cycle[at]!);
  const sel = Math.min(Math.max(selected ?? (current < 1 ? 0 : Math.min(current, levels.length - 1)), 0), Math.max(levels.length - 1, 0));
  const lv = levels[sel];
  const items = gd.byId("inventoryItem");
  const shown = levels[Math.min(Math.max(current - 1, 0), levels.length - 1)];
  // the description's values: each balance var at the spell's level (its first value while not owned)
  const balance = ((def.balanceVars as Row[] | undefined) ?? []).map((v) => Math.fround(Number(((v.values as number[] | undefined) ?? [])[Math.max(current - 1, 0)] ?? 0)));
  const earned = sel < current;
  const prevent: AbilityPrevent[] = [];
  if (current < sel) prevent.push("need-previous-level");
  if (lv?.ingredients.some((i) => owned(i.itemId) < i.count)) prevent.push("missing-ingredients");
  const short = !earned ? lv?.ingredients.find((i) => owned(i.itemId) < i.count) : undefined;
  const origin = originOf(gd, def);
  return {
    title: loc.t(String(def.nameKey ?? "")),
    rows,
    at,
    current,
    currentLevel: current === 0 ? loc.t("UNIT_ABILITY_LOCKED") : loc.t("UNIT_ABILITY_LEVEL", current),
    currentDescription: shown ? formatText(loc.t(shown.description), balance) : "",
    levels: levels.map((l, i) => ({
      prefix: loc.t("ABILITY_UPGRADE_LEVEL_PREVIEW_PREFIX", i + 1),
      description: formatText(loc.t(l.preview), (((def.levels as Row[] | undefined)?.[i]?.previewUpgradeVars as number[] | undefined) ?? [])),
      icon: l.upgradeIcon,
      owned: i < current,
      locked: i >= current,
    })),
    selected: sel,
    earned,
    requirements: null,
    ingredients: (lv?.ingredients ?? []).map((ing) => ({ icon: String(items.get(ing.itemId)?.icon ?? ""), label: fraction(owned(ing.itemId), ing.count) })),
    button: current === 0 ? loc.t("ABILITY_UNLOCK_BUTTON") : loc.t("ABILITY_UPGRADE_BUTTON"),
    prevent: lv ? prevent : ["upgrades-blocked"],
    findItem: short && !canConvert(gd, short.itemId) ? short.itemId : null,
    origin: origin ? { label: loc.t(String(origin.nameKey ?? "")), icon: String(origin.icon ?? "") } : null,
    ability: { id: Number(def.id), levels },
  };
}
