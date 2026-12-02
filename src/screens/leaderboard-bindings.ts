// What a leaderboard contest shows, bound onto ui_view_leaderboardchallengeview: its title, short description, image and
// the time left, the board tabs it has (contest group, clubs, everyone; the shown one selected), and either the board
// (one row per entry: rank, name, level, club, score and the rewards that rank pays; a note while nobody has points)
// or the rank rewards (one row per band: its ranks and rewards, the player's band highlighted). In the board's last
// stretch the board is hidden: the player's score shows instead. The info popup
// (ui_view_leaderboardchallengeinfopopupview) shows how to earn points. Paths start below each prefab's root and were
// read from the v29 prefabs.
import { bindTimerLook } from "./event-timer";
import type { Gamedata } from "../content/gamedata";
import type { Loc } from "../content/loc";
import type { ItemCount, LeaderboardChallengeDefinition, LeaderboardChallengeRewardBand } from "../gen/serverproto_pb";
import { grouped } from "../ui/number-format";
import { formatTimeLeft } from "../ui/time-format";
import { setActive, setText, textOf, type ImageRef, type UiNode, type UiTree } from "../ui/tree";
import { hide, listItemOf, prefabOf, showTexture, type Hidden } from "./bind";
import { isInteractable, setInteractable } from "./button-state";
import { bandFor, bandRanks, type Board, type Entry } from "./leaderboard-data";
import { bindReward, rewardsOfCounts, type Reward } from "./reward-items";

export const LC_VIEW = "ui_view_leaderboardchallengeview";
export const LC_INFO_VIEW = "ui_view_leaderboardchallengeinfopopupview";
export const LC_TABLES = ["inventoryItem"];

const CA = "Overlay Canvas/Content Area";
const LEFT = `${CA}/Left Area`;
export const LC = {
  title: "Overlay Canvas/Title",
  description: "Overlay Canvas/Top Area/Short Description",
  image: `${LEFT}/Main Image/Image`,
  info: `${LEFT}/Main Image/Info Icon`,
  timerPrefix: `${LEFT}/Event Ui Timer/Timer Labels Container/Time Label Prefix`,
  timer: `${LEFT}/Event Ui Timer/Timer Labels Container/Time Label`,
  milestones: `${LEFT}/Button Container/Milestones`,
  milestonesBadge: `${LEFT}/Button Container/Milestones/Badge`,
  earn: `${LEFT}/Earn Points`,
  rankTab: `${LEFT}/Tabs/Rank Button`,
  rewardTab: `${LEFT}/Tabs/Reward Button`,
  board: `${CA}/Leaderboard Area`,
  list: `${CA}/Leaderboard Area/Scroll View Canvas/Scroll View`,
  listViewport: `${CA}/Leaderboard Area/Scroll View Canvas/Scroll View/Viewport`,
  listContent: `${CA}/Leaderboard Area/Scroll View Canvas/Scroll View/Viewport/Content`,
  noEntries: `${CA}/Leaderboard Area/Scroll View Canvas/No Entries`,
  hidden: `${CA}/Leaderboard Area/Hidden State`,
  hiddenScoreTitle: `${CA}/Leaderboard Area/Hidden State/Score Area/Your Score`,
  hiddenScore: `${CA}/Leaderboard Area/Hidden State/Score Area/Score`,
  rewards: `${CA}/Rank Reward Info`,
  rewardList: `${CA}/Rank Reward Info/Scroll View Canvas/Scroll View`,
  rewardViewport: `${CA}/Rank Reward Info/Scroll View Canvas/Scroll View/Viewport`,
  rewardContent: `${CA}/Rank Reward Info/Scroll View Canvas/Scroll View/Viewport/Content`,
} as const;

/** the board tabs of the tab column */
export const BOARD_TAB: Record<Board, string> = {
  personal: `${CA}/Tab Group/Personal Tab`,
  club: `${CA}/Tab Group/Club Global Tab`,
  global: `${CA}/Tab Group/Players Global Tab`,
};

const HS = `${CA}/Leaderboard Area/Hidden State`;
export const LC_HIDDEN: readonly Hidden[] = [
  { path: "World", why: "the world canvas's stars and clouds are particle systems its camera films (not UI particles): it needs a stage of its own, as the battle result's world" },
  { path: `${LEFT}/Event Ui Timer/Clocks/Clock (Moderate Anim)`, why: "the clock animates only near the end" },
  { path: `${LEFT}/Event Ui Timer/Clocks/Clock (Heavy Anim)`, why: "the clock animates only near the end" },
  { path: `${HS}/Spinner`, why: "shown only while the hidden board loads" },
  { path: `${HS}/LCHiddenRewardWidgetV2`, why: "the hidden board's reward previews need the rank the player would reach; not read yet" },
  { path: `${HS}/LCHiddenRewardWidgetV2 (1)`, why: "the hidden board's reward previews need the rank the player would reach; not read yet" },
  { path: `${HS}/LCHiddenRewardWidgetV2 (2)`, why: "the hidden board's reward previews need the rank the player would reach; not read yet" },
];

/** below each board row */
export const ENTRY = {
  rank: "Player Rank",
  rankImage: "Rank Image",
  level: "Player/Club/Level/Name/Level",
  name: "Player/Club/Level/Name/Name",
  club: "Player/Club/Club",
  clubName: "Player/Club/Club/Name",
  avatar: "Icon container/PlayerAvatar/Avatar",
  frame: "Icon container/PlayerAvatar/Frame",
  score: "Score container/Score",
  /** the prefab holds a placeholder here */
  scoreTitle: "Score container/Score TEXT",
  rewards: "Potential Rewards",
  overflow: "Potential Rewards/Content Preview Overflow",
} as const;
/** below each rank reward row */
export const BAND = {
  ranks: "Player Name",
  highlight: "Highlight",
  rankImage: "Rank Image",
  items: "Reward Item Parent",
  overflow: "Content Preview Overflow",
} as const;
/** the reward items a board row has */
const ROW_ITEMS = 5;

export interface ContestModel {
  def: LeaderboardChallengeDefinition;
  boards: Board[];
  board: Board;
  menu: "ranks" | "rewards";
  /** the board's rows (null: not loaded yet) */
  entries: Entry[] | null;
  bands: LeaderboardChallengeRewardBand[];
  /** the player's rank and points on the shown board */
  rank: number;
  points: number;
  hidden: boolean;
  /** when the contest ends, epoch seconds */
  ends: number;
}

const items = (gd: Gamedata, list: readonly ItemCount[]): Reward[] => rewardsOfCounts(list, gd);

/** the reward icons a contest's bands draw */
export const bandIcons = (gd: Gamedata, bands: readonly LeaderboardChallengeRewardBand[]): string[] => bands.flatMap((b) => items(gd, b.rewards).map((r) => r.icon));

/**
 * The rows the contest pins (keeps in sight at the list's edge): on the board the player's own row (on the club board
 * the player's club's), among the rank rewards the band of the player's rank; each with the binding of a fresh copy of
 * it. Null: nothing pinned there.
 */
export interface ContestPins {
  board: { index: number; copy: () => UiNode } | null;
  rewards: { index: number; copy: () => UiNode } | null;
}

/** Fills the contest view for its model at `now`; returns the rows it pins. */
export function applyContestBindings(view: UiTree, m: ContestModel, now: number, loc: Loc, gd: Gamedata, images: { contest?: ImageRef; avatars: ReadonlyMap<bigint, ImageRef>; icons: ReadonlyMap<string, ImageRef> }): ContestPins {
  const root = view.root;
  hide(root, LC_HIDDEN);
  setText(root.find(LC.title), loc.t(m.def.nameKey));
  setText(root.find(LC.description), loc.t(m.def.shortInfoKey || m.def.descriptionKey));
  showTexture(root.find(LC.image), images.contest);
  for (const b of Object.keys(BOARD_TAB) as Board[]) {
    const tab = root.find(BOARD_TAB[b]);
    setActive(tab, m.boards.includes(b));
    setInteractable(tab.find("bg"), b !== m.board);
  }
  setInteractable(root.find(LC.rankTab), m.menu !== "ranks");
  setInteractable(root.find(LC.rewardTab), m.menu !== "rewards");
  setActive(root.find(LC.earn), m.def.deepLinkLocation !== 0);
  refreshContestTimer(view, m, now, loc);

  const ranks = m.menu === "ranks";
  setActive(root.find(LC.board), ranks);
  setActive(root.find(LC.rewards), !ranks);
  setActive(root.find(LC.hidden), ranks && m.hidden);
  setActive(root.find(`${CA}/Leaderboard Area/Scroll View Canvas`), ranks && !m.hidden);
  setText(root.find(LC.hiddenScoreTitle), loc.t(m.board === "club" ? "LC_CLUB_SCORE" : "LC_YOUR_SCORE"));
  setText(root.find(LC.hiddenScore), grouped(m.points));

  const entries = m.entries ?? [];
  const entryProto = listItemOf(view, LC.list);
  root.find(LC.listContent).children = ranks && !m.hidden ? boardRows(entryProto, entries, m, loc, gd, images) : [];
  const mine = entries.findIndex((e) => e.mine);
  setActive(root.find(LC.noEntries), ranks && !m.hidden && m.entries !== null && entries.length === 0);

  const bandProto = listItemOf(view, LC.rewardList);
  const itemProto = prefabOf(view, bandProto, "_rewardListItem");
  const myBand = bandFor(m.bands, m.rank);
  root.find(LC.rewardContent).children = ranks ? [] : bandRows(bandProto, itemProto, m.bands, myBand, loc, gd, images.icons);
  const sorted = [...m.bands].sort((a, b) => a.minRank - b.minRank);
  const bandIndex = myBand ? sorted.indexOf(myBand) : -1;
  return {
    board: ranks && !m.hidden && mine >= 0 ? { index: mine, copy: () => bindEntry(entryProto.clone(), entries[mine]!, m, loc, gd, images) } : null,
    rewards: !ranks && bandIndex >= 0 ? { index: bandIndex, copy: () => bandRows(bandProto, itemProto, m.bands, myBand, loc, gd, images.icons)[bandIndex]! } : null,
  };
}

/** A board's rows (rank, name, level, score and the rewards the rank pays), one copy of the row prefab each. */
export function boardRows(proto: UiNode, entries: readonly Entry[], m: Pick<ContestModel, "board" | "bands">, loc: Loc, gd: Gamedata, images: { avatars: ReadonlyMap<bigint, ImageRef>; icons: ReadonlyMap<string, ImageRef> }): UiNode[] {
  return entries.map((e) => bindEntry(proto.clone(), e, m, loc, gd, images));
}

/** The rank reward rows, top ranks first (`mine`: the band highlighted; none: no highlight). */
export function bandRows(bandProto: UiNode, itemProto: UiNode, bands: readonly LeaderboardChallengeRewardBand[], mine: LeaderboardChallengeRewardBand | undefined, loc: Loc, gd: Gamedata, icons: ReadonlyMap<string, ImageRef>): UiNode[] {
  return [...bands]
    .sort((a, b) => a.minRank - b.minRank)
    .map((band) => {
      const row = bandProto.clone();
      setActive(row, true);
      setText(row.find(BAND.ranks), loc.t("LC_RANK_REWARDS", bandRanks(bands, band)));
      setActive(row.find(BAND.highlight), band === mine);
      setActive(row.find(BAND.rankImage), false);
      setActive(row.find(BAND.overflow), false);
      row.find(BAND.items).children = items(gd, band.rewards).map((r) => {
        const it = itemProto.clone();
        bindReward(it, r, icons);
        return it;
      });
      return row;
    });
}

/** the timer alone (it ticks): the time left, or that the contest has ended */
export function refreshContestTimer(view: UiTree, m: Pick<ContestModel, "ends">, now: number, loc: Loc): void {
  const root = view.root;
  const over = now >= m.ends;
  setText(root.find(LC.timerPrefix), loc.t(over ? "LC_CLAIM_REWARDS_NOW" : "EVENT_GROUP_ENDS_IN"));
  setText(root.find(LC.timer), over ? "" : formatTimeLeft(m.ends - now, loc));
  if (!over) bindTimerLook(root.find(`${LEFT}/Event Ui Timer`), "active", (m.ends - now) / 60);
}

function bindEntry(row: UiNode, e: Entry, m: Pick<ContestModel, "board" | "bands">, loc: Loc, gd: Gamedata, images: { avatars: ReadonlyMap<bigint, ImageRef>; icons: ReadonlyMap<string, ImageRef> }): UiNode {
  setActive(row, true);
  setText(row.find(ENTRY.rank), e.rank > 0 ? loc.t("LC_RANK", e.rank) : loc.t("LC_RANK_INVALID"));
  setActive(row.find(ENTRY.rankImage), false);
  setText(row.find(ENTRY.name), e.name);
  const club = m.board === "club";
  setActive(row.find(ENTRY.level), !club);
  setText(row.find(ENTRY.level), String(e.level));
  setActive(row.find(ENTRY.club), false);
  // a club's row shows the club's badge (its avatar item), a player's their avatar
  showTexture(row.find(ENTRY.avatar), images.avatars.get(e.avatarId));
  setActive(row.find(ENTRY.frame), false);
  setText(row.find(ENTRY.score), loc.t("LC_SCORE", grouped(e.score)));
  setText(row.find(ENTRY.scoreTitle), loc.t("LC_SCORE_LABEL"));
  const rewards = items(gd, bandFor(m.bands, e.rank)?.rewards ?? []);
  const holder = row.find(ENTRY.rewards);
  holder.children.forEach((slot, i) => {
    if (slot.name === "Content Preview Overflow") return setActive(slot, rewards.length > ROW_ITEMS);
    const r = rewards[i];
    if (r) bindReward(slot, r, images.icons);
    else setActive(slot, false);
  });
  setText(row.find(`${ENTRY.overflow}/Label`), rewards.length > ROW_ITEMS ? `+${rewards.length - ROW_ITEMS}` : "");
  return row;
}

/** What the contest view shows: read back for tests and the end-to-end hook. */
export function contestTexts(view: UiTree): {
  title: string;
  timer: string;
  tabs: string[];
  board: string;
  menu: string;
  rows: { rank: string; name: string; score: string; rewards: number; /** the avatar (a club's badge) shows */ avatar: boolean }[];
  bands: { ranks: string; items: number; mine: boolean }[];
  empty: boolean;
} {
  const root = view.root;
  return {
    title: textOf(root.find(LC.title)),
    timer: textOf(root.find(LC.timer)),
    tabs: (Object.keys(BOARD_TAB) as Board[]).filter((b) => root.find(BOARD_TAB[b]).active),
    board: (Object.keys(BOARD_TAB) as Board[]).find((b) => root.find(BOARD_TAB[b]).active && !isInteractable(root.find(BOARD_TAB[b]).find("bg"))) ?? "",
    menu: root.find(LC.board).active ? "ranks" : "rewards",
    rows: root.find(LC.listContent).children.map((r) => ({
      rank: textOf(r.find(ENTRY.rank)),
      name: textOf(r.find(ENTRY.name)),
      score: textOf(r.find(ENTRY.score)),
      rewards: r.find(ENTRY.rewards).children.filter((c) => c.active && c.name !== "Content Preview Overflow").length,
      avatar: r.find(ENTRY.avatar).active,
    })),
    bands: root.find(LC.rewardContent).children.map((r) => ({ ranks: textOf(r.find(BAND.ranks)), items: r.find(BAND.items).children.length, mine: r.find(BAND.highlight).active })),
    empty: root.find(LC.noEntries).active,
  };
}

// --- the info popup ---------------------------------------------------------------------------------------------------

const POP = "Overlay Canvas/Popup";
export const LC_INFO = {
  scrim: "Overlay Canvas/Scrim",
  panel: `${POP}/BG`,
  close: `${POP}/Close Button`,
  header: `${POP}/Header Label`,
  info: `${POP}/Scroll Rect/Viewport/Content/Info Label`,
  milestones: `${POP}/Scroll Rect/Viewport/Content/Event Milestone Info Label`,
} as const;

/** How to earn the contest's points: its detailed description (and that it has ended, once it has). */
export function applyContestInfoBindings(view: UiTree, def: LeaderboardChallengeDefinition, over: boolean, loc: Loc): void {
  const root = view.root;
  setActive(root.find("TXT_BODY"), false);
  setText(root.find(LC_INFO.header), loc.t(def.detailedDescriptionTitleKey || "LC_INFO_TITLE"));
  setText(root.find(LC_INFO.info), loc.t(def.detailedDescriptionKey || "LC_INFO_TEXT") + (over ? loc.t("LC_INFO_COOLDOWN") : ""));
  setText(root.find(LC_INFO.milestones), loc.t(def.eventMilestoneInfoKey || "LC_EVENT_MILESTONE_INFO"));
}
