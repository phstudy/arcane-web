// The tournament's daily rank rewards (the lobby's REWARDS): a popup view over the lobby (ui_view_kothrankrewardsview)
// listing the rank bands from the top, each with its title (RANK: 1, RANKS: 4 - 10, the last band RANK: 5001+), its
// rank icon (gold, silver, bronze for the first places, the plain one after) and up to three of its daily payout; the
// player's band marked CURRENT RANK. The time to the daily payout counts down at the bottom. The close button, a tap
// outside the window or back take it off.
import { rewardDetailsTaps } from "./reward-details";
import { create } from "@bufbuild/protobuf";
import type { Screen } from "../app";
import type { Gamedata } from "../content/gamedata";
import type { Loc } from "../content/loc";
import { KothRankRewardPreviewRequestSchema, KothRankRewardPreviewResponseSchema, type KothRankRewardPreviewResponse } from "../gen/serverproto_pb";
import { NO_SCRIM, read } from "../server-requests";
import { tappedOutside } from "../ui/hit";
import { VerticalScroll } from "../ui/scroll";
import { formatTimeLeft } from "../ui/time-format";
import { setActive, setText, textOf, type ImageRef, type UiNode, type UiTree } from "../ui/tree";
import { listItemIn, locateIcons, prefabOf } from "./bind";
import type { Nav } from "./nav";
import { bindReward, rewardIcons, rewardsOfCounts, type Reward } from "./reward-items";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";
import { serverNow } from "../net/server-clock";

declare global {
  interface Window {
    /** what the tournament's rank rewards popup shows, on pages opened with ?e2e */
    __arcaneKothRankRewards?: ReturnType<typeof kothRankRewardTexts>;
  }
}

export const KOTH_REWARDS_VIEW = "ui_view_kothrankrewardsview";
const W = "Overlay Canvas/Window";
const LIST = `${W}/Scroll View Canvas/Scroll View`;
export const KOTH_REWARDS = {
  scrim: "Overlay Canvas/Scrim",
  window: W,
  close: `${W}/Close Button`,
  list: LIST,
  viewport: `${LIST}/Viewport`,
  content: `${LIST}/Viewport/Content`,
  payout: "Overlay Canvas/Payout countdown",
  payoutTime: "Overlay Canvas/Payout countdown/ETA",
} as const;
export const BAND_ROW = { title: "Rank Title", icon: "Trophy", current: "Current Rank Indicator", rewards: "Reward Item Parent" } as const;
const MAX_REWARDS = 3;

export interface Band {
  /** the band's best and worst rank */
  top: number;
  bottom: number;
  rewards: Reward[];
  current: boolean;
}

/** The bands in the server's order, the player's (its rank within the band) marked. */
export function kothBands(preview: KothRankRewardPreviewResponse, rank: number, gd: Gamedata): Band[] {
  return preview.rankRewardPreviews.map((p) => {
    const top = Number(p.kothMaxRank);
    const bottom = Number(p.kothMinRank);
    return { top, bottom, rewards: rewardsOfCounts(p.dailyPayout, gd, true).slice(0, MAX_REWARDS), current: rank >= top && rank <= bottom };
  });
}

/** A band's title: the last band "RANK: top+", one rank "RANK: n", else "RANKS: top - bottom". */
export function bandTitle(b: Pick<Band, "top" | "bottom">, last: boolean, loc: Pick<Loc, "t">): string {
  if (last) return loc.t("KOTH_RANK_REWARDS_BOTTOM_RANK_FORMAT", b.top);
  if (b.top === b.bottom) return loc.t("KOTH_RANK_REWARDS_RANK_FORMAT", b.top);
  return loc.t("KOTH_RANK_REWARDS_RANK_RANGE_FORMAT", b.top, b.bottom);
}

function bindBand(view: UiTree, row: UiNode, b: Band, last: boolean, loc: Loc, icons: ReadonlyMap<string, ImageRef>): void {
  setActive(row, true);
  setText(row.find(BAND_ROW.title), bandTitle(b, last, loc));
  setActive(row.find(BAND_ROW.current), b.current);
  const refs = row.components.find((c) => c.spriteRefs?.["_playerRankSpriteLookup._emptyRankSprite"])?.spriteRefs ?? {};
  const img = row.find(BAND_ROW.icon).component("Image");
  if (img) img.sprite = refs[`_playerRankSpriteLookup._rankSprites.${b.top - 1}`] ?? refs["_playerRankSpriteLookup._emptyRankSprite"] ?? img.sprite;
  const item = prefabOf(view, row, "_rewardListItem");
  row.find(BAND_ROW.rewards).children = b.rewards.map((r) => {
    const copy = item.clone();
    bindReward(copy, r, icons);
    return copy;
  });
}

export function applyKothRewardBindings(view: UiTree, bands: readonly Band[], payoutAt: number, now: number, loc: Loc, icons: ReadonlyMap<string, ImageRef>): void {
  const proto = listItemIn(view, KOTH_REWARDS.list);
  view.root.find(KOTH_REWARDS.content).children = bands.map((b, i) => {
    const row = proto.clone();
    bindBand(view, row, b, i === bands.length - 1, loc, icons);
    return row;
  });
  setPayout(view, payoutAt, now, loc);
}

function setPayout(view: UiTree, payoutAt: number, now: number, loc: Loc): void {
  setActive(view.root.find(KOTH_REWARDS.payout), payoutAt > 0);
  if (payoutAt > 0) setText(view.root.find(KOTH_REWARDS.payoutTime), formatTimeLeft(Math.max(0, payoutAt - now), loc));
}

export function kothRankRewardTexts(view: UiTree): { payout: string | null; rows: { title: string; current: boolean; rewards: string[] }[] } {
  const root = view.root;
  return {
    payout: root.find(KOTH_REWARDS.payout).active ? textOf(root.find(KOTH_REWARDS.payoutTime)) : null,
    rows: root.find(KOTH_REWARDS.content).children.map((r) => ({
      title: textOf(r.find(BAND_ROW.title)),
      current: r.find(BAND_ROW.current).active,
      rewards: r.find(BAND_ROW.rewards).children.map((i) => textOf(i.find("Label"))),
    })),
  };
}

interface RewardsScene extends Scene {
  trees: [UiTree];
  payoutAt: number;
}

/** The tournament's rank rewards popup (a popup view: the lobby stays under it). */
export function kothRankRewardsScreen(nav: Nav, options: { now?: () => number; tickMs?: number } = {}): Screen {
  const session = nav.session;
  const now = options.now ?? serverNow;
  const view = new ViewCanvas<RewardsScene>("koth-rank-rewards", "tournament rank rewards", true);
  rewardDetailsTaps(nav, view); // a reward list's item opens its details
  let scroll: VerticalScroll | undefined;
  const publish = () => {
    if (view.scene && exposeForTests()) window.__arcaneKothRankRewards = kothRankRewardTexts(view.scene.trees[0]);
  };
  view.afterDraw = (laid) => scroll?.measure(laid[0]!);
  view.run(
    async () => {
      const [gd, player, tree, preview] = await Promise.all([
        session.gamedata("inventoryItem"),
        session.player(),
        session.assets.prefab(KOTH_REWARDS_VIEW),
        read(session, "koth_rank_reward_preview", create(KothRankRewardPreviewRequestSchema, {}), KothRankRewardPreviewResponseSchema, NO_SCRIM),
      ]);
      const bands = kothBands(preview, Number(player.kothRank), gd);
      const icons = await locateIcons(session.assets, bands.flatMap((b) => rewardIcons(b.rewards)));
      const payoutAt = Number(player.kothPayoutTimestamp);
      applyKothRewardBindings(tree, bands, payoutAt, now(), session.loc, icons);
      return { trees: [tree], images: await sceneImages(session.assets, [tree]), payoutAt };
    },
    "the tournament rank rewards",
    (e) => nav.log(e),
    (scene) => {
      const root = scene.trees[0].root;
      scroll = new VerticalScroll(root.find(KOTH_REWARDS.viewport), root.find(KOTH_REWARDS.content));
      publish();
    },
  );
  const ticker = window.setInterval(() => {
    const scene = view.scene;
    if (!scene) return;
    setPayout(scene.trees[0], scene.payoutAt, now(), session.loc);
    view.invalidate();
  }, options.tickMs ?? 1000);
  view.onPointer({
    drag: (dy) => scroll?.byPixels(-dy) && view.invalidate(),
    wheel: (dy) => scroll?.byPixels(dy) && view.invalidate(),
    tap(x, y) {
      const scene = view.scene;
      if (!scene) return;
      const root = scene.trees[0].root;
      const on = view.hits(x, y);
      if (on.includes(root.find(KOTH_REWARDS.close)) || tappedOutside(on, root.find(KOTH_REWARDS.scrim), root.find(KOTH_REWARDS.window))) nav.back();
    },
  });
  return {
    el: view.el,
    dispose() {
      clearInterval(ticker);
      view.dispose();
      delete window.__arcaneKothRankRewards;
    },
  };
}
