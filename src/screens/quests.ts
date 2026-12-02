// The quest screen (daily missions): the quest tabs (ui_view_playeractivitytabview) with the daily quests
// (ui_view_dailyactivityview, bound by quests-bindings.ts) and the currency header, drawn on one canvas. A tap on a
// quest selects it (its rewards show on the right); CLAIM takes the selected quest's rewards, the banner's CLAIM the
// complete-all reward (once each, however often tapped: reward-claims.ts; the claimed quest leaves the list and the
// header shows the new counts); GO follows the quest's deep link. The list follows the player: the server's quest
// pushes redraw it. A quest with reward choices opens the choose-reward popup instead (the campaign chests' view):
// an option's CLAIM claims that choice, then the granted items show; the outside closes it. The other tabs open their
// screens (quest-tabs.ts). The header's back button goes back, its home button goes home.
import { refuse } from "./refusal";
import { rewardDetailsTaps } from "./reward-details";
import { create } from "@bufbuild/protobuf";
import { headerEnergyTaps } from "./header-energy";
import type { Screen, Session } from "../app";
import type { Gamedata } from "../content/gamedata";
import { ClaimActivityRequestSchema, ClaimActivityResponseSchema, ClaimDailyEnergyGiftRequestSchema, ClaimDailyEnergyGiftResponseSchema, InventoryItemSchema, PlayerActivityType, type Player, type PlayerActivity } from "../gen/serverproto_pb";
import { atGlobalCap, energyGifts, ENERGY_GIFT_TABLES, type EnergyGift } from "./energy-gifts";
import { AdRewardPopup } from "./ad-reward-popup";
import { VerticalScroll } from "../ui/scroll";
import type { ImageRef, UiTree } from "../ui/tree";
import { locateIcons } from "./bind";
import { followDeepLink } from "./deep-link";
import { applyHudBindings, HUD_BACK, HUD_HOME, HUD_VIEW, refreshHudCounts } from "./home-bindings";
import { hudFor } from "./hud-config";
import type { Nav } from "./nav";
import { openQuestTab } from "./quest-tabs";
import { bindViewXp } from "./player-xp";
import { applyDailyBindings, applyTabBindings, dailyRows, firstRow, giftTexts as giftRowTexts, rowKey, setResetTimer, tickGiftTimers, DAILY, DAILY_VIEW, dailyTexts, QuestTab, TAB_VIEW, type DailyData } from "./quests-bindings";
import { dailyQuests, isClaimable } from "./quests-data";
import { claimOnce } from "./reward-claims";
import { rewardIcons, rewardsOf, type Reward } from "./reward-items";
import { centreOf, hudFlyTo } from "./hud-flyup";
import { fetchMissingImages } from "./view-parts";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";
import { LIGHT_SCRIM } from "../server-requests";
import { tappedOutside } from "../ui/hit";
import { applyChooseBindings, CHOOSE, CHOOSE_VIEW, chooseAt, rewardChoice } from "./campaign-chests";
import { packOpeningScreen } from "./pack-opening";
import { serverNow } from "../net/server-clock";

declare global {
  interface Window {
    /** what the quest screen shows, on pages opened with ?e2e (read by the end-to-end test) */
    __arcaneQuests?: ReturnType<typeof dailyTexts> & { choosing: number | null; withChoices: number[]; adReward: ReturnType<AdRewardPopup["texts"]>; gifts: ReturnType<typeof giftRowTexts> };
  }
}

export const QUEST_TABLES = ["inventoryItem", ...ENERGY_GIFT_TABLES];

export interface QuestsScene extends Scene {
  /** drawn in order: the tabs (with the screen's background), the daily quests, the header */
  trees: [tabs: UiTree, daily: UiTree, hud: UiTree];
  gd: Gamedata;
  player: Player;
  icons: Map<string, ImageRef>;
  data: DailyData;
}

export interface QuestsOptions {
  load?: (session: Session) => Promise<QuestsScene>;
  /** the time in epoch seconds (the daily reset is in epoch seconds) */
  now?: () => number;
  tickMs?: number;
  /** the quest selected first (a deep link's parameter) */
  selected?: bigint;
}

/** The daily view's data for the player at `now` (epoch seconds): the quests and the energy gifts. */
export function dailyData(player: Player, gd: Gamedata, now: number): DailyData {
  const quests = dailyQuests(player);
  const gifts = energyGifts(player, gd, now).map((gift) => ({ gift, rewards: rewardsOf([create(InventoryItemSchema, { id: gift.itemId, count: gift.amount })], gd) }));
  return {
    quests,
    rows: dailyRows(quests.list.map((quest) => ({ quest, rewards: rewardsOf(quest.rewards, gd) })), gifts, now),
    allRewards: quests.completeAll ? rewardsOf(quests.completeAll.rewards, gd) : [],
    playerLevel: player.level,
    dayEnd: Number(player.dayEndTimestamp),
  };
}

const iconsOf = (d: DailyData) => [...d.rows.flatMap((r) => rewardIcons(r.rewards)), ...rewardIcons(d.allRewards)];

async function loadForSession(session: Session): Promise<QuestsScene> {
  const [gd, player, tabs, daily, hud] = await Promise.all([
    session.gamedata(...QUEST_TABLES),
    session.player(),
    session.assets.prefab(TAB_VIEW),
    session.assets.prefab(DAILY_VIEW),
    session.assets.prefab(HUD_VIEW),
  ]);
  const data = dailyData(player, gd, serverNow());
  const icons = await locateIcons(session.assets, iconsOf(data));
  applyTabBindings(tabs, QuestTab.Daily);
  applyHudBindings(hud, player, await hudFor(session.assets, gd, player, "quests"));
  return { trees: [tabs, daily, hud], images: new Map(), gd, player, icons, data };
}

export function questsScreen(nav: Nav, options: QuestsOptions = {}): Screen {
  const session = nav.session;
  const load = options.load ?? loadForSession;
  const now = options.now ?? serverNow;
  const view = new ViewCanvas<QuestsScene>("quests", "quests");
  rewardDetailsTaps(nav, view); // a reward list's item opens its details
  let scroll: VerticalScroll | undefined;
  /** the selected row's key (rowKey; the first row when it is gone): a deep link's quest, else the list's first row */
  let selectedKey: string | null = options.selected !== undefined ? `quest ${options.selected}` : null;
  let disposed = false;

  const selectedIndex = (d: DailyData) => {
    const i = d.rows.findIndex((r) => rowKey(r) === selectedKey);
    if (i >= 0) return i;
    const first = firstRow(d.rows, now());
    return first ? d.rows.indexOf(first) : 0;
  };
  const publish = () => {
    const scene = view.scene;
    if (scene && exposeForTests()) window.__arcaneQuests = { ...dailyTexts(scene.trees[1]), choosing: choose ? choose.tree.root.find(CHOOSE.options).children.length : null, withChoices: scene.data.rows.flatMap((r, i) => ("quest" in r && r.quest.rewardChoices.length ? [i] : [])), gifts: giftRowTexts(scene.trees[1], scene.data), adReward: adReward.texts() };
  };
  /** what a watched video gave (the watch-a-video quest's claim) */
  const adReward = new AdRewardPopup(session, {
    get scene() {
      return view.scene;
    },
    invalidate: () => {
      view.invalidate();
      publish();
    },
    hitsIn: (i, x, y) => view.hitsIn(i, x, y),
  });
  /** binds the daily view for the player now; images it newly needs are fetched before the draw */
  const rebind = async (scene: QuestsScene) => {
    scene.data = dailyData(scene.player, scene.gd, now());
    for (const [k, v] of await locateIcons(session.assets, iconsOf(scene.data).filter((i) => !scene.icons.has(i)))) scene.icons.set(k, v);
    const i = selectedIndex(scene.data);
    const row = scene.data.rows[i];
    selectedKey = row ? rowKey(row) : null;
    applyDailyBindings(scene.trees[1], scene.data, i, now(), session.loc, scene.icons);
    await bindViewXp(session.assets, scene.trees[1].root, scene.gd, scene.player, session.loc);
    refreshHudCounts(scene.trees[2], scene.player, view);
    await fetchMissingImages(session.assets, scene, [scene.trees[1]]);
    if (disposed) return;
    view.draw();
    publish();
  };
  const failed = (e: unknown) => {
    if (disposed) return;
    nav.log(e);
  };

  /** where each reward of the list at `list` (the daily view's) shows now, with what flies from there */
  const rewardSpots = (scene: QuestsScene, list: string, rewards: readonly Reward[]) => {
    const items = scene.trees[1].root.find(`${list}/Viewport/Content`).children;
    const laid = new Map((view.laid[1] ?? []).map((l) => [l.node, l] as const));
    return rewards.flatMap((r, i) => {
      const at = items[i] && laid.get(items[i]);
      return at ? [{ itemId: Number(r.itemId), count: Number(r.count.replace(/\D/g, "")) || 1, from: centreOf(at) }] : [];
    });
  };

  /** the choose-reward popup of a quest with reward choices while it is open */
  let choose: { tree: UiTree; quest: PlayerActivity } | null = null;
  const closeChoose = () => {
    const scene = view.scene;
    const i = choose && scene ? scene.trees.lastIndexOf(choose.tree) : -1;
    if (i >= 0) scene!.trees.splice(i, 1);
    choose = null;
    view.invalidate();
  };
  /** a quest with reward choices: the choose-reward popup, one option per choice */
  const openChoose = async (quest: PlayerActivity) => {
    const tree = await session.assets.prefab(CHOOSE_VIEW);
    applyChooseBindings(tree, quest, session.loc);
    const scene = view.scene;
    if (!scene || disposed) return;
    for (const [k, v] of await sceneImages(session.assets, [tree])) if (!scene.images.has(k)) scene.images.set(k, v);
    closeChoose();
    (scene.trees as UiTree[]).push(tree);
    choose = { tree, quest };
    view.invalidate();
  };
  /** an option's CLAIM: claim_activity with the choice, once; then the granted items */
  const claimChoice = async (option: number) => {
    if (!choose) return;
    const { quest } = choose;
    try {
      const got = await claimOnce(
        session,
        `quest ${quest.definitionId}`,
        LIGHT_SCRIM,
        (send) => send.call("claim_activity", create(ClaimActivityRequestSchema, { definitionId: quest.definitionId, rewardChoice: rewardChoice(quest, option) }), ClaimActivityResponseSchema),
        { claimedActivity: { id: quest.definitionId, at: quest.currentValue } },
      );
      if (got === "busy" || disposed) return;
      closeChoose();
      nav.push((n) => packOpeningScreen(n, { granted: got, again: 0n }));
    } catch (e) {
      failed(e);
    }
  };

  const claim = async (quest: PlayerActivity, list: string, rewards: readonly Reward[]) => {
    if (!isClaimable(quest)) return refuse(nav.session.assets, view, session.loc.t("PLAYER_ACTIVITY_INCOMPLETE"), "default");
    if (quest.rewardChoices.length) return void openChoose(quest).catch(failed);
    const at = quest.currentValue; // its count when the claim goes out (the server's push may come first)
    const scene = view.scene;
    const spots = scene ? rewardSpots(scene, list, rewards) : [];
    try {
      const got = await claimOnce(
        session,
        `quest ${quest.definitionId}`,
        LIGHT_SCRIM,
        (send) => send.call("claim_activity", create(ClaimActivityRequestSchema, { definitionId: quest.definitionId }), ClaimActivityResponseSchema),
        { claimedActivity: { id: quest.definitionId, at } },
      );
      const now = view.scene;
      if (got === "busy" || !now || disposed) return;
      // a video's reward (the video counts as watched): the popup lists what it gave
      if (quest.type === PlayerActivityType.DAILY_WATCH_AD_PLAYER_ACTIVITY)
        return void adReward.show({ kind: "items", rewards: rewardsOf(got.map((g) => create(InventoryItemSchema, { id: g.itemId, count: g.count })), now.gd) }).catch(failed);
      // claimed: one fly-up per reward, from the rewards list to the header
      for (const s of spots) hudFlyTo(view, now.trees[2], 2, s.itemId, s.count, s.from);
    } catch (e) {
      failed(e);
    }
  };

  /**
   * A gift's CLAIM: refused at the energy's global cap (said); else claim_energy_gift once, the energy granted flies from
   * the rewards list to the header, the energy's gifts are the server's, and the list selects its first row again.
   */
  const claimGift = async (gift: EnergyGift) => {
    const scene = view.scene;
    if (!scene) return;
    if (atGlobalCap(scene.player, scene.gd, gift.itemId)) return refuse(nav.session.assets, view, session.loc.t("ENERGY_GIFT_CLAIM_AT_CAP"), "default");
    const spots = rewardSpots(scene, DAILY.rewards, scene.data.rows[selectedIndex(scene.data)]?.rewards ?? []);
    try {
      const got = await claimOnce(
        session,
        `energy gift ${gift.itemId}`,
        LIGHT_SCRIM,
        (send) => send.call("claim_energy_gift", create(ClaimDailyEnergyGiftRequestSchema, { energyItemId: gift.itemId }), ClaimDailyEnergyGiftResponseSchema),
        (res) => ({ energyTracker: { itemId: gift.itemId, dailyGifts: res.dailyGifts } }),
      );
      const after = view.scene;
      if (got === "busy" || !after || disposed) return;
      for (const s of spots) hudFlyTo(view, after.trees[2], 2, s.itemId, s.count, s.from);
      selectedKey = null;
      await rebind(after);
    } catch (e) {
      failed(e);
    }
  };

  // an energy the header shows opens its refresh popup

  const stopEnergy = headerEnergyTaps(nav, view);

  const stopListening = session.onPlayerChange(() => {
    const scene = view.scene;
    if (scene && !disposed) rebind(scene).catch(failed);
  });
  const ticker = window.setInterval(() => {
    const scene = view.scene;
    if (!scene || disposed) return;
    setResetTimer(scene.trees[1], scene.data.dayEnd, now(), session.loc);
    tickGiftTimers(scene.trees[1], scene.data, now(), session.loc);
    view.invalidate();
  }, options.tickMs ?? 1000);

  const scrollBy = (pixels: number) => {
    if (scroll?.byPixels(pixels)) view.invalidate();
  };
  view.afterDraw = (laid) => scroll?.measure(laid[1]!);
  view.run(
    async () => {
      const scene = await load(session);
      scene.images = await sceneImages(session.assets, scene.trees);
      return scene;
    },
    "the quests",
    (e) => nav.log(e),
    (scene) => {
      const daily = scene.trees[1].root;
      scroll = new VerticalScroll(daily.find(DAILY.viewport), daily.find(DAILY.content));
      return rebind(scene).catch(failed);
    },
  );
  view.onPointer({
    drag: (dy) => scrollBy(-dy),
    wheel: (dy) => scrollBy(dy),
    tap(x, y) {
      const scene = view.scene;
      if (!scene) return;
      const [tabs, daily, hud] = scene.trees;
      if (adReward.tap(x, y)) return publish();
      if (choose) {
        const on = view.hitsIn(scene.trees.length - 1, x, y);
        const i = chooseAt(choose.tree, on);
        if (i >= 0) void claimChoice(i);
        else if (tappedOutside(on, choose.tree.root.find(CHOOSE.scrim), choose.tree.root.find(CHOOSE.options))) closeChoose();
        return;
      }
      const onHud = view.hitsIn(2, x, y);
      if (onHud.includes(hud.root.find(HUD_BACK))) return nav.back();
      if (onHud.includes(hud.root.find(HUD_HOME))) return nav.home();
      const on = view.hitsIn(1, x, y);
      const at = (p: string) => on.includes(daily.root.find(p));
      const selRow = scene.data.rows[selectedIndex(scene.data)];
      if (selRow && "gift" in selRow) {
        if (at(DAILY.claim) && selRow.gift.start < now()) return void claimGift(selRow.gift);
      }
      const sel = selRow && "quest" in selRow ? selRow.quest : undefined;
      if (sel && at(DAILY.claim)) return void claim(sel, DAILY.rewards, selRow!.rewards);
      if (sel && at(DAILY.go)) {
        if (!followDeepLink(nav, Number(sel.deepLinkLocation), sel.deepLinkSublocation)) nav.log(new Error("That place is not in this client yet."));
        return;
      }
      if (scene.data.quests.completeAll && at(DAILY.banner.claim)) return void claim(scene.data.quests.completeAll, DAILY.banner.rewards, scene.data.allRewards);
      const i = daily.root.find(DAILY.content).children.findIndex((row) => on.includes(row));
      const row = scene.data.rows[i];
      if (row) {
        selectedKey = rowKey(row);
        return void rebind(scene).catch(failed);
      }
      openQuestTab(nav, tabs, view.hitsIn(0, x, y), QuestTab.Daily);
    },
  });
  return {
    el: view.el,
    dispose() {
      disposed = true;
      stopListening();
      stopEnergy();
      clearInterval(ticker);
      view.dispose();
      delete window.__arcaneQuests;
    },
  };
}
