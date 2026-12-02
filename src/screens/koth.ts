// The tournament: the lobby (rank, defense power, the day's battles, the attack cooldown with its gem refresh, the daily
// prizes, three opponents and their defenses), the attack (the squad select with the opponent's row; the battle; the
// result: victory with the ladder around the new rank, or defeat; CONTINUE back on the lobby) and the defense (the
// squad select whose SET saves the squad as the defense, then back on the lobby). The lobby asks the server again
// when the server says its answer went stale (an attack started, the cooldown cleared). LEADERBOARD (and the victory's
// RANKS), REWARDS and DEFENSE LOG open their popups over it (koth-leaderboard.ts, koth-rank-rewards.ts,
// koth-defense-log.ts).
import { refuse } from "./refusal";
import { SupportWidget } from "./club-support";
import { ConfirmDialog } from "./confirm-dialog";
import { grouped } from "../ui/number-format";
import { clubScreen } from "./club-hub";
import { clone, create, fromBinary } from "@bufbuild/protobuf";
import type { Screen, Session } from "../app";
import type { Gamedata } from "../content/gamedata";
import {
  DynamicMessageType,
  ExpireRpcCacheMessageSchema,
  KothClearCooldownRequestSchema,
  KothClearCooldownResponseSchema,
  KothLobbyRequestSchema,
  ClubSupportRequestType,
  KothLobbyResponseSchema,
  RefreshKothAttemptsRequestSchema,
  RefreshKothAttemptsResponseSchema,
  RevSdkRewardType,
  type KothBattleResultResponse,
  type KothLobbyOpponent,
  type KothLobbyResponse,
  type Player,
} from "../gen/serverproto_pb";
import { textOf, type ImageRef, type UiTree } from "../ui/tree";
import { avatarIcon } from "./avatar";
import { applyBackdropBindings, BACKDROP_VIEW } from "./pvp-bindings";
import { locateIcons } from "./bind";
import { REASON_KEYS } from "./battle-result";
import { applyHudBindings, HUD_BACK, HUD_HOME, HUD_VIEW } from "./home-bindings";
import { followHeader } from "./header-energy";
import { hudFor } from "./hud-config";
import {
  applyKothLobbyBindings,
  applyKothResultBindings,
  applySquadOpponent,
  deckOf,
  KOTH,
  KOTH_DEFEAT_VIEW,
  KOTH_RESULT,
  KOTH_VICTORY_VIEW,
  KOTH_VIEW,
  kothLobbyTexts,
  kothResultTexts,
  opponentButtons,
  type OpponentRow,
} from "./koth-bindings";
import { setInteractable } from "./button-state";
import { plainText } from "./squad-bindings";
import { fetchMissingImages } from "./view-parts";
import type { Timers } from "../net/connection";
import { attackOf, battlesDone, RefreshThrottle, REFRESH_OPPONENTS_REST_S, cooldownCost, cooldownLeft, defensePower, defenseTarget, KOTH_TABLES, kothTarget, ladderRows, opponentPower } from "./koth-data";
import { keepingContent, popupView, type BattleOutcome, type BattleResultView, type Nav } from "./nav";
import { kothDefenseLogScreen } from "./koth-defense-log";
import { kothLeaderboardScreen } from "./koth-leaderboard";
import { kothRankRewardsScreen } from "./koth-rank-rewards";
import { rosterLook, type RosterLook } from "./roster-bindings";
import { squadScreen } from "./squad-select";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";
import { LIGHT_SCRIM, read, sendOnce } from "../server-requests";
import { openExchange } from "./store";
import { serverNow } from "../net/server-clock";

declare global {
  interface Window {
    /** what the tournament lobby shows, on pages opened with ?e2e */
    __arcaneKoth?: ReturnType<typeof kothLobbyTexts>;
  }
}

const nowS = serverNow;

/** An opponent as the lobby and the attack's squad select show it (its defense in the server's order, leader marked). */
export function opponentRow(o: KothLobbyOpponent, gd: Gamedata): OpponentRow {
  return {
    opponent: o,
    name: o.profile?.username ?? "",
    club: o.profile?.clubName ?? "",
    level: Number(o.profile?.level ?? 0n),
    rank: o.rank,
    power: opponentPower(o),
    ...deckOf(o.units, o.spells, o.leaderUnitId, gd),
    ...(o.profile && avatarIcon(gd, o.profile.avatarId) ? { avatar: avatarIcon(gd, o.profile.avatarId)! } : {}),
  };
}

export const rowIcons = (rows: OpponentRow[]) => rows.flatMap((r) => [...r.units.flatMap((u) => (u.stone ? [u.portrait, u.stone] : [u.portrait])), ...r.spells.map((s) => s.icon), ...(r.avatar ? [r.avatar] : [])]);

interface KothScene extends Scene {
  lobby: KothLobbyResponse;
  gd: Gamedata;
  player: Player;
}

const askLobby = (session: Session) => read(session, "koth_lobby", create(KothLobbyRequestSchema, {}), KothLobbyResponseSchema, LIGHT_SCRIM);

async function loadLobby(session: Session, now: number): Promise<KothScene> {
  const [gd, player, lobby, view, hud] = await Promise.all([session.gamedata(...KOTH_TABLES), session.player(), askLobby(session), session.assets.prefab(KOTH_VIEW), session.assets.prefab(HUD_VIEW)]);
  await bindLobby(session, view, lobby, gd, player, now);
  applyHudBindings(hud, player, await hudFor(session.assets, gd, player, "koth"));
  return { trees: [view, hud], images: await sceneImages(session.assets, [view, hud]), lobby, gd, player };
}

/** Binds the lobby view to the server's lobby (again after a refresh or a cleared cooldown), the rank kept on the player. */
async function bindLobby(session: Session, view: UiTree, lobby: KothLobbyResponse, gd: Gamedata, player: Player, now: number): Promise<void> {
  const items = gd.byId("inventoryItem");
  const cost = cooldownCost(gd);
  const costIcon = String(items.get(cost.itemId)?.icon ?? "");
  const payout = lobby.dailyPayout.map((i) => ({ icon: String(items.get(Number(i.itemId))?.icon ?? ""), count: i.count }));
  const rows = lobby.opponents.map((o) => opponentRow(o, gd));
  const icons = await locateIcons(session.assets, [costIcon, ...payout.map((p) => p.icon), ...rowIcons(rows)]);
  applyKothLobbyBindings(
    view,
    {
      rank: lobby.playerRank,
      defensePower: defensePower(player),
      done: battlesDone(gd, lobby),
      cooldown: cooldownLeft(lobby, now),
      attemptsLeft: Number(lobby.attemptsRemaining),
      cooldownCost: { count: cost.count, icon: costIcon },
      payout,
      payoutIn: Math.max(0, Number(player.kothPayoutTimestamp) - now),
      opponents: rows,
    },
    session.loc,
    rosterLook(gd),
    icons,
  );
  await session.applyPlayer({ kothRank: lobby.playerRank });
}

export interface KothOptions {
  load?: (session: Session) => Promise<KothScene>;
  now?: () => number;
  timers?: Timers;
}

/** The tournament lobby. */
/** the send-once key of clearing the attack cooldown (gems) */
export const CLEAR_COOLDOWN = "koth clear cooldown";

export function kothScreen(nav: Nav, options: KothOptions = {}): Screen {
  const now = options.now ?? nowS;
  const session = nav.session;
  const load = options.load ?? ((s: Session) => loadLobby(s, now()));
  const timers: Timers = options.timers ?? { setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms), clearTimeout: (id) => globalThis.clearTimeout(id as number) };
  /** REFRESH OPPONENTS rests for a while after each tap */
  const throttle = new RefreshThrottle();
  let rest: unknown;
  const view = new ViewCanvas<KothScene>("koth", "tournament");
  const stopHud = followHeader(nav, view);
  let disposed = false;
  /** a refresh of the cooldown asks for a second tap (it costs gems); one request out at a time */
  let busy = false;
  const publish = (scene: KothScene) => {
    if (exposeForTests()) window.__arcaneKoth = kothLobbyTexts(scene.trees[0]!);
  };
  session.badges.sawTournament(); // an expired attack cooldown, now seen, no longer badges the home tile
  // the club support button (no attempt left): an answered request gives one more attempt
  const confirm = new ConfirmDialog(session.assets, session.loc, {
    get scene() {
      return view.scene;
    },
    invalidate: () => view.invalidate(),
    hitsIn: (i, x, y) => view.hitsIn(i, x, y),
  });
  const support = new SupportWidget(session, ClubSupportRequestType.CLUB_SUPPORT_REQUEST_KOTH_ATTEMPT, () => view.scene?.trees[0]?.root.find(KOTH.clubSupport) ?? null, {
    invalidate: () => view.invalidate(),
    refuse: (t) => refuse(session.assets, view, t, "default"),
    offerClubs: (t, b) => void confirm.ask({ text: t, button: b }, () => nav.push((n) => clubScreen(n))).catch((e: unknown) => nav.log(e)),
    claim: async () => {
      const got = await sendOnce(session, "koth club support", LIGHT_SCRIM, (send) => send.call("refresh_koth_attempts", create(RefreshKothAttemptsRequestSchema, { useFreeClubSupport: true }), RefreshKothAttemptsResponseSchema));
      if (got === "busy") throw new Error("the attempt is already being claimed");
      await refresh();
    },
    log: (e) => nav.log(e),
  });
  view.run(() => load(session), "the tournament", (e) => nav.log(e), (scene) => {
    publish(scene);
    void support.load().catch((e: unknown) => nav.log(e));
  });
  /** binds the lobby view again to `lobby` (in place: the notice and the header stay) */
  const rebind = async (scene: KothScene, lobby: KothLobbyResponse) => {
    scene.lobby = lobby;
    const tree = scene.trees[0]!;
    await bindLobby(session, tree, lobby, scene.gd, await session.player(), now());
    await fetchMissingImages(session.assets, scene, [tree]);
    if (disposed) return;
    await support.bind();
    view.draw();
    publish(scene);
  };
  /** asks the server for the lobby again and shows it */
  const refresh = async () => {
    const scene = view.scene;
    if (!scene || disposed) return;
    try {
      const lobby = await askLobby(session);
      if (!disposed) await rebind(scene, lobby);
    } catch (e) {
      if (disposed) return;
      nav.log(e);
    }
  };
  // the server says the lobby went stale (an attack started elsewhere, the cooldown cleared): ask again
  const stopPushes = session.conn.onPush((m) => {
    if (disposed || m.type !== DynamicMessageType.EXPIRE_RPC_CACHE_MESSAGE) return;
    if (fromBinary(ExpireRpcCacheMessageSchema, m.payload).rpcName === "koth_lobby" && view.scene && !busy) void refresh();
  });
  const refreshCooldown = async (scene: KothScene) => {
    // gems are spent: one request for the player however often it is tapped, also from a tournament screen opened again
    try {
      await sendOnce(session, CLEAR_COOLDOWN, LIGHT_SCRIM, async (send) => {
        busy = true;
        try {
          const res = await send.call("koth_clear_cooldown", create(KothClearCooldownRequestSchema, { rewardType: RevSdkRewardType.INVALID_REWARD_TYPE }), KothClearCooldownResponseSchema);
          if (res.inventoryDelta) await session.applyPlayer({ delta: res.inventoryDelta });
          if (disposed) return;
          if (res.cooldownLapsed) refuse(nav.session.assets, view, plainText(session.loc.t("KOTH_LOBBY_ATTACK_COOLDOWN_LAPSED")), "default");
          // the lobby keeps the cooldown the server answers and shows it again (no new lobby request)
          const lobby = clone(KothLobbyResponseSchema, scene.lobby);
          lobby.cooldownEndTime = res.cooldownEndTime;
          await rebind(scene, lobby);
        } finally {
          busy = false;
        }
      });
    } catch (e) {
      nav.log(e);
    }
  };
  view.onPointer({
    tap(x, y) {
      const scene = view.scene;
      if (!scene || busy) return;
      if (confirm.tap(x, y)) return;
      const [tree, hud] = scene.trees as [UiTree, UiTree];
      const on = view.hits(x, y);
      if (support.tap(on)) return;
      const at = (p: string) => on.includes(tree.root.find(p));
      if (on.includes(hud.root.find(HUD_BACK))) return nav.back();
      if (on.includes(hud.root.find(HUD_HOME))) return nav.home();
      // REFRESH asks in the buy dialog (its cost and what the player holds), then clears the cooldown
      if (at(KOTH.refreshButton)) {
        const cost = cooldownCost(scene.gd);
        const icon = String(scene.gd.byId("inventoryItem").get(cost.itemId)?.icon ?? "");
        const held = scene.player.itemInventory.filter((i) => Number(i.id) === cost.itemId).reduce((n, i) => n + i.count, 0n);
        void locateIcons(session.assets, [icon])
          .then((icons) =>
            confirm.ask(
              { text: session.loc.t("KOTH_REFRESH_COOLDOWN_CONFIRM_PROMPT"), button: session.loc.t("KOTH_REFRESH_COOLDOWN_CONFIRM_PROMPT_BUTTON"), cost: { count: grouped(cost.count), icon: icons.get(icon), owned: grouped(held) } },
              () => void refreshCooldown(scene),
            ),
          )
          .catch((e: unknown) => nav.log(e));
        return;
      }
      const i = opponentButtons(tree).findIndex((b) => on.includes(b));
      if (i >= 0) {
        const o = scene.lobby.opponents[i];
        if (!o) return;
        const what = attackOf(scene.lobby, o.rank, now());
        if (!what) return;
        if ("alert" in what) return refuse(session.assets, view, plainText(session.loc.t(what.alert)), "default");
        return nav.push(keepingContent((n) => kothAttackScreen(n, what.opponent, scene.lobby.playerRank)));
      }
      if (at(KOTH.setDefense)) return nav.push(keepingContent((n) => kothDefenseScreen(n)));
      if (at(KOTH.refreshOpponents)) {
        if (!throttle.tap(now())) return;
        const button = tree.root.find(KOTH.refreshOpponents);
        setInteractable(button, false);
        view.draw();
        timers.clearTimeout(rest);
        rest = timers.setTimeout(() => {
          if (disposed) return;
          setInteractable(button, true);
          view.draw();
        }, REFRESH_OPPONENTS_REST_S * 1000);
        return void refresh();
      }
      if (at(KOTH.shipment)) return openExchange(nav, "koth");
      if (at(KOTH.leaderboard)) return nav.push(popupView((n) => kothLeaderboardScreen(n)));
      if (at(KOTH.rewards)) return nav.push(popupView((n) => kothRankRewardsScreen(n)));
      if (at(KOTH.defenseLog)) return nav.push(popupView((n) => kothDefenseLogScreen(n)));
    },
  });
  return {
    el: view.el,
    dispose() {
      disposed = true;
      support.stop();
      timers.clearTimeout(rest);
      stopPushes();
      stopHud();
      view.dispose();
      delete window.__arcaneKoth;
    },
  };
}

/** The attack's squad select: the opponent's row over it; leaving the battle goes back to the lobby. */
export function kothAttackScreen(nav: Nav, opponent: KothLobbyOpponent, playerRank: bigint): Screen {
  const loc = nav.session.loc;
  return squadScreen(nav, (gd) => {
    const row = opponentRow(opponent, gd);
    const look: RosterLook = rosterLook(gd);
    let icons: ReadonlyMap<string, ImageRef> = new Map();
    return kothTarget(
      opponent,
      playerRank,
      {
        async load(session) {
          icons = await locateIcons(session.assets, rowIcons([row]));
          return [];
        },
        bindSquad: (squad) => applySquadOpponent(squad, row, loc, look, icons),
      },
      (session, end) => kothResult(session, end),
    );
  });
}

/** The defense's squad select: SET saves the squad as the tournament defense, then back on the lobby. */
export function kothDefenseScreen(nav: Nav): Screen {
  return squadScreen(nav, () => defenseTarget({}, () => nav.back()));
}

/** The attack's result: victory with the ladder around the new rank, or defeat; CONTINUE goes back to the lobby. */
export async function kothResult(session: Session, end: BattleOutcome<KothBattleResultResponse>): Promise<BattleResultView> {
  const won = end.won;
  const [gd, player, view, backdrop] = await Promise.all([
    session.gamedata(...KOTH_TABLES),
    session.player(),
    session.assets.prefab(won ? KOTH_VICTORY_VIEW : KOTH_DEFEAT_VIEW),
    session.assets.prefab(BACKDROP_VIEW),
  ]);
  // behind the result: the results backdrop (the view's own world backdrop is not drawn by this client)
  applyBackdropBindings(backdrop, won);
  const newRank = Number(end.response?.newRank ?? player.kothRank);
  const rankDelta = Number(end.response?.rankDelta ?? 0n);
  const avatar = avatarIcon(gd, player.avatarId);
  const icons = await locateIcons(session.assets, avatar ? [avatar] : []);
  const reasonKey = REASON_KEYS[end.reason];
  applyKothResultBindings(
    view,
    {
      won,
      newRank,
      rankDelta,
      reason: reasonKey ? session.loc.t(reasonKey) : "",
      rows: ladderRows(newRank, rankDelta),
      me: { name: player.username, level: Number(player.level), club: player.clubName, ...(avatar ? { avatar } : {}) },
    },
    icons,
  );
  const images = await sceneImages(session.assets, [backdrop, view]);
  const cont = () => view.root.find(KOTH_RESULT.continue);
  return {
    trees: [backdrop, view],
    images,
    continueNode: cont,
    tap: (on) => (on.includes(cont()) ? "leave" : won && on.includes(view.root.find(KOTH_RESULT.leaderboard)) ? { over: popupView((n) => kothLeaderboardScreen(n)) } : undefined),
    texts: () => ({ title: textOf(view.root.find(won ? KOTH_RESULT.victoryLabel : KOTH_RESULT.defeatLabel)), rank: newRank, delta: rankDelta, ...kothResultTexts(view, won) }),
  };
}
