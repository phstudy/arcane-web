// The end of a battle, bound onto ui_view_battlevictoryview / ui_view_battledefeatview: the banner, the stars won
// (what the game server recorded for the win: battle/result.ts victoryStars), the rewards the game server granted
// (pve_battle_end's inventory delta, as inventory item list items), why a defeat happened, CONTINUE, DAILY QUESTS (a
// victory), the collection, and for a campaign battle the battle offered again with its entry cost: the next node's
// after a win (NEXT), the same node's after a defeat (the original keeps a victory's replay button hidden). Paths start
// below each view's root and were read from the v29 prefabs (the opt-in real render applies them).
import { answerPointAt } from "./guide-targets";
import type { Gamedata } from "../content/gamedata";
import type { Loc } from "../content/loc";
import { BattleLib_UpdateResult_Reason_ac53 as Reason, type InventoryDelta } from "../gen/serverproto_pb";
import { setActive, setText, textOf, type ImageRef, type UiNode, type UiTree } from "../ui/tree";
import { hide, listItemOf, showTexture, type Hidden } from "./bind";
import { isInteractable, setInteractable } from "./button-state";
import { abbreviated } from "../ui/number-format";
import { REWARD, REWARD_HIDDEN } from "./node-details-bindings";
import { showGearMark } from "./reward-items";

export const VICTORY_VIEW = "ui_view_battlevictoryview";
export const DEFEAT_VIEW = "ui_view_battledefeatview";
/** the world of the victory (`won`) or defeat view `tree`: its bundle and prefab, for its stage */
export function resultWorld(won: boolean, tree: UiTree): { bundle: string; prefab: string; tree: UiTree } {
  return won ? { bundle: VICTORY_VIEW, prefab: "BattleVictoryView", tree } : { bundle: DEFEAT_VIEW, prefab: "BattleDefeatView", tree };
}

const OVERLAY = "Overlay Canvas";
const O = OVERLAY;
export const VICTORY = {
  label: `${O}/Banner/Victory Label`,
  /** filled stars, left to right: the first star won is the left one */
  stars: [`${O}/Banner/Stars/STAR LEFT`, `${O}/Banner/Stars/STAR`, `${O}/Banner/Stars/STAR RIGHT`],
  rewards: `${O}/Scroll View Canvas/Scroll View`,
  rewardsContent: `${O}/Scroll View Canvas/Scroll View/Viewport/Content`,
  continue: `${O}/Continue Button`,
  continueText: `${O}/Continue Button/Text`,
  /** DAILY QUESTS */
  daily: `${O}/Daily Activity Button`,
  /** the collection */
  collection: `${O}/Inventory`,
  progress: `${O}/Campaign Progress Container`,
  /** NEXT: the next node's battle */
  next: `${O}/Campaign Progress Container/Next Battle Button`,
  nextCost: `${O}/Campaign Progress Container/Next Battle Button/Cost Text`,
  nextIcon: `${O}/Campaign Progress Container/Next Battle Button/Cost Text/Cost Image`,
  nextAttempts: `${O}/Campaign Progress Container/Next Battle Button/Next Attempts Container`,
  nextAttemptsLabel: `${O}/Campaign Progress Container/Next Battle Button/Next Attempts Container/Next Attempts Label`,
} as const;
export const VICTORY_HIDDEN: readonly Hidden[] = [
  { path: `${O}/Skip Tutorial Container`, why: "the tutorial is not played" },
];

export const DEFEAT = {
  label: `${O}/Banner (1)/Defeat Label`,
  reason: `${O}/End Reason Label`,
  rewards: `${O}/Scroll View Canvas/Scroll View`,
  rewardsContent: `${O}/Scroll View Canvas/Scroll View/Viewport/Content`,
  continue: `${O}/Continue Button`,
  continueText: `${O}/Continue Button/Text`,
  /** the collection */
  collection: `${O}/Inventory`,
  progress: `${O}/Campaign Progress Container`,
  /** the same node's battle again */
  replay: `${O}/Campaign Progress Container/Replay Button`,
  replayCost: `${O}/Campaign Progress Container/Replay Button/Cost Text`,
  replayIcon: `${O}/Campaign Progress Container/Replay Button/Cost Text/Cost Image`,
  replayAttempts: `${O}/Campaign Progress Container/Replay Button/Replay Attempts Container`,
  replayAttemptsLabel: `${O}/Campaign Progress Container/Replay Button/Replay Attempts Container/Next Attempts Label`,
} as const;

/** the end reasons a defeat names, and their texts */
export const REASON_KEYS: Partial<Record<number, string>> = {
  [Reason.TURN_LIMIT_REACHED]: "BATTLE_END_REASON_TURN_LIMIT_REACHED",
  [Reason.ALLY_DIED]: "BATTLE_END_REASON_ALLY_DIED",
  [Reason.FORFEIT]: "BATTLE_END_REASON_FORFEIT",
};

export interface ResultData {
  won: boolean;
  /** 0..3 */
  stars: number;
  /** BattleLib_UpdateResult.Reason_ac53 */
  reason: number;
  rewards: { itemId: bigint; icon: string; count: string }[];
  /**
   * a campaign battle's offer to play on, with its entry cost: the next node's battle after a win, the same one after a
   * defeat (null: none, e.g. the campaign's last node, or a node the player's units cannot enter; absent: no campaign
   * battle)
   */
  again?: OfferedBattle | null;
}

/** the campaign battle a result offers */
export interface OfferedBattle {
  /** its entry cost and the cost item's icon */
  cost: string;
  icon: string;
  /** its daily attempts left; null: no limit */
  attempts: number | null;
  /** the player's collection cannot field a squad the battle lets in: the button is greyed and a tap says why */
  blocked?: boolean;
}

/** where a tap on the result goes: leave, DAILY QUESTS, the collection, the battle offered again (`again`) */
export type ResultAction = "continue" | "quests" | "collection" | "again";

/** The rewards a pve_battle_end granted: the delta's items with a count, as icons and counts. */
export function resultRewards(delta: InventoryDelta | undefined, gd: Gamedata): ResultData["rewards"] {
  const items = gd.byId("inventoryItem");
  return (delta?.items ?? []).filter((i) => i.count > 0n).map((i) => ({ itemId: i.id, icon: String(items.get(Number(i.id))?.icon ?? ""), count: abbreviated(i.count) }));
}

export function applyResultBindings(view: UiTree, data: ResultData, loc: Loc, icons: ReadonlyMap<string, ImageRef>): void {
  const root = view.root;
  const paths = data.won ? VICTORY : DEFEAT;
  if (data.won) {
    hide(root, VICTORY_HIDDEN);
    setText(root.find(VICTORY.label), loc.t("BATTLE_RESULTS_VICTORY"));
    VICTORY.stars.forEach((p, i) => setActive(root.find(p), i < data.stars));
  } else {
    setText(root.find(DEFEAT.label), loc.t("BATTLE_RESULTS_DEFEAT"));
    const key = REASON_KEYS[data.reason];
    setActive(root.find(DEFEAT.reason), !!key);
    if (key) setText(root.find(DEFEAT.reason), loc.t(key));
  }
  setText(root.find(paths.continueText), loc.t("BATTLE_RESULTS_CONTINUE_BUTTON"));
  const again = data.won
    ? { button: VICTORY.next, cost: VICTORY.nextCost, icon: VICTORY.nextIcon, attempts: VICTORY.nextAttempts, attemptsLabel: VICTORY.nextAttemptsLabel }
    : { button: DEFEAT.replay, cost: DEFEAT.replayCost, icon: DEFEAT.replayIcon, attempts: DEFEAT.replayAttempts, attemptsLabel: DEFEAT.replayAttemptsLabel };
  setActive(root.find(paths.progress), !!data.again);
  setActive(root.find(again.button), !!data.again);
  if (data.again) {
    setText(root.find(again.cost), data.again.cost);
    showTexture(root.find(again.icon), icons.get(data.again.icon));
    // the attempts left show while the battle has a daily limit and some are left
    const left = data.again.attempts;
    setActive(root.find(again.attempts), left !== null && left >= 1);
    if (left !== null && left >= 1) setText(root.find(again.attemptsLabel), abbreviated(BigInt(left)));
    // short of its energy it stays tappable: the tap opens the energy's refresh popup (the cost is checked first)
    setInteractable(root.find(again.button), !data.again.blocked);
  }
  const item = listItemOf(view, paths.rewards);
  root.find(paths.rewardsContent).children = data.rewards.map((r) => {
    const it = item.clone();
    setActive(it, true);
    showTexture(it.find(REWARD.icon), icons.get(r.icon));
    setText(it.find(REWARD.label), r.count);
    setActive(it.find(REWARD.firstTime), false);
    setActive(it.find(REWARD.chance), false); // granted, not a chance drop
    hide(it, REWARD_HIDDEN);
    showGearMark(it, r.itemId);
    return it;
  });
  // a guide step points at the reward showing an item
  if (data.won) answerPointAt(view, "BattleVictoryView", (t) => root.find(paths.rewardsContent).children[data.rewards.findIndex((r) => r.itemId === t.value)]);
}

/** What a tap on the result (the nodes under it, topmost first) asks for; undefined: nothing. */
export function resultAction(view: UiTree, won: boolean, on: readonly UiNode[]): ResultAction | undefined {
  const root = view.root;
  const at = (p: string) => on.includes(root.find(p)) && root.find(p).active;
  if (at(won ? VICTORY.continue : DEFEAT.continue)) return "continue";
  if (won && at(VICTORY.daily)) return "quests";
  if (at(won ? VICTORY.collection : DEFEAT.collection)) return "collection";
  // a battle whose cost the player cannot pay: its button is greyed and does nothing
  if (at(won ? VICTORY.next : DEFEAT.replay) && isInteractable(root.find(won ? VICTORY.next : DEFEAT.replay))) return "again";
  return undefined;
}

/** Whether a tap on the result landed on the greyed-out battle-again button (its refusal is the screen's to say). */
export function againTappedOff(view: UiTree, won: boolean, on: readonly UiNode[]): boolean {
  const button = view.root.find(won ? VICTORY.next : DEFEAT.replay);
  return button.active && on.includes(button) && !isInteractable(button);
}

/** What the result view shows, read back (tests and the end-to-end hook). */
export function resultTexts(view: UiTree, won: boolean): { title: string; stars: number; rewards: string[]; continue: string } {
  const root = view.root;
  const paths = won ? VICTORY : DEFEAT;
  return {
    title: textOf(root.find(won ? VICTORY.label : DEFEAT.label)),
    stars: won ? VICTORY.stars.filter((p) => root.find(p).active).length : 0,
    rewards: root.find(paths.rewardsContent).children.map((i) => textOf(i.find(REWARD.label))),
    continue: textOf(root.find(paths.continueText)),
  };
}
