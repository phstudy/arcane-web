// What the quest screen shows, bound onto ui_view_playeractivitytabview (the tabs: passholder, daily, club, lifetime)
// and ui_view_dailyactivityview (the daily quests): one row per quest (title, description, progress, a checkmark when
// done), the selected quest's rewards with CLAIM when it can be claimed or GO when it cannot, the complete-all banner
// (its rewards and CLAIM once every quest is done, or "all complete" once claimed) and the time to the daily reset.
// Paths start below each prefab's root and were read from the v29 prefabs (the opt-in real render applies them).
import type { Loc } from "../content/loc";
import { PlayerActivityType as T, type PlayerActivity } from "../gen/serverproto_pb";
import { fraction } from "../ui/number-format";
import { formatTimeLeft } from "../ui/time-format";
import { setActive, setText, textOf, type ImageRef, type Rgba, type UiNode, type UiTree } from "../ui/tree";
import { setBadgeContext } from "../badges/apply";
import { hide, listItemIn, type Hidden } from "./bind";
import { completeAllClaimable, isClaimable, isComplete, type DailyQuests } from "./quests-data";
import { giftReady, type EnergyGift } from "./energy-gifts";
import { setInteractable } from "./button-state";
import { bindRewardList, rewardTexts, type Reward } from "./reward-items";

export const TAB_VIEW = "ui_view_playeractivitytabview";
export const DAILY_VIEW = "ui_view_dailyactivityview";

/** the quest screen's tabs, in the original's order */
export enum QuestTab {
  PassportSeason = 0,
  Daily = 1,
  Club = 2,
  Achievements = 3,
}
const GROUP = "Overlay Canvas/Tab Group";
/** each tab's button (the tab group lists them in this order: the passholder tab first) */
export const TABS: Record<QuestTab, string> = {
  [QuestTab.PassportSeason]: `${GROUP}/Tab 4`,
  [QuestTab.Daily]: `${GROUP}/Tab 1`,
  [QuestTab.Club]: `${GROUP}/Tab 2`,
  [QuestTab.Achievements]: `${GROUP}/Tab 3`,
};
const LOCKS = "feature locks are not evaluated yet (gamedata lockableFeatures against the player's level)";
export const TAB_HIDDEN: readonly Hidden[] = [
  { path: `${TABS[QuestTab.PassportSeason]}/Passport/Lock`, why: LOCKS },
  { path: `${GROUP}/Club/Lock`, why: LOCKS },
];

const LIST = "Overlay Canvas/Scroll View Canvas/Scroll View";
const RIGHT = "Overlay Canvas/Right Container";
const BANNER = "Overlay Canvas/Complete All Banner";
const INCOMPLETE = `${BANNER}/Incomplete Activity`;
const SIDE = `${BANNER}/Right side`;
export const DAILY = {
  list: LIST,
  viewport: `${LIST}/Viewport`,
  content: `${LIST}/Viewport/Content`,
  rewardsLabel: `${RIGHT}/Rewards Label`,
  claim: `${RIGHT}/Claim Button`,
  go: `${RIGHT}/Go Button`,
  /** the selected quest's rewards (list item: InventoryItemListItem) */
  rewards: `${RIGHT}/Scroll View Canvas/Scroll View`,
  banner: {
    incomplete: INCOMPLETE,
    completed: `${BANNER}/Completed Activity`,
    title: `${INCOMPLETE}/GameObject/Title`,
    description: `${INCOMPLETE}/GameObject/Description`,
    /** the complete-all quest's rewards (list item: InventoryItemListItem) */
    rewards: `${INCOMPLETE}/Scroll View Canvas/Scroll View`,
    claim: `${SIDE}/Claim Button`,
    progress: `${SIDE}/Progress`,
    progressLabel: `${SIDE}/Progress/Progress Label`,
    badge: `${INCOMPLETE}/Badge`,
    level: `${BANNER}/ActivityPlayerXpContainer/text container/Player level`,
  },
  /** the time to the daily reset */
  reset: `${SIDE}/Timer/Resets In Counter`,
} as const;
/** below each quest row */
export const ROW = {
  title: "Title",
  description: "Description",
  progress: "Progress Layout Group/Progress Label",
  check: "CheckmarkCircle",
  adIcon: "Progress Layout Group/Ad Icon Offset/Ad Icon",
  energyTimer: "Energy Timer Prefix",
  /** a gift row: AVAILABLE FOR / AVAILABLE IN, and its timer */
  energyPrefix: "Energy Timer Prefix",
  energyTime: "Energy Timer Prefix/Energy Timer",
  badge: "Badge",
  /** the graphic tinted while the row is selected */
  selected: "BG",
} as const;
const MULTIPLIER = "the quest reward multiplier shows only while one above 1 runs (Player.quest_reward_multiplier)";
export const DAILY_HIDDEN: readonly Hidden[] = [
  { path: `${RIGHT}/sticker (1)`, why: MULTIPLIER },
  { path: `${INCOMPLETE}/sticker`, why: MULTIPLIER },
  { path: `${BANNER}/RewardMultiplier`, why: MULTIPLIER },
];

/** A tab shows as selected: its icon in the selected colour, its glow on. */
export function selectTab(view: UiTree, tab: QuestTab): void {
  for (const [t, path] of Object.entries(TABS)) {
    const node = view.root.find(path);
    const on = Number(t) === tab;
    const colors = node.components.find((c) => c.colorRefs)?.colorRefs ?? {};
    const icon = node.children.find((c) => c.name === "Tab Icon")?.component("Image");
    const color: Rgba | undefined = on ? colors._selectedColor : colors._unselectedColor;
    if (icon && color) icon.color = color;
    for (const glow of node.children.filter((c) => c.name.startsWith("glow"))) setActive(glow, on);
  }
}

export function applyTabBindings(view: UiTree, tab: QuestTab): void {
  hide(view.root, TAB_HIDDEN);
  selectTab(view, tab);
}

/** One quest as its row and the rewards panel show it. */
export interface QuestRow {
  quest: PlayerActivity;
  rewards: Reward[];
}

/** One energy's daily gift as its row and the rewards panel show it (its energy, the amount it gives). */
export interface GiftRow {
  gift: EnergyGift;
  rewards: Reward[];
}

/** a row of the daily list: a quest or an energy gift */
export type DailyRow = QuestRow | GiftRow;

/** the row's key, kept as the selection across redraws */
export const rowKey = (r: DailyRow): string => ("quest" in r ? `quest ${r.quest.definitionId}` : `gift ${r.gift.itemId}`);

export interface DailyData {
  quests: DailyQuests;
  /** the list: the energy gifts open now, the quests, then the gifts not open yet */
  rows: DailyRow[];
  /** the complete-all quest's rewards */
  allRewards: Reward[];
  playerLevel: bigint;
  /** the daily reset, epoch seconds */
  dayEnd: number;
}

/** the list's order at `now`: the gifts that can be claimed first, the quests, then the gifts that open later */
export function dailyRows(quests: readonly QuestRow[], gifts: readonly GiftRow[], now: number): DailyRow[] {
  const ready = gifts.filter((g) => giftReady(g.gift, now));
  return [...ready, ...quests, ...gifts.filter((g) => !ready.includes(g))];
}

/** the row selected first: the first gift that can be claimed, else the first quest */
export const firstRow = (rows: readonly DailyRow[], now: number): DailyRow | undefined =>
  rows.find((r) => "gift" in r && giftReady(r.gift, now)) ?? rows.find((r) => "quest" in r);

/** An energy gift's row: its name and line, the time to its expiry (open) or opening, its badge while it is open. */
function bindGiftRow(row: UiNode, g: EnergyGift, selected: boolean, now: number, loc: Loc): void {
  setActive(row, true);
  setText(row.find(ROW.title), loc.t(g.nameKey));
  setText(row.find(ROW.description), loc.t(g.descKey));
  setActive(row.find(ROW.progress), false);
  setActive(row.find(ROW.check), false);
  setActive(row.find(ROW.adIcon), false);
  setActive(row.find(ROW.energyTimer), true);
  setGiftTimer(row, g, now, loc);
  setBadgeContext(row.find(ROW.badge), { key: `gift ${g.itemId}` }); // counted by the badge model: the gift is open
  tintRow(row, selected, false);
}

/** a gift row's timer: AVAILABLE FOR the time to its expiry while open, else AVAILABLE IN the time to its opening */
function setGiftTimer(row: UiNode, g: EnergyGift, now: number, loc: Loc): void {
  const ready = giftReady(g, now);
  setText(row.find(ROW.energyPrefix), loc.t(ready ? "DAILY_ENERGY_EXPIRE_PREFIX" : "DAILY_ENERGY_PREVIEW_PREFIX"));
  setText(row.find(ROW.energyTime), formatTimeLeft(Math.max(0, (ready ? g.expire : g.start) - now), loc));
}

/** the row's background in its selected / unselected colour (the optional quests' own colours for those) */
function tintRow(row: UiNode, selected: boolean, optional: boolean): void {
  const colors = row.components.find((c) => c.colorRefs)?.colorRefs ?? {};
  const color = selected ? colors[optional ? "_dailyOptionalSelectedColor" : "_selectedColor"] : colors[optional ? "_dailyOptionalUnselectedColor" : "_unselectedColor"];
  const bg = row.find(ROW.selected).component("Image");
  if (bg && color) bg.color = color;
}

function bindRow(row: UiNode, q: PlayerActivity, selected: boolean, loc: Loc): void {
  setActive(row, true);
  const watchAd = q.type === T.DAILY_WATCH_AD_PLAYER_ACTIVITY;
  setText(row.find(ROW.title), loc.t(q.name));
  setText(row.find(ROW.description), loc.t(q.description));
  const progress = row.find(ROW.progress);
  setActive(progress, !isComplete(q) || watchAd);
  setText(progress, fraction(q.currentValue < q.requiredValue ? q.currentValue : q.requiredValue, q.requiredValue));
  setActive(row.find(ROW.check), isComplete(q) && !watchAd);
  setActive(row.find(ROW.adIcon), watchAd);
  setActive(row.find(ROW.energyTimer), false);
  setBadgeContext(row.find(ROW.badge), { id: q.definitionId }); // counted by the badge model: the quest is finished
  tintRow(row, selected, q.type === T.DAILY_WATCH_AD_PLAYER_ACTIVITY || q.type === T.DAILY_OPTIONAL_ACTIVITY);
}

/**
 * Fills the daily view: the rows with `selected` (an index into the rows) marked, the rewards panel for it, the
 * complete-all banner and the reset timer at `now` (epoch seconds).
 */
export function applyDailyBindings(view: UiTree, data: DailyData, selected: number, now: number, loc: Loc, icons: ReadonlyMap<string, ImageRef>): void {
  const root = view.root;
  hide(root, DAILY_HIDDEN);
  const proto = listItemIn(view, DAILY.list);
  root.find(DAILY.content).children = data.rows.map((r, i) => {
    const row = proto.clone();
    if ("quest" in r) bindRow(row, r.quest, i === selected, loc);
    else bindGiftRow(row, r.gift, i === selected, now, loc);
    return row;
  });

  const sel = data.rows[selected];
  for (const p of [DAILY.rewardsLabel, DAILY.rewards]) setActive(root.find(p), !!sel);
  // a gift: CLAIM, pressable once it opened; a quest: CLAIM when it can be claimed, else GO
  const claim = !!sel && ("gift" in sel || isClaimable(sel.quest));
  setActive(root.find(DAILY.claim), claim);
  if (claim) setInteractable(root.find(DAILY.claim), !sel || !("gift" in sel) || sel.gift.start < now);
  setActive(root.find(DAILY.go), !!sel && !claim);
  bindRewardList(view, DAILY.rewards, sel?.rewards ?? [], icons);

  const all = data.quests.completeAll;
  setActive(root.find(DAILY.banner.incomplete), !!all);
  setActive(root.find(DAILY.banner.completed), !all);
  const claimable = completeAllClaimable(data.quests);
  setActive(root.find(DAILY.banner.claim), claimable);
  setActive(root.find(DAILY.banner.badge), claimable); // the banner's own badge: its view turns its node on and off
  // the quests left show until the reward can be claimed, unless tutorial quests run
  const counted = !claimable && !data.quests.tutorial;
  setActive(root.find(DAILY.banner.progress), counted);
  if (counted) setText(root.find(DAILY.banner.progressLabel), loc.t("DAILY_COMPLETE_ALL_REMAINING_COUNT", data.quests.remaining));
  if (all) {
    setText(root.find(DAILY.banner.title), loc.t(all.name));
    setText(root.find(DAILY.banner.description), loc.t(all.description));
  }
  bindRewardList(view, DAILY.banner.rewards, all ? data.allRewards : [], icons);
  setText(root.find(DAILY.banner.level), String(data.playerLevel));
  setResetTimer(view, data.dayEnd, now, loc);
}

/** The time to the daily reset (`dayEnd`, epoch seconds) at `now`; RESETTING SOON once it is up. Ticks alone. */
export function setResetTimer(view: UiTree, dayEnd: number, now: number, loc: Loc): void {
  setText(view.root.find(DAILY.reset), dayEnd > now ? formatTimeLeft(dayEnd - now, loc) : loc.t("DAILY_ACTIVITY_RESET_SOON"));
}

/** The gift rows' timers at `now` (each second, as the list items' timers tick). */
export function tickGiftTimers(view: UiTree, data: DailyData, now: number, loc: Loc): void {
  const rows = view.root.find(DAILY.content).children;
  data.rows.forEach((r, i) => {
    if ("gift" in r && rows[i]) setGiftTimer(rows[i], r.gift, now, loc);
  });
}

/** What the daily view shows: read back for tests and the end-to-end hook. */
export function dailyTexts(view: UiTree): {
  rows: { title: string; progress: string | null; done: boolean }[];
  rewards: string[];
  buttons: string[];
  banner: { title: string; rewards: string[]; claim: boolean } | "complete";
  reset: string;
} {
  const root = view.root;
  return {
    rows: root.find(DAILY.content).children.map((r) => ({
      title: textOf(r.find(ROW.title)),
      progress: r.find(ROW.progress).active ? textOf(r.find(ROW.progress)) : null,
      done: r.find(ROW.check).active,
    })),
    rewards: root.find(DAILY.rewards).active ? rewardTexts(view, DAILY.rewards) : [],
    buttons: (["claim", "go"] as const).filter((b) => root.find(DAILY[b]).active),
    banner: root.find(DAILY.banner.incomplete).active
      ? { title: textOf(root.find(DAILY.banner.title)), rewards: rewardTexts(view, DAILY.banner.rewards), claim: root.find(DAILY.banner.claim).active }
      : "complete",
    reset: textOf(root.find(DAILY.reset)),
  };
}

/** The gift rows as the list shows them: their place, title and timer line; read back for tests and the end-to-end hook. */
export function giftTexts(view: UiTree, data: DailyData): { index: number; itemId: string; title: string; prefix: string; time: string }[] {
  const rows = view.root.find(DAILY.content).children;
  return data.rows.flatMap((r, index) => {
    const row = rows[index];
    if (!("gift" in r) || !row) return [];
    return [{ index, itemId: String(r.gift.itemId), title: textOf(row.find(ROW.title)), prefix: textOf(row.find(ROW.energyPrefix)), time: textOf(row.find(ROW.energyTime)) }];
  });
}

