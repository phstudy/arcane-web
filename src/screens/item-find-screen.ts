// The find view of one item (FIND from a unit's tokens, a skin, an ability ingredient): the item's picture and name,
// the places it is found (item-find.ts) or "no locations", the header; GO / BATTLE opens the place.
import { rewardDetailsTaps } from "./reward-details";
import type { Screen } from "../app";
import type { Gamedata } from "../content/gamedata";
import { VerticalScroll } from "../ui/scroll";
import { setActive, setText, type ImageRef, type UiTree } from "../ui/tree";
import { listItemOf, locateIcons, setTexture } from "./bind";
import { applyHudBindings, HUD_BACK, HUD_HOME, HUD_VIEW } from "./home-bindings";
import { energyShort, followHeader } from "./header-energy";
import { hudFor } from "./hud-config";
import { bindFindList, bindFindRow, FIND_TABLES, FIND_VIEW, findIcons, findRowTexts, findTap, findTapTarget, ITEM_FIND_VIEW, type FindRow } from "./item-find";
import { costCheck } from "./cost-check";
import { findItem, findTargetScreen, RowBuyer, type StoreRowHost } from "./item-find-flow";
import type { Nav } from "./nav";
import { FindBattles } from "./item-find-battles";
import { refuse } from "./refusal";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";
import { serverNow } from "../net/server-clock";

declare global {
  interface Window {
    /** what the find view shows, on pages opened with ?e2e */
    /** `confirming`: the price button waiting for its confirming tap (an exchange item's id, a store pack's "store <id>") */
    /** `clubDialog`: the join-a-club dialog's text while it shows */
    __arcaneItemFind?: { name: string; none: boolean; rows: ReturnType<typeof findRowTexts>[]; confirming: string | null; clubDialog: string | null };
  }
}

interface FindScene extends Scene {
  trees: [view: UiTree, hud: UiTree];
  rows: FindRow[];
  gd: Gamedata;
  icons: ReadonlyMap<string, ImageRef>;
}


/** epoch seconds */
const now = serverNow;

export function itemFindScreen(nav: Nav, itemId: number): Screen {
  const session = nav.session;
  const view = new ViewCanvas<FindScene>("item-find", "where to find");
  rewardDetailsTaps(nav, view); // a reward list's item opens its details
  const stopHud = followHeader(nav, view);
  let scroll: VerticalScroll | undefined;
  const publish = (s: FindScene) => {
    if (!exposeForTests()) return;
    const root = s.trees[0].root;
    window.__arcaneItemFind = {
      name: root.find(FIND_VIEW.name).component("Text")?.text ?? "",
      none: root.find(FIND_VIEW.none).active,
      rows: root.find(FIND_VIEW.content).children.map(findRowTexts),
      confirming: buyer.confirming,
      clubDialog: battles.dialogText(),
    };
  };
  view.afterDraw = (laid) => scroll?.measure(laid[0]!);
  view.run(
    async () => {
      const [gd, player, tree, hud] = await Promise.all([session.gamedata("inventoryItem", "constants", ...FIND_TABLES), session.player(), session.assets.prefab(ITEM_FIND_VIEW), session.assets.prefab(HUD_VIEW)]);
      applyHudBindings(hud, player, await hudFor(session.assets, gd, player, "itemFind"));
      const item = gd.byId("inventoryItem").get(itemId);
      const rows = await findItem(session, gd, itemId);
      const root = tree.root;
      // the view's second name label is for extra long names: one name shows
      const names = root.find("Overlay Canvas").children.filter((c) => c.name === "Item Name");
      names.forEach((n, i) => setActive(n, i === names.length - 1));
      setText(names[names.length - 1]!, session.loc.t(String(item?.nameKey ?? "")));
      const icon = String(item?.icon ?? "");
      setActive(root.find(FIND_VIEW.image), setTexture(root.find(FIND_VIEW.image), (await locateIcons(session.assets, icon ? [icon] : [])).get(icon)));
      setActive(root.find(FIND_VIEW.none), rows.length === 0);
      const icons = await locateIcons(session.assets, findIcons(rows));
      bindFindList(root.find(FIND_VIEW.content), listItemOf(tree, FIND_VIEW.scrollView), rows, session.loc, icons, now(), buyer.confirming);
      return { trees: [tree, hud], images: await sceneImages(session.assets, [tree, hud]), rows, gd, icons };
    },
    "where to find the item",
    (e) => nav.log(e),
    (s) => {
      scroll = new VerticalScroll(s.trees[0].root.find(FIND_VIEW.viewport), s.trees[0].root.find(FIND_VIEW.content));
      battles.bindSupport(s.trees[0].root.find(FIND_VIEW.content), s.rows);
      view.draw();
      publish(s);
      // the event rows' timers count down
      if (s.rows.some((r) => r.event)) tick = window.setInterval(() => rebindEvents(s), 1000);
    },
  );
  let tick = 0;
  const rebindEvents = (s: FindScene) => {
    const content = s.trees[0].root.find(FIND_VIEW.content);
    s.rows.forEach((r, i) => {
      const item = content.children[i];
      if (r.event && item) bindFindRow(item, r, session.loc, s.icons, now(), buyer.confirming);
    });
    view.invalidate();
    publish(s);
  };
  /** the exchange rows' price buttons: CONFIRM, then the purchase; the list is asked for again after one */
  const buyer = new RowBuyer(
    session,
    () => {
      const s = view.scene;
      if (!s) return;
      const content = s.trees[0].root.find(FIND_VIEW.content);
      s.rows.forEach((r, i) => {
        const item = content.children[i];
        if ((r.shipment || r.store) && item) bindFindRow(item, r, session.loc, s.icons, now(), buyer.confirming);
      });
      view.invalidate();
      publish(s);
    },
    () => reloadRows(),
    () => view.scene?.trees[0].root.find(FIND_VIEW.content),
  );
  /** asks for the rows again (after a purchase, a free refresh of a battle's attempts) */
  const reloadRows = () => {
    const s = view.scene;
    if (!s) return;
    void (async () => {
      s.rows = await findItem(session, s.gd, itemId);
      s.icons = await locateIcons(session.assets, findIcons(s.rows));
      bindFindList(s.trees[0].root.find(FIND_VIEW.content), listItemOf(s.trees[0], FIND_VIEW.scrollView), s.rows, session.loc, s.icons, now(), buyer.confirming);
      battles.bindSupport(s.trees[0].root.find(FIND_VIEW.content), s.rows);
      view.invalidate();
      publish(s);
    })().catch((e: unknown) => nav.log(e));
  };
  /** a store pack row's purchase: the store's refusals, its details, its pack opening */
  const storeHost: StoreRowHost = {
    refuse: (key) => refuse(session.assets, view, session.loc.t(key)),
    openStore: (item) => void import("./store").then(({ storeScreen }) => nav.push((n) => storeScreen(n, { item }))),
    opened: (got, item) => void import("./pack-opening").then(({ packOf, packOpeningScreen }) => nav.push((n) => packOpeningScreen(n, packOf(got, item)))),
    costs: costCheck(nav, view),
  };
  /** the rows' campaign battles: BATTLE, AUTO-WIN and its popup over the list */
  const battles = new FindBattles(session, {
    get scene() {
      return view.scene;
    },
    invalidate: () => view.invalidate(),
    hitsIn: (i, x, y) => view.hitsIn(i, x, y),
    notice: (t) => refuse(nav.session.assets, view, t, "default"),
    log: (e) => nav.log(e),
    refuse: (t) => refuse(session.assets, view, t),
    refuseDefault: (t) => refuse(session.assets, view, t, "default"),
    openClubs: () => void import("./club-hub").then(({ clubScreen }) => nav.push((n) => clubScreen(n))),
    push: (f) => nav.push(f),
    energyShort: (cost) => energyShort(nav, view, cost),
    vipStore: () => void Promise.all([session.gamedata("vipPerks"), import("./store"), import("./saved-squads")]).then(([gd, { storeScreen }, { vipStoreItem }]) => nav.push((n) => storeScreen(n, { item: vipStoreItem(gd) }))),
    levelUp: (up, from) => void import("./level-up").then(({ levelUpScreen }) => nav.push((n) => levelUpScreen(n, up, from))),
    changed: () => {
      if (exposeForTests()) window.__arcaneInstant = battles.instantTexts() ?? undefined;
    },
    reload: () => reloadRows(),
  });
  const scrollBy = (px: number) => {
    if (scroll?.byPixels(px)) view.invalidate();
  };
  view.onPointer({
    drag: (dy) => scrollBy(-dy),
    wheel: (dy) => scrollBy(dy),
    tap(x, y) {
      const s = view.scene;
      if (!s || battles.tap(x, y)) return;
      const onHud = view.hitsIn(1, x, y);
      if (onHud.includes(s.trees[1].root.find(HUD_BACK))) return nav.back();
      if (onHud.includes(s.trees[1].root.find(HUD_HOME))) return nav.home();
      if (battles.tapSupport(view.hitsIn(0, x, y))) return;
      const tapped = findTap(s.trees[0].root.find(FIND_VIEW.content), view.hitsIn(0, x, y));
      if (tapped?.button === "buy") {
        const row = s.rows[tapped.row];
        if (row) void buyer.press(row, storeHost.costs).catch((e: unknown) => nav.log(e));
        return;
      }
      if (tapped?.button === "store") {
        const row = s.rows[tapped.row];
        if (row) void buyer.pressStore(row, storeHost).catch((e: unknown) => nav.log(e));
        return;
      }
      if (tapped?.button === "battle" || tapped?.button === "instant") {
        const row = s.rows[tapped.row];
        if (row?.campaign) return battles.press(s.gd, row, tapped.button);
      }
      const target = findTapTarget(s.rows, tapped);
      if (target) void findTargetScreen(target).then((f) => nav.push(f), (e: unknown) => nav.log(e));
    },
  });
  return {
    el: view.el,
    dispose() {
      clearInterval(tick);
      buyer.dispose();
      battles.dispose();
      stopHud();
      view.dispose();
      if (exposeForTests()) {
        delete window.__arcaneItemFind;
        delete window.__arcaneInstant;
      }
    },
  };
}
