// The arena's rules (the lobby over its squad select, matchmaking, the battle's end and results) and the tournament's
// squads, as the original shows them: the league a season score is in, the season timer, the daily arena pack
// widget, the order of the result views, and the arena's squad select target (find a match through the remote battle
// route; the start can be called off while the server searches).
import { create } from "@bufbuild/protobuf";
import type { Session } from "../app";
import type { Gamedata, Row } from "../content/gamedata";
import type { Loc } from "../content/loc";
import {
  CancelMatchmakingRequestSchema,
  CancelMatchmakingResponseSchema,
  MatchMakerResult,
  MultiplayerBattleResultRequestSchema,
  MultiplayerBattleResultResponseSchema,
  PvpFindMatchRequestSchema,
  PvpFindMatchResponseSchema,
  type MultiplayerBattleResultResponse,
  type Player,
  type PlayerActivity,
} from "../gen/serverproto_pb";
import type { UiTree } from "../ui/tree";
import type { BattleMode, BattleOutcome, BattleResultView } from "./nav";
import { plainText } from "./squad-bindings";
import { StartCancelled, type SquadExtras, type SquadTarget } from "./squad-target";
import { PVP_RULES, type OpponentRules } from "./battle-rules";
import { NO_SCRIM, sendOnce } from "../server-requests";

/** squad save game modes (BattleSquadSaveInfo.game_mode): the arena, the tournament's attack and its defense */
export const GM_PVP = 4;
/** the friendly brawl's game mode (its squad is saved under it) */
export const GM_SOCIAL_PVP = 16;
export const GM_KOTH = 8;
export const GM_KOTH_DEFENSE = 9;

export const PVP_TABLES = ["pvpRank", "constants", "inventoryItem", "unit", "spell"];

export interface League {
  id: number;
  nameKey: string;
  /** gamedata icon ("<bundle>/<asset>") */
  icon: string;
  minScore: number;
}

/** The league a season score is in: the pvpRank row with the highest minimum score at or below it. */
export function leagueOf(gd: Gamedata, score: bigint | number): League | null {
  const s = Number(score);
  let best: Row | undefined;
  for (const r of gd.table("pvpRank")) {
    const min = Number(r.minScore ?? 0);
    if (min <= s && (!best || min > Number(best.minScore ?? 0))) best = r;
  }
  return best ? { id: Number(best.id), nameKey: String(best.rankNameKey ?? ""), icon: String(best.icon ?? ""), minScore: Number(best.minScore ?? 0) } : null;
}

export const seasonScore = (p: Pick<Player, "pvpScore">): bigint => p.pvpScore?.currentSeasonScore ?? 0n;

/**
 * The lobby's season line: while the season runs, SEASON ENDS IN up to its end (the reward buttons shown); between
 * seasons, NEXT SEASON BEGINS IN up to the next start (reward buttons hidden); otherwise none.
 */
export function seasonLine(seasonEnd: bigint, nextSeasonStart: bigint, now: number): { prefixKey: string; until: number; rewards: boolean } | null {
  const end = Number(seasonEnd);
  if (end > now) return { prefixKey: "PVP_LOBBY_SEASON_ENDS", until: end, rewards: true };
  const next = Number(nextSeasonStart);
  if (next > now) return { prefixKey: "PVP_LOBBY_SEASON_BEGINS", until: next, rewards: false };
  return null;
}

/** whether a season runs now (the result view's active season part, else the inactive one with its timer) */
export const seasonActive = (start: bigint, end: bigint, now: number): boolean => Number(start) <= now && Number(end) > now;

/** which daily pack a widget shows: the arena's, or the friendly brawl's (its own activity, token and store tab) */
export type DailyPackKind = "arena" | "social";

/** the daily pack's activity, the token the player may hold instead (the pack's price) and the store tab selling it */
export function dailyIds(gd: Pick<Gamedata, "single">, kind: DailyPackKind = "arena"): { activity: bigint; item: bigint; tab: bigint } {
  const c = gd.single("constants");
  const acts = (c.playerActivities ?? {}) as Row;
  const cur = (c.currencyIds ?? {}) as Row;
  const tabs = (c.storeTabs ?? {}) as Row;
  const id = (v: unknown) => BigInt(Number(v ?? 0));
  return kind === "social"
    ? { activity: id(acts.socialDailyPvp), item: id(cur.dailySocialPvpReward), tab: id(tabs.socialDailyPvpRewardTab) }
    : { activity: id(acts.dailyPvp), item: id(cur.dailyPvpReward), tab: id(tabs.dailyPvpRewardTab) };
}

export interface DailyPack {
  /** the lock, the NEXT IN heading and its timer (no pack today) */
  locked: boolean;
  /** seconds to the next pack, while locked */
  countdown: number | null;
  /** the trophies row ("3 / 10") while the pack is being earned */
  stars: string | null;
  /** OPEN NOW: the pack can be claimed */
  claim: boolean;
}

function dailyActivity(player: Player, gd: Gamedata, kind: DailyPackKind): { activity: PlayerActivity | undefined; owned: boolean } {
  const ids = dailyIds(gd, kind);
  const activity = ids.activity ? player.activities.find((a) => a.definitionId === ids.activity) : undefined;
  const owned = !!ids.item && (player.itemInventory.find((i) => i.id === ids.item)?.count ?? 0n) > 0n;
  return { activity, owned };
}

/** The daily arena pack widget: locked with its timer to the day's end, earning (trophies so far), or ready to open. */
export function dailyPack(player: Player, gd: Gamedata, now: number, kind: DailyPackKind = "arena"): DailyPack {
  const { activity, owned } = dailyActivity(player, gd, kind);
  const complete = activity && !owned ? activity.requiredValue <= activity.currentValue : true;
  const none = !activity && !owned;
  const earning = !none && !complete;
  const cur = activity ? (activity.currentValue < activity.requiredValue ? activity.currentValue : activity.requiredValue) : 0n;
  return {
    locked: complete && none,
    countdown: complete && none ? Math.max(0, Number(player.dayEndTimestamp) - now) : null,
    stars: earning && activity ? `${cur} / ${activity.requiredValue}` : null,
    claim: complete && (!!activity || owned),
  };
}

/**
 * What a tap on the daily pack does: buy the pack with the token the player holds (the store's daily pack tab), claim
 * the day's activity (which grants the token, then the pack is bought), or say why not (the alert's key and its count).
 */
export function dailyPackTap(player: Player, gd: Gamedata, kind: DailyPackKind = "arena"): { buy: true } | { claim: bigint } | { alert: string; args: number[] } {
  const { activity, owned } = dailyActivity(player, gd, kind);
  if (owned) return { buy: true };
  if (!activity) return { alert: "DAILY_PVP_REWARD_NOT_READY_ALERT", args: [] };
  const left = Number(activity.requiredValue - activity.currentValue);
  if (left >= 1) return { alert: "DAILY_PVP_REWARD_NEED_MORE_STARS_ALERT", args: [left] };
  return { claim: activity.definitionId };
}

/** The result views in the order they show: the league view first when the battle moved the player to another league. */
export function pvpResultSteps(gd: Gamedata, oldScore: bigint, newScore: bigint): ("rank" | "result")[] {
  return leagueOf(gd, oldScore)?.id === leagueOf(gd, newScore)?.id ? ["result"] : ["rank", "result"];
}

/** the arena's battle end: the server takes the battle server's report (retried while it is pending) */
export function pvpMode(battleId: () => string, result?: (session: Session, end: BattleOutcome<MultiplayerBattleResultResponse>) => Promise<BattleResultView>): BattleMode<MultiplayerBattleResultResponse> {
  return {
    end: (_session, _won, _stars, _report, send) => send.call("multiplayer_battle_result", create(MultiplayerBattleResultRequestSchema, { battleId: battleId() }), MultiplayerBattleResultResponseSchema),
    change: (r) => ({ ...(r.inventoryDelta ? { delta: r.inventoryDelta } : {}), ...(r.pvpScore ? { pvpScore: r.pvpScore } : {}) }),
    delta: (r) => r?.inventoryDelta,
    shownStars: (engineStars) => engineStars,
    ...(result ? { result } : {}),
    reversedPositions: true,
    rules: PVP_RULES satisfies OpponentRules,
  };
}

/**
 * a match the server found, or why none was: a search cancelled says so in the squad select's notice; one that found no
 * opponent (or failed) closes the search and says so in the OK dialog
 */
export function matchOutcome(result: MatchMakerResult, loc: Pick<Loc, "t">): "found" | StartCancelled {
  if (result === MatchMakerResult.SUCCESS_ae72) return "found";
  if (result === MatchMakerResult.CANCELED) return new StartCancelled(plainText(loc.t("PVP_CANCELED_FIND_MATCH")));
  return new StartCancelled(plainText(loc.t("PVP_FAILED_TO_FIND_MATCH")), () => {});
}

export const MATCHMAKING_VIEW = "ui_view_matchmakingpopupview";
export const MATCHMAKING = { label: "Overlay Canvas/Label", cancel: "Overlay Canvas/Cancel Button" } as const;

/**
 * The arena's squad select: BATTLE opens the searching popup and asks for a match (its squad saved as the arena's);
 * CANCEL there asks the server to stop searching, and the start answers cancelled. The battle's end and results are
 * the arena's (`result`), drawn from the player's side.
 */
export function pvpTarget(
  loc: Pick<Loc, "t">,
  lobby: Omit<SquadExtras, "waiting">,
  result: (before: bigint) => (session: Session, end: BattleOutcome<MultiplayerBattleResultResponse>) => Promise<BattleResultView>,
  bindPopup: (popup: UiTree) => void,
): SquadTarget {
  const save = { gameMode: GM_PVP, slot: 0n };
  let battleId = "";
  let before = 0n;
  const mode = pvpMode(() => battleId, (session, end) => result(before)(session, end));
  return {
    restriction: 0,
    entryCost: null,
    save,
    request: (squad) => create(PvpFindMatchRequestSchema, { units: squad.units, spells: squad.spells, leaderUnit: squad.leader, squadSave: save }),
    send: async (session, req, send) => {
      before = seasonScore(await session.player());
      let got: Awaited<ReturnType<typeof send.remoteBattleStart<typeof PvpFindMatchResponseSchema>>>;
      try {
        got = await send.remoteBattleStart(req, "pvp_find_match", PvpFindMatchResponseSchema);
      } catch {
        // a failed request says what a failed search says
        throw matchOutcome(MatchMakerResult.FAILED_ae72, loc);
      }
      const outcome = matchOutcome(got.response.result, loc);
      if (outcome !== "found") throw outcome;
      battleId = got.response.battleId;
      // the player's seat in the battle, as the server answers it
      return { response: { bootstrapBytes: got.response.bootstrapBytes, playerId: got.response.playerBattleId, ...(got.response.opponent ? { opponent: got.response.opponent } : {}), versus: { match: "pvp" } }, ticket: got.ticket };
    },
    back: 1,
    mode,
    extras: {
      ...lobby,
      waiting: {
        view: MATCHMAKING_VIEW,
        bind: bindPopup,
        cancel: MATCHMAKING.cancel,
        onCancel: async (session) => {
          await sendOnce(session, "cancel matchmaking", NO_SCRIM, (send) => send.call("cancel_matchmaking", create(CancelMatchmakingRequestSchema, {}), CancelMatchmakingResponseSchema));
        },
      },
    },
  };
}
