// The tutorial battle a new account starts with, and the way out of it.
//
// - After login the first screen asks whether the player still owes the tutorial battle (constants.tutorialBattle):
//   feature TUTORIAL_BATTLE open and no stars on that battle. If so the battle starts with the tutorial's own heroes
//   (pve_battle_start of that battle with constants.tutorialBattle.playerUnits, no spells); else home.
// - The tutorial battle ends as a win with three stars whatever the battle said (pve_battle_end with
//   tutorial_campaign_id), and its victory view offers SKIP TUTORIAL while the player may still skip
//   (feature SKIP_TUTORIAL open, player level at most tutorialSkipInfo.allowSkippingUntilLevel): a dialog asks first;
//   skip_tutorial then gives every step's rewards at once, the player is fetched again, a dialog says so, and its OK
//   goes home. CONTINUE goes home with the guide steps that follow.
import { scrims } from "./scrims";
import { create } from "@bufbuild/protobuf";
import type { Screen, Session } from "../app";
import { featureId, featureUnlocked } from "../content/lockable-features";
import type { Gamedata } from "../content/gamedata";
import { PveBattleEndRequestSchema, PveBattleEndResponseSchema, PveBattleStartRequestSchema, PveBattleStartResponseSchema, SkipTutorialRequestSchema, SkipTutorialResponseSchema, type Player, type PveBattleEndResponse } from "../gen/serverproto_pb";
import { LIGHT_SCRIM, sendOnce } from "../server-requests";
import { tappedOutside, within } from "../ui/hit";
import { setActive, setText, type UiNode, type UiTree } from "../ui/tree";
import { locateIcons } from "./bind";
import { BATTLE_START } from "./battle-start";
import { applyResultBindings, resultRewards, VICTORY, VICTORY_VIEW } from "./battle-result";
import { applyDialogBindings, DIALOG } from "./guide-dialog";
import { dialogTree } from "./confirm-dialog";
import { homeScreen } from "./home";
import type { BattleMode, BattleResultView, Nav } from "./nav";
import { BATTLE_DEFAULTS, type BattleRules } from "./battle-rules";
import { sceneImages } from "./view-canvas";

export const TUTORIAL_TABLES = ["constants"];

export interface TutorialBattle {
  campaign: bigint;
  map: bigint;
  node: bigint;
  battle: bigint;
  units: bigint[];
}

const big = (v: unknown): bigint => (typeof v === "number" || typeof v === "bigint" || typeof v === "string" ? BigInt(v) : 0n);

export function tutorialBattle(gd: Gamedata): TutorialBattle {
  const tb = (gd.single("constants").tutorialBattle ?? {}) as Record<string, unknown>;
  return { campaign: big(tb.campaign), map: big(tb.map), node: big(tb.node), battle: big(tb.battle), units: (Array.isArray(tb.playerUnits) ? tb.playerUnits : []).map(big) };
}

/** the player still owes the tutorial battle: its feature is open and the battle has no stars */
export function needsTutorial(p: Pick<Player, "unlockedFeatures" | "disabledFeatures" | "campaignProgress">, tb: TutorialBattle): boolean {
  if (!tb.campaign || !featureUnlocked(p, featureId("TUTORIAL_BATTLE"))) return false;
  return !p.campaignProgress.some((c) => {
    const i = c.campaignIdentifier;
    return i && i.campaignId === tb.campaign && i.mapIndex === tb.map && i.nodeIndex === tb.node && i.battleIndex === tb.battle && c.starLevel > 0n;
  });
}

/** SKIP TUTORIAL is offered: its feature is open and the player's level is at most tutorialSkipInfo.allowSkippingUntilLevel */
export function canSkipTutorial(p: Pick<Player, "unlockedFeatures" | "disabledFeatures" | "level">, gd: Gamedata): boolean {
  const info = (gd.single("constants").tutorialSkipInfo ?? {}) as { allowSkippingUntilLevel?: number };
  return featureUnlocked(p, featureId("SKIP_TUTORIAL")) && p.level <= BigInt(info.allowSkippingUntilLevel ?? 0);
}

/** the tutorial battle's rules: nothing but the battle (no rounds, speed, menu or forfeit) */
export const TUTORIAL_RULES: BattleRules = { showRounds: false, speedToggle: false, allowMenu: false, allowQuit: false, quitFeature: 0, quitReason: "", allowPause: false, allowEmotes: false, bossHud: false, defaults: BATTLE_DEFAULTS.tutorial };

/** The first screen of a session: the tutorial battle when the player owes it, else home. */
export function firstScreen(nav: Nav): Screen {
  const el = document.createElement("div");
  el.className = "screen tutorial";
  const status = document.createElement("p");
  status.className = "status";
  status.textContent = "Loading…";
  // the loading scrim shows the loading; without the app package (no scrims) the screen says it itself
  if (!scrims.loaded) el.append(status);
  let gone = false;
  void (async () => {
    const session = nav.session;
    const [player, gd] = await Promise.all([session.player(), session.gamedata(...TUTORIAL_TABLES)]);
    if (gone) return;
    const tb = tutorialBattle(gd);
    if (!needsTutorial(player, tb)) return nav.replace(homeScreen);
    status.textContent = "Starting the tutorial…";
    const req = create(PveBattleStartRequestSchema, { campaignIdentifier: { campaignId: tb.campaign, mapIndex: tb.map, nodeIndex: tb.node, battleIndex: tb.battle }, units: tb.units });
    const got = await sendOnce(session, BATTLE_START, LIGHT_SCRIM, (send) => send.remoteBattleStart(req, "pve_battle_start", PveBattleStartResponseSchema));
    if (gone || got === "busy") return;
    if (got.response.inventoryDelta) await session.applyPlayer({ delta: got.response.inventoryDelta });
    if (!got.ticket.battleServer || !got.ticket.battleId) throw new Error("the server started the tutorial battle without a battle server to play it on");
    nav.remember(homeScreen); // leaving the battle goes home
    nav.push(nav.battle({ ticket: got.ticket, response: got.response, mode: tutorialMode(tb) }));
  })().catch((e: unknown) => {
    if (gone) return;
    // logged (a lost connection shows its dialog); the session goes on at home
    nav.log(e);
    nav.replace(homeScreen);
  });
  return {
    globalBackdrop: false, // its game state shows no global backdrop
    el,
    dispose: () => {
      gone = true;
    },
  };
}

/** The tutorial battle's end and result (see the file comment). */
export function tutorialMode(tb: TutorialBattle): BattleMode<PveBattleEndResponse> {
  return {
    end: (_s, _won, _stars, _report, send) => send.call("pve_battle_end", create(PveBattleEndRequestSchema, { win: true, starLevel: 3n, tutorialCampaignId: tb.campaign }), PveBattleEndResponseSchema),
    change: (r) => ({ ...(r.inventoryDelta ? { delta: r.inventoryDelta } : {}), ...(r.updatedProgress ? { campaignProgress: [r.updatedProgress] } : {}) }),
    delta: (r) => r?.inventoryDelta,
    shownStars: () => 3,
    rules: TUTORIAL_RULES,
    result: (session, end) => tutorialResult(session, end.response as PveBattleEndResponse | null),
  };
}

export const SKIP = {
  container: "Overlay Canvas/Skip Tutorial Container",
  button: "Overlay Canvas/Skip Tutorial Container/Skip Tutorial Button",
  text: "Overlay Canvas/Skip Tutorial Container/Skip Tutorial Button/Text",
  confirm: "Overlay Canvas/Skip Tutorial Container/Skip Tutorial Button/Confirm",
} as const;

/** the tutorial's victory view, with SKIP TUTORIAL and its dialogs */
export async function tutorialResult(session: Session, response: PveBattleEndResponse | null): Promise<BattleResultView> {
  const [victory, dialog, gd, player] = await Promise.all([session.assets.prefab(VICTORY_VIEW), dialogTree(session.assets), session.gamedata("inventoryItem", ...TUTORIAL_TABLES), session.player()]);
  const rewards = resultRewards(response?.inventoryDelta, gd);
  applyResultBindings(victory, { won: true, stars: 3, reason: 0, rewards }, session.loc, await locateIcons(session.assets, rewards.map((r) => r.icon)));
  const skippable = canSkipTutorial(player, gd);
  setActive(victory.root.find(SKIP.container), skippable);
  setText(victory.root.find(SKIP.text), session.loc.t("SKIP_TUTORIAL"));
  setActive(victory.root.find(SKIP.confirm), false);
  return new TutorialResult(session, victory, dialog, await sceneImages(session.assets, [victory, dialog]));
}

/** the result view behind tutorialResult (exported for tests) */
export class TutorialResult implements BattleResultView {
  readonly trees: UiTree[];
  private state: "result" | "asking" | "skipping" | "skipped" = "result";

  constructor(
    private readonly session: Session,
    private readonly victory: UiTree,
    private readonly dialog: UiTree,
    readonly images: BattleResultView["images"],
  ) {
    this.trees = [victory];
  }

  continueNode(): UiNode {
    return this.victory.root.find(VICTORY.continue);
  }

  tap(on: readonly UiNode[]): "leave" | "redraw" | undefined {
    const d = this.dialog.root;
    switch (this.state) {
      case "result":
        if (within(this.continueNode(), on)) return "leave";
        if (this.victory.root.find(SKIP.container).active && within(this.victory.root.find(SKIP.button), on)) return this.ask();
        return undefined;
      case "asking":
        if (within(d.find(DIALOG.confirm), on)) return this.skip();
        if (within(d.find(DIALOG.cancel), on) || tappedOutside(on, d.find("Overlay Canvas/Scrim"), d.find("Overlay Canvas/Background"))) return this.closeDialog();
        return undefined;
      case "skipping":
        return undefined;
      case "skipped":
        return within(d.find(DIALOG.confirm), on) ? "leave" : undefined;
    }
  }

  texts(): Record<string, unknown> {
    const d = this.dialog.root;
    return {
      state: this.state,
      skip: this.victory.root.find(SKIP.container).active,
      ...(this.trees.includes(this.dialog) ? { dialog: { text: d.find(DIALOG.text).component("Text")?.text, confirm: d.find(DIALOG.confirmText).component("Text")?.text } } : {}),
    };
  }

  private ask(): "redraw" {
    const t = (k: string) => this.session.loc.t(k);
    applyDialogBindings(this.dialog, { title: "", text: t("SKIP_TUTORIAL_WARNING"), confirm: t("SKIP_TUTORIAL_CONFIRM"), cancel: t("SKIP_TUTORIAL_CANCEL") });
    this.trees.push(this.dialog);
    this.state = "asking";
    return "redraw";
  }

  private closeDialog(): "redraw" {
    this.trees.splice(this.trees.indexOf(this.dialog), 1);
    this.state = "result";
    return "redraw";
  }

  private skip(): "redraw" {
    this.state = "skipping";
    setActive(this.dialog.root.find(DIALOG.confirm), false);
    setActive(this.dialog.root.find(DIALOG.cancel), false);
    void (async () => {
      const got = await sendOnce(this.session, "skip tutorial", LIGHT_SCRIM, (send) => send.call("skip_tutorial", create(SkipTutorialRequestSchema, {}), SkipTutorialResponseSchema));
      if (got !== "busy") await this.session.refresh(); // everything the skip gave, as the server holds it
      const t = (k: string) => this.session.loc.t(k);
      applyDialogBindings(this.dialog, { title: "", text: t("SKIP_TUTORIAL_COMPLETED"), confirm: t("DIALOG_OK"), cancel: "" });
      this.state = "skipped";
    })().catch((e: unknown) => {
      console.error(e);
      const t = (k: string) => this.session.loc.t(k);
      applyDialogBindings(this.dialog, { title: "", text: t("SKIP_TUTORIAL_WARNING"), confirm: t("SKIP_TUTORIAL_CONFIRM"), cancel: t("SKIP_TUTORIAL_CANCEL") });
      this.state = "asking";
    });
    return "redraw";
  }
}
