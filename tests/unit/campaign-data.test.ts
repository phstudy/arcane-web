import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { Gamedata, type GamedataSource } from "../../src/content/gamedata";
import { Loc } from "../../src/content/loc";
import { BattleNodeSchema, CampaignProgressSchema, EnemyUnitPreviewSchema, PlayerSchema, PlayerSquadSelectionSchema, SpellSchema, UnitSchema, type Player } from "../../src/gen/serverproto_pb";
import {
  campaignSupportRequest,
  battleStartRequest,
  campaignCards,
  campaignGroups,
  campaignMaps,
  currentMapIndex,
  eligibleUnit,
  GM_CAMPAIGN,
  nextCampaignBattle,
  prefillSquad,
  starTotals,
} from "../../src/screens/campaign-data";
import { applyChange, squadSaveOf } from "../../src/player-change";
import { squadProblem } from "../../src/screens/squad-eligibility";

// Campaign structure and the player's progress as the screens read them: gamedata shaped like the content set's
// (campaign → maps → nodes → battles, battleRestriction), progress entries as the server sends them (a battle without
// an entry is locked; star_level 0 = unlocked, not won).

const MAIN = 6355676443505812;
const SIDE = 6384172238442720;
const STAR_MAIN = 5799586374209500;
const STAR_SIDE = 1436340165954100;
const ENERGY = 2694745420183802;
const HEROES = 5785710300459637;
const VILLAINS = 614606076824576;
const HERO_RULE = 6148231249149701;
const FULL_RULE = 42;

const battle = (nameKey: string, extra: Record<string, unknown> = {}) => ({
  nameKey,
  entryCostId: ENERGY,
  entryCostCount: 6,
  battleRestriction: HERO_RULE,
  finalBoss: false,
  ...extra,
});
const map = (...names: string[]) => ({ nodes: names.map((n) => ({ battles: [battle(n, n.endsWith("BOSS") ? { finalBoss: true } : {})] })) });

const TABLES: Record<string, unknown> = {
  campaignGroup: [
    { id: SIDE, nameKey: "CAMPAIGN_GROUP_SIDE", sortOrder: 1, icon: "icons_inventory_currency/star_side_mission" },
    { id: MAIN, nameKey: "CAMPAIGN_GROUP_MAIN", sortOrder: 0, icon: "icons_inventory_currency/star_regular" },
  ],
  campaign: [
    { id: 16, nameKey: "HEROCAMPAIGN_NAME", campaignGroup: MAIN, sortOrder: 1, starType: STAR_MAIN, showcaseImage: "icons_adventure_campaign/adv_campaign_hero", showcaseItems: [30, 13], worldAsset: "cmp_hero/world", campaignType: "NORMAL", lockingInfo: { alwaysHidden: false }, maps: [map("1-A", "1-B"), map("2-A", "2-BOSS")] },
    { id: 7, nameKey: "GRANDCAMPAIGN_NAME", campaignGroup: MAIN, sortOrder: 0, starType: STAR_MAIN, showcaseImage: "icons_adventure_campaign/adv_campaign_grand", showcaseItems: [], worldAsset: "cmp_grand_campaign/world", campaignType: "NORMAL", lockingInfo: { alwaysHidden: false, requiredLevel: 30 }, maps: [map("G-1")] },
    { id: 99, nameKey: "HIDDEN_NAME", campaignGroup: MAIN, sortOrder: 2, starType: STAR_MAIN, showcaseImage: "x/y", showcaseItems: [], worldAsset: "cmp_x/world", campaignType: "NORMAL", lockingInfo: { alwaysHidden: true }, maps: [map("H-1")] },
    { id: 5, nameKey: "SIDE_NAME", campaignGroup: SIDE, sortOrder: 70, starType: STAR_SIDE, showcaseImage: "x/side", showcaseItems: [], worldAsset: "cmp_side/world", campaignType: "NORMAL", lockingInfo: { alwaysHidden: false }, maps: [map("S-1")] },
    { id: 17, nameKey: "HEROCAMPAIGNHARD_NAME", campaignGroup: 0, sortOrder: 0, starType: STAR_MAIN, worldAsset: "cmp_hero/world", campaignType: "HARD", lockingInfo: { alwaysHidden: false }, maps: [map("1-A ELITE")] },
  ],
  battleRestriction: [
    { id: HERO_RULE, squadRequirement: { units: [] }, unitFilter: { level: 0, gearTier: 0, rarity: 0, categories: [HEROES] }, requiresFullSquad: false },
    { id: FULL_RULE, squadRequirement: { units: [3] }, unitFilter: { level: 10, gearTier: 2, rarity: 3, categories: [] }, requiresFullSquad: true },
  ],
  unit: [
    { id: 1, categories: [HEROES], nameKey: "U1" },
    { id: 2, categories: [HEROES, 9], nameKey: "U2" },
    { id: 3, categories: [VILLAINS], nameKey: "U3" },
    { id: 4, categories: [HEROES], nameKey: "SULLEY_UNIT_NAME" },
    { id: 5, categories: [HEROES], nameKey: "CAPTAINHOOK_UNIT_NAME" },
    { id: 6, categories: [HEROES], nameKey: "ALADDIN_UNIT_NAME" },
    { id: 7, categories: [HEROES], nameKey: "U7" },
  ],
  energyConstants: [
    { id: 900, inventoryItem: ENERGY, clubSupportEnergyType: "PVE_ENERGY" },
    { id: 901, inventoryItem: 77, clubSupportEnergyType: "INVALID" },
  ],
  inventoryItem: [
    { id: STAR_MAIN, icon: "icons_inventory_currency/star_regular" },
    { id: STAR_SIDE, icon: "icons_inventory_currency/star_side_mission" },
  ],
};
const source: GamedataSource = { tables: async (names) => Object.fromEntries(names.filter((n) => n in TABLES).map((n) => [n, structuredClone(TABLES[n])])) };
const gamedata = () => Gamedata.load(source, new Loc(new Map()), Object.keys(TABLES));

const progress = (campaignId: number, mapIndex: number, nodeIndex: number, starLevel: number) =>
  create(CampaignProgressSchema, { campaignIdentifier: { campaignId: BigInt(campaignId), mapIndex: BigInt(mapIndex), nodeIndex: BigInt(nodeIndex), battleIndex: 0n }, starLevel: BigInt(starLevel) });
const unit = (id: number, power: number, extra: Partial<{ level: bigint; gearTier: bigint; rarity: bigint }> = {}) =>
  create(UnitSchema, { definitionId: BigInt(id), powerRating: BigInt(power), level: 50n, gearTier: 5n, rarity: 5n, ...extra });

function player(init: MessageInitShape<typeof PlayerSchema> = {}): Player {
  return create(PlayerSchema, {
    campaignProgress: [progress(16, 0, 0, 3), progress(16, 0, 1, 2), progress(16, 1, 0, 0), progress(17, 0, 0, 1)],
    unitInventory: [1, 2, 3, 4, 5, 6, 7].map((id) => unit(id, 100 - id)),
    spellInventory: [create(SpellSchema, { definitionId: 50n, powerRating: 1n }), create(SpellSchema, { definitionId: 51n, powerRating: 9n }), create(SpellSchema, { definitionId: 52n, powerRating: 5n })],
    ...init,
  });
}

describe("the map's club support button", () => {
  test("asks for the first of the campaign's energies with a club support type; none when its energy has none", async () => {
    const gd = await gamedata();
    expect(campaignSupportRequest(gd, 16)).toBe("CLUB_SUPPORT_REQUEST_BTN_PVE_ENERGY_REQUEST");
    (gd.byId("energyConstants").get(900) as Record<string, unknown>).clubSupportEnergyType = "INVALID";
    expect(campaignSupportRequest(gd, 16)).toBeNull();
  });
});

describe("the next node", () => {
  test("the next node of the map, else the first of the next map, keeping the battle; none after the campaign's last", async () => {
    const gd = await gamedata();
    const at = (mapIndex: number, nodeIndex: number) => ({ campaignId: 16, mapIndex, nodeIndex, battleIndex: 0 });
    expect(nextCampaignBattle(gd, at(0, 0))).toEqual(at(0, 1));
    expect(nextCampaignBattle(gd, at(0, 1))).toEqual(at(1, 0));
    expect(nextCampaignBattle(gd, at(1, 1))).toBeNull();
    expect(nextCampaignBattle(gd, { ...at(0, 0), battleIndex: 1 })).toBeNull(); // the next node has no such battle
  });
});

describe("campaign selector", () => {
  test("groups in their sort order", async () => {
    expect(campaignGroups(await gamedata()).map((g) => g.nameKey)).toEqual(["CAMPAIGN_GROUP_MAIN", "CAMPAIGN_GROUP_SIDE"]);
  });

  test("a group's campaigns in sort order, hidden and Elite (group 0) ones left out; unlocked when the player has progress in it; stars won of all", async () => {
    const cards = campaignCards(await gamedata(), player(), MAIN);
    expect(cards.map((c) => [c.id, c.unlocked, c.stars, c.maxStars])).toEqual([
      [7, false, 0, 3],
      [16, true, 5, 12],
    ]);
    expect(cards[0]!.requiredLevel).toBe(30);
    expect(cards[1]).toMatchObject({ requiredLevel: 0, nameKey: "HEROCAMPAIGN_NAME", image: "icons_adventure_campaign/adv_campaign_hero", showcaseItems: [30, 13], world: "cmp_hero/world" });
  });

  test("star totals per star type (Elite campaigns count for theirs), with the star item's icon", async () => {
    expect(starTotals(await gamedata(), player())).toEqual([
      { starType: STAR_MAIN, icon: "icons_inventory_currency/star_regular", count: 6 },
      { starType: STAR_SIDE, icon: "icons_inventory_currency/star_side_mission", count: 0 },
    ]);
  });
});

describe("campaign map", () => {
  test("maps with their nodes (battle 0 of each): locked without a progress entry, stars, energy cost, final boss", async () => {
    const maps = campaignMaps(await gamedata(), player(), 16);
    expect(maps.map((m) => [m.unlocked, m.stars, m.maxStars])).toEqual([
      [true, 5, 6],
      [true, 0, 6],
    ]);
    expect(maps[0]!.nodes.map((n) => [n.nameKey, n.unlocked, n.stars])).toEqual([
      ["1-A", true, 3],
      ["1-B", true, 2],
    ]);
    expect(maps[1]!.nodes.map((n) => [n.nameKey, n.unlocked, n.finalBoss])).toEqual([
      ["2-A", true, false],
      ["2-BOSS", false, true],
    ]);
    expect(maps[1]!.nodes[1]).toMatchObject({ ident: { campaignId: 16, mapIndex: 1, nodeIndex: 1, battleIndex: 0 }, energy: { itemId: ENERGY, count: 6 }, restriction: HERO_RULE });
  });

  test("the boss marker follows the server's node preview: a boss index naming one of the node's enemies; none without previews", async () => {
    const gd = await gamedata();
    expect(campaignMaps(gd, player(), 16).flatMap((m) => m.nodes.map((n) => n.bossMarker))).toEqual([false, false, false, false]);
    const preview = (overrideBossIndex: number, enemies: number) => create(BattleNodeSchema, { overrideBossIndex, possibleEnemies: Array.from({ length: enemies }, () => create(EnemyUnitPreviewSchema, {})) });
    // map 0: the first node names its second enemy, the second node has none (-1); map 1: an index past the enemies, and no preview
    const details = [[preview(1, 3), preview(-1, 3)], [preview(3, 3)]];
    expect(campaignMaps(gd, player(), 16, details).flatMap((m) => m.nodes.map((n) => n.bossMarker))).toEqual([true, false, false, false]);
  });

  test("the current map is the last one the player has reached", async () => {
    const gd = await gamedata();
    expect(currentMapIndex(campaignMaps(gd, player(), 16))).toBe(1);
    expect(currentMapIndex(campaignMaps(gd, player({ campaignProgress: [] }), 16))).toBe(0);
  });
});

describe("squad", () => {
  test("eligibility follows the node's restriction: categories, stars, gear tier, level; no restriction lets everyone in", async () => {
    const gd = await gamedata();
    expect(eligibleUnit(gd, HERO_RULE, unit(1, 1))).toBe(true);
    expect(eligibleUnit(gd, HERO_RULE, unit(3, 1))).toBe(false); // a villain
    expect(eligibleUnit(gd, FULL_RULE, unit(3, 1, { level: 9n }))).toBe(false);
    expect(eligibleUnit(gd, FULL_RULE, unit(3, 1, { gearTier: 1n }))).toBe(false);
    expect(eligibleUnit(gd, FULL_RULE, unit(3, 1, { rarity: 2n }))).toBe(false);
    expect(eligibleUnit(gd, FULL_RULE, unit(3, 1))).toBe(true);
    expect(eligibleUnit(gd, 0, unit(3, 1))).toBe(true);
  });

  test("prefilled from the campaign's saved squad (owned and eligible units only, leader kept if still in it)", async () => {
    const gd = await gamedata();
    const saved = create(PlayerSquadSelectionSchema, { gameMode: GM_CAMPAIGN, slot: 16n, unitIds: [6n, 3n, 99n, 2n], spellIds: [52n, 77n], leaderUnitId: 2n });
    const squad = prefillSquad(gd, player({ squadSelections: [saved] }), { gameMode: 1, slot: 16n }, HERO_RULE);
    expect(squad).toEqual({ units: [6n, 2n], spells: [52n], leader: 2n });
  });

  test("without a saved squad: the strongest eligible units (five) and spells (two); the leader is the first unit", async () => {
    const gd = await gamedata();
    const other = create(PlayerSquadSelectionSchema, { gameMode: GM_CAMPAIGN, slot: 7n, unitIds: [7n] });
    expect(prefillSquad(gd, player({ squadSelections: [other] }), { gameMode: 1, slot: 16n }, HERO_RULE)).toEqual({ units: [1n, 2n, 4n, 5n, 6n], spells: [51n, 52n], leader: 1n });
  });

  test("without a saved squad, equal power goes by name key (not by id), as the game fills an empty squad", async () => {
    const gd = await gamedata();
    const units = [unit(1, 31), unit(2, 60), unit(4, 25), unit(5, 25), unit(6, 25)];
    expect(prefillSquad(gd, player({ unitInventory: units }), { gameMode: 6, slot: 0n }, 0).units).toEqual([2n, 1n, 6n, 5n, 4n]);
  });

  test("the squad a start just used prefills the campaign's next node (applied to the player as the server saved it)", async () => {
    const gd = await gamedata();
    const p = player({ squadSelections: [create(PlayerSquadSelectionSchema, { gameMode: GM_CAMPAIGN, slot: 16n, unitIds: [1n, 2n], leaderUnitId: 1n })] });
    const used = { units: [6n, 5n, 4n], spells: [52n], leader: 5n };
    applyChange(p, { squadSave: { ...squadSaveOf(battleStartRequest({ campaignId: 16, mapIndex: 0, nodeIndex: 0, battleIndex: 0 }, used))! } });
    expect(prefillSquad(gd, p, { gameMode: 1, slot: 16n }, HERO_RULE)).toEqual(used);
  });

  test("what keeps a squad out: no units, a full squad the node asks for, a missing required unit", async () => {
    const gd = await gamedata();
    expect(squadProblem(gd, HERO_RULE, { units: [], spells: [], leader: 0n })).toBe("empty");
    expect(squadProblem(gd, HERO_RULE, { units: [1n], spells: [], leader: 1n })).toBeNull();
    expect(squadProblem(gd, FULL_RULE, { units: [1n, 2n, 4n, 5n, 6n], spells: [], leader: 1n })).toBe("restriction");
    expect(squadProblem(gd, FULL_RULE, { units: [3n, 2n, 4n, 5n], spells: [], leader: 3n })).toBe("full");
    expect(squadProblem(gd, FULL_RULE, { units: [3n, 2n, 4n, 5n, 6n], spells: [], leader: 3n })).toBeNull();
  });

  test("the start request names the battle, the squad and where the server saves it (campaign mode, the campaign's slot)", () => {
    const req = battleStartRequest({ campaignId: 16, mapIndex: 1, nodeIndex: 0, battleIndex: 0 }, { units: [6n, 2n], spells: [52n], leader: 2n });
    expect(req.campaignIdentifier).toMatchObject({ campaignId: 16n, mapIndex: 1n, nodeIndex: 0n, battleIndex: 0n });
    expect(req.units).toEqual([6n, 2n]);
    expect(req.spells).toEqual([52n]);
    expect(req.leaderUnit).toBe(2n);
    expect(req.squadSave).toMatchObject({ gameMode: GM_CAMPAIGN, slot: 16n });
  });
});
