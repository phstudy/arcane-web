// The store item details' drops (store-details.ts) on synthetic gamedata: the probability heading's wording (below
// 0.01 %, above 99.99 %, whole, two decimals; a club gift is certain), a drop of one item (its quantity range and how
// many are owned) and a drop of several (the three likeliest first with their chances, "+n MORE!" for the rest).
import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { ItemCountRangeSchema, StoreItemGrantOptionSchema, StoreItemGrantSchema, StoreItemResponseSchema } from "../../src/gen/serverproto_pb";
import { bindGiftReceiver, detailsPages, GIFT_RECEIVER, hyperdriveLines, percentText, STORE_DETAILS, storeDetails, type GiftReceiver } from "../../src/screens/store-details";
import { textOf, type ImageRef } from "../../src/ui/tree";
import { build, label, raw, view } from "../support/ui-tree";
import { GEMS, GOLD, gamedata } from "../support/unit-gamedata";

const loc = { t: (key: string, ...args: (string | number | bigint)[]) => (args.length ? `${key}(${args.join(",")})` : key) };
const KEYS = { low: "LOW", high: "HIGH", whole: "WHOLE", hundredths: "HUNDREDTHS" };
const option = (id: number, lo: number, hi: number, chance: number) =>
  create(StoreItemGrantOptionSchema, { item: create(ItemCountRangeSchema, { itemId: BigInt(id), countMin: lo, countMax: hi }), percentChance: chance });

describe("store item details", () => {
  test("a percentage is worded below 0.01, above 99.99, whole or with two decimals", () => {
    expect(percentText(0.005, loc, KEYS)).toBe("LOW");
    expect(percentText(99.995, loc, KEYS)).toBe("HIGH");
    expect(percentText(100, loc, KEYS)).toBe("WHOLE(100)");
    expect(percentText(50, loc, KEYS)).toBe("WHOLE(50)");
    expect(percentText(12.345, loc, KEYS)).toBe("HUNDREDTHS(12.35)");
  });

  test("a drop of one item shows its quantity and what is owned; a drop of several its likeliest three and the rest", async () => {
    const gd = await gamedata();
    const res = create(StoreItemResponseSchema, {
      titleLocKey: "",
      grants: [
        create(StoreItemGrantSchema, { percentChance: 1, options: [option(GOLD, 100, 100, 0.5), option(GOLD, 200, 500, 0.5)] }),
        create(StoreItemGrantSchema, { titleLocKey: "BONUS", percentChance: 0.5, options: [option(GOLD, 1, 1, 0.1), option(GEMS, 5, 5, 0.6), option(GOLD, 2, 2, 0.2), option(GEMS, 1, 1, 0.1)] }),
        create(StoreItemGrantSchema, { isClubGift: true, percentChance: 0.2, options: [option(GOLD, 1, 1, 0.5), option(GEMS, 1, 1, 0.5)] }),
      ],
    });
    const d = storeDetails(res, "PACK", gd, loc, (id) => (id === GOLD ? 1234 : 0));
    expect(d.title).toBe("PACK");
    const [one, several, gift] = d.rows;
    expect(one).toMatchObject({ heading: "STORE_CARDODDS_GROUP_HEADING(100)", single: { quantity: "100 - 500", owned: "1,234" }, previews: [], overflow: "" });
    expect(several).toMatchObject({ heading: "STORE_CARDODDS_GROUP_HEADING(50)", name: "BONUS", single: null, overflow: "STORE_ITEM_CONTENT_PREVIEW_OVERFLOW(1)" });
    expect(several!.previews.map((p) => p.chance)).toEqual(["STORE_ITEM_DETAIL_PERCENT(60)", "STORE_ITEM_DETAIL_PERCENT(20)", "STORE_ITEM_DETAIL_PERCENT(10)"]);
    expect(gift).toMatchObject({ clubGift: true, heading: "STORE_CARDODDS_GROUP_HEADING(100)", name: "STORE_ODDS_POPUP_LIST_ITEM(3)" });
    // the odds grid of a drop: every option, likeliest first
    expect(d.odds[1]!.map((o) => o.chance)).toEqual(["STORE_ITEM_DETAIL_PERCENT(60)", "STORE_ITEM_DETAIL_PERCENT(20)", "STORE_ITEM_DETAIL_PERCENT(10)", "STORE_ITEM_DETAIL_PERCENT(10)"]);
    expect(d.hyperdrive).toBeNull();
    expect(detailsPages(d)).toEqual(["grants"]);
  });

  test("a Sorcery Surge pack's progression lines: campaign stages, the tower, summoner tiers, the reward multiplier; bad lines skipped", () => {
    const msg = (...attributes: string[]) => ({ attributes });
    const p = create(StoreItemResponseSchema, {
      progressionInfo: {
        campaignProgress: [msg("CAMPAIGN_A", "2", "4", "3", "77", "5"), msg("CAMPAIGN_B", "x", "1", "3")],
        towerProgress: msg("TOWER_A", "9"),
        summonersChallengesProgress: [msg("SC_A", "2", "1"), msg("SC_B", "2")],
        rewardMultiplier: 1.2000000476837158,
        multiplierValidDays: 7,
      },
    }).progressionInfo;
    expect(hyperdriveLines(p, loc)).toEqual([
      "STORE_ITEM_DETAIL_HYPERDRIVE_CAMPAIGN_PROGRESS(CAMPAIGN_A,3,5,3)",
      "STORE_ITEM_DETAIL_HYPERDRIVE_TOWER_PROGRESS(TOWER_A,10)",
      "STORE_ITEM_DETAIL_HYPERDRIVE_SUMMONER_PROGRESS(SC_A,2,2)",
      "STORE_ITEM_DETAIL_HYPERDRIVE_REWARD_MULTIPLIER(1.2,7)",
    ]);
    expect(hyperdriveLines(create(StoreItemResponseSchema, { progressionInfo: {} }).progressionInfo, loc)).toBeNull();
    expect(hyperdriveLines(undefined, loc)).toBeNull();
    expect(detailsPages({ title: "", description: "", rows: [], odds: [], hyperdrive: [] })).toEqual(["hyperdrive"]);
    expect(detailsPages({ title: "", description: "", rows: [], odds: [], hyperdrive: null })).toEqual(["grants"]);
  });
});

describe("a friend gift pack's details for one friend", () => {
  const tree = () =>
    view(
      "ui_view_storeitemdetailsview",
      build("StoreItemDetailsView", {
        [`-${GIFT_RECEIVER.root}`]: [],
        [GIFT_RECEIVER.avatar]: [raw()],
        [`-${GIFT_RECEIVER.frame}`]: [raw()],
        [GIFT_RECEIVER.name]: [label()],
        [GIFT_RECEIVER.level]: [label()],
        [GIFT_RECEIVER.lastLogin]: [label()],
        [STORE_DETAILS.grants]: [],
        [GIFT_RECEIVER.grantsPlace]: [],
      }),
    );
  const receiver = (frame: boolean): GiftReceiver => ({ id: "f1", name: "Friend", level: 31n, daysSinceLogin: 2n, avatar: { bundle: "a", pathId: 1n } as ImageRef, frame: frame ? ({ bundle: "f", pathId: 2n } as ImageRef) : undefined });

  test("the friend card shows the friend: avatar, frame, level, name, last login", () => {
    const t = tree();
    bindGiftReceiver(t, receiver(true), loc);
    const at = (p: string) => t.root.find(p);
    expect(at(GIFT_RECEIVER.root).active).toBe(true);
    expect(at(GIFT_RECEIVER.avatar).active).toBe(true);
    expect(at(GIFT_RECEIVER.frame).active).toBe(true);
    expect([textOf(at(GIFT_RECEIVER.level)), textOf(at(GIFT_RECEIVER.name)), textOf(at(GIFT_RECEIVER.lastLogin))]).toEqual(["HOME_PLAYER_LEVEL(31)", "Friend", "LAST_LOGIN_DAYS(2)"]);
    const noFrame = tree();
    bindGiftReceiver(noFrame, receiver(false), loc);
    expect(noFrame.root.find(GIFT_RECEIVER.frame).active).toBe(false);
  });

  test("the drops take the place kept below the card: its size and position, their own anchors", () => {
    const t = tree();
    const grants = t.root.find(STORE_DETAILS.grants);
    grants.rect = { anchorMin: { x: 0, y: 0 }, anchorMax: { x: 1, y: 1 }, pivot: { x: 0, y: 1 }, anchoredPosition: { x: 0, y: -100 }, sizeDelta: { x: 0, y: -100 } };
    const place = t.root.find(GIFT_RECEIVER.grantsPlace);
    place.rect = { anchorMin: { x: 0.2, y: 0.2 }, anchorMax: { x: 0.8, y: 0.8 }, pivot: { x: 0, y: 1 }, anchoredPosition: { x: 0, y: -427.7 }, sizeDelta: { x: 0, y: -417.2 } };
    bindGiftReceiver(t, receiver(false), loc);
    expect(grants.rect!.anchoredPosition).toEqual({ x: 0, y: -427.7 });
    expect(grants.rect!.sizeDelta).toEqual({ x: 0, y: -417.2 });
    expect([grants.rect!.anchorMin, grants.rect!.anchorMax]).toEqual([{ x: 0, y: 0 }, { x: 1, y: 1 }]);
    expect(place.rect!.anchoredPosition).toEqual({ x: 0, y: -427.7 }); // the place itself is left as it is
  });
});
