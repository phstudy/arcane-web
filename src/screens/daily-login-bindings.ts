// What the daily login popup shows, bound onto its views: the tab column and its frame
// (ui_view_dailyloginandrewardtabview: one tab per calendar, the close button), the daily login calendar
// (ui_view_dailyloginview: the month's days in a grid with their state, the selected day's reward and its buttons) and
// a streak calendar (ui_view_streakrewardview: the first days in a row, the rest in a grid below, the selected reward
// and CLAIM). Paths start below each prefab's root and were read from the v29 prefabs.
import type { Loc } from "../content/loc";
import { grouped } from "../ui/number-format";
import { refNode, setActive, setText, textOf, type ImageRef, type UiNode, type UiTree } from "../ui/tree";
import { setBadgeContext } from "../badges/apply";
import { listItemIn, setTexture } from "./bind";
import { setInteractable } from "./button-state";
import { DayState, type DayButtons, type DayLook } from "./daily-login-data";
import { selectSquish } from "../motion/squish";
import { badgeLit } from "./badge";

export const TAB_VIEW = "ui_view_dailyloginandrewardtabview";
export const LOGIN_VIEW = "ui_view_dailyloginview";
export const STREAK_VIEW = "ui_view_streakrewardview";

const O = "Overlay Canvas";
export const TABS = {
  scrim: `${O}/Scrim`,
  window: `${O}/BG (1)`,
  close: `${O}/Close Button`,
  scroll: `${O}/Tabs Scroll View Canvas/Scroll View`,
  viewport: `${O}/Tabs Scroll View Canvas/Scroll View/Viewport`,
  content: `${O}/Tabs Scroll View Canvas/Scroll View/Viewport/Content`,
} as const;
/** below each tab */
const TAB = { button: "Tab", background: "Tab/Background", glow: "Tab/glow", icon: "Daily Login Icon", label: "Daily Login Icon/Label", badge: "Daily Login Icon/Badge" } as const;

const W = `${O}/Window`;
export const LOGIN = {
  window: W,
  month: `${W}/Calendar Title`,
  icon: `${W}/Reward Icon`,
  count: `${W}/Reward Amount`,
  name: `${W}/Reward Name`,
  description: `${W}/Reward Description`,
  claim: `${W}/Claim Button`,
  claimText: `${W}/Claim Button/Text`,
  bonus: `${W}/Claim Bonus Button`,
  bonusText: `${W}/Claim Bonus Button/Text`,
  bonusRow: `${W}/Bonus Eligible Container`,
  vip: `${W}/Bonus Eligible Container/Vip Button`,
  video: `${W}/Bonus Eligible Container/Watch Video Button`,
  buyBack: `${W}/Buy Expired Button`,
  buyBackText: `${W}/Buy Expired Button/Text`,
  buyBackCost: `${W}/Buy Expired Button/Cost Text`,
  buyBackIcon: `${W}/Buy Expired Button/Cost Text/Cost Image`,
  availableIn: `${W}/Future Available In`,
  blocked: `${W}/Buyback Blocked Label`,
  calendar: `${W}/Calendar`,
  highlight: `${W}/Selected Highlight Root`,
  info: `${W}/Info Container`,
} as const;

/** below each calendar day */
export const DAY = { background: "BG", image: "Image", count: "Reward Count", claimed: "Completed Scrim", bonusTaken: "Completed Scrim/Claimed Bonus", missed: "Can Buy Expired", day: "Day Label", disabled: "DisabledMask", frame: "vfx_event_view_frame_04" } as const;

const SW = `${O}/Window`;
const SEVEN = `${SW}/AnchorRoot/sevenDayRoot`;
const MONTHLY = `${SW}/AnchorRoot/monthlyRoot`;
export const STREAK = {
  title: `${SW}/Calendar Title`,
  claim: `${SW}/Claim Button`,
  icon: `${SW}/Reward Icon`,
  count: `${SW}/Reward Amount`,
  name: `${SW}/Reward Name`,
  description: `${SW}/Reward Description`,
  firstHeader: `${SEVEN}/sevenDayItems/Header_1`,
  firstRow: `${SEVEN}/sevenDayItems/Calendar7Day`,
  firstMask: `${SEVEN}/BG7DayMask`,
  firstHighlight: `${SEVEN}/Selected Highlight weekly`,
  monthly: MONTHLY,
  secondHeader: `${MONTHLY}/Header_2`,
  grid: `${MONTHLY}/Calendar`,
  highlight: `${MONTHLY}/Selected Highlight Root`,
} as const;

// --- the tabs ------------------------------------------------------------------------------------------------------

export interface TabLook {
  /** the tab's icon ("" keeps the prefab's own: the daily login's) */
  icon: string;
  label: string;
  /** the calendar's definition: its badge counts that calendar */
  id: bigint;
}

export function applyTabBindings(view: UiTree, tabs: readonly TabLook[], selected: number, icons: ReadonlyMap<string, ImageRef>): void {
  const proto = listItemIn(view, TABS.scroll);
  view.root.find(TABS.content).children = tabs.map((t, i) => {
    const tab = proto.clone();
    setActive(tab, true);
    const colors = tab.components.find((c) => c.type === "DailyLoginAndRewardTabListItem")?.colorRefs ?? {};
    const bg = tab.find(TAB.background).component("Image");
    const color = colors[i === selected ? "_selectedColor" : "_unselectedColor"];
    if (bg && color) bg.color = [...color];
    setActive(tab.find(TAB.glow), i === selected);
    const squish = refNode(tab, tab, "_inputSquish");
    if (squish) selectSquish(squish, i === selected, i === selected, tab); // a list tab's bind: the selected one at once, the others settle
    if (t.icon) setTexture(tab.find(TAB.icon), icons.get(t.icon));
    setText(tab.find(TAB.label), t.label);
    setBadgeContext(tab.find(TAB.badge), { id: t.id });
    return tab;
  });
}

// --- a calendar day ------------------------------------------------------------------------------------------------

function bindDay(item: UiNode, index: number, icon: string, count: bigint, icons: ReadonlyMap<string, ImageRef>): void {
  setText(item.find(DAY.day), String(index + 1));
  setTexture(item.find(DAY.image), icons.get(icon));
  setText(item.find(DAY.count), grouped(count));
}

/** the day's look: its marks, today's slot sprite, the calendar's date tinted */
function lookDay(item: UiNode, look: DayLook): void {
  setActive(item.find(DAY.claimed), look.claimed);
  setActive(item.find(DAY.bonusTaken), look.bonusTaken);
  setActive(item.find(DAY.missed), look.missed);
  const widget = item.components.find((c) => c.type === "DailyLoginListItem");
  const bg = item.find(DAY.background).component("Image");
  if (!bg || !widget) return;
  const today = widget.spriteRefs?._todaysStartingDayBackgroundSprite;
  if (look.todaysSlot && today) bg.sprite = today;
  const tint = widget.colorRefs?._currentCalendarDayBackgroundColor;
  if (look.calendarToday && tint) bg.color = [...tint];
}

/** the selected highlight follows the selected day: a copy of it is put on that day's cell, centred (the grid lays the
 *  cells out), the view's own stays hidden */
function moveHighlight(highlight: UiNode, item: UiNode | undefined): void {
  setActive(highlight, false);
  if (!item || !highlight.rect) return;
  const h = highlight.clone();
  setActive(h, true);
  h.rect = { ...highlight.rect, anchorMin: { x: 0.5, y: 0.5 }, anchorMax: { x: 0.5, y: 0.5 }, anchoredPosition: { x: 0, y: 0 } };
  item.children = [...item.children, h];
}

// --- the daily login calendar --------------------------------------------------------------------------------------

export interface LoginView {
  /** the month's name */
  month: string;
  days: { icon: string; count: bigint; state: DayState; look: DayLook }[];
  selected: number;
  detail: { icon: string; count: string; name: string; description: string };
  buttons: DayButtons;
  /** the buy-back's price */
  buyBack: { count: string; icon: string };
}

const archetypes = new WeakMap<UiTree, Map<string, UiNode>>();
/** the grid's day archetype: its first child, taken out once */
function archetypeIn(view: UiTree, path: string): UiNode {
  let kept = archetypes.get(view);
  if (!kept) archetypes.set(view, (kept = new Map()));
  let a = kept.get(path);
  if (!a) {
    const grid = view.root.find(path);
    a = grid.children[0]!;
    kept.set(path, a);
  }
  return a;
}

export function applyLoginBindings(view: UiTree, v: LoginView, icons: ReadonlyMap<string, ImageRef>, loc: Pick<Loc, "t">): void {
  const root = view.root;
  setText(root.find(LOGIN.month), v.month);
  const proto = archetypeIn(view, LOGIN.calendar);
  const cells = v.days.map((d, i) => {
    const item = proto.clone();
    setActive(item, true);
    bindDay(item, i, d.icon, d.count, icons);
    lookDay(item, d.look);
    return item;
  });
  root.find(LOGIN.calendar).children = cells;
  moveHighlight(root.find(LOGIN.highlight), cells[v.selected]);
  setTexture(root.find(LOGIN.icon), icons.get(v.detail.icon));
  setText(root.find(LOGIN.count), v.detail.count);
  setText(root.find(LOGIN.name), v.detail.name);
  setText(root.find(LOGIN.description), v.detail.description);
  setActive(root.find(LOGIN.info), false);
  const b = v.buttons;
  setText(root.find(LOGIN.claimText), loc.t("DAILY_LOGIN_CLAIM_BUTTON"));
  setActive(root.find(LOGIN.claim), b.claim.shown);
  setInteractable(root.find(LOGIN.claim), b.claim.enabled);
  setActive(root.find(LOGIN.bonus), b.bonus);
  setActive(root.find(LOGIN.bonusRow), b.bonus);
  setText(root.find(LOGIN.bonusText), loc.t(b.bonusText || "DAILY_LOGIN_CLAIM_BONUS_BUTTON"));
  setActive(root.find(LOGIN.vip), b.vip);
  setActive(root.find(LOGIN.video), b.video);
  setActive(root.find(LOGIN.buyBack), b.buyBack.shown);
  setInteractable(root.find(LOGIN.buyBack), b.buyBack.enabled);
  setText(root.find(LOGIN.buyBackText), loc.t("DAILY_LOGIN_BUYBACK_BUTTON"));
  setText(root.find(LOGIN.buyBackCost), v.buyBack.count);
  setTexture(root.find(LOGIN.buyBackIcon), icons.get(v.buyBack.icon));
  setActive(root.find(LOGIN.blocked), b.blockedBy !== null);
  if (b.blockedBy !== null) setText(root.find(LOGIN.blocked), loc.t("DAILY_LOGIN_EXPIRED_BUYBACK_INELIGIBLE", String(b.blockedBy)));
  setActive(root.find(LOGIN.availableIn), b.availableIn !== null);
  if (b.availableIn !== null) setText(root.find(LOGIN.availableIn), loc.t("DAILY_LOGIN_FUTURE_DAY", String(b.availableIn)));
}

// --- a streak calendar ---------------------------------------------------------------------------------------------

export interface StreakView {
  title: string;
  firstHeader: string;
  secondHeader: string;
  firstSet: number;
  days: { icon: string; count: bigint; state: DayState }[];
  selected: number;
  detail: { icon: string; count: string; name: string; description: string };
  claimable: boolean;
}

export function applyStreakBindings(view: UiTree, v: StreakView, icons: ReadonlyMap<string, ImageRef>): void {
  const root = view.root;
  setText(root.find(STREAK.title), v.title);
  setText(root.find(STREAK.firstHeader), v.firstHeader);
  setText(root.find(STREAK.secondHeader), v.secondHeader);
  setActive(root.find(STREAK.monthly), v.firstSet < v.days.length);
  const first = archetypeIn(view, STREAK.firstRow);
  const rest = archetypeIn(view, STREAK.grid);
  const cell = (d: StreakView["days"][number], i: number) => {
    const item = (i < v.firstSet ? first : rest).clone();
    setActive(item, true);
    bindDay(item, i, d.icon, d.count, icons);
    lookDay(item, { claimed: d.state === DayState.Claimed, bonusTaken: false, missed: false, todaysSlot: false, calendarToday: false });
    const disabled = item.children.find((c) => c.name === DAY.disabled);
    if (disabled) setActive(disabled, d.state === DayState.FutureDay);
    // the first row's last day carries its frame effect
    const frame = item.children.find((c) => c.name === DAY.frame);
    if (frame) setActive(frame, i === v.firstSet - 1);
    return item;
  };
  const cells = v.days.map(cell);
  root.find(STREAK.firstRow).children = cells.slice(0, v.firstSet);
  root.find(STREAK.grid).children = cells.slice(v.firstSet);
  const inFirst = v.selected < v.firstSet;
  moveHighlight(root.find(STREAK.firstHighlight), inFirst ? cells[v.selected] : undefined);
  moveHighlight(root.find(STREAK.highlight), inFirst ? undefined : cells[v.selected]);
  // the first row is masked once its days are all claimed
  setActive(root.find(STREAK.firstMask), v.days.slice(0, v.firstSet).every((d) => d.state === DayState.Claimed));
  for (const p of [STREAK.icon, STREAK.count, STREAK.name, STREAK.description]) setActive(root.find(p), true);
  setTexture(root.find(STREAK.icon), icons.get(v.detail.icon));
  setText(root.find(STREAK.count), v.detail.count);
  setText(root.find(STREAK.name), v.detail.name);
  setText(root.find(STREAK.description), v.detail.description);
  setInteractable(root.find(STREAK.claim), v.claimable);
}

/** the cell of day `index` of the view shown (the login grid, or the streak's two rows) */
export function dayCells(view: UiTree, kind: "login" | "streak"): UiNode[] {
  const root = view.root;
  return kind === "login" ? root.find(LOGIN.calendar).children : [...root.find(STREAK.firstRow).children, ...root.find(STREAK.grid).children];
}

/** The tabs as listed: read back for tests and the end-to-end hook. */
export const tabTexts = (tabs: UiTree): { label: string; selected: boolean; badge: boolean }[] =>
  tabs.root.find(TABS.content).children.map((t) => ({ label: textOf(t.find(TAB.label)), selected: t.find(TAB.glow).active, badge: badgeLit(t.find(TAB.badge)) }));

/** What the popup shows: read back for tests and the end-to-end hook. */
export function loginTexts(tabs: UiTree, page: UiTree, kind: "login" | "streak"): {
  tabs: { label: string; selected: boolean; badge: boolean }[];
  title: string;
  days: { day: string; count: string; claimed: boolean; missed: boolean }[];
  detail: { count: string; name: string };
  buttons: string[];
} {
  const root = page.root;
  const L = kind === "login";
  const shown = (p: string) => root.find(p).active;
  return {
    tabs: tabTexts(tabs),
    title: textOf(root.find(L ? LOGIN.month : STREAK.title)),
    days: dayCells(page, kind).map((c) => ({ day: textOf(c.find(DAY.day)), count: textOf(c.find(DAY.count)), claimed: c.find(DAY.claimed).active, missed: c.find(DAY.missed).active })),
    detail: { count: textOf(root.find(L ? LOGIN.count : STREAK.count)), name: textOf(root.find(L ? LOGIN.name : STREAK.name)) },
    buttons: L
      ? [LOGIN.claim, LOGIN.bonus, LOGIN.buyBack].filter(shown).map((p) => p.split("/").pop()!)
      : [STREAK.claim].filter(shown).map((p) => p.split("/").pop()!),
  };
}
