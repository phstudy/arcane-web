// The daily login popup: its tab column (the daily login calendar, then each streak calendar the player runs) beside
// the selected calendar, drawn on one canvas. The daily login calendar shows the month's days with their state and
// selects today's (or the next to act on); a tap on a day selects it (its reward, count and buttons show). CLAIM takes
// today's reward; after it the bonus can be taken once (VIP: the VIP bonus; otherwise the doubled reward, which needs
// no video here); a missed day can be bought back in order (its price in gems), a later missed day says which comes
// first, a day still ahead says when it opens. A streak calendar shows its rewards (the first days in a row, the rest
// below): CLAIM takes the selected reward once the streak reached it. Every claim goes out once however often tapped;
// the player's counts follow. A purchased calendar shows its tier's rewards in a grid (the last one apart beside its
// picture): CLAIM takes the next reward once a day, an offer not taken yet shows BUY (its store item) and every reward
// locked; its countdown runs to the next reward (or the offer's end). An occasional calendar shows its rewards along a
// path (daily-reward-bindings.ts) with the same CLAIM and countdown. The close button (or a tap outside) goes back.
import { rewardDetailsTaps } from "./reward-details";
import { create } from "@bufbuild/protobuf";
import type { Screen, Session } from "../app";
import type { Gamedata } from "../content/gamedata";
import {
  BuyExpiredDailyLoginRequestSchema,
  BuyExpiredDailyLoginResponseSchema,
  ClaimDailyLoginBonusRequestSchema,
  ClaimDailyLoginBonusResponseSchema,
  ClaimDailyLoginRequestSchema,
  ClaimDailyLoginResponseSchema,
  ClaimStreakRewardRequestSchema,
  ClaimStreakRewardResponseSchema,
  DailyRewardClaimRequestSchema,
  DailyRewardClaimResponseSchema,
  GetDailyLoginRequestSchema,
  GetDailyLoginResponseSchema,
  PlayerRequestSchema,
  PlayerResponseSchema,
  type DailyLogin,
  type Player,
} from "../gen/serverproto_pb";
import { tappedOutside, within } from "../ui/hit";
import { grouped } from "../ui/number-format";
import { formatTimeLeft } from "../ui/time-format";
import type { ImageRef, UiTree } from "../ui/tree";
import { LIGHT_SCRIM, LIGHT_SCRIM_AT_ONCE, NO_SCRIM, read, type RequestScrim } from "../server-requests";
import { locateIcons } from "./bind";
import {
  applyLoginBindings,
  applyStreakBindings,
  applyTabBindings,
  dayCells,
  LOGIN,
  LOGIN_VIEW,
  loginTexts,
  STREAK,
  STREAK_VIEW,
  TAB_VIEW,
  TABS,
  tabTexts,
  type LoginView,
  type StreakView,
} from "./daily-login-bindings";
import {
  autoSelectDay,
  DAILY_LOGIN_TABLES,
  dayButtons,
  dayLook,
  dayState,
  detailCount,
  DayState,
  firstSetCount,
  loginFacts,
  loginTabs,
  streakInitialIndex,
  streakRewards,
  streakState,
  type LoginFacts,
  type LoginTab,
} from "./daily-login-data";
import { AlertTextLayer } from "./alert-text";
import { applyGridBindings, applyPathBindings, GRID, GRID_VIEW, gridTexts, PATH, PATH_VIEW, pathTexts, setGridTimer, setPathTimer, type GridView, type PathView } from "./daily-reward-bindings";
import { gridButtons, gridState, rewardTier, claimedToday, type RewardTab } from "./daily-reward-data";
import { popupView, type Nav } from "./nav";
import { claimOnce, type Granted } from "./reward-claims";
import { streakRewardPopup } from "./streak-reward-popup";
import { isVip } from "./unit-upgrades";
import { vipStoreItem } from "./saved-squads";
import { storeScreen } from "./store";
import { fetchMissingImages } from "./view-parts";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";
import { serverNow } from "../net/server-clock";
import { VerticalScroll } from "../ui/scroll";

declare global {
  interface Window {
    /** what the daily login popup shows, on pages opened with ?e2e (read by the end-to-end test) */
    __arcaneDailyLogin?: Omit<ReturnType<typeof loginTexts>, "tabs"> & {
      /** each tab as shown, with what it is: the daily login, a purchased calendar or a streak calendar (its id) */
      tabs: (ReturnType<typeof tabTexts>[number] & { kind: LoginTab["kind"]; id: number })[];
      tab: number;
      alert: string | null;
      grid?: ReturnType<typeof gridTexts>;
    };
  }
}

export interface DailyLoginScene extends Scene {
  /** drawn in order: the tab column with the frame, the selected calendar */
  trees: [tabs: UiTree, page: UiTree];
  gd: Gamedata;
  player: Player;
  login: DailyLogin;
  icons: Map<string, ImageRef>;
}

export interface DailyLoginOptions {
  /** the tab to open on: "streak" opens the first streak calendar */
  tab?: "login" | "streak";
  /** open on this purchased calendar's tab (a calendar id) */
  reward?: bigint;
  /** the time in epoch seconds */
  now?: () => number;
}

const iconOf = (gd: Gamedata, id: number | bigint) => String(gd.byId("inventoryItem").get(Number(id))?.icon ?? "");

async function loadForSession(session: Session): Promise<DailyLoginScene> {
  const [gd, player, res, tabs, page] = await Promise.all([
    session.gamedata(...DAILY_LOGIN_TABLES),
    session.player(),
    read(session, "get_daily_login", create(GetDailyLoginRequestSchema, {}), GetDailyLoginResponseSchema, LIGHT_SCRIM),
    session.assets.prefab(TAB_VIEW),
    session.assets.prefab(LOGIN_VIEW),
  ]);
  return { trees: [tabs, page], images: new Map(), gd, player, login: res.data!, icons: new Map() };
}

/** The daily login as the popup view it is: drawn over the screen it opens from (home, the inbox). */
export const dailyLoginPopup = (options: DailyLoginOptions = {}) => popupView((n: Nav) => dailyLoginScreen(n, options));

export function dailyLoginScreen(nav: Nav, options: DailyLoginOptions = {}): Screen {
  const session = nav.session;
  const now = options.now ?? serverNow;
  const view = new ViewCanvas<DailyLoginScene>("daily-login", "daily-login", true); // a popup view: its scrim dims the screen under it
  rewardDetailsTaps(nav, view); // a reward list's item opens its details
  let tab = 0;
  let tabs: LoginTab[] = [];
  let selected = -1;
  let disposed = false;
  /** the views the tabs show, loaded once each */
  const pages = new Map<"login" | "streak" | "grid" | "path", UiTree>();
  const alerts = new AlertTextLayer(session.assets, view);

  const facts = (s: DailyLoginScene): LoginFacts => {
    const date = s.player.currentCalendarDate;
    return loginFacts(s.player, s.login, Number(date?.day ?? 0), isVip(s.player, now()));
  };
  const pageKind = (t: LoginTab): "login" | "streak" | "grid" | "path" => (t.kind === "reward" ? t.layout : t.kind);

  const loginView = (s: DailyLoginScene, f: LoginFacts): LoginView => {
    const rewards = s.login.rewards;
    const states = rewards.map((_, i) => dayState(i + 1, f));
    const r = rewards[selected]!;
    const state = states[selected]!;
    const row = s.gd.byId("inventoryItem").get(Number(r.itemId));
    const cost = (s.gd.single("constants").dailyLoginExpiredBuybackCost as { itemId?: number; count?: number } | undefined) ?? {};
    return {
      month: session.loc.t(`MONTH_${String(Number(s.player.currentCalendarDate?.month ?? 0)).padStart(2, "0")}`),
      days: rewards.map((x, i) => ({ icon: iconOf(s.gd, x.itemId), count: x.count, state: states[i]!, look: dayLook(i + 1, states[i]!, f) })),
      selected,
      detail: { icon: String(row?.icon ?? ""), count: grouped(detailCount(r, state, s.login)), name: session.loc.t(String(row?.nameKey ?? "")), description: session.loc.t(String(row?.descriptionKey ?? "")) },
      buttons: dayButtons(selected, state, f, s.login),
      buyBack: { count: grouped(cost.count ?? 0), icon: iconOf(s.gd, cost.itemId ?? 0) },
    };
  };
  const streakView = (s: DailyLoginScene, t: Extract<LoginTab, { kind: "streak" }>): StreakView => {
    const rewards = streakRewards(t.def);
    const first = firstSetCount(t.def);
    const r = rewards[selected]!;
    const row = s.gd.byId("inventoryItem").get(r.itemId);
    return {
      title: session.loc.t(String(t.def.title ?? t.def.iconLabel ?? "")),
      firstHeader: session.loc.t("STREAK_CALENDAR_TITLE_SEVENDAY", String(first)),
      secondHeader: session.loc.t("STREAK_CALENDAR_TITLE_MONTHLY", String(rewards.length)),
      firstSet: first,
      days: rewards.map((x, i) => ({ icon: iconOf(s.gd, x.itemId), count: x.count, state: streakState(t.streak, i) })),
      selected,
      detail: { icon: String(row?.icon ?? ""), count: grouped(r.count), name: session.loc.t(String(row?.nameKey ?? "")), description: session.loc.t(String(row?.descriptionKey ?? "")) },
      claimable: streakState(t.streak, selected) === DayState.CanClaim,
    };
  };

  const gridView = (t: RewardTab): GridView => {
    const tier = rewardTier(t.def, t.entry);
    const b = gridButtons(t.entry, now());
    const today = claimedToday(t.entry, now());
    const cell = (i: number, day: number) => {
      const r = tier.rewards[i]!;
      return { itemId: BigInt(r.itemId), day: session.loc.t("DAILY_REWARD_DAY", String(day)), icon: iconOf(view.scene!.gd, r.itemId), count: r.count, state: gridState(i, t.entry, today) };
    };
    const n = tier.rewards.length;
    return {
      title: session.loc.t(tier.nameKey || "DAILY_REWARD_NUM_DAYS", String(n)),
      subtitle: session.loc.t(tier.subtitleKey),
      cells: tier.rewards.slice(0, Math.max(0, n - 1)).map((_, i) => cell(i, i + 1)),
      // the last reward's day counts the earlier tiers' rewards too
      last: n ? cell(n - 1, n + tier.before) : null,
      image: tier.image,
      preview: t.entry.isPreview,
      claim: { ...b.claim, text: session.loc.t("DAILY_REWARD_CLAIM_BUTTON_LABEL") },
      buy: { shown: b.buy.shown, text: b.buy.cost > 0n ? "" : session.loc.t("STORE_BUY_FREE_ITEM_BUTTON"), cost: b.buy.cost > 0n ? grouped(b.buy.cost) : "", icon: b.buy.cost > 0n ? iconOf(view.scene!.gd, b.buy.costItem) : "" },
      timer: b.timerUntil === null ? null : formatTimeLeft(b.timerUntil - now(), session.loc),
    };
  };

  /** an occasional calendar: its rewards along the path */
  const pathView = (t: RewardTab): PathView => {
    const g = gridView(t);
    const today = claimedToday(t.entry, now());
    return {
      title: g.title,
      cells: g.cells.map((c, i) => ({ ...c, next: gridState(i + 1, t.entry, today) })),
      last: g.last,
      image: g.image,
      claim: { enabled: !claimedToday(t.entry, now()), text: g.claim.text },
      timer: g.timer,
    };
  };

  const publish = () => {
    const s = view.scene;
    if (!s || !exposeForTests()) return;
    const t = tabs[tab];
    const shown = tabTexts(s.trees[0]).map((x, i) => {
      const of = tabs[i]!;
      return { ...x, kind: of.kind, id: of.kind === "login" ? 0 : Number(of.kind === "streak" ? of.streak.definitionId : of.entry.rewardId) };
    });
    if (t?.kind === "reward") {
      const grid = t.layout === "path" ? pathTexts(s.trees[1]) : gridTexts(s.trees[1]);
      window.__arcaneDailyLogin = { tabs: shown, title: grid.title, days: [], detail: { count: "", name: "" }, buttons: grid.buttons, grid, tab, alert: alerts.text };
    } else window.__arcaneDailyLogin = { ...loginTexts(s.trees[0], s.trees[1], t?.kind === "streak" ? "streak" : "login"), tabs: shown, tab, alert: alerts.text };
  };
  /** binds the tabs and the selected calendar (the page's view loaded on its first show), then draws */
  const rebind = async (s: DailyLoginScene) => {
    tabs = loginTabs(s.player, s.gd, now());
    tab = Math.min(tab, Math.max(0, tabs.length - 1));
    const t = tabs[tab];
    if (!t) return nav.log(new Error("no login calendar is running"));
    const f = facts(s);
    const k = pageKind(t);
    if (!pages.has(k)) pages.set(k, k === "login" ? s.trees[1] : await session.assets.prefab(k === "streak" ? STREAK_VIEW : k === "path" ? PATH_VIEW : GRID_VIEW));
    const page = pages.get(k)!;
    const count = t.kind === "login" ? s.login.rewards.length : t.kind === "streak" ? streakRewards(t.def).length : 0;
    if (selected < 0) selected = t.kind === "login" ? autoSelectDay(f, count) : t.kind === "streak" ? streakInitialIndex(t.streak, count) : 0;
    selected = Math.max(0, Math.min(selected, count - 1));
    const lv = t.kind === "login" ? loginView(s, f) : null;
    const sv = t.kind === "streak" ? streakView(s, t) : null;
    const gv = t.kind === "reward" && t.layout === "grid" ? gridView(t) : null;
    const pv = t.kind === "reward" && t.layout === "path" ? pathView(t) : null;
    const want = [
      ...tabs.map((x) => (x.kind === "login" ? "" : String(x.def.icon ?? ""))),
      ...(lv ? [...lv.days.map((d) => d.icon), lv.detail.icon, lv.buyBack.icon] : []),
      ...(sv ? [...sv.days.map((d) => d.icon), sv.detail.icon] : []),
      ...(gv ? [...gv.cells.map((c) => c.icon), gv.last?.icon ?? "", gv.image, gv.buy.icon] : []),
      ...(pv ? [...pv.cells.map((c) => c.icon), pv.last?.icon ?? "", pv.image] : []),
    ].filter((n) => n && !s.icons.has(n));
    if (want.length) for (const [key, ref] of await locateIcons(session.assets, new Set(want))) s.icons.set(key, ref);
    if (disposed) return;
    applyTabBindings(
      s.trees[0],
      tabs.map((x) =>
        x.kind === "login"
          ? { icon: "", label: session.loc.t("DAILY_LOGIN_TAB_LABEL"), id: s.player.dailyLoginStatus?.definitionId ?? 0n }
          : { icon: String(x.def.icon ?? ""), label: session.loc.t(String(x.def.iconLabel ?? "")), id: x.kind === "streak" ? x.streak.definitionId : x.entry.rewardId },
      ),
      tab,
      s.icons,
    );
    if (lv) applyLoginBindings(page, lv, s.icons, session.loc);
    if (sv) applyStreakBindings(page, sv, s.icons);
    if (gv) applyGridBindings(page, gv, s.icons);
    if (pv) applyPathBindings(page, pv, s.icons);
    s.trees[1] = page;
    await fetchMissingImages(session.assets, s, [s.trees[0], page]);
    if (disposed) return;
    view.draw();
    publish();
  };
  const failed = (e: unknown) => {
    if (disposed) return;
    nav.log(e);
  };

  /** a claim: once however often tapped; the player then as the server holds it (the calendar's state changed) */
  const claim = async (key: string, scrim: RequestScrim, send: Parameters<typeof claimOnce>[3], then?: (granted: Granted[]) => void) => {
    const s = view.scene;
    if (!s) return;
    try {
      const got = await claimOnce(session, key, scrim, send);
      if (got === "busy" || disposed) return;
      then?.(got);
      const res = await read(session, "player", create(PlayerRequestSchema, {}), PlayerResponseSchema, NO_SCRIM);
      if (res.player) await session.applyPlayer({ whole: res.player });
      s.player = await session.player();
      selected = -1; // the next day to act on
      await rebind(s);
    } catch (e) {
      failed(e);
    }
  };

  const stopPlayer = session.onPlayerChange(() => {
    const s = view.scene;
    if (!s || disposed) return;
    void session.player().then((p) => {
      s.player = p;
      return rebind(s);
    }).catch(failed);
  });

  /** the tab column scrolls (more calendars than it shows): dragged from on it, or by the wheel */
  let column: VerticalScroll | undefined;
  let dragging = false;
  // the purchased calendar's countdown ticks; at its end the calendar is bound again (the next reward opens)
  const ticker = window.setInterval(() => {
    const s = view.scene;
    const t = tabs[tab];
    if (!s || disposed || t?.kind !== "reward" || s.trees[1] !== pages.get(t.layout)) return; // the calendar not bound yet
    const until = gridButtons(t.entry, now()).timerUntil;
    if (until === null && s.trees[1].root.find(t.layout === "path" ? PATH.timer : GRID.timer).active) return void rebind(s).catch(failed);
    (t.layout === "path" ? setPathTimer : setGridTimer)(s.trees[1], until === null ? null : formatTimeLeft(until - now(), session.loc));
    view.draw();
  }, 1000);

  view.run(
    async () => {
      const s = await loadForSession(session);
      s.images = await sceneImages(session.assets, s.trees);
      return s;
    },
    "the daily login",
    (e) => nav.log(e),
    (s) => {
      const all = loginTabs(s.player, s.gd, now());
      if (options.tab === "streak") tab = Math.max(0, all.findIndex((t) => t.kind === "streak"));
      if (options.reward !== undefined) tab = Math.max(0, all.findIndex((t) => t.kind === "reward" && t.entry.rewardId === options.reward));
      column = new VerticalScroll(s.trees[0].root.find(TABS.viewport), s.trees[0].root.find(TABS.content));
      return rebind(s).catch(failed);
    },
  );
  const scrollColumn = (pixels: number) => {
    if (column?.byPixels(pixels)) view.invalidate();
  };
  view.afterDraw = (laid) => column?.measure(laid[0]!);
  view.onPointer({
    press(x, y) {
      const s = view.scene;
      dragging = !!s && view.hitsIn(0, x, y).includes(s.trees[0].root.find(TABS.viewport));
    },
    drag: (dy) => dragging && scrollColumn(-dy),
    wheel: (dy) => scrollColumn(dy),
    tap(x, y) {
      const s = view.scene;
      if (!s) return;
      const [frame, page] = s.trees;
      const onFrame = view.hitsIn(0, x, y);
      const onPage = view.hitsIn(1, x, y);
      if (within(frame.root.find(TABS.close), onFrame)) return nav.back();
      const t = frame.root.find(TABS.content).children.findIndex((c) => within(c, onFrame));
      if (t >= 0) {
        if (t !== tab) {
          tab = t;
          selected = -1;
          void rebind(s).catch(failed);
        }
        return;
      }
      const at = (p: string) => page.root.find(p).active && within(page.root.find(p), onPage);
      const current = tabs[tab];
      if (current?.kind === "reward") {
        const e = current.entry;
        if (at(current.layout === "path" ? PATH.claim : GRID.claim)) {
          if (claimedToday(e, now())) return void alerts.show(session.loc.t("DAILY_REWARD_ALREADY_CLAIMED_ALERT")).then(publish).catch(failed);
          return void claim(`daily reward ${e.rewardId}`, LIGHT_SCRIM, (send) =>
            send.call("claim_daily_reward", create(DailyRewardClaimRequestSchema, { rewardId: e.rewardId, tierIndex: e.tierIndex, rewardIndex: e.rewardIndex }), DailyRewardClaimResponseSchema),
          );
        }
        // an offer: its store item
        if (current.layout === "grid" && at(GRID.buy)) return nav.push((n) => storeScreen(n, { item: e.storeItemDef }));
        if (tappedOutside(onFrame, frame.root.find(TABS.scrim), frame.root.find(TABS.window)) && !within(page.root.find(current.layout === "path" ? PATH.window : GRID.window), onPage)) return nav.back();
        return;
      }
      const k = current?.kind === "streak" ? "streak" : "login";
      const day = dayCells(page, k).findIndex((c) => within(c, onPage));
      if (day >= 0) {
        selected = day;
        return void rebind(s).catch(failed);
      }
      if (current?.kind === "streak") {
        if (at(STREAK.claim) && streakState(current.streak, selected) === DayState.CanClaim) {
          // the reward taken shows in the streak reward popup over the calendar
          const index = selected;
          void claim(
            `streak ${current.streak.streakType} ${index}`,
            LIGHT_SCRIM,
            (send) => send.call("claim_streak_reward", create(ClaimStreakRewardRequestSchema, { streakType: current.streak.streakType, rewardIndex: BigInt(index) }), ClaimStreakRewardResponseSchema),
            (granted) => nav.push(streakRewardPopup({ item: granted[0], icon: granted[0] ? iconOf(s.gd, granted[0].itemId) : "", index })),
          );
        }
        return;
      }
      const f = facts(s);
      const state = dayState(selected + 1, f);
      // greyed out but tapped: the original says why with the plain alert (the days to wait, the day to claim first)
      if (at(LOGIN.claim) && state === DayState.FutureDay) return void alerts.show(session.loc.t("DAILY_LOGIN_FUTURE_DAY", String(selected + 1 - f.today))).then(publish).catch(failed);
      if (at(LOGIN.buyBack) && state === DayState.ExpiredCannotBuyYet) return void alerts.show(session.loc.t("DAILY_LOGIN_EXPIRED_BUYBACK_INELIGIBLE", String(selected))).then(publish).catch(failed);
      if (at(LOGIN.claim) && state === DayState.CanClaim)
        return void claim("daily login", LIGHT_SCRIM_AT_ONCE, (send) => send.call("claim_daily_login", create(ClaimDailyLoginRequestSchema, {}), ClaimDailyLoginResponseSchema));
      // the bonus: VIP takes it with its button, the others take the doubled reward (no video in this client)
      if ((at(LOGIN.bonus) && (state === DayState.CanClaimVideoBonus || f.vip)) || (at(LOGIN.video) && state === DayState.CanClaimVideoBonus))
        return void claim("daily login bonus", LIGHT_SCRIM, (send) => send.call("claim_daily_login_bonus", create(ClaimDailyLoginBonusRequestSchema, {}), ClaimDailyLoginBonusResponseSchema));
      // VIP: the VIP offer in the store
      if (at(LOGIN.vip) && state === DayState.CanClaimVipBonus && !f.vip) return nav.push((n) => storeScreen(n, { item: vipStoreItem(s.gd) }));
      if (at(LOGIN.buyBack) && state === DayState.ExpiredCanBuy)
        return void claim("daily login buy back", LIGHT_SCRIM_AT_ONCE, (send) => send.call("buy_expired_daily_login", create(BuyExpiredDailyLoginRequestSchema, {}), BuyExpiredDailyLoginResponseSchema));
      if (tappedOutside(onFrame, frame.root.find(TABS.scrim), frame.root.find(TABS.window)) && !within(page.root.find(LOGIN.window), onPage)) return nav.back();
    },
  });
  return {
    el: view.el,
    dispose() {
      disposed = true;
      stopPlayer();
      window.clearInterval(ticker);
      alerts.dispose();
      view.dispose();
      delete window.__arcaneDailyLogin;
    },
  };
}
