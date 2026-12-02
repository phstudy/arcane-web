import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { InventoryItemSchema } from "../../src/gen/serverproto_pb";
import { noteCardUnlocks, readShownCards, waitingCardUnlocks, type CardUnlocks } from "../../src/screens/card-unlocks";
import { homePopup } from "../../src/screens/home-popups";
import { gamedata, GOLD, HERO, heroUnit, playerWith, SPELL, SPELL_SHARDS, TOKENS } from "../support/unit-gamedata";

const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) } as unknown as Storage;
};
const item = (id: number) => create(InventoryItemSchema, { id: BigInt(id), count: 1n });

describe("card unlock tracker", () => {
  test("a unit whose shards came and that can be unlocked now, and a spell now on hand, once per account", async () => {
    const gd = await gamedata();
    const store = memory();
    const pending: CardUnlocks = { units: [], spells: [] };
    const poor = playerWith([], { [TOKENS]: 1, [GOLD]: 0 });
    noteCardUnlocks(pending, poor, [item(TOKENS)], gd, store);
    expect(pending).toEqual({ units: [], spells: [] });
    const rich = playerWith([], { [TOKENS]: 100_000, [GOLD]: 10_000_000, [SPELL_SHARDS]: 30 });
    // items that are not a unit's shards bring no unit
    noteCardUnlocks(pending, rich, [item(GOLD)], gd, store);
    expect(pending).toEqual({ units: [], spells: [SPELL] });
    noteCardUnlocks(pending, rich, [item(TOKENS)], gd, store);
    expect(pending).toEqual({ units: [HERO], spells: [SPELL] });
    expect([...readShownCards(String(rich.id), store)].sort()).toEqual([String(HERO), String(SPELL)].sort());
    // shown already: a later change does not bring them again
    const again: CardUnlocks = { units: [], spells: [] };
    noteCardUnlocks(again, rich, [item(TOKENS)], gd, store);
    expect(again).toEqual({ units: [], spells: [] });
  });

  test("an unlocked card no longer waits", () => {
    const pending: CardUnlocks = { units: [HERO], spells: [SPELL] };
    const p = playerWith([heroUnit()], {});
    expect(waitingCardUnlocks(pending, p)).toEqual({ units: [], spells: [SPELL] });
  });

  test("home's order: deep link, passholder level up, card unlocks, then the daily login", () => {
    const player = playerWith([], {});
    const base = { player, passportLevelUp: undefined, guideShowing: false, now: 0 };
    expect(homePopup({ ...base, cardUnlocks: true })).toEqual({ kind: "cardUnlocks" });
    expect(homePopup({ ...base, cardUnlocks: true, deepLink: 3 })).toEqual({ kind: "deepLink", location: 3 });
    expect(homePopup({ ...base, cardUnlocks: true, passportLevelUp: {} as never })?.kind).toBe("passportLevelUp");
    expect(homePopup({ ...base, cardUnlocks: true, guideShowing: true })).toBeNull();
  });
});
