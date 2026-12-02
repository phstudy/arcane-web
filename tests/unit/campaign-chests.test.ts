import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { Gamedata } from "../../src/content/gamedata";
import { Loc } from "../../src/content/loc";
import { PlayerActivitySchema } from "../../src/gen/serverproto_pb";
import { applyChestInfoBindings, applyChooseBindings, blockedFrom, campaignChests, CHEST_INFO, chestInfoTexts, chestItems, chestState, CHOOSE, chooseAt, rewardChoice } from "../../src/screens/campaign-chests";
import { textOf } from "../../src/ui/tree";
import { build, image, label, other, raw, view } from "../support/ui-tree";

const loc = new Loc(new Map([["PLAYER_ACTIVITY_CLAIM", "CLAIM"], ["PLAYER_ACTIVITY_CHOOSE_REWARD_POPUP_TITLE", "SELECT YOUR REWARD"], ["CAMPAIGN_REWARD_NODE_TEXT", "PRIZE"], ["GOLD", "GOLD COINS"]]));
const gamedata = () =>
  Gamedata.load(
    { tables: async () => ({ campaign: [{ id: 3, maps: [{ rewardPlayerActivityId: 11, rewardAsset: "cmp_shared/campaign_reward_global" }, {}, { rewardPlayerActivityId: 12 }] }], inventoryItem: [{ id: 13, icon: "icons/gold", nameKey: "GOLD" }] }) },
    loc,
    ["campaign", "inventoryItem"],
  );
const activity = (id: number, current: number, required: number, choices = 0) =>
  create(PlayerActivitySchema, { definitionId: BigInt(id), currentValue: BigInt(current), requiredValue: BigInt(required), rewardChoices: Array.from({ length: choices }, () => ({ rewards: [{ id: 13n, count: 25000n }] })) });

describe("campaign chests", () => {
  test("a chest per map naming a reward activity: locked until complete, claimable, claimed once the activity is gone", async () => {
    const gd = await gamedata();
    expect([chestState(activity(1, 0, 1)), chestState(activity(1, 1, 1)), chestState(undefined)]).toEqual(["locked", "claimable", "claimed"]);
    const chests = campaignChests(gd, { activities: [activity(11, 1, 1), activity(12, 0, 1)] }, 3, true);
    expect(chests.map((c) => [c.mapIndex, c.state, c.elite, c.rewardAsset])).toEqual([[0, "claimable", true, "cmp_shared/campaign_reward_global"], [2, "locked", true, ""]]);
    // the maps after a chest waiting to be claimed stay locked
    expect(blockedFrom(chests)).toBe(1);
    expect(blockedFrom(campaignChests(gd, { activities: [activity(12, 0, 1)] }, 3))).toBe(Infinity);
  });

  test("choose a reward: an option per choice, CLAIM sends the choice + 1", () => {
    const v = view("ui_view_playeractivitychooserewardview", build("PlayerActivityChooseRewardView", { [CHOOSE.header]: [label()], [CHOOSE.scrim]: [image()], [`${CHOOSE.options}/Option template/${CHOOSE.claimText}`]: [label()], [`${CHOOSE.options}/Option template/${CHOOSE.pack}`]: [raw()], [`${CHOOSE.options}/Option template/Camera`]: [], [`${CHOOSE.options}/Option template/vfx_ui_tile_reward_l_01`]: [], [`${CHOOSE.options}/Option template/dots`]: [] }));
    const a = activity(11, 1, 1, 2);
    applyChooseBindings(v, a, loc);
    const opts = v.root.find(CHOOSE.options).children;
    expect([textOf(v.root.find(CHOOSE.header)), opts.length, textOf(opts[1]!.find(CHOOSE.claimText))]).toEqual(["SELECT YOUR REWARD", 2, "CLAIM"]);
    expect(chooseAt(v, [opts[1]!.find(CHOOSE.claim)])).toBe(1);
    expect([rewardChoice(a, 1), rewardChoice(activity(11, 1, 1), 0)]).toEqual([2n, 0n]);
  });

  test("what a locked chest holds: a row per item", async () => {
    const gd = await gamedata();
    const row = "Drop Details List Item";
    const spec: Record<string, ReturnType<typeof raw>[]> = { [CHEST_INFO.title]: [label()], [CHEST_INFO.list]: [other("WrappedScrollRect")] };
    for (const p of ["Image/InventoryItemIconWidget/Icon"]) spec[`${CHEST_INFO.content}/${row}/${p}`] = [raw()];
    for (const p of ["Item Name", "Quantity/Prefix", "Quantity/Quantity"]) spec[`${CHEST_INFO.content}/${row}/${p}`] = [label()];
    for (const p of ["Owned", "ChanceIcon", "Image/VipIcon", "Image/InventoryItemIconWidget/Overlay 1", "Image/InventoryItemIconWidget/Overlay 2"]) spec[`${CHEST_INFO.content}/${row}/${p}`] = [image()];
    const v = view("ui_view_itemcountinfopopupview", build("ItemCountInfoPopupView", spec));
    applyChestInfoBindings(v, chestItems(gd, activity(11, 0, 1, 1)), loc, new Map());
    expect([textOf(v.root.find(CHEST_INFO.title)), chestInfoTexts(v)]).toEqual(["PRIZE", ["GOLD COINS 25,000"]]);
  });
});
