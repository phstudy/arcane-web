import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { Gamedata, type GamedataSource } from "../../src/content/gamedata";
import { Loc } from "../../src/content/loc";
import { BattleNodeSchema, LootTag } from "../../src/gen/serverproto_pb";
import { applyNodeDetailsBindings, DETAILS, DETAILS_HIDDEN, nodeDetailsData, nodeDetailsTexts, REWARD, REWARD_HIDDEN } from "../../src/screens/node-details-bindings";
import { ITEM } from "../../src/screens/roster-bindings";
import { applySquadBindings, plainText, SLOT, SPELL_ITEM, SQUAD, SQUAD_HIDDEN, squadTexts, type SquadData } from "../../src/screens/squad-bindings";
import type { ImageRef, UiNode } from "../../src/ui/tree";
import { build, image, label, other, raw, sprite, view } from "../support/ui-tree";
import { squadRequirementsText } from "../../src/screens/squad-eligibility";
import type { Unit } from "../../src/gen/serverproto_pb";

// The node details and the squad select bound to their data: synthetic views with the paths of the v29 prefabs.

const ENERGY = 2694745420183802;
const HEROES = 5785710300459637;
const TABLES: Record<string, unknown> = {
  inventoryItem: [
    { id: 13, icon: "icons/gold" },
    { id: 30, icon: "icons/xp" },
    { id: ENERGY, icon: "icons/energy" },
  ],
  unitCategory: [{ id: HEROES, nameKey: "UNIT_CATEGORY_HERO" }],
  unit: [{ id: 101, obtainable: false, nameKey: "U101", categories: [HEROES] }, { id: 102, obtainable: true, nameKey: "U102" }],
  battleRestriction: [
    { id: 1, squadRequirement: { units: [] }, unitFilter: { level: 0, gearTier: 3, rarity: 3, categories: [HEROES] }, requiresFullSquad: false },
    { id: 2, squadRequirement: { units: [] }, unitFilter: { level: 0, gearTier: 0, rarity: 0, categories: [] }, requiresFullSquad: true },
    { id: 3, squadRequirement: { units: [101], requiredUnitFilters: [{ unitFilter: { categories: [HEROES] }, minUnitCount: 1 }] }, unitFilter: { categories: [HEROES] }, requiresFullSquad: true, excludedUnits: [102] },
    { id: 4, squadRequirement: { requiredUnitFilters: [{ unitFilter: { categories: [HEROES] }, minUnitCount: 1 }] }, unitFilter: {}, requiresFullSquad: false },
  ],
  constants: [{ gearTierColors: [{ r: 255, g: 0, b: 0, a: 1 }] }],
};
const source: GamedataSource = { tables: async (names) => Object.fromEntries(names.filter((n) => n in TABLES).map((n) => [n, TABLES[n]])) };
const gamedata = () => Gamedata.load(source, new Loc(new Map()), Object.keys(TABLES));
const loc = new Loc(
  new Map([
    ["CAMPAIGNNODE_01_A_NAME", "1-A"],
    ["NODE_DETAILS_POSSIBLE_ENEMIES", "POSSIBLE ENEMIES:"],
    ["NODE_DETAILS_POSSIBLE_REWARDS", "POSSIBLE REWARDS:"],
    ["NODE_DETAILS_SELECT_HEROES", "BATTLE"],
    ["ITEM_REWARD_FIRST_TIME", "1ST"],
    ["SQUAD_SELECT_BATTLE", "BATTLE"],
    ["SQUAD_SELECT_SET_SQUAD", "SET"],
    ["SQUAD_SELECT_SPELLS", "SPELLS:"],
    ["SQUAD_SELECT_SQUAD_POWER", "DECK POWER: {0}"],
    ["SAVED_SQUADS_BUTTON", "SAVED TEAMS"],
    ["SQUAD_SELECT_BATTLE_UNIT_FILTER_REQUIREMENT_STATUS_TITLE", "<u>REQUIREMENTS</u><br>"],
    ["BATTLE_RESTRICTION_FULL_SQUAD_NO_COL_VALID", "FULL SQUAD: <color=#30FF00>{0}</color> / {1}"],
    ["BATTLE_RESTRICTION_FULL_SQUAD_NO_COL_INVALID", "FULL SQUAD: <color=#FF2C5A>{0}</color> / {1}"],
    ["BATTLE_RESTRICTION_FULL_SQUAD_SPELL_VALID", "(<color=#30FF00>{0}</color> / {1} SPELLS)"],
    ["BATTLE_RESTRICTION_FULL_SQUAD_SPELL_INVALID", "(<color=#FF2C5A>{0}</color> / {1} SPELLS)"],
    ["BATTLE_RESTRICTION_DETAILS_TITLE_UNIT_CATEGORIES_NO_FORMAT", "CATEGORIES: "],
    ["UNIT_CATEGORY_HERO", "HERO"],
    ["BATTLE_RESTRICTION_DETAILS_RARITY_NO_FORMAT", "STAR LEVEL: {0}+"],
    ["BATTLE_RESTRICTION_DETAILS_GEAR_TIER_NO_FORMAT", "GEAR TIER: {0}"],
    ["SQUAD_SELECT_BATTLE_UNIT_FILTER_REQUIREMENT_STATUS_PASS", "{0}: <color=#30FF00>{1}</color> / {2} Characters"],
    ["SQUAD_SELECT_BATTLE_UNIT_FILTER_REQUIREMENT_STATUS_FAIL", "{0}: <color=#FF2C5A>{1}</color> / {2} Characters"],
    ["SQUAD_SELECT_BATTLE_UNIT_REQUIREMENT_STATUS_PASS", "<color=#30FF00>{0}</color><br>"],
    ["SQUAD_SELECT_BATTLE_UNIT_REQUIREMENT_STATUS_FAIL", "<color=#FF2C5A>{0}</color><br>"],
    ["BATTLE_RESTRICTION_DETAILS_TITLE_EXCLUDED_UNITS_NO_FORMAT", "EXCLUDED UNITS: "],
    ["LIST_SEPARATOR", "; "],
    ["U101", "HERO ONE"],
    ["U102", "OTHER"],
  ]),
);
const ref = (n: number): ImageRef => ({ bundle: "icons", pathId: BigInt(n) });
const textOf = (n: UiNode) => (n.component("Text") as { text: string }).text;

function unitItem(name = "UnitListItem") {
  const stars = Object.fromEntries(Array.from({ length: 7 }, (_, i) => [`${ITEM.stars}/Rarity Icon ${i + 1}`, [image(sprite(1n))]]));
  return build(name, {
    [ITEM.portrait]: [raw()],
    [ITEM.gearColor]: [image()],
    [ITEM.gearBadge]: [image()],
    [ITEM.gearTierLabel]: [label("1")],
    [ITEM.stars]: [other("UnitRarityWidget", { spriteRefs: { _emptySprite: sprite(1n), _filledSprite: sprite(2n) } })],
    ...stars,
    [ITEM.level]: [label("99")],
    Selected: [image()],
    "Active Bonus": [raw()],
    [ITEM.stoneImage]: [raw()],
    [ITEM.healthFill]: [image()],
  });
}

describe("node details", () => {
  function details() {
    const reward = build("InventoryItemListItem", {
      [REWARD.icon]: [raw()],
      [REWARD.label]: [label("000 - 000")],
      [REWARD.firstTime]: [image()],
      [REWARD.firstTimeLabel]: [label("*EXCLUSIVE")],
      [REWARD.chance]: [image()],
      ...Object.fromEntries(REWARD_HIDDEN.map((h) => [h.path, []])),
    });
    const root = build("CampaignNodeDetailsView", {
      [DETAILS.title]: [label("AWESOME MISSION")],
      [DETAILS.enemiesHeader]: [label()],
      [DETAILS.enemies]: [other("WrappedScrollRect", { prefabRefs: { _listItem: "s:1" } })],
      [`${DETAILS.enemies}/Viewport/Content`]: [],
      [DETAILS.rewardsHeader]: [label()],
      [DETAILS.rewards]: [other("WrappedScrollRect", { prefabRefs: { _listItem: "s:2" } })],
      [`${DETAILS.rewards}/Viewport/Content`]: [],
      [DETAILS.battleText]: [label("BUTTON")],
      ...Object.fromEntries(DETAILS_HIDDEN.map((h) => [h.path, []])),
    });
    const boss = unitItem();
    boss.name = "Boss UnitListItem";
    root.find("Overlay Canvas/Details Root/Container").children.push(boss);
    return view("ui_view_campaignnodedetailsview", root, { "s:1": unitItem(), "s:2": reward });
  }
  const node = create(BattleNodeSchema, {
    name: "CAMPAIGNNODE_01_A_NAME",
    entryCostId: BigInt(ENERGY),
    entryCostCount: 6n,
    enemyStats: { level: 7n, rarity: 1n, gearTier: 1n },
    overrideBossIndex: -1,
    possibleEnemies: [
      { contentId: 101n, icon: "icons_units_a/portrait_a" },
      { contentId: 102n, icon: "icons_units_b/portrait_b" },
    ],
    possibleRewardRanges: [
      { itemId: 13n, countMin: 5000, countMax: 5000, guaranteed: true },
      { itemId: 30n, countMin: 1, countMax: 2 },
      { itemId: 30n, countMin: 25, countMax: 25, lootTag: LootTag.FIRST_TIME_REWARD },
    ],
  });

  test("the node as the view shows it: enemies at the node's stats, reward ranges with their item icons", async () => {
    const d = nodeDetailsData(node, await gamedata());
    // no boss named by the preview: the first obtainable enemy is the boss card, out of the list
    expect(d.enemies.map((e) => [e.definitionId, e.level, e.rarity, e.gearTier, e.portrait])).toEqual([[101n, 7, 1, 1, "icons_units_a/portrait_a"]]);
    expect(d.boss?.definitionId).toBe(102n);
    // the preview's boss index names it: that enemy, left in the list
    const named = nodeDetailsData(create(BattleNodeSchema, { ...node, overrideBossIndex: 0 }), await gamedata());
    expect([named.boss?.definitionId, named.enemies.length]).toEqual([101n, 2]);
    expect(d.rewards).toEqual([
      { itemId: 13n, vip: false, icon: "icons/gold", wideIcon: "", count: "5,000", firstTime: false, chance: false },
      { itemId: 30n, vip: false, icon: "icons/xp", wideIcon: "", count: "1 - 2", firstTime: false, chance: true },
      { itemId: 30n, vip: false, icon: "icons/xp", wideIcon: "", count: "25", firstTime: true, chance: true },
    ]);
  });

  test("title, headers, one card per enemy and item per reward (first-time ones marked), the battle button; placeholders hidden", async () => {
    const gd = await gamedata();
    const v = details();
    const icons = new Map([
      ["icons_units_a/portrait_a", ref(1)],
      ["icons/gold", ref(2)],
      ["icons/xp", ref(3)],
    ]);
    applyNodeDetailsBindings(v, nodeDetailsData(node, gd), loc, { gearTierColors: [[1, 0, 0, 1]], healthColor: () => [0, 1, 0, 1] }, icons);
    expect(nodeDetailsTexts(v)).toEqual({ title: "1-A", enemies: ["7"], rewards: ["5,000", "1 - 2", "1ST 25"], battle: "BATTLE", boss: "7", panel: null });
    expect(textOf(v.root.find(DETAILS.enemiesHeader))).toBe("POSSIBLE ENEMIES:");
    expect(textOf(v.root.find(DETAILS.rewardsHeader))).toBe("POSSIBLE REWARDS:");
    const enemies = v.root.find(`${DETAILS.enemies}/Viewport/Content`).children;
    expect(enemies[0]!.find(ITEM.portrait).active).toBe(true);
    expect(v.root.find(DETAILS.boss).find(ITEM.portrait).active).toBe(false); // portrait not located
    const rewards = v.root.find(`${DETAILS.rewards}/Viewport/Content`).children;
    expect(rewards.map((r) => r.find(REWARD.firstTime).active)).toEqual([false, false, true]);
    expect(rewards.map((r) => r.find(REWARD.chance).active)).toEqual([false, true, true]); // not guaranteed: a chance drop
    for (const r of rewards) for (const h of REWARD_HIDDEN) expect(r.find(h.path).active, h.path).toBe(false);
    for (const h of DETAILS_HIDDEN) expect(v.root.find(h.path).active, h.path).toBe(false);
  });
});

describe("squad select", () => {
  function squadView() {
    const slot = {
      [SLOT.leader]: [],
      [SLOT.leaderSelected]: [image()],
      [SLOT.abilityDisabled]: [image()],
      [SLOT.info]: [image()],
      [SLOT.health]: [],
      [SLOT.spinner]: [image()],
    };
    const spell = (item: string, info: string) => ({
      "Add Icon Parent": [],
      [`${item}/${SPELL_ITEM.icon}`]: [raw()],
      [`${item}/${SPELL_ITEM.level}`]: [label("99")],
      ...Object.fromEntries(SPELL_ITEM.hidden.map((h) => [`${item}/${h.path}`, []])),
      [info]: [image()],
    });
    const prefix = (p: string, spec: Record<string, unknown>) => Object.fromEntries(Object.entries(spec).map(([k, v]) => [`${p}/${k}`, v]));
    const root = build("SquadSelectView", {
      [`${SQUAD.units}/Unit Slot`]: [{ type: "CanvasGroup", enabled: true, kind: "CanvasGroup", alpha: 0, ignoreParentGroups: false }],
      ...(prefix(`${SQUAD.units}/Unit Slot`, slot) as Record<string, never>),
      ...(prefix(`${SQUAD.spells}/Spell Slot`, spell("SpellListItem", "Info Button (2)")) as Record<string, never>),
      ...(prefix(`${SQUAD.spells}/Spell Slot 2`, spell("SpellListItem (1)", "Info Button (1)")) as Record<string, never>),
      [SQUAD.spellsLabel]: [label("SPELLS:")],
      [SQUAD.requirements]: [label("Required characters x/y")],
      [SQUAD.battleText]: [label("TEXT HERE")],
      [SQUAD.battleCost]: [label("000")],
      [SQUAD.battleCostImage]: [raw()],
      [`-${SQUAD.setSquadText}`]: [label("TEXT MORE TEXT")],
      [SQUAD.power]: [label("DECK POWER: 10000")],
      [SQUAD.savedText]: [label()],
      [SQUAD.card]: [],
      ...Object.fromEntries(SQUAD_HIDDEN.map((h) => [h.path, []])),
    });
    root.find(SQUAD.card).children.push(...unitItem("UnitListItemV2").children);
    return view("ui_view_squadselectview", root);
  }
  const card = (id: number, level: number) => ({ definitionId: BigInt(id), level, rarity: 5, gearTier: 1, portrait: `p/${id}`, stone: null });
  const data: SquadData = {
    units: [card(1, 50), card(2, 40), null, null, null],
    leader: 2n,
    leaderMarks: ["excluded", "active", "none", "none", "none"],
    spells: [{ definitionId: 50n, level: 4, icon: "s/50" }, null],
    requirements: "REQUIREMENTS",
    power: 1645n,
    energy: { count: 6, icon: "icons/energy" },
  };

  test("a squad that is only set (a defense): SET in place of BATTLE", () => {
    const v = squadView();
    applySquadBindings(v, { ...data, setting: true }, loc, { gearTierColors: [[1, 0, 0, 1]], healthColor: () => [0, 1, 0, 1] }, new Map());
    expect([v.root.find(SQUAD.battle).active, v.root.find(SQUAD.setSquad).active]).toEqual([false, true]);
    expect(v.root.find(SQUAD.setSquadText).component("Text")!.text).toBe("SET");
    // the test hook reads the label that stands where BATTLE is
    expect(squadTexts(v).battle).toBe("SET");
  });

  test("five slots in the unit container, each picked unit's card and stats button in its slot, the leader marks; empty slots show nothing", () => {
    const v = squadView();
    applySquadBindings(v, data, loc, { gearTierColors: [[1, 0, 0, 1]], healthColor: () => [0, 1, 0, 1] }, new Map([["s/50", ref(5)], ["icons/energy", ref(6)]]));
    expect(squadTexts(v)).toEqual({ units: ["50", "40", null, null, null], leader: 1, spells: ["4", null], requirements: "REQUIREMENTS", requirementColors: [], power: "DECK POWER: 1,645", battle: "BATTLE", cost: "6" });
    expect([v.root.find(SQUAD.battle).active, v.root.find(SQUAD.setSquad).active]).toEqual([true, false]);
    const slots = v.root.find(SQUAD.units).children;
    expect(slots).toHaveLength(5);
    expect(slots.map((s) => s.rect!.anchorMin.x)).toEqual([0.1, 0.3, 0.5, 0.7, 0.9]);
    // the leader mark on units with a leader ability (the first's does not work in this mode: its disabled icon), the
    // selected banner on the squad's leader; the stats button on every filled slot
    expect(slots.map((s) => s.find(SLOT.leader).active)).toEqual([true, true, false, false, false]);
    expect(slots.map((s) => s.find(SLOT.abilityDisabled).active)).toEqual([true, false, false, false, false]);
    expect(slots.map((s) => s.find(SLOT.leaderSelected).active)).toEqual([false, true, false, false, false]);
    expect(slots.map((s) => s.find(SLOT.info).active)).toEqual([true, true, false, false, false]);
    expect(slots.map((s) => s.component("CanvasGroup")!.alpha)).toEqual([1, 1, 1, 1, 1]); // faded in as the original's tween ends
    for (const s of slots) for (const p of [SLOT.health, SLOT.spinner]) expect(s.find(p).active, p).toBe(false);
    const spells = v.root.find(SQUAD.spells).children.filter((c) => c.name.startsWith("Spell Slot"));
    expect(spells.map((s) => s.find("Add Icon Parent").active)).toEqual([false, true]);
    for (const h of SQUAD_HIDDEN) expect(v.root.find(h.path).active, h.path).toBe(false);
  });

  test("the requirements as the original lists them, the counts and named units coloured as met or not", async () => {
    const gd = await gamedata();
    const req = (r: number, units: bigint[], spells: bigint[] = [], owned = new Map<bigint, Unit>()) => plainText(squadRequirementsText(gd, r, { units, spells, leader: units[0] ?? 0n }, owned, loc, 2));
    // no full squad line unless the restriction asks for one; the stars before the gear tier
    expect(req(1, [1n, 2n])).toBe("REQUIREMENTS\nCATEGORIES: HERO\nSTAR LEVEL: 3+\nGEAR TIER: 3");
    // a full squad alone is no requirement the panel lists: it hides
    expect(req(2, [1n, 2n, 3n, 4n, 5n], [6n, 7n])).toBe("");
    expect(req(0, [1n])).toBe("");
    // a required kind with how many of the squad pass it, and nothing about a full squad
    const hero = { definitionId: 101n, level: 1n, gearTier: 1n, rarity: 1n } as Unit;
    expect(req(4, [101n], [], new Map([[101n, hero]]))).toBe("REQUIREMENTS\nHERO: 1 / 1 Characters");
    expect(req(4, [])).toBe("REQUIREMENTS\nHERO: 0 / 1 Characters");
    // everything in the original's order: the fill, the named unit, the required kind, the categories, the excluded
    expect(req(3, [101n], [], new Map([[101n, hero]]))).toBe("REQUIREMENTS\nFULL SQUAD: 1 / 5 (0 / 2 SPELLS)\nHERO ONE\nHERO: 1 / 1 Characters\nCATEGORIES: HERO\nEXCLUDED UNITS: OTHER");
    expect(plainText("<u>A</u><br>B <color=#FF2C5A>1</color>")).toBe("A\nB 1");
    // the label gets the rich text: a required kind's count red while unmet, green once met
    const rich = (units: bigint[], owned = new Map<bigint, Unit>()) => squadRequirementsText(gd, 4, { units, spells: [], leader: units[0] ?? 0n }, owned, loc, 2);
    expect(rich([])).toContain("<color=#FF2C5A>0</color> / 1");
    expect(rich([101n], new Map([[101n, hero]]))).toContain("<color=#30FF00>1</color> / 1");
  });
});
