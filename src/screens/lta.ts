// The summoner showdown's screens: its tiles in the PvP mode list, the arena (its own squad select under the lobby,
// with the footer's JOIN EVENT / BATTLE and the units' stamina; the join, info and out-of-stamina popups), its preview
// (the same screen before the start, BATTLE showing when it opens), its celebration (the rank reward to claim, EXTRA
// REWARDS) and the battle's results (score lines, both players, LOBBY back to the arena).
import { activeMutatorPopup } from "./active-mutator-popup";
import { packOpeningScreen } from "./pack-opening";
import { create } from "@bufbuild/protobuf";
import { InventoryTab } from "./inventory-tabs";
import { rosterScreen } from "./roster";
import type { Screen, Session } from "../app";
import type { Gamedata } from "../content/gamedata";
import {
  CancelMatchmakingRequestSchema,
  CancelMatchmakingResponseSchema,
  GetCurrentLeaderboardChallengesRequestSchema,
  GetCurrentLeaderboardChallengesResponseSchema,
  GetCurrentLimitedTimeArenasRequestSchema,
  GetCurrentLimitedTimeArenasResponseSchema,
  GetLimitedTimeArenaStatusesRequestSchema,
  GetLimitedTimeArenaStatusesResponseSchema,
  LimitedTimeArenaClaimRewardRequestSchema,
  LimitedTimeArenaClaimRewardResponseSchema,
  LimitedTimeArenaRegistrationRequestSchema,
  LimitedTimeArenaRegistrationResponseSchema,
  LimitedTimeArenaRewardsIncreaseRequestSchema,
  LimitedTimeArenaRewardsIncreaseResponseSchema,
  RefreshUnitsStaminaRequestSchema,
  RefreshUnitsStaminaResponseSchema,
  type LeaderboardChallengeDefinition,
  type LimitedTimeArena,
  type LimitedTimeArenaBattleResultResponse,
  type LimitedTimeArenaStatus,
  type Player,
} from "../gen/serverproto_pb";
import { setActive, type ImageRef, type UiNode, type UiTree } from "../ui/tree";
import { tappedOutside } from "../ui/hit";
import { avatarIcon } from "./avatar";
import { locateIcons, setTexture } from "./bind";
import {
  applyCelebrate,
  applyConfirm,
  applyInfo,
  applyJoin,
  applyLobby,
  applyResults,
  bindFooter,
  bindSlots,
  bindTile,
  CELEBRATE,
  CELEBRATE_VIEW,
  CONFIRM,
  CONFIRM_VIEW,
  FOOTER,
  footerTexts,
  INFO,
  INFO_VIEW,
  JOIN,
  JOIN_VIEW,
  LOBBY,
  LOBBY_VIEW,
  LTA_SLOT,
  LTA_SQUAD,
  LTA_SQUAD_PATHS,
  RESULTS,
  RESULTS_VIEW,
  resultsTexts,
  tileTexts,
  TILE,
  type BarIcons,
  type FooterButton,
  type SlotStamina,
} from "./lta-bindings";
import {
  arenaTimer,
  battleButton,
  battleTap,
  canJoin,
  combatPointKey,
  entryOf,
  gemItem,
  gemPrice,
  inCelebration,
  isActive,
  isProgression,
  leaderboardAvailable,
  LTA_TABLES,
  ltaTarget,
  milestoneBar,
  modeTiles,
  refreshCost,
  refreshTap,
  statusOf,
  unitStamina,
} from "./lta-data";
import { keepingContent, type BattleOutcome, type BattleResultView, type Nav, type ScreenFactory } from "./nav";
import { storeScreen } from "./store";
import { storeState } from "./store-state";
import { confirmWaitMs } from "./store-bindings";
import { dailyPack } from "./pvp-data";
import { applyMatchmakingBindings, MODE } from "./pvp-bindings";
import { squadScreen } from "./squad-select";
import { plainText } from "./squad-bindings";
import type { SquadExtras, SquadTapContext } from "./squad-target";
import { milestoneScreen } from "./towers";
import { claimOnce, type Granted } from "./reward-claims";
import { HUD_BACK, HUD_HOME, HUD_VIEW, applyHudBindings } from "./home-bindings";
import { followHeader } from "./header-energy";
import { hudFor } from "./hud-config";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";
import { LIGHT_SCRIM_AT_ONCE, LIGHT_SCRIM, NO_SCRIM, read, sendOnce } from "../server-requests";
import { setBadgeContext } from "../badges/apply";
import { clubListScreen } from "./club-list";
import { locateAvatars } from "./avatar";
import { fetchBoard } from "./leaderboard";
import { bandIcons } from "./leaderboard-bindings";
import { contestId } from "./leaderboard-data";
import { restrictionLines, restrictionText } from "./restriction-labels";
import { rosterLook } from "./roster-bindings";
import {
  applyCollection,
  applyRankings,
  applyTabs,
  availableCategories,
  BOARD_OF,
  Category,
  categoryBands,
  collectionSpells,
  collectionUnits,
  COLLECTION_VIEW,
  RANKINGS_VIEW,
  rankingsTab,
  selectCategory,
  tabHit,
  tabsTexts,
  TAB_FOOTER_VIEW,
  TABS_VIEW,
  unitsTab,
  type TabState,
} from "./lta-tabs";
import type { Entry } from "./leaderboard-data";
import { serverNow } from "../net/server-clock";

declare global {
  interface Window {
    /** what the summoner showdown shows, on pages opened with ?e2e */
    __arcaneLta?: Record<string, unknown>;
  }
}

const nowS = serverNow;
const expose = (k: string, v: unknown) => {
  if (exposeForTests()) window.__arcaneLta = { ...(window.__arcaneLta ?? {}), [k]: v };
};
const icon = (gd: Gamedata, item: bigint | number): string => String(gd.byId("inventoryItem").get(Number(item))?.icon ?? "");
const owned = (p: Player, item: bigint) => p.itemInventory.find((i) => i.id === item)?.count ?? 0n;

/** the arenas on show and the player's statuses */
export async function fetchArenas(session: Session): Promise<{ arenas: LimitedTimeArena[]; statuses: LimitedTimeArenaStatus[] }> {
  const [a, s] = await Promise.all([
    read(session, "get_current_limited_time_arenas", create(GetCurrentLimitedTimeArenasRequestSchema, {}), GetCurrentLimitedTimeArenasResponseSchema, NO_SCRIM),
    read(session, "get_limited_time_arena_statuses", create(GetLimitedTimeArenaStatusesRequestSchema, {}), GetLimitedTimeArenaStatusesResponseSchema, NO_SCRIM),
  ]);
  session.badges.set("arenas", a.limitedTimeArenas);
  session.badges.set("arenaStatuses", s.statuses);
  return { arenas: a.limitedTimeArenas, statuses: s.statuses };
}

/** the arenas' contests (their milestone tables) */
async function fetchContests(session: Session): Promise<LeaderboardChallengeDefinition[]> {
  const r = await read(session, "get_current_leaderboard_challenges", create(GetCurrentLeaderboardChallengesRequestSchema, {}), GetCurrentLeaderboardChallengesResponseSchema, NO_SCRIM);
  if (r.invDelta?.items.length) await session.applyPlayer({ delta: r.invDelta });
  session.badges.set("contests", r.leaderboardChallenges);
  return r.leaderboardChallenges;
}

/** The arena's store tabs the store has now (none: the footer's STORE stays hidden). */
export async function arenaStoreTabs(session: Session, arena: LimitedTimeArena): Promise<bigint[]> {
  const store = await storeState(session).get(LIGHT_SCRIM_AT_ONCE).catch(() => null);
  return arena.storeTabs.filter((id) => store?.tabs.some((t) => t.id === id));
}

/** the footer's STORE: the store of the arena's tabs alone, titled as the showdown's store */
export const ltaStoreScreen = (tabs: readonly bigint[]): ScreenFactory => (n: Nav) => storeScreen(n, { only: { tabs, title: "LTA_STORE_TITLE" } });

const contestOf = (defs: readonly LeaderboardChallengeDefinition[], a: LimitedTimeArena) => defs.find((d) => d.definitionId === a.leaderboardChallengeDefinition && d.startTime === a.startTime) ?? defs.find((d) => d.definitionId === a.leaderboardChallengeDefinition);

function barOf(gd: Gamedata, player: Player, def: LeaderboardChallengeDefinition | undefined) {
  const table = def?.milestoneRewards;
  if (!table) return { bar: null, icons: null };
  const bar = milestoneBar(table, owned(player, table.milestonePointItemId));
  const icons: BarIcons = { point: icon(gd, table.milestonePointItemId), next: bar.nextItem !== null ? icon(gd, bar.nextItem) : "" };
  return { bar, icons };
}

// --- PvP mode list -----------------------------------------------------------------------------------------------

export interface ModeTiles {
  arenas: LimitedTimeArena[];
  /** the tiles' nodes, as the arenas */
  nodes: UiNode[];
}

/**
 * Adds the arenas' tiles to the bound PvP mode list (after the arena's tile): running ones, those in their
 * celebration, those in preview. Returns them for the taps.
 */
export async function addModeTiles(session: Session, view: UiTree, player: Player, now: number = nowS()): Promise<ModeTiles> {
  let fetched;
  try {
    fetched = await Promise.all([fetchArenas(session), fetchContests(session).catch(() => []), session.gamedata(...LTA_TABLES)]);
  } catch (e) {
    console.warn("summoner showdown arenas:", e); // the PvP modes still show without them
    return { arenas: [], nodes: [] };
  }
  const [{ arenas }, defs, gd] = fetched;
  const shown = modeTiles(arenas, now);
  if (!shown.length) return { arenas: [], nodes: [] };
  const content = view.root.find(MODE.content);
  const archetype = content.children[0]!;
  const data = shown.map((a) => {
    const { bar, icons } = barOf(gd, player, contestOf(defs, a));
    const t = arenaTimer(a, now);
    return {
      nameKey: a.nameKey,
      frame: a.visualAsset,
      showcase: a.showcaseItems.map((i) => ({ itemId: i, icon: icon(gd, i) })),
      timer: { prefixKey: t.prefixKey, left: t.until === null ? null : t.until - now },
      celebration: inCelebration(a, now),
      bar,
      barIcons: icons,
    };
  });
  const refs = await locateIcons(session.assets, data.flatMap((d) => [d.frame, ...d.showcase.map((s) => s.icon), ...(d.barIcons ? [d.barIcons.point, d.barIcons.next] : [])]));
  const nodes = data.map((d, i) => {
    const item = archetype.clone();
    bindTile(item, d, session.loc, refs);
    const arena = { id: shown[i]!.definitionId }; // the tile's badges count its arena
    setBadgeContext(item.find(TILE.badge), arena);
    setBadgeContext(item.find(`${TILE.bar}/Badge`), arena);
    return item;
  });
  content.children = [archetype, ...nodes];
  expose(
    "tiles",
    nodes.map((n) => tileTexts(n)),
  );
  return { arenas: shown, nodes };
}

/** The screen an arena opens by its phase (ltaScreen): the arena's squad select keeps the content on the way in. */
export function ltaEntry(arena: LimitedTimeArena, now: number = nowS()): ScreenFactory {
  const make = (n: Nav) => ltaScreen(n, arena, now);
  return entryOf(arena, now) === "celebrate" ? make : keepingContent(make);
}

/** Opens an arena by its phase: its celebration, else the arena (its preview before the start). */
export function ltaScreen(nav: Nav, arena: LimitedTimeArena, now: number = nowS()): Screen {
  nav.session.badges.sawArena(arena); // its state now (running, in preview, just reopened) no longer badges
  return entryOf(arena, now) === "celebrate" ? celebrateScreen(nav, arena) : arenaScreen(nav, arena);
}

// --- the arena (lobby over its squad select) -----------------------------------------------------------------------

const GEM_PREF = "arcane.lta.gemPurchase";
const boughtWithGems = (): boolean => {
  try {
    return localStorage.getItem(GEM_PREF) === "1";
  } catch {
    return false;
  }
};
const rememberGemPurchase = () => {
  try {
    localStorage.setItem(GEM_PREF, "1");
  } catch {
    // storage blocked: asked again next time
  }
};

/** the session's send-once keys of the arena's requests that change the player */
export const ltaKeys = {
  join: (a: LimitedTimeArena) => `lta join ${a.definitionId}:${a.startTime}`,
  refresh: (a: LimitedTimeArena) => `lta refresh ${a.definitionId}:${a.startTime}`,
  increase: (a: LimitedTimeArena) => `lta increase ${a.definitionId}:${a.startTime}`,
  claim: (rewardId: string) => `lta claim ${rewardId}`,
};

/** what a button waiting for its confirming second tap is for */
type Armed = { kind: "battle" } | { kind: "slot"; unit: bigint };

export interface ArenaOptions {
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
  /** whether a gem purchase of stamina was made before, and remembering one */
  gemPref?: { get(): boolean; set(): void };
  /** the store BUY MORE opens */
  store?: ScreenFactory;
}

interface ArenaState {
  arena: LimitedTimeArena;
  status: LimitedTimeArenaStatus | undefined;
  gd: Gamedata;
  player: Player;
  contest: LeaderboardChallengeDefinition | undefined;
  icons: Map<string, ImageRef>;
  lobby: UiTree;
  join: UiTree;
  info: UiTree;
  confirm: UiTree;
  /** what the open out-of-stamina popup pays for */
  pending: { units: bigint[]; fromBattle: boolean } | null;
  /** the button waiting for its second tap */
  armed: Armed | null;
  /** the units in the squad, as last bound */
  squad: bigint[];
  /** the squad view, as last bound */
  squadView: UiTree | null;
  /** the arena's store tabs the store has (the footer's STORE shows with one at least) */
  storeTabs: bigint[];
  /** the units / rewards popup, its footer, its collection and its leaderboard (lta-tabs.ts) */
  tabs: UiTree;
  tabFooter: UiTree;
  collection: UiTree;
  rankings: UiTree;
  /** what the popup shows (null: closed) */
  tab: TabState | null;
  /** the player's tier in the arena's contest (its contest group's rewards) */
  tier: number;
  /** the boards loaded while the popup is open, by board */
  boards: Map<string, Entry[]>;
  avatars: Map<bigint, ImageRef>;
}

/** The arena's lobby and popups over its squad select, with the footer and the units' stamina bound on the squad view. */
export function arenaExtras(arena: LimitedTimeArena, loc: Session["loc"], options: ArenaOptions = {}): SquadExtras {
  const now = options.now ?? nowS;
  const setTimer = options.setTimer ?? ((fn: () => void, ms: number) => window.setTimeout(fn, ms));
  const clearTimer = options.clearTimer ?? ((t: unknown) => window.clearTimeout(t as number));
  const pref = options.gemPref ?? { get: boughtWithGems, set: rememberGemPurchase };
  const store = options.store ?? ((n: Nav) => storeScreen(n));
  let st: ArenaState | undefined;
  let armTimer: unknown;
  const phase = () => entryOf(st?.arena ?? arena, now());
  const statusNow = async (session: Session) => {
    const { arenas, statuses } = await fetchArenas(session);
    if (!st) return;
    st.arena = arenas.find((x) => x.definitionId === arena.definitionId && x.startTime === arena.startTime) ?? st.arena;
    st.status = statusOf(statuses, st.arena);
  };
  const show = (tree: UiTree | undefined, on: boolean) => {
    if (!tree) return;
    tree.root.active = on;
    expose("popup", on ? tree.bundle : null);
  };
  const stamina = () => st!.arena.staminaData?.staminaItemId ?? 0n;
  /** gems for the potions `units`' refreshes miss */
  const gemsFor = (units: readonly bigint[]) => {
    const s = st!;
    const need = units.reduce((t, u) => t + refreshCost(s.arena, s.status, u), 0);
    return gemPrice(s.gd, stamina(), need - Number(owned(s.player, stamina())));
  };
  const disarm = () => {
    if (st) st.armed = null;
    if (armTimer !== undefined) clearTimer(armTimer);
    armTimer = undefined;
  };
  /** the button now asks for its second tap; it stops asking after the timeout */
  const arm = (what: Armed, ctx: SquadTapContext) => {
    disarm();
    st!.armed = what;
    armTimer = setTimer(() => {
      armTimer = undefined;
      if (st) st.armed = null;
      ctx.rebind();
    }, confirmWaitMs(st?.squadView?.root));
    ctx.rebind();
  };
  const isArmed = (what: Armed) => {
    const a = st?.armed;
    return !!a && a.kind === what.kind && (a.kind !== "slot" || (what.kind === "slot" && a.unit === what.unit));
  };

  /** refresh_units_stamina once (the session's lock); true when the units were refreshed */
  const refresh = async (session: Session, ctx: SquadTapContext, units: bigint[], gems: number): Promise<boolean> => {
    const s = st!;
    const got = await sendOnce(session, ltaKeys.refresh(s.arena), LIGHT_SCRIM, async (send) => {
      const res = await send.call(
        "refresh_units_stamina",
        create(RefreshUnitsStaminaRequestSchema, { arenaDefinitionId: s.arena.definitionId, startTime: s.arena.startTime, unitIds: units }),
        RefreshUnitsStaminaResponseSchema,
      );
      if (res.inventoryDelta) await session.applyPlayer({ delta: res.inventoryDelta });
      return res;
    });
    if (got === "busy") return false;
    if (gems > 0) pref.set();
    // the server's new stamina for these units
    if (s.status) {
      for (const u of got.unitStaminaData) {
        const i = s.status.unitStaminaData.findIndex((x) => x.unitId === u.unitId);
        if (i >= 0) s.status.unitStaminaData[i] = u;
        else s.status.unitStaminaData.push(u);
      }
    }
    s.player = await session.player();
    ctx.rebind();
    return true;
  };
  const refreshOrSay = (session: Session, ctx: SquadTapContext, units: bigint[], gems: number, then?: () => void) =>
    void refresh(session, ctx, units, gems)
      .then((done) => {
        if (done) then?.();
      })
      .catch((e: unknown) => {
        ctx.nav.log(e);
      });

  const openConfirm = (ctx: SquadTapContext, units: bigint[], fromBattle: boolean) => {
    const s = st!;
    const gems = gemsFor(units);
    applyConfirm(s.confirm, { gems, gemIcon: icon(s.gd, gemItem(s.gd)), affordable: owned(s.player, gemItem(s.gd)) >= BigInt(gems), fromBattle }, loc, s.icons);
    s.pending = { units, fromBattle };
    show(s.confirm, true);
    ctx.redraw();
  };
  const joinData = (s: ArenaState, t: number) => {
    const cost = s.arena.entryCost;
    return {
      descriptionKey: s.arena.descriptionKey,
      endsIn: Number(s.arena.endTime) - t,
      cost: { count: Number(cost?.count ?? 0n), icon: icon(s.gd, cost?.itemId ?? 0n) },
      affordable: canJoin(s.arena, owned(s.player, cost?.itemId ?? 0n)),
    };
  };

  /** the footer's buttons (the squad view's or the units / rewards popup's footer); true: the tap was taken */
  const footerTap = (at: (path: string) => boolean, ctx: SquadTapContext): boolean => {
    const s = st!;
    if (at(FOOTER.info)) {
      show(s.info, true);
      ctx.redraw();
      return true;
    }
    if (at(FOOTER.bar)) {
      const table = s.contest?.milestoneRewards?.id ?? s.contest?.personalMilestoneTableId;
      if (table) ctx.nav.push((n) => milestoneScreen(n, table, "showdown"));
      return true;
    }
    if (at(FOOTER.store)) {
      if (s.storeTabs.length) ctx.nav.push(ltaStoreScreen(s.storeTabs));
      return true;
    }
    if (at(FOOTER.chat) || at(`${FOOTER.daily}/Image`)) {
      ctx.nav.log(new Error("This part of the arena is not in this client yet."));
      return true;
    }
    return false;
  };
  /** the popup shows `tab` (null: closes it), its leaderboard loaded when it shows one */
  const showTab = (ctx: SquadTapContext, tab: TabState | null) => {
    const s = st!;
    const session = ctx.nav.session;
    s.tab = tab;
    bindTabs(s, session, now());
    expose("tabs", tab ? tabsTexts(s.tabs, s.collection, s.rankings) : null);
    void (ctx.showImages?.() ?? Promise.resolve()).catch((e: unknown) => ctx.nav.log(e));
    ctx.redraw();
    if (!tab || tab.category === Category.Units || tab.rankings !== "leaderboard" || !s.contest) return;
    const board = BOARD_OF[tab.category];
    if (s.boards.has(board)) return;
    void (async () => {
      const entries = await fetchBoard(session, contestId(s.contest!), board, s.player);
      s.boards.set(board, entries);
      for (const [id, ref] of await locateAvatars(session.assets, s.gd, entries.map((e) => e.avatarId))) s.avatars.set(id, ref);
      if (s.tab !== tab) return;
      bindTabs(s, session, now());
      expose("tabs", tabsTexts(s.tabs, s.collection, s.rankings));
      await ctx.showImages?.();
      ctx.redraw();
    })().catch((e: unknown) => {
      ctx.nav.log(e);
    });
  };
  const openTab = (ctx: SquadTapContext, tab: TabState) => showTab(ctx, tab);
  /** a tap while the units / rewards popup is open (its footer taps as the squad view's when it takes the press:
   *  `tabFooter` holds its hits then, else nothing) */
  const tabTap = (ctx: SquadTapContext, tabs: UiNode[], tabFooter: UiNode[]): void => {
    const s = st!;
    const tab = s.tab!;
    const fv = s.tabFooter;
    const at = (path: string) => tabFooter.includes(fv.root.find(path));
    if (tabFooter.length) {
      if (at(FOOTER.battle)) {
        // BATTLE as the squad view's own: the popup goes, the squad select starts (or says why not)
        if (!tab.preview) showTab(ctx, null);
        ctx.battle();
        return;
      }
      if (footerTap(at, ctx)) return;
      return;
    }
    const lb = leaderboardAvailable(s.arena, now());
    const h = tabHit(s.tabs, tabs, tab);
    if (h === "back") return ctx.nav.back();
    if (h === "scrim") {
      // before the start the popup stays: its back button leaves
      if (!tab.preview) showTab(ctx, null);
      return;
    }
    if (h === null) return;
    if ("category" in h) {
      if (h.category === Category.Club && !s.player.clubId) {
        // the club's rankings without a club: the clubs to join
        showTab(ctx, selectCategory(tab, h.category, lb));
        ctx.nav.push((n) => clubListScreen(n));
        return;
      }
      return showTab(ctx, selectCategory(tab, h.category, lb));
    }
    if ("units" in h) return h.units === tab.units ? undefined : showTab(ctx, { ...tab, units: h.units });
    if (h.rankings !== tab.rankings) showTab(ctx, { ...tab, rankings: h.rankings });
  };

  return {
    async load(session) {
      const [gd, player, defs, lobby, join, info, confirm, tabs, tabFooter, collection, rankings] = await Promise.all([
        session.gamedata(...LTA_TABLES),
        session.player(),
        fetchContests(session).catch(() => []),
        session.assets.prefab(LOBBY_VIEW),
        session.assets.prefab(JOIN_VIEW),
        session.assets.prefab(INFO_VIEW),
        session.assets.prefab(CONFIRM_VIEW),
        session.assets.prefab(TABS_VIEW),
        session.assets.prefab(TAB_FOOTER_VIEW),
        session.assets.prefab(COLLECTION_VIEW),
        session.assets.prefab(RANKINGS_VIEW),
      ]);
      st = {
        arena,
        status: undefined,
        gd,
        player,
        contest: undefined,
        icons: new Map(),
        lobby,
        join,
        info,
        confirm,
        pending: null,
        armed: null,
        squad: [],
        squadView: null,
        storeTabs: [],
        tabs,
        tabFooter,
        collection,
        rankings,
        tab: null,
        tier: 0,
        boards: new Map(),
        avatars: new Map(),
      };
      await statusNow(session);
      st.storeTabs = await arenaStoreTabs(session, st.arena);
      const a = st.arena;
      st.contest = contestOf(defs, a);
      const { icons: barIcons } = barOf(gd, player, st.contest);
      const potion = icon(gd, stamina());
      st.tier = await contestTier(session, st.contest);
      const collected = [...collectionUnits(a, player, gd).flatMap((u) => [u.portrait, ...(u.stone ? [u.stone] : [])]), ...collectionSpells(a, player, gd).map((x) => x.icon)];
      const bands = [Category.Global, Category.Club, Category.Contest].flatMap((c) => categoryBands(st!.contest, c, st!.tier));
      st.icons = await locateIcons(session.assets, [
        potion,
        icon(gd, gemItem(gd)),
        icon(gd, a.entryCost?.itemId ?? 0n),
        ...(barIcons ? [barIcons.point, barIcons.next] : []),
        ...collected,
        ...bandIcons(gd, bands),
      ]);
      const t = now();
      const timer = arenaTimer(a, t);
      applyLobby(lobby, { phase: entryOf(a, t), active: isActive(a, t), timer: { prefixKey: timer.prefixKey, left: timer.until === null ? null : timer.until - t }, leaderboard: leaderboardAvailable(a, t) }, loc);
      // the stamina potion's picture rides on the lobby's hidden mutator image (it stays hidden), so it is loaded with
      // the scene for the costs bound later
      setTexture(lobby.root.find(`${LOBBY.mutator}/DataImage`), st.icons.get(potion));
      applyJoin(join, joinData(st, t), loc, st.icons);
      applyInfo(info, a.infoBodyKey || "LTA_INFO_BODY", loc);
      applyConfirm(confirm, { gems: 0, gemIcon: icon(gd, gemItem(gd)), affordable: true, fromBattle: true }, loc, st.icons);
      for (const p of [join, info, confirm]) p.root.active = false;
      // the units / rewards popup: closed, or open on the units before the arena starts (its preview)
      st.tab = entryOf(a, t) === "preview" ? unitsTab(true) : null;
      bindTabs(st, session, t);
      return [lobby, tabs, collection, rankings, tabFooter, join, info, confirm];
    },

    bindSquad(squad, picked) {
      const s = st;
      if (!s) return;
      const t = now();
      const a = s.arena;
      if (s.armed?.kind === "slot" && !picked.units.includes(s.armed.unit)) disarm();
      s.squad = [...picked.units];
      s.squadView = squad;
      const p = entryOf(a, t);
      const item = stamina();
      const bb = battleButton(a, s.status, s.player, s.gd, picked.units, true, t);
      const button: FooterButton =
        p === "preview"
          ? { kind: "preview", startsIn: Number(a.startTime) - t }
          : p === "celebrate"
            ? { kind: "celebrate" }
            : { kind: "squad", button: bb, costIcon: bb.kind === "join" ? icon(s.gd, bb.cost.item) : bb.gems > 0 ? icon(s.gd, gemItem(s.gd)) : icon(s.gd, item) };
      const { bar, icons: barIcons } = barOf(s.gd, s.player, s.contest);
      const footer = { button, anyFilled: picked.units.length > 0, bar, barIcons, pack: dailyPack(s.player, s.gd, t), confirming: isArmed({ kind: "battle" }) };
      for (const v of [squad, s.tabFooter]) {
        bindFooter(v, footer, loc, s.icons);
        setActive(v.root.find(FOOTER.store), s.storeTabs.length > 0);
      }
      const have = Number(owned(s.player, item));
      const slots: (SlotStamina | null)[] = picked.units.map((u) => {
        const state = unitStamina(a, s.status, u, t);
        const us = s.status?.unitStaminaData.find((x) => x.unitId === u);
        const c = refreshCost(a, s.status, u);
        const gems = c > have ? gemPrice(s.gd, item, c - have) : 0;
        return {
          state,
          left: Number(us?.cooldownTime ?? 0n) - t,
          refreshed: Number(us?.timesRefreshed ?? 0n),
          refreshes: a.staminaData?.staminaCost.length ?? 0,
          cost: c > 0 ? (gems > 0 ? { count: gems, icon: icon(s.gd, gemItem(s.gd)) } : { count: c, icon: icon(s.gd, item) }) : null,
          bonus: a.unitBonus.some((b) => b.unitList.includes(u)),
          confirming: isArmed({ kind: "slot", unit: u }),
        };
      });
      bindSlots(squad, slots, loc, s.icons);
      expose("footer", footerTexts(squad));
      expose("phase", p);
      expose("joined", s.status?.entryFeePaid ?? false);
    },

    tap(on, ctx) {
      const s = st;
      if (!s) return false;
      const [lobby = [], tabs = [], collection = [], rankings = [], tabFooter = [], join = [], info = [], confirm = []] = on;
      const session = ctx.nav.session;
      const hit = (hits: UiNode[], tree: UiTree, path: string) => hits.includes(tree.root.find(path));
      // a tap outside a popup's windows closes it
      const outside = (hits: UiNode[], tree: UiTree, scrim: string, ...windows: string[]) => tappedOutside(hits, tree.root.find(scrim), ...windows.map((w) => tree.root.find(w)));
      if (s.tab && !s.info.root.active && !s.confirm.root.active && !s.join.root.active) {
        // the popup's views over the squad select take every tap while it is open
        void collection;
        void rankings;
        tabTap(ctx, tabs, ctx.pressedExtra === TAB_FOOTER_EXTRA ? tabFooter : []);
        return true;
      }
      if (s.info.root.active) {
        if (hit(info, s.info, INFO.close) || outside(info, s.info, INFO.scrim, INFO.window)) {
          show(s.info, false);
          ctx.redraw();
        }
        return true;
      }
      if (s.confirm.root.active) {
        if (hit(confirm, s.confirm, CONFIRM.close) || hit(confirm, s.confirm, CONFIRM.notEnoughClose) || outside(confirm, s.confirm, CONFIRM.scrim, CONFIRM.buy, CONFIRM.notEnough)) {
          show(s.confirm, false);
          s.pending = null;
          ctx.redraw();
        } else if (hit(confirm, s.confirm, CONFIRM.buyGems)) {
          show(s.confirm, false);
          s.pending = null;
          ctx.nav.push(store);
        } else if (hit(confirm, s.confirm, CONFIRM.button) && s.pending) {
          const { units, fromBattle } = s.pending;
          s.pending = null;
          show(s.confirm, false);
          refreshOrSay(session, ctx, units, gemsFor(units), fromBattle ? () => ctx.battle() : undefined);
        }
        return true;
      }
      if (s.join.root.active) {
        if (hit(join, s.join, JOIN.close) || hit(join, s.join, JOIN.notEnoughClose) || outside(join, s.join, JOIN.scrim, JOIN.window, JOIN.notEnough)) {
          show(s.join, false);
          ctx.redraw();
        } else if (hit(join, s.join, JOIN.buyMore)) {
          show(s.join, false);
          ctx.nav.push(store);
        } else if (hit(join, s.join, JOIN.info)) {
          show(s.info, true);
          ctx.redraw();
        } else if (hit(join, s.join, JOIN.join)) {
          void sendOnce(session, ltaKeys.join(s.arena), LIGHT_SCRIM, async (send) => {
            const res = await send.call(
              "limited_time_arena_registration",
              create(LimitedTimeArenaRegistrationRequestSchema, { arenaDefinitionId: s.arena.definitionId, startTime: s.arena.startTime }),
              LimitedTimeArenaRegistrationResponseSchema,
            );
            if (res.inventoryDelta) await session.applyPlayer({ delta: res.inventoryDelta });
            s.player = await session.player();
            await statusNow(session);
            show(s.join, false);
            ctx.rebind();
          }).catch((e: unknown) => {
            ctx.nav.log(e);
          });
        }
        return true;
      }
      // the lobby's buttons
      // EMOTES: the collection on its emotes tab
      if (hit(lobby, s.lobby, LOBBY.emotes)) {
        ctx.nav.push((n) => rosterScreen(n, { start: { tab: InventoryTab.Emotes, choices: [], scroll: 0 } }));
        return true;
      }
      if (hit(lobby, s.lobby, LOBBY.units)) {
        openTab(ctx, unitsTab());
        return true;
      }
      if (hit(lobby, s.lobby, LOBBY.rewards)) {
        // REWARDS while the leaderboard is not available, LEADERBOARDS while it is (the lobby shows one of them)
        openTab(ctx, rankingsTab(s.contest, leaderboardAvailable(s.arena, now())));
        return true;
      }
      if (hit(lobby, s.lobby, LOBBY.mutator)) {
        // the arena's mutators in their details popup
        ctx.nav.push(activeMutatorPopup(s.arena.mutators, "LTA_ACTIVE_MUTATOR_DETAILS"));
        return true;
      }
      // the footer's buttons and the slots' REFRESH (on the squad view)
      const squad = ctx.onSquad;
      const sv = s.squadView;
      if (!sv) return false;
      const at = (path: string) => squad.includes(sv.root.find(path));
      if (footerTap(at, ctx)) return true;
      const i = sv.root.find(LTA_SQUAD_PATHS.units).children.findIndex((slot) => slot.active && squad.includes(slot.find(LTA_SLOT.refresh)));
      if (i >= 0) {
        const unit = s.squad[i];
        if (unit === undefined || session.requests.has(ltaKeys.refresh(s.arena))) return true;
        const gems = gemsFor([unit]);
        const what = refreshTap(gems, owned(s.player, gemItem(s.gd)), !pref.get());
        if (what.buttonConfirm && !isArmed({ kind: "slot", unit })) {
          arm({ kind: "slot", unit }, ctx);
          return true;
        }
        disarm();
        if (what.popup) {
          ctx.rebind();
          openConfirm(ctx, [unit], false);
          return true;
        }
        refreshOrSay(session, ctx, [unit], gems);
        return true;
      }
      return false;
    },

    async beforeStart(session, squad, ctx) {
      const s = st;
      if (!s || phase() !== "lobby") return false;
      if (session.requests.has(ltaKeys.refresh(s.arena)) || session.requests.has(ltaKeys.join(s.arena))) return false;
      const t = now();
      s.player = await session.player();
      const b = battleButton(s.arena, s.status, s.player, s.gd, squad.units, true, t);
      const what = battleTap(b, owned(s.player, gemItem(s.gd)), !pref.get());
      if ("join" in what) {
        applyJoin(s.join, joinData(s, t), session.loc, s.icons);
        show(s.join, true);
        ctx.redraw();
        return false;
      }
      if ("alert" in what) {
        ctx.refuse(plainText(session.loc.t(what.alert)));
        return false;
      }
      if ("start" in what) return true;
      if (what.buttonConfirm && !isArmed({ kind: "battle" })) {
        arm({ kind: "battle" }, ctx);
        return false;
      }
      disarm();
      if (what.popup) {
        ctx.rebind();
        openConfirm(ctx, what.refresh, true);
        return false;
      }
      return refresh(session, ctx, what.refresh, what.withGems);
    },
  };
}

/** the player's tier in the arena's contest (its contest group's rank rewards); 0 when it is not known */
async function contestTier(session: Session, def: LeaderboardChallengeDefinition | undefined): Promise<number> {
  if (!def) return 0;
  const r = await read(session, "get_current_leaderboard_challenges", create(GetCurrentLeaderboardChallengesRequestSchema, {}), GetCurrentLeaderboardChallengesResponseSchema, NO_SCRIM).catch(() => null);
  return r?.currentStatuses.find((x) => x.challengeId === def.definitionId && x.startTime === def.startTime)?.personalChallengeTier ?? 0;
}

/** where the popup's footer is among the arena's extra views (load's list) */
const TAB_FOOTER_EXTRA = 4;

/** The units / rewards popup's views for its state (all hidden while it is closed). */
function bindTabs(s: ArenaState, session: Session, t: number): void {
  const tab = s.tab;
  for (const v of [s.tabs, s.tabFooter, s.collection, s.rankings]) v.root.active = false;
  if (!tab) return;
  const lb = leaderboardAvailable(s.arena, t);
  // each view shows once it is bound: never its prefab's template cards and texts
  applyTabs(s.tabs, tab, availableCategories(s.contest), lb);
  if (tab.category === Category.Units) {
    const requirement = restrictionText(restrictionLines(s.gd, session.loc, s.player, Number(s.arena.battleRestriction))).trimEnd();
    applyCollection(s.collection, { tab: tab.units, units: collectionUnits(s.arena, s.player, s.gd), spells: collectionSpells(s.arena, s.player, s.gd), requirement }, rosterLook(s.gd), s.icons);
    s.collection.root.active = true;
  } else {
    const board = BOARD_OF[tab.category];
    applyRankings(s.rankings, { tab: tab.rankings, board, bands: categoryBands(s.contest, tab.category, s.tier), entries: s.boards.get(board) ?? null }, session.loc, s.gd, { avatars: s.avatars, icons: s.icons });
    s.rankings.root.active = true;
  }
  s.tabs.root.active = true;
  s.tabFooter.root.active = true;
}

/** The arena: its squad select (the arena's own squad view) under the lobby; its preview before the start. */
export function arenaScreen(nav: Nav, arena: LimitedTimeArena): Screen {
  const loc = nav.session.loc;
  const extras = arenaExtras(arena, loc);
  return squadScreen(nav, () =>
    ltaTarget(
      arena,
      loc,
      {
        ...extras,
        waiting: {
          view: "ui_view_matchmakingpopupview",
          bind: (popup) => applyMatchmakingBindings(popup, loc),
          cancel: "Overlay Canvas/Cancel Button",
          onCancel: async (session) => {
            await sendOnce(session, "cancel matchmaking", NO_SCRIM, (send) => send.call("cancel_matchmaking", create(CancelMatchmakingRequestSchema, {}), CancelMatchmakingResponseSchema));
          },
        },
      },
      (session, end) => ltaResult(session, arena, end),
      LTA_SQUAD,
    ),
  );
}

// --- results -------------------------------------------------------------------------------------------------------

/** The arena battle's results: victory or defeat, both players, the score lines, the arena's time left; LOBBY leaves. */
export async function ltaResult(session: Session, arena: LimitedTimeArena, end: BattleOutcome<LimitedTimeArenaBattleResultResponse>, now: () => number = nowS): Promise<BattleResultView> {
  const [gd, player, defs, view] = await Promise.all([session.gamedata(...LTA_TABLES), session.player(), fetchContests(session).catch(() => []), session.assets.prefab(RESULTS_VIEW)]);
  const r = end.response;
  const contest = contestOf(defs, arena);
  const { bar, icons: barIcons } = barOf(gd, player, contest);
  const pointIcon = contest?.milestoneRewards ? icon(gd, contest.milestoneRewards.milestonePointItemId) : "";
  const t = now();
  const avatars = [r?.profile?.avatarId ?? player.avatarId, r?.opponentProfile?.avatarId ?? 0n].map((id) => (id ? avatarIcon(gd, id) : undefined));
  const icons = await locateIcons(session.assets, [pointIcon, ...(barIcons ? [barIcons.point, barIcons.next] : []), ...avatars.filter((a): a is string => !!a)]);
  applyResults(
    view,
    {
      won: end.won,
      draw: end.draw === true,
      local: { name: r?.profile?.username ?? player.username, club: r?.profile?.clubName ?? "", ...(avatars[0] ? { avatar: avatars[0] } : {}) },
      other: r?.opponentProfile ? { name: r.opponentProfile.username, club: r.opponentProfile.clubName, ...(avatars[1] ? { avatar: avatars[1] } : {}) } : null,
      lines: (r?.combatPoints ?? []).map((c) => ({ type: c.type, points: c.points, labelKey: combatPointKey(c.type), progression: isProgression(c.type) })),
      pointIcon,
      endsIn: inCelebration(arena, t) || t >= Number(arena.endTime) ? null : Number(arena.endTime) - t,
      bar,
      barIcons,
      pack: dailyPack(player, gd, t),
    },
    session.loc,
    icons,
  );
  const images = await sceneImages(session.assets, [view]);
  const texts = resultsTexts(view);
  expose("results", texts);
  return {
    trees: [view],
    images,
    continueNode: () => view.root.find(RESULTS.confirm),
    tap: (on) => (on.includes(view.root.find(RESULTS.confirm)) ? "leave" : undefined),
    texts: () => texts,
  };
}

// --- celebration ---------------------------------------------------------------------------------------------------

interface CelebrateScene extends Scene {
  arena: LimitedTimeArena;
  status: LimitedTimeArenaStatus | undefined;
  /** the arena's store tabs the store has (its footer's STORE) */
  storeTabs: bigint[];
}

/** the first pending reward not claimed yet (one chest of the original each) */
export const nextReward = (status: LimitedTimeArenaStatus | undefined) => status?.pendingRewards.find((p) => !p.rewardClaimed);

/**
 * Claims one pending reward (the original opens one chest per tap), once however often it is tapped (the session's
 * lock); marks it claimed. "busy": that claim is already out; null: nothing left to claim.
 */
export async function claimNext(session: Session, status: LimitedTimeArenaStatus | undefined): Promise<Granted[] | "busy" | null> {
  const reward = nextReward(status);
  if (!reward) return null;
  const got = await claimOnce(session, ltaKeys.claim(reward.rewardId), LIGHT_SCRIM, (send) =>
    send.call("claim_limited_time_arena_reward", create(LimitedTimeArenaClaimRewardRequestSchema, { pendingRewards: [reward] }), LimitedTimeArenaClaimRewardResponseSchema),
  );
  if (got !== "busy") reward.rewardClaimed = true;
  return got;
}

/** EXTRA REWARDS: limited_time_arena_rewards_increase once (the session's lock); "busy" while one is out. */
export async function raiseRewards(session: Session, arena: LimitedTimeArena): Promise<Granted[] | "busy"> {
  return claimOnce(session, ltaKeys.increase(arena), LIGHT_SCRIM, (send) =>
    send.call("limited_time_arena_rewards_increase", create(LimitedTimeArenaRewardsIncreaseRequestSchema, { id: { definitionId: arena.definitionId, startTime: arena.startTime } }), LimitedTimeArenaRewardsIncreaseResponseSchema),
  );
}

/**
 * The arena's celebration: its rank rewards (each tap on the view claims the next pending one: the original's chests
 * are 3D, one chest a tap), EXTRA REWARDS raises them before they are claimed.
 */
export function celebrateScreen(nav: Nav, arena: LimitedTimeArena): Screen {
  const view = new ViewCanvas<CelebrateScene>("lta-celebrate", "summoner showdown celebration");
  const stopHud = followHeader(nav, view);
  const load = async (session: Session): Promise<CelebrateScene> => {
    const [gd, player, { statuses }, tree, hud] = await Promise.all([
      session.gamedata(...LTA_TABLES),
      session.player(),
      fetchArenas(session),
      session.assets.prefab(CELEBRATE_VIEW),
      session.assets.prefab(HUD_VIEW),
    ]);
    const status = statusOf(statuses, arena);
    const storeTabs = await arenaStoreTabs(session, arena);
    setActive(tree.root.find(CELEBRATE.store), storeTabs.length > 0);
    const pending = (status?.pendingRewards ?? []).filter((p) => !p.rewardClaimed);
    const cost = arena.rewardsIncreaseCost;
    const icons = await locateIcons(session.assets, cost ? [icon(gd, cost.itemId)] : []);
    applyCelebrate(tree, { increase: cost && pending.length && !status?.rewardsIncrease ? { count: Number(cost.count), icon: icon(gd, cost.itemId) } : null }, session.loc, icons);
    applyHudBindings(hud, player, await hudFor(session.assets, gd, player, "lta", { items: [Number((gd.single("constants").currencyIds as Record<string, unknown> | undefined)?.ltaStamina ?? 0)] }));
    expose("celebrate", { pending: pending.length, increase: tree.root.find(CELEBRATE.increase).active });
    return { trees: [tree, hud], images: await sceneImages(session.assets, [tree, hud]), arena, status, storeTabs };
  };
  view.run(() => load(nav.session), "the celebration", (e) => nav.log(e));
  const failed = (e: unknown) => nav.log(e);
  view.onPointer({
    tap(x, y) {
      const scene = view.scene;
      if (!scene) return;
      const [tree, hud] = scene.trees as [UiTree, UiTree];
      const onHud = view.hitsIn(1, x, y);
      if (onHud.includes(hud.root.find(HUD_BACK))) return nav.back();
      if (onHud.includes(hud.root.find(HUD_HOME))) return nav.home();
      const on = view.hitsIn(0, x, y);
      const session = nav.session;
      if (on.includes(tree.root.find(CELEBRATE.store))) {
        if (scene.storeTabs.length) nav.push(ltaStoreScreen(scene.storeTabs));
        return;
      }
      if (on.includes(tree.root.find(CELEBRATE.increase))) {
        void raiseRewards(session, arena)
          .then((got) => {
            if (got !== "busy") nav.replace((n) => celebrateScreen(n, arena));
          })
          .catch(failed);
        return;
      }
      void claimNext(session, scene.status)
        .then((got) => {
          if (got === null || got === "busy") return;
          if (!nextReward(scene.status)) setActive(tree.root.find(CELEBRATE.increase), false);
          view.draw();
          // the claimed rewards open as a pack
          nav.push((n) => packOpeningScreen(n, { granted: got, again: 0n }));
        })
        .catch(failed);
    },
  });
  return { el: view.el, dispose: () => (stopHud(), view.dispose()) };
}
