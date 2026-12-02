// One row of a player leaderboard (the PlayerListItem the tournament's and the arena's boards list): the rank with its
// rank icon (gold, silver, bronze for the first three, the plain one after), the rank change (up or down arrow and how
// far; none without a change), the avatar in its frame, level, name, the club (its name, the leader mark for a club's
// leader) and the score. Rows take the shared palette's row colours: alternating by place, the player's own row its
// own colour.
import { ClubRole, type PlayerProfileSimple } from "../gen/serverproto_pb";
import { grouped } from "../ui/number-format";
import { setActive, setText, textOf, type ImageRef, type Rgba, type UiNode } from "../ui/tree";
import { showTexture } from "./bind";

export const PLAYER_ROW = {
  bg: "BG",
  rank: "Rank",
  rankIcon: "Rank icon",
  delta: "Rank delta",
  deltaLabel: "Rank delta/Delta label",
  up: "Rank delta/Positive arrow",
  down: "Rank delta/Negative arrow",
  avatar: "Icon container/PlayerAvatar/Avatar",
  frame: "Icon container/PlayerAvatar/Frame",
  level: "Player/Club/Level/Name/Level",
  name: "Player/Club/Level/Name/Name",
  club: "Player/Club/Club",
  clubName: "Player/Club/Club/Name",
  leader: "Player/Club/Club/Leader icon container",
  unblock: "Unblock button",
  score: "Score container",
  scoreLabel: "Score container/Score",
} as const;

/** the shared UI palette's leaderboard row colours (measured from the content set's palette asset) */
export const ROW_COLORS: { even: Rgba; odd: Rgba; player: Rgba } = {
  even: [0.42561468, 0.33343717, 0.55660379, 1],
  odd: [0.33525929, 0.27033642, 0.4245283, 1],
  player: [0.43921569, 0.37254903, 0.59607846, 1],
};

/** One board entry as its row shows it. */
export interface PlayerRowData {
  profile: PlayerProfileSimple;
  rank: number;
  /** places moved since the last time (negative: up the board) */
  rankDelta: number;
  score: bigint | null;
  own: boolean;
}

/** The rank icon sprite for a place: the row component's sprite for the first places, its plain one after. */
function rankSprite(row: UiNode, rank: number) {
  const refs = row.components.find((c) => c.spriteRefs?.["_playerRankSpriteLookup._emptyRankSprite"])?.spriteRefs ?? {};
  return refs[`_playerRankSpriteLookup._rankSprites.${rank - 1}`] ?? refs["_playerRankSpriteLookup._emptyRankSprite"] ?? null;
}

/** the avatar and frame pictures rows show, by their ids */
export interface PlayerRowImages {
  avatars: ReadonlyMap<bigint, ImageRef>;
  frames: ReadonlyMap<bigint, ImageRef>;
}

/**
 * The player part of a row at list position `index` (0 first), as every list of players shows it: the avatar in its
 * frame, level, name, the club (its name, the leader mark), no unblock button, the row's colour (alternating by place,
 * the player's own row its own).
 */
export function bindPlayerListItem(row: UiNode, p: PlayerProfileSimple, index: number, own: boolean, images: PlayerRowImages): void {
  setActive(row, true);
  showTexture(row.find(PLAYER_ROW.avatar), images.avatars.get(p.avatarId));
  const frame = p.frameId ? images.frames.get(p.frameId) : undefined;
  setActive(row.find(PLAYER_ROW.frame), !!frame);
  if (frame) showTexture(row.find(PLAYER_ROW.frame), frame);
  setText(row.find(PLAYER_ROW.level), String(p.level));
  setText(row.find(PLAYER_ROW.name), p.username);
  setActive(row.find(PLAYER_ROW.club), p.clubName !== "");
  setText(row.find(PLAYER_ROW.clubName), p.clubName);
  setActive(row.find(PLAYER_ROW.leader), p.clubRole === ClubRole.LEADER_ROLE);
  setActive(row.find(PLAYER_ROW.unblock), false);
  const bg = row.find(PLAYER_ROW.bg).component("Image");
  if (bg) bg.color = own ? ROW_COLORS.player : index % 2 === 0 ? ROW_COLORS.even : ROW_COLORS.odd;
}

/** Fills a board row for the entry at list position `index` (0 first): the player part, the rank and the score. */
export function bindPlayerRow(row: UiNode, d: PlayerRowData, index: number, images: PlayerRowImages): void {
  bindPlayerListItem(row, d.profile, index, d.own, images);
  setText(row.find(PLAYER_ROW.rank), grouped(d.rank));
  const icon = row.find(PLAYER_ROW.rankIcon);
  setActive(icon, true);
  const img = icon.component("Image");
  if (img) img.sprite = rankSprite(row, d.rank);
  setActive(row.find(PLAYER_ROW.delta), d.rankDelta !== 0);
  setActive(row.find(PLAYER_ROW.up), d.rankDelta < 0);
  setActive(row.find(PLAYER_ROW.down), d.rankDelta > 0);
  setText(row.find(PLAYER_ROW.deltaLabel), grouped(Math.abs(d.rankDelta)));
  setActive(row.find(PLAYER_ROW.score), d.score !== null);
  if (d.score !== null) setText(row.find(PLAYER_ROW.scoreLabel), grouped(d.score));
}

/** What a bound row shows (tests, end-to-end hooks). */
export function playerRowTexts(row: UiNode): { rank: string; name: string; level: string; club: string | null; score: string | null; delta: string | null } {
  return {
    rank: textOf(row.find(PLAYER_ROW.rank)),
    name: textOf(row.find(PLAYER_ROW.name)),
    level: textOf(row.find(PLAYER_ROW.level)),
    club: row.find(PLAYER_ROW.club).active ? textOf(row.find(PLAYER_ROW.clubName)) : null,
    score: row.find(PLAYER_ROW.score).active ? textOf(row.find(PLAYER_ROW.scoreLabel)) : null,
    delta: row.find(PLAYER_ROW.delta).active ? textOf(row.find(PLAYER_ROW.deltaLabel)) : null,
  };
}
