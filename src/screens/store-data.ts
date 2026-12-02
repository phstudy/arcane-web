// What the store shows, from the server's store response: the tabs of the tab column in order (hidden, empty and
// grouped tabs left out, expired items dropped), each item as its widget shows it (texts, image, content previews,
// purchase limit line, the one buy button that applies, its cooldown). Times are the server's epoch seconds.
import type { Gamedata } from "../content/gamedata";
import type { Loc } from "../content/loc";
import { create } from "@bufbuild/protobuf";
import { PurchaseLimitGranularity, StoreItemSize, StoreTabSchema, type StoreItem, type StoreResponse, type StoreTab } from "../gen/serverproto_pb";
import { abbreviated } from "../ui/number-format";
import { GEMS, GOLD } from "./home-bindings";
import { rangeText } from "./reward-items";

/** item sizes the tab column never lists: special offers, magic leap and hyperdrive pages are reached their own way */
const GROUPED = new Set<StoreItemSize>([StoreItemSize.SPECIAL_OFFER_STORE_ITEM_SIZE, StoreItemSize.MAGIC_LEAP, StoreItemSize.HYPER_DRIVE]);

/**
 * A limit end the server means as "no limit": its 64 bits read as a signed number are the first day of year 1, long
 * past. Any limit end is compared as a signed 64-bit count of seconds.
 */
export const secondsOf = (ts: bigint): number => Number(BigInt.asIntN(64, ts));

/** When the item can be bought again, while that is still ahead (more than a second away); null: buyable now. */
export function cooldownEnd(item: StoreItem, now: number): number | null {
  const end = item.purchaseLimits ? secondsOf(item.purchaseLimits.limitElapsedTimestamp) : 0;
  return end - now > 1 ? end : null;
}

/** an item whose expiry passed is gone from the store */
const live = (item: StoreItem, now: number) => item.expiry === 0n || secondsOf(item.expiry) > now;

/** A tab's items still sold (expired ones dropped). */
export const liveItems = (tab: StoreTab, now: number): StoreItem[] => tab.items.filter((i) => live(i, now));

export interface ShownTab {
  tab: StoreTab;
  items: StoreItem[];
}

/** the tabs holding items not expired, in their sort order (stable) */
function liveTabs(res: StoreResponse, now: number): ShownTab[] {
  return res.tabs
    .map((tab) => ({ tab, items: tab.items.filter((i) => live(i, now)) }))
    .filter(({ items }) => items.length > 0)
    .sort((a, b) => (a.tab.sortOrder < b.tab.sortOrder ? -1 : a.tab.sortOrder > b.tab.sortOrder ? 1 : 0));
}

/** the two groups of pages a store tab stands for: the special offers (and magic leap bundles), and Sorcery Surge */
export type PageGroup = "special" | "surge";
const PAGE_SIZES: Record<PageGroup, readonly StoreItemSize[]> = {
  special: [StoreItemSize.SPECIAL_OFFER_STORE_ITEM_SIZE, StoreItemSize.MAGIC_LEAP],
  surge: [StoreItemSize.HYPER_DRIVE],
};

/**
 * A group's pages (the row of page tabs above its cards), in sort order: its tabs holding items not expired, not hidden
 * unless one of `targets` (the tab a link opened).
 */
export function groupPages(res: StoreResponse, now: number, group: PageGroup, targets: readonly bigint[] = []): ShownTab[] {
  return liveTabs(res, now).filter(({ tab }) => PAGE_SIZES[group].includes(tab.itemSize) && (!tab.hidden || targets.includes(tab.id)));
}

/**
 * The tabs of the tab column, in their sort order (stable): not hidden, holding items not expired, not a page of a
 * group (special offers, magic leap, Sorcery Surge pages: reached through their group's tab), the Sorcery Surge tab
 * only while it has a page, and the exchange tab only while `exchange` (its feature is unlocked and wired). A store
 * opened on given tabs (`only`: a showdown's store) shows those tabs alone, hidden or not.
 */
export function shownTabs(res: StoreResponse, now: number, exchange = false, only?: readonly bigint[]): ShownTab[] {
  const surge = groupPages(res, now, "surge").length > 0;
  return liveTabs(res, now).filter(
    ({ tab }) =>
      (only ? only.includes(tab.id) : !tab.hidden) &&
      !GROUPED.has(tab.itemSize) &&
      (exchange || tab.itemSize !== StoreItemSize.SHIPMENT_STORE_ITEM_SIZE) &&
      (surge || tab.itemSize !== StoreItemSize.HYPER_DRIVE_GROUP),
  );
}

/** what the store shows for a tab asked for (a column tab, a page tab, a link's tab) */
export interface StorePage {
  /** the tab shown: the one asked for, or for a page its group's tab (none in the store: a tab of the group's size alone) */
  shown: StoreTab;
  /** the group whose pages show, and the page to select (null: keep the one selected before) */
  group: { kind: PageGroup; page: number | null } | null;
}

/**
 * Where a tab asked for leads: a special offer page to the special offers' group tab, a Sorcery Surge page to the
 * Sorcery Surge tab, each with that page selected; a magic leap page stays itself, with its page selected among the
 * special offer pages; the group tabs themselves show their pages, the selected page kept; any other tab itself.
 */
export function storePageOf(res: StoreResponse, now: number, asked: StoreTab, targets: readonly bigint[] = []): StorePage {
  const groupTab = (size: StoreItemSize) => res.tabs.find((t) => t.itemSize === size) ?? create(StoreTabSchema, { itemSize: size });
  const indexIn = (group: PageGroup) => {
    const i = groupPages(res, now, group, targets).findIndex((p) => p.tab.id === asked.id);
    return i >= 0 ? i : null;
  };
  switch (asked.itemSize) {
    case StoreItemSize.SPECIAL_OFFER_STORE_ITEM_SIZE:
      return { shown: groupTab(StoreItemSize.SPECIAL_OFFER_GROUP_STORE_ITEM_SIZE), group: { kind: "special", page: indexIn("special") } };
    case StoreItemSize.MAGIC_LEAP:
      return { shown: asked, group: { kind: "special", page: indexIn("special") } };
    case StoreItemSize.SPECIAL_OFFER_GROUP_STORE_ITEM_SIZE:
      return { shown: asked, group: { kind: "special", page: null } };
    case StoreItemSize.HYPER_DRIVE:
      return { shown: groupTab(StoreItemSize.HYPER_DRIVE_GROUP), group: { kind: "surge", page: indexIn("surge") } };
    case StoreItemSize.HYPER_DRIVE_GROUP:
      return { shown: asked, group: { kind: "surge", page: null } };
    default:
      return { shown: asked, group: null };
  }
}

/**
 * The cards a group page lists, and the one it shows large above them. The special offer group shows its page's first
 * item large when that item is a special offer (not on a magic leap page) and lists the rest; a magic leap page shown
 * as itself lists its items, one fewer when its first is a special offer, as the original counts them; Sorcery Surge
 * lists its page's items.
 */
export function pageCards(shown: StoreItemSize, page: ShownTab | undefined): { large: StoreItem | null; listed: StoreItem[] } {
  if (!page) return { large: null, listed: [] };
  const items = page.items;
  const firstSpecial = items[0]?.isSpecialOffer ?? false;
  if (shown === StoreItemSize.SPECIAL_OFFER_GROUP_STORE_ITEM_SIZE)
    return { large: firstSpecial && page.tab.itemSize !== StoreItemSize.MAGIC_LEAP ? items[0]! : null, listed: items.slice(firstSpecial ? 1 : 0) };
  if (shown === StoreItemSize.MAGIC_LEAP) return { large: null, listed: items.slice(0, items.length - (firstSpecial ? 1 : 0)) };
  return { large: null, listed: items };
}

/** A tab shows FREE while it holds a free item that can be taken now. */
export const tabHasFreeNow = (t: ShownTab, now: number): boolean => t.items.some((i) => i.isFree && cooldownEnd(i, now) === null);

/** the one buy button an item shows */
export type BuyButton =
  /** `short`: the player holds less than the price in an item other than gold or gems (the button shows disabled;
   *  short of gold or gems it stays pressable: the store offers more) */
  | { kind: "cost"; itemId: bigint; count: bigint; short?: true }
  | { kind: "free" }
  | { kind: "ad" }
  | { kind: "none" };

/** The price the item is bought with: its cost, or the first other price the player holds enough for. */
function priceOf(item: StoreItem, held: (itemId: bigint) => bigint) {
  return item.overrideCosts.find((c) => held(c.itemId) >= c.count) ?? item.cost;
}

export function buyButtonOf(item: StoreItem, held: (itemId: bigint) => bigint): BuyButton {
  if (item.iapProductIdAndroid || item.iapProductIdIos) return { kind: "none" }; // nothing to pay real money with
  if (item.revSdkVideoAdType !== 0) return { kind: "ad" };
  if (item.isFree) return { kind: "free" };
  const price = priceOf(item, held);
  if (!price || price.count <= 0n || price.itemId === 0n) return { kind: "none" };
  const short = held(price.itemId) < price.count && price.itemId !== BigInt(GOLD) && price.itemId !== BigInt(GEMS);
  return { kind: "cost", itemId: price.itemId, count: price.count, ...(short ? { short: true as const } : {}) };
}

/** The purchase limit line ("1 / 1 DAILY LIMIT", "3 / 3 AVAILABLE", "OUT OF STOCK"); null: the item shows none. */
export function limitText(item: StoreItem, loc: Pick<Loc, "t">): string | null {
  const data = item.purchaseLimits?.purchaseData ?? [];
  const last = data[data.length - 1];
  if (!last || item.isPurchaseLimitsHidden) return null;
  const available = last.remainingPurchases - last.count;
  if (available < 1) return loc.t("ITEM_AVAILABLE_MSG_OUT_OF_STOCK");
  const key = last.granularity === PurchaseLimitGranularity.DAY_PURCHASE_LIMIT_GRANULARITY ? "ITEM_AVAILABLE_LIMIT_DAILY" : "ITEM_AVAILABLE_LIMIT_LIFETIME";
  return loc.t(key, available, last.remainingPurchases);
}

/** An item the store has used up (out of stock): its button does nothing. */
export function soldOut(item: StoreItem): boolean {
  return (item.purchaseLimits?.purchaseData ?? []).some((d) => d.remainingPurchases - d.count < 1);
}

export interface Preview {
  itemId: bigint;
  /** gamedata icon ("<bundle>/<asset>") */
  icon: string;
  /** the count range the item grants it with: "1 - 3", or "50" */
  range: string;
}

/** The content previews: one per highlighted item the game data knows, its count range from the item's contents. */
export function previewsOf(item: StoreItem, gd: Gamedata): Preview[] {
  const known = gd.byId("inventoryItem");
  return item.highlightedItems.flatMap((id) => {
    const row = known.get(Number(id));
    if (!row) return [];
    const c = item.itemCounts.find((x) => x.itemId === id);
    const range = !c ? "" : rangeText(c.countMin, c.countMax);
    return [{ itemId: id, icon: String(row.icon ?? ""), range }];
  });
}

/** An item as its widget shows it. */
export interface ItemView {
  id: bigint;
  name: string;
  sticker: string;
  subtitle: string;
  /** "<bundle>/<asset>" of the main image; empty: none */
  image: string;
  previews: Preview[];
  limit: string | null;
  button: BuyButton;
  /** the cost button's price as shown ("1,000"); the cost item's icon */
  price: string;
  priceIcon: string;
  /** when the item can be bought again (still ahead); null: now */
  cooldown: number | null;
  /** when the offer ends (still ahead); null: no timer */
  expiry: number | null;
  /** the VIP card's initial / daily / total gems; null: not a VIP card */
  vip: { initial: string; daily: string; total: string } | null;
  locked: boolean;
  /** the item buys on the first tap of its price (no CONFIRM step) */
  suppressConfirm: boolean;
  /** its effect's prefab "<bundle>/<prefab>" (a neon frame, sparkles), drawn over its main image; "" none */
  vfx: string;
  /** a gift pack for a friend: buying it asks who gets it first (friend-gift.ts) */
  friendGift: boolean;
  /** the text key of its bundle description (its title button opens it in the secondary info popup); "" none */
  secondary: string;
  /** an offer wall pack: no info icons */
  offerWall: boolean;
  /** the stamps a purchase of it puts on the stamp card: its badge ("<bundle>/<image>") and count; null: none */
  stamp?: { badge: string; count: number } | null;
}

/** the pack type of an offer wall */
const OFFER_WALL_PACK = 7;

export function itemView(item: StoreItem, gd: Gamedata, loc: Pick<Loc, "t">, held: (itemId: bigint) => bigint, now: number, specialOffer = false): ItemView {
  const text = (key: string) => (key ? loc.t(key) : "");
  const button = buyButtonOf(item, held);
  const icon = button.kind === "cost" ? String(gd.byId("inventoryItem").get(Number(button.itemId))?.icon ?? "") : "";
  const expiry = item.expiry !== 0n && secondsOf(item.expiry) > now ? secondsOf(item.expiry) : null;
  const vip = item.vipData
    ? {
        initial: abbreviated(item.vipData.initialReward?.count ?? 0n),
        daily: abbreviated(item.vipData.dailyReward?.count ?? 0n),
        total: abbreviated(item.vipData.totalReward?.count ?? 0n),
      }
    : null;
  return {
    id: item.id,
    name: text(item.nameKey),
    sticker: text(item.stickerKey),
    subtitle: text(specialOffer && item.subtitleKeySpecialOfferOverride ? item.subtitleKeySpecialOfferOverride : item.subtitleKey),
    image: specialOffer && item.mainImageSpecialOfferOverride ? item.mainImageSpecialOfferOverride : item.mainImage,
    previews: previewsOf(item, gd),
    limit: limitText(item, loc),
    button,
    price: button.kind === "cost" ? abbreviated(button.count) : "",
    priceIcon: icon,
    cooldown: cooldownEnd(item, now),
    expiry,
    vip,
    locked: item.isItemLocked,
    suppressConfirm: item.showDetailsForPurchaseConfirm,
    vfx: specialOffer && item.vfxAssetSpecialOfferOverride ? item.vfxAssetSpecialOfferOverride : item.vfxAsset,
    friendGift: item.isAfriendGift,
    secondary: item.magicLeapDesc,
    offerWall: item.storePackType === OFFER_WALL_PACK,
    stamp: item.stampStoreBadgeAsset ? { badge: item.stampStoreBadgeAsset, count: item.stampTokens } : null,
  };
}


/** What a tap on an item's buy button does. */
export type Press = "ignore" | "cooldown" | "confirm" | "buy";

/** what a tap on a buy button that cools down says (refused) */
export const COOLDOWN_ALERT = "STORE_ALERT_PURCHASE_LIMITED_ON_COOLDOWN";
/** what buying an item the store no longer sells says (refused) */
export const ITEM_EXPIRED_ALERT = "STORE_ITEM_EXPIRED";

/** what the store says while it restocks its shelves */
export const RESTOCK_ALERT = "STORE_RESTOCK_MESSAGE";

/**
 * When the store restocks its shelves (asks for the store again and goes to the tab shown, as the game's store does
 * each tick): an item it holds expired since the last check, or the purchase limit of an item it saw limited has run
 * out. `limited` keeps, per item, whether it was limited when first seen and is updated as limits run out.
 */
export class Restock {
  private readonly limited = new Map<bigint, boolean>();
  private last: number | null = null;

  /** whether the shelves restock at `now` (epoch seconds) */
  due(store: StoreResponse, now: number): boolean {
    const before = this.last ?? now;
    this.last = now;
    let due = false;
    for (const tab of store.tabs)
      for (const item of tab.items) {
        if (item.expiry !== 0n && secondsOf(item.expiry) > before && secondsOf(item.expiry) <= now) due = true;
        if (!item.purchaseLimits) continue;
        const end = secondsOf(item.purchaseLimits.limitElapsedTimestamp);
        if (!this.limited.has(item.id)) this.limited.set(item.id, end > now);
        else if (this.limited.get(item.id) && end <= now) {
          this.limited.set(item.id, false);
          due = true;
        }
      }
    return due;
  }

  /** the shelves were restocked: what is limited is seen afresh */
  restocked(): void {
    this.limited.clear();
  }
}

/**
 * A tap on the buy button: refused while the item cools down (COOLDOWN_ALERT); nothing when it is sold out; a price asks
 * for CONFIRM first (unless the item buys on the first tap) and buys on the tap while it shows; FREE buys; a video item's
 * button buys at once (no video plays: the reward comes as if one had been watched, the purchase without a price).
 */
export function pressOf(v: Pick<ItemView, "button" | "cooldown" | "suppressConfirm">, soldOutNow: boolean, confirming: boolean): Press {
  if (v.cooldown !== null) return "cooldown";
  if (soldOutNow || v.button.kind === "none") return "ignore";
  if (v.button.kind === "cost" && !v.suppressConfirm && !confirming) return "confirm";
  return "buy";
}
