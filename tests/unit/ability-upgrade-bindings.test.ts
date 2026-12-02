import { expect, test } from "vitest";
import { Loc, parseLoc } from "../../src/content/loc";
import { ABILITY, ABILITY_HIDDEN, ABILITY_VIEW, INGREDIENT_ITEM, LEVEL_ITEM, abilityLook, abilityModel, abilityTexts, balanceVarValues, bindAbility, formatText, stackLevelRows } from "../../src/screens/ability-upgrade-bindings";
import { ABILITY_ITEM } from "../../src/screens/unit-details-bindings";
import { build, image, label, other, raw, view } from "../support/ui-tree";
import { GOLD, HERO_ROW, gamedata, heroUnit } from "../support/unit-gamedata";

// The ability upgrade view: the levels with their previews, the current level, and for the selected level its
// requirements, ingredients and button.

const loc = new Loc(
  new Map([
    ...[...["UNIT_ABILITY_LEVEL|LVL {0}", "UNIT_ABILITY_LOCKED|LOCKED", "ABILITY_UPGRADE_LEVEL_PREVIEW_PREFIX|LVL {0}:", "UNIT_ABILITY_LEVEL_REQUIREMENT|CHARACTER LEVEL {0}", "UNIT_ABILITY_GEAR_REQUIREMENT|GEAR TIER {0}", "ABILITY_UNLOCK_BUTTON|UNLOCK", "ABILITY_UPGRADE_BUTTON|UPGRADE", "P|+{0:P0} damage", "D|Deal {0:N0} damage"].map((l) => l.split("|") as [string, string])],
    ...parseLoc(["HERO_NAME|HERO", "HERO_BASIC|STRIKE", "UNIT_ABILITY_TYPE_BASIC|BASIC", "CAT_SUPPORT|SUPPORT"].join("\n")),
  ]),
);

function abilityView() {
  const root = build("AbilityUpgradeView", {
    ...Object.fromEntries(Object.values(ABILITY).map((p) => [p, []])),
    ...Object.fromEntries(ABILITY_HIDDEN.map((h) => [h.path, []])),
    [ABILITY.title]: [label("UNIT NAME")],
    [ABILITY.currentLevel]: [label("LVL 1")],
    [ABILITY.currentDescription]: [label("DESC")],
    [ABILITY.upgradeText]: [label("UPGRADE")],
    [ABILITY.levelRequirement]: [label("LEVEL X")],
    [ABILITY.gearRequirement]: [label("GEAR TIER X")],
    [ABILITY.categoryName]: [label("CAT")],
    [ABILITY.categoryIcon]: [image()],
    [`${ABILITY.card}/${ABILITY_ITEM.icon}`]: [raw()],
    [`${ABILITY.card}/${ABILITY_ITEM.frame}`]: [image()],
    [`${ABILITY.card}/${ABILITY_ITEM.chargeBg}`]: [image()],
    [`${ABILITY.card}/${ABILITY_ITEM.charges}`]: [],
    [`${ABILITY.card}/${ABILITY_ITEM.special}`]: [raw()],
    [`${ABILITY.card}/${ABILITY_ITEM.level}`]: [label("LVL 4")],
    [`${ABILITY.card}/${ABILITY_ITEM.locked}`]: [image()],
    [`${ABILITY.card}/${ABILITY_ITEM.leader}`]: [image()],
    [`${ABILITY.card}/${ABILITY_ITEM.name}`]: [label("n")],
    [`${ABILITY.card}/${ABILITY_ITEM.type}`]: [label("t")],
    [`${ABILITY.levels}/Ability Level Preview List Item/${LEVEL_ITEM.bg}`]: [image()],
    [`${ABILITY.levels}/Ability Level Preview List Item/${LEVEL_ITEM.check}`]: [image()],
    [`${ABILITY.levels}/Ability Level Preview List Item/${LEVEL_ITEM.prefix}`]: [label("LVL 00:")],
    [`${ABILITY.levels}/Ability Level Preview List Item/${LEVEL_ITEM.lock}`]: [image()],
    [`${ABILITY.levels}/Ability Level Preview List Item/${LEVEL_ITEM.description}`]: [label("LINE")],
    [`${ABILITY.levels}/Ability Level Preview List Item/${LEVEL_ITEM.icon}`]: [raw()],
    [`${ABILITY.ingredientContent}/InventoryItemListItem/${INGREDIENT_ITEM.icon}/Icon`]: [raw()],
    [`${ABILITY.ingredientContent}/InventoryItemListItem/${INGREDIENT_ITEM.icon}/Overlay 1`]: [image()],
    [`${ABILITY.ingredientContent}/InventoryItemListItem/${INGREDIENT_ITEM.label}`]: [label("0/0")],
    [`${ABILITY.ingredientContent}/InventoryItemListItem/${INGREDIENT_ITEM.find}`]: [image()],
  });
  root.components.push(other("AbilityUpgradeViewMonoBehaviour", { colorRefs: { "_serializedFields.RequirementsMetLabelColor": [0, 1, 0, 1], "_serializedFields.RequirementsUnmetLabelColor": [1, 0, 0, 1] } }));
  return view(ABILITY_VIEW, root);
}

test("composite format items: percentages and grouped numbers; a value not worked out shows ?", () => {
  expect(formatText("+{0:P0} damage", [0.5])).toBe("+50% damage");
  expect(formatText("{0:N0} and {1:P1}", [12345.6, 0.1234])).toBe("12,346 and 12.3%");
  expect(formatText("Deal {0:N0}", [])).toBe("Deal ?");
});

test("an ability at level 1: the next level selected, its requirement unmet (red, the only requirement shown), its ingredients, and neither UPGRADE nor FIND while a requirement is unmet", async () => {
  const gd = await gamedata();
  const def = structuredClone(HERO_ROW);
  def.abilities[0]!.levels[1]!.previewUpgradeDescription = "P";
  (def.abilities[0]!.levels[1] as Record<string, unknown>).previewUpgradeVars = [0.5];
  const m = abilityModel(def, heroUnit({ gearTier: 1n, abilityLevel: [1n, 0n, 0n] }), 0, gd, loc, (id) => (id === GOLD ? 6000 : 10));
  expect(m.selected).toBe(1);
  expect(m.prevent).toEqual(["unmet-gear-tier", "missing-ingredients"]);
  const v = abilityView();
  bindAbility(v, m, abilityLook(v), new Map());
  expect(abilityTexts(v)).toEqual({
    title: "HERO",
    currentLevel: "LVL 1",
    levels: [
      ["LVL 1:", "+? damage", true],
      ["LVL 2:", "+50% damage", false],
    ],
    button: null,
    find: false,
    earned: false,
    // a requirement shows only while it is unmet: the level (none) not at all
    requirements: ["GEAR TIER 3"],
    ingredients: ["10 / 50", "6,000 / 5,000"],
    category: "CAT_KINGDOM",
  });
  expect(m.findItem).toBe(133);
  expect(v.root.find(ABILITY.gearRequirement).component("Text")!.color).toEqual([1, 0, 0, 1]);
  expect(v.root.find(ABILITY.levelRequirement).active).toBe(false);
  // the gear tier reached, an ingredient gems cannot buy missing: FIND in place of UPGRADE
  const met = abilityModel(def, heroUnit({ gearTier: 3n, abilityLevel: [1n, 0n, 0n] }), 0, gd, loc, (id) => (id === GOLD ? 6000 : 10));
  bindAbility(v, met, abilityLook(v), new Map());
  expect(abilityTexts(v)).toMatchObject({ button: null, find: true });
  // the ingredient on hand: UPGRADE
  const has = abilityModel(def, heroUnit({ gearTier: 3n, abilityLevel: [1n, 0n, 0n] }), 0, gd, loc, (id) => (id === GOLD ? 6000 : 50));
  bindAbility(v, has, abilityLook(v), new Map());
  expect(abilityTexts(v)).toMatchObject({ button: "UPGRADE", find: false });
  // the gear tier reached: no requirement shows
  bindAbility(v, abilityModel(def, heroUnit({ gearTier: 3n, abilityLevel: [1n, 0n, 0n] }), 0, gd, loc, () => 50), abilityLook(v), new Map());
  expect(abilityTexts(v).requirements).toEqual([]);
});

test("the current description's values: each balance var at the unit's level, times the stats it is flagged with", async () => {
  const gd = await gamedata();
  const def = structuredClone(HERO_ROW);
  const basic = def.abilities[0] as Record<string, unknown>;
  basic.balanceVars = [
    { values: [1.5, 2], offense: true, health: false },
    { values: [0.25, 0.5], offense: false },
  ];
  (basic.levels as Record<string, unknown>[])[0]!.description = "D2";
  const l = new Loc(new Map([["D2", "Deal {0:N0} damage, +{1:P0}"], ["UNIT_ABILITY_LEVEL", "LVL {0}"]]));
  const m = abilityModel(def, heroUnit({ offense: 1234n, abilityLevel: [1n, 0n, 0n] }), 0, gd, l, () => 0);
  expect(m.currentDescription).toBe("Deal 1,851 damage, +25%");
  expect(balanceVarValues(basic, heroUnit({ offense: 1234n, abilityLevel: [2n, 0n, 0n] }), def)).toEqual([2468, 0.5]);
  // a unit not owned: the row's base stats (offense 10), the first value
  expect(balanceVarValues(basic, undefined, def)).toEqual([15, 0.25]);
});

test("level rows stack from the top, each the list's width, its text's height plus the padding, at least the minimum", () => {
  const list = build("Content", { a: [], b: [], c: [] });
  const grid = { type: "WrappedGridLayoutGroup", enabled: true, kind: "GridLayout", padding: { left: 0, right: 0, top: 0, bottom: 0 }, cellSize: { x: 240, y: 240 }, spacing: { x: 24, y: 12 }, startCorner: 0, startAxis: 0, constraint: 0, constraintCount: 2, childAlignment: 0 } as const;
  list.components.push({ ...grid }, other("AbilityLevelsPreviewLayoutGroup", { numberRefs: { _spacing: 5, _listItemHeightPadding: 45, _minListItemHeight: 125 } }));
  stackLevelRows(list, 800, [
    { description: 40, prefix: 30 },
    { description: 120, prefix: 30 },
    { description: 10, prefix: 10 },
  ]);
  const rects = list.children.map((r) => [r.rect!.anchoredPosition.y, r.rect!.sizeDelta.y, r.rect!.sizeDelta.x, r.rect!.anchoredPosition.x]);
  expect(rects).toEqual([
    [-62.5, 125, 800, 400], // 40 + 30 + 45 = 115: the minimum 125
    [-(130 + 97.5), 195, 800, 400], // 120 + 30 + 45
    [-(130 + 200 + 62.5), 125, 800, 400],
  ]);
  // the list's grid group would place them again: the level list's own group comes last
  expect(list.components[0]!.enabled).toBe(false);
});

test("a level already owned: UPGRADE EARNED instead of the button", async () => {
  const gd = await gamedata();
  const m = abilityModel(HERO_ROW, heroUnit({ abilityLevel: [2n, 0n, 0n] }), 0, gd, loc, () => 0, 0);
  const v = abilityView();
  bindAbility(v, m, abilityLook(v), new Map());
  expect(abilityTexts(v)).toMatchObject({ earned: true, button: null });
});
