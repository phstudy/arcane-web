// Where a tap on a currency header's item goes, in the game's order.
import { describe, expect, test } from "vitest";
import { Gamedata } from "../../src/content/gamedata";
import { Loc } from "../../src/content/loc";
import { headerItemAction } from "../../src/screens/header-energy";

const ENERGY = 1, GEMS = 31, GOLD = 13, STAMINA = 50, GRAND = 60, TICKET = 70, POINT = 71, LINKED = 80, PLAIN = 90, GRAND_LINKED = 61;
const gamedata = (grand = GRAND) =>
  Gamedata.load(
    {
      tables: async () => ({
        inventoryItem: [
          { id: ENERGY, type: "ENERGY", deepLinkLocation: "STORE" },
          { id: GEMS, type: "CURRENCY", deepLinkLocation: "INVALID" },
          { id: GOLD, type: "CURRENCY", deepLinkLocation: "STORE" },
          { id: STAMINA, type: "LIMITED_TIME_ARENA_STAMINA", deepLinkLocation: "INVALID" },
          { id: GRAND, type: "CURRENCY", deepLinkLocation: "INVALID" },
          { id: GRAND_LINKED, type: "CURRENCY", deepLinkLocation: "STORE" },
          { id: TICKET, type: "BATTLE_TICKET", deepLinkLocation: "INVALID" },
          { id: POINT, type: "MILESTONE_POINT", deepLinkLocation: "INVALID" },
          { id: LINKED, type: "CURRENCY", deepLinkLocation: "SHIPMENTS" },
          { id: PLAIN, type: "CURRENCY", deepLinkLocation: "INVALID" },
        ],
        constants: [
          {
            currencyIds: { premium: GEMS, grind: GOLD, ltaStamina: STAMINA, grandCampaign: grand },
            storeTabs: { premiumCurrencyTab: 500, grindCurrencyDeepLinkStoreItem: 600 },
            shipmentIds: { koth: 700 },
          },
        ],
      }),
    },
    new Loc(new Map()),
    ["inventoryItem", "constants"],
  );

describe("headerItemAction", () => {
  test("each header item goes where the game's header sends it", async () => {
    const gd = await gamedata();
    expect(headerItemAction(gd, ENERGY, false)).toEqual({ kind: "energy" });
    expect(headerItemAction(gd, GEMS, false)).toEqual({ kind: "storeTab", tab: 500n });
    // the grind currency's store offer comes before its own deep link
    expect(headerItemAction(gd, GOLD, false)).toEqual({ kind: "storeItem", item: 600n });
    expect(headerItemAction(gd, LINKED, false)).toEqual({ kind: "details" });
    expect(headerItemAction(gd, STAMINA, false)).toEqual({ kind: "shipment", shipment: 700n });
    expect(headerItemAction(gd, TICKET, false)).toEqual({ kind: "details" });
    expect(headerItemAction(gd, POINT, false)).toEqual({ kind: "details" });
    expect(headerItemAction(gd, GRAND, false)).toEqual({ kind: "storeCost", costItem: BigInt(GRAND) });
    expect(headerItemAction(gd, PLAIN, false)).toBeNull();
  });

  test("once the store has shown, an item the header would leave alone opens its details", async () => {
    const gd = await gamedata();
    expect(headerItemAction(gd, PLAIN, true)).toEqual({ kind: "details" });
    // and so does the grand campaign currency (its store branch comes after)
    expect(headerItemAction(gd, GRAND, true)).toEqual({ kind: "details" });
    // the branches before it stay
    expect(headerItemAction(gd, GEMS, true)).toEqual({ kind: "storeTab", tab: 500n });
    expect(headerItemAction(gd, STAMINA, true)).toEqual({ kind: "shipment", shipment: 700n });
  });

  test("a grand campaign currency with a deep link opens its details (the deep link comes first)", async () => {
    const gd = await gamedata(GRAND_LINKED);
    expect(headerItemAction(gd, GRAND_LINKED, false)).toEqual({ kind: "details" });
  });
});
