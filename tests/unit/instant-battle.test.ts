import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { Gamedata } from "../../src/content/gamedata";
import { Loc } from "../../src/content/loc";
import { InventoryDeltaSchema, PlayerSchema } from "../../src/gen/serverproto_pb";
import { applyAutoWinButton, applyInstantBindings, AUTO_WIN, autoWinTap, autoWinUsable, cappedButtons, INSTANT, instantTexts, runButtonAt, runButtons, runRewards, runTap } from "../../src/screens/instant-battle";
import { textOf } from "../../src/ui/tree";
import { build, image, label, other, raw, view } from "../support/ui-tree";

const ENERGY = 9;
const loc = new Loc(
  new Map([
    ["INSTANT_BATTLE_NUM_USE_LABEL", "AUTO x{0}"],
    ["INSTANT_BATTLE_MAX_USE_LABEL", "AUTO MAX"],
    ["INSTANT_BATTLE_MAX_USE_AMOUNT_LABEL", "AUTO MAX x{0}"],
    ["INSTANT_BATTLE_BUTTON", "AUTO-WIN"],
    ["ENERGY_SHORT", "NOT ENOUGH ENERGY"],
    ["INSTANT_BATTLE_ATTEMPTS_REMAINING", "ATTEMPTS LEFT {0}"],
  ]),
);
const gamedata = () =>
  Gamedata.load(
    {
      tables: async () => ({
        constants: [{ instantBattleConstants: { minAttemptCount: 1, increasedAttemptCount: 3 } }],
        inventoryItem: [{ id: ENERGY, icon: "icons/energy", insufficientCountKey: "ENERGY_SHORT" }, { id: 13, icon: "icons/gold" }],
        lockableFeatures: [{ id: 1, lockableFeaturesList: [{ feature: "INSTANT_BATTLE", lockedDescriptionKey: "LOCKABLE_FEATURE_DESC_SIM" }] }],
      }),
    },
    loc,
    ["constants", "inventoryItem", "lockableFeatures"],
  );

describe("AUTO-WIN", () => {
  test("usable on an open node with three stars", () => {
    expect([autoWinUsable(3, true), autoWinUsable(2, true), autoWinUsable(3, false)]).toEqual([true, false, false]);
  });

  test("a tap: the feature's locked text first, then the three-star rule, else the popup", async () => {
    const gd = await gamedata();
    const locked = create(PlayerSchema, {});
    const open = create(PlayerSchema, { unlockedFeatures: [18n] });
    expect(autoWinTap(gd, locked, 3)).toEqual({ kind: "alert", key: "LOCKABLE_FEATURE_DESC_SIM" });
    expect(autoWinTap(gd, open, 2)).toEqual({ kind: "alert", key: "INSTANT_BATTLE_REQUIREMENTS_UNMET" });
    expect(autoWinTap(gd, open, 3)).toEqual({ kind: "open" });
    // a battle not open yet says so (after the feature's own text)
    expect(autoWinTap(gd, open, 3, false)).toEqual({ kind: "alert", key: "CAMPAIGN_BATTLE_NODE_LOCKED" });
    expect(autoWinTap(gd, locked, 3, false)).toEqual({ kind: "alert", key: "LOCKABLE_FEATURE_DESC_SIM" });
  });

  test("the run buttons: smallest, increased and as many as the energy pays for, with their costs", async () => {
    const gd = await gamedata();
    expect(runButtons(gd, loc, 8, 64n)).toEqual([
      { count: 1, label: "AUTO x1", cost: "8" },
      { count: 3, label: "AUTO x3", cost: "24" },
      { count: 8, label: "AUTO MAX x8", cost: "64" },
    ]);
    expect(runButtons(gd, loc, 8, 5n)[2]).toEqual({ count: 0, label: "AUTO MAX", cost: "0" });
  });

  test("a run the player cannot pay says the cost item's shortage text", async () => {
    const gd = await gamedata();
    const [one, three] = runButtons(gd, loc, 8, 20n);
    expect(runTap(gd, loc, one!, { itemId: ENERGY, count: 8 }, 20n)).toEqual({ kind: "run", count: 1 });
    expect(runTap(gd, loc, three!, { itemId: ENERGY, count: 8 }, 20n)).toEqual({ kind: "short", text: "NOT ENOUGH ENERGY" });
  });

  test("what a run won: the items it added", async () => {
    const gd = await gamedata();
    const delta = create(InventoryDeltaSchema, { items: [{ id: 13n, count: 150n }, { id: BigInt(ENERGY), count: -8n }, { id: 404n, count: 1n }] });
    expect(runRewards(delta, gd).map((r) => [r.icon, r.count])).toEqual([["icons/gold", "150"]]);
  });

  test("the details' button and the popup bind", async () => {
    const gd = await gamedata();
    const details = view(
      "ui_view_campaignnodedetailsview",
      build("CampaignNodeDetailsView", { [AUTO_WIN.button]: [image()], [AUTO_WIN.text]: [label("AUTO-WIN")], [AUTO_WIN.cost]: [label("99")], [AUTO_WIN.costIcon]: [raw()], [AUTO_WIN.lock]: [image()] }),
    );
    applyAutoWinButton(details, { usable: true, locked: false, cost: "8", costIcon: "icons/energy" }, loc, new Map([["icons/energy", { bundle: "b", pathId: 1n }]]));
    expect([textOf(details.root.find(AUTO_WIN.cost)), details.root.find(AUTO_WIN.lock).active, details.root.find(AUTO_WIN.costIcon).active]).toEqual(["8", false, true]);

    const spec: Record<string, ReturnType<typeof image>[]> = {
      [INSTANT.prompt]: [],
      [INSTANT.promptIcon]: [raw()],
      [INSTANT.noCostPrompt]: [label()],
      [`${INSTANT.rewards}/Viewport/Content`]: [],
      [INSTANT.rewards]: [other("WrappedScrollRect", { prefabRefs: { _listItem: "shared:1" } })],
      [INSTANT.withAttempts]: [],
      [INSTANT.noAttempts]: [],
    };
    for (const p of ["Cost Item Owned Container", "Slider", "One Available Container", "NoRefreshesRemainingLabel", "RefreshAttemptsButton", "AttemptCooldownNode"]) spec[`Overlay Canvas/Window/${p}`] = [];
    spec[INSTANT.cooldownTimer] = [label()];
    spec[INSTANT.remaining] = [label()];
    spec[`${INSTANT.refresh}/Text`] = [label()];
    for (const b of [...INSTANT.buttons, ...INSTANT.cappedButtons]) {
      spec[`${b}/Text`] = [label("*AUTO")];
      spec[`${b}/Cost Text`] = [label("1")];
      spec[`${b}/Cost Text/Cost Image`] = [raw()];
    }
    const item = build("InventoryItemListItem", { "InventoryItemIconWidget/Icon": [raw()], Label: [label()], "Exclusive Container": [], "Vip Exclusive": [], "Alert Background": [], CanUseGearIndicator: [], "Chance Icon": [], "Boost Icon": [], "InventoryItemIconWidget/Overlay 1": [], "InventoryItemIconWidget/Overlay 2": [] });
    const popup = view("ui_view_instantbattleview", build("InstantBattleView", spec), { "shared:1": item });
    applyInstantBindings(popup, { buttons: runButtons(gd, loc, 8, 64n), costIcon: "icons/energy", rewards: null }, new Map());
    expect(instantTexts(popup)).toEqual({ buttons: [{ label: "AUTO x1", cost: "8" }, { label: "AUTO x3", cost: "24" }, { label: "AUTO MAX x8", cost: "64" }], prompt: true, rewards: [], remaining: null, refresh: false });
    applyInstantBindings(popup, { buttons: runButtons(gd, loc, 8, 56n), costIcon: "icons/energy", rewards: runRewards(create(InventoryDeltaSchema, { items: [{ id: 13n, count: 150n }] }), gd) }, new Map());
    expect(instantTexts(popup)).toMatchObject({ prompt: false, rewards: ["150"] });
    expect(instantTexts(popup).buttons[2]).toEqual({ label: "AUTO MAX x7", cost: "56" });

    // an attempt-limited node: one battle and every attempt left, the count left; none left: REFRESH ATTEMPTS
    applyInstantBindings(popup, { buttons: cappedButtons(loc, 8, 3), costIcon: "icons/energy", rewards: null, attempts: 3 }, new Map(), loc);
    expect(instantTexts(popup)).toMatchObject({ buttons: [{ label: "AUTO x1", cost: "8" }, { label: "AUTO MAX x3", cost: "24" }], remaining: "ATTEMPTS LEFT 3", refresh: false });
    expect(runButtonAt(popup, [popup.root.find(INSTANT.cappedButtons[1])])).toBe(1);
    applyInstantBindings(popup, { buttons: cappedButtons(loc, 8, 0), costIcon: "icons/energy", rewards: null, attempts: 0 }, new Map(), loc);
    expect(instantTexts(popup)).toMatchObject({ buttons: [], remaining: "ATTEMPTS LEFT 0", refresh: true });

    // battles without an entry cost (an event tier): the no-cost prompt, no cost on the buttons
    applyInstantBindings(popup, { buttons: cappedButtons(loc, 0, 2), costIcon: null, rewards: null, attempts: 2 }, new Map(), loc);
    expect([popup.root.find(INSTANT.noCostPrompt).active, popup.root.find(INSTANT.prompt).active, popup.root.find(`${INSTANT.cappedButtons[0]}/Cost Text`).active]).toEqual([true, false, false]);
    expect(instantTexts(popup).prompt).toBe(true);

    // the next battle on cooldown: its node and timer in place of the attempts line and the buttons
    applyInstantBindings(popup, { buttons: cappedButtons(loc, 8, 2), costIcon: "icons/energy", rewards: null, attempts: 2, cooldownLeft: 90 }, new Map(), loc);
    expect([INSTANT.cooldown, INSTANT.withAttempts, INSTANT.remaining].map((p) => popup.root.find(p).active)).toEqual([true, false, false]);
    expect(textOf(popup.root.find(INSTANT.cooldownTimer))).not.toBe("");
    applyInstantBindings(popup, { buttons: cappedButtons(loc, 8, 2), costIcon: "icons/energy", rewards: null, attempts: 2 }, new Map(), loc);
    expect([INSTANT.cooldown, INSTANT.withAttempts].map((p) => popup.root.find(p).active)).toEqual([false, true]);
  });
});
