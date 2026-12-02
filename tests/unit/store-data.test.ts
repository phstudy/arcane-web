import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { Gamedata } from "../../src/content/gamedata";
import { Loc } from "../../src/content/loc";
import { InventoryDeltaSchema, PurchaseLimitGranularity, StoreItemSchema, StoreItemSize, StoreResponseSchema, type StoreItem } from "../../src/gen/serverproto_pb";
import { grantedItems } from "../../src/screens/reward-claims";
import { buyButtonOf, cooldownEnd, Restock, groupPages, itemView, pageCards, pressOf, limitText, previewsOf, shownTabs, soldOut, storePageOf, tabHasFreeNow } from "../../src/screens/store-data";

const NOW = 1_800_000_000;
/** the server's "no limit" end: year 1 as a signed count */
const NO_LIMIT = 18446744011573954816n;
const loc = new Loc(
  new Map([
    ["ITEM_AVAILABLE_LIMIT_DAILY", "{0} / {1} DAILY LIMIT"],
    ["ITEM_AVAILABLE_LIMIT_LIFETIME", "{0} / {1} AVAILABLE"],
    ["ITEM_AVAILABLE_MSG_OUT_OF_STOCK", "OUT OF STOCK"],
    ["N", "GEMS"],
    ["SUB", "Lots of gems"],
    ["SUB_SO", "Offer text"],
  ]),
);
const gd = () =>
  Gamedata.load({ tables: async () => ({ inventoryItem: [{ id: 31, icon: "icons/gems" }, { id: 13, icon: "icons/gold" }, { id: 77, icon: "icons/shard" }] }) }, loc, ["inventoryItem"]);
const item = (init: MessageInitShape<typeof StoreItemSchema>): StoreItem => create(StoreItemSchema, { purchaseLimits: { limitElapsedTimestamp: NO_LIMIT }, ...(init as object) });

describe("shownTabs", () => {
  test("sorted by sort order; hidden, empty, grouped and exchange tabs left out; expired items dropped", () => {
    const res = create(StoreResponseSchema, {
      tabs: [
        { id: 1n, sortOrder: 70n, itemSize: StoreItemSize.MEDIUM_STORE_ITEM_SIZE, items: [{ id: 10n }] },
        { id: 2n, sortOrder: 10n, itemSize: StoreItemSize.SPECIAL_OFFER_STORE_ITEM_SIZE, items: [{ id: 20n }] },
        { id: 3n, sortOrder: 100n, itemSize: StoreItemSize.SQUARE_STORE_ITEM_SIZE, items: [{ id: 30n }, { id: 31n, expiry: BigInt(NOW - 5) }] },
        { id: 4n, sortOrder: 5n, itemSize: StoreItemSize.THIN_STORE_ITEM_SIZE, hidden: true, items: [{ id: 40n }] },
        { id: 5n, sortOrder: 6n, itemSize: StoreItemSize.THIN_STORE_ITEM_SIZE, items: [{ id: 50n, expiry: BigInt(NOW - 1) }] },
        { id: 6n, sortOrder: 110n, itemSize: StoreItemSize.SHIPMENT_STORE_ITEM_SIZE, items: [{ id: 60n }] },
        { id: 7n, sortOrder: 80n, itemSize: StoreItemSize.VIP_STORE_ITEM_SIZE, items: [{ id: 70n, expiry: BigInt(NOW + 100) }] },
      ],
    });
    const tabs = shownTabs(res, NOW);
    expect(tabs.map((t) => t.tab.id)).toEqual([1n, 7n, 3n]);
    expect(tabs[2]!.items.map((i) => i.id)).toEqual([30n]);
    // a store of given tabs (a showdown's): those alone, hidden or not
    expect(shownTabs(res, NOW, false, [4n, 3n]).map((t) => t.tab.id)).toEqual([4n, 3n]);
    expect(shownTabs(res, NOW, true).map((t) => t.tab.id)).toEqual([1n, 7n, 3n, 6n]);
  });

  test("the Sorcery Surge tab is in the column only while one of its pages is shown", () => {
    const res = (hidden: boolean) =>
      create(StoreResponseSchema, {
        tabs: [
          { id: 1n, sortOrder: 10n, itemSize: StoreItemSize.HYPER_DRIVE_GROUP, items: [{ id: 10n }] },
          { id: 2n, sortOrder: 20n, itemSize: StoreItemSize.HYPER_DRIVE, hidden, items: [{ id: 20n }] },
        ],
      });
    expect(shownTabs(res(false), NOW).map((t) => t.tab.id)).toEqual([1n]);
    expect(shownTabs(res(true), NOW)).toEqual([]);
  });

  test("a tab shows FREE while a free item in it can be taken now", () => {
    const free = item({ id: 1n, isFree: true });
    const cooling = item({ id: 2n, isFree: true, purchaseLimits: { limitElapsedTimestamp: BigInt(NOW + 3600) } });
    const tab = create(StoreResponseSchema, { tabs: [{ id: 1n }] }).tabs[0]!;
    expect(tabHasFreeNow({ tab, items: [free] }, NOW)).toBe(true);
    expect(tabHasFreeNow({ tab, items: [cooling] }, NOW)).toBe(false);
  });
});

describe("items", () => {
  test("the buy button: free, video, price (an other price when the player holds it), nothing for real money", () => {
    const held = (id: bigint) => (id === 77n ? 5n : 0n);
    expect(buyButtonOf(item({ isFree: true }), held)).toEqual({ kind: "free" });
    expect(buyButtonOf(item({ revSdkVideoAdType: 2 }), held)).toEqual({ kind: "ad" });
    expect(buyButtonOf(item({ cost: { itemId: 31n, count: 800n } }), held)).toEqual({ kind: "cost", itemId: 31n, count: 800n });
    expect(buyButtonOf(item({ cost: { itemId: 31n, count: 800n }, overrideCosts: [{ itemId: 77n, count: 9n }, { itemId: 77n, count: 5n }] }), held)).toEqual({ kind: "cost", itemId: 77n, count: 5n });
    expect(buyButtonOf(item({ iapProductIdAndroid: "x", cost: { itemId: 31n, count: 1n } }), held)).toEqual({ kind: "none" });
    expect(buyButtonOf(item({}), held)).toEqual({ kind: "none" });
  });

  test("a price the player is short of: disabled in a feature item, pressable in gold or gems (the store offers more)", () => {
    const held = (id: bigint) => (id === 77n ? 5n : 0n);
    expect(buyButtonOf(item({ cost: { itemId: 77n, count: 6n } }), held)).toEqual({ kind: "cost", itemId: 77n, count: 6n, short: true });
    expect(buyButtonOf(item({ cost: { itemId: 77n, count: 5n } }), held)).toEqual({ kind: "cost", itemId: 77n, count: 5n });
    expect(buyButtonOf(item({ cost: { itemId: 13n, count: 100n } }), held)).toEqual({ kind: "cost", itemId: 13n, count: 100n });
  });

  test("the limit line from the last limit: available / limit, daily or lifetime, out of stock", () => {
    const lim = (granularity: PurchaseLimitGranularity, count: number, remainingPurchases: number) => item({ purchaseLimits: { purchaseData: [{ granularity, count, remainingPurchases }] } });
    expect(limitText(lim(PurchaseLimitGranularity.DAY_PURCHASE_LIMIT_GRANULARITY, 0, 1), loc)).toBe("1 / 1 DAILY LIMIT");
    expect(limitText(lim(PurchaseLimitGranularity.LIFETIME_PURCHASE_LIMIT_GRANULARITY, 1, 3), loc)).toBe("2 / 3 AVAILABLE");
    expect(limitText(lim(PurchaseLimitGranularity.DAY_PURCHASE_LIMIT_GRANULARITY, 1, 1), loc)).toBe("OUT OF STOCK");
    expect(soldOut(lim(PurchaseLimitGranularity.DAY_PURCHASE_LIMIT_GRANULARITY, 1, 1))).toBe(true);
    expect(limitText(item({}), loc)).toBeNull();
    expect(limitText(item({ isPurchaseLimitsHidden: true, purchaseLimits: { purchaseData: [{ count: 0, remainingPurchases: 1 }] } }), loc)).toBeNull();
  });

  test("the server's no-limit end is long past; a future end is a cooldown", () => {
    expect(cooldownEnd(item({}), NOW)).toBeNull();
    expect(cooldownEnd(item({ purchaseLimits: { limitElapsedTimestamp: BigInt(NOW + 60) } }), NOW)).toBe(NOW + 60);
    expect(cooldownEnd(item({ purchaseLimits: { limitElapsedTimestamp: BigInt(NOW + 1) } }), NOW)).toBeNull();
  });

  test("previews: highlighted items the game data knows, with their count range", async () => {
    const it = item({ highlightedItems: [77n, 99n, 31n], itemCounts: [{ itemId: 77n, countMin: 1, countMax: 3 }, { itemId: 31n, countMin: 1500, countMax: 1500 }] });
    expect(previewsOf(it, await gd())).toEqual([
      { itemId: 77n, icon: "icons/shard", range: "1 - 3" },
      { itemId: 31n, icon: "icons/gems", range: "1,500" },
    ]);
  });

  test("the widget's view: texts, special offer overrides, price and icon, timer, VIP gems", async () => {
    const it = item({
      id: 5n,
      nameKey: "N",
      subtitleKey: "SUB",
      subtitleKeySpecialOfferOverride: "SUB_SO",
      mainImage: "a/b",
      mainImageSpecialOfferOverride: "c/d",
      cost: { itemId: 31n, count: 2500n },
      expiry: BigInt(NOW + 600),
      vipData: { initialReward: { itemId: 31n, count: 1000n }, dailyReward: { itemId: 31n, count: 150n }, totalReward: { itemId: 31n, count: 5500n } },
    });
    const v = itemView(it, await gd(), loc, () => 0n, NOW);
    expect(v).toMatchObject({ name: "GEMS", sticker: "", subtitle: "Lots of gems", image: "a/b", price: "2,500", priceIcon: "icons/gems", expiry: NOW + 600, cooldown: null });
    expect(v.vip).toEqual({ initial: "1,000", daily: "150", total: "5,500" });
    expect(itemView(it, await gd(), loc, () => 0n, NOW, true)).toMatchObject({ subtitle: "Offer text", image: "c/d" });
    expect(v.suppressConfirm).toBe(false);
    expect(itemView(item({ ...it, showDetailsForPurchaseConfirm: true }), await gd(), loc, () => 0n, NOW).suppressConfirm).toBe(true);
  });

  test("a purchase grants the delta's positive items, a level up's own delta after them", () => {
    const delta = create(InventoryDeltaSchema, { items: [{ id: 31n, count: -800n }, { id: 77n, count: 3n }], playerLevelUp: { playerLevel: 5n, inventoryDelta: { items: [{ id: 13n, count: 100n }] } } });
    expect(grantedItems(delta)).toEqual([
      { itemId: 77n, count: 3n },
      { itemId: 13n, count: 100n },
    ]);
  });
});

describe("pressOf", () => {
  const v = (button: ReturnType<typeof buyButtonOf>, extra: { cooldown?: number | null; suppressConfirm?: boolean } = {}) => ({ button, cooldown: null, suppressConfirm: false, ...extra });
  const price = { kind: "cost", itemId: 31n, count: 800n } as const;
  test("a price asks for CONFIRM, then buys; an item that suppresses the confirm buys on the first tap", () => {
    expect(pressOf(v(price), false, false)).toBe("confirm");
    expect(pressOf(v(price), false, true)).toBe("buy");
    expect(pressOf(v(price, { suppressConfirm: true }), false, false)).toBe("buy");
  });
  test("FREE buys at once; a video item buys at once (no video plays); refused while cooling down; nothing when sold out or without a button", () => {
    expect(pressOf(v({ kind: "free" }), false, false)).toBe("buy");
    expect(pressOf(v({ kind: "ad" }), false, false)).toBe("buy");
    expect(pressOf(v({ kind: "free" }, { cooldown: NOW + 60 }), false, false)).toBe("cooldown"); // refused with an alert
    expect(pressOf(v(price), true, true)).toBe("ignore");
    expect(pressOf(v({ kind: "none" }), false, false)).toBe("ignore");
  });
});

describe("group pages", () => {
  const res = create(StoreResponseSchema, {
    tabs: [
      { id: 1n, sortOrder: 50n, itemSize: StoreItemSize.HYPER_DRIVE_GROUP, items: [{ id: 10n }] },
      { id: 13n, sortOrder: 503n, itemSize: StoreItemSize.HYPER_DRIVE, items: [{ id: 30n }] },
      { id: 11n, sortOrder: 501n, itemSize: StoreItemSize.HYPER_DRIVE, items: [{ id: 11n }, { id: 12n }] },
      { id: 12n, sortOrder: 502n, itemSize: StoreItemSize.HYPER_DRIVE, hidden: true, items: [{ id: 20n }] },
      { id: 5n, sortOrder: 5n, itemSize: StoreItemSize.SPECIAL_OFFER_STORE_ITEM_SIZE, items: [{ id: 50n, isSpecialOffer: true }, { id: 51n }] },
      { id: 6n, sortOrder: 6n, itemSize: StoreItemSize.MAGIC_LEAP, items: [{ id: 60n }, { id: 61n }] },
      { id: 7n, sortOrder: 7n, itemSize: StoreItemSize.SPECIAL_OFFER_STORE_ITEM_SIZE, items: [{ id: 70n, expiry: BigInt(NOW - 1) }] },
    ],
  });
  const tab = (id: bigint) => res.tabs.find((t) => t.id === id)!;

  test("a group's pages: shown, sold and sorted; a hidden page only when a link asked for it", () => {
    expect(groupPages(res, NOW, "surge").map((p) => p.tab.id)).toEqual([11n, 13n]);
    expect(groupPages(res, NOW, "surge", [12n]).map((p) => p.tab.id)).toEqual([11n, 12n, 13n]);
    expect(groupPages(res, NOW, "special").map((p) => p.tab.id)).toEqual([5n, 6n]);
  });

  test("a page leads to its group's tab with that page selected; the group's own tab keeps the page", () => {
    expect(storePageOf(res, NOW, tab(13n))).toEqual({ shown: tab(1n), group: { kind: "surge", page: 1 } });
    expect(storePageOf(res, NOW, tab(1n))).toEqual({ shown: tab(1n), group: { kind: "surge", page: null } });
    // no special offer group tab in the store: a tab of its size stands in
    const special = storePageOf(res, NOW, tab(5n));
    expect(special.shown.itemSize).toBe(StoreItemSize.SPECIAL_OFFER_GROUP_STORE_ITEM_SIZE);
    expect(special.group).toEqual({ kind: "special", page: 0 });
    // a magic leap page shows as itself, selected among the special offer pages
    expect(storePageOf(res, NOW, tab(6n))).toEqual({ shown: tab(6n), group: { kind: "special", page: 1 } });
    const thin = create(StoreResponseSchema, { tabs: [{ id: 9n, itemSize: StoreItemSize.THIN_STORE_ITEM_SIZE }] }).tabs[0]!;
    expect(storePageOf(res, NOW, thin)).toEqual({ shown: thin, group: null });
  });

  test("the cards: a special offer page shows its first special offer large; a magic leap page lists its own", () => {
    const pages = groupPages(res, NOW, "special");
    const special = pageCards(StoreItemSize.SPECIAL_OFFER_GROUP_STORE_ITEM_SIZE, pages[0]);
    expect([special.large?.id, special.listed.map((i) => i.id)]).toEqual([50n, [51n]]);
    const leap = pageCards(StoreItemSize.SPECIAL_OFFER_GROUP_STORE_ITEM_SIZE, pages[1]);
    expect([leap.large, leap.listed.map((i) => i.id)]).toEqual([null, [60n, 61n]]);
    expect(pageCards(StoreItemSize.MAGIC_LEAP, pages[1]).listed.map((i) => i.id)).toEqual([60n, 61n]);
    expect(pageCards(StoreItemSize.HYPER_DRIVE_GROUP, groupPages(res, NOW, "surge")[0]).listed.map((i) => i.id)).toEqual([11n, 12n]);
    expect(pageCards(StoreItemSize.HYPER_DRIVE_GROUP, undefined)).toEqual({ large: null, listed: [] });
  });

  test("a card with a bundle description names it; an offer wall pack is marked", async () => {
    const g = await gd();
    const v = itemView(item({ id: 1n, magicLeapDesc: "SS_INFO", storePackType: 9 }), g, loc, () => 0n, NOW);
    expect([v.secondary, v.offerWall]).toEqual(["SS_INFO", false]);
    expect(itemView(item({ id: 2n, storePackType: 7 }), g, loc, () => 0n, NOW).offerWall).toBe(true);
  });
});

describe("restocking the shelves", () => {
  const store = (items: MessageInitShape<typeof StoreItemSchema>[]) => create(StoreResponseSchema, { tabs: [{ id: 1n, items: items.map(item) }] });

  test("an item expiring since the last check restocks once", () => {
    const r = new Restock();
    const s = store([{ id: 10n, expiry: BigInt(NOW + 2) }, { id: 11n }]);
    expect(r.due(s, NOW)).toBe(false);
    expect(r.due(s, NOW + 1)).toBe(false);
    expect(r.due(s, NOW + 2)).toBe(true);
    expect(r.due(s, NOW + 3)).toBe(false);
  });

  test("a purchase limit seen running runs out: restock; a limit not running when first seen never restocks", () => {
    const r = new Restock();
    const s = store([{ id: 10n, purchaseLimits: { limitElapsedTimestamp: BigInt(NOW + 5) } }, { id: 11n }]);
    expect(r.due(s, NOW)).toBe(false);
    expect(r.due(s, NOW + 4)).toBe(false);
    expect(r.due(s, NOW + 6)).toBe(true);
    expect(r.due(s, NOW + 7)).toBe(false);
    // after restocking, a store whose limits all ran out long ago restocks no more
    r.restocked();
    expect(r.due(s, NOW + 8)).toBe(false);
    expect(r.due(s, NOW + 9)).toBe(false);
  });
});
