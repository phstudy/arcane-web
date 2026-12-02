// The collection's other tabs on synthetic gamedata: the spells (cards, order, filters, what can be upgraded), the
// spell upgrade view's model, the emotes (deck first, then the others owned first), the deck an equip sends, and the
// talisman pages (owned-set pages, empty pages left out, order, filter).
import { describe, expect, test } from "vitest";
import { canUpgradeSpell, sortSpells, spellCards, spellEntries, spellList, spellMaterial, spellShardsRequired } from "../../src/screens/spell-collection";
import { spellModel } from "../../src/screens/spell-upgrade";
import { deckWith, emoteSlots } from "../../src/screens/emote-inventory";
import { filterPins, pinFilters, pinPages } from "../../src/screens/pin-collection";
import { pinDetails } from "../../src/screens/pin-details";
import { ownedBy } from "../../src/screens/unit-upgrades";
import { EMOTE, GOLD, LOC, PIN_ITEM, SPELL, SPELL_SHARDS, gamedata, playerWith } from "../support/unit-gamedata";

describe("spells tab", () => {
  test("a spell not owned shows level 1, its shards towards unlocking and the lock until they are on hand", async () => {
    const gd = await gamedata();
    const def = gd.byId("spell").get(SPELL)!;
    expect(spellMaterial(gd, def)).toBe(SPELL_SHARDS);
    expect(spellShardsRequired(gd, def, 0)).toBe(30);
    expect(spellShardsRequired(gd, def, 2)).toBe(0); // at the last level
    const few = playerWith([], { [SPELL_SHARDS]: 12 });
    const [card] = spellCards(spellList(spellEntries(gd, few, ownedBy(few)), -1, LOC), LOC);
    expect(card).toMatchObject({ id: SPELL, level: 1, locked: true, progress: { fill: 0.4 } });
    expect(card!.progress.text).toMatch(/^12 .* 30$/);
    const enough = playerWith([], { [SPELL_SHARDS]: 30 });
    expect(spellCards(spellEntries(gd, enough, ownedBy(enough)), LOC)[0]!.locked).toBe(false);
  });

  test("an owned spell's next level needs its whole recipe, gold included; the last level shows MAXED", async () => {
    const gd = await gamedata();
    const def = gd.byId("spell").get(SPELL)!;
    expect(canUpgradeSpell(def, 1, ownedBy(playerWith([], { [SPELL_SHARDS]: 60 })))).toBe(false);
    expect(canUpgradeSpell(def, 1, ownedBy(playerWith([], { [SPELL_SHARDS]: 60, [GOLD]: 500 })))).toBe(true);
    const maxed = playerWith([], {});
    maxed.spellInventory = [{ definitionId: BigInt(SPELL), level: 2n } as (typeof maxed.spellInventory)[number]];
    const [card] = spellCards(spellEntries(gd, maxed, ownedBy(maxed)), LOC);
    expect(card).toMatchObject({ level: 2, locked: false, progress: { fill: 1 } });
  });

  test("owned spells come first (upgradeable, then most shards, then name); the filters keep owned or not owned", async () => {
    const gd = await gamedata();
    const e = (id: number, owned: boolean, canUpgrade: boolean, shards: number, nameKey: string) => ({ id, def: { id, nameKey }, owned: owned ? ({} as never) : undefined, level: owned ? 1 : 0, shards, required: 1, canUpgrade });
    const order = sortSpells([e(1, false, false, 0, "A"), e(2, true, false, 5, "B"), e(3, true, true, 0, "C"), e(4, true, false, 9, "D")], LOC).map((x) => x.id);
    expect(order).toEqual([3, 4, 2, 1]);
    const p = playerWith([], {});
    const entries = spellEntries(gd, p, ownedBy(p));
    expect(spellList(entries, 0, LOC)).toEqual([]); // UNLOCKED: none owned
    expect(spellList(entries, 1, LOC).map((x) => x.id)).toEqual([SPELL]); // LOCKED
  });

  test("the upgrade view's model: UNLOCK for a spell not owned, its first level selected, no requirements", async () => {
    const gd = await gamedata();
    const p = playerWith([], { [SPELL_SHARDS]: 10 });
    const m = spellModel(gd, p, [BigInt(SPELL)], 0, LOC, ownedBy(p));
    expect(m).toMatchObject({ current: 0, selected: 0, earned: false, requirements: null, prevent: ["missing-ingredients"], ability: { id: SPELL } });
    expect(m.levels).toHaveLength(2);
    expect(m.currentDescription).toBe("Hits 2 foes.");
    expect(m.ingredients[0]!.label).toMatch(/^10 .* 30$/);
    p.spellInventory = [{ definitionId: BigInt(SPELL), level: 1n } as (typeof p.spellInventory)[number]];
    const owned = spellModel(gd, p, [BigInt(SPELL)], 0, LOC, ownedBy(p));
    expect(owned).toMatchObject({ current: 1, selected: 1, earned: false });
  });
});

describe("emotes tab", () => {
  test("the deck's five slots come first, then the emotes shown in the inventory or owned, not those in the deck", async () => {
    const gd = await gamedata();
    const p = playerWith([], { [EMOTE]: 1 });
    const slots = emoteSlots(gd, p, ownedBy(p), LOC);
    expect(slots.map((s) => [s.id, s.deckSlot, s.owned])).toEqual([[0, 0, false], [0, 1, false], [0, 2, false], [0, 3, false], [0, 4, false], [EMOTE, -1, true]]);
    p.emoteDeck = [BigInt(EMOTE)];
    expect(emoteSlots(gd, p, ownedBy(p), LOC).map((s) => s.id)).toEqual([EMOTE, 0, 0, 0, 0]);
  });

  test("equipping puts the emote in the chosen slot and takes it out of the slot it held", () => {
    expect(deckWith([], 2, 9)).toEqual([0n, 0n, 9n, 0n, 0n]);
    expect(deckWith([9n, 4n], 3, 9)).toEqual([0n, 4n, 0n, 9n, 0n]);
  });
});

describe("talismans tab", () => {
  test("pages by sort order, empty ones out, the owned-set pages listing what is owned and coming last", async () => {
    const gd = await gamedata();
    const none = pinPages(gd, ownedBy(playerWith([], {})));
    expect(none.map((p) => p.titleKey)).toEqual(["PAGE_A", "PAGE_B"]);
    expect(none[0]!.pins[0]).toMatchObject({ owned: false, obscured: true });
    (gd.byId("inventoryItem").get(PIN_ITEM) as Record<string, unknown>).type = "LIMITED_PIN";
    const some = pinPages(gd, ownedBy(playerWith([], { [PIN_ITEM]: 1 })));
    expect(some.map((p) => p.titleKey)).toEqual(["PAGE_A", "PAGE_B", "PAGE_LIMITED"]);
    expect(some[2]!.pins).toEqual([expect.objectContaining({ id: PIN_ITEM, owned: true })]);
    expect(pinFilters(some)).toEqual(["PAGE_A", "PAGE_B", "PAGE_LIMITED"]);
    expect(filterPins(some, 1).map((p) => p.titleKey)).toEqual(["PAGE_B"]);
    expect(filterPins(some, -1)).toHaveLength(3);
  });
});

describe("talisman details", () => {
  test("names the talisman, and offers it as the profile icon only while owned and not already shown", async () => {
    const gd = await gamedata();
    const row = gd.byId("inventoryItem").get(PIN_ITEM) as Record<string, unknown>;
    row.nameKey = "HERO_NAME";
    const none = ownedBy(playerWith([], {}));
    const some = ownedBy(playerWith([], { [PIN_ITEM]: 1 }));
    expect(pinDetails(gd, LOC, none, { id: PIN_ITEM, obscured: false }, 0n)).toMatchObject({ name: "HERO", icon: "icons_pins/pin", owned: false, canUseAsAvatar: false });
    expect(pinDetails(gd, LOC, some, { id: PIN_ITEM, obscured: true }, 0n)).toMatchObject({ owned: true, obscured: true, canUseAsAvatar: true });
    expect(pinDetails(gd, LOC, some, { id: PIN_ITEM, obscured: false }, BigInt(PIN_ITEM)).canUseAsAvatar).toBe(false);
  });
});
