import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { Gamedata } from "../../src/content/gamedata";
import { Loc } from "../../src/content/loc";
import { featureId } from "../../src/content/lockable-features";
import { PlayerSchema, ShipmentItemSchema, ShipmentSchema, type Shipment } from "../../src/gen/serverproto_pb";
import { buyAllTotals } from "../../src/screens/exchange-bindings";
import { exchangeView, initialShipment, offerTap, ownedText, rotated, shipmentIdFor, sortShipments, tokensMaxed } from "../../src/screens/exchange-data";

const NOW = 1_800_000_000;
const TOKENS = 501;
const UNIT = 7;
const STAMINA = 900;
const loc = new Loc(
  new Map([
    ["ITEM_OWNED_MAX_SHORT", "Max"],
    ["EXCHANGE_MAX", "MAX"],
    ["T_PREMIUM", "PREMIUM EXCHANGE"],
    ["LOCKED", "Requires Player Level 15"],
    ["TOK", "HERO TOKENS"],
  ]),
);
const gd = () =>
  Gamedata.load(
    {
      tables: async () => ({
        inventoryItem: [
          { id: 31, icon: "icons/gems" },
          { id: TOKENS, icon: "icons/tokens", nameKey: "TOK", isExclusive: true },
          { id: 13, icon: "icons/gold" },
          { id: STAMINA, icon: "icons/stamina" },
          { id: 44, icon: "icons/capped" },
        ],
        unit: [{ id: UNIT, promotionMaterial: TOKENS, unlockRarity: 2 }],
        // reaching rarity n costs recipe[n].tokens
        unitPromotionTable: [{ id: 1, rarityLevelRecipe: [{}, { promotionMaterialCount: 10 }, { promotionMaterialCount: 20 }, { promotionMaterialCount: 50 }] }],
        constants: [{ unitPromotionTableRef: 1, itemCaps: [{ item: 44, cap: 100 }, { item: STAMINA, cap: 5 }], currencyIds: { ltaStamina: STAMINA, shardShop: 13 }, shipmentIds: { tower: 777, koth: 888 } }],
        shipmentNameMap: [{ names: [{ shipmentDef: 2, nameKey: "T_PREMIUM" }] }],
        vipPerks: [{}],
      }),
    },
    loc,
    ["inventoryItem", "unit", "unitPromotionTable", "constants", "shipmentNameMap", "vipPerks"],
  );
const player = (init: MessageInitShape<typeof PlayerSchema> = {}) => create(PlayerSchema, init);
const shipment = (init: MessageInitShape<typeof ShipmentSchema>): Shipment => create(ShipmentSchema, init);

describe("the exchanges' order and the one opened", () => {
  test("by sort order, stable; the asked-for one, else the first", () => {
    const list = sortShipments([shipment({ defId: 1n, sortOrder: 25n }), shipment({ defId: 2n, sortOrder: 1n }), shipment({ defId: 3n, sortOrder: 25n })]);
    expect(list.map((s) => s.defId)).toEqual([2n, 1n, 3n]);
    expect(initialShipment(list, 3n)).toBe(2);
    expect(initialShipment(list, 99n)).toBe(0);
    expect(initialShipment(list, undefined)).toBe(0);
  });
  test("a feature's exchange comes from the gamedata's shipment ids", async () => {
    const g = await gd();
    expect(shipmentIdFor(g, "tower")).toBe(777n);
    expect(shipmentIdFor(g, "koth")).toBe(888n);
    expect(shipmentIdFor(g, "club")).toBe(0n);
  });
});

describe("owned counts", () => {
  test("a unit's tokens: owned / the next goal (unlocking: every star up to its unlock star; owned: the next star)", async () => {
    const g = await gd();
    expect(ownedText(TOKENS, player({ itemInventory: [{ id: BigInt(TOKENS), count: 4n }] }), g, loc)).toEqual({ text: "4 / 30", maxed: false });
    const owner = player({ itemInventory: [{ id: BigInt(TOKENS), count: 4n }], unitInventory: [{ definitionId: BigInt(UNIT), rarity: 2n }] });
    expect(ownedText(TOKENS, owner, g, loc)).toEqual({ text: "4 / 50", maxed: false });
  });
  test("tokens for every star left: the maximum; at the top star, Max", async () => {
    const g = await gd();
    const top = player({ itemInventory: [{ id: BigInt(TOKENS), count: 60n }], unitInventory: [{ definitionId: BigInt(UNIT), rarity: 2n }] });
    expect(ownedText(TOKENS, top, g, loc)).toEqual({ text: "60 / 50", maxed: true });
    const done = player({ unitInventory: [{ definitionId: BigInt(UNIT), rarity: 3n }] });
    expect(ownedText(TOKENS, done, g, loc)).toEqual({ text: "Max", maxed: true });
    expect(tokensMaxed(TOKENS, top, g)).toBe(true);
    expect(tokensMaxed(TOKENS, player({ itemInventory: [{ id: BigInt(TOKENS), count: 79n }] }), g)).toBe(false);
  });
  test("other items: the plain count (abbreviated), or the cap once reached; a given text for the max", async () => {
    const g = await gd();
    expect(ownedText(13, player({ itemInventory: [{ id: 13n, count: 1_234_567n }] }), g, loc).text).toBe("1.23 M");
    expect(ownedText(44, player({ itemInventory: [{ id: 44n, count: 100n }] }), g, loc)).toEqual({ text: "100 / 100", maxed: true });
    expect(ownedText(STAMINA, player({ itemInventory: [{ id: BigInt(STAMINA), count: 5n }] }), g, loc, "EXCHANGE_MAX")).toEqual({ text: "MAX", maxed: true });
  });
});

describe("the exchange view", () => {
  const offers = [
    { id: "a", item: { itemId: BigInt(TOKENS), count: 6n }, cost: { itemId: 31n, count: 900n }, onSale: true },
    { id: "b", item: { itemId: 13n, count: 5000n }, cost: { itemId: 31n, count: 1350n }, purchased: true },
    { id: "c", item: { itemId: 13n, count: 10n }, cost: { itemId: 13n, count: 7n }, isLocked: true, lockedKey: "LOCKED" },
    { id: "d", storeItem: { id: 55n, nameKey: "TOK", mainImage: "store/pack" }, cost: { itemId: 31n, count: 50n } },
    { id: "e", item: { itemId: BigInt(STAMINA), count: 1n }, cost: { itemId: 31n, count: 5n } },
  ];
  const list = [
    shipment({ defId: 2n, iconAsset: "icons/premium", refreshCost: { itemId: 31n, count: 50n }, allowRefresh: true, allowVipBuyAll: true, resetTimestamp: BigInt(NOW + 600), items: offers }),
    shipment({ defId: 3n, iconAsset: "icons/pvp", isLocked: true, lockedKey: "LOCKED", occasionExpireTimestamp: BigInt(NOW + 60) }),
  ];

  test("tabs, the title, the footer and every offer's card", async () => {
    const g = await gd();
    const p = player({ itemInventory: [{ id: BigInt(STAMINA), count: 5n }] });
    const v = exchangeView(list, 0, p, g, loc, NOW);
    expect(v.tabs).toEqual([
      { icon: "icons/premium", locked: false },
      { icon: "icons/pvp", locked: true },
    ]);
    expect(v.title).toBe("PREMIUM EXCHANGE");
    expect([v.closes, v.refreshable, v.resets, v.refresh]).toEqual([null, true, NOW + 600, { count: "50", icon: "icons/gems", itemId: 31 }]);
    // BUY ALL needs the VIP feature open
    expect(v.buyAll).toEqual({ shown: false, vip: false });
    expect(v.offers.map((o) => [o.name, o.count, o.owned, o.cost, o.sale, o.purchased, o.locked, o.maxed, o.exclusive])).toEqual([
      ["HERO TOKENS", "6", "0 / 30", "900", true, false, false, false, true],
      ["", "5,000", "0", "1,350", false, true, false, false, false],
      ["", "10", "0", "7", false, false, true, false, false],
      ["HERO TOKENS", "", null, "50", false, false, false, false, false],
      ["", "1", "MAX", "5", false, false, false, true, false],
    ]);
    expect(v.offers[3]!.packImage).toBe("store/pack");
    expect(exchangeView(list, 1, p, g, loc, NOW).closes).toBe(NOW + 60);
  });
  test("BUY ALL: with the VIP feature; a VIP player sees the totals of what is not bought yet (locked offers too)", async () => {
    const g = await gd();
    const vipFeature = BigInt(featureId("VIP"));
    const notVip = exchangeView(list, 0, player({ unlockedFeatures: [vipFeature] }), g, loc, NOW);
    expect(notVip.buyAll).toEqual({ shown: true, vip: false });
    const vip = exchangeView(list, 0, player({ unlockedFeatures: [vipFeature], vipExpireTimestamp: BigInt(NOW + 100) }), g, loc, NOW);
    expect(vip.buyAll).toEqual({ shown: true, vip: true });
    expect(buyAllTotals(vip).map((t) => [t.costId, t.total])).toEqual([[31, 955n], [13, 7n]]);
  });
  test("an offer's tap: locked says why, VIP-only leads to VIP, an item opens its buy popup, a pack its details, sold does nothing", () => {
    const o = (init: MessageInitShape<typeof ShipmentItemSchema>) => offerTap(create(ShipmentItemSchema, init), loc);
    expect(o(offers[2]!)).toEqual({ kind: "locked", text: "Requires Player Level 15" });
    expect(o({ ...offers[0]!, isVipLocked: true })).toEqual({ kind: "vip" });
    expect(o(offers[0]!)).toEqual({ kind: "buy" });
    expect(o(offers[3]!)).toEqual({ kind: "pack" });
    expect(o(offers[1]!)).toEqual({ kind: "none" });
  });
  test("an exchange is asked for again three seconds after it rotated", () => {
    expect(rotated(list[0]!, NOW + 602)).toBe(false);
    expect(rotated(list[0]!, NOW + 603)).toBe(true);
    expect(rotated(list[1]!, NOW + 10_000)).toBe(false);
  });
});
