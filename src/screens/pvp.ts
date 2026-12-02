// The arena's screens: the battle mode selection BATTLE on the home screen opens (ADVENTURES to the campaigns, PVP
// MODES to the PvP mode list, FRIENDLY BRAWLS to the friendly brawl mode: brawl-mode.ts), the PvP mode list (its arena
// tile opens the arena), the arena (its squad select under the lobby: league and score, the season line, the daily
// arena pack, WEEKLY and SEASON REWARDS opening the rank reward tables (pvp-rank-rewards.ts); BATTLE searches for a
// match behind the searching popup, whose CANCEL calls the search off), and the arena battle's results (the league
// view first when the battle changed the player's league, then victory or defeat with the score, stars and rewards;
// CONTINUE goes back to the arena).
import { storeScreen } from "./store";
import { bindChatIcon } from "./chat-icon";
import { refuse } from "./refusal";
import { bindLockableFeatures } from "./lockable-features";
import { create } from "@bufbuild/protobuf";
import { HomeBattleSelectRequestSchema, HomeBattleSelectResponseSchema, HomeScheduledEventsRequestSchema, HomeScheduledEventsResponseSchema } from "../gen/serverproto_pb";
import { featureId, featureUnlocked } from "../content/lockable-features";
import { closedRange, isActive } from "./lta-data";
import type { Screen, Session } from "../app";
import type { Gamedata } from "../content/gamedata";
import {
  ClaimActivityRequestSchema,
  ClaimActivityResponseSchema,
  PvpLobbyRequestSchema,
  PvpLobbyResponseSchema,
  PvpRankRewardPreviewRequestSchema,
  PvpRankRewardPreviewResponseSchema,
  type MultiplayerBattleResultResponse,
  type PvpRankRewardPreviewResponse,
  type Player,
} from "../gen/serverproto_pb";
import { textOf, type UiNode, type UiTree } from "../ui/tree";
import { tappedOutside } from "../ui/hit";
import { locateIcons } from "./bind";
import { REASON_KEYS } from "./battle-result";
import { campaignSelectorScreen } from "./campaign";
import { keepingContent, popupView, type BattleOutcome, type BattleResultView, type Nav, type ScreenFactory } from "./nav";
import { pvpRankRewardsScreen } from "./pvp-rank-rewards";
import {
  applyBackdropBindings,
  applyLobbyBindings,
  applyMatchmakingBindings,
  applyModeBindings,
  applyPvpResultBindings,
  applyRankBindings,
  applySelectBindings,
  arenaTile,
  BACKDROP_VIEW,
  LOBBY,
  LOBBY_PACK,
  LOBBY_VIEW,
  lobbyTexts,
  MODE,
  MODE_PACK,
  MODE_VIEW,
  PVP_DEFEAT_VIEW,
  PVP_VICTORY_VIEW,
  pvpResultTexts,
  RANK,
  RANK_VIEW,
  RESULT,
  SELECT,
  SELECT_VIEW,
} from "./pvp-bindings";
import { dailyIds, dailyPack, dailyPackTap, type DailyPackKind, leagueOf, PVP_TABLES, pvpResultSteps, pvpTarget, seasonActive, seasonLine, seasonScore } from "./pvp-data";
import { rewardsOf } from "./reward-items";
import { claimOnce } from "./reward-claims";
import { rosterScreen } from "./roster";
import { addModeTiles, ltaEntry, type ModeTiles } from "./lta";
import { brawlModeScreen } from "./brawl-mode";
import { TILE } from "./lta-bindings";
import { squadScreen } from "./squad-select";
import { plainText } from "./squad-bindings";
import type { SquadExtras } from "./squad-target";
import { applyHudBindings, HUD_BACK, HUD_HOME, HUD_VIEW } from "./home-bindings";
import { followHeader } from "./header-energy";
import { hudFor } from "./hud-config";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";
import { LIGHT_SCRIM, NO_SCRIM, read } from "../server-requests";
import { serverNow } from "../net/server-clock";

declare global {
  interface Window {
    /** what the arena lobby shows, on pages opened with ?e2e */
    __arcanePvpLobby?: ReturnType<typeof lobbyTexts>;
  }
}

const nowS = serverNow;
const has = (tree: UiTree, path: string) => {
  try {
    tree.root.find(path);
    return true;
  } catch {
    return false;
  }
};

// --- battle mode selection -------------------------------------------------------------------------------------

export interface SelectOptions {
  /** the screen ADVENTURES opens (the campaigns) */
  adventures?: ScreenFactory;
  /** the screen PVP MODES opens */
  pvp?: ScreenFactory;
  /** the screen FRIENDLY BRAWLS opens */
  brawls?: ScreenFactory;
  load?: (session: Session) => Promise<Scene>;
}

/** The battle mode selection: ADVENTURES, PVP MODES, FRIENDLY BRAWLS (each takes the selection's place). */
export function battleSelectScreen(nav: Nav, options: SelectOptions = {}): Screen {
  const adventures = options.adventures ?? ((n: Nav) => campaignSelectorScreen(n));
  const pvp = options.pvp ?? ((n: Nav) => pvpModeScreen(n));
  const brawls = options.brawls ?? ((n: Nav) => brawlModeScreen(n));
  const load =
    options.load ??
    (async (session: Session) => {
      const [view, player, select, events] = await Promise.all([
        session.assets.prefab(SELECT_VIEW),
        session.player(),
        read(session, "home_battle_select", create(HomeBattleSelectRequestSchema, {}), HomeBattleSelectResponseSchema, NO_SCRIM),
        read(session, "home_scheduled_events", create(HomeScheduledEventsRequestSchema, {}), HomeScheduledEventsResponseSchema, NO_SCRIM),
      ]);
      const now = nowS();
      applySelectBindings(
        view,
        {
          bonus: featureUnlocked(player, featureId("BONUS_LOOT_UI")) && select.bonusLootGameModeIds.length > 0,
          ltaActive: featureUnlocked(player, featureId("LIMITED_TIME_ARENA")) && events.limitedTimeArenas.some((a) => isActive(a, now) && !closedRange(a, now)),
        },
        session.loc,
      );
      bindLockableFeatures(view, player);
      return { trees: [view], images: await sceneImages(session.assets, [view]) };
    });
  const view = new ViewCanvas<Scene>("battle-select", "battle mode selection", true); // a popup view: its scrim dims the screen under it
  const stopHud = followHeader(nav, view);
  view.run(() => load(nav.session), "the battle modes", (e) => nav.log(e));
  view.onPointer({
    tap(x, y) {
      const scene = view.scene;
      if (!scene) return;
      const tree = scene.trees[0]!;
      const on = view.hits(x, y);
      const at = (p: string) => has(tree, p) && on.includes(tree.root.find(p));
      if (at(SELECT.adventure)) nav.replace(adventures);
      else if (at(SELECT.pvp)) nav.replace(pvp);
      else if (at(SELECT.social)) nav.replace(brawls);
      else if (at(SELECT.home)) nav.home();
      else if (at(SELECT.back) || tappedOutside(on, tree.root.find(SELECT.scrim), ...[SELECT.adventure, SELECT.pvp, SELECT.social].map((p) => tree.root.find(p)))) nav.back();
    },
  });
  return { el: view.el, dispose: () => (stopHud(), view.dispose()) };
}

// --- PvP mode list ---------------------------------------------------------------------------------------------

interface ModeScene extends Scene {
  player: Player;
  gd: Gamedata;
  /** the summoner showdown's tiles */
  lta?: ModeTiles;
}

async function loadModes(session: Session): Promise<ModeScene> {
  const [gd, player, view, hud] = await Promise.all([session.gamedata(...PVP_TABLES), session.player(), session.assets.prefab(MODE_VIEW), session.assets.prefab(HUD_VIEW)]);
  const league = leagueOf(gd, seasonScore(player));
  const icons = await locateIcons(session.assets, league ? [league.icon] : []);
  applyModeBindings(view, { arenaUnlocked: true, league, pack: dailyPack(player, gd, nowS()) }, session.loc, icons);
  bindChatIcon(view.root.find(MODE.chat), session.chat, player);
  const lta = await addModeTiles(session, view, player);
  applyHudBindings(hud, player, await hudFor(session.assets, gd, player, "pvpModes"));
  return { trees: [view, hud], images: await sceneImages(session.assets, [view, hud]), player, gd, lta };
}

/** The PvP mode list: the arena tile opens the arena; the daily arena pack can be claimed here too. */
export function pvpModeScreen(nav: Nav, options: { arena?: ScreenFactory; load?: (s: Session) => Promise<ModeScene> } = {}): Screen {
  const arena = options.arena ?? keepingContent((n: Nav) => arenaScreen(n));
  const view = new ViewCanvas<ModeScene>("pvp-modes", "PvP mode selection");
  const stopHud = followHeader(nav, view);
  view.run(() => (options.load ?? loadModes)(nav.session), "the PvP modes", (e) => nav.log(e));
  // the chat icon's badge follows the club chat
  const stopChat = nav.session.chat.onChange(() => {
    const scene = view.scene;
    if (!scene) return;
    bindChatIcon(scene.trees[0]!.root.find(MODE.chat), nav.session.chat, scene.player);
    view.draw();
  });
  view.onPointer({
    tap(x, y) {
      const scene = view.scene;
      if (!scene) return;
      const [tree, hud] = scene.trees as [UiTree, UiTree];
      const on = view.hits(x, y);
      if (on.includes(hud.root.find(HUD_BACK))) return nav.back();
      if (on.includes(hud.root.find(HUD_HOME))) return nav.home();
      if (on.includes(arenaTile(tree))) return nav.push(arena);
      const lta = scene.lta?.nodes.findIndex((n) => on.includes(n.find(TILE.root))) ?? -1;
      if (lta >= 0) return nav.push(ltaEntry(scene.lta!.arenas[lta]!));
      if (on.includes(tree.root.find(MODE_PACK.button))) return void tapPack(nav, scene.player, scene.gd, (t) => refuse(nav.session.assets, view, t, "default"));
      if (on.includes(tree.root.find(MODE.inventory))) return nav.push((n) => rosterScreen(n));
    },
  });
  return { el: view.el, dispose: () => (stopHud(), stopChat(), view.dispose()) };
}

/**
 * A tap on the daily arena pack: with the day's token held, the store opens on its daily pack tab and buys the pack
 * there (its pack opening follows); when ready, the day's activity is claimed once (granting the token), then the
 * same; else the original's alert (`notice`).
 */
export async function tapPack(nav: Nav, player: Player, gd: Gamedata, notice: (t: string) => void, kind: DailyPackKind = "arena"): Promise<void> {
  const what = dailyPackTap(player, gd, kind);
  const loc = nav.session.loc;
  if ("alert" in what) return notice(plainText(loc.t(what.alert, ...what.args)));
  const buyPack = () => nav.push((n) => storeScreen(n, { purchaseFirstOn: dailyIds(gd, kind).tab }));
  if ("buy" in what) return buyPack();
  try {
    const got = await claimOnce(nav.session, `pvp pack ${what.claim}`, LIGHT_SCRIM, (send) => send.call("claim_activity", create(ClaimActivityRequestSchema, { definitionId: what.claim }), ClaimActivityResponseSchema), {
      claimedActivity: { id: what.claim, at: player.activities.find((a) => a.definitionId === what.claim)?.currentValue ?? 0n },
    });
    if (got !== "busy") buyPack();
  } catch (e) {
    nav.log(e);
  }
}

// --- the arena (squad select under the lobby) ------------------------------------------------------------------

/** The arena's lobby views over its squad select (SquadExtras): loaded with the season and the server's lobby. */
export function arenaLobby(now: () => number = nowS): Omit<SquadExtras, "waiting"> {
  let lobbyTree: UiTree | undefined;
  let player: Player | undefined;
  let gd: Gamedata | undefined;
  let rankRewards: PvpRankRewardPreviewResponse | undefined;
  return {
    async load(session) {
      const [g, p, preview, , view] = await Promise.all([
        session.gamedata(...PVP_TABLES),
        session.player(),
        read(session, "pvp_rank_reward_preview", create(PvpRankRewardPreviewRequestSchema, {}), PvpRankRewardPreviewResponseSchema, NO_SCRIM),
        read(session, "pvp_lobby", create(PvpLobbyRequestSchema, {}), PvpLobbyResponseSchema, NO_SCRIM),
        session.assets.prefab(LOBBY_VIEW),
      ]);
      gd = g;
      player = p;
      rankRewards = preview;
      const t = now();
      const league = leagueOf(g, seasonScore(p));
      const icons = await locateIcons(session.assets, league ? [league.icon] : []);
      applyLobbyBindings(view, { league, score: seasonScore(p), season: seasonLine(preview.seasonEndTime, preview.nextSeasonStartTime, t), pack: dailyPack(p, g, t), now: t }, session.loc, icons);
      lobbyTree = view;
      if (exposeForTests()) window.__arcanePvpLobby = lobbyTexts(view);
      return [view];
    },
    tap(on, ctx) {
      const tree = lobbyTree;
      const hits = on[0] ?? [];
      if (!tree || !player || !gd) return false;
      if (hits.includes(tree.root.find(LOBBY_PACK.button))) {
        void tapPack(ctx.nav, player, gd, ctx.notice);
        return true;
      }
      if (hits.includes(tree.root.find(LOBBY.inventory))) {
        ctx.nav.push((n) => rosterScreen(n));
        return true;
      }
      for (const payout of ["weekly", "season"] as const) {
        if (!hits.includes(tree.root.find(LOBBY[payout])) || !rankRewards) continue;
        const preview = rankRewards;
        ctx.nav.push(popupView((n) => pvpRankRewardsScreen(n, payout, preview)));
        return true;
      }
      return false;
    },
  };
}

/** The arena: its squad select (the arena's saved squad) under the lobby. */
export function arenaScreen(nav: Nav): Screen {
  const loc = nav.session.loc;
  return squadScreen(nav, () => pvpTarget(loc, arenaLobby(), (before) => (session, end) => pvpResult(session, before, end), (popup) => applyMatchmakingBindings(popup, loc)));
}

// --- results ---------------------------------------------------------------------------------------------------

/**
 * The arena battle's result views: the backdrop, the victory or defeat view (season score, stars, rewards, the daily
 * pack) and, when the battle moved the player to another league, the league view over it until its CONTINUE.
 */
export async function pvpResult(session: Session, before: bigint, end: BattleOutcome<MultiplayerBattleResultResponse>, now: () => number = nowS): Promise<BattleResultView> {
  // the outcome is the battle's (the local team won), as the stars are
  const won = end.won;
  const [gd, player, preview] = await Promise.all([
    session.gamedata(...PVP_TABLES),
    session.player(),
    read(session, "pvp_rank_reward_preview", create(PvpRankRewardPreviewRequestSchema, {}), PvpRankRewardPreviewResponseSchema, NO_SCRIM).catch(() => null),
  ]);
  const after = end.response?.pvpScore?.currentSeasonScore ?? seasonScore(player);
  const steps = pvpResultSteps(gd, before, after);
  const [backdrop, result, rank] = await Promise.all([
    session.assets.prefab(BACKDROP_VIEW),
    session.assets.prefab(won ? PVP_VICTORY_VIEW : PVP_DEFEAT_VIEW),
    steps[0] === "rank" ? session.assets.prefab(RANK_VIEW) : Promise.resolve(null),
  ]);
  const oldLeague = leagueOf(gd, before);
  const league = leagueOf(gd, after);
  const rewards = rewardsOf((end.response?.inventoryDelta?.items ?? []).filter((i) => i.count > 0n), gd);
  const icons = await locateIcons(session.assets, [...[oldLeague, league].flatMap((l) => (l ? [l.icon] : [])), ...rewards.map((r) => r.icon)]);
  const t = now();
  applyBackdropBindings(backdrop, won);
  const reasonKey = REASON_KEYS[end.reason];
  applyPvpResultBindings(
    result,
    {
      won,
      score: after,
      league,
      stars: won ? end.stars : 0,
      reason: reasonKey ? session.loc.t(reasonKey) : "",
      rewards,
      seasonActive: preview ? seasonActive(preview.seasonStartTime, preview.seasonEndTime, t) : true,
      nextSeasonIn: preview ? Number(preview.nextSeasonStartTime) - t : 0,
      pack: dailyPack(player, gd, t),
    },
    session.loc,
    icons,
  );
  if (rank) applyRankBindings(rank, { oldLeague, league, oldScore: before, score: after }, session.loc, icons);
  const trees = [backdrop, result, ...(rank ? [rank] : [])];
  const images = await sceneImages(session.assets, trees);
  const top = () => trees[trees.length - 1]!;
  const cont = (): UiNode => top().root.find(top() === rank ? RANK.continue : RESULT.continue);
  return {
    trees,
    images,
    continueNode: cont,
    tap(on) {
      if (!on.includes(cont())) return undefined;
      if (top() === rank) {
        trees.pop(); // the league view's CONTINUE shows the result under it
        return "redraw";
      }
      return "leave";
    },
    texts: () => ({ view: top() === rank ? "rank" : "result", title: textOf(result.root.find(won ? RESULT_TITLE.victory : RESULT_TITLE.defeat)), ...pvpResultTexts(result) }),
  };
}

const RESULT_TITLE = { victory: "Overlay Canvas/Banner/Victory Label", defeat: "Overlay Canvas/Banner/Defeat Label" } as const;
