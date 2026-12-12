// The store: the selected tab's items (ui_view_storeview) with the tab column at the right (ui_view_storetabview) and
// the currency header above, drawn on one canvas. It opens on the first tab. A tap on a tab shows its items; a price
// button asks for a second tap (CONFIRM, for a few seconds) and then buys, a FREE button buys at once (store-purchase:
// once however often tapped); the header shows the new counts and the pack opening shows what was granted, leaving it
// comes back to the item bought (its tab, scrolled to it; the same tab when it is no longer sold). An item
// still cooling down or sold out does nothing. The store is the session's (store-state): asked of the server when the
// session has none, replaced by the one a purchase answers with. A deep link opens it on a given tab. The stamp card
// panel (store-stamps.ts) shows under the header while the stamps feature does.
import { conversionsOf, itemConversionPopup } from "./item-conversion";
import { costCheck } from "./cost-check";
import { headerEnergyTaps, storeShown } from "./header-energy";
import type { Screen, Session } from "../app";
import type { Gamedata } from "../content/gamedata";
import type { Player, StoreResponse } from "../gen/serverproto_pb";
import { HorizontalScroll, VerticalScroll } from "../ui/scroll";
import { motion } from "../motion/clock";
import type { Tween } from "../motion/tween";
import { scrollToIndex } from "../motion/recipes";
import type { LaidOut } from "../ui/layout";
import type { ImageRef, UiNode, UiTree } from "../ui/tree";
import { locateIcons } from "./bind";
import { applyHudBindings, HUD_BACK, HUD_HOME, HUD_VIEW, refreshHudCounts } from "./home-bindings";
import { hudFor } from "./hud-config";
import type { Nav } from "./nav";
import { packOf, packOpeningScreen } from "./pack-opening";
import {
  bindStoreItems,
  confirmWaitMs,
  bindTabs,
  buyButtonsOf,
  infoButtonOf,
  itemIcons,
  itemsContent,
  itemsScroll,
  itemsViewport,
  STORE_TAB_VIEW,
  STORE_VIEW,
  storeTexts,
  TABS,
  WIDGET,
  type ButtonState,
} from "./store-bindings";
import { COOLDOWN_ALERT, ITEM_EXPIRED_ALERT, groupPages, Restock, RESTOCK_ALERT, itemView, liveItems, pageCards, pressOf, shownTabs, soldOut, storePageOf, tabHasFreeNow, type ItemView, type PageGroup, type ShownTab } from "./store-data";
import { SecondaryInfoPopup } from "./store-secondary-info";
import { bindGroupPage, GROUP, groupList, largeCard, stopPulses, type GroupPageView } from "./store-bindings";
import { buyItem } from "./store-purchase";
import { friendGiftScreen, selectGiftReceiver } from "./friend-gift";
import { StoreDetailsPopup } from "./store-details";
import { messageBubble } from "./message-bubble";
import { storeState } from "./store-state";
import { fetchMissingImages } from "./view-parts";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";
import { within } from "../ui/hit";
import { featureId, featureUnlocked } from "../content/lockable-features";
import { StoreItemSize, type StoreItem, type StoreTab } from "../gen/serverproto_pb";
import { refNode, setText, textOf } from "../ui/tree";
import { clubScreen } from "./club-hub";
import { ExchangePage } from "./exchange";
import { shipmentIdFor } from "./exchange-data";
import { refuse } from "./refusal";
import { LIGHT_SCRIM_AT_ONCE } from "../server-requests";
import { servedStampsOf, showStamps } from "./stamps-data";
import { chestPack, StampsPanel, type StampsHost, type StampsTexts } from "./store-stamps";
import { stampsInfoPopup } from "./store-stamps-info";
import { grantedItems } from "./reward-claims";
import { centreOf, hudFlyTo } from "./hud-flyup";
import { serverNow } from "../net/server-clock";

declare global {
  interface Window {
    /** what the store shows, on pages opened with ?e2e (read by the end-to-end test) */
    __arcaneStore?: {
      tab: number;
      /** the tab column's tabs: their icons, and their served ids (decimal), in the column's order */
      tabs: string[];
      tabIds: string[];
      size: number;
      items: ReturnType<typeof storeTexts>;
      details: ReturnType<StoreDetailsPopup["texts"]>;
      exchange: ReturnType<ExchangePage["texts"]>;
      gifts: boolean[];
      /** the group page shown: its kind, its page tabs' icons, the selected page, the Sorcery Surge title, the large card's name */
      group: { kind: PageGroup; pages: string[]; page: number; title: string; large: string | null } | null;
      /** the secondary info popup's text (null: closed) */
      secondary: string | null;
      /** how far the tab column is scrolled (canvas units), and how far it can scroll */
      column: number;
      columnRange: number;
      /** the stamp card panel (null: not shown) */
      stamps: StampsTexts | null;
    };
  }
}

export const STORE_TABLES = ["inventoryItem"];

export interface StoreScene extends Scene {
  /** drawn in order: the items, the tab column, the header, then the stamp card panel and the popups as they open */
  trees: [items: UiTree, tabs: UiTree, hud: UiTree, ...over: UiTree[]];
  store: StoreResponse;
  player: Player;
  gd: Gamedata;
  icons: Map<string, ImageRef>;
  /** the items' effect prefabs by "<bundle>/<prefab>" (null: did not load) */
  vfx: Map<string, UiTree | null>;
}

export interface StoreOptions {
  load?: (session: Session) => Promise<StoreScene>;
  /** the time in epoch seconds (the server's store times are epoch seconds) */
  now?: () => number;
  /** the tab to open on (a store tab id, e.g. a deep link's: the passholder upgrade opens the passholder tab); else the first */
  tab?: bigint;
  /** the item to open on (a deep link's store item, e.g. the VIP offer): the tab that holds it */
  item?: bigint;
  /** open on the first item costing this item (the store's tabs in order, each tab's items in order) and its tab */
  costItem?: bigint;
  /** open on the exchange tab: on this exchange (a shipment definition id), or 0n for the first */
  shipment?: bigint;
  /** a store of these tabs alone (a showdown's store), titled with this text key */
  only?: { tabs: readonly bigint[]; title: string };
  /** buy this store item once the store is up (a special offer popup's buy), wherever the store holds it */
  purchase?: bigint;
  /** open on this tab and buy its first item once the store is up (the daily arena pack: its tab sells the pack for
   *  the token the day's trophies earned) */
  purchaseFirstOn?: bigint;
  /**
   * the friend (player id) who gets the friend gift pack bought with `purchase` (its details opened from the friend's
   * row): the store tells the server who gets it, then buys it, without asking who
   */
  giftTo?: string;
}

/** the exchange tab's item size */
const EXCHANGE_SIZE = StoreItemSize.SHIPMENT_STORE_ITEM_SIZE;
/** the exchanges are open (the store lists its exchange tab) */
const exchangeOpen = (p: Player) => featureUnlocked(p, featureId("SHIPMENTS"));

async function loadForSession(session: Session): Promise<StoreScene> {
  const [gd, player, store, items, tabs, hud] = await Promise.all([
    session.gamedata(...STORE_TABLES),
    session.player(),
    storeState(session).get(LIGHT_SCRIM_AT_ONCE),
    session.assets.prefab(STORE_VIEW),
    session.assets.prefab(STORE_TAB_VIEW),
    session.assets.prefab(HUD_VIEW),
  ]);
  applyHudBindings(hud, player, await hudFor(session.assets, gd, player, "store")); // the selected tab's cost items: rebind
  const icons = await locateIcons(session.assets, shownTabs(store, serverNow(), exchangeOpen(player)).map((t) => t.tab.icon));
  return { trees: [items, tabs, hud], images: await sceneImages(session.assets, [items, tabs, hud]), store, player, gd, icons, vfx: new Map() };
}

export function storeScreen(nav: Nav, options: StoreOptions = {}): Screen {
  const session = nav.session;
  const load = options.load ?? loadForSession;
  const now = options.now ?? serverNow;
  const view = new ViewCanvas<StoreScene>("store", "store");
  let selected = 0;
  /** the tab last gone to (a column tab, a page, a link's tab): what shows follows from it; its lock text is the one said */
  let asked: StoreTab | undefined;
  /** the page selected in each group (kept while another tab shows, as the original keeps it) */
  const pageOf: Record<PageGroup, number> = { special: 0, surge: 0 };
  /** the group page shown (null: a tab's own list) */
  let group: (GroupPageView & { pageTabs: ShownTab[] }) | null = null;
  /** the items listed (the selected tab's, or a group page's cards) and the large card's item */
  let listed: StoreItem[] = [];
  let largeItem: StoreItem | null = null;
  /** the tabs a link asked for: shown even when hidden */
  const opened = options.tab ?? options.purchaseFirstOn;
  const targets = opened !== undefined ? [opened] : [];
  /** the tab asked for, picked once the tabs are known */
  let wanted = opened;
  /** the item asked for, its tab picked once the tabs are known */
  let wantedItem = options.item;
  /** the item asked for, scrolled into view once its tab is laid out */
  let focus = options.item;
  /** the cost item whose first item is asked for, found once the tabs are known */
  let costItem = options.costItem;
  /** the item waiting for its second tap */
  let confirming: bigint | null = null;
  let confirmTimer = 0;
  let tickTimer = 0;
  let scroll: VerticalScroll | undefined;
  /** the group's page row waits to scroll to this page (once laid out) */
  let pageRowTo: { kind: PageGroup; page: number } | null = null;
  /** the page row's scroll under way */
  let pageTween: Tween | null = null;
  /** the tab column waits to scroll to this tab (its place in the column, once laid out), and the tab it went to last */
  let columnTo: number | null = null;
  let columnAt = -1;
  let columnTween: Tween | null = null;
  let shown: ShownTab[] = [];
  let views: ItemView[] = [];
  let disposed = false;
  /** the binds started (a newer one makes the older stop where they are) and the newest one's promise */
  let drawing = 0;
  let latest: Promise<void> = Promise.resolve();
  /** where an older bind stops: done once the newer one has drawn (the store is ready only when its page shows, even
   * when a timer's rebind, each second while an item counts down, overtakes the first) */
  const overtaken = (): Promise<void> | undefined => (disposed ? undefined : latest);
  /** a purchase is out: taps wait for it (the original's scrim) */
  let buying = false;
  /** the exchange asked for, its tab picked once the tabs are known */
  let wantedShipment = options.shipment;
  /** the exchange tab's page, made when the tab first shows */
  let exchange: ExchangePage | null = null;
  /** the item lists' view and the header label's own text, while the exchange page takes their place */
  let itemsTree: UiTree | null = null;
  let headerText: string | null = null;
  const onExchange = () => !group && shown[selected]?.tab.itemSize === EXCHANGE_SIZE;
  /** the scroll view the shown items list in */
  const listPath = (): string | undefined => (group ? groupList(group) : itemsScroll(shown[selected]?.tab.itemSize ?? StoreItemSize.INVALID_STORE_ITEM_SIZE));

  const held = (scene: StoreScene) => (id: bigint) => scene.player.itemInventory.filter((i) => i.id === id).reduce((n, i) => n + i.count, 0n);
  const state = (v: ItemView): ButtonState => ({ confirming: confirming === v.id, now: now(), stamps: stampsOn });
  /** the stamp card panel (loaded once the store is up; null: it does not show) and whether stamps show at all */
  let stamps: StampsPanel | null = null;
  let stampsOn = false;
  /** the header's item count last bound (the stamp panel shows below four) */
  let hudCount = 0;

  const publish = () => {
    const scene = view.scene;
    const tab = shown[selected] ?? (group ? { tab: asked!, items: [] } : undefined);
    if (!scene || !tab || !exposeForTests()) return;
    const ex = onExchange() ? (exchange?.texts() ?? null) : null;
    window.__arcaneStore = {
      tab: selected,
      tabs: shown.map((s) => s.tab.icon),
      tabIds: shown.map((s) => String(s.tab.id)),
      size: group ? (group.kind === "surge" ? StoreItemSize.HYPER_DRIVE_GROUP : StoreItemSize.SPECIAL_OFFER_GROUP_STORE_ITEM_SIZE) : tab.tab.itemSize,
      items: ex ? [] : storeTexts(scene.trees[0], tab.tab.itemSize, listPath()),
      details: details.texts(),
      exchange: ex,
      gifts: ex ? [] : views.map((v) => v.friendGift),
      group: group ? { kind: group.kind, pages: group.pages.map((p) => p.icon), page: group.page, title: group.title, large: group.large?.name ?? null } : null,
      secondary: secondary.text(),
      column: rowScrolls.get(scene.trees[1].root.find(TABS.content))?.offset ?? 0,
      columnRange: rowScrolls.get(scene.trees[1].root.find(TABS.content))?.range ?? 0,
      // read when asked for: the panel moves on its own (its sequence, its timer)
      get stamps() {
        return stamps?.shown ? stamps.texts() : null;
      },
    };
  };
  /** the item's details popup (its info button) */
  const details = new StoreDetailsPopup(session, {
    get scene() {
      return view.scene;
    },
    invalidate: () => {
      view.invalidate();
      publish();
    },
    hitsIn: (i, x, y) => view.hitsIn(i, x, y),
    refuse: (text) => refuse(session.assets, view, text),
    buy: (v) => {
      const scene = view.scene;
      if (scene && !buying) void buy(scene, v);
    },
    now,
  });
  /** a card's bundle description (its title button) */
  const secondary = new SecondaryInfoPopup(session, {
    get scene() {
      return view.scene;
    },
    invalidate: () => {
      view.invalidate();
      publish();
    },
    hitsIn: (i, x, y) => view.hitsIn(i, x, y),
  });

  /** Binds the tab column and the selected tab's items (locating the images they draw first), then draws. */
  const rebind = (scene: StoreScene, resetScroll: boolean): Promise<void> => (latest = bindAndDraw(scene, resetScroll));
  const bindAndDraw = async (scene: StoreScene, resetScroll: boolean): Promise<void> => {
    const mine = ++drawing;
    const t = now();
    shown = shownTabs(scene.store, t, exchangeOpen(scene.player), options.only?.tabs);
    const all = scene.store.tabs.filter((tb) => liveItems(tb, t).length > 0);
    if (wantedShipment !== undefined) {
      const holding = shown.find((s) => s.tab.itemSize === EXCHANGE_SIZE);
      if (holding) asked = holding.tab;
      else wantedShipment = undefined; // no exchange tab (the exchanges are not open yet): the first tab
    }
    if (wanted !== undefined) {
      asked = scene.store.tabs.find((tb) => tb.id === wanted) ?? asked;
      wanted = undefined;
    }
    if (costItem !== undefined) {
      const cost = costItem;
      wantedItem ??= scene.store.tabs.flatMap((tb) => liveItems(tb, t)).find((i) => i.cost?.itemId === cost)?.id;
      focus ??= wantedItem;
      costItem = undefined;
    }
    if (wantedItem !== undefined) {
      const id = wantedItem;
      const holding = [...shown.map((s) => s.tab), ...all].find((tb) => liveItems(tb, t).some((i) => i.id === id));
      if (holding) asked = holding; // an item no longer sold: the tab asked for (or the first)
      wantedItem = undefined;
    }
    // the tab asked for as the store has it now (a new store after a purchase); one no longer sold: the column's tab at
    // the same place
    const now_ = asked && (scene.store.tabs.find((tb) => tb.id === asked!.id && tb.itemSize === asked!.itemSize) ?? (asked.id === 0n ? asked : undefined));
    asked = now_ ?? shown[Math.min(Math.max(selected, 0), Math.max(0, shown.length - 1))]?.tab;
    const page = asked ? storePageOf(scene.store, t, asked, targets) : null;
    if (page?.group && page.group.page !== null) pageOf[page.group.kind] = page.group.page;
    selected = page ? shown.findIndex((s) => s.tab.id === page.shown.id && s.tab.itemSize === page.shown.itemSize) : 0;
    // the tab column scrolls to the tab gone to, as the game's store does whenever it goes to a tab
    if (selected >= 0 && selected !== columnAt) columnTo = selected;
    group = null;
    if (page?.group) {
      const kind = page.group.kind;
      const pageTabs = groupPages(scene.store, t, kind, targets);
      pageOf[kind] = Math.min(pageOf[kind], Math.max(0, pageTabs.length - 1));
      const shownPage = pageTabs[pageOf[kind]];
      const cards = pageCards(page.shown.itemSize, shownPage);
      // the group tabs show their cards as special offers; a magic leap page shown alone as a plain list
      const special = page.shown.itemSize !== StoreItemSize.MAGIC_LEAP;
      listed = cards.listed;
      largeItem = cards.large;
      group = {
        kind,
        pageTabs,
        pages: pageTabs.map((p) => ({ id: p.tab.id, icon: p.tab.icon, free: tabHasFreeNow(p, t) })),
        page: pageOf[kind],
        magicLeap: shownPage?.tab.itemSize === StoreItemSize.MAGIC_LEAP,
        cards: listed.map((i) => itemView(i, scene.gd, session.loc, held(scene), t, special)),
        large: largeItem ? itemView(largeItem, scene.gd, session.loc, held(scene), t, special) : null,
        title: shownPage?.tab.nameKey ? session.loc.t(shownPage.tab.nameKey) : "",
      };
      // the page row scrolls to the page shown, as the game's store does whenever it goes to a tab
      pageRowTo = { kind, page: pageOf[kind] };
    } else {
      largeItem = null;
      listed = selected >= 0 ? shown[selected]!.items : asked ? liveItems(asked, t) : [];
    }
    const tab = shown[selected];
    session.badges.set("store", scene.store); // the tabs' new packs
    const seen = [...(largeItem ? [largeItem] : []), ...listed];
    session.badges.sawStorePacks(seen.map((i) => i.id)); // the items shown are no longer new
    views = group ? [...group.cards] : listed.map((i) => itemView(i, scene.gd, session.loc, held(scene), t));
    // the header: gold, gems and the cost items of the offers shown
    const header = await hudFor(session.assets, scene.gd, scene.player, "store", { currencies: seen.map((i) => Number(i.cost?.itemId ?? 0n)) });
    const missing = [...itemIcons([...views, ...(group?.large ? [group.large] : [])]), ...shown.map((s) => s.tab.icon), ...(group?.pages.map((p) => p.icon) ?? [])].filter((n) => !scene.icons.has(n));
    if (missing.length) for (const [k, v] of await locateIcons(session.assets, missing)) scene.icons.set(k, v);
    for (const id of new Set([...views, ...(group?.large ? [group.large] : [])].map((v) => v.vfx).filter((id) => id.includes("/") && !scene.vfx.has(id)))) {
      const cut = id.indexOf("/");
      scene.vfx.set(id, await session.assets.prefab(id.slice(0, cut), id.slice(cut + 1)).catch(() => null));
    }
    if (disposed || mine !== drawing) return overtaken();
    const [items, tabs] = scene.trees;
    applyHudBindings(scene.trees[2], scene.player, header);
    hudCount = header.shown.items.length;
    stamps?.hudItems(hudCount);
    bindTabs(tabs, shown.map((s) => ({ id: s.tab.id, icon: s.tab.icon, free: tabHasFreeNow(s, t) })), selected, scene.icons, session.loc);
    itemsTree ??= items;
    headerText ??= options.only ? session.loc.t(options.only.title) : textOf(tabs.root.find(TABS.header));
    if (!group && tab?.tab.itemSize === EXCHANGE_SIZE) return showExchange(scene, mine);
    exchange?.hide();
    scene.trees[0] = itemsTree;
    setText(tabs.root.find(TABS.header), headerText);
    if (group) bindGroupPage(itemsTree, group, state, scene.icons, session.loc, scene.vfx);
    else {
      const size = (tab?.tab ?? asked)?.itemSize;
      const bound = size !== undefined ? bindStoreItems(itemsTree, size, views, state, scene.icons, session.loc, scene.vfx) : false;
      if (!bound && size !== undefined) nav.log(new Error("This kind of store page is not in this client yet."));
    }
    await fetchMissingImages(session.assets, scene, [items, tabs, scene.trees[2]]);
    if (disposed || mine !== drawing) return overtaken();
    const path = listPath();
    if (path && (resetScroll || !scroll)) scroll = new VerticalScroll(items.root.find(itemsViewport(path)), items.root.find(itemsContent(path)));
    if (!path) scroll = undefined;
    view.draw();
    publish();
  };

  /** the exchange tab: its page in place of the item lists */
  const showExchange = async (scene: StoreScene, mine: number) => {
    const shipment = wantedShipment;
    wantedShipment = undefined;
    exchange ??= new ExchangePage(
      {
        session,
        view,
        costs,
        title: (text) => setText(scene.trees[1].root.find(TABS.header), text),
        openStoreItem: (item) => nav.push((n) => storeScreen(n, { item })),
        openClubs: () => nav.push((n) => clubScreen(n)),
        openConversions: (c) => nav.push(itemConversionPopup(conversionsOf(c))),
        now,
        failed,
        changed: () => publish(),
      },
      shipment || undefined,
    );
    const tree = await exchange.load();
    if (disposed || mine !== drawing) return overtaken();
    scene.trees[0] = tree;
    await fetchMissingImages(session.assets, scene, [scene.trees[1]]);
    if (disposed || mine !== drawing) return overtaken();
    scroll = undefined;
    view.draw();
    publish();
  };

  const failed = (e: unknown) => {
    if (disposed) return;
    nav.log(e);
  };

  const buy = async (scene: StoreScene, v: ItemView, friendChosen = false) => {
    // the cost check runs before the button's own action (a friend gift pack's too: before its friend is asked for)
    const cost = v.button.kind === "cost" ? v.button : null;
    if (cost && !friendChosen && !(await costs.check(cost.itemId, cost.count))) return;
    // a friend gift pack: who gets it first; then the plain purchase (the game's gem purchase has no gift branch: the
    // gift celebration follows only a store-platform purchase)
    if (v.friendGift && !friendChosen) return nav.push(friendGiftScreen(v.id, () => void buy(scene, v, true)));
    const costItem = cost?.itemId ?? 0n;
    buying = true;
    try {
      const got = await buyItem(session, v.id, costItem);
      if (got === "busy" || disposed) return;
      scene.player = await session.player();
      // leaving the pack opening comes back to the item bought: its tab, scrolled to it
      const tab = asked && asked.id !== 0n ? asked.id : undefined;
      const { purchase: _bought, giftTo: _receiver, purchaseFirstOn: _first, ...again } = options; // coming back does not buy again
      nav.remember((n) => storeScreen(n, { ...again, ...(tab !== undefined ? { tab } : {}), item: v.id }));
      nav.push((n) => packOpeningScreen(n, packOf(got, v.id)));
    } catch (e) {
      // a refusal for want of the price shows its shortfall, as the cost check does
      if (cost && !disposed && (await costs.refused(cost.itemId, cost.count).catch(() => false))) return;
      failed(e);
    } finally {
      buying = false;
    }
  };

  /**
   * A friend gift pack bought for a friend chosen before the store opened: the server is told who gets it, then the
   * plain purchase follows. An item the store no longer sells says so; a failed selection is only logged, as the
   * original does.
   */
  const giftTo = async (scene: StoreScene, item: StoreItem | undefined, receiver: string) => {
    try {
      if ((await selectGiftReceiver(session, scene.player.id, receiver, options.purchase ?? 0n)) === "busy" || disposed) return;
    } catch (e) {
      return nav.log(e);
    }
    if (!item) return refuse(session.assets, view, session.loc.t(ITEM_EXPIRED_ALERT));
    await buy(scene, itemView(item, scene.gd, session.loc, held(scene), now()), true);
  };

  /** a locked item says what unlocks it in the message bubble: the requirement of the tab gone to */
  const sayLocked = () => nav.push(messageBubble(asked?.unlockRequirementKey ? session.loc.t(asked.unlockRequirementKey) : ""));
  /** the item's details, or what unlocks it */
  const showDetails = (v: ItemView) => (v.locked ? sayLocked() : void details.show(v).catch(failed));

  const tapItem = (scene: StoreScene, widget: UiNode, v: ItemView, item: StoreItem, on: readonly object[]) => {
    const hits = (n: UiNode | undefined) => !!n && n.active && within(n, on as UiNode[]);
    const buttons = buyButtonsOf(widget);
    const hit = (name: string) => hits(buttons?.children.find((c) => c.name === name));
    if (hit(WIDGET.cost) || hit(WIDGET.free) || hit(WIDGET.ad)) {
      const press = pressOf(v, soldOut(item), confirming === v.id);
      if (press === "ignore") return;
      if (press === "cooldown") return refuse(session.assets, view, session.loc.t(COOLDOWN_ALERT));
      // an item that asks for its details first: they open, and their own button buys it
      if (v.suppressConfirm && !v.friendGift) return showDetails(v);
      if (v.locked && !v.friendGift) return sayLocked();
      if (press === "confirm") {
        confirming = v.id;
        clearTimeout(confirmTimer);
        confirmTimer = window.setTimeout(() => {
          confirming = null;
          void rebind(scene, false).catch(failed);
        }, confirmWaitMs(buttons?.children.find((c) => c.name === WIDGET.cost)));
        return void rebind(scene, false).catch(failed);
      }
      confirming = null;
      clearTimeout(confirmTimer);
      void rebind(scene, false).catch(failed);
      return void buy(scene, v);
    }
    // the title button of a card with a bundle description opens it
    if (v.secondary && hits(refNode(widget, widget, "_magicLeapDetailsButton"))) return void secondary.show(v.secondary).catch(failed);
    // the details: the widget's details button (the whole card on some widgets), or its info icon
    const info = infoButtonOf(widget);
    if ((info && within(info, on as UiNode[])) || hits(refNode(widget, widget, "_detailsButton"))) return showDetails(v);
  };

  /**
   * The group's page row to its page: from where it stands to the page at its start (within its range) in half a
   * second, smoothly (the wrapped scroll rect's scroll-to-index, on the game's time).
   */
  const scrollPageRow = (laid: readonly LaidOut[]) => {
    const scene = view.scene;
    const to = pageRowTo;
    if (!scene || !to) return;
    const row = scene.trees[0].root.find((to.kind === "special" ? GROUP.special : GROUP.surge).pages);
    const viewport = row.find("Viewport");
    const content = row.find("Viewport/Content");
    if (!laid.some((l) => l.node === viewport)) return;
    pageRowTo = null;
    let sc = rowScrolls.get(content);
    if (!sc) rowScrolls.set(content, (sc = new HorizontalScroll(viewport, content)));
    sc.measure(laid);
    const target = sc.indexOffset(laid, to.page);
    if (target === null || target === sc.offset) return;
    const scroll = sc;
    pageTween?.kill();
    pageTween = view.play(motion.add(scrollToIndex(scroll, target), "scaled"));
  };
  /** The tab column to its tab gone to: from where it stands to the tab at its start (within its range), as the page row. */
  const scrollColumn = (laid: readonly LaidOut[]) => {
    const scene = view.scene;
    const to = columnTo;
    if (!scene || to === null) return;
    const tabs = scene.trees[1].root;
    const viewport = tabs.find(TABS.viewport);
    const content = tabs.find(TABS.content);
    if (!laid.some((l) => l.node === viewport)) return;
    columnTo = null;
    columnAt = to;
    let sc = rowScrolls.get(content);
    if (!sc) rowScrolls.set(content, (sc = new VerticalScroll(viewport, content)));
    sc.measure(laid);
    const target = sc.indexOffset(laid, to);
    if (target === null || target === sc.offset) return;
    const scroll = sc;
    columnTween?.kill();
    columnTween = view.play(motion.add(scrollToIndex(scroll, target), "scaled"));
  };
  /** a drag that starts on the tab column or on a group's page row scrolls that row (its own scroll rect) */
  let rowScroll: { scroll: VerticalScroll | HorizontalScroll; tree: number; horizontal: boolean } | null = null;
  const rowScrolls = new Map<UiNode, VerticalScroll | HorizontalScroll>();
  const rowAt = (x: number, y: number): typeof rowScroll => {
    const scene = view.scene;
    if (!scene || onExchange()) return null;
    const rows: { tree: number; viewport: UiNode; content: UiNode; horizontal: boolean }[] = [];
    const tabs = scene.trees[1].root;
    rows.push({ tree: 1, viewport: tabs.find(TABS.viewport), content: tabs.find(TABS.content), horizontal: false });
    for (const pages of [GROUP.special.pages, GROUP.surge.pages]) {
      const n = scene.trees[0].root.find(pages);
      if (n.active && n.parent?.active !== false) rows.push({ tree: 0, viewport: n.find("Viewport"), content: n.find("Viewport/Content"), horizontal: true });
    }
    for (const r of rows) {
      if (!view.hitsIn(r.tree, x, y).includes(r.viewport)) continue;
      let sc = rowScrolls.get(r.content);
      if (!sc) rowScrolls.set(r.content, (sc = r.horizontal ? new HorizontalScroll(r.viewport, r.content) : new VerticalScroll(r.viewport, r.content)));
      return { scroll: sc, tree: r.tree, horizontal: r.horizontal };
    }
    return null;
  };
  const scrollBy = (pixels: number) => {
    if (details.scrollBy(pixels)) return;
    if (onExchange() && exchange?.scrollBy(pixels)) return view.invalidate();
    if (scroll?.byPixels(pixels)) view.invalidate();
  };
  view.afterDraw = (laid) => {
    if (rowScroll) rowScroll.scroll.measure(laid[rowScroll.tree]!);
    if (pageRowTo) scrollPageRow(laid[0]!);
    if (columnTo !== null) scrollColumn(laid[1]!);
    if (onExchange()) exchange?.measure(laid);
    else scroll?.measure(laid[0]!);
    details.measure(laid);
    if (focus !== undefined && scroll && view.scene) {
      const path = listPath();
      const index = views.findIndex((v) => v.id === focus);
      focus = undefined;
      const large = largeCard(view.scene.trees[0]);
      const widget = path ? view.scene.trees[0].root.find(itemsContent(path)).children.filter((w) => w !== large)[index] : undefined;
      const at = laid[0]!.find((l) => l.node === widget);
      const vp = path ? laid[0]!.find((l) => l.node === view.scene!.trees[0].root.find(itemsViewport(path))) : undefined;
      // just far enough that the item's bottom edge is in view
      if (at && vp && scroll.by((at.rect.y + at.rect.h - (vp.rect.y + vp.rect.h)) / vp.scale)) view.invalidate();
    }
  };
  const stopStore = storeState(session).onStore(() => {
    const scene = view.scene;
    if (!scene || disposed) return;
    void storeState(session).get(LIGHT_SCRIM_AT_ONCE).then((s) => {
      if (disposed) return;
      scene.store = s;
      void rebind(scene, false).catch(failed);
    }, nav.log.bind(nav));
  });
  const stopPlayer = session.onPlayerChange(() => {
    const scene = view.scene;
    if (!scene || disposed) return;
    void session.player().then((p) => {
      if (disposed) return;
      scene.player = p;
      refreshHudCounts(scene.trees[2], p, view);
      if (onExchange()) void exchange?.playerChanged().then(publish).catch(failed);
      else void rebind(scene, false).catch(failed);
    });
  });
  // its header's items go where the header sends them; from now on in this session the header shows an item's details
  // where it would do nothing
  storeShown(session);
  const stopHeaderTaps = headerEnergyTaps(nav, view, { inStore: true });
  const costs = costCheck(nav, view);
  /** The stamp card panel over the store (a stamp reward a purchase left plays now), drawn above the header. */
  const loadStamps = async (scene: StoreScene) => {
    try {
      stampsOn = showStamps(await servedStampsOf(session));
      const panel = stampsOn ? await StampsPanel.load(session, stampsHost(scene)) : null;
      if (disposed || !panel) return panel?.dispose();
      const images = await sceneImages(session.assets, [panel.tree]);
      if (disposed) return panel.dispose();
      for (const [k, v] of images) if (!scene.images.has(k)) scene.images.set(k, v);
      else v.close();
      scene.trees.splice(3, 0, panel.tree);
      stamps = panel;
      panel.hudItems(hudCount);
      void rebind(scene, false).catch(failed); // the items' stamp badges
    } catch (e) {
      nav.log(e);
    }
  };
  const stampsHost = (scene: StoreScene): StampsHost => ({
    invalidate: () => view.invalidate(),
    play: (t) => view.play(t),
    say: (text) => refuse(session.assets, view, text, "default"),
    add: async (delta) => {
      if (!delta || !delta.items.length) return;
      await session.applyPlayer({ delta });
      const root = stamps?.tree.root;
      const at = root ? view.laid[scene.trees.indexOf(stamps!.tree)]?.find((l) => l.node === root.children[0]) : undefined;
      if (at) for (const g of grantedItems(delta)) hudFlyTo(view, scene.trees[2], 2, Number(g.itemId), Number(g.count), centreOf(at));
    },
    openChest: (delta) => {
      void session.applyPlayer({ delta }).then(() => {
        if (disposed) return;
        const { purchase: _bought, purchaseFirstOn: _first, ...again } = options;
        nav.remember((n) => storeScreen(n, { ...again, ...(asked && asked.id !== 0n ? { tab: asked.id } : {}) }));
        nav.push((n) => packOpeningScreen(n, chestPack(delta)));
      }, failed);
    },
    details: (item) => void details.show(itemView(item, scene.gd, session.loc, held(scene), now()), false).catch(failed),
    info: () => nav.push(stampsInfoPopup()),
    log: (e) => nav.log(e),
  });
  view.run(() => load(session), "the store", (e) => nav.log(e), (scene) => {
    // the shelves restock when an item expires or a purchase limit runs out: the store says so, asks for the store
    // again and goes to the tab shown (its scroll back at the top), as the game's store does
    const restock = new Restock();
    let restocking = false;
    const restockShelves = (sc: StoreScene) => {
      restocking = true;
      refuse(session.assets, view, session.loc.t(RESTOCK_ALERT), "default");
      const state = storeState(session);
      state.expire();
      void state
        .get(LIGHT_SCRIM_AT_ONCE)
        .then((s) => {
          if (disposed) return;
          sc.store = s;
          restock.restocked();
          return rebind(sc, true);
        })
        .catch(failed)
        .finally(() => (restocking = false));
    };
    // timers and cooldowns count down
    tickTimer = window.setInterval(() => {
      stamps?.tick(now());
      if (view.scene && !restocking && restock.due(view.scene.store, now())) return restockShelves(view.scene);
      if (onExchange()) return exchange?.tick();
      if (view.scene && views.some((v) => v.cooldown !== null || v.expiry !== null)) void rebind(view.scene, false);
    }, 1000);
    void loadStamps(scene);
    // the store is ready once its tab's items are bound and drawn; an item to buy then is bought
    return rebind(scene, true)
      .then(() => {
        const item =
          options.purchase !== undefined
            ? scene.store.tabs.flatMap((t) => t.items).find((i) => i.id === options.purchase)
            : options.purchaseFirstOn !== undefined
              ? scene.store.tabs.find((t) => t.id === options.purchaseFirstOn)?.items[0]
              : undefined;
        if (options.giftTo !== undefined && !disposed) return giftTo(scene, item, options.giftTo);
        if (item && !disposed) return buy(scene, itemView(item, scene.gd, session.loc, held(scene), now()));
      })
      .catch(failed);
  });
  view.onPointer({
    press(x, y) {
      rowScroll = rowAt(x, y);
      if (rowScroll) view.invalidate(); // measured on the next draw
    },
    drag: (dy, dx) => {
      if (rowScroll) {
        if (rowScroll.scroll.byPixels(rowScroll.horizontal ? -dx : -dy)) view.invalidate();
        return;
      }
      scrollBy(-dy);
    },
    wheel: (dy) => scrollBy(dy),
    tap(x, y) {
      const scene = view.scene;
      if (!scene || buying) return;
      if (secondary.tap(x, y)) return publish();
      if (details.tap(x, y)) return;
      // the stamp panel takes a tap its graphics take (the topmost under it), whether or not a button of it is there
      const top = stamps?.shown ? view.raycastAt(x, y) : null;
      if (stamps && top && scene.trees[top.tree] === stamps.tree) {
        stamps.tap(view.hitsIn(top.tree, x, y));
        return publish();
      }
      if (onExchange() && exchange?.tap(x, y)) return publish();
      const [items, tabs, hud] = scene.trees;
      const onHud = view.hitsIn(2, x, y);
      if (onHud.includes(hud.root.find(HUD_BACK))) return nav.back();
      if (onHud.includes(hud.root.find(HUD_HOME))) return nav.home();
      const goTo = (tab: StoreTab) => {
        asked = tab;
        confirming = null;
        void rebind(scene, true).catch(failed);
      };
      const onTabs = view.hitsIn(1, x, y);
      const t = tabs.root.find(TABS.content).children.findIndex((c) => within(c, onTabs));
      if (t >= 0) {
        if (t !== selected) goTo(shown[t]!.tab);
        return;
      }
      const onItems = view.hitsIn(0, x, y);
      if (group) {
        const row = items.root.find(`${(group.kind === "special" ? GROUP.special : GROUP.surge).pages}/Viewport/Content`);
        const p = row.children.findIndex((c) => within(c, onItems));
        if (p >= 0) {
          if (p !== group.page) goTo(group.pageTabs[p]!.tab);
          return;
        }
      }
      const path = listPath();
      if (!path) return;
      const large = largeCard(items);
      if (large && group?.large && largeItem && within(large, onItems)) return tapItem(scene, large, group.large, largeItem, onItems);
      const widgets = items.root.find(itemsContent(path)).children.filter((w) => w !== large);
      const i = widgets.findIndex((w) => within(w, onItems));
      if (i >= 0 && views[i] && listed[i]) tapItem(scene, widgets[i]!, views[i]!, listed[i]!, onItems);
    },
  });
  return {
    el: view.el,
    dispose() {
      disposed = true;
      clearTimeout(confirmTimer);
      clearInterval(tickTimer);
      stopStore();
      stopPlayer();
      stopHeaderTaps();
      exchange?.dispose();
      stamps?.dispose();
      stopPulses();
      view.dispose();
      delete window.__arcaneStore;
    },
  };
}

/** Opens the store on the exchange a feature's EXCHANGE button names (or `id`, a raid's own exchange, when it has one). */
export function openExchange(nav: Nav, place: Parameters<typeof shipmentIdFor>[1], id = 0n): void {
  void nav.session
    .gamedata("constants")
    .then((gd) => {
      const shipment = id || shipmentIdFor(gd, place);
      nav.push((n) => storeScreen(n, { shipment }));
    })
    .catch((e: unknown) => nav.log(e));
}
