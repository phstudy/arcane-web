// What the exchange tab shows, bound onto its views: the exchange view (ui_view_shipmentview: the exchanges' tab strip,
// the selected exchange's offers in a grid, its footer with the refresh and the time to the next rotation, BUY ALL and
// its confirmation) and the buy popup an offer opens (ui_view_inventoryitembuyview: the item, how many the purchase
// gives and the player owns, its description and the price). Paths start below each prefab's root and were read from
// the v29 prefabs.
import type { Loc } from "../content/loc";
import { formatTimeLeft } from "../ui/time-format";
import { setActive, setText, textOf, type ImageRef, type UiNode, type UiTree } from "../ui/tree";
import { setTexture } from "./bind";
import { setInteractable } from "./button-state";
import type { ExchangeView, OfferView } from "./exchange-data";

export const EXCHANGE_VIEW = "ui_view_shipmentview";
export const BUY_VIEW = "ui_view_inventoryitembuyview";

const O = "Overlay Canvas";
export const EXCHANGE = {
  tabs: `${O}/Scroll View Tabs/Viewport/Tabs`,
  limited: `${O}/Limited Time Container`,
  limitedTime: `${O}/Limited Time Container/Prefix/Limited Time`,
  scroll: `${O}/Scroll View Canvas/Scroll View`,
  viewport: `${O}/Scroll View Canvas/Scroll View/Mask`,
  content: `${O}/Scroll View Canvas/Scroll View/Mask/Viewport/Content`,
  footer: `${O}/Footer`,
  refresh: `${O}/Footer/ShipmentRefreshButton`,
  refreshLabel: `${O}/Footer/ShipmentRefreshButton/Text`,
  refreshCost: `${O}/Footer/ShipmentRefreshButton/Cost Text`,
  refreshIcon: `${O}/Footer/ShipmentRefreshButton/Cost Text/Cost Image`,
  reset: `${O}/Footer/Reset Timer Label`,
  support: `${O}/Footer/ClubSupportRequestButton`,
  supportTimer: `${O}/Footer/ClubSupportRequestButton/Timer Container`,
  supportRequest: `${O}/Footer/ClubSupportRequestButton/Request Button`,
  supportClaim: `${O}/Footer/ClubSupportRequestButton/Claim Button`,
  footerNoRefresh: `${O}/Footer No Refresh`,
  resetNoRefresh: `${O}/Footer No Refresh/Reset Timer No Refresh Label`,
  buyAll: `${O}/BuyAllButton`,
  buyAllLabel: `${O}/BuyAllButton/Text`,
  buyAllCost: `${O}/BuyAllButton/Buy All Text`,
  buyAllIcon: `${O}/BuyAllButton/Buy All Text/Cost Image`,
  buyAllVip: `${O}/BuyAllButton/Vip Image`,
  confirm: `${O}/Buy All Confirmation`,
  confirmScrim: `${O}/Buy All Confirmation/Scrim`,
  confirmWindow: `${O}/Buy All Confirmation/Background`,
  confirmCost: `${O}/Buy All Confirmation/Background/Cost Archetype`,
  confirmCancel: `${O}/Buy All Confirmation/Background/Buttons/NegativeButton`,
  confirmBuy: `${O}/Buy All Confirmation/Background/Buttons/StandardButton`,
  ping: `${O}/Ping`,
  celebrate: `${O}/vfx_ui_celebrate_buy_02`,
} as const;

/** below each offer card */
export const OFFER = {
  name: "Item Label",
  single: "Single Item Container",
  count: "Single Item Container/Item Count",
  image: "Single Item Container/Item Image",
  gear: "Single Item Container/CanUseGearIndicator",
  exclusive: "Single Item Container/Exclusive Container",
  owned: "Single Item Container/Owned Count Label",
  pack: "Store Item Container",
  packImage: "Store Item Container/Store Item Image",
  priceTag: "Price Tag",
  cost: "Cost Text",
  costIcon: "Cost Image",
  sale: "Sale",
  purchased: "Purchased Container",
  locked: "Locked Container",
  maxed: "MaxedContainer",
} as const;

/** below each tab of the strip */
const TAB = { icon: "Icon", glow: "glow" } as const;

const W = `${O}/Window`;
export const BUY = {
  scrim: `${O}/Scrim`,
  window: W,
  close: `${W}/Close Button`,
  name: `${W}/Item Name`,
  icon: `${W}/Item Icon`,
  count: `${W}/Item Count Label`,
  owned: `${W}/Owned Count Label`,
  description: `${W}/Description`,
  buy: `${W}/Buy Button`,
  cost: `${W}/Buy Button/Cost Text`,
  costIcon: `${W}/Buy Button/Cost Text/Cost Image`,
  gear: `${W}/CanUseGearIndicator`,
  hud: `${O}/HudItemComponent`,
  hudIcon: `${O}/HudItemComponent/Icon`,
  hudLabel: `${O}/HudItemComponent/Label`,
  hudPlus: `${O}/HudItemComponent/PlusButton`,
  hudBonus: `${O}/HudItemComponent/Bonus Indicator`,
  usedBy: `${O}/Unit Gear Used By Widget`,
} as const;

/** the offer card archetype: the grid's first card, taken out once */
const archetypes = new WeakMap<UiTree, UiNode>();
function offerArchetype(view: UiTree): UiNode {
  let a = archetypes.get(view);
  if (!a) {
    const content = view.root.find(EXCHANGE.content);
    a = content.children[0]!;
    content.children = [];
    archetypes.set(view, a);
  }
  return a;
}

/** a tab (or a card) the original marks selected by its glow */
function bindTabs(view: UiTree, v: ExchangeView, icons: ReadonlyMap<string, ImageRef>): void {
  view.root.find(EXCHANGE.tabs).children.forEach((tab, i) => {
    const t = v.tabs[i];
    setActive(tab, !!t);
    if (!t) return;
    setTexture(tab.find(TAB.icon), icons.get(t.icon));
    setActive(tab.find(TAB.glow), i === v.selected);
    // the tab's own colours: selected lighter
    const colors = tab.components.find((c) => c.type === "Tab")?.colorRefs ?? {};
    const color = colors[i === v.selected ? "_selectedColor" : "_unselectedColor"];
    const bg = tab.component("Image");
    if (bg && color) bg.color = [...color];
    // each tab holds its own lock icon ("Lock", "Lock (1)", …)
    const lock = tab.children.find((c) => c.name.startsWith("Lock"));
    if (lock) setActive(lock, t.locked);
  });
}

function bindOffer(card: UiNode, o: OfferView, icons: ReadonlyMap<string, ImageRef>): void {
  setText(card.find(OFFER.name), o.name);
  setActive(card.find(OFFER.single), o.itemId !== 0);
  setActive(card.find(OFFER.pack), o.itemId === 0 && o.packImage !== "");
  if (o.itemId) {
    setText(card.find(OFFER.count), o.count);
    setActive(card.find(OFFER.image), setTexture(card.find(OFFER.image), icons.get(o.icon)));
    setActive(card.find(OFFER.exclusive), o.exclusive);
    setActive(card.find(OFFER.gear), false); // gear an owned unit can use: not evaluated for exchange offers
    setText(card.find(OFFER.owned), o.owned ?? "");
  } else setActive(card.find(OFFER.packImage), setTexture(card.find(OFFER.packImage), icons.get(o.packImage)));
  setActive(card.find(OFFER.sale), o.sale);
  setActive(card.find(OFFER.purchased), o.purchased);
  setActive(card.find(OFFER.cost), !o.purchased);
  setActive(card.find(OFFER.costIcon), !o.purchased && setTexture(card.find(OFFER.costIcon), icons.get(o.costIcon)));
  if (!o.purchased) setText(card.find(OFFER.cost), o.cost);
  setActive(card.find(OFFER.locked), o.locked);
  setActive(card.find(OFFER.maxed), o.maxed);
  setInteractable(card, !o.purchased && !o.maxed);
}

/** the BUY ALL button for a VIP player: the offers not bought yet (locked ones too), each currency's total */
export function buyAllTotals(v: ExchangeView): { costId: number; total: bigint; icon: string }[] {
  const out: { costId: number; total: bigint; icon: string }[] = [];
  for (const o of v.offers) {
    if (o.purchased) continue;
    const n = BigInt(o.cost.replace(/,/g, ""));
    const at = out.find((x) => x.costId === o.costId);
    if (at) at.total += n;
    else out.push({ costId: o.costId, total: n, icon: o.costIcon });
  }
  return out;
}

export function applyExchangeBindings(view: UiTree, v: ExchangeView, now: number, icons: ReadonlyMap<string, ImageRef>, loc: Pick<Loc, "t">): void {
  const root = view.root;
  bindTabs(view, v, icons);
  setActive(root.find(EXCHANGE.limited), v.closes !== null);
  const proto = offerArchetype(view);
  root.find(EXCHANGE.content).children = v.offers.map((o) => {
    const card = proto.clone();
    setActive(card, true);
    bindOffer(card, o, icons);
    return card;
  });
  setActive(root.find(EXCHANGE.footer), v.refreshable);
  setActive(root.find(EXCHANGE.footerNoRefresh), !v.refreshable);
  setText(root.find(EXCHANGE.refreshCost), v.refresh.count);
  setTexture(root.find(EXCHANGE.refreshIcon), icons.get(v.refresh.icon));
  // club support: no request made yet, REQUEST shows (the request itself is a club feature)
  setActive(root.find(EXCHANGE.supportRequest), true);
  for (const b of [EXCHANGE.supportRequest, EXCHANGE.supportClaim]) setText(root.find(`${b}/Text`), loc.t("CLUB_SUPPORT_REQUEST_BTN_SHIPMENT_REFRESH_REQUEST"));
  setActive(root.find(EXCHANGE.supportClaim), false);
  setActive(root.find(EXCHANGE.supportTimer), false);
  setActive(root.find(EXCHANGE.buyAll), v.buyAll.shown);
  setActive(root.find(EXCHANGE.buyAllVip), v.buyAll.shown);
  if (v.buyAll.vip) {
    // the total shows only when every offer left costs the same currency (with several the button shows no cost)
    const totals = buyAllTotals(v);
    const first = totals[0];
    setText(root.find(EXCHANGE.buyAllLabel), loc.t(first ? "SHIPMENT_BUY_ALL_BUTTON_TEXT" : "SHIPMENT_BUY_ALL_ALREADY_PURCHASED"));
    setActive(root.find(EXCHANGE.buyAllCost), totals.length === 1);
    if (first && totals.length === 1) {
      setText(root.find(EXCHANGE.buyAllCost), first.total.toLocaleString("en-US"));
      setTexture(root.find(EXCHANGE.buyAllIcon), icons.get(first.icon));
    }
    setInteractable(root.find(EXCHANGE.buyAll), !!first);
  } else {
    setText(root.find(EXCHANGE.buyAllLabel), loc.t("SHIPMENT_BUY_ALL_UPSELL"));
    setActive(root.find(EXCHANGE.buyAllCost), false);
    setInteractable(root.find(EXCHANGE.buyAll), true);
  }
  for (const p of [EXCHANGE.confirm, EXCHANGE.ping, EXCHANGE.celebrate]) setActive(root.find(p), false);
  setExchangeTimers(view, v, now, loc);
}

/** the countdowns: to the next rotation, and to the end of an exchange open for a while */
export function setExchangeTimers(view: UiTree, v: Pick<ExchangeView, "resets" | "closes">, now: number, loc: Pick<Loc, "t">): void {
  const root = view.root;
  const reset = v.resets > now ? formatTimeLeft(v.resets - now, loc) : loc.t("SHIPMENT_REFRESH_TIMER_RESET_NOW");
  setText(root.find(EXCHANGE.reset), reset);
  setText(root.find(EXCHANGE.resetNoRefresh), reset);
  if (v.closes !== null) setText(root.find(EXCHANGE.limitedTime), formatTimeLeft(Math.max(0, v.closes - now), loc));
}

/** BUY ALL's confirmation: the totals per currency, PURCHASE and CANCEL */
export function showBuyAllConfirm(view: UiTree, totals: ReturnType<typeof buyAllTotals>, icons: ReadonlyMap<string, ImageRef>, shown: boolean): void {
  const root = view.root;
  setActive(root.find(EXCHANGE.confirm), shown);
  if (!shown) return;
  const window = root.find(EXCHANGE.confirmWindow);
  const proto = window.children.find((c) => c.name === "Cost Archetype") ?? root.find(EXCHANGE.confirmCost);
  const rest = window.children.filter((c) => c.name !== "Cost Archetype" && !c.name.startsWith("Cost #"));
  const costs = totals.map((t, i) => {
    const c = proto.clone();
    c.name = i === 0 ? "Cost Archetype" : `Cost #${i}`;
    setActive(c, true);
    setText(c.find("Label"), t.total.toLocaleString("en-US"));
    setTexture(c.find("Label/Cost Image"), icons.get(t.icon));
    return c;
  });
  // the window lists: the text, the costs, the buttons
  window.children = [rest[0]!, ...costs, ...rest.slice(1)];
}

/** the buy popup's data */
export interface BuyPopupView {
  name: string;
  icon: string;
  description: string;
  count: string;
  owned: string;
  cost: string;
  costIcon: string;
  /** what the player holds of the cost item (the popup's header counter) */
  held: string;
}

export function applyBuyBindings(view: UiTree, b: BuyPopupView, icons: ReadonlyMap<string, ImageRef>): void {
  const root = view.root;
  setText(root.find(BUY.name), b.name);
  setTexture(root.find(BUY.icon), icons.get(b.icon));
  setText(root.find(BUY.description), b.description);
  setText(root.find(BUY.count), b.count);
  setText(root.find(BUY.owned), b.owned);
  setText(root.find(BUY.cost), b.cost);
  setTexture(root.find(BUY.costIcon), icons.get(b.costIcon));
  setActive(root.find(BUY.gear), false);
  setActive(root.find(BUY.usedBy), false); // gear only
  setTexture(root.find(BUY.hudIcon), icons.get(b.costIcon));
  setText(root.find(BUY.hudLabel), b.held);
  for (const p of [BUY.hudPlus, BUY.hudBonus]) setActive(root.find(p), false);
}

/** What the exchange shows: read back for tests and the end-to-end hook. */
export function exchangeTexts(view: UiTree): {
  tabs: { shown: boolean; locked: boolean; selected: boolean }[];
  offers: { name: string; count: string; owned: string; cost: string; purchased: boolean; locked: boolean; sale: boolean }[];
  reset: string;
  refresh: string | null;
  buyAll: string | null;
} {
  const root = view.root;
  const footer = root.find(EXCHANGE.footer).active;
  return {
    tabs: root.find(EXCHANGE.tabs).children.map((t) => ({
      shown: t.active,
      locked: t.children.find((c) => c.name.startsWith("Lock"))?.active ?? false,
      selected: t.find(TAB.glow).active,
    })),
    offers: root.find(EXCHANGE.content).children.map((c) => ({
      name: textOf(c.find(OFFER.name)),
      count: c.find(OFFER.single).active ? textOf(c.find(OFFER.count)) : "",
      owned: c.find(OFFER.single).active ? textOf(c.find(OFFER.owned)) : "",
      cost: c.find(OFFER.cost).active ? textOf(c.find(OFFER.cost)) : "",
      purchased: c.find(OFFER.purchased).active,
      locked: c.find(OFFER.locked).active,
      sale: c.find(OFFER.sale).active,
    })),
    reset: textOf(root.find(footer ? EXCHANGE.reset : EXCHANGE.resetNoRefresh)),
    refresh: footer ? textOf(root.find(EXCHANGE.refreshCost)) : null,
    buyAll: root.find(EXCHANGE.buyAll).active ? textOf(root.find(EXCHANGE.buyAllLabel)) : null,
  };
}

export function buyPopupTexts(view: UiTree): { name: string; count: string; owned: string; cost: string } {
  const root = view.root;
  return { name: textOf(root.find(BUY.name)), count: textOf(root.find(BUY.count)), owned: textOf(root.find(BUY.owned)), cost: textOf(root.find(BUY.cost)) };
}
