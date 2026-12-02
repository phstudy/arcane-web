// The characters and spells a battle restriction lets in, as the game lists them beside a battle (a raid tier's units
// and spells panels, an expedition boss room's recommended units): every obtainable definition its filter lets in,
// owned or not. A definition passes with no filter; one the squad requirement names always; none else when only the
// required ones are allowed; else by the filter's categories, or by the categories of one of the "so many like this"
// requirements. Units come in the collection's default order (the player's own first, strongest first), spells in the
// spell sorter's (upgradeable first, then the most shards held, then the name), each sorted as the game sorts its
// lists; then the ones the squad requirement names move to the front in its order.
import type { Gamedata, Row } from "../content/gamedata";
import type { Loc } from "../content/loc";
import type { Player } from "../gen/serverproto_pb";
import { listSort } from "../dotnet-sort";
import { defaultOrder, obtainableUnits, unitEntries, type CollectionUnit } from "./collection-data";
import { requiredSpellFilters, requiredUnitFilters } from "./required-filters";
import { spellEntries, type SpellEntry } from "./spell-collection";

const nums = (v: unknown): number[] => (Array.isArray(v) ? v.map(Number) : []);

/** a definition against a filter's categories: in one of them (none named: any) */
const inCategories = (row: Row, filter: Row): boolean => {
  const cats = nums(filter.categories);
  return !cats.length || nums(row.categories).some((c) => cats.includes(c));
};

/** the restriction's own filter (`filter`), its named definitions and "only the required ones" flag */
function passesOwn(row: Row, filter: Row | undefined, named: readonly number[], onlyRequired: unknown): boolean {
  if (!filter) return true;
  if (named.includes(Number(row.id))) return true;
  if (onlyRequired) return false;
  return inCategories(row, filter);
}

/** the definitions the squad requirement names, moved to the front in its order */
function namedFirst<T extends { id: number }>(list: T[], named: readonly number[]): T[] {
  let placed = 0;
  for (const n of named) {
    const at = list.findIndex((u) => u.id === n);
    if (at >= 0) list.splice(placed++, 0, ...list.splice(at, 1));
  }
  return list;
}

/** The obtainable units `restriction` (a battleRestriction row) lets in, as the game lists them beside the battle. */
export function allowedUnitDefs(gd: Gamedata, player: Player, restriction: Row): CollectionUnit[] {
  const req = (restriction.squadRequirement as Row | undefined) ?? {};
  const named = nums(req.units);
  const required = requiredUnitFilters(req).map((f) => f.filter);
  const own = restriction.unitFilter as Row | undefined;
  const allowed = obtainableUnits(gd).filter((row) => passesOwn(row, own, named, restriction.onlyRequiredUnitsAllowed) || required.some((f) => inCategories(row, f)));
  return namedFirst(listSort(unitEntries(gd, player, allowed), defaultOrder), named);
}

/** the spell sorter's order: upgradeable first, then the most of its shards held, then the localized name */
const spellOrder =
  (loc: Pick<Loc, "t">) =>
  (a: SpellEntry, b: SpellEntry): number =>
    Number(b.canUpgrade) - Number(a.canUpgrade) || b.shards - a.shards || loc.t(String(a.def.nameKey ?? "")).localeCompare(loc.t(String(b.def.nameKey ?? "")));

/** The obtainable spells `restriction` lets in, as the game lists them beside the battle. */
export function allowedSpellDefs(gd: Gamedata, player: Player, restriction: Row, owned: (itemId: number) => number, loc: Pick<Loc, "t">): SpellEntry[] {
  const req = (restriction.squadRequirement as Row | undefined) ?? {};
  const named = nums(req.spells);
  const required = requiredSpellFilters(req).map((f) => f.filter);
  const own = restriction.spellFilter as Row | undefined;
  const allowed = spellEntries(gd, player, owned).filter((e) => e.def.obtainable && (passesOwn(e.def, own, named, restriction.onlyRequiredSpellsAllowed) || required.some((f) => inCategories(e.def, f))));
  return namedFirst(listSort(allowed, spellOrder(loc)), named);
}
