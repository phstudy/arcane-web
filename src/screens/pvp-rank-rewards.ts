// The arena's rank reward tables (the lobby's WEEKLY and SEASON REWARDS buttons): a popup view over the lobby
// (ui_view_pvprankrewardsview) listing every league, lowest first, with its name, icon, the trophies it starts at and
// up to three of its rewards for that payout (weekly or season), the player's league marked CURRENT RANK and tinted;
// the time to the payout (the next weekly payout, or the season's end) counts down under the title. The first time
// the popup opens in a session the list is scrolled to the player's league. The close button, a tap outside the
// window or back take it off.
import { rewardDetailsTaps } from "./reward-details";
import type { Screen } from "../app";
import type { Gamedata } from "../content/gamedata";
import type { Loc } from "../content/loc";
import type { PvpRankRewardPreviewResponse } from "../gen/serverproto_pb";
import { tappedOutside } from "../ui/hit";
import { grouped } from "../ui/number-format";
import { VerticalScroll } from "../ui/scroll";
import { formatTimeLeft } from "../ui/time-format";
import { setActive, setText, textOf, type ImageRef, type Rgba, type UiNode, type UiTree } from "../ui/tree";
import { listItemIn, locateIcons, prefabOf, showTexture } from "./bind";
import type { Nav } from "./nav";
import { leagueOf, PVP_TABLES } from "./pvp-data";
import { bindReward, rewardIcons, rewardsOfCounts, type Reward } from "./reward-items";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";
import { serverNow } from "../net/server-clock";

declare global {
  interface Window {
    /** what the arena's rank rewards popup shows, on pages opened with ?e2e */
    __arcanePvpRankRewards?: ReturnType<typeof rankRewardTexts>;
  }
}

export const RANK_REWARDS_VIEW = "ui_view_pvprankrewardsview";
const W = "Overlay Canvas/Window";
const LIST = `${W}/Scroll View Canvas/Scroll View`;
export const RANK_REWARDS = {
  scrim: "Overlay Canvas/Scrim",
  window: W,
  title: `${W}/Title`,
  close: `${W}/Close Button`,
  list: LIST,
  viewport: `${LIST}/Viewport`,
  content: `${LIST}/Viewport/Content`,
  payout: "Overlay Canvas/Payout countdown",
  payoutTime: "Overlay Canvas/Payout countdown/ETA",
} as const;
/** below each league row */
export const RANK_ROW = {
  title: "Rank Title",
  icon: "Rank Icon",
  points: "Points Value",
  current: "Current Rank Indicator",
  glow: "Glow",
  background: "BG",
  rewards: "Reward Item Parent",
} as const;
/** a row shows at most this many of its rewards */
const MAX_REWARDS = 3;

export type Payout = "weekly" | "season";

/** One league's row. */
export interface RankRow {
  id: number;
  nameKey: string;
  icon: string;
  minScore: number;
  rewards: Reward[];
}

export interface RankRewardsData {
  payout: Payout;
  rows: RankRow[];
  /** the player's league (none below the lowest) */
  current: number | null;
  /** when the payout comes, epoch seconds; none: the countdown is hidden */
  payoutAt: number | null;
}

/** The popup's rows and countdown from the server's preview (leagues it names that gamedata lacks are left out). */
export function rankRewardsData(preview: PvpRankRewardPreviewResponse, payout: Payout, score: bigint, gd: Gamedata): RankRewardsData {
  const ranks = gd.byId("pvpRank");
  const rows = preview.rankRewardPreviews.flatMap((p) => {
    const r = ranks.get(Number(p.pvpRankId));
    if (!r) return [];
    const rewards = rewardsOfCounts(payout === "weekly" ? p.weeklyPayout : p.seasonPayout, gd, true).slice(0, MAX_REWARDS);
    return [{ id: Number(p.pvpRankId), nameKey: String(r.rankNameKey ?? ""), icon: String(r.icon ?? ""), minScore: Number(r.minScore ?? 0), rewards }];
  });
  const at = Number(payout === "weekly" ? preview.nextPayoutTime : preview.seasonEndTime);
  return { payout, rows, current: leagueOf(gd, score)?.id ?? null, payoutAt: preview.seasonEndTime ? at : null };
}

/** Fills the popup for `d` at `now` (epoch seconds). */
export function applyRankRewardBindings(view: UiTree, d: RankRewardsData, now: number, loc: Loc, icons: ReadonlyMap<string, ImageRef>): void {
  const root = view.root;
  setText(root.find(RANK_REWARDS.title), loc.t(d.payout === "weekly" ? "PVP_RANK_REWARDS_TITLE" : "PVP_RANK_REWARDS_SEASON_TITLE"));
  const proto = listItemIn(view, RANK_REWARDS.list);
  root.find(RANK_REWARDS.content).children = d.rows.map((r) => {
    const row = proto.clone();
    bindRow(view, row, r, r.id === d.current, loc, icons);
    return row;
  });
  setPayoutTimer(view, d.payoutAt, now, loc);
}

function bindRow(view: UiTree, row: UiNode, r: RankRow, current: boolean, loc: Loc, icons: ReadonlyMap<string, ImageRef>): void {
  setActive(row, true);
  setText(row.find(RANK_ROW.title), loc.t(r.nameKey));
  showTexture(row.find(RANK_ROW.icon), icons.get(r.icon));
  setText(row.find(RANK_ROW.points), grouped(r.minScore));
  for (const p of [RANK_ROW.current, RANK_ROW.glow]) setActive(row.find(p), current);
  const colors = row.components.find((c) => c.colorRefs?._currentRankColor)?.colorRefs ?? {};
  const color: Rgba | undefined = current ? colors._currentRankColor : colors._notCurrentRankColor;
  const bg = row.find(RANK_ROW.background).component("Image");
  if (bg && color) bg.color = color;
  const item = prefabOf(view, row, "_rewardListItem");
  row.find(RANK_ROW.rewards).children = r.rewards.map((rw) => {
    const copy = item.clone();
    bindReward(copy, rw, icons);
    return copy;
  });
}

/** The payout countdown (hidden without a payout time); ticks alone. */
export function setPayoutTimer(view: UiTree, at: number | null, now: number, loc: Loc): void {
  setActive(view.root.find(RANK_REWARDS.payout), at !== null);
  if (at !== null) setText(view.root.find(RANK_REWARDS.payoutTime), formatTimeLeft(Math.max(0, at - now), loc));
}

/** What the popup shows: read back for tests and the end-to-end hook. */
export function rankRewardTexts(view: UiTree): { title: string; payout: string | null; rows: { title: string; points: string; current: boolean; rewards: string[] }[] } {
  const root = view.root;
  return {
    title: textOf(root.find(RANK_REWARDS.title)),
    payout: root.find(RANK_REWARDS.payout).active ? textOf(root.find(RANK_REWARDS.payoutTime)) : null,
    rows: root.find(RANK_REWARDS.content).children.map((r) => ({
      title: textOf(r.find(RANK_ROW.title)),
      points: textOf(r.find(RANK_ROW.points)),
      current: r.find(RANK_ROW.current).active,
      rewards: r.find(RANK_ROW.rewards).children.map((i) => textOf(i.find("Label"))),
    })),
  };
}

/** the list was scrolled to the player's league once this session (the original does it on the first opening only) */
let scrolledThisSession = false;

interface RankRewardsScene extends Scene {
  trees: [UiTree];
  data: RankRewardsData;
}

/** The popup for `payout` from the lobby's preview (a popup view: the lobby stays under it). */
export function pvpRankRewardsScreen(nav: Nav, payout: Payout, preview: PvpRankRewardPreviewResponse, options: { now?: () => number; tickMs?: number } = {}): Screen {
  const session = nav.session;
  const now = options.now ?? serverNow;
  const view = new ViewCanvas<RankRewardsScene>("pvp-rank-rewards", "arena rank rewards", true);
  rewardDetailsTaps(nav, view); // a reward list's item opens its details
  let scroll: VerticalScroll | undefined;
  let scrollToRow: number | null = null;
  const publish = () => {
    if (view.scene && exposeForTests()) window.__arcanePvpRankRewards = rankRewardTexts(view.scene.trees[0]);
  };
  view.afterDraw = (laid) => {
    scroll?.measure(laid[0]!);
    if (scrollToRow === null || !view.scene) return;
    const row = view.scene.trees[0].root.find(RANK_REWARDS.content).children[scrollToRow];
    const at = laid[0]!.find((l) => l.node === row);
    const vp = laid[0]!.find((l) => l.node === view.scene!.trees[0].root.find(RANK_REWARDS.viewport));
    scrollToRow = null;
    if (at && vp && scroll?.by((at.rect.y - vp.rect.y) / vp.scale)) view.invalidate();
  };
  view.run(
    async () => {
      const [gd, player, tree] = await Promise.all([session.gamedata(...PVP_TABLES), session.player(), session.assets.prefab(RANK_REWARDS_VIEW)]);
      const data = rankRewardsData(preview, payout, player.pvpScore?.currentSeasonScore ?? 0n, gd);
      const icons = await locateIcons(session.assets, [...data.rows.map((r) => r.icon), ...data.rows.flatMap((r) => rewardIcons(r.rewards))]);
      applyRankRewardBindings(tree, data, now(), session.loc, icons);
      return { trees: [tree], images: await sceneImages(session.assets, [tree]), data };
    },
    "the arena rank rewards",
    (e) => nav.log(e),
    (scene) => {
      const root = scene.trees[0].root;
      scroll = new VerticalScroll(root.find(RANK_REWARDS.viewport), root.find(RANK_REWARDS.content));
      const i = scene.data.rows.findIndex((r) => r.id === scene.data.current);
      if (!scrolledThisSession && i > 0) scrollToRow = i;
      scrolledThisSession = true;
      publish();
    },
  );
  const ticker = window.setInterval(() => {
    const scene = view.scene;
    if (!scene) return;
    setPayoutTimer(scene.trees[0], scene.data.payoutAt, now(), session.loc);
    view.invalidate();
    publish();
  }, options.tickMs ?? 1000);
  view.onPointer({
    drag: (dy) => scroll?.byPixels(-dy) && view.invalidate(),
    wheel: (dy) => scroll?.byPixels(dy) && view.invalidate(),
    tap(x, y) {
      const scene = view.scene;
      if (!scene) return;
      const root = scene.trees[0].root;
      const on = view.hits(x, y);
      if (on.includes(root.find(RANK_REWARDS.close)) || tappedOutside(on, root.find(RANK_REWARDS.scrim), root.find(RANK_REWARDS.window))) nav.back();
    },
  });
  return {
    el: view.el,
    dispose() {
      clearInterval(ticker);
      view.dispose();
      delete window.__arcanePvpRankRewards;
    },
  };
}
