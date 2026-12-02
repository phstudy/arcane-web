// A restriction's required filters as every restriction rule reads them (src/screens/required-filters.ts).
import { expect, test } from "vitest";
import { requiredSpellFilters, requiredUnitFilters } from "../../src/screens/required-filters";

test("the list of required unit filters wins; an entry counts with a category and a count other than 0", () => {
  const hero = { categories: [1] };
  const villain = { categories: [2], level: 10 };
  const req = { requiredUnitFilters: [{ unitFilter: hero, minUnitCount: 2 }, { unitFilter: villain, minUnitCount: 0 }, { unitFilter: { level: 5 }, minUnitCount: 1 }], requiredUnitFilter: villain, requiredUnitFilterCount: 3 };
  expect(requiredUnitFilters(req)).toEqual([{ filter: hero, min: 2 }]);
  // without a list, the single filter with its count (not 0)
  expect(requiredUnitFilters({ requiredUnitFilter: { level: 5 }, requiredUnitFilterCount: 1 })).toEqual([{ filter: { level: 5 }, min: 1 }]);
  expect(requiredUnitFilters({ requiredUnitFilter: hero, requiredUnitFilterCount: 0 })).toEqual([]);
  expect(requiredUnitFilters(undefined)).toEqual([]);
});

test("required spell filters: the list only, each with a category and a count other than 0", () => {
  const fire = { categories: [4] };
  expect(requiredSpellFilters({ requiredSpellFilters: [{ spellFilter: fire, minSpellCount: 1 }, { spellFilter: {}, minSpellCount: 1 }, { spellFilter: fire, minSpellCount: 0 }] })).toEqual([{ filter: fire, min: 1 }]);
  expect(requiredSpellFilters({ requiredSpellFilter: fire, requiredSpellFilterCount: 1 })).toEqual([]);
});
