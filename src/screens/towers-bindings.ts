// What the tower screens show, bound onto the original views: the tower select (ui_view_towerselectview: a card per
// map), the tower view (ui_view_towerview: title, RESTART and its timer, the chest, NEXT TOWER, milestones, AUTO
// COMPLETE, and a banner per floor placed on the scene's floor markers) and the milestone rewards
// (ui_view_eventmilestonerewardview). Paths start below each view's root and were read from the v29 prefabs (the
// opt-in real render applies them).
import type { Gamedata } from "../content/gamedata";
import type { Loc } from "../content/loc";
import type { EventMilestoneReward, EventMilestoneRewardTable } from "../gen/serverproto_pb";
import { formatTimeLeft } from "../ui/time-format";
import { setActive, setText, textOf, type ImageRef, type UiNode, type UiTree } from "../ui/tree";
import { listItemIn, showTexture } from "./bind";
import { abbreviated } from "../ui/number-format";
import { bindReward, type Reward } from "./reward-items";
import type { FloorBanner, SelectCard, TowerViewState } from "./towers-data";

export const SELECT_VIEW = "ui_view_towerselectview";
export const TOWER_VIEW = "ui_view_towerview";
export const MILESTONE_VIEW = "ui_view_eventmilestonerewardview";

/** the floor details' instant battle button (on the node details view) */
export const DETAILS_SIM = "Overlay Canvas/Details Root/Container/Button Container/CostButton";

// ---- tower select ------------------------------------------------------------------------------------------------

const SO = "Overlay Canvas";
export const SELECT = {
  title: `${SO}/Title`,
  list: `${SO}/Scroll View Canvas/Scroll View`,
  content: `${SO}/Scroll View Canvas/Scroll View/Viewport/Content`,
} as const;
/** below each tower card */
export const CARD = {
  image: "Image",
  badge: "Badge",
  name: "Name Label",
  progress: "Progress Label",
  description: "Description Label",
  showcase: "Showcase Items",
  locked: "Locked",
  completed: "Completed",
} as const;

export function applySelectBindings(view: UiTree, cards: readonly SelectCard[], loc: Loc, icons: ReadonlyMap<string, ImageRef>, gd: Gamedata): void {
  const proto = listItemIn(view, SELECT.list);
  const items = gd.byId("inventoryItem");
  view.root.find(SELECT.content).children = cards.map((c) => {
    const item = proto.clone();
    setActive(item, true);
    setText(item.find(CARD.name), loc.t(c.nameKey));
    setText(item.find(CARD.description), loc.t(c.descKey));
    showTexture(item.find(CARD.image), icons.get(c.image));
    setActive(item.find(CARD.locked), c.locked);
    setActive(item.find(CARD.completed), c.completed);
    setActive(item.find(CARD.badge), c.badge);
    setActive(item.find(CARD.progress), c.progress !== null);
    if (c.progress) setText(item.find(CARD.progress), loc.t("TOWER_SELECT_PROGRESS", c.progress[0], c.progress[1]));
    item.find(CARD.showcase).children.forEach((frame, i) => {
      const id = c.showcase[i];
      setActive(frame, id !== undefined);
      if (id !== undefined) showTexture(frame.find("Showcase Item"), icons.get(String(items.get(Number(id))?.icon ?? "")));
    });
    return item;
  });
}

/** The icons the tower select draws, to locate before binding. */
export function selectIcons(cards: readonly SelectCard[], gd: Gamedata): string[] {
  const items = gd.byId("inventoryItem");
  return cards.flatMap((c) => [c.image, ...c.showcase.map((id) => String(items.get(Number(id))?.icon ?? ""))]).filter((s) => s.includes("/"));
}

export function selectTexts(view: UiTree): { names: string[]; progress: (string | null)[]; locked: boolean[] } {
  const items = view.root.find(SELECT.content).children;
  return {
    names: items.map((i) => textOf(i.find(CARD.name))),
    progress: items.map((i) => (i.find(CARD.progress).active ? textOf(i.find(CARD.progress)) : null)),
    locked: items.map((i) => i.find(CARD.locked).active),
  };
}

// ---- tower view --------------------------------------------------------------------------------------------------

const TO = "Overlay Canvas";
export const TOWER = {
  overlay: TO,
  /** the floor banner archetype (one copy per floor, placed on the floor's marker) */
  floor: `${TO}/Tower Node Widget`,
  title: `${TO}/Title`,
  refreshTimer: `${TO}/Refresh Timer Label`,
  refreshTimerPrefix: `${TO}/Refresh Timer Label/Refresh Label`,
  refresh: `${TO}/Refresh Button`,
  refreshText: `${TO}/Refresh Button/Text`,
  refreshIndicator: `${TO}/Refresh Button/Refresh Available Indicator`,
  shipments: `${TO}/Shipments Button`,
  vip: `${TO}/Vip Container`,
  vipText: `${TO}/Vip Container/TowerAutoWin Button/Auto Win Text`,
  milestone: `${TO}/Milestone Reward`,
  milestoneBadge: `${TO}/Milestone Reward/Badge`,
  info: `${TO}/Info`,
  chest: `${TO}/Open Chest Button`,
  checkpointInfo: `${TO}/Checkpoint Info`,
  next: `${TO}/Next Tower Button`,
  autoComplete: `${TO}/TowerEventAutoCompleteButton`,
  autoCompleteCost: `${TO}/TowerEventAutoCompleteButton/cost`,
  autoCompleteCostImage: `${TO}/TowerEventAutoCompleteButton/Cost Image`,
  autoCompleteLock: `${TO}/TowerEventAutoCompleteButton/autoCompleteIcon`,
  introCatcher: "Intro Anim Full Screen Click Catcher Canvas",
} as const;
/** the floor banner's parts */
export const FLOOR = {
  banner: "Banner Button",
  bannerLock: "Banner Lock",
  checkpoint: "Checkpoint",
  boss: "Boss Button",
  bossLock: "Boss Lock",
  bossCheckpoint: "Boss Checkpoint",
  label: "Index Label",
  completed: "Completed Icon",
  simmable: "Simmable Icon",
} as const;

export interface TowerViewData {
  state: TowerViewState;
  banners: FloorBanner[];
  /** each floor's banner position on the overlay canvas (its units, from its top left), null: off screen */
  at: ({ x: number; y: number } | null)[];
  refreshText: string;
  /** the VIP auto win (standard tower): null hidden; else whether the player is a VIP (AUTO COMPLETE) or not (JOIN NOW) */
  vip: { member: boolean } | null;
  autoCompleteIcon: string;
  /** the tower shows its exchange */
  shipments: boolean;
}

function setButtonEnabled(node: UiNode, on: boolean): void {
  const img = node.component("Image");
  if (img) img.color = [img.color[0], img.color[1], img.color[2], on ? 1 : 0.5];
}

export function applyTowerViewBindings(view: UiTree, d: TowerViewData, loc: Loc, icons: ReadonlyMap<string, ImageRef>): void {
  const root = view.root;
  const s = d.state;
  setText(root.find(TOWER.title), loc.t(s.titleKey));
  setActive(root.find(TOWER.milestone), s.milestoneTable !== 0n);
  setActive(root.find(TOWER.refreshTimer), s.refresh.timerAt !== null);
  // the timer's prefix keeps the view's own text; a tap on RESTART while it runs says why (TOWER_REFRESH_INACTIVE)
  if (s.refresh.timerAt !== null) setText(root.find(TOWER.refreshTimer), d.refreshText);
  setActive(root.find(TOWER.refresh), true);
  setButtonEnabled(root.find(TOWER.refresh), s.refresh.available);
  setActive(root.find(TOWER.refreshIndicator), s.refresh.indicator);
  setActive(root.find(TOWER.shipments), d.shipments);
  setActive(root.find(TOWER.vip), d.vip !== null);
  if (d.vip) setText(root.find(TOWER.vipText), loc.t(d.vip.member ? "TOWER_AUTO_WIN_BUTTON" : "VIP_SUBSCRIPTION_GET"));
  setActive(root.find(TOWER.chest), s.chestClaimable);
  setActive(root.find(TOWER.checkpointInfo), false); // its info alert belongs to the VIP auto win
  setActive(root.find(TOWER.next), s.nextTower);
  setActive(root.find(TOWER.autoComplete), s.autoComplete.shown);
  if (s.autoComplete.shown) {
    setText(root.find(TOWER.autoCompleteCost), abbreviated(s.autoComplete.cost));
    showTexture(root.find(TOWER.autoCompleteCostImage), icons.get(d.autoCompleteIcon));
    setActive(root.find(TOWER.autoCompleteLock), false); // feature locks are not evaluated
    setButtonEnabled(root.find(TOWER.autoComplete), s.autoComplete.usable);
  }
  setActive(root.find(TOWER.introCatcher), false);

  // the floor banners: the archetype stays hidden, a copy per floor stands on its marker
  const overlay = root.find(TOWER.overlay);
  const archetype = root.find(TOWER.floor);
  const widget = archetype.components.find((c) => c.type === "TowerNodeWidget");
  setActive(archetype, false);
  overlay.children = overlay.children.filter((c) => !c.name.startsWith("Floor "));
  const floors = d.banners.map((b, i) => {
    const w = archetype.clone();
    w.name = `Floor ${i + 1}`;
    const at = d.at[i];
    setActive(w, !!at);
    if (at && w.rect) w.rect = { ...w.rect, anchorMin: { x: 0, y: 1 }, anchorMax: { x: 0, y: 1 }, anchoredPosition: { x: at.x, y: -at.y } };
    setText(w.find(FLOOR.label), b.label);
    setActive(w.find(FLOOR.completed), b.completed);
    setActive(w.find(FLOOR.simmable), b.simmable);
    setActive(w.find(FLOOR.banner), !b.boss);
    setActive(w.find(FLOOR.bannerLock), !b.boss && b.locked);
    setActive(w.find(FLOOR.checkpoint), !b.boss && b.checkpoint);
    setActive(w.find(FLOOR.boss), b.boss);
    setActive(w.find(FLOOR.bossLock), b.boss && b.locked);
    setActive(w.find(FLOOR.bossCheckpoint), b.boss && b.checkpoint);
    const button = w.find(b.boss ? FLOOR.boss : FLOOR.banner).component("Image");
    const sprite = widget?.spriteRefs?.[`${b.boss ? "_bossBanner" : "_normalBanner"}.${b.selected ? "SelectedSprite" : "UnselectedSprite"}`];
    if (button && sprite) button.sprite = sprite;
    return w;
  });
  // under the buttons and the title: the banners stand in the world
  overlay.children = [...floors, ...overlay.children];
}

/** the floor banners the bound view holds, floor 1 first */
export const floorNodes = (view: UiTree): UiNode[] => view.root.find(TOWER.overlay).children.filter((c) => c.name.startsWith("Floor "));

export function towerViewTexts(view: UiTree): { title: string; floors: { label: string; locked: boolean; completed: boolean; shown: boolean }[]; chest: boolean; next: boolean; refresh: string | null } {
  const root = view.root;
  return {
    title: textOf(root.find(TOWER.title)),
    floors: floorNodes(view).map((f) => ({
      label: textOf(f.find(FLOOR.label)),
      locked: f.find(FLOOR.bannerLock).active || f.find(FLOOR.bossLock).active,
      completed: f.find(FLOOR.completed).active || f.find(FLOOR.simmable).active,
      shown: f.active,
    })),
    chest: root.find(TOWER.chest).active,
    next: root.find(TOWER.next).active,
    refresh: root.find(TOWER.refreshTimer).active ? textOf(root.find(TOWER.refreshTimer)) : null,
  };
}

// ---- milestone rewards -------------------------------------------------------------------------------------------

const MO = "Overlay Canvas";
export const MILESTONE = {
  title: `${MO}/Title`,
  description: `${MO}/Description`,
  timer: `${MO}/Timer Labels`,
  timerPrefix: `${MO}/Timer Labels/Timer Prefix`,
  timerText: `${MO}/Timer Labels/Timer`,
  tabs: `${MO}/Tabs`,
  personal: `${MO}/Personal Rewards`,
  list: `${MO}/Personal Rewards/Scroll View Canvas/Scroll View`,
  content: `${MO}/Personal Rewards/Scroll View Canvas/Scroll View/Viewport/Content`,
  pointIcon: `${MO}/Personal Rewards/Point Icon`,
  club: `${MO}/Club Rewards`,
  info: `${MO}/Info button`,
  /** the list item kept in the view (the reward list's item) */
  item: `${MO}/EventMilestoneRewardListItem`,
} as const;
/** below each milestone */
export const MILESTONE_ITEM = {
  background: "Background Image",
  rewards: "Scroll View Canvas/Scroll View",
  fill: "Progress/Progress Fill",
  level: "Progress/Level Label",
  claim: "Progress/Claim Button",
  claimText: "Progress/Claim Button/Text",
  claimed: "Progress/Claimed",
  vfx: "Progress/vfx_ui_flash_blue_small_01",
} as const;

/** One milestone as its list item shows it. */
export interface MilestoneRow {
  id: bigint;
  required: bigint;
  claimed: boolean;
  claimable: boolean;
  /** 0..1 */
  fill: number;
  background: string;
  rewards: Reward[];
}

/**
 * The personal milestones with the player's points: claimable once the points reach a milestone, the bar filled from
 * the milestone before it to this one (full once claimed).
 */
export function milestoneRows(table: EventMilestoneRewardTable, points: bigint, rewardsOf: (r: EventMilestoneReward) => Reward[]): MilestoneRow[] {
  return table.personalRewards.map((r, i) => {
    const prev = i > 0 ? table.personalRewards[i - 1]!.requiredValue : 0n;
    const fill = r.claimed ? 1 : points < prev ? 0 : Math.min(1, Number(points - prev) / Math.max(1, Number(r.requiredValue - prev)));
    return { id: r.id, required: r.requiredValue, claimed: r.claimed, claimable: !r.claimed && r.requiredValue <= points, fill, background: r.backgroundImage, rewards: rewardsOf(r) };
  });
}

/** The first milestone not claimed yet (the list scrolls to it); the last when all are. */
export const firstUnclaimed = (rows: readonly MilestoneRow[]): number => {
  const i = rows.findIndex((r) => !r.claimed);
  return i < 0 ? Math.max(0, rows.length - 1) : i;
};

export interface MilestoneViewData {
  nameKey: string;
  descKey: string;
  /** "ENDS IN …", or null: no timer */
  timer: string | null;
  pointIcon: string;
  rows: MilestoneRow[];
}

export function applyMilestoneBindings(view: UiTree, d: MilestoneViewData, loc: Loc, icons: ReadonlyMap<string, ImageRef>): void {
  const root = view.root;
  setText(root.find(MILESTONE.title), loc.t(d.nameKey));
  setText(root.find(MILESTONE.description), loc.t(d.descKey));
  setActive(root.find(MILESTONE.tabs), false); // a tower's milestones are personal only (tabs show with club rewards)
  setActive(root.find(MILESTONE.club), false);
  setActive(root.find(MILESTONE.personal), true);
  setActive(root.find(MILESTONE.timer), d.timer !== null);
  if (d.timer !== null) {
    setText(root.find(MILESTONE.timerPrefix), loc.t("EVENT_MILESTONE_REWARD_TIMER_PREFIX"));
    setText(root.find(MILESTONE.timerText), d.timer);
  }
  showTexture(root.find(MILESTONE.pointIcon), icons.get(d.pointIcon));
  // the list item is kept in the view itself (beside the lists), hidden
  const kept = root.find(MILESTONE.item);
  const proto = kept.clone();
  setActive(kept, false);
  root.find(MILESTONE.content).children = d.rows.map((r) => {
    const item = proto.clone();
    setActive(item, true);
    setActive(item.find(MILESTONE_ITEM.vfx), false);
    setActive(item.find(MILESTONE_ITEM.claimed), r.claimed);
    setActive(item.find(MILESTONE_ITEM.claim), r.claimable);
    setText(item.find(MILESTONE_ITEM.claimText), loc.t("EVENT_MILESTONE_REWARD_CLAIM"));
    setActive(item.find(MILESTONE_ITEM.level), !r.claimed);
    setText(item.find(MILESTONE_ITEM.level), abbreviated(r.required));
    const bg = item.find(MILESTONE_ITEM.background);
    setActive(bg, !!r.background);
    if (r.background) showTexture(bg, icons.get(r.background));
    const fill = item.find(MILESTONE_ITEM.fill).component("Image");
    if (fill) fill.fillAmount = r.fill;
    const scroll = item.find(MILESTONE_ITEM.rewards);
    const key = scroll.components.find((c) => c.prefabRefs?._listItem)?.prefabRefs?._listItem;
    const rewardProto = key ? view.prefabs[key] : undefined;
    const content = scroll.find("Viewport/Content");
    content.children = rewardProto
      ? r.rewards.map((rw) => {
          const ri = rewardProto.clone();
          bindReward(ri, rw, icons);
          return ri;
        })
      : [];
    return item;
  });
}

/** The icons the milestone view draws, to locate before binding. */
export const milestoneIcons = (d: MilestoneViewData): string[] => [d.pointIcon, ...d.rows.flatMap((r) => [r.background, ...r.rewards.map((x) => x.icon)])].filter((s) => s.includes("/"));

export function milestoneTexts(view: UiTree): { title: string; rows: { level: string; claimable: boolean; claimed: boolean }[] } {
  return {
    title: textOf(view.root.find(MILESTONE.title)),
    rows: view.root.find(MILESTONE.content).children.map((i) => ({
      level: textOf(i.find(MILESTONE_ITEM.level)),
      claimable: i.find(MILESTONE_ITEM.claim).active,
      claimed: i.find(MILESTONE_ITEM.claimed).active,
    })),
  };
}

/** "ENDS IN 2D 3H" style text for the milestone timer, null once ended or without an end. */
export function milestoneTimer(expiration: bigint, now: number, loc: Loc): string | null {
  const at = Number(expiration);
  return at && now < at ? formatTimeLeft(at - now, loc) : null;
}
