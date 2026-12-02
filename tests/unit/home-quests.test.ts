import { badgeLit } from "../../src/screens/badge";
import { create } from "@bufbuild/protobuf";
import { motion } from "../../src/motion/clock";
import { applyBadges } from "../../src/badges/apply";
import { badgeModel, masksOf } from "../support/badges";
import { gamedata } from "../support/unit-gamedata";
import { describe, expect, test } from "vitest";
import { Loc } from "../../src/content/loc";
import { PlayerActivitySchema, PlayerActivityType as T, PlayerSchema, InventoryItemSchema } from "../../src/gen/serverproto_pb";
import { applyHomeQuestBindings, HOME_INBOX_BADGE, HOME_QUESTS, homeQuestTexts } from "../../src/screens/home-quests";
import { applyHudBindings, GEMS, GOLD, HUD_GRID, HUD_ITEM, refreshHudCounts } from "../../src/screens/home-bindings";
import { build, image, label, other, sprite, view } from "../support/ui-tree";

const loc = new Loc(new Map([["ELITE_DESC", "Complete Elite Battles"], ["DAILY_COMPLETE_ALL_HOME_REMAINING_COUNT", "{0} QUESTS REMAINING"]]));

function home() {
  const fill = image();
  return view(
    "ui_view_homeview",
    build("HomeView", {
      [HOME_QUESTS.tile]: [image()],
      [HOME_QUESTS.count]: [label("11 QUESTS REMAINING")],
      [HOME_QUESTS.row]: [image()],
      [HOME_QUESTS.fill]: [fill],
      [HOME_QUESTS.progress]: [label("00 / 30")],
      [HOME_QUESTS.name]: [label("TXT GOES RIGHT HERE")],
      [HOME_QUESTS.go]: [image()],
      [HOME_QUESTS.claim]: [image()],
      [HOME_INBOX_BADGE]: [image(), other("Badge", { numberRefs: { _source: masksOf("inbox", "news", "dailyLogin").mask1 }, spriteRefs: { "_badgeSprites.0": sprite(1n), "_badgeSprites.1": sprite(2n), "_badgeSprites.2": sprite(3n) } })],
    }),
  );
}
const q = (id: number, current: number, required: number, sortOrder: number) =>
  create(PlayerActivitySchema, { definitionId: BigInt(id), currentValue: BigInt(current), requiredValue: BigInt(required), sortOrder: BigInt(sortOrder), type: T.DAILY_PLAYER_ACTIVITY, description: "ELITE_DESC" });

describe("home quest widgets", () => {
  test("the count, and the first quest's row: its description, progress and GO; CLAIM once done; no row without quests", () => {
    const v = home();
    applyHomeQuestBindings(v, create(PlayerSchema, { activities: [q(1, 0, 3, 30), q(2, 1, 1, 55)] }), loc);
    expect(homeQuestTexts(v)).toEqual({ count: "2 QUESTS REMAINING", row: { name: "Complete Elite Battles", progress: "0 / 3", button: "go" } });
    expect(v.root.find(HOME_QUESTS.fill).component("Image")?.fillAmount).toBe(0);
    applyHomeQuestBindings(v, create(PlayerSchema, { activities: [q(1, 3, 3, 30)] }), loc);
    expect(homeQuestTexts(v).row).toEqual({ name: "Complete Elite Battles", progress: "3 / 3", button: "claim" });
    expect(v.root.find(HOME_QUESTS.fill).component("Image")?.fillAmount).toBe(1);
    applyHomeQuestBindings(v, create(PlayerSchema, {}), loc);
    expect(homeQuestTexts(v).row).toBeNull();
  });

  test("the inbox badge (the badge model): hidden at 0, its sprite for the unread count, the last one for larger counts", async () => {
    const v = home();
    const badge = v.root.find(HOME_INBOX_BADGE);
    const { model } = await badgeModel(create(PlayerSchema, {}), await gamedata());
    applyBadges([v], model);
    expect(badgeLit(badge)).toBe(false);
    model.set("inboxUnread", 2);
    applyBadges([v], model);
    expect([badgeLit(badge), badge.component("Image")?.sprite?.pathId]).toEqual([true, 2n]);
    model.set("inboxUnread", 9);
    applyBadges([v], model);
    expect(badge.component("Image")?.sprite?.pathId).toBe(3n);
  });

  test("the header's counts follow the player after a claim", () => {
    const v = view("ui_view_hudview", build("HudView", { [`${HUD_GRID}/${HUD_ITEM}/Label`]: [label("0")], [`${HUD_GRID}/${HUD_ITEM}/Icon`]: [], [`${HUD_GRID}/${HUD_ITEM}/PlusButton`]: [], [`${HUD_GRID}/${HUD_ITEM}/Bonus Indicator`]: [], [`${HUD_GRID}/HudItemComponent`]: [], "Overlay Canvas/Back Button": [], "Overlay Canvas/Home Button": [], "Overlay Canvas/Settings Button": [], "Flyup Particle Canvas": [] }));
    applyHudBindings(v, create(PlayerSchema, {}), { shown: { back: true, right: "home", items: [{ itemId: GOLD }, { itemId: GEMS }] }, icons: new Map() });
    refreshHudCounts(v, create(PlayerSchema, { itemInventory: [create(InventoryItemSchema, { id: 13n, count: 1500n }), create(InventoryItemSchema, { id: 31n, count: 7n })] }), { play: (t) => t });
    motion.update(5); // the changed counts count to their new values
    expect(v.root.find(HUD_GRID).children.map((c) => c.find("Label").components[0])).toMatchObject([{ text: "1,500" }, { text: "7" }]);
  });
});
