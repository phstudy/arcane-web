// The event screens: the summoner challenges (home Challenges) and the limited time events (home Event), both on the
// event view (events-bindings.ts) under the currency header. The limited time events open on their groups (a group
// not opened before is revealed once: activate_event_group); the summoner challenges, one group, open on their events.
// A tap on an event shows its tiers with the gutter (panel toggles, attempts, refresh). BATTLE on a tier opens the
// squad select for it (events-data.ts eventTarget: event_battle_start through the remote battle route), and the battle
// ends with event_battle_end, back on the tiers; a BATTLE the tier does not allow says why. A won tier's reward chest
// is claimed once (claim_event_reward_chest) and opens in the pack opening; a locked one shows what it may hold
// (rewards-preview.ts). REFRESH buys the attempts back once (refresh_battle_limit). The header's back goes up one list
// (tiers → events → groups), then back; its home button goes home. The view follows the player
// (the server's event pushes, a claim, a battle's end).
import { answerPointAt, nameView } from "./guide-targets";
import { rewardDetailsTaps } from "./reward-details";
import { refuse } from "./refusal";
import { energyShort, headerEnergyTaps } from "./header-energy";
import { SupportWidget } from "./club-support";
import { ConfirmDialog } from "./confirm-dialog";
import { clubScreen } from "./club-hub";
import { create } from "@bufbuild/protobuf";
import type { Screen, Session } from "../app";
import type { Assets } from "../content/assets";
import type { Gamedata } from "../content/gamedata";
import type { Loc } from "../content/loc";
import {
  ActivateEventGroupRequestSchema,
  ActivateEventGroupResponseSchema,
  GetEventStatusRequestSchema,
  GetEventStatusResponseSchema,
  InstantBattleAllDailyEventsRequestSchema,
  InstantBattleAllDailyEventsResponseSchema,
  ClaimEventRewardChestRequestSchema,
  ClaimEventRewardChestResponseSchema,
  ClubSupportRequestType,
  GetDailyEventsRequestSchema,
  GetDailyEventsResponseSchema,
  RefreshEventBattleLimitRequestSchema,
  RefreshEventBattleLimitResponseSchema,
  type Event,
  type EventTier,
  type Player,
  type InventoryDelta,
  type TowerStatus,
} from "../gen/serverproto_pb";
import { HorizontalScroll } from "../ui/scroll";
import { refNode, setActive, type ImageRef, type UiTree } from "../ui/tree";
import { locateIcons } from "./bind";
import {
  applyEventViewBindings,
  cardIcons,
  EV,
  EVENT,
  EVENT_TABLES,
  EVENT_VIEW,
  eventCards,
  eventViewTexts,
  GROUP,
  groupCards,
  towerCards,
  gutterData,
  PANELS,
  TIER,
  tierCards,
  type Level,
  type Panel,
} from "./events-bindings";
import { contestId } from "./leaderboard-data";
import { leaderboardScreen } from "./leaderboard";
import { RewardsPreviewPopup } from "./rewards-preview";
import { SettledRewardsPopup } from "./milestone-popups";
import { fetchScheduledEvents } from "./scheduled-events";
import { packOpeningScreen } from "./pack-opening";
import { ChestState, chestState, contestGroups, expiredStatusIds, instantWinAllEnabled, STATUS_UPDATING_KEY, earnedAllPersistentRewards, eventGroups, eventTarget, instantTierTap, progressOf, statusOf, tierPasses, tierRows, tierState, type EventKind, type GroupModel, type TowerMapEntry } from "./events-data";
import { eventInstant, eventInstantBattle, InstantBattlePopup } from "./instant-battle-popup";
import { InstantRewardsPopup } from "./instant-battle-rewards";
import { INSTANT_FEATURE } from "./instant-battle";
import { isVip } from "./unit-upgrades";
import { vipStoreItem } from "./saved-squads";
import { featureId, featureUnlocked, lockedMessageKey } from "../content/lockable-features";
import { plainText } from "./squad-bindings";
import { levelUpScreen } from "./level-up";
import { celebrateTrophies } from "./trophy-celebration";
import { canPlayEventMap } from "./towers-data";
import { towerEventScreen } from "./towers";
import { formatTimeLeft } from "../ui/time-format";
import { applyHudBindings, HUD_BACK, HUD_HOME, HUD_VIEW, refreshHudCounts } from "./home-bindings";
import { hudFor } from "./hud-config";
import { keepingContent, type Nav, type ScreenFactory } from "./nav";
import { claimOnce } from "./reward-claims";
import { squadScreen } from "./squad-select";
import { fetchMissingImages } from "./view-parts";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";
import { setEventInputs } from "../badges/feeds";
import { LIGHT_SCRIM, read, sendOnce } from "../server-requests";
import type { Tween } from "../motion/tween";
import { motion } from "../motion/clock";
import { EVENT_GROUP_SCROLL_S, scrollToIndex } from "../motion/recipes";
import { serverNow } from "../net/server-clock";

declare global {
  interface Window {
    /** what the event screen shows, on pages opened with ?e2e (read by the end-to-end test) */
    __arcaneEvents?: ReturnType<typeof eventViewTexts> & { level: Level; panel: Panel; notice: string; preview: ReturnType<RewardsPreviewPopup["texts"]>; settled: ReturnType<SettledRewardsPopup["texts"]> };
  }
}

export interface EventScene extends Scene {
  /** drawn in order: the event view, the header */
  trees: [view: UiTree, hud: UiTree];
  gd: Gamedata;
  groups: GroupModel[];
  icons: Map<string, ImageRef>;
  /** the tower event maps' statuses (whether a map can be played) */
  towerStatuses?: TowerStatus[];
  /** milestone rewards the server settled with the events (shown once, in the settled rewards popup) */
  settled?: InventoryDelta | null;
}

export interface EventOptions {
  /** how often the listed events' statuses are checked for a reset battle limit (ms; default one second) */
  tickMs?: number;
  load?: (session: Session, kind: EventKind, now: number) => Promise<EventScene>;
  /** the time in epoch seconds (the server's event times are epoch seconds) */
  now?: () => number;
  /** the squad select BATTLE opens for a tier */
  squad?: (e: Event, tier: EventTier) => ScreenFactory;
  /** the tower a tower event map's card opens */
  tower?: (towerId: bigint, mapId: bigint) => ScreenFactory;
  /** where to open (the place the player left for a battle): the list, group, event and panel */
  at?: Omit<EventViewState, "kind">;
  /**
   * what a deep link names: an event (by its content id: its tiers open, on their info panel) or an event group (its
   * events); one not listed now opens the list as usual
   */
  link?: { eventId: bigint } | { groupId: bigint };
}

async function loadForSession(session: Session, kind: EventKind, now: number): Promise<EventScene> {
  const fetchEvents = async () => {
    if (kind === "daily") {
      const r = await read(session, "get_daily_events", create(GetDailyEventsRequestSchema, {}), GetDailyEventsResponseSchema, LIGHT_SCRIM);
      return eventGroups("daily", r.dailyEvents, now);
    }
    const { res: r, settled: s } = await fetchScheduledEvents(session, LIGHT_SCRIM);
    settled = s;
    towerStatuses = r.towerEventStatuses;
    setEventInputs(session, { ...r, contests: r.lcDefinitions }); // the event badges
    return [...eventGroups("scheduled", r.scheduledEvents, now, r.eventGroups, r.towerEvents), ...contestGroups(r.lcDefinitions)];
  };
  let towerStatuses: TowerStatus[] = [];
  let settled: InventoryDelta | null = null;
  const [gd, player, groups] = await Promise.all([session.gamedata(...EVENT_TABLES), session.player(), fetchEvents()]);
  const scene = await loadEventScene(session.assets, gd, player, groups);
  scene.towerStatuses = towerStatuses;
  scene.settled = settled;
  return scene;
}

/** what the event view shows: which screen, which list, the group and event chosen, the tier panel */
export interface EventViewState {
  kind: EventKind;
  level: Level;
  group: number;
  eventId: bigint;
  panel: Panel;
}

/** Binds the event view and the header to the state and the player; fetches the icons and images it newly draws. */
export async function bindEventScene(assets: Pick<Assets, "named" | "image">, loc: Loc, scene: EventScene, st: EventViewState, player: Player, t: number, screen: { play(t: Tween): Tween }): Promise<void> {
  const m = scene.groups[st.group];
  const groups = st.level === "groups" ? groupCards(scene.groups, scene.gd, loc, t) : [];
  const events = st.level === "events" ? [...eventCards(m?.events ?? [], player, scene.gd, loc, t), ...towerCards(m?.towers ?? [], scene.gd, loc, t)] : [];
  const e = m?.events.find((x) => x.contentId === st.eventId);
  const tiers = st.level === "tiers" && e ? tierCards(e, st.kind, player, scene.gd, loc, t) : [];
  const gutter = st.level === "tiers" && e ? gutterData(e, player, scene.gd, loc, t) : null;
  const wanted = cardIcons(groups, events, tiers, gutter?.refreshIcon).filter((i) => !scene.icons.has(i));
  if (wanted.length) for (const [k, v] of await locateIcons(assets, wanted)) scene.icons.set(k, v);
  // AUTO WIN ALL: the daily events' list, once auto wins are open
  const instantWinAll = st.kind === "daily" && featureUnlocked(player, featureId(INSTANT_FEATURE)) ? { label: loc.t("EVENT_AUTO_WIN_ALL"), enabled: instantWinAllEnabled(scene.groups, player, isVip(player, t)) } : null;
  applyEventViewBindings(scene.trees[0], { title: loc.t(TITLE_KEYS[st.kind]), level: st.level, groups, events, tiers, panel: st.panel, gutter, noEvents: scene.groups.length === 0, firstTime: loc.t("ITEM_REWARD_FIRST_TIME"), instantWinAll }, scene.icons);
  refreshHudCounts(scene.trees[1], player, screen);
  await fetchMissingImages(assets, scene, [scene.trees[0]]);
}

/** The event scene: the view and the header (bound to the player), the events in their groups. */
export async function loadEventScene(assets: Pick<Assets, "prefab" | "image" | "named">, gd: Gamedata, player: Player, groups: GroupModel[]): Promise<EventScene> {
  const [view, hud, header] = await Promise.all([assets.prefab(EVENT_VIEW), assets.prefab(HUD_VIEW), hudFor(assets, gd, player, "events")]);
  applyHudBindings(hud, player, header);
  return { trees: [view, hud], images: await sceneImages(assets, [hud]), gd, groups, icons: new Map() };
}

/** "SUMMONER CHALLENGES" or "EVENTS": the view's title */
const TITLE_KEYS: Record<EventKind, string> = { daily: "DAILY_EVENT_HUD_TITLE", scheduled: "SCHEDULED_EVENT_HUD_TITLE" };

/** Where a deep link's event or event group opens (null: not among the groups listed now). */
/**
 * Where a deep link opens, as the original's events screen places it: an event's group is found by the event; a group
 * that needs activating (not activated by the player and its earliest event begun) is only scrolled to on the list,
 * any other opens: its tiers of that event on the info panel. A group's link opens its events. Null: not listed now.
 */
export function linkedPlace(groups: readonly GroupModel[], link: NonNullable<EventOptions["link"]>, now: number): (Omit<EventViewState, "kind"> & { scrollToGroup?: true }) | null {
  if ("eventId" in link) {
    const g = groups.findIndex((m) => m.events.some((e) => e.contentId === link.eventId));
    if (g < 0) return null;
    if (needsActivation(groups[g]!, now)) return { level: "groups", group: g, eventId: 0n, panel: "Info", scrollToGroup: true };
    return { level: "tiers", group: g, eventId: link.eventId, panel: "Info" };
  }
  const g = groups.findIndex((m) => m.group?.contentId === link.groupId);
  return g < 0 ? null : { level: "events", group: g, eventId: 0n, panel: "Info" };
}

/** a group that needs activating: not activated by the player, and its earliest event has begun */
function needsActivation(m: GroupModel, now: number): boolean {
  if (!m.group || m.group.hasPlayerActivated || !m.events.length) return false;
  const earliest = m.events.reduce((a, e) => Math.min(a, Number(e.beginTimestamp)), Infinity);
  return now >= earliest;
}

export function eventScreen(nav: Nav, kind: EventKind, options: EventOptions = {}): Screen {
  const session = nav.session;
  const load = options.load ?? loadForSession;
  const now = options.now ?? serverNow;
  const tower = options.tower ?? ((towerId: bigint, mapId: bigint) => towerEventScreen({ towerId, mapId }));
  const squad = options.squad ?? ((e: Event, tier: EventTier) => keepingContent((n: Nav) => squadScreen(n, () => eventTarget(e, tier))));
  const view = new ViewCanvas<EventScene>("events", "events");
  rewardDetailsTaps(nav, view); // a reward list's item opens its details
  let disposed = false;
  /** a locked chest's possible rewards */
  const preview = new RewardsPreviewPopup(session, {
    get scene() {
      return view.scene;
    },
    invalidate: () => {
      view.invalidate();
      publish();
    },
    hitsIn: (i, x, y) => view.hitsIn(i, x, y),
  });
  let level: Level = options.at?.level ?? "groups";
  let group = options.at?.group ?? 0;
  let eventId = options.at?.eventId ?? 0n;
  let panel: Panel = options.at?.panel ?? "Rewards";
  let notice = "";
  const scrolls = new Map<Level, HorizontalScroll>();

  const groupModel = (scene: EventScene) => scene.groups[group];
  const selected = (scene: EventScene): Event | undefined => groupModel(scene)?.events.find((e) => e.contentId === eventId);

  const say = (text: string) => {
    notice = text;
    if (text) refuse(nav.session.assets, view, text, "default");
    publish();
  };
  /** a battle the tier refuses: the plain alert (the published notice says it too) */
  const refused = (text: string) => {
    notice = text;
    refuse(session.assets, view, text, "default");
    publish();
  };
  const publish = () => {
    const scene = view.scene;
    if (scene && exposeForTests()) window.__arcaneEvents = { ...eventViewTexts(scene.trees[0]), level, panel, notice, preview: preview.texts(), settled: settledPopup.texts() };
  };
  /** the milestone rewards the server settled, once, over the events (its items open their details) */
  const settledPopup = new SettledRewardsPopup(nav, {
    get scene() {
      return view.scene;
    },
    invalidate: () => {
      view.invalidate();
      publish();
    },
    hitsIn: (i, x, y) => view.hitsIn(i, x, y),
  });

  // the selected event's club support button (scheduled events, no attempt left): an answered request gives one attempt
  const confirm = new ConfirmDialog(session.assets, session.loc, {
    get scene() {
      return view.scene;
    },
    invalidate: () => view.invalidate(),
    hitsIn: (i, x, y) => view.hitsIn(i, x, y),
  });
  const support = new SupportWidget(session, ClubSupportRequestType.CLUB_SUPPORT_REQUEST_SCHEDULED_EVENT_ATTEMPT, () => view.scene?.trees[0].root.find(EV.clubSupport) ?? null, {
    invalidate: () => view.invalidate(),
    refuse: (t) => refuse(session.assets, view, t, "default"),
    offerClubs: (t, b) => void confirm.ask({ text: t, button: b }, () => nav.push((n) => clubScreen(n))).catch((e: unknown) => nav.log(e)),
    claim: async () => {
      const e = view.scene && selected(view.scene);
      if (!e) return;
      const got = await sendOnce(session, `event refresh ${e.contentId}`, LIGHT_SCRIM, async (send) => {
        const res = await send.call("refresh_battle_limit", create(RefreshEventBattleLimitRequestSchema, { eventContentId: e.contentId, useFreeClubSupport: true }), RefreshEventBattleLimitResponseSchema);
        await session.applyPlayer({ ...(res.inventoryDelta ? { delta: res.inventoryDelta } : {}), ...(res.status ? { eventStatuses: [res.status] } : {}) });
      });
      if (got === "busy") throw new Error("the attempt is already being claimed");
    },
    log: (e) => nav.log(e),
  });
  let supportLoaded = false;
  /** shows the club support button on the selected event's tiers when it has no attempt left (a scheduled event) */
  const bindSupport = async (scene: EventScene, player: Player) => {
    const e = level === "tiers" ? selected(scene) : undefined;
    const shown = kind === "scheduled" && !!e && statusOf(player, e.contentId)?.battlesRemaining === 0n;
    setActive(scene.trees[0].root.find(EV.clubSupport), shown);
    if (!shown) return;
    if (supportLoaded) return support.bind();
    supportLoaded = true;
    await support.load();
  };

  /** binds the view to the shown list and the player, fetches what it newly draws, draws */
  let binding = Promise.resolve();
  const bind = () => {
    binding = binding.then(async () => {
      const scene = view.scene;
      if (!scene || disposed) return;
      const player = await session.player();
      await bindEventScene(session.assets, session.loc, scene, { kind, level, group, eventId, panel }, player, now(), view);
      if (disposed) return;
      await bindSupport(scene, player);
      view.draw();
      publish();
    }).catch((e: unknown) => {
      nav.log(e);
    });
    return binding;
  };

  const show = (next: Level) => {
    level = next;
    scrolls.get(next)?.to(0);
    void bind();
  };

  const failed = (e: unknown) => {
    nav.log(e);
  };

  const openGroup = async (scene: EventScene, i: number) => {
    const m = scene.groups[i];
    if (!m) return;
    if (m.contest) return nav.push((n) => leaderboardScreen(n, { id: contestId(m.contest!) }));
    group = i;
    if (m.group && !m.group.hasPlayerActivated) {
      const key = `event group ${m.group.contentId}`;
      const activated = m.group;
      try {
        await sendOnce(session, key, LIGHT_SCRIM, async (send) => {
          const got = await send.call("activate_event_group", create(ActivateEventGroupRequestSchema, { eventGroupId: activated.contentId }), ActivateEventGroupResponseSchema);
          activated.hasPlayerActivated = true;
          // each trophy the activation granted is celebrated, one after another
          void celebrateTrophies(nav, scene.gd, got.inventoryDelta);
        });
      } catch (e) {
        return failed(e);
      }
    }
    if (!disposed) show("events");
  };

  const battle = (scene: EventScene, player: Player, e: Event, tier: EventTier) => {
    const id = { eventContentId: e.contentId, tierIndex: tier.id?.tierIndex ?? 0n };
    const s = tierState(e, tier, progressOf(player, id), statusOf(player, e.contentId), tierPasses(scene.gd, player, tier), now());
    if (!s.buttons) return;
    if (s.blocked !== null) {
      if (s.blocked) refused(session.loc.t(s.blocked));
      return;
    }
    // the tier's entry energy short: its refresh popup over the tiers (the cost button checks it first)
    const cost = { itemId: Number(tier.battleNode?.entryCostId ?? 0n), count: Number(tier.battleNode?.entryCostCount ?? 0n) };
    void energyShort(nav, view, cost)
      .then((short) => {
        if (short || disposed) return;
        // back from the squad select or the battle, the tiers show again
        nav.remember((n) => eventScreen(n, kind, { ...options, at: { level, group, eventId, panel } }));
        nav.push(squad(e, tier));
      })
      .catch(failed);
  };

  /** an event's auto win: the popup over the tiers (a limited time event) and the rewards popup (a daily one) */
  let instant: InstantBattlePopup | null = null;
  const popupHost = {
    get scene() {
      return view.scene;
    },
    invalidate: () => {
      view.invalidate();
      if (exposeForTests()) window.__arcaneInstantRewards = rewardsPopup.texts() ?? undefined;
    },
    hitsIn: (i: number, x: number, y: number) => view.hitsIn(i, x, y),
  };
  const rewardsPopup = new InstantRewardsPopup(session, popupHost);
  /**
   * A tier's AUTO WIN: greyed, it says why; with the auto-win feature locked, its locked text; a daily event plays one
   * battle at once and shows what it won; a limited time event opens the auto-win popup with its attempts.
   */
  const autoWin = (scene: EventScene, player: Player, e: Event, tier: EventTier) => {
    const id = { eventContentId: e.contentId, tierIndex: tier.id?.tierIndex ?? 0n };
    const status = statusOf(player, e.contentId);
    const t = now();
    const s = tierState(e, tier, progressOf(player, id), status, tierPasses(scene.gd, player, tier), t);
    if (!s.buttons || !s.instant.shown) return;
    const why = instantTierTap(s, status, t);
    if (why !== null) {
      if (why) refused(session.loc.t(why));
      return;
    }
    if (!featureUnlocked(player, featureId(INSTANT_FEATURE))) return refuse(session.assets, view, plainText(session.loc.t(lockedMessageKey(scene.gd, player, INSTANT_FEATURE))));
    if (kind === "daily") {
      void (async () => {
        const got = await sendOnce(session, `event instant ${e.contentId}/${id.tierIndex}`, LIGHT_SCRIM, (send) => eventInstantBattle(session, send, e, tier));
        if (got !== "busy" && !disposed) await rewardsPopup.open(got);
      })().catch(failed);
      return;
    }
    // the tier's persistent rewards all earned: the game warns that the battles win none of them before it goes on
    const proceed = () => openInstant(scene, e, tier);
    if (earnedAllPersistentRewards(status, id.tierIndex))
      return void confirm.ask({ text: session.loc.t("ITEM_REWARD_PERSISTENT_DEPLETED_WARNING"), button: session.loc.t("ITEM_REWARD_PERSISTENT_DEPLETED_WARNING_BUTTON") }, proceed).catch(failed);
    proceed();
  };

  /**
   * AUTO WIN ALL: a VIP player wins every daily event's battles left at once (on each one's best won tier) and sees what
   * they won; with nothing to win it says so; a player without VIP is offered VIP.
   */
  const autoWinAll = (scene: EventScene) => {
    void (async () => {
      const player = await session.player();
      const vip = isVip(player, now());
      if (!vip) {
        const [gd, { storeScreen }] = await Promise.all([session.gamedata("vipPerks"), import("./store")]);
        const item = vipStoreItem(gd);
        return nav.push((n) => storeScreen(n, { item }));
      }
      if (!instantWinAllEnabled(scene.groups, player, vip)) return refuse(session.assets, view, session.loc.t("EVENT_AUTO_WIN_ALL_EXPENDED"), "default");
      const got = await sendOnce(session, "event auto win all", LIGHT_SCRIM, async (send) => {
        const res = await send.call("instant_battle_all_daily_events", create(InstantBattleAllDailyEventsRequestSchema, {}), InstantBattleAllDailyEventsResponseSchema);
        await session.applyPlayer({ ...(res.inventoryDelta ? { delta: res.inventoryDelta } : {}), eventStatuses: res.updatedStatuses });
        return res.inventoryDelta;
      });
      if (got !== "busy" && !disposed) await rewardsPopup.open(got);
    })().catch(failed);
  };

  /**
   * The statuses of the listed events whose battle limits were reset since: the alert says they are updating and the
   * server's statuses are asked for (once while the events are shown); the view shows the answer.
   */
  let statusesAsked = false;
  const checkStatuses = async () => {
    const scene = view.scene;
    if (!scene || disposed || statusesAsked) return;
    const ids = expiredStatusIds(scene.groups, await session.player(), now());
    if (!ids.length) return;
    statusesAsked = true;
    refuse(session.assets, view, session.loc.t(STATUS_UPDATING_KEY[kind]), "default");
    await sendOnce(session, "event statuses", LIGHT_SCRIM, async (send) => {
      const res = await send.call("get_event_status", create(GetEventStatusRequestSchema, { eventContentIds: ids }), GetEventStatusResponseSchema);
      await session.applyPlayer({ eventStatuses: res.statuses });
    });
  };
  const statusTicker = window.setInterval(() => void checkStatuses().catch((e: unknown) => nav.log(e)), options.tickMs ?? 1000);

  /** the auto-win popup of a scheduled event's tier */
  const openInstant = (scene: EventScene, e: Event, tier: EventTier) => {
    const costId = Number(tier.battleNode?.entryCostId ?? 0n);
    const icon = costId ? String(scene.gd.byId("inventoryItem").get(costId)?.icon ?? "") : "";
    instant = new InstantBattlePopup(
      session,
      {
        ...popupHost,
        get scene() {
          return view.scene;
        },
        notice: (text: string) => say(text),
        log: (err: unknown) => nav.log(err),
        levelUp: (up, from) => nav.push((n) => levelUpScreen(n, up, from)),
        changed: () => {
          if (exposeForTests()) window.__arcaneInstant = instant?.texts() ?? undefined;
        },
      },
      eventInstant(session, e, tier, icon, () => void refresh(e).then(() => instant?.bind()).catch(failed)),
    );
    void instant.open().catch(failed);
  };

  /** a tower event map: not begun → when it opens; open once the map before it is climbed → its tower */
  const openTower = (scene: EventScene, { event: t, map }: TowerMapEntry) => {
    const begin = Number(t.beginTimestamp);
    if (now() < begin) return say(session.loc.t("EVENT_COMINGSOON_PREVIEW_FORMAT", formatTimeLeft(begin - now(), session.loc)));
    const mapId = map.id?.mapId ?? 0n;
    if (!canPlayEventMap(t, scene.towerStatuses ?? [], mapId)) return say(session.loc.t("TOWER_EVENT_MAP_LOCKED_ALERT"));
    // back from the tower (or after a restart there), the group's events show again
    nav.remember((n) => eventScreen(n, kind, { ...options, at: { level, group, eventId, panel } }));
    nav.push(tower(t.contentId, mapId));
  };

  const claimChest = async (player: Player, e: Event, tier: EventTier) => {
    const id = { eventContentId: e.contentId, tierIndex: tier.id?.tierIndex ?? 0n };
    if (chestState(progressOf(player, id)) !== ChestState.Claimable) return;
    try {
      const got = await claimOnce(
        session,
        `event chest ${id.eventContentId}/${id.tierIndex}`,
        LIGHT_SCRIM,
        (send) => send.call("claim_event_reward_chest", create(ClaimEventRewardChestRequestSchema, { eventId: id }), ClaimEventRewardChestResponseSchema),
        { eventChestClaimed: id },
      );
      // the chest opens in the pack opening; back from it, the tiers show again
      if (got === "busy" || disposed) return;
      nav.remember((n) => eventScreen(n, kind, { ...options, at: { level, group, eventId, panel } }));
      nav.push((n) => packOpeningScreen(n, { granted: got, again: 0n }));
    } catch (err) {
      failed(err);
    }
  };

  const refresh = async (e: Event) => {
    const player = await session.player();
    const st = statusOf(player, e.contentId);
    const cost = st ? e.battleLimitRefreshCost[Number(st.battleLimitRefreshedCount)] : undefined;
    if (!st || !cost || st.battlesRemaining !== 0n) return;
    const held = player.itemInventory.filter((i) => i.id === cost.itemId).reduce((n, i) => n + i.count, 0n);
    if (held < cost.count) return say(session.loc.t("INSUFFICIENT_CURRENCY"));
    const key = `event refresh ${e.contentId}`;
    try {
      await sendOnce(session, key, LIGHT_SCRIM, async (send) => {
        const res = await send.call("refresh_battle_limit", create(RefreshEventBattleLimitRequestSchema, { eventContentId: e.contentId }), RefreshEventBattleLimitResponseSchema);
        await session.applyPlayer({ ...(res.inventoryDelta ? { delta: res.inventoryDelta } : {}), ...(res.status ? { eventStatuses: [res.status] } : {}) });
      });
    } catch (err) {
      failed(err);
    }
  };

  // an energy the header shows opens its refresh popup

  const stopEnergy = headerEnergyTaps(nav, view);

  const stopListening = session.onPlayerChange(() => void bind());

  /** a group the list scrolls to once it is laid out (a link to a group that needs activating) */
  let groupScrollTo: number | null = null;
  view.afterDraw = (laid) => {
    const scroll = scrolls.get(level);
    scroll?.measure(laid[0]!);
    if (groupScrollTo !== null && level === "groups" && scroll) {
      const target = scroll.indexOffset(laid[0]!, groupScrollTo);
      if (target === null) return;
      groupScrollTo = null;
      if (target !== scroll.offset) view.play(motion.add(scrollToIndex(scroll, target, EVENT_GROUP_SCROLL_S), "scaled"));
    }
  };
  view.run(() => load(session, kind, now()), "the events", (e) => nav.log(e), (scene) => {
    const root = scene.trees[0].root;
    const viewport = (list: string) => root.find(`${list}/Viewport`);
    scrolls.set("groups", new HorizontalScroll(viewport(EV.groups), root.find(EV.groupsContent)));
    scrolls.set("events", new HorizontalScroll(viewport(EV.events), root.find(EV.eventsContent)));
    scrolls.set("tiers", new HorizontalScroll(viewport(EV.tiers), root.find(EV.tiersContent)));
    // the guide names the view by the events it lists, and points at a group's or a tier's button (its card brought to
    // the list's start), while that list shows
    nameView(scene.trees[0], kind === "daily" ? "DailyEventView" : "ScheduledEventView");
    answerPointAt(scene.trees[0], kind === "daily" ? "DailyEventView" : "ScheduledEventView", (t) => {
      const [canvas, content, list] = t.kind === "group" ? [EV.groupsCanvas, EV.groupsContent, "groups" as const] : [EV.tiersCanvas, EV.tiersContent, "tiers" as const];
      if (!root.find(canvas).active) return undefined;
      const i = t.kind === "group" ? scene.groups.findIndex((g) => g.group?.contentId === t.group) : t.index;
      const item = i >= 0 ? root.find(content).children[i] : undefined;
      if (!item) return undefined;
      const scroll = scrolls.get(list);
      const offset = scroll?.indexOffset(view.laid[0] ?? [], i);
      if (offset != null && scroll!.to(offset)) view.invalidate();
      return refNode(item, item, t.field);
    });
    // the summoner challenges are one group: straight to its events; back from a battle: where the player was
    if (!options.at || !selected(scene)) level = kind === "daily" && scene.groups.length === 1 ? "events" : "groups";
    // a link's event: its tiers; a link's group: its events
    const linked = options.link && !options.at ? linkedPlace(scene.groups, options.link, now()) : null;
    if (linked) ({ level, group, eventId, panel } = linked);
    if (linked?.scrollToGroup) groupScrollTo = linked.group;
    void bind();
    const got = scene.settled;
    scene.settled = null;
    if (got) settledPopup.show(got).catch((e: unknown) => nav.log(e));
  });

  const scrollBy = (pixels: number) => {
    if (scrolls.get(level)?.byPixels(pixels)) view.invalidate();
  };
  view.onPointer({
    drag: (_dy, dx) => scrollBy(-dx),
    wheel: (dy) => scrollBy(dy),
    tap(x, y) {
      const scene = view.scene;
      if (!scene || settledPopup.tap(x, y) || preview.tap(x, y) || confirm.tap(x, y)) return;
      if (rewardsPopup.tap(x, y) || instant?.tap(x, y)) return;
      const [ev, hud] = scene.trees;
      const onHud = view.hitsIn(1, x, y);
      if (onHud.includes(hud.root.find(HUD_BACK))) {
        if (level === "tiers") return show("events");
        if (level === "events" && !(kind === "daily" && scene.groups.length === 1)) return show("groups");
        return nav.back();
      }
      if (onHud.includes(hud.root.find(HUD_HOME))) return nav.home();
      const on = view.hitsIn(0, x, y);
      const root = ev.root;
      const indexIn = (content: string) => root.find(content).children.findIndex((item) => on.includes(item));
      if (level === "events" && root.find(EV.instantWinAll).active && on.includes(root.find(EV.instantWinAllButton))) return autoWinAll(scene);
      if (level === "groups") {
        const i = indexIn(EV.groupsContent);
        if (i >= 0) {
          const item = root.find(EV.groupsContent).children[i]!;
          const hit = [GROUP.enter, GROUP.activation, GROUP.image].some((p) => on.includes(item.find(p)));
          if (hit) void openGroup(scene, i);
        }
        return;
      }
      if (level === "events") {
        const i = indexIn(EV.eventsContent);
        const m = groupModel(scene);
        const e = m?.events[i];
        if (i < 0 || !on.includes(root.find(EV.eventsContent).children[i]!.find(EVENT.enter))) return;
        if (e) {
          eventId = e.contentId;
          show("tiers");
          return;
        }
        const tower = m?.towers?.[i - (m?.events.length ?? 0)];
        if (tower) openTower(scene, tower);
        return;
      }
      const e = selected(scene);
      if (!e) return;
      const p = PANELS.find((name) => on.includes(root.find(`${EV.toggles}/${name}`)));
      if (p) {
        if (p === "Units" || p === "Spells") return nav.log(new Error("That panel is not in this client yet."));
        panel = p;
        return void bind();
      }
      if (on.includes(root.find(EV.refreshButton))) return void refresh(e);
      if (support.tap(on)) return;
      const i = indexIn(EV.tiersContent);
      const row = tierRows(e)[i];
      if (!row) return;
      const item = root.find(EV.tiersContent).children[i]!;
      void session.player().then((player) => {
        if (disposed) return;
        if (row.kind === "chest") {
          if (on.includes(item.find(TIER.chest))) {
            const chest = row.tier.rewardChest;
            const state = chestState(progressOf(player, { eventContentId: e.contentId, tierIndex: row.tier.id?.tierIndex ?? 0n }));
            if (state === ChestState.Locked && chest) void preview.show(chest.possibleRewards, chest.name).catch(failed);
            else if (state === ChestState.Claimable) void claimChest(player, e, row.tier);
          }
        } else if (on.includes(item.find(TIER.battle))) battle(scene, player, e, row.tier);
        else if (on.includes(item.find(TIER.instant))) autoWin(scene, player, e, row.tier);
      });
    },
  });
  return {
    globalBackdrop: false, // its game state shows no global backdrop
    el: view.el,
    dispose() {
      disposed = true;
      window.clearInterval(statusTicker);
      support.stop();
      stopListening();
      stopEnergy();
      view.dispose();
      delete window.__arcaneEvents;
      delete window.__arcaneInstant;
      delete window.__arcaneInstantRewards;
    },
  };
}
