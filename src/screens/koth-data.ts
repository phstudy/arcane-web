// The tournament's rules: the defense squad's power, the day's battles, the attack cooldown, an opponent's power, the
// rows of the victory ladder, and the squad select targets (attack an opponent through the remote battle route; set
// the defense squad).
import { create } from "@bufbuild/protobuf";
import type { Session } from "../app";
import type { Gamedata } from "../content/gamedata";
import {
  KothBattleResultRequestSchema,
  KothBattleResultResponseSchema,
  KothBattleStartRequestSchema,
  KothBattleStartResponseSchema,
  SetPlayerSquadSelectionRequestSchema,
  SetPlayerSquadSelectionResponseSchema,
  type KothBattleResultResponse,
  type KothLobbyOpponent,
  type KothLobbyResponse,
  type Player,
} from "../gen/serverproto_pb";
import type { BattleMode, BattleOutcome, BattleResultView } from "./nav";
import { GM_KOTH, GM_KOTH_DEFENSE } from "./pvp-data";
import type { Squad, SquadExtras, SquadTarget } from "./squad-target";
import { BATTLE_DEFAULTS, PVP_RULES, RETREAT, type OpponentRules } from "./battle-rules";
import { LIGHT_SCRIM, sendOnce } from "../server-requests";

export const KOTH_TABLES = ["constants", "inventoryItem", "unit", "spell"];

const constant = (gd: Gamedata, key: string): unknown => gd.single("constants")[key];

/** the attacks a day (kothNumDailyAttacks) */
export const dailyAttacks = (gd: Gamedata): number => Number(constant(gd, "kothNumDailyAttacks") ?? 5);

/** what clearing the attack cooldown costs (kothAttackCooldownResetCost) */
export function cooldownCost(gd: Gamedata): { itemId: number; count: number } {
  const c = (constant(gd, "kothAttackCooldownResetCost") ?? {}) as { itemId?: number; count?: number };
  return { itemId: Number(c.itemId ?? 31), count: Number(c.count ?? 50) };
}

/** The defense squad's power: the units and spells saved as the tournament defense, with the player's power for each. */
export function defensePower(player: Player): bigint {
  const sel = player.squadSelections.find((s) => s.gameMode === GM_KOTH_DEFENSE && s.slot === 0n);
  if (!sel) return 0n;
  const units = new Map(player.unitInventory.map((u) => [u.definitionId, u.powerRating]));
  const spells = new Map(player.spellInventory.map((s) => [s.definitionId, s.powerRating]));
  return sel.unitIds.reduce((p, id) => p + (units.get(id) ?? 0n), 0n) + sel.spellIds.reduce((p, id) => p + (spells.get(id) ?? 0n), 0n);
}

/** An opponent's power: its defense units' and spells' together. */
export const opponentPower = (o: KothLobbyOpponent): bigint => o.units.reduce((p, u) => p + u.powerRating, 0n) + o.spells.reduce((p, s) => p + s.powerRating, 0n);

/** DAILY BATTLES COMPLETED: the day's attacks used, of all */
export const battlesDone = (gd: Gamedata, lobby: Pick<KothLobbyResponse, "attemptsRemaining">): [number, number] => {
  const all = dailyAttacks(gd);
  return [all - Number(lobby.attemptsRemaining), all];
};

/** seconds of attack cooldown left (0: none); the timer runs to a second before its end */
export const cooldownLeft = (lobby: Pick<KothLobbyResponse, "cooldownEndTime">, now: number): number => Math.max(0, Number(lobby.cooldownEndTime) - 1 - now);

/** what an opponent's BATTLE does: the alert while cooling down, else the opponent with that rank to attack */
export function attackOf(lobby: KothLobbyResponse, rank: bigint, now: number): { alert: string } | { opponent: KothLobbyOpponent } | null {
  if (now < Number(lobby.cooldownEndTime)) return { alert: "KOTH_LOBBY_ATTACK_COOLDOWN_ACTIVE" };
  const opponent = lobby.opponents.find((o) => o.rank === rank);
  return opponent ? { opponent } : null;
}

/** how long REFRESH OPPONENTS rests after a tap, in seconds */
export const REFRESH_OPPONENTS_REST_S = 2;

/** REFRESH OPPONENTS: a tap asks for the lobby again, then the button rests for REFRESH_OPPONENTS_REST_S. */
export class RefreshThrottle {
  private until = -Infinity;
  /** whether a tap at `now` (seconds) refreshes; it starts the rest */
  tap(now: number): boolean {
    if (now < this.until) return false;
    this.until = now + REFRESH_OPPONENTS_REST_S;
    return true;
  }
}

/** one row of the victory ladder: a rank, and whether it is the player's own (the others show the rank only) */
export interface LadderRow {
  rank: number;
  own: boolean;
}

/** The victory ladder: ranks from two above the new rank (at least 1) to two below the old one; the player at the new rank. */
export function ladderRows(newRank: number, rankDelta: number): LadderRow[] {
  const from = newRank < 3 ? 1 : newRank - 2;
  const to = newRank + rankDelta + 2;
  const rows: LadderRow[] = [];
  for (let r = from; r <= to; r++) rows.push({ rank: r, own: r === newRank });
  return rows;
}

/** the tournament's battle end: the server takes the battle server's report (retried while pending) */
export function kothMode(battleId: () => string, result?: (session: Session, end: BattleOutcome<KothBattleResultResponse>) => Promise<BattleResultView>): BattleMode<KothBattleResultResponse> {
  return {
    end: (_session, _won, _stars, _report, send) => send.call("koth_battle_result", create(KothBattleResultRequestSchema, { battleId: battleId() }), KothBattleResultResponseSchema),
    change: (r) => ({ ...(r.inventoryDelta ? { delta: r.inventoryDelta } : {}), kothRank: r.newRank }),
    delta: (r) => r?.inventoryDelta,
    shownStars: (engineStars) => engineStars,
    ...(result ? { result } : {}),
    // the tournament's battles have no emotes
    rules: { ...PVP_RULES, allowEmotes: false, quitFeature: RETREAT.koth, defaults: BATTLE_DEFAULTS.koth } satisfies OpponentRules,
  };
}

/**
 * Attacking an opponent of the lobby: the squad select shows the opponent's row; BATTLE starts the attack (the squad
 * saved as the tournament's attack, the opponent's defense named) and leaving the battle goes back to the lobby.
 */
export function kothTarget(
  opponent: KothLobbyOpponent,
  /** the player's own tournament rank (the VS view shows both) */
  playerRank: bigint,
  extras: SquadExtras,
  result: (session: Session, end: BattleOutcome<KothBattleResultResponse>) => Promise<BattleResultView>,
): SquadTarget {
  const save = { gameMode: GM_KOTH, slot: 0n };
  let battleId = "";
  return {
    restriction: 0,
    entryCost: null,
    save,
    request: (squad) =>
      create(KothBattleStartRequestSchema, {
        opponentId: opponent.profile?.id ?? "",
        opponentRank: opponent.rank,
        units: squad.units,
        spells: squad.spells,
        leaderUnit: squad.leader,
        squadSave: save,
        opponentSquadUnits: opponent.units.map((u) => u.definitionId),
        opponentSquadSpells: opponent.spells.map((s) => s.definitionId),
      }),
    send: async (_session, req, send) => {
      const got = await send.remoteBattleStart(req, "koth_battle_start", KothBattleStartResponseSchema);
      battleId = got.response.battleId;
      return { response: { bootstrapBytes: got.response.bootstrapBytes, playerId: got.response.playerId, ...(got.response.opponent ? { opponent: got.response.opponent } : {}), versus: { match: "koth", kothRanks: { player: playerRank, opponent: opponent.rank } } }, ticket: got.ticket };
    },
    // the battle, then the squad select: back on the lobby
    back: 2,
    mode: kothMode(() => battleId, result),
    extras,
  };
}

/** Setting the defense: SET saves the squad as the tournament defense, and the squad select goes back to the lobby. */
export function defenseTarget(extras: Omit<SquadExtras, "set">, done: () => void): SquadTarget {
  const save = { gameMode: GM_KOTH_DEFENSE, slot: 0n };
  return {
    restriction: 0,
    entryCost: null,
    save,
    request: () => {
      throw new Error("the defense starts no battle");
    },
    send: () => Promise.reject(new Error("the defense starts no battle")),
    back: 1,
    extras: {
      ...extras,
      async set(session: Session, squad: Squad) {
        const saved = await sendOnce(session, "koth defense", LIGHT_SCRIM, async (send) => {
          await send.call(
            "set_squad_selection",
            create(SetPlayerSquadSelectionRequestSchema, { squadSelection: { gameMode: save.gameMode, slot: save.slot, unitIds: squad.units, spellIds: squad.spells, leaderUnitId: squad.leader } }),
            SetPlayerSquadSelectionResponseSchema,
          );
          await session.applyPlayer({ squadSave: { ...save, units: squad.units, spells: squad.spells, leader: squad.leader } });
        });
        if (saved !== "busy") done();
      },
    },
  };
}
