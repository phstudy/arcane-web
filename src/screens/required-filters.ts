// A battle restriction's "so many units / spells like this" requirements, as every restriction rule reads them (the
// squad select's checks and texts, the restriction labels, the recommended units). Its list of required filters wins:
// an entry counts when its filter names a category and its count is not 0 (others are left out). Without a list, the
// single required unit filter counts when its count is not 0; spells have no such single filter.
import type { Row } from "../content/gamedata";

export interface RequiredFilter {
  filter: Row;
  /** how many of the squad's units (spells) must pass it */
  min: number;
}

const rows = (v: unknown): Row[] => (Array.isArray(v) ? (v as Row[]) : []);
const categories = (f: Row | undefined) => (Array.isArray(f?.categories) ? f.categories.length : 0);

/** the required unit filters of a restriction's squad requirement */
export function requiredUnitFilters(squadRequirement: Row | undefined): RequiredFilter[] {
  const req = squadRequirement ?? {};
  const list = rows(req.requiredUnitFilters);
  if (list.length)
    return list.flatMap((e) => {
      const filter = e.unitFilter as Row | undefined;
      const min = Number(e.minUnitCount ?? 0);
      return filter && categories(filter) > 0 && min !== 0 ? [{ filter, min }] : [];
    });
  const single = req.requiredUnitFilter as Row | undefined;
  const count = Number(req.requiredUnitFilterCount ?? 0);
  return single && count !== 0 ? [{ filter: single, min: count }] : [];
}

/** the required spell filters of a restriction's squad requirement */
export function requiredSpellFilters(squadRequirement: Row | undefined): RequiredFilter[] {
  return rows(squadRequirement?.requiredSpellFilters).flatMap((e) => {
    const filter = e.spellFilter as Row | undefined;
    const min = Number(e.minSpellCount ?? 0);
    return filter && categories(filter) > 0 && min !== 0 ? [{ filter, min }] : [];
  });
}
