// Whether contest points just earned move the player up a board, as the contest points toast tells it ("RANKED UP").
// The game decides on the boards the contest screen loaded last (one per contest run and board, kept for the session):
// on each board the player has a standing on (the contest group's, their club's while in a club, everyone's), their
// own entry (their club's on the club board) takes the new score and moves up past every entry with a lower score; a
// move past anyone, or a first score on a board holding only that entry, is a rank up. The cached board keeps the
// change, so the next points compare with it. A board never loaded tells nothing; nothing ranks up while the
// contest's board is hidden (its last stretch).
import type { LeaderboardChallengeDefinition, LeaderboardChallengeStatus } from "../gen/serverproto_pb";
import { phase, type Board, type Entry } from "./leaderboard-data";

type Run = Pick<LeaderboardChallengeDefinition, "definitionId" | "startTime">;

/** The boards the contest screen loaded, per contest run and board. */
export class ContestBoards {
  private readonly boards = new Map<string, Entry[]>();

  private key(run: Run, board: Board): string {
    return `${board}:${run.definitionId}:${run.startTime}`;
  }

  remember(run: Run, board: Board, entries: readonly Entry[]): void {
    this.boards.set(this.key(run, board), entries.map((e) => ({ ...e })));
  }

  get(run: Run, board: Board): Entry[] | undefined {
    return this.boards.get(this.key(run, board));
  }
}

const sessions = new WeakMap<object, ContestBoards>();

/** the session's boards (one store per session) */
export function boardCache(session: object): ContestBoards {
  let b = sessions.get(session);
  if (!b) sessions.set(session, (b = new ContestBoards()));
  return b;
}

/**
 * `me`'s entry on `board` takes `score` and moves up past lower scores (the board changes); true when it moved, or
 * when it is the board's only entry and had no score before (`before`: its score before, for an entry not listed).
 * A new entry joins at the end, ranked after the last one (everyone's board: rank 0, unranked).
 */
export function moveUp(board: Entry[], me: string, score: bigint, before: bigint, everyone: boolean): boolean {
  let i = board.findIndex((e) => e.id === me);
  let hadScore: boolean;
  if (i < 0) {
    hadScore = before !== 0n;
    board.push({ id: me, name: "", rank: everyone ? 0 : board.length + 1, score, avatarId: 0n, level: 0n, mine: true });
    i = board.length - 1;
  } else {
    hadScore = board[i]!.score !== 0n;
    board[i]!.score = score;
  }
  let moved = false;
  while (i > 0 && score > board[i - 1]!.score) {
    const passed = board[i - 1]!;
    const mine = board[i]!;
    board[i - 1] = mine;
    board[i] = passed;
    passed.rank += 1;
    mine.rank = passed.rank - 1;
    moved = true;
    i -= 1;
  }
  return moved || (!hadScore && board.length === 1);
}

/**
 * Whether `earned` points of contest `def` ranked the player up: `status` holds their scores after the points (the
 * server's), `who` their id and club id ("" outside a club).
 */
export function rankedUp(boards: ContestBoards, def: LeaderboardChallengeDefinition, status: LeaderboardChallengeStatus | undefined, earned: bigint, who: { id: string; clubId: string }, nowS: number): boolean {
  if (!status) return false;
  const on = (board: Board, me: string, points: number | undefined): boolean => {
    if (points === undefined) return false;
    const entries = boards.get(def, board);
    if (!entries) return false;
    const score = BigInt(points);
    return moveUp(entries, me, score, score - earned, board === "global");
  };
  let up = on("personal", who.id, status.personalScoreInfo?.points);
  if (who.clubId) up = on("club", who.clubId, status.clubScoreInfo?.points) || up;
  up = on("global", who.id, status.globalScoreInfo?.points) || up;
  return up && phase(def, nowS) !== "hidden";
}
