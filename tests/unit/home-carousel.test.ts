import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { Loc } from "../../src/content/loc";
import { CarouselItemsResponseSchema, PlayerActivityType, PlayerSchema, StoreResponseSchema } from "../../src/gen/serverproto_pb";
import { carouselCards, CarouselTurns, expired, nextSeason, passHeld, seasonCard, type CarouselCard } from "../../src/screens/home-passport";
import type { Season } from "../../src/screens/passport-data";

const loc = new Loc(new Map([["SEASON", "SEASON 9"], ["PACK", "BIG PACK"], ["CARD", "NEWS"]]));
const season = { id: 9, nameKey: "SEASON", passportItem: 100, platinumItem: 101, begin: 0, end: 5000, homeShowcaseImage: "a/show" } as unknown as Season;
const card = (priority: number, end: number | null = null, name = `p${priority}`): CarouselCard => ({ kind: "store", name, end, image: "", link: null, priority });

describe("the passholder widget's cards", () => {
  test("the season's card, the store packs the store holds (no video pack), the server's cards: highest priority first, ties in that order", () => {
    const res = create(CarouselItemsResponseSchema, {
      storeItems: [{ storeItemId: 5n, priority: 3 }, { storeItemId: 6n, priority: 9 }, { storeItemId: 7n, priority: 9 }],
      customItems: [{ nameKey: "CARD", imagePath: "b/news", deepLinkLocation: 22, priority: 3, expiry: 4000n }],
    });
    const store = create(StoreResponseSchema, { tabs: [{ items: [{ id: 5n, nameKey: "PACK", mainImage: "c/pack" }, { id: 6n, nameKey: "PACK", storePackType: 7 }] }] });
    const cards = carouselCards(seasonCard(season, false, loc), res, store, loc);
    expect(cards.map((c) => [c.kind, c.name, c.priority])).toEqual([
      ["store", "BIG PACK", 3],
      ["store", "NEWS", 3],
      ["passholder", "SEASON 9", 0],
    ]);
    expect(cards[1]).toMatchObject({ link: { location: 22 }, end: 4000, image: "b/news" });
    expect(cards[0]!.store?.id).toBe(5n);
    expect(seasonCard(season, true, loc)).toMatchObject({ kind: "locked", end: 5000, link: { location: 23 } });
  });

  test("the ticket and the quests: CHECK BACK SOON without an open quest, UPGRADE FOR MORE when only Gold quests are", () => {
    const gold = create(PlayerSchema, { itemInventory: [{ id: 100n, count: 1n }], activities: [{ type: PlayerActivityType.SEASONAL_PLAYER_ACTIVITY }] });
    expect(passHeld(gold, season)).toEqual({ gold: true, platinum: false, questsOpen: true, upgradeForMore: false });
    const free = create(PlayerSchema, { activities: [{ type: PlayerActivityType.SEASONAL_PLAYER_ACTIVITY }] });
    expect(passHeld(free, season)).toEqual({ gold: false, platinum: false, questsOpen: true, upgradeForMore: true });
    expect(passHeld(create(PlayerSchema, {}), season).questsOpen).toBe(false);
    expect(passHeld(create(PlayerSchema, { activities: [{ type: PlayerActivityType.SEASONAL_FREE_PLAYER_ACTIVITY }] }), season)).toMatchObject({ questsOpen: true, upgradeForMore: false });
  });

  test("the next season: the earliest to begin after now", () => {
    const rows = [{ id: 1, beginTimestamp: 100, endTimestamp: 200 }, { id: 2, beginTimestamp: 900, endTimestamp: 1000 }, { id: 3, beginTimestamp: 500, endTimestamp: 600 }];
    expect(nextSeason(rows, [], 150)?.id).toBe(3);
    expect(nextSeason(rows, [], 950)).toBeNull();
  });
});

describe("the carousel's turns", () => {
  test("a card stays its time, then the next; an expired card is dropped as its turn comes, one at its turn hurries on", () => {
    const t = new CarouselTurns(5, 0.5);
    const cards = [card(3), card(2, 100), card(1)];
    expect(t.start(cards.length, true)).toBe(0); // the first entry does not move on
    expect(t.tick(4, cards, 50)).toBeNull();
    expect(t.tick(2, cards, 50)).toBe(1);
    expect(t.timer).toBeCloseTo(1);
    // the second card has run out while shown: the next turn comes at once
    expect(t.tick(0.1, cards, 200)).toBe(2);
    expect(expired(card(0, 100), 200)).toBe(true);
    // the turn after drops the expired card on its way round
    t.index = 0;
    t.timer = 0;
    expect(t.tick(6, cards, 200)).toBe(1);
    expect(cards.map((c) => c.name)).toEqual(["p3", "p1"]);
  });

  test("coming back home moves on by one card; a turn by hand goes either way and starts the card's time again", () => {
    const t = new CarouselTurns(5, 0.5);
    t.start(3, true);
    expect(t.start(3, true)).toBe(1);
    expect(t.start(3, false)).toBe(1);
    t.timer = 3;
    expect(t.turn(3, -1)).toBe(0);
    expect(t.turn(3, -1)).toBe(2);
    expect(t.timer).toBe(0);
    t.fade = { to: 1, t: 0, shown: false };
    expect(t.turn(3, 1)).toBeNull(); // not while a change fades
    expect(new CarouselTurns(5, 0.5).turn(1, 1)).toBeNull();
  });
});
