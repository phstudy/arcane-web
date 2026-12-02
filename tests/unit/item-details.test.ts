import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { Gamedata, type GamedataSource } from "../../src/content/gamedata";
import { featureId } from "../../src/content/lockable-features";
import { Loc } from "../../src/content/loc";
import { ClubInventoryItemTrackerSchema, InventoryItemSchema, PlayerSchema, UnitSchema } from "../../src/gen/serverproto_pb";
import { applyItemDetails, deepLinkOf, ITEM_DETAILS, ITEM_DETAILS_TABLES, itemDetails, itemDetailsTap, itemDetailsTexts } from "../../src/screens/item-details";
import { build, label, other, raw, view } from "../support/ui-tree";

const GEAR = 5001;
const COIN = 13;
const CLUB = 77;
const tables: Record<string, unknown[]> = {
  constants: [{ itemCaps: [{ item: CLUB, cap: 500 }], currencyIds: { clubCurrencies: [{ itemId: CLUB, maxPersonalDailyLimit: 1000 }] } }],
  // unit 1's first gear tier wants the gear piece in slot 0; unit 2's wants another piece
  unit: [
    { id: 1, gearTiers: [{ slot: [{ gearItem: GEAR }, { gearItem: 6000 }] }] },
    { id: 2, gearTiers: [{ slot: [{ gearItem: 6000 }] }] },
  ],
  inventoryItem: [
    { id: GEAR, type: "UNIT_GEAR", nameKey: "GEAR_NAME", descriptionKey: "GEAR_DESC", icon: "icons_gear/g", deepLinkLocation: "INVALID" },
    { id: COIN, type: "CURRENCY", nameKey: "GOLD", descriptionKey: "GOLD_DESC", icon: "icons_currency/gold", deepLinkLocation: "STORE" },
    { id: CLUB, type: "CURRENCY", nameKey: "CLUB_COIN", descriptionKey: "CLUB_DESC", icon: "icons_club/coin", isClubInventoryExclusive: true, deepLinkLocation: "CLUB_HUB" },
  ],
};
const source: GamedataSource = { tables: async (names) => Object.fromEntries(names.filter((n) => n in tables).map((n) => [n, tables[n]])) };
const loc = { t: (k: string) => `t(${k})` };
const player = (p: { find?: boolean; club?: string } = {}) =>
  create(PlayerSchema, { itemInventory: [create(InventoryItemSchema, { id: BigInt(GEAR), count: 3n })], unlockedFeatures: p.find === false ? [] : [BigInt(featureId("ITEM_FIND"))], clubId: p.club ?? "" });

describe("inventory item details", () => {
  test("a gear piece: its name, description and count; FIND (locked while item find is); no GO without a deep link", async () => {
    const gd = await Gamedata.load(source, new Loc(new Map()), ITEM_DETAILS_TABLES);
    const d = itemDetails(gd, player(), GEAR, loc)!;
    expect([d.name, d.description, d.owned, d.find, d.go, d.joinClub]).toEqual(["t(GEAR_NAME)", "t(GEAR_DESC)", "3", { shown: true, unlocked: true }, { shown: false, link: 0 }, false]);
    expect(itemDetails(gd, player({ find: false }), GEAR, loc)!.find).toEqual({ shown: true, unlocked: false });
    expect(itemDetails(gd, player(), GEAR, loc, { allowNavigateAway: false })!.find.shown).toBe(false);
  });

  test("a gear piece lists the units whose current gear still needs it (an equipped slot or the unit ignored: not)", async () => {
    const gd = await Gamedata.load(source, new Loc(new Map()), ITEM_DETAILS_TABLES);
    const unit = (id: bigint, equipped: boolean[], power = 10n) => create(UnitSchema, { definitionId: id, gearTier: 1n, gearSlotEquipped: equipped, powerRating: power });
    const p = create(PlayerSchema, { unitInventory: [unit(1n, [false, false]), unit(2n, [false])] });
    expect(itemDetails(gd, p, GEAR, loc)!.usedBy?.map((c) => c.definitionId)).toEqual([1n]);
    expect(itemDetails(gd, p, GEAR, loc, { ignoreUnit: 1n })!.usedBy).toEqual([]);
    expect(itemDetails(gd, create(PlayerSchema, { unitInventory: [unit(1n, [true, false])] }), GEAR, loc)!.usedBy).toEqual([]);
    expect(itemDetails(gd, p, COIN, loc)!.usedBy).toBeNull();
  });

  test("a club item: the player's amount earned today against the daily limit, its reset a day after the last one that passed", async () => {
    const gd = await Gamedata.load(source, new Loc(new Map()), ITEM_DETAILS_TABLES);
    const tracker = create(ClubInventoryItemTrackerSchema, { id: BigInt(CLUB), personalDailyLimitedAmountEarned: 30n, personalDailyLimitedAmountExpirationTimestamp: 1000n });
    const d = itemDetails(gd, create(PlayerSchema, { clubId: "c", clubInventoryItemTrackers: [tracker] }), CLUB, loc, { now: 1000 + 86400 + 100 })!;
    expect([d.limit, d.reset]).toEqual(["30 / 1,000", 86400 - 100]);
    expect(itemDetails(gd, create(PlayerSchema, { clubId: "c" }), CLUB, loc)!).toMatchObject({ limit: "0 / 1,000", reset: null });
  });

  test("a currency has no FIND; its deep link is GO (while item find is unlocked); a club item without a club offers JOIN CLUB", async () => {
    const gd = await Gamedata.load(source, new Loc(new Map()), ITEM_DETAILS_TABLES);
    const coin = itemDetails(gd, player(), COIN, loc)!;
    expect([coin.find.shown, coin.go]).toEqual([false, { shown: true, link: 10 }]);
    expect(itemDetails(gd, player({ find: false }), COIN, loc)!.go.shown).toBe(false);
    const club = itemDetails(gd, player(), CLUB, loc, { clubCount: 20n })!;
    expect([club.club, club.owned, club.go.shown, club.find.shown, club.joinClub]).toEqual([true, "20 / 500", false, false, true]);
    // a club item in a club: FIND and GO by club membership alone (item find locked, no navigating away do not hide them)
    const inClub = itemDetails(gd, player({ club: "c", find: false }), CLUB, loc, { allowNavigateAway: false })!;
    expect([inClub.go, inClub.find.shown, inClub.joinClub]).toEqual([{ shown: true, link: 16 }, true, false]);
    expect(deepLinkOf({ deepLinkLocation: "SOCIAL_PVP" })).toBe(32);
  });

  test("the view: the buttons the item has; close button and scrim close, FIND finds", async () => {
    const gd = await Gamedata.load(source, new Loc(new Map()), ITEM_DETAILS_TABLES);
    const paths = [ITEM_DETAILS.name, ITEM_DETAILS.description, ITEM_DETAILS.owned, ITEM_DETAILS.clubOwned];
    const tree = view(
      ITEM_DETAILS.window,
      build("V", {
        ...Object.fromEntries(paths.map((p) => [p, [label()]])),
        [ITEM_DETAILS.icon]: [raw()],
        ...Object.fromEntries([ITEM_DETAILS.scrim, ITEM_DETAILS.close, ...ITEM_DETAILS.overlays, ITEM_DETAILS.clubLock, ITEM_DETAILS.personal, ITEM_DETAILS.club, ITEM_DETAILS.clubReset, ITEM_DETAILS.find, ITEM_DETAILS.findLock, ITEM_DETAILS.request, ITEM_DETAILS.go, ITEM_DETAILS.joinClub, ITEM_DETAILS.gearIndicator, ITEM_DETAILS.vip, ITEM_DETAILS.usedBy, ITEM_DETAILS.usedByEmpty, ITEM_DETAILS.usedByContent].map((p) => [p, [other("X")]])),
      }),
    );
    const d = itemDetails(gd, player(), GEAR, loc)!;
    applyItemDetails(tree, d, new Map());
    expect(itemDetailsTexts(tree)).toMatchObject({ name: "t(GEAR_NAME)", owned: "3", buttons: ["find"] });
    const root = tree.root;
    expect(itemDetailsTap(tree, [root.find(ITEM_DETAILS.find), root.find(ITEM_DETAILS.window), root.find(ITEM_DETAILS.scrim), root], d)).toBe("find");
    expect(itemDetailsTap(tree, [root.find(ITEM_DETAILS.close), root.find(ITEM_DETAILS.window), root], d)).toBe("close");
    expect(itemDetailsTap(tree, [root.find(ITEM_DETAILS.scrim), root], d)).toBe("close");
    expect(itemDetailsTap(tree, [root.find(ITEM_DETAILS.window), root.find(ITEM_DETAILS.scrim), root], d)).toBeNull();
    // a VIP-only item's marker opens the store's VIP offer; for another item it is no button
    const onVip = [root.find(ITEM_DETAILS.vip), root.find(ITEM_DETAILS.window), root];
    expect(itemDetailsTap(tree, onVip, { ...d, vip: true })).toBe("vip");
    expect(itemDetailsTap(tree, onVip, d)).toBeNull();
  });
});

describe("item details REQUEST", () => {
  test("a donatable item in a club shows REQUEST, waiting until the next request is due; its tap goes even then", async () => {
    const t: Record<string, unknown[]> = { ...tables, inventoryItem: [...tables.inventoryItem!, { id: 9, type: "UNIT_GEAR_INGREDIENT", nameKey: "N", descriptionKey: "D", icon: "i/x", canBeDonated: true }] };
    const gd = await Gamedata.load({ tables: async (names) => Object.fromEntries(names.filter((n) => n in t).map((n) => [n, t[n]])) }, new Loc(new Map()), ITEM_DETAILS_TABLES);
    const inClub = create(PlayerSchema, { clubId: "c", nextClubItemRequestTimestamp: 100n });
    expect(itemDetails(gd, inClub, 9, loc, { now: 40 })!.request).toEqual({ shown: true, wait: 60 });
    expect(itemDetails(gd, inClub, 9, loc, { now: 200 })!.request).toEqual({ shown: true, wait: 0 });
    expect(itemDetails(gd, create(PlayerSchema, {}), 9, loc)!.request.shown).toBe(false);
    expect(itemDetails(gd, inClub, GEAR, loc)!.request.shown).toBe(false);
    expect(itemDetails(gd, inClub, 9, loc, { allowNavigateAway: false })!.request.shown).toBe(false);
  });

  test("an emote item plays its emote over its icon (its prefab); other items have none", async () => {
    const t: Record<string, unknown[]> = { ...tables, inventoryItem: [...tables.inventoryItem!, { id: 8, type: "EMOTE", nameKey: "E", icon: "i/e", subData_type: "EmoteSubData", subData: { prefab: "emotes_a/emote_wave" } }] };
    const gd = await Gamedata.load({ tables: async (names) => Object.fromEntries(names.filter((n) => n in t).map((n) => [n, t[n]])) }, new Loc(new Map()), ITEM_DETAILS_TABLES);
    expect(itemDetails(gd, player(), 8, loc)?.emote).toBe("emotes_a/emote_wave");
    expect(itemDetails(gd, player(), GEAR, loc)?.emote).toBeUndefined();
  });
});
