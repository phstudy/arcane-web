import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { Gamedata, type GamedataSource } from "../../src/content/gamedata";
import { Loc } from "../../src/content/loc";
import { UnitSchema } from "../../src/gen/serverproto_pb";
import { noUnitKey, restrictionFailText, squadProblem, unitNoLongerEligible, unitSlotLimit } from "../../src/screens/squad-eligibility";

const HERO = 100;
const VILLAIN = 200;
// rule 1: two heroes required (a "kind"), everyone else must be tier 2; rule 2: only the required units; rule 3: nothing required, level 5
const TABLES: Record<string, unknown> = {
  battleRestriction: [
    { id: 1, squadRequirement: { units: [], requiredUnitFilters: [{ unitFilter: { level: 0, gearTier: 0, rarity: 0, categories: [HERO] }, minUnitCount: 2 }] }, unitFilter: { level: 0, gearTier: 2, rarity: 0, categories: [] }, onlyRequiredUnitsAllowed: false },
    { id: 2, squadRequirement: { units: [] }, unitFilter: { level: 0, gearTier: 0, rarity: 0, categories: [] }, onlyRequiredUnitsAllowed: true },
    { id: 3, squadRequirement: { units: [] }, unitFilter: { level: 5, gearTier: 0, rarity: 0, categories: [] }, onlyRequiredUnitsAllowed: false },
  ],
  unitCategory: [{ id: HERO, nameKey: "HERO" }],
  unit: [
    { id: 1, categories: [HERO] },
    { id: 2, categories: [HERO] },
    { id: 3, categories: [HERO] },
    { id: 4, categories: [VILLAIN] },
  ],
};
const source: GamedataSource = { tables: async (names) => Object.fromEntries(names.filter((n) => n in TABLES).map((n) => [n, structuredClone(TABLES[n])])) };
const unit = (id: number, extra: { level?: bigint; gearTier?: bigint } = {}) => create(UnitSchema, { definitionId: BigInt(id), level: 1n, gearTier: 0n, rarity: 1n, ...extra });

describe("squad eligibility", () => {
  test("a hero that only counted toward a full kind, and fails the restriction's own filter, is no longer eligible", async () => {
    const gd = await Gamedata.load(source, new Loc(new Map()), Object.keys(TABLES));
    const [h1, h2, h3, v] = [unit(1), unit(2), unit(3), unit(4)];
    expect(unitNoLongerEligible(gd, 1, h3, undefined, [h1, h2])).toBe(true); // two heroes already, the third is no tier 2
    expect(unitNoLongerEligible(gd, 1, h3, undefined, [h1])).toBe(true); // below tier 2 with a member in: the own filter says no
    expect(unitNoLongerEligible(gd, 1, unit(3, { gearTier: 2n }), undefined, [h1, h2])).toBe(false);
    expect(unitNoLongerEligible(gd, 1, h3, h2, [h1, h2])).toBe(true);
    expect(unitNoLongerEligible(gd, 1, h1, undefined, [h1, h2])).toBe(false); // already a member
    expect(unitNoLongerEligible(gd, 1, v, undefined, [])).toBe(false); // an empty squad: nothing to be no longer eligible for
    expect(unitNoLongerEligible(gd, 0, v, undefined, [h1])).toBe(false); // no restriction
    expect(unitNoLongerEligible(gd, 3, unit(4, { level: 9n }), undefined, [h1])).toBe(false);
  });

  test("the slot limit is the units that can join, from 1 to the squad size; its alert names the restriction when it allows only its own units", async () => {
    expect([unitSlotLimit(0), unitSlotLimit(3), unitSlotLimit(9)]).toEqual([1, 3, 5]);
    const gd = await Gamedata.load(source, new Loc(new Map()), Object.keys(TABLES));
    expect(noUnitKey(gd, 2)).toBe("SQUAD_SELECT_NO_AVAILABLE_UNIT_BATTLE_RESTRICTION");
    expect(noUnitKey(gd, 1)).toBe("SQUAD_SELECT_NO_AVAILABLE_UNIT");
    expect(noUnitKey(gd, 0)).toBe("SQUAD_SELECT_NO_AVAILABLE_UNIT");
  });

  test("BATTLE: a squad with fewer units of a required kind than asked fails the restriction; its alert says what it asks", async () => {
    const gd = await Gamedata.load(source, new Loc(new Map()), Object.keys(TABLES));
    const owned = new Map([1, 2, 3, 4].map((id) => [BigInt(id), unit(id, { gearTier: 2n })]));
    const squad = (units: number[]) => ({ units: units.map(BigInt), spells: [], leader: BigInt(units[0] ?? 0) });
    expect(squadProblem(gd, 1, squad([1, 4]), owned)).toBe("restriction");
    expect(squadProblem(gd, 1, squad([1, 2, 4]), owned)).toBeNull();
    expect(squadProblem(gd, 1, squad([]), owned)).toBe("empty");
    const t = (k: string, ...a: unknown[]) => (a.length ? `${k}(${a.join(",")})` : k);
    expect(restrictionFailText(gd, 1, { t })).toBe("SQUAD_SELECT_BATTLE_RESTRICTION_FAIL" + "SQUAD_SELECT_BATTLE_RESTRICTION_FAIL_REQUIRED_UNIT_FILTER(2,HERO)\n");
  });
});
