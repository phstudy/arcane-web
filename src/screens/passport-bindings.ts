// What the passholder screens show, bound onto their prefabs: the season banner with the tabs
// (ui_view_passportseasontabview), the rewards tab (ui_view_passportseasonlevelsview: a column per tier with its free,
// Gold and Platinum rewards, the tier bar and BUY on the tier in progress), the quests tab
// (ui_view_passportseasonactivitiesview: the passholder quests, the next tier's bar and reward, BUY), the upgrade
// preview (ui_view_passportseasonupgradepreviewview), the "how it works" popup (ui_view_passportseasoninfoview), a
// tier's rewards popup (ui_view_passportseasonlevelmultirewardview) and the tier-reached popup
// (ui_view_passportseasonlevelupview). Paths start below each prefab's root and were read from the v29 prefabs (the
// opt-in real views test applies them).
import type { Gamedata } from "../content/gamedata";
import type { Loc } from "../content/loc";
import type { PlayerActivity } from "../gen/serverproto_pb";
import { fraction, grouped } from "../ui/number-format";
import { formatTimeLeft } from "../ui/time-format";
import { setActive, setText, textOf, type ImageRef, type Rgba, type UiNode, type UiTree } from "../ui/tree";
import { setBadgeContext } from "../badges/apply";
import { hide, listItemIn, setTexture, showTexture, type Hidden } from "./bind";
import { setInteractable } from "./button-state";
import { bindItemIcon } from "./item-icon";
import { bindRewardList, rewardTexts, type Reward } from "./reward-items";
import {
  isGoldQuest,
  tierColumn,
  type ItemCount,
  type LevelTable,
  type QuestBar,
  type Season,
  type TierColumn,
  type Track,
} from "./passport-data";
import { badgeLit } from "./badge";

export const TAB_VIEW = "ui_view_passportseasontabview";
export const LEVELS_VIEW = "ui_view_passportseasonlevelsview";
export const ACTIVITIES_VIEW = "ui_view_passportseasonactivitiesview";
export const UPGRADE_VIEW = "ui_view_passportseasonupgradepreviewview";
export const INFO_VIEW = "ui_view_passportseasoninfoview";
export const MULTI_VIEW = "ui_view_passportseasonlevelmultirewardview";
export const LEVEL_UP_VIEW = "ui_view_passportseasonlevelupview";

const OV = "Overlay Canvas";
const BANNER = `${OV}/Season Banner`;
export const TAB = {
  levels: `${OV}/Tabs/Levels Tab`,
  activities: `${OV}/Tabs/Activities Tab`,
  activitiesBadge: `${OV}/Tabs/Activities Tab/Badge`,
  info: `${OV}/Info Button`,
  timer: `${BANNER}/Timer/Timer Label`,
  image: `${BANNER}/Image Clip/Season Image`,
  frame: `${BANNER}/Frame`,
  activated: [`${BANNER}/Passholder Activated Back`, `${BANNER}/Passholder Activated Front`],
  notActivated: [`${BANNER}/Passholder Not Activated Back`, `${BANNER}/Passholder Not Activated Front`],
  gold: `${BANNER}/Buttons/Upgrade To Gold Button`,
  goldIcon: `${BANNER}/Buttons/Upgrade To Gold Button/Icon`,
  platinum: `${BANNER}/Buttons/Upgrade To Platinum Button`,
  platinumText: `${BANNER}/Buttons/Upgrade To Platinum Button/Text`,
  platinumIcon: `${BANNER}/Buttons/Upgrade To Platinum Button/Icon`,
  seasonName: `${BANNER}/Season Title/Season Name`,
  weekName: `${BANNER}/Season Title/Week Name`,
} as const;
/** the banner's image and frame while the player has no Gold pass (the prefab's not-activated colours) */
const NOT_ACTIVATED: Rgba = [0.612, 0.541, 0.679, 1];
const NOT_ACTIVATED_FRAME: Rgba = [0.616, 0.545, 0.682, 1];

export enum PassportTab {
  Levels = 0,
  Activities = 1,
}

const LIST = `${OV}/Scroll View Canvas/Scroll View`;
export const LEVELS = {
  list: LIST,
  viewport: `${LIST}/Clip/Viewport`,
  content: `${LIST}/Clip/Viewport/Content`,
  xpIcon: `${OV}/ICONS/Xp/Xp Image`,
  goldIcon: `${OV}/ICONS/Layout/GOLD/Premium Image`,
  goldLock: `${OV}/ICONS/Layout/GOLD/Lock`,
  platinumIcon: `${OV}/ICONS/Layout/PLATINUM/Platinum Image`,
  platinumLock: `${OV}/ICONS/Layout/PLATINUM/Lock`,
  /** "Upgrade to GOLD or PLATINUM to earn more rewards!" */
  goldLabel: `${OV}/Premium rewards Label`,
  /** "Upgrade to PLATINUM to earn more rewards!" */
  platinumLabel: `${OV}/Platinum Rewards Label`,
  platinumRoots: [`${OV}/Legend/Layout/Platinum`, `${OV}/ICONS/Layout/PLATINUM`],
} as const;
/** below each tier column */
export const COLUMN = {
  fill: "Xp/XP Fill",
  preview: "Xp/XP Fill Preview",
  level: "Xp/Level Label",
  xp: "Xp/Xp Label",
  buy: "Xp/Buy Level Container",
  buyButton: "Xp/Buy Level Container/Buy Level Button",
  platinumRoot: "Layout/Platinum",
} as const;
/** each reward track's container in a column */
export const TRACK: Record<Track, { container: string; items: string; multi: string; claimed: string; locked: string; vfx: string }> = {
  free: {
    container: "Layout/Free/Free Container",
    items: "Layout/Free/Free Container/Item Container",
    multi: "Layout/Free/Free Container/Multi Reward",
    claimed: "Layout/Free/Free Container/Claimed",
    locked: "Layout/Free/Free Container/Locked",
    vfx: "Layout/Free/Free Container/Item Container/InventoryItemListItem/vfx_ui_pack_ambient_01",
  },
  premium: {
    container: "Layout/Gold/Button Container",
    items: "Layout/Gold/Button Container/Item Container",
    multi: "Layout/Gold/Multi Reward",
    claimed: "Layout/Gold/Claimed",
    locked: "Layout/Gold/Locked",
    vfx: "Layout/Gold/vfx_ui_pack_ambient_01",
  },
  platinum: {
    container: "Layout/Platinum/Button Container",
    items: "Layout/Platinum/Button Container/Item Container",
    multi: "Layout/Platinum/Multi Reward",
    claimed: "Layout/Platinum/Claimed",
    locked: "Layout/Platinum/Locked",
    vfx: "Layout/Platinum/vfx_ui_pack_ambient_02",
  },
};
export const TRACKS: readonly Track[] = ["free", "premium", "platinum"];
/** the tier bar's colours (the column's free / Gold progress colours) and the locked rewards' tint */
const FREE_FILL: Rgba = [0.251, 0.984, 0.937, 1];
const GOLD_FILL: Rgba = [1, 0.737, 0.031, 1];
const LOCKED_REWARD: Rgba = [0.612, 0.541, 0.679, 1];
/** the preview fill: the bar's colour darkened (value × 0.75, as the prefab sets) */
const darker = (c: Rgba): Rgba => [c[0] * 0.75, c[1] * 0.75, c[2] * 0.75, c[3]];

/** below each cost button (BUY a tier) */
export const COST = { text: "Cost Text", image: "Cost Text/Cost Image", confirm: "confirm text" } as const;

const ACT_LIST = `${OV}/Activities Scroll View Canvas/Scroll View`;
const RIGHT = `${OV}/Right Container`;
const XP = `${OV}/Xp Container`;
export const ACTIVITIES = {
  list: ACT_LIST,
  viewport: `${ACT_LIST}/Viewport`,
  content: `${ACT_LIST}/Viewport/Content`,
  complete: `${OV}/Complete Label`,
  claim: `${RIGHT}/Claim Button`,
  go: `${RIGHT}/Go Button`,
  rewardsLabel: `${RIGHT}/Rewards Label`,
  rewards: `${RIGHT}/Scroll View Canvas/Scroll View`,
  buy: `${OV}/Buy Level Container`,
  buyButton: `${OV}/Buy Level Container/Buy Level Button`,
  max: `${OV}/Max Level Container`,
  xpIcon: `${XP}/Xp Icon`,
  fill: `${XP}/Xp Fill Area/Xp Fill`,
  preview: `${XP}/Xp Fill Area/Xp Fill Preview`,
  amount: `${XP}/Xp Fill Area/Xp Amount Container`,
  amountLabel: `${XP}/Xp Fill Area/Xp Amount Container/Xp Amount Label`,
  level: `${XP}/Xp Fill Area/Level Label`,
  reward: `${XP}/Reward Image`,
  rewardAmount: `${XP}/Reward Image/Reward Amount Label`,
  countdownPrefix: `${OV}/Preview Countdown Container/Countdown prefix`,
  countdown: `${OV}/Preview Countdown Container/Countdown label`,
} as const;
/** below each quest row */
export const QUEST = {
  bg: "BG",
  title: "Title",
  description: "Description",
  progress: "Progress Label",
  fill: "PROGRESS BAR/PROGRESS BAR",
  check: "CheckmarkCircle (1)",
  lock: "Lock",
  gold: "Pass Plus",
  badge: "Badge",
  timer: "Energy Timer Prefix",
} as const;
export const QUEST_HIDDEN: readonly Hidden[] = [{ path: QUEST.timer, why: "only energy gift quests expire" }];
/** a row's colours: background, title (and progress), description */
interface RowColors {
  bg: Rgba;
  primary: Rgba;
  secondary: Rgba;
}
const ROW_COLORS: Record<"free" | "gold" | "goldLocked" | "selected", RowColors> = {
  free: { bg: [0.439, 0.373, 0.596, 1], primary: [0.94, 0.939, 1, 1], secondary: [0.706, 0.69, 0.918, 1] },
  gold: { bg: [1, 0.737, 0.031, 1], primary: [0.94, 0.939, 1, 1], secondary: [0.737, 0.725, 0.929, 1] },
  goldLocked: { bg: [1, 0.737, 0.031, 1], primary: [0.996, 0.973, 0.894, 1], secondary: [0.804, 0.78, 0.914, 1] },
  selected: { bg: [0.576, 0.408, 1, 1], primary: [1, 0.737, 0.031, 1], secondary: [0.804, 0.78, 0.914, 1] },
};

const PREVIEW = `${OV}/Active Preview Container`;
export const UPGRADE = {
  scrim: `${OV}/Scrim`,
  window: `${OV}/Window BG`,
  close: `${PREVIEW}/Close Button`,
  name: `${PREVIEW}/Season Name`,
  dates: `${PREVIEW}/Season Dates`,
  description: `${PREVIEW}/Description Scroll Text/Viewport/Description`,
  buy: `${PREVIEW}/Buy Button`,
  preview: `${PREVIEW}/Call to action/bg`,
  offers: `${PREVIEW}/Call to action/Offers layout group`,
  template: `${OV}/Call to action offer template (1)`,
  icon: `${PREVIEW}/Passport Icon`,
  requirement: `${PREVIEW}/Platinum Level Requirement Label`,
} as const;
/** below each call-to-action offer */
export const OFFER = { label: "Label", images: ["Image 1", "Image 2", "Image 3", "Image 4"].map((n) => `Images layout group/${n}`) } as const;

export const INFO = { scrim: `${OV}/Scrim`, window: `${OV}/Window`, ok: `${OV}/Window/StandardButton` } as const;

export const MULTI = {
  scrim: `${OV}/Scrim`,
  close: `${OV}/Window/Close Button`,
  window: `${OV}/Window`,
  rewardsPanel: `${OV}/Rewards`,
  list: `${OV}/Rewards/Scroll View Canvas/Scroll View`,
  content: `${OV}/Rewards/Scroll View Canvas/Scroll View/Viewport/Content`,
  selection: `${OV}/Rewards/Selection`,
  name: `${OV}/Window/Item Name`,
  icon: `${OV}/Window/Item Icon`,
  owned: `${OV}/Window/Owned Count Label`,
  description: `${OV}/Window/Description`,
  gear: `${OV}/Window/CanUseGearIndicator`,
  canBuy: `${OV}/Window/Can Buy Level Container`,
  buyButton: `${OV}/Window/Can Buy Level Container/Buy Level Container/Buy Level Button`,
  cannotBuy: `${OV}/Window/Cannot Buy Container`,
  cannotBuyText: `${OV}/Window/Cannot Buy Container/Description (1)`,
} as const;

const REWARDS_PARENT = `${OV}/Rewards Parent`;
const REWARDS = REWARDS_PARENT;
export const LEVEL_UP = {
  scrim: `${OV}/Scrim`,
  /**
   * what a tap outside of closes the popup: the raycast targets over the scrim (its buttons, the rewards); the badge,
   * the title and the glows are not (a tap on them reaches the scrim)
   */
  windows: [`${OV}/Continue Animation Container/Continue Button`, `${OV}/Continue Animation Container/Upgrade Gold Button`, `${OV}/Continue Animation Container/Upgrade Platinum Button`, REWARDS_PARENT],
  level: `${OV}/Level Up Badge/Level Number`,
  title: `${OV}/Title`,
  continue: `${OV}/Continue Animation Container/Continue Button`,
  gold: `${OV}/Continue Animation Container/Upgrade Gold Button`,
  goldIcon: `${OV}/Continue Animation Container/Upgrade Gold Button/Icon`,
  platinum: `${OV}/Continue Animation Container/Upgrade Platinum Button`,
  platinumText: `${OV}/Continue Animation Container/Upgrade Platinum Button/Text`,
  platinumIcon: `${OV}/Continue Animation Container/Upgrade Platinum Button/Icon`,
  freeIcon: `${REWARDS}/Rewards Scroll View Canvas/Free`,
  goldReceived: `${REWARDS}/Rewards Scroll View Canvas/Gold`,
  platinumReceived: `${REWARDS}/Rewards Scroll View Canvas/Platinum`,
  rewards: `${REWARDS}/Rewards Scroll View Canvas/Scroll View`,
  missedGold: `${REWARDS}/Missing Gold Rewards Scroll View Canvas`,
  missedGoldIcon: `${REWARDS}/Missing Gold Rewards Scroll View Canvas/Gold Icon`,
  missedGoldList: `${REWARDS}/Missing Gold Rewards Scroll View Canvas/Scroll View`,
  missedPlatinum: `${REWARDS}/Missing Platinum Rewards Scroll View Canvas (1)`,
  missedPlatinumIcon: `${REWARDS}/Missing Platinum Rewards Scroll View Canvas (1)/Platinum Icon`,
  missedPlatinumList: `${REWARDS}/Missing Platinum Rewards Scroll View Canvas (1)/Scroll View`,
} as const;
export const LEVEL_UP_HIDDEN: readonly Hidden[] = [
  { path: `${REWARDS}/Missing Gold Rewards Scroll View Canvas/Gold Icon/Info`, why: "the info marker opens the how-it-works popup, kept off with it" },
  { path: `${REWARDS}/Missing Platinum Rewards Scroll View Canvas (1)/Platinum Icon/Info`, why: "the info marker opens the how-it-works popup, kept off with it" },
];

/** Rewards of gamedata item counts as a reward list shows them (an item gamedata does not know is left out). */
export function itemRewards(list: readonly ItemCount[], gd: Gamedata): Reward[] {
  const known = gd.byId("inventoryItem");
  return list.flatMap((i) => {
    const row = known.get(i.itemId);
    return row ? [{ itemId: BigInt(i.itemId), icon: String(row.icon ?? ""), count: grouped(i.count), vip: false }] : [];
  });
}

/** an inventory item's gamedata icon ("" when gamedata does not know it) */
export const itemIcon = (gd: Gamedata, id: number): string => String(gd.byId("inventoryItem").get(id)?.icon ?? "");

const colorOf = (node: UiNode, color: Rgba) => {
  const c = node.component("Image") ?? node.component("RawImage") ?? node.component("Text");
  if (c) c.color = [...color];
};
const fillOf = (node: UiNode, v: number, color?: Rgba) => {
  const img = node.component("Image");
  if (!img) return;
  img.fillAmount = Math.max(0, Math.min(1, v));
  if (color) img.color = [...color];
};

/** A price button: the price and its currency icon, or CONFIRM while it waits for the second tap. */
export function bindCost(button: UiNode, cost: number, icon: ImageRef | undefined, confirming: boolean, loc: Pick<Loc, "t">): void {
  const text = button.find(COST.text);
  setText(text, grouped(cost));
  setActive(text, !confirming);
  showTexture(button.find(COST.image), icon);
  const confirm = button.find(COST.confirm);
  setText(confirm, loc.t("BUTTON_CONFIRM"));
  setActive(confirm, confirming);
}

/** What the season banner and tabs need. */
export interface BannerData {
  season: Season;
  gold: boolean;
  platinum: boolean;
  playerLevel: number;
  now: number;
  tab: PassportTab;
}

/** Fills the season banner and the tabs. */
export function applyTabBindings(view: UiTree, d: BannerData, icons: ReadonlyMap<string, ImageRef>, gd: Gamedata, loc: Loc): void {
  const root = view.root;
  for (const [tab, path] of [
    [PassportTab.Levels, TAB.levels],
    [PassportTab.Activities, TAB.activities],
  ] as const) {
    for (const glow of root.find(path).children.filter((c) => c.name === "glow")) setActive(glow, tab === d.tab);
  }
  setTimer(view, d.season, d.now, loc);
  for (const p of TAB.activated) setActive(root.find(p), d.gold);
  for (const p of TAB.notActivated) setActive(root.find(p), !d.gold);
  setText(root.find(TAB.seasonName), loc.t(d.season.nameKey));
  setText(root.find(TAB.weekName), loc.t("PASSPORT_SEASON_WEEK_TITLE", Math.floor((d.now - d.season.begin) / 604800) + 1));
  setTexture(root.find(TAB.goldIcon), icons.get(itemIcon(gd, d.season.passportItem)));
  if (d.season.platinumItem) setTexture(root.find(TAB.platinumIcon), icons.get(itemIcon(gd, d.season.platinumItem)));
  const image = root.find(TAB.image);
  setTexture(image, icons.get(d.season.activityBannerImage));
  colorOf(image, d.gold ? [1, 1, 1, 1] : NOT_ACTIVATED);
  colorOf(root.find(TAB.frame), d.gold ? [1, 1, 1, 1] : NOT_ACTIVATED_FRAME);
  setActive(root.find(TAB.gold), !d.gold);
  const plat = root.find(TAB.platinum);
  setActive(plat, !d.platinum && !!d.season.platinumItem);
  const reached = d.playerLevel >= d.season.platinumLevel;
  setInteractable(plat, reached);
  setText(root.find(TAB.platinumText), reached ? loc.t("PASSPORT_SEASON_PREMIUM_UPGRADE_BUTTON_PLATINUM") : loc.t("PASSPORT_SEASON_PLATINUM_LEVEL_REQUIREMENT", d.season.platinumLevel));
}

/** The time to the season's end (ticks alone). */
export function setTimer(view: UiTree, season: Season, now: number, loc: Pick<Loc, "t">): void {
  setText(view.root.find(TAB.timer), formatTimeLeft(season.end - now, loc));
}

/** What the rewards tab needs. */
export interface LevelsData {
  season: Season;
  table: LevelTable;
  xp: number;
  gold: boolean;
  platinum: boolean;
  /** the column whose BUY waits for its second tap */
  confirming: number | null;
}

/** The icons the passholder views draw (items of the season, its images, the rewards). */
export function seasonIcons(season: Season, table: LevelTable, gd: Gamedata): string[] {
  const ids = [season.passportItem, season.platinumItem, season.xpItem, table.costItem].filter((i) => i);
  const rewards = season.rewards.flatMap((r) => [...r.free, ...r.premium, ...r.platinum]).map((i) => i.itemId);
  return [...ids, ...rewards].map((id) => itemIcon(gd, id)).concat([season.activityBannerImage, season.previewImage, season.homeShowcaseImage]).filter((s) => s);
}

function bindTrack(col: UiNode, track: Track, state: TierColumn["tracks"][Track], gd: Gamedata, icons: ReadonlyMap<string, ImageRef>): void {
  const p = TRACK[track];
  setActive(col.find(p.locked), state.locked);
  setActive(col.find(p.claimed), state.claimed);
  setActive(col.find(p.container), state.items.length > 0);
  setActive(col.find(p.vfx), false); // particle effects are not drawn yet
  const slots = col.find(p.items).children;
  setActive(col.find(p.multi), slots.length < state.items.length);
  const rewards = itemRewards(state.items, gd);
  slots.forEach((slot, i) => {
    const r = rewards[i];
    setActive(slot, !!r);
    if (!r) return;
    bindItemIcon(slot.find("InventoryItemIconWidget"), r.icon, icons);
    setText(slot.find("Label"), r.count);
    setActive(slot.find("CanUseGearIndicator"), false);
    const vfx = slot.children.find((c) => c.name.startsWith("vfx_"));
    if (vfx) setActive(vfx, false); // particle effects are not drawn yet
    const icon = slot.find("InventoryItemIconWidget/Icon").component("RawImage");
    if (icon) icon.color = state.locked ? [...LOCKED_REWARD] : [1, 1, 1, 1];
  });
}

/** Fills one tier column. */
export function bindColumn(col: UiNode, c: TierColumn, d: LevelsData, gd: Gamedata, icons: ReadonlyMap<string, ImageRef>, loc: Loc, index: number): void {
  setActive(col, true);
  setText(col.find(COLUMN.level), loc.t("PASSPORT_SEASON_XP_PROGRESS_LEVEL", c.tier));
  const color = d.gold ? GOLD_FILL : FREE_FILL;
  fillOf(col.find(COLUMN.fill), c.fill, color);
  fillOf(col.find(COLUMN.preview), c.fill, darker(color));
  const xp = col.find(COLUMN.xp);
  setActive(xp, c.current);
  setText(xp, fraction(c.xp, c.span));
  setActive(col.find(COLUMN.buy), c.current);
  if (c.current) bindCost(col.find(COLUMN.buyButton), c.cost, icons.get(itemIcon(gd, d.table.costItem)), d.confirming === index, loc);
  setActive(col.find(COLUMN.platinumRoot), !!d.season.platinumItem);
  for (const t of TRACKS) bindTrack(col, t, c.tracks[t], gd, icons);
}

const columns = new WeakMap<UiTree, UiNode>();
/** The tier column archetype: the first child of the list's content (its scroll rect clips one level deeper than the
 *  other lists, so listItemIn does not reach it), taken out of the list the first time. */
function columnItem(view: UiTree): UiNode {
  let item = columns.get(view);
  if (!item) {
    const content = view.root.find(LEVELS.content);
    item = content.children[0];
    if (!item) throw new Error(`${view.bundle}: the tier list holds no column`);
    content.children = content.children.slice(1);
    columns.set(view, item);
  }
  return item;
}

/** Fills the rewards tab: the legend and one column per tier from tier 2. */
export function applyLevelsBindings(view: UiTree, d: LevelsData, gd: Gamedata, icons: ReadonlyMap<string, ImageRef>, loc: Loc): TierColumn[] {
  const root = view.root;
  setActive(root.find(LEVELS.goldLock), !d.gold);
  setActive(root.find(LEVELS.goldLabel), !d.gold);
  setActive(root.find(LEVELS.platinumLabel), d.gold && !d.platinum);
  setActive(root.find(LEVELS.platinumLock), !d.platinum);
  for (const p of LEVELS.platinumRoots) setActive(root.find(p), !!d.season.platinumItem);
  setTexture(root.find(LEVELS.goldIcon), icons.get(itemIcon(gd, d.season.passportItem)));
  if (d.season.platinumItem) setTexture(root.find(LEVELS.platinumIcon), icons.get(itemIcon(gd, d.season.platinumItem)));
  setTexture(root.find(LEVELS.xpIcon), icons.get(itemIcon(gd, d.season.xpItem)));
  const proto = columnItem(view);
  const cols: TierColumn[] = [];
  root.find(LEVELS.content).children = Array.from({ length: Math.max(0, d.season.rewards.length - 2) }, (_, i) => {
    const c = tierColumn(d.season, d.table, d.xp, i, d.gold, d.platinum);
    cols.push(c);
    const node = proto.clone();
    bindColumn(node, c, d, gd, icons, loc, i);
    return node;
  });
  return cols;
}

/** What the quests tab needs. */
export interface ActivitiesData {
  season: Season;
  gold: boolean;
  quests: PlayerActivity[];
  selected: number;
  /** the selected quest's rewards */
  rewards: Reward[];
  bar: QuestBar;
  costIcon: string;
  /** the next tier's reward (null: none) */
  next: { icon: string; count: number } | null;
  /** the next quest week's start, or null: the countdown is to the season's end */
  nextWeek: number | null;
  now: number;
  confirming: boolean;
}

function bindQuest(row: UiNode, q: PlayerActivity, selected: boolean, gold: boolean, loc: Loc): void {
  setActive(row, true);
  hide(row, QUEST_HIDDEN);
  setText(row.find(QUEST.title), loc.t(q.name));
  setText(row.find(QUEST.description), loc.t(q.description));
  const done = q.currentValue >= q.requiredValue;
  setText(row.find(QUEST.progress), fraction(done ? q.requiredValue : q.currentValue, q.requiredValue));
  fillOf(row.find(QUEST.fill), q.requiredValue === 0n || done ? 1 : Number(q.currentValue) / Number(q.requiredValue));
  setActive(row.find(QUEST.check), done);
  setBadgeContext(row.find(QUEST.badge), { id: q.definitionId }); // counted by the badge model: a finished quest the player can claim
  const goldQuest = isGoldQuest(q);
  setActive(row.find(QUEST.lock), goldQuest && !gold);
  setActive(row.find(QUEST.gold), goldQuest);
  const c = selected ? ROW_COLORS.selected : goldQuest ? (gold ? ROW_COLORS.gold : ROW_COLORS.goldLocked) : ROW_COLORS.free;
  colorOf(row.find(QUEST.bg), c.bg);
  colorOf(row.find(QUEST.title), c.primary);
  colorOf(row.find(QUEST.progress), c.primary);
  colorOf(row.find(QUEST.description), c.secondary);
}

/** Fills the quests tab. */
export function applyActivitiesBindings(view: UiTree, d: ActivitiesData, gd: Gamedata, icons: ReadonlyMap<string, ImageRef>, loc: Loc): void {
  const root = view.root;
  const proto = listItemIn(view, ACTIVITIES.list);
  root.find(ACTIVITIES.content).children = d.quests.map((q, i) => {
    const row = proto.clone();
    bindQuest(row, q, i === d.selected, d.gold, loc);
    return row;
  });
  setActive(root.find(ACTIVITIES.complete), d.quests.length === 0);
  const sel = d.quests[d.selected];
  for (const p of [ACTIVITIES.rewardsLabel, ACTIVITIES.rewards]) setActive(root.find(p), !!sel);
  const done = !!sel && sel.currentValue >= sel.requiredValue;
  const claim = root.find(ACTIVITIES.claim);
  setActive(claim, done);
  setInteractable(claim, !sel || !isGoldQuest(sel) || d.gold);
  setActive(root.find(ACTIVITIES.go), !!sel && !done);
  bindRewardList(view, ACTIVITIES.rewards, d.rewards, icons);

  setTexture(root.find(ACTIVITIES.xpIcon), icons.get(itemIcon(gd, d.season.xpItem)));
  const b = d.bar;
  setActive(root.find(ACTIVITIES.max), b.maxed);
  setActive(root.find(ACTIVITIES.buy), !b.maxed);
  setActive(root.find(ACTIVITIES.amount), !b.maxed);
  if (!b.maxed) bindCost(root.find(ACTIVITIES.buyButton), b.cost, icons.get(d.costIcon), d.confirming, loc);
  setText(root.find(ACTIVITIES.amountLabel), fraction(b.xp, b.span));
  setText(root.find(ACTIVITIES.level), b.maxed ? loc.t("PASSPORT_SEASON_XP_PROGRESS_LEVEL_MAX") : loc.t("PASSPORT_SEASON_XP_PROGRESS_LEVEL", b.tier));
  const color = d.gold ? GOLD_FILL : FREE_FILL;
  fillOf(root.find(ACTIVITIES.fill), b.fill, color);
  fillOf(root.find(ACTIVITIES.preview), b.fill, darker(color));
  const reward = root.find(ACTIVITIES.reward);
  setActive(reward, !!d.next && setTexture(reward, icons.get(d.next.icon)));
  setText(root.find(ACTIVITIES.rewardAmount), d.next ? grouped(d.next.count) : "");
  setText(root.find(ACTIVITIES.countdownPrefix), loc.t(d.nextWeek === null ? "PASSPORT_SEASON_COUNTDOWN_END_OF_SEASON" : "PASSPORT_SEASON_COUNTDOWN_NEXT_WEEK"));
  setCountdown(view, d, loc);
}

/** The quests tab's countdown: to the next quest week, else to the season's end (ticks alone). */
export function setCountdown(view: UiTree, d: Pick<ActivitiesData, "nextWeek" | "season" | "now">, loc: Pick<Loc, "t">): void {
  setText(view.root.find(ACTIVITIES.countdown), formatTimeLeft((d.nextWeek ?? d.season.end) - d.now, loc));
}

/** "November 14 - November 28": the season's first and last day in the player's own time zone (`timeZone`: tests). */
export function seasonDates(season: Season, loc: Pick<Loc, "t">, timeZone?: string): string {
  const day = (t: number) => new Date(t * 1000).toLocaleDateString("en-US", { month: "long", day: "numeric", ...(timeZone ? { timeZone } : {}) });
  return loc.t("PASSPORT_SEASON_PREVIEW_DATE_RANGE", day(season.begin), day(season.end));
}

/** Fills the upgrade preview for the Gold pass (`platinum` false) or the Platinum one. */
export function applyUpgradeBindings(view: UiTree, season: Season, platinum: boolean, playerLevel: number, gd: Gamedata, icons: ReadonlyMap<string, ImageRef>, loc: Loc): void {
  const root = view.root;
  setText(root.find(UPGRADE.name), loc.t(season.nameKey));
  setText(root.find(UPGRADE.description), loc.t(season.descriptionKey));
  setText(root.find(UPGRADE.dates), seasonDates(season, loc));
  const cta = platinum ? season.platinumCallToAction : season.callToAction;
  const preview = root.find(UPGRADE.preview);
  showTexture(preview, icons.get(cta?.bgImageAsset || season.previewImage));
  if (cta?.descriptionOverrideKey) setText(root.find(UPGRADE.description), loc.t(cta.descriptionOverrideKey));
  setTexture(root.find(UPGRADE.icon), icons.get(itemIcon(gd, platinum ? season.platinumItem : season.passportItem)));
  const short = platinum && playerLevel < season.platinumLevel;
  const req = root.find(UPGRADE.requirement);
  setActive(req, short);
  setText(req, loc.t("PASSPORT_SEASON_PLATINUM_LEVEL_REQUIREMENT", season.platinumLevel));
  setActive(root.find(UPGRADE.buy), !short);
  const template = root.find(UPGRADE.template);
  root.find(UPGRADE.offers).children = (cta?.offers ?? []).map((o) => {
    const offer = template.clone();
    setActive(offer, true);
    setText(offer.find(OFFER.label), loc.t(o.locKey));
    OFFER.images.forEach((p, i) => {
      const img = offer.find(p);
      const asset = o.imageAssets[i];
      setActive(img, !!asset && setTexture(img, icons.get(asset)));
    });
    return offer;
  });
}

/** the images the upgrade preview draws */
export const upgradeIcons = (season: Season): string[] =>
  [season.callToAction, season.platinumCallToAction].flatMap((c) => (c ? [c.bgImageAsset, ...c.offers.flatMap((o) => o.imageAssets)] : [])).filter((s) => s);

/** What the tier-reached popup shows. */
export interface LevelUpData {
  season: Season;
  level: number;
  /** a pass bought later paid the tiers already reached */
  backfill: boolean;
  gold: boolean;
  platinum: boolean;
  playerLevel: number;
  received: Reward[];
  missedGold: Reward[] | null;
  missedPlatinum: Reward[] | null;
}

export function applyLevelUpBindings(view: UiTree, d: LevelUpData, gd: Gamedata, icons: ReadonlyMap<string, ImageRef>, loc: Loc): void {
  const root = view.root;
  hide(root, LEVEL_UP_HIDDEN);
  const goldIcon = icons.get(itemIcon(gd, d.season.passportItem));
  const platIcon = icons.get(itemIcon(gd, d.season.platinumItem));
  for (const p of [LEVEL_UP.goldIcon, LEVEL_UP.goldReceived, LEVEL_UP.missedGoldIcon]) setTexture(root.find(p), goldIcon);
  for (const p of [LEVEL_UP.platinumIcon, LEVEL_UP.platinumReceived, LEVEL_UP.missedPlatinumIcon]) setTexture(root.find(p), platIcon);
  setActive(root.find(LEVEL_UP.freeIcon), !d.platinum && !d.gold);
  setActive(root.find(LEVEL_UP.goldReceived), !d.platinum && d.gold);
  setActive(root.find(LEVEL_UP.platinumReceived), d.platinum);
  setText(root.find(LEVEL_UP.level), loc.t("PASSPORT_SEASON_XP_PROGRESS_LEVEL", d.level));
  setText(root.find(LEVEL_UP.title), loc.t(d.backfill ? "PASSPORT_SEASON_LEVEL_UP_BACKFILL_PREMIUM" : "PASSPORT_SEASON_LEVEL_UP_TITLE"));
  const plat = root.find(LEVEL_UP.platinum);
  const reached = d.playerLevel >= d.season.platinumLevel;
  setInteractable(plat, reached);
  if (!reached) setText(root.find(LEVEL_UP.platinumText), loc.t("PASSPORT_SEASON_PLATINUM_LEVEL_REQUIREMENT", d.season.platinumLevel));
  setActive(root.find(LEVEL_UP.missedGold), !!d.missedGold);
  setActive(root.find(LEVEL_UP.gold), !!d.missedGold);
  setActive(root.find(LEVEL_UP.missedPlatinum), !!d.missedPlatinum);
  setActive(plat, !!d.missedPlatinum);
  bindRewardList(view, LEVEL_UP.rewards, d.received, icons);
  bindRewardList(view, LEVEL_UP.missedGoldList, d.missedGold ?? [], icons);
  bindRewardList(view, LEVEL_UP.missedPlatinumList, d.missedPlatinum ?? [], icons);
}

/** What a tier's rewards popup shows. */
export interface MultiData {
  rewards: Reward[];
  selected: number;
  name: string;
  description: string;
  owned: bigint;
  /** BUY the tier (the tier is the next one, buyable, its track usable); null: not offered */
  buy: { cost: number; icon: string; confirming: boolean } | null;
  /** why the tier cannot be bought here (a loc key), or null */
  cannot: string | null;
}

export function applyMultiBindings(view: UiTree, d: MultiData, icons: ReadonlyMap<string, ImageRef>, loc: Loc): void {
  const root = view.root;
  bindRewardList(view, MULTI.list, d.rewards, icons);
  setActive(root.find(MULTI.selection), false); // the selection frame follows the list's own layout, not placed here
  const sel = d.rewards[d.selected];
  setText(root.find(MULTI.name), d.name);
  setText(root.find(MULTI.description), d.description);
  setText(root.find(MULTI.owned), grouped(d.owned));
  showTexture(root.find(MULTI.icon), sel ? icons.get(sel.icon) : undefined);
  setActive(root.find(MULTI.gear), false);
  setActive(root.find(MULTI.canBuy), !!d.buy);
  if (d.buy) bindCost(root.find(MULTI.buyButton), d.buy.cost, icons.get(d.buy.icon), d.buy.confirming, loc);
  setActive(root.find(MULTI.cannotBuy), !!d.cannot);
  if (d.cannot) setText(root.find(MULTI.cannotBuyText), loc.t(d.cannot));
}

/** What the passholder views show, read back for tests and the end-to-end hook. */
export function levelsTexts(view: UiTree): { tier: string; current: boolean; xp: string | null; tracks: Record<Track, { counts: string[]; locked: boolean; claimed: boolean }> }[] {
  return view.root.find(LEVELS.content).children.map((col) => ({
    tier: textOf(col.find(COLUMN.level)),
    current: col.find(COLUMN.buy).active,
    xp: col.find(COLUMN.xp).active ? textOf(col.find(COLUMN.xp)) : null,
    tracks: Object.fromEntries(
      TRACKS.map((t) => [
        t,
        {
          counts: col.find(TRACK[t].items).children.filter((c) => c.active).map((c) => textOf(c.find("Label"))),
          locked: col.find(TRACK[t].locked).active,
          claimed: col.find(TRACK[t].claimed).active,
        },
      ]),
    ) as Record<Track, { counts: string[]; locked: boolean; claimed: boolean }>,
  }));
}

export function activitiesTexts(view: UiTree): { rows: { title: string; progress: string; done: boolean; locked: boolean; badge: boolean }[]; rewards: string[]; buttons: string[]; tier: string; xp: string } {
  const root = view.root;
  return {
    rows: root.find(ACTIVITIES.content).children.map((r) => ({
      title: textOf(r.find(QUEST.title)),
      progress: textOf(r.find(QUEST.progress)),
      done: r.find(QUEST.check).active,
      locked: r.find(QUEST.lock).active,
      badge: badgeLit(r.find(QUEST.badge)),
    })),
    rewards: root.find(ACTIVITIES.rewards).active ? rewardTexts(view, ACTIVITIES.rewards) : [],
    buttons: (["claim", "go"] as const).filter((b) => root.find(ACTIVITIES[b]).active),
    tier: textOf(root.find(ACTIVITIES.level)),
    xp: textOf(root.find(ACTIVITIES.amountLabel)),
  };
}

export function tabTexts(view: UiTree): { season: string; timer: string; gold: boolean; platinum: boolean; badge: boolean } {
  const root = view.root;
  return {
    season: textOf(root.find(TAB.seasonName)),
    timer: textOf(root.find(TAB.timer)),
    gold: root.find(TAB.gold).active,
    platinum: root.find(TAB.platinum).active,
    badge: badgeLit(root.find(TAB.activitiesBadge)),
  };
}
