// The club raid leaderboards as their popup lists them: the boards (every raid together, then each raid; each globally,
// and regionally for a player in a club), which board opens first, the board's rows (the place being the row's
// position, the player's club marked) and what a board asks the server.
import type { Loc } from "../content/loc";
import type { ClubLeaderboardEntry, PlayerLeaderboardEntry, RaidDefinition } from "../gen/serverproto_pb";
import type { PlayerRowData } from "./player-row";

/** a board's kind, in the original's order (the club dungeon's two boards open from the club dungeon) */
export const BoardKind = { OverallGlobal: 0, OverallRegional: 1, RaidGlobal: 2, RaidRegional: 3, ClubDungeon: 4, ClubDungeonMembers: 5 } as const;
export type BoardKind = (typeof BoardKind)[keyof typeof BoardKind];

export interface Board {
  kind: BoardKind;
  /** the raid of a raid's board (0 for every raid) */
  raidId: bigint;
  label: string;
}

/** the board a request asks for */
export const boardRequest = (b: Pick<Board, "kind" | "raidId">): { raidId: bigint; regional: boolean } => ({
  raidId: b.raidId,
  regional: b.kind === BoardKind.OverallRegional || b.kind === BoardKind.RaidRegional,
});

/** whether a board is one of the club dungeon's (every club, the player's club's members) */
export const isDungeonBoard = (kind: BoardKind): boolean => kind === BoardKind.ClubDungeon || kind === BoardKind.ClubDungeonMembers;

/** The club dungeon's tabs: every club (ALL CLUBS), and the player's club's members (MY CLUB) for a player in a club. */
export function dungeonTabs(inClub: boolean, loc: Pick<Loc, "t">): Board[] {
  const out: Board[] = [{ kind: BoardKind.ClubDungeon, raidId: 0n, label: loc.t("CLUB_DUNGEON_LEADERBOARD_ALL_CLUBS_BUTTON") }];
  if (inClub) out.push({ kind: BoardKind.ClubDungeonMembers, raidId: 0n, label: loc.t("CLUB_DUNGEON_LEADERBOARD_MY_CLUB_BUTTON") });
  return out;
}

/**
 * The tabs: every raid globally (and regionally, for a player in a club), then each raid the same way, in the raids'
 * order. None without raids.
 */
export function boardTabs(raids: readonly Pick<RaidDefinition, "id" | "nameKey">[], inClub: boolean, loc: Pick<Loc, "t">): Board[] {
  if (!raids.length) return [];
  const out: Board[] = [{ kind: BoardKind.OverallGlobal, raidId: 0n, label: loc.t("CLUB_LEADERBOARD_RAID_OVERALL_GLOBAL") }];
  if (inClub) out.push({ kind: BoardKind.OverallRegional, raidId: 0n, label: loc.t("CLUB_LEADERBOARD_RAID_OVERALL_REGIONAL") });
  for (const r of raids) {
    const name = loc.t(r.nameKey);
    out.push({ kind: BoardKind.RaidGlobal, raidId: r.id, label: loc.t("CLUB_LEADERBOARD_RAID_SPECIFIC_GLOBAL", name) });
    if (inClub) out.push({ kind: BoardKind.RaidRegional, raidId: r.id, label: loc.t("CLUB_LEADERBOARD_RAID_SPECIFIC_REGIONAL", name) });
  }
  return out;
}

/**
 * The board the popup opens on: the one asked for (every raid from the raid list, a raid's own from its summary); with
 * a single raid running, that raid's board (regional when every raid's regional board was asked, else global).
 */
export function openingBoard(asked: Pick<Board, "kind" | "raidId">, raids: readonly Pick<RaidDefinition, "id">[]): Pick<Board, "kind" | "raidId"> {
  if (raids.length === 1)
    return { kind: asked.kind === BoardKind.OverallRegional ? BoardKind.RaidRegional : BoardKind.RaidGlobal, raidId: raids[0]!.id };
  return asked;
}

/** the selected tab: the first matching the board, else the first */
export const tabIndex = (tabs: readonly Board[], b: Pick<Board, "kind" | "raidId">): number => Math.max(0, tabs.findIndex((t) => t.kind === b.kind && t.raidId === b.raidId));

export interface ClubRow {
  entry: ClubLeaderboardEntry;
  /** the place: the row's position */
  place: number;
  /** the player's own club */
  own: boolean;
}

export const clubRows = (entries: readonly ClubLeaderboardEntry[], clubId: string): ClubRow[] =>
  entries.map((entry, i) => ({ entry, place: i + 1, own: clubId !== "" && entry.id === clubId }));

/** A club's member board as its player rows: each member's place is its row's position, its score the board's, no
 *  rank change; the player's own row marked. */
export const memberRows = (entries: readonly PlayerLeaderboardEntry[], playerId: string): PlayerRowData[] =>
  entries.flatMap((e, i) => (e.player ? [{ profile: e.player, rank: i + 1, rankDelta: 0, score: e.currentScore, own: e.player.id === playerId }] : []));

/** The club card: the club's name, members, the board's points and rank (0: no rank). */
export interface ClubCard {
  name: string;
  avatarId: bigint;
  members: number;
  maxMembers: number;
  points: bigint;
  rank: number;
}
