// The arena's views: the battle mode selection (ADVENTURES / PVP MODES / FRIENDLY BRAWLS), the PvP mode list (the
// arena tile), the lobby over the arena's squad select (league and score, the season line, the daily arena pack), the
// searching popup, and the result views (league change, victory / defeat with the score, stars and rewards). Paths
// start below each prefab's root and were read from the v29 prefabs.
import type { Loc } from "../content/loc";
import { setActive, setText, textOf, type ImageRef, type UiNode, type UiTree } from "../ui/tree";
import { formatTimeLeft } from "../ui/time-format";
import { hide, listItemIn, showTexture, type Hidden } from "./bind";
import { abbreviated } from "../ui/number-format";
import type { DailyPack, League } from "./pvp-data";
import { MATCHMAKING } from "./pvp-data";
import { bindReward, type Reward } from "./reward-items";
import { plainText } from "./squad-bindings";

const O = "Overlay Canvas";

// --- battle mode selection -------------------------------------------------------------------------------------

export const SELECT_VIEW = "ui_view_homebattleselectionview";
const SC = `${O}/Content`;
export const SELECT = {
  /** the adventure card's bonus loot label: on while a campaign has bonus loot */
  adventureBonus: `${SC}/Adventure/Adv. Anim Root/Bonus Label`,
  /** the PvP card's "summoner showdown on" banner and its text */
  ltaActive: `${SC}/Pvp/Pvp. Anim Root/Unlocked/ Limited Time Arena Active Container`,
  ltaActiveLabel: `${SC}/Pvp/Pvp. Anim Root/Unlocked/ Limited Time Arena Active Container/ Limited Time Arena Active Label`,
  adventure: `${SC}/Adventure`,
  pvp: `${SC}/Pvp`,
  social: `${SC}/social-pvp`,
  scrim: `${O}/Background Content/Scrim`,
  back: `${O}/Background Content/Back Button`,
  home: `${O}/Background Content/Home Button`,
} as const;
export const SELECT_HIDDEN: readonly Hidden[] = [
  { path: `${SC}/Pvp/Pvp. Anim Root/Unlocked/ShowcaseItemsNode`, why: "the arena's showcase items come from a battle mode profile the server does not send" },
];

/** what the battle mode selection marks on its cards */
export interface SelectMarks {
  /** a campaign has bonus loot (the server's battle select answer names one) and the bonus loot feature is unlocked */
  bonus: boolean;
  /** a summoner showdown runs (not between its rounds) and the feature is unlocked */
  ltaActive: boolean;
}

/** The adventure card's bonus loot label and the PvP card's running-showdown banner ("LTA EVENT ACTIVE"). */
export function applySelectBindings(view: UiTree, marks: SelectMarks = { bonus: false, ltaActive: false }, loc?: Pick<Loc, "t">): void {
  hide(view.root, SELECT_HIDDEN);
  const root = view.root;
  setActive(root.find(SELECT.adventureBonus), marks.bonus);
  setActive(root.find(SELECT.ltaActive), marks.ltaActive);
  if (marks.ltaActive && loc) setText(root.find(SELECT.ltaActiveLabel), loc.t("LTA_EVENT_ACTIVE"));
}

/** What the battle mode selection marks (tests, the end-to-end hook). */
export const selectTexts = (view: UiTree): { bonus: boolean; lta: string | null } => ({
  bonus: view.root.find(SELECT.adventureBonus).active,
  lta: view.root.find(SELECT.ltaActive).active ? textOf(view.root.find(SELECT.ltaActiveLabel)) : null,
});

// --- PvP mode list ---------------------------------------------------------------------------------------------

export const MODE_VIEW = "ui_view_pvpmodeview";
const MODE_SCROLL = `${O}/ModeScrollViewCanvas/Scroll View`;
export const MODE = {
  scroll: MODE_SCROLL,
  content: `${MODE_SCROLL}/Viewport/Content`,
  /** below each list item */
  arena: "PvpArena",
  lta: "LTA",
  arenaLocked: "PvpArena/Locked",
  arenaBonus: "PvpArena/Pvp Bonus Loot Container",
  daily: `${O}/DailyPvpRewardWidget`,
  rankIcon: `${O}/DailyPvpRewardWidget/Pvp Rank/Pvp Rank Icon`,
  rankPlaceholder: `${O}/DailyPvpRewardWidget/Pvp Rank/Pvp Rank Placeholder`,
  inventory: `${O}/Left Bar/Inventory`,
  chat: `${O}/Left Bar/ChatPreviewIconWidget`,
} as const;

/** the daily arena pack widget's parts (the same widget in the mode list, the lobby and the result views) */
export interface PackPaths {
  lock: string;
  claim: string;
  heading: string;
  countdown: string;
  stars: string;
  starsLabel: string;
  particles: string;
  button: string;
}
export const pack = (root: string, button: string, stars: string, starsLabel: string, particles: string): PackPaths => ({
  button: `${root}/${button}`,
  lock: `${root}/${button}/Lock`,
  claim: `${root}/Open now label`,
  heading: `${root}/Next in heading label`,
  countdown: `${root}/Next in timer label`,
  stars: `${root}/${stars}`,
  starsLabel: `${root}/${starsLabel}`,
  particles: `${root}/${particles}`,
});
export const MODE_PACK = pack(MODE.daily, "Pack", "Pvp Star Count bg", "Pvp Star Count bg/Pvp Star Count", "Claimable VFX Canvas");

/** Binds the daily arena pack widget (lock and timer, trophies being earned, OPEN NOW). */
export function bindPack(root: UiNode, p: PackPaths, d: DailyPack, loc: Pick<Loc, "t">): void {
  setActive(root.find(p.lock), d.locked);
  setActive(root.find(p.heading), d.locked);
  setActive(root.find(p.countdown), d.locked);
  if (d.countdown !== null) setText(root.find(p.countdown), formatTimeLeft(d.countdown, loc));
  setActive(root.find(p.stars), d.stars !== null);
  if (d.stars !== null) setText(root.find(p.starsLabel), d.stars);
  setActive(root.find(p.claim), d.claim);
  setActive(root.find(p.particles), d.claim);
}

export interface ModeData {
  arenaUnlocked: boolean;
  league: League | null;
  pack: DailyPack;
}

/** The PvP mode list with the arena's tile (summoner showdown tiles are their own feature), the league and the pack. */
export function applyModeBindings(view: UiTree, d: ModeData, loc: Pick<Loc, "t">, icons: ReadonlyMap<string, ImageRef>): void {
  const root = view.root;
  const item = listItemIn(view, MODE.scroll).clone();
  setActive(item, true);
  const group = item.component("CanvasGroup");
  if (group) group.alpha = 1;
  setActive(item.find(MODE.lta), false);
  setActive(item.find(MODE.arena), true);
  setActive(item.find(MODE.arenaLocked), !d.arenaUnlocked);
  setActive(item.find(MODE.arenaBonus), false);
  root.find(MODE.content).children = [item];
  setActive(root.find(MODE.daily), d.arenaUnlocked);
  const icon = d.league ? icons.get(d.league.icon) : undefined;
  showTexture(root.find(MODE.rankIcon), icon);
  setActive(root.find(MODE.rankPlaceholder), !icon);
  bindPack(root, MODE_PACK, d.pack, loc);
}

/** the arena tile of the bound mode list */
export const arenaTile = (view: UiTree): UiNode => view.root.find(MODE.content).children[0]!.find(MODE.arena);

// --- lobby -----------------------------------------------------------------------------------------------------

export const LOBBY_VIEW = "ui_view_pvplobbyview";
export const LOBBY = {
  title: `${O}/Title`,
  inventory: `${O}/Inventory`,
  weekly: `${O}/Weekly Rewards Button`,
  weeklyIcon: `${O}/Weekly Rewards Button/League Image`,
  weeklyScore: `${O}/Weekly Rewards Button/Points Label`,
  season: `${O}/Season Rewards Button`,
  seasonIcon: `${O}/Season Rewards Button/League Image`,
  seasonScore: `${O}/Season Rewards Button/Points Label`,
  timer: `${O}/Timer Parent`,
  timerPrefix: `${O}/Timer Parent/Timer Prefix`,
  timerLabel: `${O}/Timer Parent/Timer`,
  daily: `${O}/Daily Pvp Reward`,
} as const;
export const LOBBY_PACK = pack(LOBBY.daily, "Image", "w", "w/star count", "Image/vfx_ui_pack_ambient_01");
export const LOBBY_HIDDEN: readonly Hidden[] = [
  { path: `${O}/Daily Pvp Reward/Event Left Banner`, why: "event banners come with the lobby response; the server sends none" },
  { path: `${O}/Daily Pvp Reward/Banner Text`, why: "event banners come with the lobby response; the server sends none" },
  { path: `${O}/Event right banner`, why: "event banners come with the lobby response; the server sends none" },
  { path: `${O}/Event Bottom Text`, why: "event banners come with the lobby response; the server sends none" },
  { path: "Canvas", why: "an empty canvas beside the overlay" },
  { path: "Icon", why: "a stray image beside the overlay" },
];

export interface LobbyData {
  league: League | null;
  score: bigint;
  season: { prefixKey: string; until: number; rewards: boolean } | null;
  pack: DailyPack;
  now: number;
}

/** The lobby over the arena's squad select. */
export function applyLobbyBindings(view: UiTree, d: LobbyData, loc: Pick<Loc, "t">, icons: ReadonlyMap<string, ImageRef>): void {
  const root = view.root;
  hide(root, LOBBY_HIDDEN);
  const icon = d.league ? icons.get(d.league.icon) : undefined;
  for (const [i, s] of [
    [LOBBY.weeklyIcon, LOBBY.weeklyScore],
    [LOBBY.seasonIcon, LOBBY.seasonScore],
  ] as const) {
    showTexture(root.find(i), icon);
    setText(root.find(s), abbreviated(d.score));
  }
  setActive(root.find(LOBBY.timer), d.season !== null);
  if (d.season) {
    setText(root.find(LOBBY.timerPrefix), loc.t(d.season.prefixKey));
    setText(root.find(LOBBY.timerLabel), formatTimeLeft(d.season.until - d.now, loc));
  }
  setActive(root.find(LOBBY.weekly), d.season?.rewards ?? false);
  setActive(root.find(LOBBY.season), d.season?.rewards ?? false);
  bindPack(root, LOBBY_PACK, d.pack, loc);
}

export function lobbyTexts(view: UiTree): { weekly: string; season: string; timer: string | null; pack: { locked: boolean; stars: string | null; claim: boolean } } {
  const root = view.root;
  return {
    weekly: textOf(root.find(LOBBY.weeklyScore)),
    season: textOf(root.find(LOBBY.seasonScore)),
    timer: root.find(LOBBY.timer).active ? `${textOf(root.find(LOBBY.timerPrefix))} ${textOf(root.find(LOBBY.timerLabel))}` : null,
    pack: {
      locked: root.find(LOBBY_PACK.lock).active,
      stars: root.find(LOBBY_PACK.stars).active ? textOf(root.find(LOBBY_PACK.starsLabel)) : null,
      claim: root.find(LOBBY_PACK.claim).active,
    },
  };
}

// --- searching popup -------------------------------------------------------------------------------------------

export function applyMatchmakingBindings(popup: UiTree, loc: Pick<Loc, "t">): void {
  setText(popup.root.find(MATCHMAKING.label), plainText(loc.t("PVP_FINDING_MATCH")));
}

// --- results ---------------------------------------------------------------------------------------------------

export const BACKDROP_VIEW = "ui_view_pvpbattleresultsbackdropview";
export const BACKDROP = { victory: `${O}/Victory BG`, defeat: `${O}/Defeat BG` } as const;
export const RANK_VIEW = "ui_view_pvpbattleresultsrankview";
export const RANK = {
  oldIcon: `${O}/Old Rank Icon`,
  icon: `${O}/Current Rank Icon`,
  newLeague: `${O}/New League Label`,
  newLeagueName: `${O}/New League Label/New League Name`,
  score: `${O}/Score Value Label`,
  continue: `${O}/Continue Button`,
} as const;
export const PVP_VICTORY_VIEW = "ui_view_pvpbattleresultsvictoryview";
export const PVP_DEFEAT_VIEW = "ui_view_pvpbattleresultsdefeatview";
export const RESULT = {
  victoryLabel: `${O}/Banner/Victory Label`,
  defeatLabel: `${O}/Banner/Defeat Label`,
  reason: `${O}/End Reason Label`,
  active: `${O}/Season Active`,
  icon: `${O}/Season Active/Current Rank Icon`,
  score: `${O}/Season Active/Score Label`,
  inactive: `${O}/Season Inactive`,
  inactiveTimer: `${O}/Season Inactive/Inactive Label/Inactive Timer Label`,
  rewards: `${O}/Scroll View Canvas/Scroll View`,
  rewardsContent: `${O}/Scroll View Canvas/Scroll View/Viewport/Content`,
  stars: [1, 2, 3].map((i) => `${O}/PvpResultsStars/Star Container ${i}`),
  leaderboard: `${O}/Leaderboard Button`,
  continue: `${O}/Continue Button`,
} as const;
export const RESULT_PACK = (won: boolean) => pack(`${O}/${won ? "PvpDailyRewardWidget" : "PvpDailyRewardWidgetV2"}`, "Image", "Daily pvp progress", "Daily pvp progress/star count", "Image/vfx_ui_pack_ambient_01");
/** the view's own world-space backdrop (named "World (1)" in the victory view, "World" in the defeat view) */
const RESULT_HIDDEN = (won: boolean): readonly Hidden[] => [{ path: won ? "World (1)" : "World", why: "the 3D backdrop behind the overlay is drawn by the backdrop view" }];

export function applyBackdropBindings(view: UiTree, won: boolean): void {
  setActive(view.root.find(BACKDROP.victory), won);
  setActive(view.root.find(BACKDROP.defeat), !won);
}

export interface RankData {
  oldLeague: League | null;
  league: League | null;
  oldScore: bigint;
  score: bigint;
}

/** The league view: the old and new league icons, the new score, and the new league's name when it changed. */
export function applyRankBindings(view: UiTree, d: RankData, loc: Pick<Loc, "t">, icons: ReadonlyMap<string, ImageRef>): void {
  const root = view.root;
  showTexture(root.find(RANK.oldIcon), d.oldLeague ? icons.get(d.oldLeague.icon) : undefined);
  showTexture(root.find(RANK.icon), d.league ? icons.get(d.league.icon) : undefined);
  setText(root.find(RANK.score), abbreviated(d.score));
  const changed = d.oldLeague?.id !== d.league?.id;
  setActive(root.find(RANK.newLeague), changed);
  if (changed && d.league) setText(root.find(RANK.newLeagueName), loc.t(d.league.nameKey));
}

export interface PvpResultData {
  won: boolean;
  score: bigint;
  league: League | null;
  stars: number;
  /** the end reason's text ("" for none) */
  reason: string;
  rewards: Reward[];
  /** the season runs (score shown), else the time to the next season */
  seasonActive: boolean;
  nextSeasonIn: number;
  pack: DailyPack;
}

export function applyPvpResultBindings(view: UiTree, d: PvpResultData, loc: Pick<Loc, "t">, icons: ReadonlyMap<string, ImageRef>): void {
  const root = view.root;
  hide(root, RESULT_HIDDEN(d.won));
  showTexture(root.find(RESULT.icon), d.league ? icons.get(d.league.icon) : undefined);
  setText(root.find(RESULT.score), abbreviated(d.score));
  RESULT.stars.forEach((p, i) => setActive(root.find(p), i < d.stars));
  setText(root.find(RESULT.reason), d.reason);
  setActive(root.find(RESULT.active), d.seasonActive);
  setActive(root.find(RESULT.inactive), !d.seasonActive);
  if (!d.seasonActive) setText(root.find(RESULT.inactiveTimer), formatTimeLeft(d.nextSeasonIn, loc));
  // the original turns the ranking button's parts off (its frame shows nothing: measured, no button on the result)
  setActive(root.find(RESULT.leaderboard), false);
  const proto = listItemIn(view, RESULT.rewards);
  root.find(RESULT.rewardsContent).children = d.rewards.map((r) => {
    const it = proto.clone();
    bindReward(it, r, icons);
    return it;
  });
  bindPack(root, RESULT_PACK(d.won), d.pack, loc);
}

export function pvpResultTexts(view: UiTree): { score: string; stars: number; rewards: string[]; season: boolean } {
  const root = view.root;
  return {
    score: textOf(root.find(RESULT.score)),
    stars: RESULT.stars.filter((p) => root.find(p).active).length,
    rewards: root.find(RESULT.rewardsContent).children.map((i) => textOf(i.find("Label"))),
    season: root.find(RESULT.active).active,
  };
}
