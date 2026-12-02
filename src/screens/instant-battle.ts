// A campaign node's AUTO-WIN (instant battle): the node details' AUTO-WIN button with the node's entry cost, usable
// once the node has three stars; a tap with the auto-win feature still locked says its locked text, below three stars
// it says what auto-win needs, else it opens the auto-win popup (ui_view_instantbattleview). The popup offers AUTO xN
// for the gamedata's smallest and increased counts and AUTO MAX xN (as many as the player's cost item pays for; AUTO
// MAX alone when it pays for none), each with its cost; a run that the player cannot pay says the cost item's
// shortage text, else it goes out once (instant_battle) and the popup lists what the run won. Paths start below each
// view's root and were read from the v29 prefabs.
import { formatTimeLeft } from "../ui/time-format";
import type { Gamedata, Row } from "../content/gamedata";
import type { Loc } from "../content/loc";
import { featureId, featureUnlocked, lockedMessageKey } from "../content/lockable-features";
import type { InventoryDelta, Player } from "../gen/serverproto_pb";
import { setActive, setText, textOf, type ImageRef, type UiNode, type UiTree } from "../ui/tree";
import { setTexture } from "./bind";
import { setInteractable } from "./button-state";
import { abbreviated } from "../ui/number-format";
import { bindRewardList, rewardsOf, rewardTexts, type Reward } from "./reward-items";
import { plainText } from "./squad-bindings";

export const INSTANT_VIEW = "ui_view_instantbattleview";

/** the node details' AUTO-WIN button */
const SIM = "Overlay Canvas/Details Root/Container/Button Container/CostButton";
export const AUTO_WIN = {
  button: SIM,
  text: `${SIM}/Text`,
  cost: `${SIM}/Cost Text`,
  costIcon: `${SIM}/Cost Text/Cost Image`,
  lock: `${SIM}/Instant Battle Lock`,
} as const;

const W = "Overlay Canvas/Window";
const NO = `${W}/BattleButtonsWithNoAttempts`;
export const INSTANT = {
  scrim: "Overlay Canvas/Scrim",
  window: W,
  close: `${W}/Close Button`,
  prompt: `${W}/WindowContainer/SelectPrompt`,
  promptIcon: `${W}/WindowContainer/SelectPrompt/Cost Image`,
  noCostPrompt: `${W}/WindowContainer/NoCostSelectPromptLabel`,
  rewards: `${W}/WindowContainer/Scroll View Canvas/Scroll View`,
  rewardsRoot: `${W}/WindowContainer/Scroll View Canvas`,
  /** the buttons of a node without an attempt limit: smallest, increased, max */
  buttons: [`${NO}/BattleButton_MinUse`, `${NO}/BattleButton_IncreasedUse`, `${NO}/BattleButton_MaxUse`],
  noAttempts: NO,
  withAttempts: `${W}/BattleButtonsWithAttempts`,
  /** the buttons of an attempt-limited node (Elite): one, all left */
  cappedButtons: [`${W}/BattleButtonsWithAttempts/BattleButton_SingleUse`, `${W}/BattleButtonsWithAttempts/BattleButton_MaxUse`],
  remaining: `${W}/RemainingAttemptsLabel`,
  /** none left: opens the refresh popup */
  refresh: `${W}/RefreshAttemptsButton`,
  refreshText: `${W}/RefreshAttemptsButton/Text`,
  /** the next battle's cooldown and its timer */
  cooldown: `${W}/AttemptCooldownNode`,
  cooldownTimer: `${W}/AttemptCooldownNode/CooldownTimerLabel`,
} as const;
/** below each run button */
const RUN = { text: "Text", cost: "Cost Text", icon: "Cost Text/Cost Image" } as const;
/** parts of the popup for attempt-limited nodes, cooldowns and other modes */
const INSTANT_OFF = [
  `${W}/Cost Item Owned Container`,
  `${W}/Slider`,
  `${W}/One Available Container`,
  `${W}/RemainingAttemptsLabel`,
  `${W}/NoRefreshesRemainingLabel`,
  `${W}/RefreshAttemptsButton`,
  `${W}/AttemptCooldownNode`,
];

export const INSTANT_FEATURE = "INSTANT_BATTLE";
/** what BATTLE and AUTO-WIN say on a battle not open yet */
export const NODE_LOCKED = "CAMPAIGN_BATTLE_NODE_LOCKED";

/** the AUTO-WIN button can be pressed: the node has three stars and is open */
export const autoWinUsable = (stars: number, unlocked: boolean): boolean => unlocked && stars >= 3;

/** What a tap on AUTO-WIN does. */
export function autoWinTap(gd: Gamedata, player: Player, stars: number, open = true): { kind: "open" } | { kind: "alert"; key: string } {
  if (!featureUnlocked(player, featureId(INSTANT_FEATURE))) return { kind: "alert", key: lockedMessageKey(gd, player, INSTANT_FEATURE) };
  if (!open) return { kind: "alert", key: NODE_LOCKED };
  if (stars < 3) return { kind: "alert", key: "INSTANT_BATTLE_REQUIREMENTS_UNMET" };
  return { kind: "open" };
}

export interface AutoWinButton {
  usable: boolean;
  /** the auto-win feature is still locked (the lock mark shows) */
  locked: boolean;
  cost: string;
  costIcon: string;
}

export function applyAutoWinButton(view: UiTree, b: AutoWinButton, loc: Pick<Loc, "t">, icons: ReadonlyMap<string, ImageRef>): void {
  const button = view.root.find(AUTO_WIN.button);
  setActive(button, true);
  bindAutoWinFace(view, b, loc, icons);
  setInteractable(button, b.usable);
}

/**
 * The node details' instant battle button's face, for every mode that shows it (a campaign node, an event tower's
 * floor): its text, the battle's entry cost (its count and item icon) and the instant battle feature's lock.
 */
export function bindAutoWinFace(view: UiTree, b: Pick<AutoWinButton, "locked" | "cost" | "costIcon">, loc: Pick<Loc, "t">, icons: ReadonlyMap<string, ImageRef>): void {
  const root = view.root;
  setText(root.find(AUTO_WIN.text), loc.t("INSTANT_BATTLE_BUTTON"));
  setText(root.find(AUTO_WIN.cost), b.cost);
  const icon = root.find(AUTO_WIN.costIcon);
  setActive(icon, setTexture(icon, icons.get(b.costIcon)));
  setActive(root.find(AUTO_WIN.lock), b.locked);
}

export interface RunButton {
  /** battles the run plays (0: the player can pay for none) */
  count: number;
  label: string;
  /** what the run costs, as shown */
  cost: string;
}

/** The node's entry cost (gamedata battle row): the item and the count per battle. */
export function entryCost(battle: Row): { itemId: number; count: number } | null {
  const itemId = Number(battle.entryCostId ?? 0);
  const count = Number(battle.entryCostCount ?? 0);
  return itemId ? { itemId, count } : null;
}

/** The three run buttons for a cost per battle and what the player holds of the cost item. */
export function runButtons(gd: Gamedata, loc: Pick<Loc, "t">, cost: number, owned: bigint): RunButton[] {
  const k = (gd.single("constants").instantBattleConstants as Row | undefined) ?? {};
  const min = Number(k.minAttemptCount ?? 1) || 1;
  const more = Number(k.increasedAttemptCount ?? 3) || 3;
  const max = cost > 0 ? Number(owned / BigInt(cost)) : 0;
  const n = (c: number) => ({ count: c, label: loc.t("INSTANT_BATTLE_NUM_USE_LABEL", c), cost: abbreviated(BigInt(c * cost)) });
  return [
    n(min),
    n(more),
    { count: max, label: owned < BigInt(cost) ? loc.t("INSTANT_BATTLE_MAX_USE_LABEL") : loc.t("INSTANT_BATTLE_MAX_USE_AMOUNT_LABEL", max), cost: abbreviated(BigInt(max * cost)) },
  ];
}

/** The two run buttons of an attempt-limited node: one battle, and every attempt left. */
export function cappedButtons(loc: Pick<Loc, "t">, cost: number, attempts: number): RunButton[] {
  return [
    { count: 1, label: loc.t("INSTANT_BATTLE_NUM_USE_LABEL", 1), cost: abbreviated(BigInt(cost)) },
    { count: attempts, label: loc.t("INSTANT_BATTLE_MAX_USE_AMOUNT_LABEL", attempts), cost: abbreviated(BigInt(attempts * cost)) },
  ];
}

/** What a run button does: play `count` battles, or say the cost item's shortage (or the original's generic one). */
export function runTap(gd: Gamedata, loc: Pick<Loc, "t">, run: RunButton, cost: { itemId: number; count: number }, owned: bigint): { kind: "run"; count: number } | { kind: "short"; text: string } {
  if (run.count > 0 && owned >= BigInt(run.count * cost.count)) return { kind: "run", count: run.count };
  const key = String(gd.byId("inventoryItem").get(cost.itemId)?.insufficientCountKey ?? "");
  return { kind: "short", text: plainText(loc.t(key || "INSUFFICIENT_CURRENCY")) };
}

/** The rewards a run won: the items the answer's delta added (the cost spent left out). */
export function runRewards(delta: InventoryDelta | undefined, gd: Gamedata): Reward[] {
  return rewardsOf((delta?.items ?? []).filter((i) => i.count > 0n), gd);
}

export interface InstantData {
  buttons: RunButton[];
  /** the entry cost's icon (null: the battles cost nothing; the no-cost prompt shows, the buttons show no cost) */
  costIcon: string | null;
  /** what the last run won (none yet: the prompt shows) */
  rewards: Reward[] | null;
  /** an attempt-limited node: the attempts left (buttons: cappedButtons; none left: REFRESH ATTEMPTS) */
  attempts?: number;
  /** seconds until the next battle may start, while its cooldown runs: the cooldown node with its timer in place of the buttons */
  cooldownLeft?: number;
}

/** the run buttons the popup shows (paths), by whether the node limits attempts */
const buttonPaths = (capped: boolean): readonly string[] => (capped ? INSTANT.cappedButtons : INSTANT.buttons);

export function applyInstantBindings(view: UiTree, d: InstantData, icons: ReadonlyMap<string, ImageRef>, loc?: Pick<Loc, "t">): void {
  const root = view.root;
  for (const p of INSTANT_OFF) setActive(root.find(p), false);
  const capped = d.attempts !== undefined;
  setActive(root.find(INSTANT.withAttempts), capped && d.attempts! > 0);
  setActive(root.find(INSTANT.noAttempts), !capped);
  if (capped && loc) {
    setActive(root.find(INSTANT.remaining), true);
    setText(root.find(INSTANT.remaining), loc.t("INSTANT_BATTLE_ATTEMPTS_REMAINING", d.attempts!));
    setActive(root.find(INSTANT.refresh), d.attempts === 0);
    setText(root.find(INSTANT.refreshText), loc.t("NODE_DETAILS_REFRESH_ATTEMPTS"));
  }
  const free = d.costIcon === null;
  setActive(root.find(INSTANT.noCostPrompt), free && d.rewards === null);
  if (d.costIcon !== null) setTexture(root.find(INSTANT.promptIcon), icons.get(d.costIcon));
  setActive(root.find(INSTANT.prompt), !free && d.rewards === null);
  setActive(root.find(INSTANT.rewardsRoot), d.rewards !== null);
  bindRewardList(view, INSTANT.rewards, d.rewards ?? [], icons);
  buttonPaths(capped).forEach((path, i) => {
    const b = root.find(path);
    const run = d.buttons[i];
    setActive(b, !!run);
    if (!run) return;
    setText(b.find(RUN.text), run.label);
    setActive(b.find(RUN.cost), !free);
    setText(b.find(RUN.cost), run.cost);
    const icon = b.find(RUN.icon);
    setActive(icon, !free && setTexture(icon, icons.get(d.costIcon ?? "")));
  });
  // on cooldown: the attempts line and every button give way to the cooldown node and its timer
  if (d.cooldownLeft !== undefined && loc) {
    for (const p of [INSTANT.remaining, INSTANT.withAttempts, INSTANT.noAttempts]) setActive(root.find(p), false);
    setActive(root.find(INSTANT.cooldown), true);
    setText(root.find(INSTANT.cooldownTimer), d.cooldownLeft > 0 ? formatTimeLeft(d.cooldownLeft, loc) : loc.t("EVENT_BATTLE_TIMER_RESET_NOW"));
  }
}

/** the run button under a tap (its index), or -1 */
export function runButtonAt(view: UiTree, hits: readonly UiNode[]): number {
  const capped = view.root.find(INSTANT.withAttempts).active;
  return buttonPaths(capped).findIndex((p) => hits.includes(view.root.find(p)));
}

/** What the popup shows (tests and the end-to-end hook). */
export function instantTexts(view: UiTree): { buttons: { label: string; cost: string }[]; prompt: boolean; rewards: string[]; remaining: string | null; refresh: boolean } {
  const root = view.root;
  const capped = root.find(INSTANT.withAttempts).active;
  const shown = capped || root.find(INSTANT.noAttempts).active;
  return {
    remaining: root.find(INSTANT.remaining).active ? textOf(root.find(INSTANT.remaining)) : null,
    refresh: root.find(INSTANT.refresh).active,
    buttons: (shown ? buttonPaths(capped) : []).map((p) => root.find(p)).filter((b) => b.active).map((b) => ({ label: textOf(b.find(RUN.text)), cost: textOf(b.find(RUN.cost)) })),
    prompt: root.find(INSTANT.prompt).active || root.find(INSTANT.noCostPrompt).active,
    rewards: root.find(INSTANT.rewardsRoot).active ? rewardTexts(view, INSTANT.rewards) : [],
  };
}
