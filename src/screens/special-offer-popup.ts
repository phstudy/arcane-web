// The special offer popup (ui_view_specialofferpopupview), opened by a placement (special-offers.ts): the offer in the
// window of its popup size, the large special offer window for a special offer page's size (its special offer
// texts and picture), the medium one for the medium size; another size shows no window. The offer's widget is the
// store's (texts, picture, contents, limit, timer, its buy button). Its buy button buys it in the store (the store opens
// and buys it, then its pack opening), after CONFIRM for a price, refused while it cools down; its info opens its details
// over the popup (whose buy button buys it the same way), but a VIP card and a progression bundle open the store on
// their store item instead; a locked offer and a gift pack take no tap here. The close button or a tap outside close it;
// closing counts it as shown. Paths start below the view's root and were read from the v29 prefab.
import type { Screen } from "../app";
import type { Gamedata } from "../content/gamedata";
import { StoreItemSize, type Player, type StoreItem } from "../gen/serverproto_pb";
import { tappedOutside, within } from "../ui/hit";
import { setActive, type ImageRef, type UiNode, type UiTree } from "../ui/tree";
import { locateIcons } from "./bind";
import { popupView, type Nav } from "./nav";
import { refuse } from "./refusal";
import { vipStoreItem } from "./saved-squads";
import { offerShown, readOfferPrefs, writeOfferPrefs } from "./special-offers";
import { storeScreen } from "./store";
import { bindItemWidget, buyButtonsOf, confirmWaitMs, itemIcons, WIDGET } from "./store-bindings";
import { COOLDOWN_ALERT, itemView, pressOf, soldOut, type ItemView } from "./store-data";
import { StoreDetailsPopup } from "./store-details";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";
import { serverNow } from "../net/server-clock";

declare global {
  interface Window {
    /** the special offer popup, on pages opened with ?e2e: the window shown and the offer's name */
    __arcaneSpecialOffer?: { window: "special" | "medium" | null; name: string; details: boolean; cost: { itemId: number; count: number } | null };
  }
}

export const SPECIAL_OFFER_VIEW = "ui_view_specialofferpopupview";
const O = "Overlay Canvas";
export const SPECIAL_OFFER = {
  scrim: `${O}/Scrim`,
  special: `${O}/SpecialOffer`,
  specialWidget: `${O}/SpecialOffer/StoreItemWidget_SpecialOffer`,
  specialClose: `${O}/SpecialOffer/Close Button`,
  medium: `${O}/Medium`,
  mediumWidget: `${O}/Medium/Container/StoreItemWidget_Medium`,
  mediumClose: `${O}/Medium/Container/Close Button`,
} as const;
/** the button of the large widget's name, which opens the details like its info icon */
const NAME_BUTTON = "PackNameContainer";

const BUY_BUTTONS = new Set<string>([WIDGET.cost, WIDGET.free, WIDGET.ad]);
/** store pack types whose info opens the store instead of the details: the VIP card, a progression bundle */
const VIP_CARD = 4;
const PROGRESSION_BUNDLE = 9;

/** The window an offer shows in: the large one for the special offer page sizes, the medium one for the medium size. */
export function offerWindow(item: Pick<StoreItem, "popupItemSize">): "special" | "medium" | null {
  if (item.popupItemSize === StoreItemSize.SPECIAL_OFFER_STORE_ITEM_SIZE || item.popupItemSize === StoreItemSize.HYPER_DRIVE) return "special";
  if (item.popupItemSize === StoreItemSize.MEDIUM_STORE_ITEM_SIZE) return "medium";
  return null;
}

/** What the offer's info does: its details, or the store on a store item. */
export function offerInfo(item: Pick<StoreItem, "id" | "storePackType">, gd: Gamedata): { kind: "details" } | { kind: "store"; item: bigint } {
  if (item.storePackType === VIP_CARD) return { kind: "store", item: vipStoreItem(gd) };
  if (item.storePackType === PROGRESSION_BUNDLE) return { kind: "store", item: item.id };
  return { kind: "details" };
}

/** What a tap on the popup's offer does (`on`: the nodes hit). */
export function offerTap(view: UiTree, widget: UiNode, on: readonly UiNode[]): "close" | "info" | "buy" | null {
  const root = view.root;
  const window = root.find(SPECIAL_OFFER.special).active ? root.find(SPECIAL_OFFER.special) : root.find(SPECIAL_OFFER.medium);
  if (on.includes(root.find(SPECIAL_OFFER.specialClose)) || on.includes(root.find(SPECIAL_OFFER.mediumClose))) return "close";
  const buttons = buyButtonsOf(widget);
  if (buttons?.children.some((b) => b.active && BUY_BUTTONS.has(b.name) && within(b, on))) return "buy";
  const name = widget.children.find((c) => c.name === NAME_BUTTON);
  const info = widget.children.find((c) => c.name === WIDGET.info);
  if ((name && within(name, on)) || (info?.active && within(info, on))) return "info";
  if (tappedOutside(on, root.find(SPECIAL_OFFER.scrim), window)) return "close";
  return null;
}

interface OfferScene extends Scene {
  view: UiTree;
  gd: Gamedata;
  player: Player;
  icons: Map<string, ImageRef>;
  vfx: Map<string, UiTree | null>;
  item: ItemView;
}

/** The popup of special offer `offer`. */
export const specialOfferPopup = (offer: StoreItem) =>
  popupView((nav: Nav): Screen => {
    const session = nav.session;
    const view = new ViewCanvas<OfferScene>("special-offer", "special offer", true);
    const shownAs = offerWindow(offer);
    const now = serverNow;
    let confirming = false;
    let confirmTimer = 0;
    let closed = false;

    const widgetOf = (tree: UiTree) => tree.root.find(shownAs === "medium" ? SPECIAL_OFFER.mediumWidget : SPECIAL_OFFER.specialWidget);
    const publish = (scene: OfferScene) => {
      if (exposeForTests()) window.__arcaneSpecialOffer = { window: shownAs, name: scene.item.name, details: details.open, cost: offer.cost ? { itemId: Number(offer.cost.itemId), count: Number(offer.cost.count) } : null };
    };
    const bind = (scene: OfferScene) => {
      const root = scene.view.root;
      setActive(root.find(SPECIAL_OFFER.special), shownAs === "special");
      setActive(root.find(SPECIAL_OFFER.medium), shownAs === "medium");
      if (shownAs) bindItemWidget(widgetOf(scene.view), scene.item, { confirming, now: now() }, scene.icons, session.loc, scene.vfx);
      publish(scene);
      view.invalidate();
    };
    /** the popup closes and counts as shown (once) */
    const close = () => {
      if (closed) return;
      closed = true;
      void session.player().then((p) => {
        const account = String(p.id);
        const prefs = readOfferPrefs(account);
        offerShown(session.specialOffers, prefs, offer, now());
        writeOfferPrefs(account, prefs);
      }, nav.log.bind(nav));
    };
    const toStore = (options: Parameters<typeof storeScreen>[1]) => {
      close();
      nav.back();
      nav.push((n) => storeScreen(n, options));
    };
    const details = new StoreDetailsPopup(session, {
      get scene() {
        return view.scene;
      },
      invalidate: () => {
        view.invalidate();
        if (view.scene) publish(view.scene);
      },
      hitsIn: (i, x, y) => view.hitsIn(i, x, y),
      refuse: (text) => refuse(session.assets, view, text),
      buy: (v) => toStore({ purchase: v.id }),
      now,
    });

    view.run(
      async () => {
        const [tree, gd, player] = await Promise.all([session.assets.prefab(SPECIAL_OFFER_VIEW), session.gamedata("inventoryItem", "vipPerks"), session.player()]);
        const held = (id: bigint) => player.itemInventory.filter((i) => i.id === id).reduce((n, i) => n + i.count, 0n);
        const item = itemView(offer, gd, session.loc, held, now(), shownAs === "special");
        const icons = await locateIcons(session.assets, itemIcons([item]));
        const vfx = new Map<string, UiTree | null>();
        if (item.vfx.includes("/")) {
          const cut = item.vfx.indexOf("/");
          vfx.set(item.vfx, await session.assets.prefab(item.vfx.slice(0, cut), item.vfx.slice(cut + 1)).catch(() => null));
        }
        const scene: OfferScene = { trees: [tree], view: tree, images: new Map(), gd, player, icons, vfx, item };
        bind(scene);
        scene.images = await sceneImages(session.assets, [tree]);
        return scene;
      },
      "the special offer",
      (e) => nav.log(e),
      (scene) => bind(scene),
    );
    const tick = window.setInterval(() => {
      if (view.scene && (view.scene.item.cooldown !== null || view.scene.item.expiry !== null)) bind(view.scene);
    }, 1000);

    view.onPointer({
      drag: (dy) => void details.scrollBy(-dy),
      wheel: (dy) => void details.scrollBy(dy),
      tap(x, y) {
        const scene = view.scene;
        if (!scene) return;
        if (details.tap(x, y)) return publish(scene);
        const t = shownAs ? offerTap(scene.view, widgetOf(scene.view), view.hitsIn(0, x, y)) : tappedOutside(view.hitsIn(0, x, y), scene.view.root.find(SPECIAL_OFFER.scrim)) ? "close" : null;
        if (t === "close") {
          close();
          return nav.back();
        }
        const v = scene.item;
        if (v.locked || (t === "buy" && v.friendGift)) return;
        // a progression bundle's buy, and an offer that asks for its details first, act as its info
        const info = t === "info" || (t === "buy" && (offer.storePackType === PROGRESSION_BUNDLE || v.suppressConfirm));
        if (info) {
          const what = offerInfo(offer, scene.gd);
          return what.kind === "store" ? toStore({ item: what.item }) : void details.show(v).catch((e: unknown) => nav.log(e));
        }
        if (t !== "buy") return;
        const press = pressOf(v, soldOut(offer), confirming);
        if (press === "ignore") return;
        if (press === "cooldown") return refuse(session.assets, view, session.loc.t(COOLDOWN_ALERT));
        if (press === "confirm") {
          confirming = true;
          clearTimeout(confirmTimer);
          confirmTimer = window.setTimeout(() => {
            confirming = false;
            if (view.scene) bind(view.scene);
          }, confirmWaitMs(scene.view.root));
          return bind(scene);
        }
        toStore({ purchase: v.id });
      },
    });
    return {
      el: view.el,
      dispose() {
        close();
        clearTimeout(confirmTimer);
        clearInterval(tick);
        details.close();
        view.dispose();
        delete window.__arcaneSpecialOffer;
      },
    };
  });
