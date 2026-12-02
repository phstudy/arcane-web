import { expect, test } from "vitest";
import { STATS, STAT_ITEM, STATS_VIEW, bindStats, statsModel, statsTexts } from "../../src/screens/unit-stats-bindings";
import { build, image, label, other, raw, sprite, view } from "../support/ui-tree";
import { HERO_ROW, LOC, gamedata, heroUnit } from "../support/unit-gamedata";

// The stats popup: eleven rows in a fixed order, whole numbers grouped, the rest as percentages; rows alternate colours.

function statsView() {
  const root = build("UnitStatsView", {
    [STATS.portrait]: [raw()],
    [STATS.gearColor]: [image()],
    [STATS.name]: [label("UNIT NAME")],
    [STATS.level]: [label("LVL 00")],
    [STATS.power]: [label("000")],
    [STATS.categories]: [label("CATEGORIES")],
    [`${STATS.rarity}/Rarity Icon 1`]: [image()],
    [STATS.roleIcon]: [image()],
    [STATS.roleLabel]: [label("HEALER")],
    [`${STATS.content}/Unit Stat List Item/${STAT_ITEM.bg}`]: [image()],
    [`${STATS.content}/Unit Stat List Item/${STAT_ITEM.icon}`]: [image()],
    [`${STATS.content}/Unit Stat List Item/${STAT_ITEM.name}`]: [label("MORE TEXT")],
    [`${STATS.content}/Unit Stat List Item/${STAT_ITEM.value}`]: [label("8,888")],
  });
  root.components.push(other("UnitStatsViewMonoBehaviour", { spriteRefs: { "_serializedFields.OffenseTexture": sprite(5n), "_serializedFields.UnitRoleSpriteLookup._sprites.0": { ...sprite(9n), name: "role_support" } } }));
  root.find(`${STATS.content}/Unit Stat List Item`).components.push(other("UnitStatListItem", { colorRefs: { _evenBgColor: [0.3, 0.2, 0.4, 1], _oddBgColor: [0.4, 0.3, 0.6, 1] } }));
  return view(STATS_VIEW, root);
}

test("the player's unit: header, role, eleven rows", async () => {
  const gd = await gamedata();
  const v = statsView();
  bindStats(v, statsModel(HERO_ROW, heroUnit({ level: 7n, powerRating: 23456n }), gd, LOC), new Map());
  const t = statsTexts(v);
  expect(t).toMatchObject({ name: "HERO", level: "LEVEL: 7", power: "23,456", categories: "THE MOVIE;  KINGDOM;  HERO;  SUPPORT", role: "SUPPORT" });
  expect(t.rows).toEqual([
    ["OFFENSE", "1,234"],
    ["UNIT_STAT_DEFENSE", "567"],
    ["UNIT_STAT_HEALTH", "89,012"],
    ["UNIT_STAT_RECOVERY", "33"],
    ["CRIT CHANCE", "5.00 %"],
    ["UNIT_STAT_CRIT_POWER", "150.00 %"],
    ["UNIT_STAT_SPEED", "101"],
    ["UNIT_STAT_POTENCY", "12.35 %"],
    ["UNIT_STAT_TENACITY", "20.00 %"],
    ["UNIT_STAT_ACCURACY", "0.00 %"],
    ["UNIT_STAT_EVASION", "2.50 %"],
  ]);
  const items = v.root.find(STATS.content).children;
  expect(items[0]!.find(STAT_ITEM.icon).component("Image")!.sprite!.pathId).toBe(5n);
  expect(items.slice(0, 2).map((i) => i.find(STAT_ITEM.bg).component("Image")!.color)).toEqual([
    [0.3, 0.2, 0.4, 1],
    [0.4, 0.3, 0.6, 1],
  ]);
  expect(v.root.find(STATS.roleIcon).component("Image")!.sprite!.pathId).toBe(9n);
});

test("a unit not owned: its base stats at level 1, no power", async () => {
  const gd = await gamedata();
  const v = statsView();
  bindStats(v, statsModel(HERO_ROW, undefined, gd, LOC), new Map());
  const t = statsTexts(v);
  expect(t).toMatchObject({ level: "LEVEL: 1", power: "0" });
  expect(t.rows[0]).toEqual(["OFFENSE", "10"]);
  expect(t.rows[5]).toEqual(["UNIT_STAT_CRIT_POWER", "150.00 %"]);
});
