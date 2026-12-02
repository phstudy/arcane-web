// The squad rules behind the squad select's refusals: a slot tapped that no unit can fill, a unit picked that the
// squad's other members have made ineligible (the restriction asks for so many units of a kind, and they are already
// there), and BATTLE with a squad the battle's restriction does not let in (with the text that says what it asks).
import type { Gamedata, Row } from "../content/gamedata";
import type { Loc } from "../content/loc";
import type { Unit } from "../gen/serverproto_pb";
import { eligibleUnit, MAX_SQUAD } from "./campaign-data";
import { requiredUnitFilters } from "./required-filters";
import type { Squad } from "./squad-target";

const nums = (v: unknown): number[] => (Array.isArray(v) ? v.map(Number) : []);

function restrictionRow(gd: Gamedata, restriction: number): Row | undefined {
  return restriction ? gd.byId("battleRestriction").get(restriction) : undefined;
}

/** a unit against one filter: its level, gear tier and stars, and a category the filter names (none named: any) */
function passes(gd: Gamedata, unit: Unit, f: Row): boolean {
  if (unit.level < BigInt(Number(f.level ?? 0)) || unit.gearTier < BigInt(Number(f.gearTier ?? 0)) || unit.rarity < BigInt(Number(f.rarity ?? 0))) return false;
  const cats = nums(f.categories);
  if (!cats.length) return true;
  return nums(gd.byId("unit").get(Number(unit.definitionId))?.categories).some((c) => cats.includes(c));
}

/** the restriction's "so many units like this" requirements */
const requiredFilters = (r: Row) => requiredUnitFilters(r.squadRequirement as Row | undefined);

/**
 * Whether `unit`, eligible when the squad was another, can no longer join it (the original's alert says it is no
 * longer eligible): it already is a member (never); else, for each kind the restriction asks a number of, the squad
 * (without the unit it replaces) already has that many, the unit is of that kind and of no other kind asked, and the
 * restriction's own filter would not let it in; else, with a member in the squad, the restriction's own filter does
 * not let it in.
 */
export function unitNoLongerEligible(gd: Gamedata, restriction: number, unit: Unit, replaced: Unit | undefined, squad: readonly Unit[]): boolean {
  const r = restrictionRow(gd, restriction);
  if (!r) return false;
  const filters = requiredFilters(r);
  const others = squad.filter((u) => u !== replaced);
  if (filters.length && others.includes(unit)) return false;
  for (const [i, f] of filters.entries()) {
    const count = others.filter((u) => passes(gd, u, f.filter)).length;
    if (count < f.min || !passes(gd, unit, f.filter)) continue;
    if (filters.some((o, j) => j !== i && passes(gd, unit, o.filter))) continue;
    if (!eligibleUnit(gd, restriction, unit)) return true;
  }
  return squad.length > 0 && !eligibleUnit(gd, restriction, unit);
}

/**
 * How many unit slots the squad select lets the player fill: the units that can join, at least 1 and at most the squad
 * size. A slot past it is tapped with the alert below.
 */
export const unitSlotLimit = (assignable: number): number => Math.min(MAX_SQUAD, Math.max(1, assignable));

/** The alert a tap on a slot past the limit says: the restriction names its own units only, or just no unit is left. */
export function noUnitKey(gd: Gamedata, restriction: number): string {
  return restrictionRow(gd, restriction)?.onlyRequiredUnitsAllowed ? "SQUAD_SELECT_NO_AVAILABLE_UNIT_BATTLE_RESTRICTION" : "SQUAD_SELECT_NO_AVAILABLE_UNIT";
}

/**
 * Why the squad cannot start this battle, or null: "empty" (no unit), "full" (the restriction asks for a full squad),
 * "restriction": a unit or spell the restriction names is not in it, or fewer of its units than a required filter
 * asks for pass that filter. The units are the player's (by definition id), those of the squad looked up there.
 */
export function squadProblem(gd: Gamedata, restriction: number, squad: Squad, owned: ReadonlyMap<bigint, Unit> = new Map()): "empty" | "full" | "restriction" | null {
  if (!squad.units.length) return "empty";
  const r = restrictionRow(gd, restriction);
  if (!r) return null;
  if (r.requiresFullSquad && squad.units.length < MAX_SQUAD) return "full";
  const req = (r.squadRequirement as Row | undefined) ?? {};
  if (nums(req.units).some((id) => !squad.units.includes(BigInt(id)))) return "restriction";
  if (nums(req.spells).some((id) => !squad.spells.includes(BigInt(id)))) return "restriction";
  const members = squad.units.flatMap((id) => owned.get(id) ?? []);
  if (requiredFilters(r).some((f) => members.filter((u) => passes(gd, u, f.filter)).length < f.min)) return "restriction";
  return null;
}

const nameOf = (gd: Gamedata, table: string, id: number, loc: Pick<Loc, "t">): string => {
  const key = gd.byId(table).get(id)?.nameKey;
  return typeof key === "string" && key ? loc.t(key) : "";
};

/** a filter's line: its categories, then its stars, level and gear tier (units) or spell level, separated as a list */
function filterLine(gd: Gamedata, f: Row, kind: "unit" | "spell", loc: Pick<Loc, "t">): string {
  const sep = loc.t("LIST_SEPARATOR");
  const parts = [nums(f.categories).map((c) => nameOf(gd, kind === "unit" ? "unitCategory" : "spellCategory", c, loc)).join(sep)].filter((p) => p !== "");
  const add = (key: string, v: unknown) => Number(v ?? 0) !== 0 && parts.push(loc.t(key, Number(v)));
  if (kind === "unit") {
    add("BATTLE_RESTRICTION_DETAILS_RARITY_NO_FORMAT", f.rarity);
    add("BATTLE_RESTRICTION_DETAILS_UNIT_LEVEL_NO_FORMAT", f.level);
    add("BATTLE_RESTRICTION_DETAILS_GEAR_TIER_NO_FORMAT", f.gearTier);
  } else add("BATTLE_RESTRICTION_DETAILS_SPELL_LEVEL_NO_FORMAT", f.level);
  return parts.join(sep);
}

/**
 * The alert a squad the restriction does not let in gets: what the restriction asks for, line by line (a full squad,
 * the characters and spells it names, each required unit filter with its count, the restriction's own category filters; the v29 gamedata has no
 * required spell filters).
 */
export function restrictionFailText(gd: Gamedata, restriction: number, loc: Pick<Loc, "t">): string {
  const r = restrictionRow(gd, restriction);
  let out = loc.t("SQUAD_SELECT_BATTLE_RESTRICTION_FAIL");
  if (!r) return out;
  const line = (t: string) => (out += `${t}\n`);
  if (r.requiresFullSquad) line(loc.t("BATTLE_RESTRICTION_FULL_SQUAD"));
  const req = (r.squadRequirement as Row | undefined) ?? {};
  const named = nums(req.units).map((id) => nameOf(gd, "unit", id, loc)).filter((n) => n !== "");
  if (named.length) line(named.map((n) => loc.t("SQUAD_SELECT_BATTLE_RESTRICTION_FAIL_UNIT_ENTRY", n)).join(""));
  const spells = nums(req.spells).map((id) => nameOf(gd, "spell", id, loc)).filter((n) => n !== "");
  if (spells.length) line(spells.map((n) => loc.t("SQUAD_SELECT_BATTLE_RESTRICTION_FAIL_SPELL_ENTRY", n)).join(""));
  for (const f of requiredFilters(r)) line(loc.t("SQUAD_SELECT_BATTLE_RESTRICTION_FAIL_REQUIRED_UNIT_FILTER", f.min, filterLine(gd, f.filter, "unit", loc)));
  // the restriction's own category filters: one line per category it names (as the game writes them)
  for (const [kind, f] of [["unit", (r.unitFilter as Row | undefined) ?? {}], ["spell", (r.spellFilter as Row | undefined) ?? {}]] as const) {
    const n = nums(f.categories).length;
    const key = kind === "unit" ? "SQUAD_SELECT_BATTLE_RESTRICTION_FAIL_REQUIRED_UNIT_FILTER" : "SQUAD_SELECT_BATTLE_RESTRICTION_FAIL_REQUIRED_SPELL_FILTER";
    for (let i = 0; i < n; i++) line(loc.t(key, n, filterLine(gd, f, kind, loc)));
  }
  return out;
}

/**
 * The REQUIREMENTS panel's text, as the squad select lists the battle's restriction against the squad: nothing (the
 * panel hides) for a restriction that names no unit or spell, no required filter and no star, level or gear tier;
 * else the title, then, each where the restriction has it: the squad's fill and its spells' (a full squad asked), each
 * named unit present or missing, each required filter with how many of the squad's units pass it, the unit categories,
 * stars, level and gear tier, the excluded units, each named spell present or missing, the spell categories and level.
 */
export function squadRequirementsText(gd: Gamedata, restriction: number, squad: Squad, owned: ReadonlyMap<bigint, Unit>, loc: Pick<Loc, "t">, maxSpells: number): string {
  const r = restrictionRow(gd, restriction);
  if (!r) return "";
  const req = (r.squadRequirement as Row | undefined) ?? {};
  const uf = (r.unitFilter as Row | undefined) ?? {};
  const sf = (r.spellFilter as Row | undefined) ?? {};
  const filters = requiredFilters(r);
  const named = nums(req.units);
  const namedSpells = nums(req.spells);
  if (!named.length && !namedSpells.length && !filters.length && !Number(uf.rarity ?? 0) && !Number(uf.level ?? 0) && !Number(uf.gearTier ?? 0)) return "";
  let out = loc.t("SQUAD_SELECT_BATTLE_UNIT_FILTER_REQUIREMENT_STATUS_TITLE");
  const line = (t: string) => (out += `${t}\n`);
  const sep = loc.t("LIST_SEPARATOR");
  if (r.requiresFullSquad) {
    const full = squad.units.length >= MAX_SQUAD ? "VALID" : "INVALID";
    const spells = squad.spells.length >= maxSpells ? "VALID" : "INVALID";
    line(`${loc.t(`BATTLE_RESTRICTION_FULL_SQUAD_NO_COL_${full}`, squad.units.length, MAX_SQUAD)} ${loc.t(`BATTLE_RESTRICTION_FULL_SQUAD_SPELL_${spells}`, squad.spells.length, maxSpells)}`);
  }
  const status = (ok: boolean) => (ok ? "SQUAD_SELECT_BATTLE_UNIT_REQUIREMENT_STATUS_PASS" : "SQUAD_SELECT_BATTLE_UNIT_REQUIREMENT_STATUS_FAIL");
  for (const id of named) {
    const name = nameOf(gd, "unit", id, loc);
    if (name) out += loc.t(status(squad.units.includes(BigInt(id))), name);
  }
  const members = squad.units.flatMap((id) => owned.get(id) ?? []);
  for (const f of filters) {
    const n = members.filter((u) => passes(gd, u, f.filter)).length;
    line(loc.t(n >= f.min ? "SQUAD_SELECT_BATTLE_UNIT_FILTER_REQUIREMENT_STATUS_PASS" : "SQUAD_SELECT_BATTLE_UNIT_FILTER_REQUIREMENT_STATUS_FAIL", filterLine(gd, f.filter, "unit", loc), n, f.min));
  }
  const names = (table: string, ids: number[]) => ids.map((id) => nameOf(gd, table, id, loc)).join(sep);
  if (nums(uf.categories).length) line(loc.t("BATTLE_RESTRICTION_DETAILS_TITLE_UNIT_CATEGORIES_NO_FORMAT") + names("unitCategory", nums(uf.categories)));
  for (const [key, v] of [["BATTLE_RESTRICTION_DETAILS_RARITY_NO_FORMAT", uf.rarity], ["BATTLE_RESTRICTION_DETAILS_UNIT_LEVEL_NO_FORMAT", uf.level], ["BATTLE_RESTRICTION_DETAILS_GEAR_TIER_NO_FORMAT", uf.gearTier]] as const)
    if (Number(v ?? 0)) line(loc.t(key, Number(v)));
  if (nums(r.excludedUnits).length) line(loc.t("BATTLE_RESTRICTION_DETAILS_TITLE_EXCLUDED_UNITS_NO_FORMAT") + names("unit", nums(r.excludedUnits)));
  for (const id of namedSpells) {
    const name = nameOf(gd, "spell", id, loc);
    if (name) out += loc.t(status(squad.spells.includes(BigInt(id))), name);
  }
  if (nums(sf.categories).length) line(loc.t("BATTLE_RESTRICTION_DETAILS_TITLE_SPELL_CATEGORIES_NO_FORMAT") + names("spellCategory", nums(sf.categories)));
  if (Number(sf.level ?? 0)) line(loc.t("BATTLE_RESTRICTION_DETAILS_SPELL_LEVEL_NO_FORMAT", Number(sf.level)));
  return out;
}
