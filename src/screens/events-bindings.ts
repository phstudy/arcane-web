// The event view (ui_view_eventview): one view for the summoner challenges and the limited time events, showing one of
// its three lists at a time (event groups, the events of a group, the tiers of an event) and, with the tiers, the
// gutter below them (panel toggles, the event's attempts and refresh). Paths start below the view's root and were read
// from the v29 prefab (the opt-in real views test applies them).
import { isInteractable, setInteractable } from "./button-state";
import { featureId, featureUnlocked } from "../content/lockable-features";
import { INSTANT_FEATURE } from "./instant-battle";
import { bindTimerLook, type TimerPhase } from "./event-timer";
import { setBadgeContext } from "../badges/apply";
import type { BadgeContext } from "../badges/rules";
import type { Gamedata } from "../content/gamedata";
import type { Loc } from "../content/loc";
import type { Color, Event, EventGroup, Player } from "../gen/serverproto_pb";
import { formatTimeLeft } from "../ui/time-format";
import { setActive, setText, textOf, type ImageRef, type Rgba, type UiNode, type UiTree } from "../ui/tree";
import { hide, listItemIn, showTexture, type Hidden } from "./bind";
import {
  ChestState,
  chestState,
  eventStars,
  isActive,
  progressOf,
  statusGutter,
  statusOf,
  tierPasses,
  tierRows,
  tierState,
  type EventKind,
  type GroupModel,
  type StatusGutter,
  type TowerMapEntry,
  type TierState,
} from "./events-data";
import { abbreviated } from "../ui/number-format";
import { nodeDetailsData, type RewardItem } from "./node-details-bindings";
import { markReward, REWARD, REWARD_HIDDEN, showGearMark } from "./reward-items";

export const EVENT_VIEW = "ui_view_eventview";
/** the gamedata tables the event screens read (the tiers' restrictions as the squad select checks them) */
export const EVENT_TABLES = ["battleRestriction", "unit", "unitCategory", "spell", "inventoryItem", "constants", "campaign", "campaignGroup"];

const O = "Overlay Canvas";
export const EV = {
  title: `${O}/Title Label`,
  noEvents: `${O}/No Events Label`,
  groupsCanvas: `${O}/Event Group Scroll Canvas`,
  groups: `${O}/Event Group Scroll Canvas/Scroll View`,
  groupsContent: `${O}/Event Group Scroll Canvas/Scroll View/Viewport/Content`,
  eventsCanvas: `${O}/Event Scroll Canvas`,
  events: `${O}/Event Scroll Canvas/Scroll View`,
  eventsContent: `${O}/Event Scroll Canvas/Scroll View/Viewport/Content`,
  instantWinAll: `${O}/Event Scroll Canvas/Instant Win All Root`,
  instantWinAllButton: `${O}/Event Scroll Canvas/Instant Win All Root/Instant Win All`,
  instantWinAllText: `${O}/Event Scroll Canvas/Instant Win All Root/Instant Win All/Text`,
  tiersCanvas: `${O}/Event Tier Scroll Canvas`,
  tiers: `${O}/Event Tier Scroll Canvas/Scroll View`,
  tiersContent: `${O}/Event Tier Scroll Canvas/Scroll View/Viewport/Content`,
  gutter: `${O}/Event Tier Gutter`,
  toggles: `${O}/Event Tier Gutter/Panel Toggles`,
  status: `${O}/Event Tier Gutter/Event Status`,
  refreshLabel: `${O}/Event Tier Gutter/Event Status/Refresh Container/Refresh Timer/Battle Refresh Label`,
  refreshTimer: `${O}/Event Tier Gutter/Event Status/Refresh Container/Refresh Timer/Battle Refresh Timer`,
  refreshButton: `${O}/Event Tier Gutter/Event Status/Refresh Container/Refresh Button`,
  refreshCost: `${O}/Event Tier Gutter/Event Status/Refresh Container/Refresh Button/Cost Text`,
  remaining: `${O}/Event Tier Gutter/Event Status/Timers and counters/Battles Remaining`,
  remainingCount: `${O}/Event Tier Gutter/Event Status/Timers and counters/Battles Remaining/Battles Remaining Count`,
  cooldown: `${O}/Event Tier Gutter/Event Status/Timers and counters/Battle Cooldown`,
  cooldownTimer: `${O}/Event Tier Gutter/Event Status/Timers and counters/Battle Cooldown/Battle Cooldown Timer`,
  bottom: `${O}/Bottom Buttons`,
  /** the club support button (an extra attempt from the club; club-support.ts binds it) */
  clubSupport: `${O}/Event Tier Gutter/ClubSupportRequestButton`,
} as const;

export const EVENT_VIEW_HIDDEN: readonly Hidden[] = [
  { path: `${O}/Fullscreen Input Catcher`, why: "the original turns it on only to block input during its animations" },
  { path: `${O}/Bottom Buttons/Store Deep Link`, why: "the event store tab is not wired (F3)" },
  { path: `${O}/Bottom Buttons/Shipment widget`, why: "shipments (exchange) are not wired" },
  { path: `${O}/Bottom Buttons/Milestone Rewards`, why: "milestone rewards belong to tower events (F5)" },
];

/** below each group list item */
export const GROUP = {
  image: "Image",
  timer: "Event Ui Timer",
  timerPrefix: "Event Ui Timer/Timer Labels Container/Time Label Prefix",
  timerText: "Event Ui Timer/Timer Labels Container/Time Label",
  name: "Right Container/Name",
  description: "Right Container/Description",
  enter: "Right Container/Enter Button",
  enterText: "Right Container/Enter Button/Text",
  normal: "Right Container/Normal Layout",
  showcase: "Right Container/Normal Layout/Showcase Items",
  activation: "Activation Panel",
  activationTap: "Activation Panel/TAP TO ENTER",
  activationNew: "Activation Panel/New Event text",
  locked: "LockedPanel",
  badge: "Right Container/Enter Button/Badge",
} as const;
export const GROUP_HIDDEN: readonly Hidden[] = [
  { path: "Right Container/Challenge Layout", why: "leaderboard challenges are another feature (F16)" },
  { path: "Right Container/LimitedTimeArena Layout", why: "summoner showdowns are another feature (F12)" },
  { path: "Right Container/Normal Layout/FinishedEventGroupContainer", why: "a finished group's banner needs every event done; not read yet" },
  { path: GROUP.locked, why: "shown below the group's unlock level; the server serves only unlocked groups" },
];

/** below each event list item */
export const EVENT = {
  image: "RawImage",
  book: "BG",
  name: "Name",
  description: "Description",
  preview: "Preview Text",
  inactive: "Inactive",
  locked: "Locked Container",
  timer: "Event Ui Timer",
  timerPrefix: "Event Ui Timer/Timer Labels Container/Time Label Prefix",
  timerText: "Event Ui Timer/Timer Labels Container/Time Label",
  progress: "Progress Parent",
  progressFill: "Progress Parent/Progress Center",
  starCount: "Progress Parent/Star Layout/star count",
  showcase: "Showcase Items",
  enter: "Enter Button",
  badge: "Badge",
} as const;
export const EVENT_HIDDEN: readonly Hidden[] = [
  { path: "Banner Container", why: "banner events are not served" },
  { path: "Battles Remaining", why: "when the card shows its attempts is not read yet; the tier gutter shows them" },
  { path: "Cooldown Parent", why: "when the card shows its cooldown is not read yet; the tier gutter shows it" },
  { path: "Deep Link Button", why: "deep links from event cards are not wired" },
  { path: "FinishedEventContainer", why: "a finished lifetime event's banner; not served yet" },
  { path: "TowerAutoComplete", why: "tower events are F5" },
];

/** below each tier list item */
const TC = "Tier Container";
export const TIER = {
  container: TC,
  name: `${TC}/Tier Name`,
  stars: [`${TC}/Completion Stars/Completion Star 1`, `${TC}/Completion Stars/Completion Star 2`, `${TC}/Completion Stars/Completion Star 3`],
  info: `${TC}/Info`,
  description: `${TC}/Info/Restriction Text Scroll View/Viewport/Description Area/Description`,
  recommended: `${TC}/Info/Restriction Text Scroll View/Viewport/Description Area/Recommended Label`,
  descriptionArea: `${TC}/Info/Restriction Text Scroll View/Viewport/Description Area`,
  units: `${TC}/Units`,
  spells: `${TC}/Spells`,
  rewards: `${TC}/Rewards`,
  rewardsList: `${TC}/Rewards/Rewards Scroll Canvas/Scroll View`,
  rewardsContent: `${TC}/Rewards/Rewards Scroll Canvas/Scroll View/Viewport/Content`,
  buttons: `${TC}/Bottom Container/Button Container`,
  instant: `${TC}/Bottom Container/Button Container/Instant Battle Button`,
  battle: `${TC}/Bottom Container/Button Container/Enter Battle Button`,
  battleText: `${TC}/Bottom Container/Button Container/Enter Battle Button/Text`,
  battleCost: `${TC}/Bottom Container/Button Container/Enter Battle Button/Cost Text`,
  instantCost: `${TC}/Bottom Container/Button Container/Instant Battle Button/Cost Text`,
  instantLock: `${TC}/Bottom Container/Button Container/Instant Battle Button/Instant Battle Lock`,
  lockedText: `${TC}/Bottom Container/Locked Text`,
  lifetimeComplete: `${TC}/Bottom Container/Lifetime Progress Complete Label`,
  inactive: `${TC}/Bottom Container/Event Inactive Container`,
  inactivePreview: `${TC}/Bottom Container/Event Inactive Container/Preview Text (1)`,
  inactiveTimer: `${TC}/Bottom Container/Event Inactive Container/Available In Timer (1)`,
  notMet: `${TC}/Bottom Container/Restrictions Not Met Overlay`,
  lock: `${TC}/Bottom Container/Lock`,
  chest: "Chest Container",
  chestName: "Chest Container/Chest Name",
  chestLocked: "Chest Container/Chest Locked",
  chestClaimable: "Chest Container/Chest Claimable",
  chestOpen: "Chest Container/Chest Claimable/Open Button",
  chestOpenText: "Chest Container/Chest Claimable/Open Button/Text",
  chestClaimed: "Chest Container/Chest Claimed",
} as const;
/** the restriction rows of the info panel: filled from the battle restriction in the original; not wired yet */
const RESTRICTION_ROWS = ["Requirements Header", "Full Squad", "Required Units", "Required Unit Filter", "Excluded Units", "Allowed Unit Categories", "Rarity", "Unit Level", "Gear Tier", "Required Spells", "Required Spell Filter", "Allowed Spell Categories", "Spell Level"];

/** the tier panels, as the gutter's toggles name them */
export type Panel = "Rewards" | "Info" | "Units" | "Spells";
export const PANELS: readonly Panel[] = ["Rewards", "Info", "Units", "Spells"];

// ---- data ----------------------------------------------------------------------------------------------------------

export interface Timer {
  prefix: string;
  text: string;
  /** counting to the start (preview) or to the end (active), and the minutes left: the plate's look */
  phase: TimerPhase;
  minutes: number;
}

export interface GroupCard {
  /** what the card's red dot counts (the badge model): the group, or the contest */
  badge: BadgeContext;
  name: string;
  description: string;
  image: string;
  timer: Timer | null;
  enter: string;
  /** item icons the group shows off */
  showcase: string[];
  /** "NEW EVENT! TAP TO REVEAL" until the player opens the group once */
  fresh: boolean;
}

export interface EventCard {
  /** what the card's red dot counts (the badge model): the event */
  badge: BadgeContext;
  name: string;
  description: string;
  image: string;
  active: boolean;
  /** the book's colour (the event's unlocked / locked colour) */
  bookColor: Rgba | null;
  preview: string | null;
  timer: Timer | null;
  stars: { text: string; fill: number } | null;
  showcase: { icon: string; available: string | null }[];
}

export type TierCard =
  | {
      kind: "tier";
      name: string;
      state: TierState;
      lockedText: string;
      preview: string;
      startsIn: string;
      description: string;
      recommended: string;
      rewards: RewardItem[];
      cost: { icon: string; count: string } | null;
      /** the auto-win feature is open (else AUTO WIN's lock shows) */
      instantUnlocked: boolean;
    }
  | { kind: "chest"; name: string; state: ChestState; claim: string };

const colorOf = (c: Color | undefined): Rgba | null => (c ? [c.r / 255, c.g / 255, c.b / 255, c.a] : null);
const iconOf = (gd: Gamedata, itemId: bigint): string => String(gd.byId("inventoryItem").get(Number(itemId))?.icon ?? "");

function timerOf(begin: number, end: number, now: number, loc: Loc): Timer | null {
  if (now < begin) return { prefix: loc.t("EVENT_GROUP_STARTS_IN"), text: formatTimeLeft(begin - now, loc), phase: "preview", minutes: (begin - now) / 60 };
  if (end && now < end) return { prefix: loc.t("EVENT_GROUP_ENDS_IN"), text: formatTimeLeft(end - now, loc), phase: "active", minutes: (end - now) / 60 };
  return null;
}

export function groupCards(models: readonly GroupModel[], gd: Gamedata, loc: Loc, now: number): GroupCard[] {
  return models.map((m) => {
    if (m.contest) {
      const d = m.contest;
      return {
        name: loc.t(d.nameKey),
        description: loc.t(d.portalDescription || d.shortInfoKey),
        image: d.portalImage || d.eventVisualAsset || d.visualAsset,
        timer: timerOf(Number(d.startTime), Number(d.endTime), now, loc),
        enter: loc.t("EVENT_GROUP_ENTER"),
        showcase: d.showcasePrizes.map((i) => iconOf(gd, i.id)),
        fresh: false,
        badge: { id: d.definitionId },
      };
    }
    const g = m.group as EventGroup;
    const windows = [...m.events, ...(m.towers ?? []).map((t) => t.event)];
    const begin = Math.min(...windows.map((e) => Number(e.beginTimestamp)));
    const end = Math.max(...windows.map((e) => Number(e.endTimestamp)));
    return {
      name: loc.t(g.name),
      description: loc.t(g.description),
      image: g.image,
      timer: g.disableTimer ? null : timerOf(begin, end, now, loc),
      enter: loc.t("EVENT_GROUP_ENTER"),
      showcase: g.showcaseItems.map((id) => iconOf(gd, id)),
      fresh: !g.hasPlayerActivated,
      badge: { id: g.contentId },
    };
  });
}

export function eventCards(events: readonly Event[], player: Player, gd: Gamedata, loc: Loc, now: number): EventCard[] {
  return events.map((e) => {
    const active = isActive(e, now);
    const stars = eventStars(player, e);
    const status = statusOf(player, e.contentId);
    return {
      badge: { id: e.contentId },
      name: loc.t(e.name),
      description: e.description ? loc.t(e.description) : "",
      image: e.image,
      active,
      bookColor: colorOf(active ? e.unlockedColor : e.lockedColor),
      preview: !active && e.previewText.trim() ? loc.t(e.previewText) : null,
      timer: timerOf(Number(e.beginTimestamp), Number(e.endTimestamp), now, loc),
      stars: e.lifetimeProgressEvent ? null : { text: `${stars.earned} / ${stars.max}`, fill: stars.max ? stars.earned / stars.max : 0 },
      showcase: e.showcaseItems.map((id) => {
        const kept = (status?.persistentRewards ?? []).filter((p) => p.itemId === id);
        const left = kept.reduce((n, p) => n + (p.goal - p.rewardCount), 0n);
        return {
          icon: iconOf(gd, id),
          available: kept.length ? (left > 0n ? loc.t("ITEM_REWARD_PERSISTENT_AVAILABLE", abbreviated(left)) : loc.t("ITEM_REWARD_PERSISTENT_COMPLETED")) : null,
        };
      }),
    };
  });
}

/**
 * A group's tower event maps as event cards: the map's name, description, image and showcase items, the tower event's
 * colours and window; a tower has no stars.
 */
export function towerCards(towers: readonly TowerMapEntry[], gd: Gamedata, loc: Loc, now: number): EventCard[] {
  return towers.map(({ event: t, map }) => {
    const begin = Number(t.beginTimestamp);
    const end = Number(t.endTimestamp);
    const active = now >= begin && (end === 0 || now < end);
    return {
      badge: { id: t.contentId }, // a tower map is no scheduled event: its dot counts none
      name: loc.t(map.name),
      description: map.description ? loc.t(map.description) : "",
      image: map.image,
      active,
      bookColor: colorOf(active ? t.unlockedColor : t.lockedColor),
      preview: !active && map.previewText.trim() ? loc.t(map.previewText) : null,
      timer: timerOf(begin, end, now, loc),
      stars: null,
      showcase: map.showcaseItems.map((id) => ({ icon: iconOf(gd, id), available: null })),
    };
  });
}

export function tierCards(e: Event, kind: EventKind, player: Player, gd: Gamedata, loc: Loc, now: number): TierCard[] {
  const status = statusOf(player, e.contentId);
  return tierRows(e).map((row): TierCard => {
    const t = row.tier;
    const id = { eventContentId: e.contentId, tierIndex: t.id?.tierIndex ?? 0n };
    const progress = progressOf(player, id);
    if (row.kind === "chest") return { kind: "chest", name: loc.t(t.rewardChest?.name ?? ""), state: chestState(progress), claim: loc.t("EVENT_TIER_CHEST_CLAIM_BUTTON") };
    const node = t.battleNode;
    const state = tierState(e, t, progress, status, tierPasses(gd, player, t), now);
    const costId = node?.entryCostId ?? 0n;
    const costIcon = costId ? iconOf(gd, costId) : "";
    return {
      kind: "tier",
      name: loc.t(node?.name ?? ""),
      state,
      lockedText: state.locked.key ? loc.t(state.locked.key) : "",
      preview: loc.t(kind === "daily" ? "CHALLENGE_COMINGSOON_PREVIEW" : "EVENT_COMINGSOON_PREVIEW"),
      startsIn: formatTimeLeft(Number(e.beginTimestamp) - now, loc),
      description: node?.description ? loc.t(node.description) : "",
      recommended: node?.recommendedDescription ? loc.t(node.recommendedDescription) : "",
      rewards: node ? nodeDetailsData(node, gd).rewards : [],
      cost: costIcon && node?.entryCostCount ? { icon: costIcon, count: abbreviated(node.entryCostCount) } : null,
      instantUnlocked: featureUnlocked(player, featureId(INSTANT_FEATURE)),
    };
  });
}

/** The icons the cards draw, to locate before binding. */
export function cardIcons(groups: readonly GroupCard[], events: readonly EventCard[], tiers: readonly TierCard[], gutterIcon = ""): string[] {
  return [
    ...groups.flatMap((g) => [g.image, ...g.showcase]),
    ...events.flatMap((e) => [e.image, ...e.showcase.map((s) => s.icon)]),
    ...tiers.flatMap((t) => (t.kind === "tier" ? [...t.rewards.flatMap((r) => (r.wideIcon ? [r.icon, r.wideIcon] : [r.icon])), ...(t.cost ? [t.cost.icon] : [])] : [])),
    ...(gutterIcon ? [gutterIcon] : []),
  ].filter((s) => s.includes("/"));
}

// ---- binding -------------------------------------------------------------------------------------------------------

export type Level = "groups" | "events" | "tiers";

export interface EventViewData {
  title: string;
  level: Level;
  groups: GroupCard[];
  events: EventCard[];
  tiers: TierCard[];
  panel: Panel;
  gutter: (StatusGutter & { refreshText: string; refreshLabel: string; cooldownText: string; refreshCost: string; refreshIcon: string }) | null;
  noEvents: boolean;
  /** the first-time reward marker ("1ST") */
  firstTime: string;
  /** AUTO WIN ALL (the daily events' list, the auto-win feature open): its label and whether it can be pressed; null: hidden */
  instantWinAll: { label: string; enabled: boolean } | null;
}

function setTimer(item: UiNode, paths: { timer: string; timerPrefix: string; timerText: string }, t: Timer | null): void {
  setActive(item.find(paths.timer), !!t);
  if (!t) return;
  setText(item.find(paths.timerPrefix), t.prefix);
  setText(item.find(paths.timerText), t.text);
  bindTimerLook(item.find(paths.timer), t.phase, t.minutes);
}

function setShowcase(row: UiNode, icons: readonly { icon: string; available: string | null }[], images: ReadonlyMap<string, ImageRef>): void {
  row.children.forEach((slot, i) => {
    const s = icons[i];
    setActive(slot, !!s);
    if (!s) return;
    showTexture(slot.find("Image"), images.get(s.icon));
    const label = slot.children.find((c) => c.name.startsWith("Persistent Reward Available Label"));
    if (label) {
      setActive(label, !!s.available);
      if (s.available) setText(label, s.available);
    }
  });
}

function setColor(node: UiNode, c: Rgba | null): void {
  const img = node.component("Image") ?? node.component("RawImage");
  if (img && c) img.color = c;
}

/** the list item a nested scroll view names (its own prefab) */
function nestedListItem(view: UiTree, scroll: UiNode): UiNode | undefined {
  const key = scroll.components.find((c) => c.prefabRefs?._listItem)?.prefabRefs?._listItem;
  return key ? view.prefabs[key] : undefined;
}

const WIDE_REWARD = `${TC}/Rewards/Single Reward Wide Container`;
/** the wide reward item: its icon is the icon widget itself */
export const WIDE_ITEM = { icon: "Icon", label: "Label" } as const;
/** the wide reward item's markers, as for a listed reward (REWARD_HIDDEN) */
export const WIDE_REWARD_HIDDEN: readonly Hidden[] = [
  { path: "Alert Background", why: "the alert (\"CONVERTED\") marks items converted on grant, not a preview" },
  { path: "Exclusive Container", why: "the first-time banner: a lone wide reward shows none" },
];

/**
 * A tier's POSSIBLE REWARDS: a single reward whose item has a wide icon shows alone, wide (the wide container's item,
 * with the wide icon), in place of the list; otherwise the list holds one item per reward (icon, count, 1ST).
 */
export function bindTierRewards(view: UiTree, item: UiNode, rewards: readonly RewardItem[], icons: ReadonlyMap<string, ImageRef>, firstTime: string): void {
  const list = item.find(TIER.rewardsList);
  const wide = rewards.length === 1 && rewards[0]!.wideIcon ? rewards[0]! : null;
  setActive(item.find(WIDE_REWARD), wide !== null);
  setActive(list, wide === null);
  if (wide) {
    const it = item.find(`${WIDE_REWARD}/InventoryItemListItem`);
    hide(it, WIDE_REWARD_HIDDEN);
    setActive(it.find(REWARD.chance), wide.chance);
    showGearMark(it, wide.itemId);
    showTexture(it.find(WIDE_ITEM.icon), icons.get(wide.wideIcon));
    setText(it.find(WIDE_ITEM.label), wide.count);
    markReward(it, wide);
    item.find(TIER.rewardsContent).children = [];
    return;
  }
  const proto = nestedListItem(view, list) ?? item.find(`${WIDE_REWARD}/InventoryItemListItem`);
  item.find(TIER.rewardsContent).children = rewards.map((r) => {
    const it = proto.clone();
    setActive(it, true);
    hide(it, REWARD_HIDDEN);
    showTexture(it.find(REWARD.icon), icons.get(r.icon));
    setText(it.find(REWARD.label), r.count);
    setActive(it.find(REWARD.firstTime), r.firstTime);
    setText(it.find(REWARD.firstTimeLabel), firstTime);
    setActive(it.find(REWARD.vip), r.vip);
    setActive(it.find(REWARD.chance), r.chance);
    showGearMark(it, r.itemId);
    markReward(it, r);
    return it;
  });
}

function bindTier(view: UiTree, item: UiNode, t: Extract<TierCard, { kind: "tier" }>, panel: Panel, icons: ReadonlyMap<string, ImageRef>, firstTime: string): void {
  setActive(item.find(TIER.chest), false);
  setActive(item.find(TIER.container), true);
  setText(item.find(TIER.name), t.name);
  const comp = item.components.find((c) => c.type === "EventTierListItem");
  const filled = comp?.spriteRefs?._filledStar;
  const empty = comp?.spriteRefs?._emptyStar;
  TIER.stars.forEach((p, i) => {
    const img = item.find(p).component("Image");
    if (!img) return;
    const on = i < t.state.stars;
    const s = on ? filled : empty;
    if (s) img.sprite = s;
    const c = comp?.colorRefs?.[on ? "_filledStarColor" : "_emptyStarColor"];
    if (c) img.color = c;
  });
  // panels: one at a time
  for (const p of PANELS) setActive(item.find(`${TC}/${p}`), p === panel);
  const area = item.find(TIER.descriptionArea);
  for (const c of area.children) if (RESTRICTION_ROWS.includes(c.name)) setActive(c, false);
  setActive(item.find(TIER.description), !!t.description);
  setText(item.find(TIER.description), t.description);
  setActive(item.find(TIER.recommended), !!t.recommended);
  setText(item.find(TIER.recommended), t.recommended);
  bindTierRewards(view, item, t.rewards, icons, firstTime);
  const s = t.state;
  setActive(item.find(TIER.inactive), s.inactive);
  setText(item.find(TIER.inactivePreview), t.preview);
  setText(item.find(TIER.inactiveTimer), t.startsIn);
  setActive(item.find(TIER.lockedText), s.locked.shown);
  setText(item.find(TIER.lockedText), t.lockedText);
  setActive(item.find(TIER.lock), s.lock);
  setActive(item.find(TIER.notMet), s.restrictionsNotMet);
  setActive(item.find(TIER.buttons), s.buttons);
  setActive(item.find(TIER.lifetimeComplete), s.lifetimeComplete);
  setActive(item.find(TIER.instant), s.instant.shown);
  setInteractable(item.find(TIER.instant), s.instant.usable);
  setActive(item.find(TIER.instantLock), !t.instantUnlocked);
  setInteractable(item.find(TIER.battle), s.blocked === null);
  for (const path of [TIER.battleCost, TIER.instantCost]) {
    const cost = item.find(path);
    setActive(cost, !!t.cost);
    if (t.cost) {
      setText(cost, t.cost.count);
      showTexture(cost.find("Cost Image"), icons.get(t.cost.icon));
    }
  }
}

function bindChest(item: UiNode, c: Extract<TierCard, { kind: "chest" }>): void {
  setActive(item.find(TIER.container), false);
  setActive(item.find(TIER.chest), true);
  setText(item.find(TIER.chestName), c.name);
  setActive(item.find(TIER.chestLocked), c.state === ChestState.Locked);
  setActive(item.find(TIER.chestClaimable), c.state === ChestState.Claimable);
  setActive(item.find(TIER.chestClaimed), c.state === ChestState.Claimed);
  setText(item.find(TIER.chestOpenText), c.claim);
}

export function applyEventViewBindings(view: UiTree, d: EventViewData, icons: ReadonlyMap<string, ImageRef>): void {
  const root = view.root;
  hide(root, EVENT_VIEW_HIDDEN);
  setText(root.find(EV.title), d.title);
  setActive(root.find(EV.noEvents), d.noEvents);
  setActive(root.find(EV.groupsCanvas), d.level === "groups");
  setActive(root.find(EV.eventsCanvas), d.level === "events");
  setActive(root.find(EV.tiersCanvas), d.level === "tiers");
  setActive(root.find(EV.gutter), d.level === "tiers");
  setActive(root.find(EV.instantWinAll), d.instantWinAll !== null);
  if (d.instantWinAll) {
    setText(root.find(EV.instantWinAllText), d.instantWinAll.label);
    setInteractable(root.find(EV.instantWinAllButton), d.instantWinAll.enabled);
  }

  const group = listItemIn(view, EV.groups);
  root.find(EV.groupsContent).children = d.level !== "groups" ? [] : d.groups.map((g) => {
    const it = group.clone();
    setActive(it, true);
    hide(it, GROUP_HIDDEN);
    setBadgeContext(it.find(GROUP.badge), g.badge);
    showTexture(it.find(GROUP.image), icons.get(g.image));
    setTimer(it, GROUP, g.timer);
    setText(it.find(GROUP.name), g.name);
    setText(it.find(GROUP.description), g.description);
    setText(it.find(GROUP.enterText), g.enter);
    setActive(it.find(GROUP.normal), true);
    setShowcase(it.find(GROUP.showcase), g.showcase.map((icon) => ({ icon, available: null })), icons);
    setActive(it.find(GROUP.activation), g.fresh);
    return it;
  });

  const event = listItemIn(view, EV.events);
  root.find(EV.eventsContent).children = d.level !== "events" ? [] : d.events.map((e) => {
    const it = event.clone();
    setActive(it, true);
    hide(it, EVENT_HIDDEN);
    setBadgeContext(it.find(EVENT.badge), e.badge);
    showTexture(it.find(EVENT.image), icons.get(e.image));
    // the image is tinted with the item's locked colour while the event is not active
    const locked = it.components.find((c) => c.type === "EventListItem")?.colorRefs?._lockedImageColor;
    const image = it.find(EVENT.image).component("RawImage");
    if (image) image.color = !e.active && locked ? [...locked] : [1, 1, 1, 1];
    setColor(it.find(EVENT.book), e.bookColor);
    setText(it.find(EVENT.name), e.name);
    setActive(it.find(EVENT.description), !!e.description);
    setText(it.find(EVENT.description), e.description);
    setActive(it.find(EVENT.preview), !!e.preview);
    if (e.preview) setText(it.find(EVENT.preview), e.preview);
    setActive(it.find(EVENT.inactive), !e.active);
    setActive(it.find(EVENT.locked), false);
    setTimer(it, EVENT, e.timer);
    setActive(it.find(EVENT.progress), !!e.stars);
    if (e.stars) {
      setText(it.find(EVENT.starCount), e.stars.text);
      const fill = it.find(EVENT.progressFill).component("Image");
      if (fill) fill.fillAmount = e.stars.fill;
    }
    setShowcase(it.find(EVENT.showcase), e.showcase, icons);
    return it;
  });

  const tier = listItemIn(view, EV.tiers);
  root.find(EV.tiersContent).children = d.level !== "tiers" ? [] : d.tiers.map((t) => {
    const it = tier.clone();
    setActive(it, true);
    if (t.kind === "tier") bindTier(view, it, t, d.panel, icons, d.firstTime);
    else bindChest(it, t);
    return it;
  });

  for (const p of PANELS) setActive(root.find(`${EV.toggles}/${p}/Toggle On`), p === d.panel);
  const g = d.gutter;
  setActive(root.find(EV.status), !!g?.shown);
  if (g?.shown) {
    setText(root.find(EV.refreshLabel), g.refreshLabel);
    setText(root.find(EV.refreshTimer), g.refreshText);
    setActive(root.find(EV.remaining), g.completed !== null);
    if (g.completed !== null) setText(root.find(EV.remainingCount), g.completed);
    setActive(root.find(EV.cooldown), g.cooldownUntil !== null);
    setText(root.find(EV.cooldownTimer), g.cooldownText);
    setActive(root.find(EV.refreshButton), !!g.refresh);
    if (g.refresh) {
      setText(root.find(EV.refreshCost), g.refreshCost);
      showTexture(root.find(`${EV.refreshCost}/Cost Image`), icons.get(g.refreshIcon));
    }
  }
}

/** The gutter's texts for the selected event. */
export function gutterData(e: Event, player: Player, gd: Gamedata, loc: Loc, now: number): EventViewData["gutter"] & object {
  const g = statusGutter(e, statusOf(player, e.contentId), now);
  return {
    ...g,
    refreshLabel: loc.t(g.refreshKey),
    refreshText: formatTimeLeft(g.refreshAt - now, loc),
    cooldownText: g.cooldownUntil !== null ? formatTimeLeft(g.cooldownUntil - now, loc) : "",
    refreshCost: g.refresh ? abbreviated(g.refresh.count) : "",
    refreshIcon: g.refresh ? iconOf(gd, g.refresh.itemId) : "",
  };
}

/** the filled stars a tier item shows */
function starsShown(item: UiNode): number {
  const filled = item.components.find((c) => c.type === "EventTierListItem")?.spriteRefs?._filledStar;
  return TIER.stars.filter((p) => {
    const sp = item.find(p).component("Image")?.sprite;
    return !!filled && !!sp && sp.bundle === filled.bundle && sp.pathId === filled.pathId;
  }).length;
}

/** What the view shows, read back (tests and the end-to-end hook). */
export function eventViewTexts(view: UiTree): {
  title: string;
  groups: string[];
  events: { name: string; stars: string }[];
  /** `instant`: AUTO WIN shown (null), or whether it can be pressed */
  tiers: { name: string; stars: number; battle: boolean; locked: string; chest?: string; instant?: boolean | null }[];
  completed: string | null;
  /** AUTO WIN ALL: hidden (null), or whether it can be pressed */
  instantWinAll: boolean | null;
} {
  const root = view.root;
  const on = (n: UiNode) => n.active;
  return {
    title: textOf(root.find(EV.title)),
    groups: root.find(EV.groupsContent).children.map((i) => textOf(i.find(GROUP.name))),
    events: root.find(EV.eventsContent).children.map((i) => ({ name: textOf(i.find(EVENT.name)), stars: i.find(EVENT.progress).active ? textOf(i.find(EVENT.starCount)) : "" })),
    tiers: root.find(EV.tiersContent).children.map((i) =>
      i.find(TIER.chest).active
        ? {
            name: textOf(i.find(TIER.chestName)),
            stars: 0,
            battle: false,
            locked: "",
            chest: on(i.find(TIER.chestClaimed)) ? "claimed" : on(i.find(TIER.chestClaimable)) ? "claimable" : "locked",
          }
        : {
            name: textOf(i.find(TIER.name)),
            stars: starsShown(i),
            battle: i.find(TIER.buttons).active,
            locked: i.find(TIER.lockedText).active ? textOf(i.find(TIER.lockedText)) : "",
            instant: i.find(TIER.instant).active ? isInteractable(i.find(TIER.instant)) : null,
          },
    ),
    completed: root.find(EV.status).active && root.find(EV.remaining).active ? textOf(root.find(EV.remainingCount)) : null,
    instantWinAll: root.find(EV.instantWinAll).active && root.find(EV.eventsCanvas).active ? isInteractable(root.find(EV.instantWinAllButton)) : null,
  };
}
