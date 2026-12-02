// The time settings popup (ui_view_timesettingsview, the settings' TIME SETTINGS button): when the tournament's daily
// payout comes, as an hour of the day the player picks. It shows the hour now and the new one (an hour 1..24 shown on
// a 12-hour clock with its morning or evening text), the arrows step the new hour (24 after 1, 1 after 24), and SAVE
// (pressable while the new hour differs and changes are left) sends it once (update_player_time_settings); the hours
// and the changes left then follow the answer. A player who never picked one starts at the tournament's day end. The
// close button or a tap outside close it. Paths start below the view's root and were read from the v29 prefab.
import { create } from "@bufbuild/protobuf";
import type { Screen } from "../app";
import type { Gamedata } from "../content/gamedata";
import type { Loc } from "../content/loc";
import { UpdatePlayerTimeSettingsRequestSchema, UpdatePlayerTimeSettingsResponseSchema, type Player } from "../gen/serverproto_pb";
import { LIGHT_SCRIM, sendOnce } from "../server-requests";
import { tappedCloseHandler } from "../ui/hit";
import { setText, textOf, type UiNode, type UiTree } from "../ui/tree";
import { setInteractable, isInteractable } from "./button-state";
import { popupView, type Nav } from "./nav";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";

declare global {
  interface Window {
    /** the time settings popup, on pages opened with ?e2e */
    __arcaneTimeSettings?: ReturnType<typeof timeSettingsTexts>;
  }
}

export const TIME_SETTINGS_VIEW = "ui_view_timesettingsview";
const F = "Overlay Canvas/Frame";
const C = `${F}/Container`;
export const TIME_SETTINGS = {
  scrim: "Overlay Canvas/Scrim",
  frame: F,
  close: `${F}/Close Button`,
  current: `${C}/CurrentTimeOffset`,
  next: `${C}/NewTimeOffset`,
  remaining: `${C}/ChangesRemainingLabel`,
  save: `${C}/Save Button`,
  left: `${C}/Cycle Buttons/Cycle Left Button`,
  right: `${C}/Cycle Buttons/Cycle Right Button`,
} as const;

/** an hour of the day as the popup shows it: its text key and the hour on a 12-hour clock */
export function hourText(hour: number, loc: Pick<Loc, "t">): string {
  const evening = hour !== 24 && hour > 11;
  return loc.t(evening ? "TIME_SETTINGS_EVENING_TIME_LABEL" : "TIME_SETTINGS_MORNING_TIME_LABEL", hour > 12 ? hour - 12 : hour);
}

/** the hour before (24 before 1) and after (1 after 24) */
export const prevHour = (h: number): number => (h - 1 === 0 ? 24 : h - 1);
export const nextHour = (h: number): number => (h === 24 ? 1 : h + 1);

/** The hour the player's payout comes at: theirs, else the tournament's day end (its seconds as hours). */
export function payoutHour(player: Pick<Player, "kothPayoutCustomTimeOffset">, gd: Gamedata): number {
  if (player.kothPayoutCustomTimeOffset !== 0n) return Number(player.kothPayoutCustomTimeOffset);
  return Math.trunc(Number(gd.single("constants").kothLocalDayEndTimeSeconds ?? 0) / 3600);
}

/** the changes the player has left this period */
export const changesLeft = (changed: bigint, gd: Gamedata): number => Math.max(0, Number(gd.single("constants").timeSettingsChangesAllowed ?? 0) - Number(changed));

export interface TimeSettingsState {
  /** the hour saved */
  saved: number;
  /** the hour picked */
  picked: number;
  remaining: number;
}

export function applyTimeSettings(view: UiTree, s: TimeSettingsState, loc: Pick<Loc, "t">): void {
  const root = view.root;
  setText(root.find(TIME_SETTINGS.current), hourText(s.saved, loc));
  setText(root.find(TIME_SETTINGS.next), hourText(s.picked, loc));
  setText(root.find(TIME_SETTINGS.remaining), loc.t("TIME_SETTINGS_CHANGES_REMAINING", s.remaining));
  setInteractable(root.find(TIME_SETTINGS.save), s.picked !== s.saved && s.remaining !== 0);
}

export function timeSettingsTexts(view: UiTree): { current: string; next: string; remaining: string; save: boolean } {
  const root = view.root;
  return { current: textOf(root.find(TIME_SETTINGS.current)), next: textOf(root.find(TIME_SETTINGS.next)), remaining: textOf(root.find(TIME_SETTINGS.remaining)), save: isInteractable(root.find(TIME_SETTINGS.save)) };
}

/** What a tap does: step the hour, save, close, or nothing. */
export function timeSettingsTap(view: UiTree, hits: readonly UiNode[]): "prev" | "next" | "save" | "close" | null {
  const at = (p: string) => hits.includes(view.root.find(p));
  if (at(TIME_SETTINGS.left)) return "prev";
  if (at(TIME_SETTINGS.right)) return "next";
  if (at(TIME_SETTINGS.save)) return "save";
  if (at(TIME_SETTINGS.close) || tappedCloseHandler(view, hits)) return "close";
  return null;
}

interface TimeScene extends Scene {
  state: TimeSettingsState;
  gd: Gamedata;
}

export const timeSettingsScreen = popupView((nav: Nav): Screen => {
  const session = nav.session;
  const view = new ViewCanvas<TimeScene>("time-settings", "time settings", true);
  const bind = (scene: TimeScene) => {
    applyTimeSettings(scene.trees[0]!, scene.state, session.loc);
    if (exposeForTests()) window.__arcaneTimeSettings = timeSettingsTexts(scene.trees[0]!);
    view.invalidate();
  };
  view.run(
    async () => {
      const [tree, gd, player] = await Promise.all([session.assets.prefab(TIME_SETTINGS_VIEW), session.gamedata("constants"), session.player()]);
      const hour = payoutHour(player, gd);
      const state = { saved: hour, picked: hour, remaining: changesLeft(player.timeSettingsChangedCount, gd) };
      applyTimeSettings(tree, state, session.loc);
      return { trees: [tree], images: await sceneImages(session.assets, [tree]), state, gd };
    },
    "the time settings",
    (e) => nav.log(e),
    (scene) => bind(scene),
  );
  const save = async (scene: TimeScene) => {
    const hour = scene.state.picked;
    setInteractable(scene.trees[0]!.root.find(TIME_SETTINGS.save), false);
    try {
      const got = await sendOnce(session, "time settings", LIGHT_SCRIM, async (send) => {
        const res = await send.call("update_player_time_settings", create(UpdatePlayerTimeSettingsRequestSchema, { kothPayoutCustomTimeOffset: BigInt(hour) }), UpdatePlayerTimeSettingsResponseSchema);
        await session.applyPlayer({ timeSettings: { offset: BigInt(hour), changed: res.timeSettingsChangedCount, payoutAt: res.kothPayoutTimestamp } });
        return res;
      });
      if (got === "busy") return;
      scene.state = { saved: hour, picked: hour, remaining: changesLeft(got.timeSettingsChangedCount, scene.gd) };
    } catch (e) {
      nav.log(e); // the original logs a refused change
    }
    bind(scene);
  };
  view.onPointer({
    tap(x, y) {
      const scene = view.scene;
      if (!scene) return;
      const t = timeSettingsTap(scene.trees[0]!, view.hits(x, y));
      if (t === "close") return nav.back();
      if (t === "prev" || t === "next") {
        scene.state.picked = (t === "prev" ? prevHour : nextHour)(scene.state.picked);
        return bind(scene);
      }
      if (t === "save" && isInteractable(scene.trees[0]!.root.find(TIME_SETTINGS.save))) void save(scene);
    },
  });
  return {
    el: view.el,
    dispose() {
      view.dispose();
      delete window.__arcaneTimeSettings;
    },
  };
});
