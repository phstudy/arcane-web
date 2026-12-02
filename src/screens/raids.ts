// The raid screens. Club adventures (home's club adventures tile, the club hub) lists the raids the home tiles hold
// (home_get_raid_statuses) with the club's statuses (get_raid_status) and its raid rank (get_club_raid_leaderboard_rank);
// a raid opens its details: the summary (get_raid_status, get_raid_tiers_status, get_raid_club_members_damage) and the
// details, rewards and units tabs. CHOOSE DIFFICULTY opens the tier select (get_raid_tiers_status,
// get_club_item_inventory) whose START RAID asks first, then start_raid and the squad select; BATTLE opens the squad
// select of the active tier (raids-data.ts raidTarget: survivors with their kept health, the fallen and the used spells
// out), the battle ends through raid_battle_end and shows the raid's progress, then the summary again. Chests the
// player has won (get_pending_raid_rewards) open on the raid's details and are claimed with claim_pending_raid_reward.
// FORFEIT asks, then forfeit_raid. Questions are asked in the dialog (confirm-dialog.ts).
import { rewardDetailsTaps } from "./reward-details";
import { refuse } from "./refusal";
import { create } from "@bufbuild/protobuf";
import type { Screen, Session } from "../app";
import type { Gamedata, Row } from "../content/gamedata";
import { ChatPopup } from "./chat-popup";
import { raidSelectInfoPopup } from "./raid-select-info";
import { lootTableInfoPopup } from "./loot-table-info";
import {
  ChatChannelType,
  ClaimRewardRequestSchema,
  ClubRole,
  ClaimRewardResponseSchema,
  ForfeitRaidRequestSchema,
  ForfeitRaidResponseSchema,
  GetClubItemInventoryRequestSchema,
  GetClubItemInventoryResponseSchema,
  GetClubRaidLeaderboardRankRequestSchema,
  GetClubRaidLeaderboardRankResponseSchema,
  GetPendingRewardsRequestSchema,
  GetPendingRewardsResponseSchema,
  GetRaidStatusRequestSchema,
  GetRaidStatusResponseSchema,
  GetRaidTiersStatusRequestSchema,
  GetRaidTiersStatusResponseSchema,
  HomeRaidStatusesRequestSchema,
  HomeClubDungeonStatusRequestSchema,
  HomeClubDungeonStatusResponseSchema,
  InventoryItemSchema,
  HomeRaidStatusesResponseSchema,
  RaidClubMembersDamageRequestSchema,
  RaidClubMembersDamageResponseSchema,
  RaidType,
  StartRaidRequestSchema,
  StartRaidResponseSchema,
  type InventoryItem,
  type PendingRaidReward,
  type Player,
  type RaidBattleEndResponse,
  type RaidClubMembersDamage,
  type RaidDefinition,
  type RaidStatus,
  type RaidTier,
  type TierStatus,
} from "../gen/serverproto_pb";
import { formatTimeLeft } from "../ui/time-format";
import type { ImageRef, UiNode, UiTree } from "../ui/tree";
import { rewardChestScreen, type ChestOptions } from "./reward-chest";
import { motion, motionNow } from "../motion/clock";
import { enemyStatusSequence } from "../motion/recipes";
import type { Sequence } from "../motion/tween";
import { showRenderTexture } from "../ui/render-texture";
import type { RaidShowcaseData } from "../content/raid-showcase";
import type { PostShaders } from "../content/post-shaders";
import { rafTicker, type Ticker } from "./unit-details";
import { ConfirmDialog, type Question } from "./confirm-dialog";
import { locateIcons } from "./bind";
import { CAMPAIGN_TABLES, eligibleUnit } from "./campaign-data";
import { restrictionLines, RESTRICTION_TABLES } from "./restriction-labels";
import { abbreviated } from "../ui/number-format";
import { applyHudBindings, HUD_BACK, HUD_HOME, HUD_VIEW } from "./home-bindings";
import { followHeader } from "./header-energy";
import { hudFor } from "./hud-config";
import { keepingContent, popupView, type BattleOutcome, type BattleResultView, type Nav, type ScreenFactory } from "./nav";
import { raidLeaderboardScreen } from "./raid-leaderboard";
import { BoardKind } from "./raid-leaderboard-data";
import {
  applyDetailsBindings,
  applyEnemyBindings,
  cardPart,
  enemyCards,
  enemyTexts,
  TAB_LISTS,
  sectionAt,
  sectionShown,
  setSectionShown,
  applyProgressBindings,
  applyRewardsBindings,
  applySelectBindings,
  applySummaryBindings,
  applyTabBindings,
  applyTierBindings,
  showTierPanel,
  applyUnitsBindings,
  DETAILS_VIEW,
  detailsTexts,
  hudItemsOf,
  PROGRESS,
  PROGRESS_VIEW,
  progressTexts,
  REWARDS,
  REWARDS_VIEW,
  rewardsTexts,
  SELECT,
  SELECT_VIEW,
  selectTexts,
  SUMMARY,
  SUMMARY_VIEW,
  summaryTexts,
  TAB_ORDER,
  TABS,
  TABS_VIEW,
  TIER,
  TIER_VIEW,
  TIER_PANELS,
  TIERS,
  tierText,
  TIER_REWARD,
  tierTexts,
  UNITS_VIEW,
  unitsTexts,
  type RaidTab,
  type TierCard,
  type TierSpell,
  type TierUnit,
} from "./raids-bindings";
import { expeditionCards, expeditionFloors } from "./expeditions";
import { clubDungeonScreen, clubDungeonUnlocked } from "./club-dungeon";
import { dungeonCard } from "./club-dungeon-data";
import { bossAuraIcons, detailsSections, enemyList, forfeitQuestion, heroStates, initialEnemyStages, raidCards, raidTarget, raidUnitOrder, selectEnemy, selectionStages, showcaseEnvironment, showcasePhase, summaryState, tierName, tierTap, type EnemyList, type EnemyStage, type RaidCard } from "./raids-data";
import { readPlayerPref, writePlayerPref } from "../prefs";
import { RaidShowcaseWorld } from "../three/raid-showcase-world";
import { postPrograms } from "../three/unity-post";
import { bundleOfName } from "./raid-cinematic-flow";
import { clubListScreen } from "./club-list";
import { claimOnce } from "./reward-claims";
import { rewardsOf } from "./reward-items";
import type { Loc } from "../content/loc";
import { portraitOf, rosterCards, rosterLook } from "./roster-bindings";
import { COLLECTION_TABLES } from "./collection-data";
import { SPELL_TABLES } from "./spell-collection";
import { allowedSpellDefs, allowedUnitDefs } from "./restriction-defs";
import { spellAllowed } from "./squad-spells";
import { ownedBy } from "./unit-upgrades";
import { squadScreen } from "./squad-select";
import { openExchange, storeScreen } from "./store";
import { milestoneScreen } from "./towers";
import { HorizontalScroll, VerticalScroll } from "../ui/scroll";
import { fetchMissingImages } from "./view-parts";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";
import { raidAuraOf, raidAuraPopup } from "./raid-aura-popup";
import { within } from "../ui/hit";
import { LIGHT_SCRIM, NO_SCRIM, read, sendOnce } from "../server-requests";
import { raidCinematicScreen } from "./raid-cinematic";
import { cinematicDue, startChain, type SeenRaids } from "./raid-cinematic-flow";
import { serverNow } from "../net/server-clock";

declare global {
  interface Window {
    /** what the raid screens show, on pages opened with ?e2e (read by the end-to-end test) */
    __arcaneRaids?: { screen: string; texts: Record<string, unknown>; notice: string; dialog: ReturnType<ConfirmDialog["texts"]> };
    /** the raid summary's showcase scene, on pages opened with ?e2e: its bundle and whether its model `name` shows */
    __arcaneRaidShowcase?: { bundle: string; shown(name: string): boolean };
  }
}

const RAID_TABLES = [...new Set([...CAMPAIGN_TABLES, ...COLLECTION_TABLES, ...SPELL_TABLES, ...RESTRICTION_TABLES])];
const now = serverNow;

/**
 * A tier's units and spells panels: what its restriction lets in, owned or not (the gamedata's when not), in the game's
 * order; each marked let in (owned and passing the tier's filters) and named by the tier.
 */
function tierLists(gd: Gamedata, player: Player, restriction: number, loc: Loc): { units: TierUnit[]; spells: TierSpell[] } {
  const r = gd.byId("battleRestriction").get(restriction);
  if (!r) return { units: [], spells: [] };
  const req = (r.squadRequirement as Row | undefined) ?? {};
  const named = (k: string) => new Set(((req[k] as unknown[] | undefined) ?? []).map(Number));
  const namedUnits = named("units");
  const namedSpells = named("spells");
  const defs = allowedUnitDefs(gd, player, r);
  const cards = new Map(rosterCards(defs.flatMap((u) => (u.owned ? [u.owned] : [])), gd).map((c) => [Number(c.definitionId), c]));
  const units = defs.map((u) => ({
    card: cards.get(u.id) ?? { definitionId: BigInt(u.id), level: 1, rarity: Number(u.row.unlockRarity ?? 1), gearTier: 1, portrait: portraitOf(u.row, 0n), stone: null },
    owned: !!u.owned,
    allowed: !!u.owned && eligibleUnit(gd, restriction, u.owned),
    required: namedUnits.has(u.id),
  }));
  const spells = allowedSpellDefs(gd, player, r, ownedBy(player), loc).map((e) => ({
    card: { definitionId: BigInt(e.id), level: Math.max(1, e.level), icon: String(e.def.icon ?? "") },
    allowed: !!e.owned && spellAllowed(gd, restriction, e.owned),
    required: namedSpells.has(e.id),
  }));
  return { units, spells };
}

export interface RaidOptions {
  /** the time in epoch seconds */
  now?: () => number;
  /** drives the summary's showcase scene (default: animation frames) */
  ticker?: Ticker;
  /** the club list a player outside a club is offered (FIND CLUBS) */
  clubs?: ScreenFactory;
}

/** the club dungeon's card: today's attempts and the dungeon's end (home_club_dungeon_status; none outside a club) */
async function clubDungeonCards(session: Session, gd: Gamedata, inClub: boolean): Promise<RaidCard[]> {
  const home = inClub ? await read(session, "home_club_dungeon_status", create(HomeClubDungeonStatusRequestSchema, {}), HomeClubDungeonStatusResponseSchema, NO_SCRIM) : undefined;
  await gd.use("raidConstants");
  return [dungeonCard(home, String(gd.single("raidConstants").clubDungeonPreviewImagePath ?? ""))];
}

/** the raids the home tiles hold (the client keeps them from there), in their sort order */
async function fetchDefinitions(session: Session): Promise<RaidDefinition[]> {
  const res = await read(session, "home_get_raid_statuses", create(HomeRaidStatusesRequestSchema, {}), HomeRaidStatusesResponseSchema, NO_SCRIM);
  return [...res.raidDefinitions].sort((a, b) => a.sortOrder - b.sortOrder);
}

async function fetchStatuses(session: Session, ids: bigint[], detail = false): Promise<RaidStatus[]> {
  const res = await read(session, "get_raid_status",
    create(GetRaidStatusRequestSchema, { raidIds: ids, ...(detail ? { getUnitSpellStatus: true, initializeMilestones: true } : {}) }),
    GetRaidStatusResponseSchema,
    NO_SCRIM,
  );
  return res.raidStatus;
}

async function fetchTiers(session: Session, raidId: bigint): Promise<TierStatus[]> {
  const res = await read(session, "get_raid_tiers_status", create(GetRaidTiersStatusRequestSchema, { raidId }), GetRaidTiersStatusResponseSchema, LIGHT_SCRIM);
  return res.status?.statuses ?? [];
}

async function fetchPending(session: Session): Promise<PendingRaidReward[]> {
  return (await read(session, "get_pending_raid_rewards", create(GetPendingRewardsRequestSchema, {}), GetPendingRewardsResponseSchema, NO_SCRIM)).pendingRewards;
}

async function fetchDamage(session: Session, raidId: bigint, tierIndex: number): Promise<RaidClubMembersDamage[]> {
  const res = await read(session, "get_raid_club_members_damage", create(RaidClubMembersDamageRequestSchema, { raidIdentifier: { raidId, tierIndex } }), RaidClubMembersDamageResponseSchema, NO_SCRIM);
  return res.damageResults;
}

/**
 * the header: back, home and the raid's own items (the first shown rightmost), a club item counted from the club's
 * inventory against the club's total
 */
async function raidHud(session: Session, gd: Gamedata, player: Player, ids: number[], clubItems: readonly InventoryItem[], currencies: number[] = []): Promise<UiTree> {
  const hud = await session.assets.prefab(HUD_VIEW);
  const counts = new Map(ids.flatMap((id) => (clubItems.some((c) => Number(c.id) === id) || clubCurrency(gd, id) ? [[id, clubItems.filter((c) => Number(c.id) === id).reduce((t, c) => t + c.count, 0n)] as const] : [])));
  applyHudBindings(hud, player, await hudFor(session.assets, gd, player, "raids", { items: ids, currencies, counts }));
  return hud;
}

/** whether the item is one of the club's currencies (gamedata constants.currencyIds.clubCurrencies): the club holds it */
function clubCurrency(gd: Gamedata, id: number): boolean {
  const list = ((gd.single("constants").currencyIds as { clubCurrencies?: { itemId?: number }[] } | undefined)?.clubCurrencies ?? []);
  return list.some((c) => Number(c.itemId ?? 0) === id);
}

/** a tier restriction's unit filter (none: no restriction) */
function requirementsOf(gd: Gamedata, id: bigint): { rarity: number; gear: number; level: number } | null {
  const r = id ? gd.byId("battleRestriction").get(Number(id)) : undefined;
  if (!r) return null;
  const f = (r.unitFilter ?? {}) as { rarity?: number; gearTier?: number; level?: number };
  return { rarity: Number(f.rarity ?? 0), gear: Number(f.gearTier ?? 0), level: Number(f.level ?? 0) };
}

const itemName = (gd: Gamedata, session: Session, id: bigint) => session.loc.t(String(gd.byId("inventoryItem").get(Number(id))?.name ?? ""));

/** the screen's notice and its test hook */
/** The screen's notice, its end-to-end hook and its question dialog (confirm-dialog.ts), which takes taps first. */
function noticeAndHook(view: ViewCanvas<Scene>, session: Session, screen: string, texts: () => Record<string, unknown> | null) {
  let notice = "";
  const publish = () => {
    const t = texts();
    if (t && exposeForTests()) window.__arcaneRaids = { screen, texts: t, notice, dialog: dialog.texts() };
  };
  const say = (text: string) => {
    notice = text;
    if (text) refuse(session.assets, view, text, "default");
    publish();
  };
  const dialog = new ConfirmDialog(session.assets, session.loc, {
    get scene() {
      return view.scene;
    },
    invalidate: () => {
      view.invalidate();
      publish();
    },
    hitsIn: (i, x, y) => view.hitsIn(i, x, y),
  });
  /** asks; `then` runs once the player takes the action */
  const confirm = (q: Question, then: () => void) => void dialog.ask(q, then).catch((e: unknown) => console.error(e));
  return { say, publish, dialog, confirm };
}

// ---- club adventures ----------------------------------------------------------------------------------------------

interface SelectScene extends Scene {
  trees: [view: UiTree, hud: UiTree];
  defs: RaidDefinition[];
  statuses: RaidStatus[];
  /** the club dungeon's card follows the expedition's */
  dungeon: boolean;
}

export function raidSelectScreen(nav: Nav, options: RaidOptions = {}): Screen {
  const session = nav.session;
  const clock = options.now ?? now;
  const view = new ViewCanvas<SelectScene>("raids", "club adventures");
  const stopHud = followHeader(nav, view);
  const { say, publish, dialog, confirm } = noticeAndHook(view as unknown as ViewCanvas<Scene>, session, "select", () => (view.scene ? selectTexts(view.scene.trees[0]) : null));
  const clubs = options.clubs ?? ((n: Nav) => clubListScreen(n));
  let scroll: HorizontalScroll | null = null;
  view.afterDraw = (laid) => scroll?.measure(laid[0]!);
  const chat = new ChatPopup(session, { view: view as unknown as ViewCanvas<Scene>, say, log: (e) => nav.log(e) });
  view.run(
    async () => {
      const [gd, player, defs] = await Promise.all([session.gamedata(...RAID_TABLES), session.player(), fetchDefinitions(session)]);
      const inClub = player.clubId !== "";
      const [statuses, rank, , clubItems] = await Promise.all([
        inClub ? fetchStatuses(session, defs.map((d) => d.id)) : Promise.resolve([] as RaidStatus[]),
        inClub ? read(session, "get_club_raid_leaderboard_rank", create(GetClubRaidLeaderboardRankRequestSchema, {}), GetClubRaidLeaderboardRankResponseSchema, NO_SCRIM) : Promise.resolve(null),
        inClub ? fetchPending(session) : Promise.resolve([]),
        inClub ? read(session, "get_club_item_inventory", create(GetClubItemInventoryRequestSchema, {}), GetClubItemInventoryResponseSchema, NO_SCRIM).then((r) => r.clubItemInventory) : Promise.resolve([] as InventoryItem[]),
      ]);
      const v = await session.assets.prefab(SELECT_VIEW);
      // the club expedition's card follows the raids
      // (the expedition failing to load leaves its card out, not the raids)
      const expedition = await expeditionCards(session, inClub).catch((e: unknown) => (nav.log(e), [] as RaidCard[]));
      // the club dungeon's card follows while the dungeon is unlocked
      const dungeon = clubDungeonUnlocked(player) ? await clubDungeonCards(session, gd, inClub).catch((e: unknown) => (nav.log(e), [] as RaidCard[])) : [];
      const cards = [...raidCards(defs, statuses, clock()), ...expedition, ...dungeon];
      const icons = await locateIcons(session.assets, cards.map((c) => c.image).filter((n) => n.includes("/")));
      const entry = rank?.clubLeaderboardEntry;
      applySelectBindings(v, { cards, timers: cards.map((c) => (c.until !== null ? formatTimeLeft(c.until - clock(), session.loc) : "")), minutesLeft: cards.map((c) => (c.until !== null ? (c.until - clock()) / 60 : 0)), rank: entry?.rank ?? 0, score: entry?.currentScore ?? 0n }, session.loc, icons);
      // the header: the club coin and the raids' start costs (the club's items, against the club's totals)
      const tickets = [...new Set(defs.flatMap((d) => d.tiers.map((t) => Number(t.startCostId))))].filter((id) => gd.byId("inventoryItem").has(id));
      const clubCoin = Number((gd.single("constants").currencyIds as { club?: number } | undefined)?.club ?? 0);
      const hud = await raidHud(session, gd, player, tickets, clubItems, clubCoin ? [clubCoin] : []);
      return { trees: [v, hud], images: await sceneImages(session.assets, [v, hud]), defs, statuses, dungeon: dungeon.length > 0 };
    },
    "club adventures",
    (e) => nav.log(e),
    (scene) => {
      scroll = new HorizontalScroll(scene.trees[0].root.find(`${SELECT.list}/Viewport`), scene.trees[0].root.find(SELECT.content));
      view.draw();
      publish();
    },
  );
  const move = (px: number) => {
    if (scroll?.byPixels(px)) view.invalidate();
  };
  view.onPointer({
    drag: (dy, dx) => chat.scrollBy(dy) || move(-dx),
    wheel: (dy) => chat.scrollBy(-dy) || move(dy),
    tap(x, y) {
      const scene = view.scene;
      if (!scene || chat.tap(x, y)) return;
      if (dialog.tap(x, y)) return;
      const [sel, hud] = scene.trees;
      const onHud = view.hitsIn(1, x, y);
      if (onHud.includes(hud.root.find(HUD_BACK))) return nav.back();
      if (onHud.includes(hud.root.find(HUD_HOME))) return nav.home();
      const on = view.hitsIn(0, x, y);
      const i = sel.root.find(SELECT.content).children.findIndex((c) => on.includes(c));
      if (i >= 0 && scene.dungeon && i === scene.defs.length + 1) {
        return void session.player().then((p) => {
          // outside a club the original asks to find one, as for a raid; FIND CLUBS opens the club list
          if (p.clubId) return nav.push(clubDungeonScreen);
          confirm({ text: session.loc.t("RAID_SELECT_NOT_IN_CLUB_WARNING"), button: session.loc.t("RAID_SELECT_NOT_IN_CLUB_WARNING_BUTTON") }, () => nav.push(clubs));
        });
      }
      if (i >= 0 && i === scene.defs.length) {
        return void session.player().then((p) => {
          // outside a club the original asks to find one, as for a raid; FIND CLUBS opens the club list
          if (p.clubId) return nav.push(expeditionFloors);
          confirm({ text: session.loc.t("RAID_SELECT_EXPEDITION_NOT_IN_CLUB_WARNING"), button: session.loc.t("RAID_SELECT_NOT_IN_CLUB_WARNING_BUTTON") }, () => nav.push(clubs));
        });
      }
      const def = scene.defs[i];
      if (def) {
        return void session.player().then((p) => {
          // outside a club the original asks to find one; FIND CLUBS opens the club list
          if (!p.clubId) {
            return confirm({ text: session.loc.t("RAID_SELECT_NOT_IN_CLUB_WARNING"), button: session.loc.t("RAID_SELECT_NOT_IN_CLUB_WARNING_BUTTON") }, () => nav.push(clubs));
          }
          nav.push((n) => raidDetailsScreen(n, def, "summary", options));
        });
      }
      const at = (p: string) => on.includes(sel.root.find(p));
      if (at(SELECT.chat)) return void session.player().then((p) => chat.show(ChatChannelType.CLUB_CHANNEL, p)).catch((e: unknown) => nav.log(e));
      if (at(SELECT.shipments)) return openExchange(nav, "raid");
      if (at(SELECT.leaderboard)) return nav.push(popupView((n) => raidLeaderboardScreen(n, { board: { kind: BoardKind.OverallGlobal, raidId: 0n }, raids: async () => scene.defs })));
      if (at(SELECT.info)) return nav.push(raidSelectInfoPopup);
    },
  });
  return {
    el: view.el,
    dispose() {
      chat.dispose();
      stopHud();
      view.dispose();
      delete window.__arcaneRaids;
    },
  };
}

// ---- raid details -------------------------------------------------------------------------------------------------

interface DetailsScene extends Scene {
  /** the tabs (with the panel behind the tab's view), the tab's view, the header: drawn in this order */
  trees: [tabs: UiTree, content: UiTree, hud: UiTree];
  gd: Gamedata;
  status: RaidStatus | undefined;
  tiers: TierStatus[];
  damage: RaidClubMembersDamage[];
  /** a non-sequential raid's enemy cards (unstarted and in progress; else none) */
  enemies: EnemyList | null;
  /** the player leads the club (its selection is the club's target) */
  leader: boolean;
  /** a non-sequential raid's enemies' aura icons, by definition id */
  auras: Map<bigint, ImageRef>;
}

const TAB_VIEWS: Record<RaidTab, string> = { summary: SUMMARY_VIEW, details: DETAILS_VIEW, rewards: REWARDS_VIEW, units: UNITS_VIEW };

/** the tier the details, rewards and units tabs show: the active one, else the last played, else the first */
const shownTier = (s: RaidStatus | undefined): number => Math.max(0, s?.currentlyActiveTierIndex ?? -1, s && s.currentlyActiveTierIndex < 0 ? s.lastActiveTierIndex : -1);

export function raidDetailsScreen(nav: Nav, def: RaidDefinition, tab: RaidTab = "summary", options: RaidOptions = {}): Screen {
  const session = nav.session;
  const clock = options.now ?? now;
  const view = new ViewCanvas<DetailsScene>(`raid-${tab}`, "raid details");
  rewardDetailsTaps(nav, view); // a reward list's item opens its details
  const stopHud = followHeader(nav, view);
  let disposed = false;
  const textsOf = (scene: DetailsScene): Record<string, unknown> => {
    const t = scene.trees[1];
    const own = tab === "summary" ? { ...summaryTexts(t), enemies: scene.enemies ? enemyTexts(t) : null } : tab === "details" ? detailsTexts(t) : tab === "rewards" ? rewardsTexts(t) : unitsTexts(t);
    return { tab, ...own };
  };
  const { say, publish, dialog, confirm } = noticeAndHook(view as unknown as ViewCanvas<Scene>, session, "details", () => (view.scene ? textsOf(view.scene) : null));
  const failed = (e: unknown) => {
    nav.log(e);
  };

  const bindSummary = (scene: DetailsScene, player: Player) => {
    const s = scene.status;
    const tierStatus = scene.tiers.find((t) => t.tierIndex === s?.currentlyActiveTierIndex);
    const state = summaryState(def, s, tierStatus, player.clubRole, clock());
    applySummaryBindings(
      scene.trees[1],
      {
        def,
        state,
        countdownText: state.countdown ? formatTimeLeft(state.countdown.at - clock(), session.loc) : "",
        refreshText: state.refreshAt !== null ? formatTimeLeft(state.refreshAt - clock(), session.loc) : "",
        damage: scene.damage,
        requirements: requirementsOf(scene.gd, def.tiers[s?.currentlyActiveTierIndex ?? -1]?.battleRestriction ?? 0n),
      },
      session.loc,
    );
    // a non-sequential raid's enemy cards, unstarted and in progress (the battle fought is the one selected)
    scene.leader = player.clubRole === ClubRole.LEADER_ROLE;
    if (s && def.raidType === RaidType.NON_SEQUENTIAL && state.mode !== "finished") {
      const cards = enemyCards(scene.trees[1]);
      scene.enemies = enemyList(s, scene.leader, (id) => cards.has(id));
      applyEnemyBindings(scene.trees[1], scene.enemies, scene.auras);
    }
    return state;
  };

  const load = async (): Promise<DetailsScene> => {
    const [gd, player, statuses, tiers, pending, content, tabs, clubItems] = await Promise.all([
      session.gamedata(...RAID_TABLES),
      session.player(),
      fetchStatuses(session, [def.id], true),
      fetchTiers(session, def.id),
      tab === "summary" ? fetchPending(session) : Promise.resolve([] as PendingRaidReward[]),
      session.assets.prefab(TAB_VIEWS[tab]),
      session.assets.prefab(TABS_VIEW),
      read(session, "get_club_item_inventory", create(GetClubItemInventoryRequestSchema, {}), GetClubItemInventoryResponseSchema, NO_SCRIM).then((r) => r.clubItemInventory), // the header's club items
    ]);
    const status = statuses.find((s) => s.raidId === def.id);
    if (status) session.badges.sawRaidAttempt(status.attemptId); // the raid's attempt is no longer new
    // chests won in this raid open first (claimed there, then the details again)
    const mine = pending.filter((r) => r.raidId === def.id);
    if (mine.length) {
      queueMicrotask(() => nav.push((n) => chainStart(n, mine, def.raidType)));
    }
    const damage = tab === "summary" && status && status.attemptId ? await fetchDamage(session, def.id, status.currentlyActiveTierIndex >= 0 ? status.currentlyActiveTierIndex : status.lastActiveTierIndex) : [];
    const hud = await raidHud(session, gd, player, hudItemsOf(def, gd), clubItems);
    applyTabBindings(tabs, tab);
    // a non-sequential raid's cards show their bosses' aura icons
    let auras = new Map<bigint, ImageRef>();
    if (tab === "summary" && def.raidType === RaidType.NON_SEQUENTIAL) {
      await gd.use("raidConstants");
      const byBoss = bossAuraIcons(gd.table("raidConstants")[0]);
      const found = await locateIcons(session.assets, byBoss.values());
      auras = new Map([...byBoss].flatMap(([id, icon]) => (found.has(icon) ? [[id, found.get(icon)!] as const] : [])));
    }
    const scene: DetailsScene = { trees: [tabs, content, hud], images: new Map(), gd, status, tiers, damage, enemies: null, leader: false, auras };
    const t = shownTier(status);
    const tier = def.tiers[t];
    const name = tierText(tierName(tier, t), session.loc);
    const restriction = gd.byId("battleRestriction").get(Number(tier?.battleRestriction ?? 0n));
    const rarity = Number((restriction?.unitFilter as { rarity?: number } | undefined)?.rarity ?? 0);
    if (tab === "summary") bindSummary(scene, player);
    else if (tab === "details") {
      const sections = detailsSections(tier, gd, session.loc);
      const icons = await locateIcons(session.assets, sections.flatMap((x) => x.highlights.map((h) => h.icon)));
      applyDetailsBindings(content, session.loc.t("RAID_DETAILS_HEADER", name, rarity ? session.loc.t("RAID_N_STARS_REQUIRED", rarity).trim() : ""), sections, icons);
    } else if (tab === "rewards") {
      // the highest tier first
      const rows = def.tiers
        .map((tr, i) => ({
          name: tierText(tierName(tr, i), session.loc),
          rewards: rewardsOf(tr.guaranteedRewards.map((r) => create(InventoryItemSchema, { id: r.itemId, count: BigInt(r.count) })), gd),
          chest: tr.rewardChestAsset,
        }))
        .reverse();
      const icons = await locateIcons(session.assets, rows.flatMap((r) => [...r.rewards.map((x) => x.icon), r.chest]));
      applyRewardsBindings(content, def, rows, session.loc, icons);
    } else {
      const states = status ? heroStates(status) : new Map();
      const restrictionId = Number(tier?.battleRestriction ?? 0n);
      const { allowed, others } = raidUnitOrder(player.unitInventory, (u) => eligibleUnit(gd, restrictionId, u), (u) => states.get(u.definitionId)?.alive === false, gd);
      const cards = [...rosterCards(allowed, gd, "given").map((c) => ({ ...c, eligible: true })), ...rosterCards(others, gd, "given").map((c) => ({ ...c, eligible: false }))].map((c) => {
        const st = states.get(c.definitionId);
        return st ? { ...c, health: st.alive ? st.health : 0 } : c;
      });
      const icons = await locateIcons(session.assets, cards.flatMap((c) => (c.stone ? [c.portrait, c.stone] : [c.portrait])));
      const refresh = status && status.nextUnitSpellRefreshTime ? formatTimeLeft(Number(status.nextUnitSpellRefreshTime) - clock(), session.loc) : null;
      applyUnitsBindings(content, name, cards, refresh, session.loc, rosterLook(gd), icons);
    }
    // the tab view's world-space part (its camera's backdrop) is drawn under every overlay canvas: first (once bound:
    // the bindings find its objects in the tab's view)
    const world = content.root.children.find((c) => c.name === "World Space");
    if (world) {
      content.root.children = content.root.children.filter((c) => c !== world);
      tabs.root.children = [world, ...tabs.root.children];
    }
    await fetchMissingImages(session.assets, scene, scene.trees);
    return scene;
  };

  // the tab's list scrolls up and down
  let scroll: VerticalScroll | null = null;
  view.afterDraw = (laid) => scroll?.measure(laid[1]!);
  // the summary's showcase scene: the raid's environment for its stage under the views, its phase's objects shown
  let showcase: { world: RaidShowcaseWorld; canvas: HTMLCanvasElement | null; since: number } | null = null;
  let stopShowcase = () => {};
  const showShowcase = async (scene: DetailsScene) => {
    const env = showcaseEnvironment(def, scene.status);
    if (!env) return;
    try {
      const [data, post] = await Promise.all([session.assets.raidShowcase(bundleOfName(env)), postPrograms(session.assets)]);
      if (disposed) return;
      if (!data.camera) return void filmCards(scene, data, post, env);
      const canvas = document.createElement("canvas");
      canvas.className = "world";
      canvas.setAttribute("aria-label", "raid showcase");
      const world = new RaidShowcaseWorld(canvas);
      world.resize(view.canvas.width, view.canvas.height);
      world.show(data, post);
      world.setPhase(showcasePhase(scene.status));
      view.underlay(canvas);
      showcase = { world, canvas, since: motionNow() };
      stopShowcase = (options.ticker ?? rafTicker)(() => {
        if (!showcase || disposed) return;
        canvas.width = view.canvas.width;
        canvas.height = view.canvas.height;
        showcase.world.resize(view.canvas.width, view.canvas.height);
        showcase.world.render(motionNow() - showcase.since);
      });
      if (exposeForTests()) window.__arcaneRaidShowcase = { bundle: bundleOfName(env), shown: (name) => world.modelShown(name) };
    } catch (e) {
      console.warn(`raid showcase ${env}:`, e);
    }
  };
  /** stages the enemies in the showcase scene (`seen`: a first defeat played, to remember) */
  const stageEnemies = (world: RaidShowcaseWorld, stages: readonly EnemyStage[], seen?: (id: bigint) => void) => {
    for (const st of stages) {
      if (st.queued) seen?.(st.definitionId);
      world.enemyState(String(st.definitionId), st.flags, st.queued);
    }
  };
  // a scene filming only into render textures (a non-sequential raid's) draws nothing on the screen itself: its
  // cameras film the enemy cards' pictures, each card's RawImage showing the render texture of its name
  const filmCards = (scene: DetailsScene, data: RaidShowcaseData, post: PostShaders | null, env: string) => {
    const world = new RaidShowcaseWorld(document.createElement("canvas"));
    world.show(data, post);
    world.setPhase(showcasePhase(scene.status));
    // the enemies staged as their cards lay out (a first defeat seen is remembered for the account)
    if (scene.enemies) void session.player().then((player) => {
      if (disposed) return;
      const key = (id: bigint) => `raidEnemyDefeatViewed:${id}`;
      stageEnemies(world, initialEnemyStages(scene.enemies!, (id) => readPlayerPref(player.id, key(id)) === true), (id) => writePlayerPref(player.id, key(id), true));
    });
    const since = motionNow();
    const sources = world.filmSources(() => motionNow() - since);
    for (const card of enemyCards(scene.trees[1]).values()) {
      const name = card.component("RawImage")?.renderTexture;
      const source = name ? sources.get(name) : undefined;
      if (source) showRenderTexture(card, source);
    }
    showcase = { world, canvas: null, since };
    view.invalidate();
    if (exposeForTests()) window.__arcaneRaidShowcase = { bundle: bundleOfName(env), shown: (n) => world.modelShown(n) };
  };
  view.run(load, "the raid", (e) => nav.log(e), (scene) => {
    const list = TAB_LISTS[tab];
    if (list) scroll = new VerticalScroll(scene.trees[1].root.find(list.viewport), scene.trees[1].root.find(list.content));
    view.draw();
    publish();
    if (tab === "summary") void showShowcase(scene);
  });
  const scrollBy = (px: number) => {
    if (scroll?.byPixels(px)) view.invalidate();
  };

  const reload = () => nav.replace((n) => raidDetailsScreen(n, def, tab, options));

  const battle = async (scene: DetailsScene) => {
    const player = await session.player();
    const s = scene.status;
    if (!s) return;
    const state = summaryState(def, s, scene.tiers.find((t) => t.tierIndex === s.currentlyActiveTierIndex), player.clubRole, clock());
    if (state.lockedReason) return say("key" in state.lockedReason ? session.loc.t(state.lockedReason.key) : state.lockedReason.text);
    // a non-sequential raid fights the enemy selected
    const index = def.raidType === RaidType.NON_SEQUENTIAL ? (scene.enemies?.battleIndex ?? s.playerBattleIndex) : 0;
    const before = scene.damage.find((d) => d.playerProfile?.id === player.id)?.totalDamage ?? 0n;
    nav.push(keepingContent((n) => squadScreen(n, () => raidTarget(def, s, index, raidResult(def, s, before)))));
  };

  // a tap on an enemy card: a defeated one says so (its status rises and fades), a living one becomes the selection
  const statusTweens = new Map<UiNode, Sequence>();
  const tapEnemy = (scene: DetailsScene, at: number) => {
    const s = scene.status!;
    const { list, status } = selectEnemy(scene.enemies!, at, s, scene.leader);
    const content = scene.trees[1];
    if (status) {
      const card = enemyCards(content).get(list.cards[at]!.definitionId);
      const label = card && cardPart(content, card, "_status");
      if (label && !statusTweens.get(label)?.isPlaying) {
        const info = card.components.find((c) => c.numberRefs?._fadeOutDelay !== undefined)?.numberRefs ?? {};
        let seq = statusTweens.get(label);
        if (!seq) {
          seq = motion.add(enemyStatusSequence(label, { fadeOutDelay: info._fadeOutDelay ?? 0, fadeOutDuration: info._fadeOutDuration ?? 0, moveToY: info._moveToY ?? 0 }), "scaled");
          statusTweens.set(label, seq);
        }
        seq.restart();
        view.invalidate();
      }
      return;
    }
    if (list === scene.enemies) return;
    if (showcase) stageEnemies(showcase.world, selectionStages(scene.enemies!, list));
    scene.enemies = list;
    applyEnemyBindings(content, list, undefined, false);
    view.draw();
    publish();
  };

  // a boss's aura, by the raid info of that boss (its recommended units: those the gamedata knows)
  const openAura = (scene: DetailsScene, boss: bigint) => {
    const aura = raidAuraOf(scene.gd.table("raidConstants")[0], boss);
    if (!aura) return;
    const units = aura.units.flatMap((id) => {
      const icon = scene.gd.byId("unit").get(Number(id))?.icon;
      return typeof icon === "string" && icon ? [{ id, portrait: icon }] : [];
    });
    nav.push(raidAuraPopup(aura, units));
  };

  const forfeit = async (scene: DetailsScene) => {
    const s = scene.status;
    if (!s) return;
    const tier = def.tiers[s.currentlyActiveTierIndex];
    const q = forfeitQuestion(tier, tier ? itemName(scene.gd, session, tier.startCostId) : "");
    confirm({ text: session.loc.t(q.key, ...q.args), button: session.loc.t("RAID_FORFEIT_BUTTON") }, () =>
      void claimOnce(session, `raid forfeit ${def.id}`, LIGHT_SCRIM, (send) => send.call("forfeit_raid", create(ForfeitRaidRequestSchema, { attemptId: s.attemptId }), ForfeitRaidResponseSchema))
        .then(() => !disposed && reload())
        .catch(failed),
    );
  };

  view.onPointer({
    drag: (dy) => scrollBy(-dy),
    wheel: (dy) => scrollBy(dy),
    tap(x, y) {
      const scene = view.scene;
      if (!scene) return;
      if (dialog.tap(x, y)) return;
      const [tabs, content, hud] = scene.trees;
      const onHud = view.hitsIn(2, x, y);
      if (onHud.includes(hud.root.find(HUD_BACK))) return nav.back();
      if (onHud.includes(hud.root.find(HUD_HOME))) return nav.home();
      const onTabs = view.hitsIn(0, x, y);
      const t = TAB_ORDER.find((k) => onTabs.includes(tabs.root.find(TABS[k])));
      if (t) return t === tab ? undefined : nav.replace((n) => raidDetailsScreen(n, def, t, options));
      if (tab === "details") {
        // a section's title bar shows or hides its content
        const section = sectionAt(content, view.hitsIn(1, x, y));
        if (section) {
          setSectionShown(section, !sectionShown(section));
          view.draw();
          publish();
        }
        return;
      }
      if (tab === "rewards") {
        // a tier's chest: what it may hold (the rows run from the highest tier down)
        const rows = content.root.find(REWARDS.content).children;
        const onRows = view.hitsIn(1, x, y);
        const r = rows.findIndex((row) => row.find(TIER_REWARD.chest).active && onRows.includes(row.find(TIER_REWARD.chest)));
        const i = def.tiers.length - 1 - r;
        const tr = def.tiers[i];
        if (r < 0 || !tr) return;
        return nav.push(lootTableInfoPopup({ title: tierChestTitle(tr, i, session.loc), items: tr.chestRewards, image: tr.rewardChestPopupWindowAsset }));
      }
      if (tab !== "summary") return;
      const on = view.hitsIn(1, x, y);
      if (scene.enemies && scene.status) {
        const cards = enemyCards(content);
        // a card's aura icon: its boss's aura (the card's selection stays)
        const aura = scene.enemies.cards.find((c) => {
          const card = cards.get(c.definitionId);
          const button = card?.active ? cardPart(content, card, "_auraButton") : undefined;
          return button !== undefined && button.active && within(button, on);
        });
        if (aura) return openAura(scene, aura.definitionId);
        const at = scene.enemies.cards.findIndex((c) => {
          const card = cards.get(c.definitionId);
          return card !== undefined && card.active && on.includes(card);
        });
        if (at >= 0) return tapEnemy(scene, at);
      }
      const at = (p: string) => on.includes(content.root.find(p)) && content.root.find(p).active;
      if (at(SUMMARY.start)) return nav.push((n) => raidTierScreen(n, def, options));
      if (at(SUMMARY.battle)) return void battle(scene).catch(failed);
      if (at(SUMMARY.forfeit)) return void forfeit(scene);
      if (at(SUMMARY.milestones) && def.milestoneRewardTable) return nav.push((n) => milestoneScreen(n, def.milestoneRewardTable, "raid"));
      if (at(SUMMARY.store)) return nav.push((n) => storeScreen(n, { tab: def.storeTabDeepLink }));
      if (at(SUMMARY.shipments)) return openExchange(nav, "raid", def.shipmentTabId);
      if (at(SUMMARY.leaderboard)) return nav.push(popupView((n) => raidLeaderboardScreen(n, { board: { kind: BoardKind.RaidGlobal, raidId: def.id }, raids: () => fetchDefinitions(session) })));
      if (at(SUMMARY.tickets) || at(SUMMARY.chat)) return nav.log(new Error("That is not in this client yet."));
    },
  });
  return {
    el: view.el,
    dispose() {
      disposed = true;
      stopHud();
      stopShowcase();
      showcase?.world.dispose();
      showcase = null;
      for (const seq of statusTweens.values()) seq.kill();
      view.dispose();
      delete window.__arcaneRaids;
      delete window.__arcaneRaidShowcase;
    },
  };
}

// ---- tier select ---------------------------------------------------------------------------------------------------

/** a tier's chest title: "<chest name> CHEST", the tier's name when its chest has none */
const tierChestTitle = (tier: RaidTier, i: number, loc: Loc): string => loc.t("RAID_CHEST_SUFFIX", tier.rewardChestName ? loc.t(tier.rewardChestName) : tierText(tierName(tier, i), loc));

interface TierScene extends Scene {
  trees: [view: UiTree, hud: UiTree];
  gd: Gamedata;
  tiers: TierStatus[];
  /** what the club holds (its raid tickets) */
  clubItems: InventoryItem[];
  /** the tiers' cost icons */
  icons: Map<string, ImageRef>;
}

export function raidTierScreen(nav: Nav, def: RaidDefinition, options: RaidOptions = {}): Screen {
  const session = nav.session;
  const clock = options.now ?? now;
  const view = new ViewCanvas<TierScene>("raid-tiers", "raid tier select");
  rewardDetailsTaps(nav, view); // a reward list's item opens its details
  const stopHud = followHeader(nav, view);
  let disposed = false;
  const { say, publish, dialog, confirm } = noticeAndHook(view as unknown as ViewCanvas<Scene>, session, "tiers", () => (view.scene ? tierTexts(view.scene.trees[0]) : null));
  let scroll: HorizontalScroll | null = null;
  /** each card's units / spells list scrolls on its own (by its list's content) */
  const lists = new Map<UiNode, VerticalScroll>();
  /** the list a press began on (its drags scroll it), null: the cards scroll sideways */
  let pressedList: VerticalScroll | null = null;
  view.afterDraw = (laid) => {
    scroll?.measure(laid[0]!);
    for (const l of lists.values()) l.measure(laid[0]!);
  };
  view.run(
    async () => {
      const [gd, player, tiers, clubItems, v] = await Promise.all([
        session.gamedata(...RAID_TABLES),
        session.player(),
        fetchTiers(session, def.id),
        read(session, "get_club_item_inventory", create(GetClubItemInventoryRequestSchema, {}), GetClubItemInventoryResponseSchema, NO_SCRIM).then((r) => r.clubItemInventory),
        session.assets.prefab(TIER_VIEW),
      ]);
      const restrictions = gd.byId("battleRestriction");
      const cards: TierCard[] = def.tiers.map((tier, i) => {
        const restriction = restrictions.has(Number(tier.battleRestriction)) ? restrictionLines(gd, session.loc, player, Number(tier.battleRestriction)) : null;
        return {
          name: tierText(tierName(tier, i), session.loc),
          status: tiers.find((t) => t.tierIndex === i),
          tier,
          restriction,
          costIcon: String(gd.byId("inventoryItem").get(Number(tier.startCostId))?.icon ?? ""),
          rewards: rewardsOf(tier.guaranteedRewards.map((r) => create(InventoryItemSchema, { id: r.itemId, count: BigInt(r.count) })), gd),
          chestImage: tier.rewardChestAsset,
          chestTitle: tierChestTitle(tier, i, session.loc),
          ...tierLists(gd, player, Number(tier.battleRestriction), session.loc),
        };
      });
      const icons = await locateIcons(session.assets, [...cards.flatMap((c) => [c.costIcon, c.chestImage, ...c.rewards.map((r) => r.icon), ...c.units.map((u) => u.card.portrait), ...c.spells.map((sp) => sp.card.icon)])].filter((n) => n.includes("/")));
      const start = Number(def.startTimestamp);
      applyTierBindings(v, cards, start > clock() ? formatTimeLeft(start - clock(), session.loc) : null, session.loc, icons, rosterLook(gd));
      const ticket = Number(def.tiers[0]?.startCostId ?? 0n);
      const hud = await raidHud(session, gd, player, gd.byId("inventoryItem").has(ticket) ? [ticket] : [], clubItems);
      return { trees: [v, hud], images: await sceneImages(session.assets, [v, hud]), gd, tiers, clubItems, icons };
    },
    "the raid tiers",
    (e) => nav.log(e),
    (scene) => {
      scroll = new HorizontalScroll(scene.trees[0].root.find(`${TIERS.list}/Viewport`), scene.trees[0].root.find(TIERS.content));
      view.draw();
      publish();
    },
  );

  /** START RAID asks first, with the tier's cost and the club's tickets */
  const askStart = (scene: TierScene, i: number) => {
    const tier = def.tiers[i]!;
    const icon = scene.icons.get(String(scene.gd.byId("inventoryItem").get(Number(tier.startCostId))?.icon ?? ""));
    const cost = { count: abbreviated(BigInt(tier.startCostCount)), icon, owned: abbreviated(scene.clubItems.filter((c) => c.id === tier.startCostId).reduce((t, c) => t + c.count, 0n)) };
    confirm({ title: session.loc.t("RAID_PURCHASE_CONFIRM_TITLE"), text: session.loc.t("RAID_PURCHASE_CONFIRM_BODY"), cost }, () => void start(i));
  };

  const start = async (i: number) => {
    // sent once however often START RAID is tapped while it is out (also from a tier select opened again meanwhile)
    const key = `raid start ${def.id}`;
    try {
      await sendOnce(session, key, LIGHT_SCRIM, async (send) => {
        const res = await send.call("start_raid", create(StartRaidRequestSchema, { raidId: def.id, tierIndex: i }), StartRaidResponseSchema);
        if (res.inventoryDelta) await session.applyPlayer({ delta: res.inventoryDelta });
        if (disposed) return;
        const status = res.status;
        say(session.loc.t("RAID_STARTED_TITLE"));
        // a sequential raid goes on to its squad select; leaving the battle comes back to the raid's details
        if (status && def.raidType !== RaidType.NON_SEQUENTIAL) nav.replace(keepingContent((n) => squadScreen(n, () => raidTarget(def, status, 0, raidResult(def, status, 0n)))));
        else nav.back();
      });
    } catch (e) {
      nav.log(e);
    }
  };

  const move = (px: number) => {
    if (scroll?.byPixels(px)) view.invalidate();
  };
  view.onPointer({
    press(x, y) {
      pressedList = null;
      const v = view.scene?.trees[0];
      if (!v) return;
      const on = view.hitsIn(0, x, y);
      for (const card of v.root.find(TIERS.content).children)
        for (const panel of [TIER.units, TIER.spells]) {
          const viewport = card.find(`${panel}/${panel.endsWith("Units") ? "Units" : "Spells"} Scroll Canvas/Scroll View/Viewport`);
          if (!card.find(panel).active || !on.includes(viewport)) continue;
          const content = viewport.find("Content");
          let list = lists.get(content);
          if (!list) lists.set(content, (list = new VerticalScroll(viewport, content)));
          pressedList = list;
          view.draw(); // measured before the drag moves it
        }
    },
    drag: (dy, dx) => {
      if (pressedList && Math.abs(dy) >= Math.abs(dx)) {
        if (pressedList.byPixels(-dy)) view.invalidate();
        return;
      }
      move(-dx);
    },
    wheel: (dy) => move(dy),
    tap(x, y) {
      const scene = view.scene;
      if (!scene) return;
      if (dialog.tap(x, y)) return;
      const [v, hud] = scene.trees;
      const onHud = view.hitsIn(1, x, y);
      if (onHud.includes(hud.root.find(HUD_BACK))) return nav.back();
      if (onHud.includes(hud.root.find(HUD_HOME))) return nav.home();
      const on = view.hitsIn(0, x, y);
      // the gutter's toggles: each shows its panel on every card
      const toggle = TIER_PANELS.find((p) => on.includes(v.root.find(`${TIERS.toggles}/${p}`)));
      if (toggle) {
        showTierPanel(v, toggle);
        return view.invalidate();
      }
      // a tier's chest (its rewards panel): what it may hold
      const cards = v.root.find(TIERS.content).children;
      const chestAt = cards.findIndex((c) => c.find(TIER.chest).active && on.includes(c.find(TIER.chest)) && c.find("Tier Container/Rewards").active);
      const chestTier = def.tiers[chestAt];
      if (chestTier) return nav.push(lootTableInfoPopup({ title: tierChestTitle(chestTier, chestAt, session.loc), items: chestTier.chestRewards, image: chestTier.rewardChestPopupWindowAsset }));
      const i = cards.findIndex((c) => on.includes(c.find(TIER.enter)));
      if (i < 0) return;
      void session.player().then((player) => {
        const t = tierTap(def, scene.tiers.find((s) => s.tierIndex === i), player.clubRole, clock());
        if (t.kind === "alert") return refuse(session.assets, view, t.wait !== undefined ? `${session.loc.t(t.key)} ${formatTimeLeft(t.wait, session.loc)}` : session.loc.t(t.key), "default");
        if (t.kind === "confirm") return askStart(scene, i);
      });
    },
  });
  return {
    el: view.el,
    dispose() {
      disposed = true;
      stopHud();
      view.dispose();
      delete window.__arcaneRaids;
    },
  };
}

// ---- the battle's progress ----------------------------------------------------------------------------------------

/**
 * After a raid battle: the raid's health before and after it (the response's status), the damage the player dealt
 * (their total on the members' board less what it was before) and the raid XP earned; CONTINUE leaves the battle.
 */
export function raidResult(def: RaidDefinition, before: RaidStatus, damageBefore: bigint) {
  return async (session: Session, end: BattleOutcome<RaidBattleEndResponse>): Promise<BattleResultView> => {
    const [player, v] = await Promise.all([session.player(), session.assets.prefab(PROGRESS_VIEW)]);
    const after = end.response?.raidStatus;
    let damage = 0n;
    try {
      const board = await fetchDamage(session, def.id, before.currentlyActiveTierIndex);
      damage = (board.find((d) => d.playerProfile?.id === player.id)?.totalDamage ?? damageBefore) - damageBefore;
    } catch (e) {
      console.warn("raid damage:", e);
    }
    const icons = await locateIcons(session.assets, def.raidXpIcon.includes("/") ? [def.raidXpIcon] : []);
    applyProgressBindings(
      v,
      { bossName: session.loc.t(def.nameKey), before: before.currentHealth, after: after?.currentHealth ?? before.currentHealth, damage: damage > 0n ? damage : 0n, xp: end.response?.earnedMilestoneXp ?? 0n, xpIcon: def.raidXpIcon },
      icons,
    );
    const images = await sceneImages(session.assets, [v]);
    const cont = () => v.root.find(PROGRESS.confirm);
    return {
      trees: [v],
      images,
      continueNode: cont,
      tap: (on) => (on.includes(cont()) ? "leave" : undefined),
      texts: () => ({ won: end.won, ...progressTexts(v) }),
    };
  };
}

// ---- raid chests ---------------------------------------------------------------------------------------------------

/** The chests won in a raid, one after the other, on the reward chest screen (reward-chest.ts). */
export function raidChestScreen(nav: Nav, rewards: readonly PendingRaidReward[], index: number, options: ChestOptions & { chain?: RewardChain } = {}): Screen {
  const chain = options.chain ?? { seen: [], raidType: RaidType.STANDARD };
  return rewardChestScreen(nav, rewards, index, {
    source: "raid",
    label: "raid rewards",
    raidType: chain.raidType,
    claim: (send, reward) => send.call("claim_pending_raid_reward", create(ClaimRewardRequestSchema, { rewardId: reward.id }), ClaimRewardResponseSchema),
    next: (i) => (n) => chainNext(n, rewards, i, chain, options),
    hook: (view, texts) => ({ ...noticeAndHook(view, nav.session, "chest", texts), forget: () => delete window.__arcaneRaids }),
  }, options);
}

/** the raids a chain of rewards has shown the cinematic of, and the raid type that decides whether it has one */
interface RewardChain {
  seen: SeenRaids;
  raidType: RaidType;
}

/** a chain of a raid's rewards opened from its details: the first reward's cinematic plays, then its chest */
function chainStart(nav: Nav, rewards: readonly PendingRaidReward[], raidType: RaidType): Screen {
  const chain = { seen: startChain(rewards[0]!), raidType };
  return raidCinematicScreen(nav, rewards[0]!, () => nav.replace((n) => raidChestScreen(n, rewards, 0, { chain })));
}

/** the chain's next reward: the cinematic of its raid first when the chain has not shown it, then its chest */
function chainNext(nav: Nav, rewards: readonly PendingRaidReward[], index: number, chain: RewardChain, options: object): Screen {
  const chest = (n: Nav) => raidChestScreen(n, rewards, index, { ...options, chain });
  const reward = rewards[index]!;
  if (!cinematicDue(reward, chain.raidType, chain.seen)) return chest(nav);
  return raidCinematicScreen(nav, reward, () => nav.replace(chest));
}

/** the club adventures screen, as the home tile and the club hub open it */
export const raidSelect: ScreenFactory = (n) => raidSelectScreen(n);

