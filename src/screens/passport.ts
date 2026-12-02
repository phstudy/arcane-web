// The passholder season screen: the season banner with the REWARDS / QUESTS tabs (ui_view_passportseasontabview), the
// selected tab's view (rewards: ui_view_passportseasonlevelsview, a horizontal list of tiers; quests:
// ui_view_passportseasonactivitiesview) and the currency header, with its popups on one canvas (passport-bindings.ts).
// REWARDS opens on the player's tier. BUY on the tier in progress (and on the quests tab) asks for a second tap
// (CONFIRM) and buys one tier (buy_passport_season_level); the server pays the tier rewards with it and the
// tier-reached popup shows them (passport-level-up.ts). A tier's rewards open their popup. A quest is selected by a
// tap; CLAIM takes its passholder XP (claim_activity, once however often tapped: reward-claims.ts; a Gold quest needs
// the Gold pass, an unfinished one says so), GO follows its deep link. UPGRADE (Gold / Platinum) opens the pass's
// preview, whose PURCHASE opens the store's passholder tab; the info button opens how it works. Quest progress
// follows the server's pushes; when the season ends the screen says so and goes home.
import { answerPointAt } from "./guide-targets";
import { create } from "@bufbuild/protobuf";
import { headerEnergyTaps } from "./header-energy";
import type { Screen, Session } from "../app";
import type { Gamedata } from "../content/gamedata";
import {
  ClaimActivityRequestSchema,
  ClaimActivityResponseSchema,
  type Player,
  type PlayerActivity,
} from "../gen/serverproto_pb";
import { HorizontalScroll, VerticalScroll } from "../ui/scroll";
import { setActive, type ImageRef, type UiNode, type UiTree } from "../ui/tree";
import { locateIcons } from "./bind";
import { isInteractable, setInteractable } from "./button-state";
import { followDeepLink } from "./deep-link";
import { applyHudBindings, HUD_BACK, HUD_HOME, HUD_VIEW, refreshHudCounts } from "./home-bindings";
import { hudFor } from "./hud-config";
import type { Nav } from "./nav";
import {
  ACTIVITIES,
  ACTIVITIES_VIEW,
  activitiesTexts,
  applyActivitiesBindings,
  applyLevelsBindings,
  applyMultiBindings,
  applyTabBindings,
  applyUpgradeBindings,
  COLUMN,
  INFO,
  INFO_VIEW,
  itemIcon,
  itemRewards,
  LEVELS,
  LEVELS_VIEW,
  levelsTexts,
  MULTI,
  MULTI_VIEW,
  PassportTab,
  seasonIcons,
  setCountdown,
  setTimer,
  TAB,
  TAB_VIEW,
  tabTexts,
  TRACK,
  TRACKS,
  UPGRADE,
  UPGRADE_VIEW,
  upgradeIcons,
} from "./passport-bindings";
import {
  canBuyLevel,
  claimRefusal,
  FIRST_TIER,
  hasGold,
  hasPlatinum,
  isActive,
  levelOf,
  levelTable,
  nextLevelReward,
  nextWeekStart,
  multiRewardState,
  passportUnlocked,
  questBar,
  seasonQuests,
  seasonXp,
  type LevelTable,
  type Season,
  type Track,
} from "./passport-data";
import { passportLevelUpScreen, passportStoreTab } from "./passport-level-up";
import { currentSeason } from "./passport-season";
import { passportPreviewScreen } from "./passport-preview";
import { BUY_LEVEL, buyPassportLevel } from "./passport-purchase";
import { claimOnce } from "./reward-claims";
import { rewardIcons, rewardsOf } from "./reward-items";
import { storeScreen } from "./store";
import { confirmWaitMs } from "./store-bindings";
import { tappedOutside, within } from "../ui/hit";
import { fetchMissingImages } from "./view-parts";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";
import { refuse } from "./refusal";
import { LIGHT_SCRIM } from "../server-requests";
import { serverNow } from "../net/server-clock";

declare global {
  interface Window {
    /** what the passholder screen shows, on pages opened with ?e2e (read by the end-to-end test) */
    __arcanePassport?: {
      tab: "levels" | "activities";
      banner: ReturnType<typeof tabTexts>;
      levels: ReturnType<typeof levelsTexts>;
      activities: ReturnType<typeof activitiesTexts>;
      popup: Popup["kind"] | null;
      level: number;
      xp: number;
      /** the season's end (epoch s) and the player level Platinum needs */
      seasonEnd: number;
      platinumLevel: number;
      /** the banner's Platinum upgrade can be pressed */
      platinumReady: boolean;
      /** a tier is being bought */
      buying: boolean;
    };
  }
}

export const PASSPORT_SCREEN_TABLES = ["passportSeason", "constants", "inventoryItem"];

/** drawn in order: the banner and tabs, the rewards view, the quests view, the header, then the popups */
export const T_TAB = 0;
export const T_LEVELS = 1;
export const T_ACTIVITIES = 2;
export const T_HUD = 3;
export const T_UPGRADE = 4;
export const T_INFO = 5;
export const T_MULTI = 6;

export interface PassportScene extends Scene {
  trees: [tab: UiTree, levels: UiTree, activities: UiTree, hud: UiTree, upgrade: UiTree, info: UiTree, multi: UiTree];
  season: Season;
  table: LevelTable;
  gd: Gamedata;
  player: Player;
  icons: Map<string, ImageRef>;
}

type Popup = { kind: "upgrade"; platinum: boolean } | { kind: "info" } | { kind: "multi"; tier: number; track: Track; selected: number };

export interface PassportOptions {
  tab?: PassportTab;
  /** the quest selected first on the quests tab (a deep link's parameter) */
  selected?: bigint;
  /** the time in epoch seconds (season windows are epoch seconds) */
  now?: () => number;
  tickMs?: number;
  load?: (session: Session, now: number) => Promise<PassportScene>;
}

/** no season runs: the passholder screen is its preview instead (passport-preview.ts) */
export class NoSeason extends Error {
  constructor() {
    super("no passholder season is running now");
  }
}

async function loadForSession(session: Session, now: number): Promise<PassportScene> {
  const [{ season, gd }, player] = await Promise.all([currentSeason(session, now), session.player()]);
  if (!passportUnlocked(player)) throw new Error("the passholder season unlocks at a higher player level");
  if (!season) throw new NoSeason();
  const views = await Promise.all([TAB_VIEW, LEVELS_VIEW, ACTIVITIES_VIEW, HUD_VIEW, UPGRADE_VIEW, INFO_VIEW, MULTI_VIEW].map((v) => session.assets.prefab(v)));
  const trees = views as PassportScene["trees"];
  applyHudBindings(trees[T_HUD], player, await hudFor(session.assets, gd, player, "passport"));
  for (const t of [trees[T_UPGRADE], trees[T_INFO], trees[T_MULTI]]) setActive(t.root, false);
  const table = levelTable(gd);
  const icons = await locateIcons(session.assets, [...seasonIcons(season, table, gd), ...upgradeIcons(season)]);
  return { trees, images: new Map(), season, table, gd, player, icons };
}

export function passportScreen(nav: Nav, options: PassportOptions = {}): Screen {
  const session = nav.session;
  const now = options.now ?? serverNow;
  const load = options.load ?? loadForSession;
  const view = new ViewCanvas<PassportScene>("passport", "passholder season");
  let tab = options.tab ?? PassportTab.Levels;
  let popup: Popup | null = null;
  /** the BUY waiting for its second tap: a rewards column, the quests tab's, or the rewards popup's */
  let confirming: number | "quests" | "multi" | null = null;
  let confirmTimer = 0;
  let selectedQuest: bigint | null = options.selected ?? null;
  let levelsScroll: HorizontalScroll | undefined;
  let questsScroll: VerticalScroll | undefined;
  let scrolledToTier = false;
  let disposed = false;
  let expired = false;

  const state = (scene: PassportScene) => {
    const p = scene.player;
    const xp = seasonXp(p, scene.season);
    const gold = hasGold(p, scene.season);
    const platinum = hasPlatinum(p, scene.season);
    return { xp, gold, platinum, level: levelOf(scene.table, xp) };
  };

  const publish = (scene: PassportScene) => {
    if (!exposeForTests()) return;
    const s = state(scene);
    window.__arcanePassport = {
      tab: tab === PassportTab.Levels ? "levels" : "activities",
      banner: tabTexts(scene.trees[T_TAB]),
      levels: levelsTexts(scene.trees[T_LEVELS]),
      activities: activitiesTexts(scene.trees[T_ACTIVITIES]),
      popup: popup?.kind ?? null,
      level: s.level,
      xp: s.xp,
      seasonEnd: scene.season.end,
      platinumLevel: scene.season.platinumLevel,
      platinumReady: isInteractable(scene.trees[T_TAB].root.find(TAB.platinum)),
      buying: buying(),
    };
  };

  const rebind = async (scene: PassportScene) => {
    const t = now();
    const { gd, season, table } = scene;
    const s = state(scene);
    const quests = seasonQuests(scene.player, s.gold);
    session.badges.set("passholderSeason", season); // which finished quests the badges count (its Gold)
    let sel = quests.findIndex((q) => q.definitionId === selectedQuest);
    if (sel < 0) sel = 0;
    selectedQuest = quests[sel]?.definitionId ?? null;
    const selQuest = quests[sel];
    const selRewards = selQuest ? rewardsOf(selQuest.rewards, gd) : [];
    const missing = rewardIcons(selRewards).filter((i) => !scene.icons.has(i));
    if (missing.length) for (const [k, v] of await locateIcons(session.assets, missing)) scene.icons.set(k, v);
    if (disposed) return;
    applyTabBindings(scene.trees[T_TAB], { season, gold: s.gold, platinum: s.platinum, playerLevel: Number(scene.player.level), now: t, tab }, scene.icons, gd, session.loc);
    setActive(scene.trees[T_LEVELS].root, tab === PassportTab.Levels);
    setActive(scene.trees[T_ACTIVITIES].root, tab === PassportTab.Activities);
    applyLevelsBindings(scene.trees[T_LEVELS], { season, table, xp: s.xp, gold: s.gold, platinum: s.platinum, confirming: typeof confirming === "number" ? confirming : null }, gd, scene.icons, session.loc);
    const next = nextLevelReward(season, s.level, s.gold, s.platinum);
    applyActivitiesBindings(
      scene.trees[T_ACTIVITIES],
      {
        season,
        gold: s.gold,
        quests,
        selected: sel,
        rewards: selRewards,
        bar: questBar(table, s.level, s.xp),
        costIcon: itemIcon(gd, table.costItem),
        next: next ? { icon: itemIcon(gd, next.itemId), count: next.count } : null,
        nextWeek: nextWeekStart(season, t),
        now: t,
        confirming: confirming === "quests",
      },
      gd,
      scene.icons,
      session.loc,
    );
    bindPopup(scene, s);
    // BUY waits while a tier is being bought (here or before this screen was opened again)
    const waiting = buying();
    for (const col of scene.trees[T_LEVELS].root.find(LEVELS.content).children)
      if (col.find(COLUMN.buy).active) setInteractable(col.find(COLUMN.buyButton), !waiting);
    setInteractable(scene.trees[T_ACTIVITIES].root.find(ACTIVITIES.buyButton), !waiting);
    refreshHudCounts(scene.trees[T_HUD], scene.player, view);
    await fetchMissingImages(session.assets, scene, scene.trees);
    if (disposed) return;
    view.draw();
    publish(scene);
  };

  const bindPopup = (scene: PassportScene, s: ReturnType<typeof state>) => {
    const [, , , , upgrade, info, multi] = scene.trees;
    setActive(upgrade.root, popup?.kind === "upgrade");
    setActive(info.root, popup?.kind === "info");
    setActive(multi.root, popup?.kind === "multi");
    if (popup?.kind === "upgrade") applyUpgradeBindings(upgrade, scene.season, popup.platinum, Number(scene.player.level), scene.gd, scene.icons, session.loc);
    if (popup?.kind === "multi") {
      const tier = scene.season.rewards[popup.tier];
      const items = tier ? tier[popup.track] : [];
      const rewards = itemRewards(items, scene.gd);
      const item = items[popup.selected];
      const row = item ? scene.gd.byId("inventoryItem").get(item.itemId) : undefined;
      const rule = multiRewardState(s.level, popup.tier, popup.track, s.gold, s.platinum, canBuyLevel(scene.table, s.level));
      applyMultiBindings(
        multi,
        {
          rewards,
          selected: popup.selected,
          name: row ? session.loc.t(String(row.nameKey ?? "")) : "",
          description: row ? session.loc.t(String(row.descriptionKey ?? "")) : "",
          owned: item ? scene.player.itemInventory.filter((i) => i.id === BigInt(item.itemId)).reduce((n, i) => n + i.count, 0n) : 0n,
          buy: rule.buy ? { cost: scene.table.cost[popup.tier] ?? 0, icon: itemIcon(scene.gd, scene.table.costItem), confirming: confirming === "multi" } : null,
          cannot: rule.reason,
        },
        scene.icons,
        session.loc,
      );
    }
  };

  const failed = (e: unknown) => {
    if (disposed) return;
    nav.log(e);
  };
  const redraw = () => {
    const scene = view.scene;
    if (scene && !disposed) void rebind(scene).catch(failed);
  };

  /** A tier the server paid (bought, or reached by a claim's XP): its popup over this screen. */
  const showLevelUp = () => {
    if (session.pendingPassportLevelUp) nav.push((n) => passportLevelUpScreen(n, { now }));
  };

  /** BUY a tier: sent once (the request is the session's); its popup shows when it ends (buyingEnded) */
  const buyLevel = async () => {
    try {
      await buyPassportLevel(session);
    } catch (e) {
      failed(e);
    }
  };
  const buying = () => session.requests.has(BUY_LEVEL);
  // a buy out (sent here or by this screen before it was opened again) holds BUY; when it ends the tiers it paid show
  const stopBuying = session.requests.watch(BUY_LEVEL, (out) => {
    redraw();
    if (!out && !disposed) showLevelUp();
  });

  /** BUY: the first tap asks to confirm, the second (within the confirmation time) buys. */
  const pressBuy = (which: number | "quests" | "multi") => {
    if (buying()) return;
    clearTimeout(confirmTimer);
    if (confirming !== which) {
      confirming = which;
      confirmTimer = window.setTimeout(() => {
        confirming = null;
        redraw();
      }, confirmWaitMs(view.scene?.trees[which === "quests" ? T_ACTIVITIES : which === "multi" ? T_MULTI : T_LEVELS]?.root));
      return redraw();
    }
    confirming = null;
    if (which === "multi") popup = null; // the rewards popup closes and the tier is bought (as the original's does)
    redraw();
    void buyLevel();
  };

  const claim = async (scene: PassportScene, q: PlayerActivity) => {
    const refusal = claimRefusal(q, hasGold(scene.player, scene.season));
    if (refusal) return refuse(session.assets, view, session.loc.t(refusal), "default");
    try {
      const got = await claimOnce(
        session,
        `quest ${q.definitionId}`,
        LIGHT_SCRIM,
        (send) => send.call("claim_activity", create(ClaimActivityRequestSchema, { definitionId: q.definitionId }), ClaimActivityResponseSchema),
        { claimedActivity: { id: q.definitionId, at: q.currentValue } },
      );
      if (got !== "busy" && !disposed) showLevelUp();
    } catch (e) {
      failed(e);
    }
  };

  const openStore = async () => {
    const id = await passportStoreTab(session);
    nav.push((n) => storeScreen(n, { tab: id }));
  };

  // an energy the header shows opens its refresh popup

  const stopEnergy = headerEnergyTaps(nav, view);

  const stopListening = session.onPlayerChange(() => redraw());
  const ticker = window.setInterval(() => {
    const scene = view.scene;
    if (!scene || disposed) return;
    const t = now();
    if (!isActive(scene.season, t) && !expired) {
      expired = true;
      refuse(nav.session.assets, view, session.loc.t("PASSPORT_SEASON_ACTIVITY_EXPIRED_DIALOG"), "default");
      return;
    }
    setTimer(scene.trees[T_TAB], scene.season, t, session.loc);
    setCountdown(scene.trees[T_ACTIVITIES], { nextWeek: nextWeekStart(scene.season, t), season: scene.season, now: t }, session.loc);
    view.invalidate();
  }, options.tickMs ?? 1000);

  view.afterDraw = (laid) => {
    levelsScroll?.measure(laid[T_LEVELS]!);
    questsScroll?.measure(laid[T_ACTIVITIES]!);
    const scene = view.scene;
    if (!scrolledToTier && scene && levelsScroll && tab === PassportTab.Levels) {
      // REWARDS opens on the player's tier (its column first)
      const cols = scene.trees[T_LEVELS].root.find(LEVELS.content).children;
      const at = state(scene).level - FIRST_TIER;
      const first = laid[T_LEVELS]!.find((l) => l.node === cols[0]);
      const target = laid[T_LEVELS]!.find((l) => l.node === cols[Math.max(0, at)]);
      if (first && target) {
        scrolledToTier = true;
        if (levelsScroll.to((target.rect.x - first.rect.x) / first.scale)) view.invalidate();
      }
    }
  };
  view.run(
    async () => {
      const scene = await load(session, now());
      scene.images = await sceneImages(session.assets, scene.trees);
      return scene;
    },
    "the passholder season",
    (e) => (e instanceof NoSeason ? nav.replace(passportPreviewScreen) : nav.log(e)),
    (scene) => {
      const lv = scene.trees[T_LEVELS].root;
      levelsScroll = new HorizontalScroll(lv.find(LEVELS.viewport), lv.find(LEVELS.content));
      const act = scene.trees[T_ACTIVITIES].root;
      questsScroll = new VerticalScroll(act.find(ACTIVITIES.viewport), act.find(ACTIVITIES.content));
      // a guide step points at a tab, or at a tier's reward (its column brought to the list's start; tiers from 2)
      answerPointAt(scene.trees[T_TAB], "PassportSeasonTabView", (t) => scene.trees[T_TAB].root.find(t.kind === "*tab_levels" ? TAB.levels : TAB.activities));
      answerPointAt(scene.trees[T_LEVELS], "PassportSeasonLevelsView", (t) => {
        const i = t.level - FIRST_TIER;
        const col = scene.trees[T_LEVELS].root.find(LEVELS.content).children[i];
        if (!col) return undefined;
        const offset = levelsScroll?.indexOffset(view.laid[T_LEVELS] ?? [], i);
        if (offset != null && levelsScroll!.to(offset)) view.invalidate();
        return col.find(TRACK[t.part].container);
      });
      redraw();
    },
  );

  const tapPopup = (scene: PassportScene, x: number, y: number): void => {
    const p = popup!;
    const tree = p.kind === "upgrade" ? T_UPGRADE : p.kind === "info" ? T_INFO : T_MULTI;
    const root = scene.trees[tree].root;
    const on = view.hitsIn(tree, x, y);
    const at = (path: string) => within(root.find(path), on);
    const closeNow = () => {
      popup = null;
      if (confirming === "multi") confirming = null;
      redraw();
    };
    if (p.kind === "upgrade") {
      if (root.find(UPGRADE.buy).active && at(UPGRADE.buy)) {
        popup = null;
        redraw();
        return void openStore().catch(failed);
      }
      if (at(UPGRADE.close) || tappedOutside(on, root.find(UPGRADE.scrim), root.find(UPGRADE.window))) return closeNow();
      return;
    }
    if (p.kind === "info") {
      if (at(INFO.ok) || tappedOutside(on, root.find(INFO.scrim), root.find(INFO.window))) closeNow();
      return;
    }
    if (root.find(MULTI.canBuy).active && at(MULTI.buyButton)) return pressBuy("multi");
    if (at(MULTI.close)) return closeNow();
    const i = root.find(MULTI.content).children.findIndex((c) => within(c, on));
    if (i >= 0) {
      p.selected = i;
      return redraw();
    }
    // a tap outside the window and the rewards (on the scrim) closes it
    if (!within(root.find(MULTI.window), on) && !within(root.find(MULTI.rewardsPanel), on)) closeNow();
  };

  const scrollTab = (pixels: number) => {
    const s = tab === PassportTab.Levels ? levelsScroll : questsScroll;
    if (s?.byPixels(pixels)) view.invalidate();
  };
  view.onPointer({
    drag: (dy, dx) => (tab === PassportTab.Levels ? scrollTab(-dx) : scrollTab(-dy)),
    wheel: (dy) => scrollTab(dy),
    tap(x, y) {
      const scene = view.scene;
      if (!scene) return;
      if (expired) return nav.home();
      const onHud = view.hitsIn(T_HUD, x, y);
      const hud = scene.trees[T_HUD].root;
      if (popup) return tapPopup(scene, x, y);
      if (onHud.includes(hud.find(HUD_BACK))) return nav.back();
      if (onHud.includes(hud.find(HUD_HOME))) return nav.home();

      const tabRoot = scene.trees[T_TAB].root;
      const onTab = view.hitsIn(T_TAB, x, y);
      const atTab = (p: string) => tabRoot.find(p).active && within(tabRoot.find(p), onTab);
      if (atTab(TAB.levels) || atTab(TAB.activities)) {
        const next = atTab(TAB.levels) ? PassportTab.Levels : PassportTab.Activities;
        if (next !== tab) {
          tab = next;
          confirming = null;
          scrolledToTier = false;
          nav.remember((n) => passportScreen(n, { ...options, tab }));
          redraw();
        }
        return;
      }
      if (atTab(TAB.info)) {
        popup = { kind: "info" };
        return redraw();
      }
      if (atTab(TAB.gold)) {
        popup = { kind: "upgrade", platinum: false };
        return redraw();
      }
      if (atTab(TAB.platinum)) {
        // below the season's player level the button refuses, saying the level it needs
        if (!isInteractable(tabRoot.find(TAB.platinum))) return refuse(session.assets, view, session.loc.t("PASSPORT_SEASON_PLATINUM_LEVEL_REQUIREMENT", scene.season.platinumLevel));
        popup = { kind: "upgrade", platinum: true };
        return redraw();
      }

      if (tab === PassportTab.Levels) {
        const root = scene.trees[T_LEVELS].root;
        const on = view.hitsIn(T_LEVELS, x, y);
        const cols = root.find(LEVELS.content).children;
        const i = cols.findIndex((c) => within(c, on));
        const col = cols[i];
        if (!col) return;
        const buy = col.find(COLUMN.buyButton);
        if (col.find(COLUMN.buy).active && within(buy, on)) return pressBuy(i);
        for (const track of TRACKS) {
          const c = col.find(TRACK[track].container);
          if (c.active && within(c, on)) {
            popup = { kind: "multi", tier: i + FIRST_TIER, track, selected: 0 };
            return redraw();
          }
        }
        return;
      }

      const root = scene.trees[T_ACTIVITIES].root;
      const on = view.hitsIn(T_ACTIVITIES, x, y);
      const at = (p: string) => root.find(p).active && within(root.find(p), on);
      const quests = seasonQuests(scene.player, hasGold(scene.player, scene.season));
      const sel = quests.find((q) => q.definitionId === selectedQuest) ?? quests[0];
      if (at(ACTIVITIES.buyButton)) return pressBuy("quests");
      if (sel && at(ACTIVITIES.claim)) return void claim(scene, sel);
      if (sel && at(ACTIVITIES.go)) {
        if (!followDeepLink(nav, Number(sel.deepLinkLocation), sel.deepLinkSublocation)) nav.log(new Error("That place is not in this client yet."));
        return;
      }
      const rows: UiNode[] = root.find(ACTIVITIES.content).children;
      const r = rows.findIndex((row) => within(row, on));
      if (r >= 0 && quests[r]) {
        selectedQuest = quests[r].definitionId;
        redraw();
      }
    },
  });
  return {
    el: view.el,
    dispose() {
      disposed = true;
      stopListening();
      stopEnergy();
      stopBuying();
      clearInterval(ticker);
      clearTimeout(confirmTimer);
      view.dispose();
      delete window.__arcanePassport;
    },
  };
}
