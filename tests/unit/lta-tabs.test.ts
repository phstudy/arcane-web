// The summoner showdown's units / rewards popup: which categories it offers, where the lobby opens it, how a category
// tab changes what shows, and the arena's units and spells in its collection.
import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { Gamedata } from "../../src/content/gamedata";
import { Loc } from "../../src/content/loc";
import { LeaderboardChallengeDefinitionSchema, LimitedTimeArenaSchema, PlayerSchema } from "../../src/gen/serverproto_pb";
import { availableCategories, Category, categoryBands, collectionSpells, collectionUnits, rankingsTab, selectCategory, unitsTab } from "../../src/screens/lta-tabs";

const band = (minRank: number) => ({ minRank, rewards: [{ itemId: 1n, count: 1n }] });
const def = (o: { global?: boolean; club?: boolean; personal?: boolean }) =>
  create(LeaderboardChallengeDefinitionSchema, {
    globalRewards: o.global ? { rewards: [band(1)] } : undefined,
    clubGlobalRewards: o.club ? { rewards: [band(1), band(2)] } : undefined,
    personalRewards: o.personal ? [{ rewards: [band(1)] }, { rewards: [band(1), band(5), band(9)] }] : [],
  });

describe("categories", () => {
  test("a ranking category shows when its contest pays rank rewards; the units always; every tab without a contest", () => {
    expect(availableCategories(def({ global: true, personal: true }))).toEqual([Category.Global, Category.Contest, Category.Units]);
    expect(availableCategories(def({}))).toEqual([Category.Units]);
    expect(availableCategories(undefined)).toEqual([Category.Global, Category.Club, Category.Contest, Category.Units]);
  });

  test("the lobby's REWARDS / LEADERBOARDS opens the first paying category (none: the units)", () => {
    expect(rankingsTab(def({ club: true, personal: true }), true)).toMatchObject({ category: Category.Club, rankings: "leaderboard" });
    expect(rankingsTab(def({ personal: true }), false)).toMatchObject({ category: Category.Contest, rankings: "rewards" });
    expect(rankingsTab(def({}), true)).toMatchObject({ category: Category.Units });
    expect(unitsTab(true)).toEqual({ category: Category.Units, units: "units", rankings: "rewards", preview: true });
  });

  test("a category tab keeps the rankings shown while the leaderboard is available, else shows the rewards", () => {
    const s = { ...unitsTab(), rankings: "leaderboard" as const };
    expect(selectCategory(s, Category.Units, true)).toBe(s);
    expect(selectCategory(s, Category.Global, true)).toMatchObject({ category: Category.Global, rankings: "leaderboard" });
    expect(selectCategory(s, Category.Global, false)).toMatchObject({ category: Category.Global, rankings: "rewards" });
  });

  test("each ranking category's bands: everyone's, the clubs', the contest group's of the player's tier", () => {
    const d = def({ global: true, club: true, personal: true });
    expect(categoryBands(d, Category.Global, 0)).toHaveLength(1);
    expect(categoryBands(d, Category.Club, 0)).toHaveLength(2);
    expect(categoryBands(d, Category.Contest, 1)).toHaveLength(3);
    expect(categoryBands(d, Category.Units, 0)).toEqual([]);
  });
});

describe("collection", () => {
  test("the arena's units in its whitelist's order: the player's own version, else level 1 at the unlock rarity, locked", async () => {
    const gd = await Gamedata.load(
      { tables: async () => ({ unit: [{ id: 5, icon: "u/five", unlockRarity: 2 }, { id: 6, icon: "u/six" }], spell: [{ id: 9, icon: "s/nine" }], inventoryItem: [] }) },
      new Loc(new Map()),
      ["unit", "spell", "inventoryItem"],
    );
    const arena = create(LimitedTimeArenaSchema, { unitWhitelist: [6n, 5n, 7n], spellWhitelist: [9n], unitBonus: [{ unitList: [5n] }] });
    const player = create(PlayerSchema, { unitInventory: [{ definitionId: 6n, level: 12n, rarity: 4n, gearTier: 3n }], spellInventory: [] });
    expect(collectionUnits(arena, player, gd)).toEqual([
      { definitionId: 6n, portrait: "u/six", level: 12, rarity: 4, gearTier: 3, stone: null, owned: true, bonus: false },
      { definitionId: 5n, portrait: "u/five", level: 1, rarity: 2, gearTier: 1, stone: null, owned: false, bonus: true },
    ]);
    expect(collectionSpells(arena, player, gd)).toEqual([{ definitionId: 9n, icon: "s/nine", level: 1, owned: false }]);
  });
});
