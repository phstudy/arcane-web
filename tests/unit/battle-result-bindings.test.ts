import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { Gamedata } from "../../src/content/gamedata";
import { Loc } from "../../src/content/loc";
import { BattleLib_UpdateResult_Reason_ac53 as Reason, InventoryDeltaSchema } from "../../src/gen/serverproto_pb";
import { againTappedOff, applyResultBindings, DEFEAT, resultAction, resultRewards, resultTexts, VICTORY } from "../../src/screens/battle-result";
import { isInteractable } from "../../src/screens/button-state";
import { REWARD } from "../../src/screens/node-details-bindings";
import { build, image, label, other, raw, view } from "../support/ui-tree";

const loc = new Loc(
  new Map([
    ["BATTLE_RESULTS_VICTORY", "VICTORY!"],
    ["BATTLE_RESULTS_DEFEAT", "DEFEAT"],
    ["BATTLE_RESULTS_CONTINUE_BUTTON", "CONTINUE"],
    ["BATTLE_END_REASON_TURN_LIMIT_REACHED", "Turn Limit Reached"],
  ]),
);

const item = () =>
  build("InventoryItemListItem", {
    [REWARD.icon]: [raw()],
    [REWARD.label]: [label("000 - 000")],
    [REWARD.firstTime]: [image()],
    [REWARD.firstTimeLabel]: [label()],
    "Alert Background": [image()],
    CanUseGearIndicator: [image()],
    "Chance Icon": [image()],
    "Vip Exclusive": [image()],
    "Boost Icon": [image()],
    "InventoryItemIconWidget/Overlay 1": [image()],
    "InventoryItemIconWidget/Overlay 2": [image()],
  });
const scroll = () => [other("WrappedScrollRect", { prefabRefs: { _listItem: "shared:1" } })];

function victory() {
  const root = build("BattleVictoryView", {
    [VICTORY.label]: [label("VICTORY!")],
    ...Object.fromEntries(VICTORY.stars.map((p) => [p, [raw()]])),
    [VICTORY.rewards]: scroll(),
    [VICTORY.rewardsContent]: [],
    [VICTORY.continueText]: [label("*CONTINUE")],
    [VICTORY.daily]: [image()],
    [VICTORY.collection]: [image()],
    [VICTORY.progress]: [],
    [VICTORY.nextCost]: [label("*0")],
    [VICTORY.nextIcon]: [raw()],
    [VICTORY.nextAttempts]: [],
    [VICTORY.nextAttemptsLabel]: [label("0")],
    "Overlay Canvas/Skip Tutorial Container": [],
    "World/World Canvas/Victory Gradient": [image()],
  });
  return view("ui_view_battlevictoryview", root, { "shared:1": item() });
}

function defeat() {
  const root = build("BattleDefeatView", {
    "Overlay Canvas/dontForget": [label()],
    [DEFEAT.label]: [label("*DEFEAT")],
    [DEFEAT.reason]: [label("*YOU USED UP ALL YOUR TURNS!")],
    [DEFEAT.rewards]: scroll(),
    [DEFEAT.rewardsContent]: [],
    [DEFEAT.continueText]: [label()],
    [DEFEAT.collection]: [image()],
    [DEFEAT.progress]: [],
    [DEFEAT.replayCost]: [label("*0")],
    [DEFEAT.replayIcon]: [raw()],
    [DEFEAT.replayAttempts]: [],
    [DEFEAT.replayAttemptsLabel]: [label("0")],
  });
  return view("ui_view_battledefeatview", root, { "shared:1": item() });
}

describe("battle result", () => {
  test("rewards from the end's inventory delta (gains only), icons from gamedata", async () => {
    const gd = await Gamedata.load({ tables: async () => ({ inventoryItem: [{ id: 13, icon: "icons/gold" }, { id: 30, icon: "icons/xp" }] }) }, loc, ["inventoryItem"]);
    const delta = create(InventoryDeltaSchema, { items: [{ id: 13n, count: 5000n }, { id: 30n, count: 120n }, { id: 99n, count: -6n }] });
    expect(resultRewards(delta, gd)).toEqual([
      { itemId: 13n, icon: "icons/gold", count: "5,000" },
      { itemId: 30n, icon: "icons/xp", count: "120" },
    ]);
  });

  test("victory: banner, the stars won from the left, rewards, continue", () => {
    const v = victory();
    applyResultBindings(v, { won: true, stars: 2, reason: Reason.DEFAULT, rewards: [{ itemId: 13n, icon: "icons/gold", count: "5,000" }] }, loc, new Map([["icons/gold", { bundle: "icons", pathId: 1n }]]));
    expect(resultTexts(v, true)).toEqual({ title: "VICTORY!", stars: 2, rewards: ["5,000"], continue: "CONTINUE" });
    expect(VICTORY.stars.map((p) => v.root.find(p).active)).toEqual([true, true, false]);
    expect(v.root.find(VICTORY.progress).active).toBe(false); // no campaign battle: no NEXT
    expect([VICTORY.daily, VICTORY.collection].map((p) => v.root.find(p).active)).toEqual([true, true]);
    const reward = v.root.find(VICTORY.rewardsContent).children[0]!;
    expect(reward.find(REWARD.icon).component("RawImage")!.texture).toEqual({ bundle: "icons", pathId: 1n });
    expect(reward.find(REWARD.firstTime).active).toBe(false);
    // what was won is granted: no chance mark (the prefab's own state)
    expect(reward.find(REWARD.chance).active).toBe(false);
  });

  test("a campaign victory offers the next node's battle with its entry cost; its buttons say where they go", () => {
    const v = victory();
    const icons = new Map([["icons/energy", { bundle: "icons", pathId: 7n }]]);
    applyResultBindings(v, { won: true, stars: 3, reason: Reason.DEFAULT, rewards: [], again: { cost: "8", icon: "icons/energy", attempts: null } }, loc, icons);
    const root = v.root;
    expect(root.find(VICTORY.progress).active).toBe(true);
    expect(root.find(VICTORY.next).active).toBe(true);
    expect((root.find(VICTORY.nextCost).component("Text") as { text: string }).text).toBe("8");
    expect(root.find(VICTORY.nextIcon).component("RawImage")!.texture).toEqual({ bundle: "icons", pathId: 7n });
    expect(root.find(VICTORY.nextAttempts).active).toBe(false);
    expect(resultAction(v, true, [root.find(VICTORY.next)])).toBe("again");
    expect(resultAction(v, true, [root.find(VICTORY.daily)])).toBe("quests");
    expect(resultAction(v, true, [root.find(VICTORY.collection)])).toBe("collection");
    expect(resultAction(v, true, [root.find(VICTORY.continue)])).toBe("continue");
    expect(resultAction(v, true, [root])).toBeUndefined();
    // no next battle (the campaign's last, or one the player's units cannot enter): no NEXT, its taps go nowhere
    const last = victory();
    applyResultBindings(last, { won: true, stars: 3, reason: Reason.DEFAULT, rewards: [], again: null }, loc, icons);
    expect(last.root.find(VICTORY.progress).active).toBe(false);
    expect(resultAction(last, true, [last.root.find(VICTORY.next)])).toBeUndefined();
  });

  test("the offered battle's attempts left beside its cost when it has daily attempts (none left or no limit: hidden); its cost does not grey it (a short energy is the tap's to say)", () => {
    const v = victory();
    applyResultBindings(v, { won: true, stars: 3, reason: Reason.DEFAULT, rewards: [], again: { cost: "8", icon: "icons/energy", attempts: 2 } }, loc, new Map());
    expect(v.root.find(VICTORY.nextAttempts).active).toBe(true);
    expect((v.root.find(VICTORY.nextAttemptsLabel).component("Text") as { text: string }).text).toBe("2");
    expect(isInteractable(v.root.find(VICTORY.next))).toBe(true);
    expect(resultAction(v, true, [v.root.find(VICTORY.next)])).toBe("again");
    expect(againTappedOff(v, true, [v.root.find(VICTORY.continue)])).toBe(false);
    const blocked = victory();
    applyResultBindings(blocked, { won: true, stars: 3, reason: Reason.DEFAULT, rewards: [], again: { cost: "8", icon: "icons/energy", attempts: null, blocked: true } }, loc, new Map());
    expect(isInteractable(blocked.root.find(VICTORY.next))).toBe(false); // a squad the node lets in cannot be fielded: greyed, and the tap refuses
    expect(againTappedOff(blocked, true, [blocked.root.find(VICTORY.next)])).toBe(true);
    const d = defeat();
    applyResultBindings(d, { won: false, stars: 0, reason: Reason.DEFAULT, rewards: [], again: { cost: "8", icon: "icons/energy", attempts: 0 } }, loc, new Map());
    expect(d.root.find(DEFEAT.replayAttempts).active).toBe(false);
    expect(isInteractable(d.root.find(DEFEAT.replay))).toBe(true);
    const one = defeat();
    applyResultBindings(one, { won: false, stars: 0, reason: Reason.DEFAULT, rewards: [], again: { cost: "8", icon: "icons/energy", attempts: 1 } }, loc, new Map());
    expect(one.root.find(DEFEAT.replayAttempts).active).toBe(true);
    expect((one.root.find(DEFEAT.replayAttemptsLabel).component("Text") as { text: string }).text).toBe("1");
  });

  test("a campaign defeat offers the same battle again with its entry cost, and the collection", () => {
    const d = defeat();
    applyResultBindings(d, { won: false, stars: 0, reason: Reason.DEFAULT, rewards: [], again: { cost: "8", icon: "icons/energy", attempts: null } }, loc, new Map());
    expect(d.root.find(DEFEAT.progress).active).toBe(true);
    expect((d.root.find(DEFEAT.replayCost).component("Text") as { text: string }).text).toBe("8");
    expect(d.root.find(DEFEAT.replayAttempts).active).toBe(false);
    expect(resultAction(d, false, [d.root.find(DEFEAT.replay)])).toBe("again");
    expect(resultAction(d, false, [d.root.find(DEFEAT.collection)])).toBe("collection");
  });

  test("defeat: banner, the reason when there is one", () => {
    const d = defeat();
    applyResultBindings(d, { won: false, stars: 0, reason: Reason.TURN_LIMIT_REACHED, rewards: [] }, loc, new Map());
    expect(resultTexts(d, false)).toEqual({ title: "DEFEAT", stars: 0, rewards: [], continue: "CONTINUE" });
    expect((d.root.find(DEFEAT.reason).component("Text") as { text: string }).text).toBe("Turn Limit Reached");
    const plain = defeat();
    applyResultBindings(plain, { won: false, stars: 0, reason: Reason.DEFAULT, rewards: [] }, loc, new Map());
    expect(plain.root.find(DEFEAT.reason).active).toBe(false);
    expect(plain.root.find("Overlay Canvas/dontForget").active).toBe(true); // the reminder stays as the prefab has it
  });
});
