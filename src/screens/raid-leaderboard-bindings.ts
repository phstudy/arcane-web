// The club raid leaderboards bound onto their popup (ui_view_clubleaderboardview): the board tabs down the right (the
// selected one in its colour with its glow), the board's club rows (rank icon for the first three places, place, rank
// change, the club's avatar, name, points; rows alternating the shared palette's colours, the player's club in its own),
// the spinner while a board loads, the error and empty lines, the reset countdown, and the club card on the left (the
// selected club's avatar, name, rank, members, points, CLUB PROFILE, VIEW YOUR CLUB). A board of players (a club's
// members) lists player rows instead (player-row.ts) with the player card on the left (the tapped member's avatar,
// name, level, VIEW PROFILE). Paths start below the prefab's root and were read from the v29 prefab.
import type { Loc } from "../content/loc";
import { grouped } from "../ui/number-format";
import { refNode, setActive, setText, textOf, type ImageRef, type UiNode, type UiTree } from "../ui/tree";
import { listItemIn, showTexture } from "./bind";
import { bindPlayerRow, playerRowTexts, ROW_COLORS, type PlayerRowData } from "./player-row";
import type { Board, ClubCard, ClubRow } from "./raid-leaderboard-data";
import { selectSquish } from "../motion/squish";

export const CLUB_LEADERBOARD_VIEW = "ui_view_clubleaderboardview";

const O = "Overlay Canvas";
const LW = `${O}/Leaderboard Window`;
const CARD = `${O}/Club Details Area`;
const TABS = `${O}/Tabs Scroll Canvas/Scroll View`;
const CLUBS = `${LW}/Scroll View Canvas/Clubs Scroll Rect`;
export const RAID_BOARD = {
  scrim: `${O}/Scrim`,
  window: LW,
  close: `${O}/Close Button`,
  tabs: TABS,
  tabContent: `${TABS}/Viewport/Content`,
  clubs: CLUBS,
  clubViewport: `${CLUBS}/Viewport`,
  clubContent: `${CLUBS}/Viewport/Content`,
  players: `${LW}/Scroll View Canvas/Players Scroll Rect`,
  loading: `${LW}/Scrim`,
  error: `${LW}/Error label`,
  empty: `${LW}/No Entries label`,
  reset: `${O}/Reset Labels`,
  resetTime: `${O}/Reset Labels/Timer`,
  card: CARD,
  cardContent: `${CARD}/Content`,
  cardLoading: `${CARD}/Scrim`,
  cardAvatar: `${CARD}/Content/Avatar/Image`,
  cardName: `${CARD}/Content/Club Name Label`,
  cardRank: `${CARD}/Content/Rank Count`,
  cardMembers: `${CARD}/Content/Members Count`,
  cardPoints: `${CARD}/Content/Points Count`,
  clubButton: `${CARD}/Content/View Club Button`,
  clubButtonText: `${CARD}/Content/View Club Button/Text`,
  myClubButton: `${CARD}/Content/View My Club Button`,
  myClubButtonText: `${CARD}/Content/View My Club Button/Text`,
  playerViewport: `${LW}/Scroll View Canvas/Players Scroll Rect/Viewport`,
  playerContent: `${LW}/Scroll View Canvas/Players Scroll Rect/Viewport/Content`,
  playerCard: `${O}/Player Details Area`,
  playerCardContent: `${O}/Player Details Area/Content`,
  playerAvatar: `${O}/Player Details Area/Content/PlayerAvatar/Avatar`,
  playerFrame: `${O}/Player Details Area/Content/PlayerAvatar/Frame`,
  playerName: `${O}/Player Details Area/Content/Player Name Label`,
  playerLevel: `${O}/Player Details Area/Content/Player Level`,
  profileButton: `${O}/Player Details Area/Content/View Profile Button`,
} as const;

/** below each tab */
const TAB = { bg: "Squish Root/BG", glow: "Squish Root/glow", label: "Label" } as const;
/** below each club row */
const ROW = {
  bg: "BG",
  rankIcon: "Left Aligned Content/Rank icon",
  rank: "Left Aligned Content/Rank",
  delta: "Left Aligned Content/Rank delta",
  deltaLabel: "Left Aligned Content/Rank delta/Delta label",
  up: "Left Aligned Content/Rank delta/Positive arrow",
  down: "Left Aligned Content/Rank delta/Negative arrow",
  avatar: "Left Aligned Content/ClubAvatar/Image",
  name: "Left Aligned Content/Club name",
  score: "Score",
} as const;

export function applyTabs(view: UiTree, tabs: readonly Board[], selected: number): void {
  const proto = listItemIn(view, RAID_BOARD.tabs);
  view.root.find(RAID_BOARD.tabContent).children = tabs.map((t, i) => {
    const tab = proto.clone();
    setActive(tab, true);
    const colors = tab.components.find((c) => c.type === "ClubLeaderboardTabListItem")?.colorRefs ?? {};
    const bg = tab.find(TAB.bg).component("Image");
    const color = colors[i === selected ? "_selectedColor" : "_unselectedColor"];
    if (bg && color) bg.color = [...color];
    setActive(tab.find(TAB.glow), i === selected);
    const squish = refNode(tab, tab, "_inputSquish");
    if (squish) selectSquish(squish, i === selected, i === selected, tab); // a list tab's bind: the selected one at once, the others settle
    setText(tab.find(TAB.label), t.label);
    return tab;
  });
}

/** the rank icon for a place: the view's sprites for the first places, none after */
function rankSprite(view: UiTree, place: number) {
  const refs = view.root.components.find((c) => c.type === "ClubLeaderboardViewMonoBehaviour")?.spriteRefs ?? {};
  return refs[`_serializedFields.SpriteLookup._rankSprites.${place - 1}`] ?? null;
}

export type ClubBoardState = { rows: ClubRow[] } | "loading" | "failed";

/** The board's rows (or the spinner, or the error); club avatars by their avatar ids. */
export function applyClubRows(view: UiTree, state: ClubBoardState, avatars: ReadonlyMap<bigint, ImageRef>): void {
  const root = view.root;
  const proto = listItemIn(view, RAID_BOARD.clubs);
  const rows = typeof state === "string" ? [] : state.rows;
  root.find(RAID_BOARD.clubContent).children = rows.map((r, i) => {
    const row = proto.clone();
    bindClubRow(view, row, r, i, avatars);
    return row;
  });
  setActive(root.find(RAID_BOARD.clubs), true);
  setActive(root.find(RAID_BOARD.players), false);
  setActive(root.find(RAID_BOARD.playerCard), false);
  setActive(root.find(RAID_BOARD.loading), state === "loading");
  setActive(root.find(RAID_BOARD.error), state === "failed");
  setActive(root.find(RAID_BOARD.empty), typeof state !== "string" && rows.length === 0);
}

function bindClubRow(view: UiTree, row: UiNode, r: ClubRow, index: number, avatars: ReadonlyMap<bigint, ImageRef>): void {
  const e = r.entry;
  setActive(row, true);
  setText(row.find(ROW.rank), grouped(r.place));
  const icon = row.find(ROW.rankIcon);
  const sprite = rankSprite(view, r.place);
  setActive(icon, !!sprite);
  const img = icon.component("Image");
  if (img && sprite) img.sprite = sprite;
  setActive(row.find(ROW.delta), e.rankDelta !== 0);
  setActive(row.find(ROW.up), e.rankDelta < 0);
  setActive(row.find(ROW.down), e.rankDelta > 0);
  setText(row.find(ROW.deltaLabel), grouped(Math.abs(e.rankDelta)));
  showTexture(row.find(ROW.avatar), avatars.get(e.avatarId));
  setText(row.find(ROW.name), e.name);
  setText(row.find(ROW.score), grouped(e.currentScore));
  const bg = row.find(ROW.bg).component("Image");
  if (bg) bg.color = r.own ? ROW_COLORS.player : index % 2 === 0 ? ROW_COLORS.even : ROW_COLORS.odd;
}

export type PlayerBoardState = { rows: PlayerRowData[] } | "loading" | "failed";
type PlayerImages = { avatars: ReadonlyMap<bigint, ImageRef>; frames: ReadonlyMap<bigint, ImageRef> };

/**
 * A board of players (a club's members): its player rows (the place's rank icon, the avatar in its frame, level, name,
 * score; the player's own row in its colour) in place of the club rows, the player card in place of the club card
 * (empty until a row is tapped), the spinner, the error and the empty line.
 */
export function applyPlayerRows(view: UiTree, state: PlayerBoardState, images: PlayerImages): void {
  const root = view.root;
  const proto = listItemIn(view, RAID_BOARD.players);
  const rows = typeof state === "string" ? [] : state.rows;
  root.find(RAID_BOARD.playerContent).children = rows.map((r, i) => {
    const row = proto.clone();
    bindPlayerRow(row, r, i, images);
    return row;
  });
  setActive(root.find(RAID_BOARD.clubs), false);
  setActive(root.find(RAID_BOARD.card), false);
  setActive(root.find(RAID_BOARD.players), true);
  setActive(root.find(RAID_BOARD.playerCard), true);
  setActive(root.find(RAID_BOARD.loading), state === "loading");
  setActive(root.find(RAID_BOARD.error), state === "failed");
  setActive(root.find(RAID_BOARD.empty), typeof state !== "string" && rows.length === 0);
}

/** The player card: the tapped member (its avatar in its frame, name, level, VIEW PROFILE), empty before a tap. */
export function applyPlayerCard(view: UiTree, row: PlayerRowData | null, images: PlayerImages): void {
  const root = view.root;
  setActive(root.find(RAID_BOARD.playerCardContent), !!row);
  if (!row) return;
  const p = row.profile;
  showTexture(root.find(RAID_BOARD.playerAvatar), images.avatars.get(p.avatarId));
  const frame = p.frameId ? images.frames.get(p.frameId) : undefined;
  setActive(root.find(RAID_BOARD.playerFrame), !!frame);
  if (frame) showTexture(root.find(RAID_BOARD.playerFrame), frame);
  setText(root.find(RAID_BOARD.playerName), p.username);
  setText(root.find(RAID_BOARD.playerLevel), grouped(p.level));
}

/** The reset countdown: hidden without a reset time. */
export function setReset(view: UiTree, text: string | null): void {
  setActive(view.root.find(RAID_BOARD.reset), text !== null);
  if (text !== null) setText(view.root.find(RAID_BOARD.resetTime), text);
}

export type CardState = { card: ClubCard } | "loading" | "none";

/** The club card: the selected club (or its spinner, or nothing yet); VIEW YOUR CLUB for a player in a club. */
export function applyClubCard(view: UiTree, state: CardState, myClub: boolean, avatars: ReadonlyMap<bigint, ImageRef>, loc: Pick<Loc, "t">): void {
  const root = view.root;
  setActive(root.find(RAID_BOARD.card), true);
  setActive(root.find(RAID_BOARD.cardLoading), state === "loading");
  const c = typeof state === "string" ? null : state.card;
  setActive(root.find(RAID_BOARD.cardContent), !!c);
  setText(root.find(RAID_BOARD.clubButtonText), loc.t("CLUB_LEADERBOARD_GO_TO_CLUB"));
  setText(root.find(RAID_BOARD.myClubButtonText), loc.t("CLUB_LEADERBOARD_VIEW_YOUR_CLUB"));
  setActive(root.find(RAID_BOARD.myClubButton), myClub);
  if (!c) return;
  showTexture(root.find(RAID_BOARD.cardAvatar), avatars.get(c.avatarId));
  setText(root.find(RAID_BOARD.cardName), c.name);
  setText(root.find(RAID_BOARD.cardRank), c.rank === 0 ? loc.t("PLAYER_PROFILE_PVP_RANK_NONE") : grouped(c.rank));
  setText(root.find(RAID_BOARD.cardMembers), `${c.members} / ${c.maxMembers}`);
  setText(root.find(RAID_BOARD.cardPoints), grouped(c.points));
}

/** What the popup shows: read back for tests and the end-to-end hook. */
export function raidBoardTexts(view: UiTree): {
  tabs: { label: string; selected: boolean }[];
  rows: { place: string; name: string; score: string; icon: boolean }[];
  loading: boolean;
  failed: boolean;
  empty: boolean;
  reset: string | null;
  card: { name: string; rank: string; members: string; points: string; myClub: boolean } | null;
  players: ReturnType<typeof playerRowTexts>[] | null;
  player: { name: string; level: string } | null;
} {
  const root = view.root;
  const content = root.find(RAID_BOARD.cardContent);
  return {
    tabs: root.find(RAID_BOARD.tabContent).children.map((t) => ({ label: textOf(t.find(TAB.label)), selected: t.find(TAB.glow).active })),
    rows: !root.find(RAID_BOARD.clubs).active ? [] : root.find(RAID_BOARD.clubContent).children.map((r) => ({ place: textOf(r.find(ROW.rank)), name: textOf(r.find(ROW.name)), score: textOf(r.find(ROW.score)), icon: r.find(ROW.rankIcon).active })),
    loading: root.find(RAID_BOARD.loading).active,
    failed: root.find(RAID_BOARD.error).active,
    empty: root.find(RAID_BOARD.empty).active,
    reset: root.find(RAID_BOARD.reset).active ? textOf(root.find(RAID_BOARD.resetTime)) : null,
    card: root.find(RAID_BOARD.card).active && content.active
      ? { name: textOf(root.find(RAID_BOARD.cardName)), rank: textOf(root.find(RAID_BOARD.cardRank)), members: textOf(root.find(RAID_BOARD.cardMembers)), points: textOf(root.find(RAID_BOARD.cardPoints)), myClub: root.find(RAID_BOARD.myClubButton).active }
      : null,
    players: root.find(RAID_BOARD.players).active ? root.find(RAID_BOARD.playerContent).children.map((r) => playerRowTexts(r)) : null,
    player:
      root.find(RAID_BOARD.playerCard).active && root.find(RAID_BOARD.playerCardContent).active
        ? { name: textOf(root.find(RAID_BOARD.playerName)), level: textOf(root.find(RAID_BOARD.playerLevel)) }
        : null,
  };
}
