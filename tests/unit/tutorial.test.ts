import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { Gamedata } from "../../src/content/gamedata";
import { Loc, parseLoc } from "../../src/content/loc";
import { featureId } from "../../src/content/lockable-features";
import { PlayerSchema, PveBattleEndRequestSchema, type PveBattleEndRequest } from "../../src/gen/serverproto_pb";
import { RequestsInFlight } from "../../src/requests-in-flight";
import { DIALOG } from "../../src/screens/guide-dialog";
import { canSkipTutorial, needsTutorial, SKIP, tutorialBattle, tutorialMode, TutorialResult } from "../../src/screens/tutorial";
import { VICTORY } from "../../src/screens/battle-result";
import { fakeSession } from "../support/fake-session";
import { build, label, view } from "../support/ui-tree";

const CONSTANTS = { tutorialBattle: { campaign: 77, map: 0, node: 0, battle: 0, playerUnits: [39, 10] }, tutorialSkipInfo: { allowSkippingUntilLevel: 2 } };
const gd = () => Gamedata.load({ tables: async () => ({ constants: CONSTANTS }) }, new Loc(new Map()), ["constants"]);
const TUTORIAL_BATTLE = BigInt(featureId("TUTORIAL_BATTLE"));
const SKIP_TUTORIAL = BigInt(featureId("SKIP_TUTORIAL"));

describe("the tutorial battle", () => {
  test("is owed while its feature is open and the battle has no stars", async () => {
    const tb = tutorialBattle(await gd());
    expect(tb).toEqual({ campaign: 77n, map: 0n, node: 0n, battle: 0n, units: [39n, 10n] });
    const p = create(PlayerSchema, { unlockedFeatures: [TUTORIAL_BATTLE] });
    expect(needsTutorial(p, tb)).toBe(true);
    p.campaignProgress.push({ campaignIdentifier: { campaignId: 77n, mapIndex: 0n, nodeIndex: 0n, battleIndex: 0n }, starLevel: 0n } as never);
    expect(needsTutorial(p, tb)).toBe(true);
    p.campaignProgress[0]!.starLevel = 3n;
    expect(needsTutorial(p, tb)).toBe(false);
    expect(needsTutorial(create(PlayerSchema, {}), tb)).toBe(false);
  });

  test("SKIP TUTORIAL: its feature open and the player at most at tutorialSkipInfo.allowSkippingUntilLevel", async () => {
    const g = await gd();
    expect(canSkipTutorial(create(PlayerSchema, { level: 2n, unlockedFeatures: [SKIP_TUTORIAL] }), g)).toBe(true);
    expect(canSkipTutorial(create(PlayerSchema, { level: 3n, unlockedFeatures: [SKIP_TUTORIAL] }), g)).toBe(false);
    expect(canSkipTutorial(create(PlayerSchema, { level: 1n }), g)).toBe(false);
  });

  test("ends as a three-star win naming the tutorial's campaign, whatever the battle said", async () => {
    const sent: PveBattleEndRequest[] = [];
    const send = { call: async (_rpc: string, req: PveBattleEndRequest) => (sent.push(req), {}) } as never;
    const mode = tutorialMode(tutorialBattle(await gd()));
    await mode.end({} as never, false, 0, undefined, send);
    expect(sent[0]).toEqual(create(PveBattleEndRequestSchema, { win: true, starLevel: 3n, tutorialCampaignId: 77n }));
    expect(mode.shownStars(1, null)).toBe(3);
    expect(mode.rules.allowMenu || mode.rules.speedToggle || mode.rules.showRounds).toBe(false);
  });
});

function result() {
  const victory = view("victory", build("BattleVictoryView", { [VICTORY.continue]: [], [SKIP.container]: [], [SKIP.button]: [], [SKIP.text]: [label()], [SKIP.confirm]: [label()] }));
  const dialog = view(
    "dialog",
    build("TutorialDialogView", {
      "Overlay Canvas/Scrim": [],
      "Overlay Canvas/Background": [],
      [DIALOG.title]: [label()],
      [DIALOG.text]: [label()],
      [DIALOG.cancel]: [],
      [DIALOG.cancelText]: [label()],
      [DIALOG.confirm]: [],
      [DIALOG.confirmText]: [label()],
      "Overlay Canvas/Background/Button Layout/CostButton": [],
      "Overlay Canvas/Background/Owned Cost Item Text": [label()],
      "Overlay Canvas/Background/Owned Cost Item Image": [],
    }),
  );
  const calls: string[] = [];
  let refreshed = 0;
  const session = fakeSession({
    requests: new RequestsInFlight(),
    loc: new Loc(parseLoc("SKIP_TUTORIAL_WARNING|Sure?\nSKIP_TUTORIAL_CONFIRM|CONFIRM SKIP?\nSKIP_TUTORIAL_CANCEL|CANCEL\nSKIP_TUTORIAL_COMPLETED|Skipped.\nDIALOG_OK|OK")),
    conn: { call: async (rpc: string) => (calls.push(rpc), {}) },
    refresh: async () => void refreshed++,
  });
  const r = new TutorialResult(session as never, victory, dialog, new Map());
  return { r, victory, dialog, calls, refreshed: () => refreshed, d: (p: string) => dialog.root.find(p) };
}

describe("the tutorial's victory view", () => {
  test("CONTINUE leaves; SKIP TUTORIAL asks first, CANCEL closes the question without skipping", () => {
    const { r, victory, dialog, calls, d } = result();
    expect(r.tap([victory.root.find(VICTORY.continue)])).toBe("leave");
    expect(r.tap([victory.root.find(SKIP.button)])).toBe("redraw");
    expect(r.trees).toEqual([victory, dialog]);
    expect(r.texts()).toMatchObject({ state: "asking", dialog: { text: "Sure?", confirm: "CONFIRM SKIP?" } });
    expect(r.tap([d(DIALOG.cancel)])).toBe("redraw");
    expect(r.trees).toEqual([victory]);
    expect(calls).toEqual([]);
  });

  test("confirming sends skip_tutorial once, fetches the player again, says so, and its OK leaves", async () => {
    const { r, victory, calls, refreshed, d } = result();
    r.tap([victory.root.find(SKIP.button)]);
    expect(r.tap([d(DIALOG.confirm)])).toBe("redraw");
    expect(r.tap([d(DIALOG.confirm)])).toBeUndefined(); // under way: the button is gone
    await new Promise((res) => setTimeout(res, 0));
    expect(calls).toEqual(["skip_tutorial"]);
    expect(refreshed()).toBe(1);
    expect(r.texts()).toMatchObject({ state: "skipped", dialog: { text: "Skipped.", confirm: "OK" } });
    expect(r.tap([d(DIALOG.confirm)])).toBe("leave");
  });

  test("a hidden SKIP TUTORIAL takes no tap", () => {
    const { r, victory } = result();
    victory.root.find(SKIP.container).active = false;
    expect(r.tap([victory.root.find(SKIP.button)])).toBeUndefined();
  });
});
