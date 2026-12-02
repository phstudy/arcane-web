// The ids a view answers itself: each view reads its ids as the game does, and every view the table names is answered
// by a screen (a view nobody answers would leave its guide steps waiting for a pointer that never shows).
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { TARGETS, readTarget, type TargetView } from "../../src/screens/guide-targets";

describe("each view reads its own ids", () => {
  test("the collection: by what the unit can do, by category, by id, by gear tier", () => {
    expect(TARGETS.UnitInventoryView("*train_unit")).toEqual({ kind: "train", side: null });
    expect(TARGETS.UnitInventoryView("*train_unit_hero")).toEqual({ kind: "train", side: "hero" });
    expect(TARGETS.UnitInventoryView("*equip_gear_unit_villain")).toEqual({ kind: "equipGear", side: "villain" });
    expect(TARGETS.UnitInventoryView("*ability_upgrade_unit")).toEqual({ kind: "abilityUpgrade", side: null });
    expect(TARGETS.UnitInventoryView("*first_unlocked_unit")).toEqual({ kind: "firstUnlocked" });
    expect(TARGETS.UnitInventoryView("*unit:39")).toEqual({ kind: "unit", unitId: 39n });
    expect(TARGETS.UnitInventoryView("*can_craft_any_unowned_gear:3")).toEqual({ kind: "craftGear", tier: 3 });
    for (const bad of ["*unit", "*unit:x", "*unit:1:2", "*first_unlocked_units", "train_unit"]) expect(TARGETS.UnitInventoryView(bad), bad).toBeNull();
  });

  test("a unit's details: gear slots and abilities", () => {
    expect(TARGETS.UnitDetailsView("*equip_gear_slot")).toEqual({ kind: "equipGearSlot", item: null });
    expect(TARGETS.UnitDetailsView("*equip_gear_slot:77")).toEqual({ kind: "equipGearSlot", item: 77n });
    expect(TARGETS.UnitDetailsView("*ability_id:3")).toEqual({ kind: "abilityId", abilityId: 3 });
    expect(TARGETS.UnitDetailsView("*empty_unowned_gear_slot_item:7")).toEqual({ kind: "missingGear", item: 7n });
    expect(TARGETS.UnitDetailsView("*leader_ability")).toEqual({ kind: "leaderAbility" });
    expect(TARGETS.UnitDetailsView("*ability_id")).toBeNull();
  });

  test("the gear view: the item find list's entry and its part (split at ;), a crafting column", () => {
    expect(TARGETS.UnitGearView("*item_find;*campaign_reward:5;*reward:6")).toEqual({ kind: "itemFind", entry: { kind: "campaignReward", item: 5n }, part: { kind: "reward", item: 6n } });
    expect(TARGETS.UnitGearView("*item_find;*campaign_reward:5;_battleButton")).toEqual({ kind: "itemFind", entry: { kind: "campaignReward", item: 5n }, part: { kind: "field", field: "_battleButton" } });
    expect(TARGETS.UnitGearView("*item_find;*campaign_reward:5")).toBeNull();
    expect(TARGETS.UnitGearView("*combine:0")).toEqual({ kind: "combine", column: 0 });
    expect(TARGETS.UnitGearView("*combine:-1")).toBeNull();
  });

  test("the campaign: a map's reward, the furthest instant win, an address", () => {
    expect(TARGETS.CampaignView("*reward:1")).toEqual({ kind: "reward", map: 1 });
    expect(TARGETS.CampaignView("*furthest_instant_win_hard:_button")).toEqual({ kind: "furthestInstantWin", hard: true, field: "_button" });
    expect(TARGETS.CampaignView("12:0:1:2:_button")).toEqual({ kind: "address", campaign: 12n, chapter: 0, x: 1, y: 2, field: "_button" });
    expect(TARGETS.CampaignView("*grand_energy_icon")).toBeNull(); // the header's
    expect(TARGETS.HudView("*grand_energy_icon")).toEqual({ kind: "*grand_energy_icon" });
  });

  test("lists by an entry and a field: events, the pass's tiers, the tower select", () => {
    expect(TARGETS.ScheduledEventView("*event_group:83:_enterButtonSmall")).toEqual({ kind: "group", group: 83n, field: "_enterButtonSmall" });
    expect(TARGETS.ScheduledEventView("*event_tier:0:_enterBattleButton")).toEqual({ kind: "tier", index: 0, field: "_enterBattleButton" });
    expect(TARGETS.PassportSeasonLevelsView("*level:50:*premium")).toEqual({ level: 50, part: "premium" });
    expect(TARGETS.PassportSeasonLevelsView("*level:50:*gold")).toBeNull();
    expect(TARGETS.TowerSelectView("*tower:7:0")).toEqual({ tower: 7n, map: 0n });
    expect(readTarget("HomeView", "*tower:7:0")).toBeNull(); // a view that answers none
  });
});

test("a screen answers every view the table reads ids for", () => {
  const dir = join(__dirname, "../../src/screens");
  const source = readdirSync(dir)
    .filter((f) => f.endsWith(".ts"))
    .map((f) => readFileSync(join(dir, f), "utf8"))
    .join("\n");
  // the views each answerPointAt call names (a call may name either of two by what the screen shows)
  const answered = new Set([...source.matchAll(/answerPointAt\(([^\n]*)/g)].flatMap((m) => [...m[1]!.matchAll(/"(\w+)"/g)].map((q) => q[1]!)));
  const missing = (Object.keys(TARGETS) as TargetView[]).filter((v) => !answered.has(v));
  expect(missing, "views whose ids no screen answers: bind them with answerPointAt where the screen binds the view").toEqual([]);
});
