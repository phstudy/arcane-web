import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { Gamedata, type GamedataSource } from "../../src/content/gamedata";
import { Loc } from "../../src/content/loc";
import { SpellSchema } from "../../src/gen/serverproto_pb";
import { noSpellKey, pickSpell, spellAllowed, spellNoLongerEligible, spellSlotLimit, type SpellPickInput } from "../../src/screens/squad-spells";

const FIRE = 7;
// 1: spells of level 3 up; 2: only the named spell 12; 3: one fire spell required, others level 5 up
const TABLES: Record<string, unknown> = {
  battleRestriction: [
    { id: 1, squadRequirement: { units: [], spells: [] }, unitFilter: {}, spellFilter: { level: 3, categories: [] }, onlyRequiredSpellsAllowed: false },
    { id: 2, squadRequirement: { units: [], spells: [12] }, unitFilter: {}, spellFilter: { level: 0, categories: [] }, onlyRequiredSpellsAllowed: true },
    { id: 3, squadRequirement: { units: [], spells: [], requiredSpellFilters: [{ spellFilter: { level: 0, categories: [FIRE] }, minSpellCount: 1 }] }, unitFilter: {}, spellFilter: { level: 5, categories: [] }, onlyRequiredSpellsAllowed: false },
  ],
  spell: [
    { id: 11, categories: [] },
    { id: 12, categories: [] },
    { id: 13, categories: [FIRE] },
    { id: 14, categories: [FIRE] },
  ],
};
const source: GamedataSource = { tables: async (names) => Object.fromEntries(names.filter((n) => n in TABLES).map((n) => [n, structuredClone(TABLES[n])])) };
const spell = (id: number, level = 1) => create(SpellSchema, { definitionId: BigInt(id), level: BigInt(level) });
const load = () => Gamedata.load(source, new Loc(new Map()), Object.keys(TABLES));

describe("squad spells", () => {
  test("a battle lets in the spells of its filter, its named ones, and the kinds it asks for", async () => {
    const gd = await load();
    expect(spellAllowed(gd, 0, spell(11))).toBe(true);
    expect([spellAllowed(gd, 1, spell(11, 2)), spellAllowed(gd, 1, spell(11, 3))]).toEqual([false, true]);
    expect([spellAllowed(gd, 2, spell(11, 9)), spellAllowed(gd, 2, spell(12))]).toEqual([false, true]);
    expect([spellAllowed(gd, 3, spell(13)), spellAllowed(gd, 3, spell(11)), spellAllowed(gd, 3, spell(11, 5))]).toEqual([true, false, true]);
  });

  test("a spell only of a kind already there in number, below the battle's own filter, is no longer eligible", async () => {
    const gd = await load();
    const [f1, f2] = [spell(13), spell(14)];
    expect(spellNoLongerEligible(gd, 3, f2, undefined, [f1])).toBe(true);
    // in the fire spell's place the kind is no longer full, but a member is there and the battle's own filter says no
    expect(spellNoLongerEligible(gd, 3, f2, f1, [f1])).toBe(true);
    expect(spellNoLongerEligible(gd, 3, f2, undefined, [])).toBe(false);
    expect(spellNoLongerEligible(gd, 3, spell(14, 5), undefined, [f1])).toBe(false);
    expect(spellNoLongerEligible(gd, 0, f2, undefined, [f1])).toBe(false);
  });

  test("the slot limit: the spells owned below two, else those that can join from 1 to 2; the alert names a restriction to its own spells", async () => {
    expect([spellSlotLimit(0, 0), spellSlotLimit(1, 1), spellSlotLimit(5, 0), spellSlotLimit(5, 1), spellSlotLimit(5, 4)]).toEqual([0, 1, 1, 1, 2]);
    const gd = await load();
    expect(noSpellKey(gd, 2)).toBe("SQUAD_SELECT_NO_AVAILABLE_SPELL_BATTLE_RESTRICTION");
    expect(noSpellKey(gd, 1)).toBe("SQUAD_SELECT_NO_AVAILABLE_SPELL");
  });

  test("a pick fills the slot, swaps with the other slot, and refuses ineligible and no longer eligible spells", async () => {
    const gd = await load();
    const owned = new Map([11, 12, 13, 14].map((id) => [BigInt(id), spell(id)]));
    const input = (squad: number[], slot: number, restriction = 0, ineligible: number[] = []): SpellPickInput => ({ gd, restriction, owned, ineligible: new Set(ineligible.map(BigInt)), squad: squad.map(BigInt), slot });
    expect(pickSpell(input([11, 12], 0), 11n)).toEqual({ kind: "same" });
    expect(pickSpell(input([11, 12], 0), 13n)).toEqual({ kind: "pick", spells: [13n, 12n] });
    expect(pickSpell(input([11, 12], 0), 12n)).toEqual({ kind: "pick", spells: [12n, 11n] }); // swapped
    expect(pickSpell(input([11], 1), 11n)).toEqual({ kind: "pick", spells: [11n] }); // moved to the empty slot
    expect(pickSpell(input([], 1), 13n)).toEqual({ kind: "pick", spells: [13n] });
    expect(pickSpell(input([11], 1, 0, [14]), 14n)).toEqual({ kind: "refuse", key: "SQUAD_SELECT_SPELL_INELIGIBLE" });
    expect(pickSpell(input([13], 1, 3), 14n)).toEqual({ kind: "refuse", key: "SQUAD_SELECT_SPELL_NO_LONGER_ELIGIBLE" });
  });
});
