// A leaderboard contest as its screen reads it, from the server's contest definitions and statuses
// (get_current_leaderboard_challenges): which boards it has (the contest group, clubs, everyone), the rank reward bands
// of each board, the rank a band pays, the boards' entries as rows, and whether the board is hidden (its last stretch:
// only the player's own score and the possible rewards show). Times are epoch seconds.
import { create } from "@bufbuild/protobuf";
import {
  LeaderboardChallengeIdentifierSchema,
  type ClubLeaderboardEntry,
  type ItemCount,
  type LeaderboardChallengeDefinition,
  type LeaderboardChallengeIdentifier,
  type LeaderboardChallengeRewardBand,
  type LeaderboardChallengeStatus,
  type PlayerLeaderboardEntry,
} from "../gen/serverproto_pb";

/** the contest's boards, in the tab column's order */
export type Board = "personal" | "club" | "global";
export const BOARDS: readonly Board[] = ["personal", "club", "global"];

export const contestId = (d: Pick<LeaderboardChallengeDefinition, "definitionId" | "startTime">): LeaderboardChallengeIdentifier =>
  create(LeaderboardChallengeIdentifierSchema, { definitionId: d.definitionId, startTime: d.startTime });

/** the rank reward bands of a board; the contest group's are those of the player's tier (its first when none fits) */
export function rewardBands(d: LeaderboardChallengeDefinition, board: Board, tier = 0): LeaderboardChallengeRewardBand[] {
  if (board === "club") return d.clubGlobalRewards?.rewards ?? [];
  if (board === "global") return d.globalRewards?.rewards ?? [];
  return (d.personalRewards[tier] ?? d.personalRewards[0])?.rewards ?? [];
}

/** the boards a contest has: the contest group always, clubs and everyone when it pays their ranks */
export const contestBoards = (d: LeaderboardChallengeDefinition): Board[] => BOARDS.filter((b) => b === "personal" || rewardBands(d, b).length > 0);

/** The band a rank falls in: the last band whose lowest rank it reaches (bands go from the top rank down). */
export function bandFor(bands: readonly LeaderboardChallengeRewardBand[], rank: number): LeaderboardChallengeRewardBand | undefined {
  if (rank < 1) return undefined;
  const sorted = [...bands].sort((a, b) => a.minRank - b.minRank);
  let hit: LeaderboardChallengeRewardBand | undefined;
  for (const b of sorted) if (rank >= b.minRank) hit = b;
  return hit;
}

/** a band's ranks as its row shows them: "1", "2 - 5", "101+" (the last band) */
export function bandRanks(bands: readonly LeaderboardChallengeRewardBand[], band: LeaderboardChallengeRewardBand): string {
  const sorted = [...bands].sort((a, b) => a.minRank - b.minRank);
  const next = sorted[sorted.indexOf(band) + 1];
  if (!next) return `${band.minRank}+`;
  return next.minRank - 1 === band.minRank ? String(band.minRank) : `${band.minRank} - ${next.minRank - 1}`;
}

export interface Entry {
  id: string;
  name: string;
  rank: number;
  score: bigint;
  avatarId: bigint;
  level: bigint;
  /** the player's own entry (or their club's) */
  mine: boolean;
}

export const playerEntries = (entries: readonly PlayerLeaderboardEntry[], me: string): Entry[] =>
  entries.map((e) => ({ id: e.player?.id ?? "", name: e.player?.username ?? "", rank: e.rank, score: e.currentScore, avatarId: e.player?.avatarId ?? 0n, level: e.player?.level ?? 0n, mine: e.player?.id === me }));

export const clubEntries = (entries: readonly ClubLeaderboardEntry[], myClub: string): Entry[] =>
  entries.map((e) => ({ id: e.id, name: e.name, rank: e.rank, score: e.currentScore, avatarId: e.avatarId, level: 0n, mine: e.id === myClub && myClub !== "" }));

/** the contest's phase at `now`: running (the board shows), hidden (its last stretch), over (rewards in the inbox) */
export function phase(d: LeaderboardChallengeDefinition, now: number): "running" | "hidden" | "over" {
  if (now >= Number(d.endTime)) return "over";
  if (d.hiddenStartTime > 0n && now >= Number(d.hiddenStartTime)) return "hidden";
  return "running";
}

/** the player's score and rank on a board, from the status */
export function standing(s: LeaderboardChallengeStatus | undefined, board: Board): { rank: number; points: number } {
  const info = board === "personal" ? s?.personalScoreInfo : board === "club" ? s?.clubScoreInfo : s?.globalScoreInfo;
  return { rank: info?.rank ?? 0, points: info?.points ?? 0 };
}

/** the rewards of a band as reward items */
export const bandItems = (band: LeaderboardChallengeRewardBand | undefined): ItemCount[] => band?.rewards ?? [];
