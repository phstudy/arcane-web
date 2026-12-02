// A battle restriction spelled out line by line, as the restriction panels show it (the campaign node's "Node
// Details" panel; the same label set sits in other modes' panels): the characters the squad must hold (the ones the
// player cannot field in the fail colour), the characters left out, the spells it must hold, each "must have N" filter
// (in the fail colour while the player has fewer eligible characters), the categories, the full squad, the star level,
// character level and gear tier, and the spell level. A line the restriction does not ask for is hidden. The counts
// of the full squad are the player's eligible characters and spells, capped at a squad's size.
import type { Gamedata, Row } from "../content/gamedata";
import type { Loc } from "../content/loc";
import type { Player } from "../gen/serverproto_pb";
import { setActive, setText, type UiNode } from "../ui/tree";
import { eligibleUnit, MAX_SPELLS, MAX_SQUAD } from "./campaign-data";
import { requiredSpellFilters, requiredUnitFilters } from "./required-filters";

/** the label below the panel's line container per line, in the order the panel lists them */
export const RESTRICTION_LINE = {
  fullSquad: "Full Squad",
  requiredUnits: "Required Units",
  requiredUnitFilter: "Required Unit Filter",
  excludedUnits: "Excluded Units",
  unitCategories: "Allowed Unit Categories",
  rarity: "Rarity",
  unitLevel: "Unit Level",
  gearTier: "Gear Tier",
  requiredSpells: "Required Spells",
  requiredSpellFilter: "Required Spell Filter",
  spellCategories: "Allowed Spell Categories",
  spellLevel: "Spell Level",
} as const;
export type RestrictionLine = keyof typeof RESTRICTION_LINE;
export type RestrictionLines = Partial<Record<RestrictionLine, string>>;

/** the tables the lines read */
export const RESTRICTION_TABLES = ["battleRestriction", "unit", "unitCategory", "spell", "spellCategory"];

const nums = (v: unknown): number[] => (Array.isArray(v) ? v.map(Number) : []);
const row = (v: unknown): Row => (v && typeof v === "object" ? (v as Row) : {});

/** One "must have N" filter per required filter of the restriction (required-filters.ts) */
const requiredFilters = (squad: Row, unit: boolean): { filter: Row; count: number }[] => (unit ? requiredUnitFilters(squad) : requiredSpellFilters(squad)).map((f) => ({ filter: f.filter, count: f.min }));

/** a unit definition's categories match one of the filter's (no categories: any) */
const inCategories = (cats: number[], own: number[]) => !cats.length || own.some((c) => cats.includes(c));

/** The lines a restriction shows for a player (an unknown restriction: none). */
export function restrictionLines(gd: Gamedata, loc: Pick<Loc, "t">, player: Pick<Player, "unitInventory" | "spellInventory">, restriction: number): RestrictionLines {
  const r = restriction ? gd.byId("battleRestriction").get(restriction) : undefined;
  if (!r) return {};
  const sep = loc.t("LIST_SEPARATOR");
  const fail = (s: string) => loc.t("BATTLE_RESTRICTION_DETAILS_FAIL_COLOR_FORMAT", s);
  const units = gd.byId("unit");
  const spells = gd.byId("spell");
  const unitName = (id: number) => loc.t(String(units.get(id)?.nameKey ?? ""));
  const spellName = (id: number) => loc.t(String(spells.get(id)?.nameKey ?? ""));
  const squad = row(r.squadRequirement);
  const unitFilter = row(r.unitFilter);
  const spellFilter = row(r.spellFilter);
  const eligible = player.unitInventory.filter((u) => units.has(Number(u.definitionId)) && eligibleUnit(gd, restriction, u));
  const spellLevel = Number(spellFilter.level ?? 0);
  const spellCats = nums(spellFilter.categories);
  const eligibleSpells = player.spellInventory.filter((s) => s.level >= BigInt(spellLevel) && inCategories(spellCats, nums(spells.get(Number(s.definitionId))?.categories)));
  const out: RestrictionLines = {};

  const required = nums(squad.units);
  if (required.length)
    out.requiredUnits =
      loc.t("BATTLE_RESTRICTION_DETAILS_TITLE_REQUIRED_UNITS") + required.map((id) => (eligible.some((u) => Number(u.definitionId) === id) ? unitName(id) : fail(unitName(id)))).join(sep);
  const excluded = nums(r.excludedUnits);
  if (excluded.length) out.excludedUnits = loc.t("BATTLE_RESTRICTION_DETAILS_TITLE_EXCLUDED_UNITS") + excluded.map(unitName).join(sep);
  const requiredSpells = nums(squad.spells);
  if (requiredSpells.length)
    out.requiredSpells =
      loc.t("BATTLE_RESTRICTION_DETAILS_TITLE_REQUIRED_SPELLS") + requiredSpells.map((id) => (eligibleSpells.some((s) => Number(s.definitionId) === id) ? spellName(id) : fail(spellName(id)))).join(sep);

  const unitCats = gd.byId("unitCategory");
  const spellCatRows = gd.byId("spellCategory");
  const filterLine = (f: Row, unit: boolean): string => {
    const parts: string[] = [];
    const cats = nums(f.categories).map((c) => loc.t(String((unit ? unitCats : spellCatRows).get(c)?.nameKey ?? "")));
    if (cats.length) parts.push(cats.join(sep));
    if (unit && Number(f.rarity ?? 0)) parts.push(loc.t("BATTLE_RESTRICTION_DETAILS_RARITY_NO_FORMAT", Number(f.rarity)));
    if (Number(f.level ?? 0)) parts.push(loc.t(unit ? "BATTLE_RESTRICTION_DETAILS_UNIT_LEVEL_NO_FORMAT" : "BATTLE_RESTRICTION_DETAILS_SPELL_LEVEL_NO_FORMAT", Number(f.level)));
    if (unit && Number(f.gearTier ?? 0)) parts.push(loc.t("BATTLE_RESTRICTION_DETAILS_GEAR_TIER_NO_FORMAT", Number(f.gearTier)));
    return parts.join(sep);
  };
  const unitFilters = requiredFilters(squad, true);
  if (unitFilters.length)
    out.requiredUnitFilter = unitFilters
      .map(({ filter, count }) => {
        const cats = nums(filter.categories);
        const have = eligible.filter(
          (u) =>
            u.rarity >= BigInt(Number(filter.rarity ?? 0)) &&
            u.level >= BigInt(Number(filter.level ?? 0)) &&
            u.gearTier >= BigInt(Number(filter.gearTier ?? 0)) &&
            inCategories(cats, nums(units.get(Number(u.definitionId))?.categories)),
        ).length;
        return loc.t(have < count ? "BATTLE_RESTRICTION_DETAILS_TITLE_REQUIRED_FILTER_FAIL" : "BATTLE_RESTRICTION_DETAILS_TITLE_REQUIRED_FILTER", count) + filterLine(filter, true);
      })
      .join("\n");
  const spellFilters = requiredFilters(squad, false);
  if (spellFilters.length)
    out.requiredSpellFilter = spellFilters
      .map(({ filter, count }) => {
        const cats = nums(filter.categories);
        const have = eligibleSpells.filter((s) => s.level >= BigInt(Number(filter.level ?? 0)) && inCategories(cats, nums(spells.get(Number(s.definitionId))?.categories))).length;
        return loc.t(have < count ? "BATTLE_RESTRICTION_DETAILS_TITLE_REQUIRED_FILTER_FAIL" : "BATTLE_RESTRICTION_DETAILS_TITLE_REQUIRED_FILTER", count) + filterLine(filter, false);
      })
      .join("\n");

  const cats = nums(unitFilter.categories);
  if (cats.length) out.unitCategories = loc.t("BATTLE_RESTRICTION_DETAILS_TITLE_UNIT_CATEGORIES") + cats.map((c) => loc.t(String(unitCats.get(c)?.nameKey ?? ""))).join(sep);
  if (spellCats.length) out.spellCategories = loc.t("BATTLE_RESTRICTION_DETAILS_TITLE_SPELL_CATEGORIES") + spellCats.map((c) => loc.t(String(spellCatRows.get(c)?.nameKey ?? ""))).join(sep);
  if (r.requiresFullSquad) {
    const u = Math.min(eligible.length, MAX_SQUAD);
    const s = Math.min(eligibleSpells.length, MAX_SPELLS);
    out.fullSquad = `${loc.t(u >= MAX_SQUAD ? "BATTLE_RESTRICTION_FULL_SQUAD_VALID" : "BATTLE_RESTRICTION_FULL_SQUAD_INVALID", u, MAX_SQUAD)} ${loc.t(s >= MAX_SPELLS ? "BATTLE_RESTRICTION_FULL_SQUAD_SPELL_VALID" : "BATTLE_RESTRICTION_FULL_SQUAD_SPELL_INVALID", s, MAX_SPELLS)}`;
  }
  if (Number(unitFilter.rarity ?? 0)) out.rarity = loc.t("BATTLE_RESTRICTION_DETAILS_RARITY", Number(unitFilter.rarity));
  if (Number(unitFilter.level ?? 0)) out.unitLevel = loc.t("BATTLE_RESTRICTION_DETAILS_UNIT_LEVEL", Number(unitFilter.level));
  if (Number(unitFilter.gearTier ?? 0)) out.gearTier = loc.t("BATTLE_RESTRICTION_DETAILS_GEAR_TIER", Number(unitFilter.gearTier));
  if (spellLevel) out.spellLevel = loc.t("BATTLE_RESTRICTION_DETAILS_SPELL_LEVEL", spellLevel);
  return out;
}

/** Shows each line the restriction asks for in its label under `area` and hides the others. */
export function applyRestrictionLines(area: UiNode, lines: RestrictionLines): void {
  for (const [k, name] of Object.entries(RESTRICTION_LINE) as [RestrictionLine, string][]) {
    const label = area.find(name);
    const text = lines[k];
    setActive(label, text !== undefined);
    if (text !== undefined) setText(label, text);
  }
}

/** the lines' order in a restriction written as one text (the required characters, the left-out ones, then the panel's order) */
const TEXT_ORDER: readonly RestrictionLine[] = ["requiredUnits", "excludedUnits", "requiredUnitFilter", "unitCategories", "fullSquad", "rarity", "unitLevel", "gearTier", "requiredSpells", "requiredSpellFilter", "spellCategories", "spellLevel"];

/** A restriction as one text (a label that shows it whole, such as a beacon chamber's): each line it asks for, each ending a line. */
export function restrictionText(lines: RestrictionLines): string {
  return TEXT_ORDER.flatMap((k) => (lines[k] !== undefined ? [`${lines[k]}\n`] : [])).join("");
}
