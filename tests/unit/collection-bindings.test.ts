import { create } from "@bufbuild/protobuf";
import { applyBadges } from "../../src/badges/apply";
import { badgeComponent, badgeModel } from "../support/badges";
import { describe, expect, test } from "vitest";
import { Gamedata, type GamedataSource } from "../../src/content/gamedata";
import { Loc, parseLoc } from "../../src/content/loc";
import { InventoryItemSchema, PlayerSchema, UnitSchema } from "../../src/gen/serverproto_pb";
import {
  applyCollectionBindings,
  applyFilterSortBindings,
  CARD,
  CHECKBOX_SELECTED,
  CHECKBOX_UNSELECTED,
  collectionCards,
  collectionTexts,
  filterSortTexts,
  INVENTORY,
  OPTION,
  optionAt,
  POPUP,
  VIEW_HIDDEN,
  type CollectionCard,
} from "../../src/screens/collection-bindings";
import { collectionList, collectionUnits, NONE } from "../../src/screens/collection-data";
import { rosterLook } from "../../src/screens/roster-bindings";
import type { UiComponent, UiNode, UiTree } from "../../src/ui/tree";
import { build, image, label, other, raw, sprite, view } from "../support/ui-tree";

// The collection bound onto synthetic copies of the unit inventory view and the filter / sort popup (only the nodes
// the bindings touch, at the paths of the v29 prefabs).

const EMPTY = sprite(1n);
const FILLED = sprite(2n);
const LOC = new Loc(
  parseLoc(
    [
      "UNIT_INVENTORY_CHARACTER_TITLE|CHARACTERS ({0} / {1})",
      "FRACTION_SEPARATOR|/",
      "UNIT_PROMO_MAT_COUNT_MAXED|MAXED",
      "UNIT_INVENTORY_FILTER_LOCKED|LOCKED",
      "UNIT_INVENTORY_FILTER_UNLOCKED|UNLOCKED",
      "UNIT_STAT_OFFENSE|OFFENSE",
      "UNIT_INVENTORY_SORT_LEVEL|LEVEL",
      "FILTER_SORT_ALL|ALL",
      "FILTER_SORT_DEFAULT|DEFAULT",
    ].join("\n"),
  ),
);

function card(): UiNode {
  return build("UnitInventoryListItem", {
    [CARD.portrait]: [raw()],
    [CARD.frame]: [image()],
    [CARD.gearBadge]: [image()],
    [CARD.gearTierLabel]: [label("1")],
    [CARD.stars]: [other("UnitRarityWidget", { spriteRefs: { _emptySprite: EMPTY, _filledSprite: FILLED } })],
    ...Object.fromEntries(Array.from({ length: 7 }, (_, i) => [`${CARD.stars}/Rarity Icon ${i}`, [image(EMPTY)]])),
    [CARD.level]: [label("99")],
    [CARD.stoneImage]: [raw()],
    [CARD.progressFill]: [{ ...image(), slicedFill: true } as UiComponent],
    [CARD.progressLabel]: [label("0/0")],
    [`-${CARD.customLabel}`]: [label("CUSTOM")],
    [CARD.locked]: [],
    [CARD.favorite]: [image()],
    "Gear Slots": [],
    Badge: [image(), badgeComponent("unitTraining", "unitPromotion", "unitAbility", "unitGear")],
  });
}

function inventory(): UiTree {
  const root = build("UnitInventoryView", {
    [INVENTORY.header]: [label("HEADER")],
    [INVENTORY.filterButton]: [image()],
    [INVENTORY.noUnits]: [label("NO CHARACTERS")],
    [INVENTORY.noSpells]: [label("NO SPELLS")],
    [INVENTORY.filterName]: [label("F")],
    [INVENTORY.sortName]: [label("S")],
    [INVENTORY.scrollView]: [other("WrappedScrollRect")],
    [INVENTORY.content]: [],
    [INVENTORY.spellCanvas]: [],
  });
  root.find(INVENTORY.content).children.push(card());
  return view("ui_view_unitinventoryview", root);
}

const option = (name: string) => build(name, { [OPTION.label]: [label("?")], [OPTION.checkbox]: [image()], [OPTION.check]: [image()] });
function popup(): UiTree {
  const root = build("FilterSortView", {
    [POPUP.scrim]: [image()],
    [POPUP.filters]: [other("WrappedScrollRect")],
    [`${POPUP.filters}/Viewport/Content`]: [],
    [POPUP.sorts]: [other("WrappedScrollRect")],
    [`${POPUP.sorts}/Viewport/Content`]: [],
  });
  for (const list of [POPUP.filters, POPUP.sorts]) root.find(`${list}/Viewport/Content`).children.push(option("FilterListItem"));
  for (const path of [POPUP.all, POPUP.default]) {
    const at = path.lastIndexOf("/");
    const parent = root.find(path.slice(0, at));
    parent.children.unshift(option(path.slice(at + 1)));
  }
  return view("ui_view_filtersortview", root);
}

const COINS = 13;
const PROMOTION = { rarityLevelRecipe: [0, 10, 15, 25, 30, 65, 85, 100].map((n) => ({ promotionMaterialCount: n, currencyCost: 0 })), unlockIgnoresCurrencyCost: true, promotionCurrencyItem: COINS };
const TABLES: Record<string, unknown> = {
  unit: [
    { id: 1, nameKey: "ALICE", obtainable: true, unlockRarity: 3, promotionMaterial: 501, icon: "icons/alice", categories: [], baseStats: { offense: 1234 } },
    { id: 2, nameKey: "BEAST", obtainable: true, unlockRarity: 2, promotionMaterial: 502, icon: "icons/beast", categories: [], baseStats: { offense: 40 } },
    { id: 3, nameKey: "CHIP", obtainable: true, unlockRarity: 1, promotionMaterial: 503, icon: "icons/chip", categories: [], baseStats: { offense: 7 } },
    { id: 4, nameKey: "MINION", obtainable: false, unlockRarity: 1, promotionMaterial: 504, icon: "icons/minion", categories: [] },
  ],
  unitCategory: [],
  unitPromotionTable: [PROMOTION],
  constants: {
    unitPromotionTable: PROMOTION,
    gearTierColors: [1, 2, 3, 4, 5].map((i) => ({ r: i * 10, g: 0, b: 0, a: 1 })),
  },
  inventoryItem: [{ id: 900, icon: "icons/stone" }],
};
const source: GamedataSource = { tables: async (names) => Object.fromEntries(names.filter((n) => n in TABLES).map((n) => [n, TABLES[n]])) };
const gamedata = () => Gamedata.load(source, LOC, ["unit", "unitCategory", "unitPromotionTable", "constants", "inventoryItem"]);

const player = () =>
  create(PlayerSchema, {
    unitInventory: [create(UnitSchema, { definitionId: 1n, level: 85n, rarity: 7n, gearTier: 4n, sorcererStoneId: 900n, offense: 2500n })],
    // BEAST: 25 of 25 shards (can unlock); CHIP: 3 of 10
    itemInventory: [create(InventoryItemSchema, { id: 502n, count: 25n }), create(InventoryItemSchema, { id: 503n, count: 3n })],
  });

async function cards(sort = NONE): Promise<CollectionCard[]> {
  const gd = await gamedata();
  return collectionCards(collectionList(collectionUnits(gd, player()), [], NONE, sort), sort, gd, LOC, new Set([3]));
}
const ICONS = new Map([["icons/alice", { bundle: "icons", pathId: 5n }], ["icons/stone", { bundle: "icons", pathId: 6n }]]);

describe("collection cards", () => {
  test("owned: the unit's level, stars, gear tier, stone; not owned: level 1 at its unlock rarity, its shards towards unlocking, the lock unless it can be unlocked", async () => {
    expect(await cards()).toEqual<CollectionCard[]>([
      // unlockable: moved to the front, no lock
      { definitionId: 2n, owned: false, level: 1, rarity: 2, gearTier: 1, portrait: "icons/beast", stone: null, progress: { text: "25 / 25", fill: 1 }, locked: false, favorite: false, custom: null, gear: [] },
      { definitionId: 1n, owned: true, level: 85, rarity: 7, gearTier: 4, portrait: "icons/alice", stone: "icons/stone", progress: { text: "MAXED", fill: 1 }, locked: false, favorite: false, custom: null, gear: [] },
      { definitionId: 3n, owned: false, level: 1, rarity: 1, gearTier: 1, portrait: "icons/chip", stone: null, progress: { text: "3 / 10", fill: 0.3 }, locked: true, favorite: true, custom: null, gear: [] },
    ]);
  });

  test("a stat sort shows the stat on each card: the player's for owned units, the base stat for the rest", async () => {
    expect((await cards(3)).map((c) => c.custom)).toEqual(["40", "2,500", "7"]);
  });
});

describe("collection bindings", () => {
  const look = async () => rosterLook(await gamedata());

  test("the header counts owned of obtainable; one card per unit filled from it; the spells tab hidden", async () => {
    const v = inventory();
    applyCollectionBindings(v, await cards(), { owned: 1, obtainable: 3, filterKey: null, sortKey: null }, LOC, await look(), ICONS);
    // the red dot counts what each card's unit has to do (the badge model; here only BEAST can be unlocked)
    applyBadges([v], (await badgeModel(player(), await gamedata())).model);
    const t = collectionTexts(v);
    expect(t.header).toBe("CHARACTERS (1 / 3)");
    expect([t.filter, t.sort, t.empty]).toEqual([null, null, false]);
    expect(t.cards).toEqual([
      { level: "1", stars: 2, gearTier: "", label: "25 / 25", locked: false, favorite: false, badge: true },
      { level: "85", stars: 7, gearTier: "4", label: "MAXED", locked: false, favorite: false, badge: false },
      { level: "1", stars: 1, gearTier: "", label: "3 / 10", locked: true, favorite: true, badge: false },
    ]);
    const [beast, alice, chip] = v.root.find(INVENTORY.content).children as [UiNode, UiNode, UiNode];
    expect(alice.find(CARD.portrait).component("RawImage")!.texture).toEqual({ bundle: "icons", pathId: 5n });
    expect(beast.find(CARD.portrait).active).toBe(false); // not located: drawn as nothing
    expect(alice.find(CARD.frame).component("Image")!.color).toEqual([40 / 255, 0, 0, 1]);
    expect(alice.find(CARD.stone).active).toBe(true);
    expect(chip.find(CARD.stone).active).toBe(false);
    expect(chip.find(CARD.progressFill).component("Image")!.fillAmount).toBeCloseTo(0.3);
    expect(chip.find(CARD.favorite).active).toBe(true);
    expect(alice.find(CARD.favorite).active).toBe(false);
    for (const h of VIEW_HIDDEN) expect(v.root.find(h.path).active, h.path).toBe(false);
  });

  test("binding again copies the card as extracted, not one already filled", async () => {
    const v = inventory();
    applyCollectionBindings(v, await cards(3), { owned: 1, obtainable: 3, filterKey: null, sortKey: "UNIT_STAT_OFFENSE" }, LOC, await look(), ICONS);
    applyCollectionBindings(v, await cards(), { owned: 1, obtainable: 3, filterKey: null, sortKey: null }, LOC, await look(), ICONS);
    expect(collectionTexts(v).cards.map((c) => c.label)).toEqual(["25 / 25", "MAXED", "3 / 10"]);
    expect(v.root.find(INVENTORY.content).children.every((c) => !c.find(CARD.customLabel).active)).toBe(true);
  });

  test("a chosen filter and sort show their names; a stat sort's value replaces the shard progress; nothing left shows the notice", async () => {
    const v = inventory();
    applyCollectionBindings(v, await cards(3), { owned: 1, obtainable: 3, filterKey: "UNIT_INVENTORY_FILTER_UNLOCKED", sortKey: "UNIT_STAT_OFFENSE" }, LOC, await look(), ICONS);
    const t = collectionTexts(v);
    expect([t.filter, t.sort]).toEqual(["UNLOCKED", "OFFENSE"]);
    expect(t.cards.map((c) => c.label)).toEqual(["40", "2,500", "7"]);
    applyCollectionBindings(v, [], { owned: 1, obtainable: 3, filterKey: "UNIT_INVENTORY_FILTER_LOCKED", sortKey: null }, LOC, await look(), ICONS);
    expect(collectionTexts(v).empty).toBe(true);
  });
});

describe("filter / sort popup", () => {
  const choice = { filters: ["UNIT_INVENTORY_FILTER_UNLOCKED", "UNIT_INVENTORY_FILTER_LOCKED"], sorts: ["UNIT_INVENTORY_SORT_LEVEL", "UNIT_STAT_OFFENSE"], filter: NONE, sort: 1 };

  test("ALL and the filters, DEFAULT and the sorts; the chosen one of each checked", () => {
    const v = popup();
    applyFilterSortBindings(v, choice, LOC);
    expect(filterSortTexts(v)).toEqual({ filters: ["ALL", "UNLOCKED", "LOCKED"], sorts: ["DEFAULT", "LEVEL", "OFFENSE"], filter: -1, sort: 1 });
    expect(v.root.find(POPUP.all).find(OPTION.checkbox).component("Image")!.color).toEqual(CHECKBOX_SELECTED);
    expect(v.root.find(POPUP.default).find(OPTION.checkbox).component("Image")!.color).toEqual(CHECKBOX_UNSELECTED);
  });

  test("a tap names the option under it: ALL / DEFAULT as -1", () => {
    const v = popup();
    applyFilterSortBindings(v, choice, LOC);
    const sorts = v.root.find(`${POPUP.sorts}/Viewport/Content`).children;
    expect(optionAt(v, [v.root.find(POPUP.all)])).toEqual({ column: "filter", index: -1 });
    expect(optionAt(v, [sorts[1]!.find(OPTION.label), sorts[1]!])).toEqual({ column: "sort", index: 1 });
    expect(optionAt(v, [v.root.find(POPUP.scrim)])).toBeNull();
  });
});
