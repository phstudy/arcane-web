// The store item's details popup (ui_view_storeitemdetailsview), opened by a store item's info button: the item's
// title, short description and picture, and what a purchase grants (store_item): one row per drop with its
// probability heading. A drop of one item shows that item with its quantity and how many the player owns; a drop of
// several shows the three likeliest with their chances and "+n MORE!" for the rest; a tapped drop shows every option
// with its chance in the odds grid in place of the picture (tapped again: the picture comes back). A Sorcery Surge
// pack has a second page (its progression: what it completes, its reward multiplier); with more than one page the
// arrows and "1/2" show. The popup's own buy button buys the item (CONFIRM first unless the item buys at once) and
// closes. The close button or a tap outside closes it. Opened for a friend gift pack from a friend's row, it also
// shows who gets the pack: the friend's avatar, level, name and last login, the drops moved below them. Paths start
// below the view's root and were read from the v29 prefab.
import { create } from "@bufbuild/protobuf";
import type { Session } from "../app";
import type { Gamedata } from "../content/gamedata";
import type { Loc } from "../content/loc";
import { StoreItemRequestSchema, StoreItemResponseSchema, type HyperdriveProgressionInfo, type StoreItemGrant, type StoreItemResponse } from "../gen/serverproto_pb";
import { NO_SCRIM, read } from "../server-requests";
import { tappedOutside } from "../ui/hit";
import type { LaidOut } from "../ui/layout";
import { abbreviated } from "../ui/number-format";
import { VerticalScroll } from "../ui/scroll";
import { setActive, setText, textOf, type ImageRef, type UiNode, type UiTree } from "../ui/tree";
import { hide, listItemIn, locateIcons, showTexture, type Hidden } from "./bind";
import { isInteractable, setInteractable } from "./button-state";
import { bindBuyButtons, confirmWaitMs } from "./store-bindings";
import { COOLDOWN_ALERT, type ItemView } from "./store-data";
import { formatTimeLeft } from "../ui/time-format";
import { bindItemIcon } from "./item-icon";
import { rangeText, showGearMark } from "./reward-items";
import { ownedBy, type Owned } from "./unit-upgrades";
import { sceneImages, type Scene } from "./view-canvas";
import { fetchMissingImages } from "./view-parts";

export const STORE_DETAILS_VIEW = "ui_view_storeitemdetailsview";
const M = "Overlay Canvas/Main Container";
const W = `${M}/Non Layout Elements/Resizing Window Root`;
export const STORE_DETAILS = {
  scrim: "Overlay Canvas/Scrim",
  window: `${W}/BG`,
  close: `${W}/Close Button`,
  title: `${W}/Title`,
  description: `${M}/Non Layout Elements/Description`,
  image: `${M}/Info Container/Image`,
  grants: `${M}/Grants Scroll Canvas/Grants Scroll Rect`,
  content: `${M}/Grants Scroll Canvas/Grants Scroll Rect/Viewport/Content`,
  /** the grants page (the drops) */
  grantsPage: M,
  /** a tapped drop's options, in place of the picture */
  odds: `${M}/Info Container/Grant Options Scroll Canvas`,
  oddsList: `${M}/Info Container/Grant Options Scroll Canvas/Grant Options Scroll Rect`,
  oddsContent: `${M}/Info Container/Grant Options Scroll Canvas/Grant Options Scroll Rect/Viewport/Content`,
  buy: `${M}/Info Container/StoreBuyButtons`,
  buyPos: `${M}/Info Container/StoreBuyPos`,
  timer: `${M}/Info Container/Timer`,
  timerLabel: `${M}/Info Container/Timer/Timer Label`,
  /** the Sorcery Surge page */
  hyperdrive: "Overlay Canvas/HyperDriveRewardsInfo",
  hyperdriveTitle: "Overlay Canvas/HyperDriveRewardsInfo/Non Layout Elements/Resizing Window Root/Title",
  hyperdriveDescription: "Overlay Canvas/HyperDriveRewardsInfo/Non Layout Elements/Description",
  hyperdriveClose: "Overlay Canvas/HyperDriveRewardsInfo/Non Layout Elements/Resizing Window Root/Close Button",
  hyperdriveWindow: "Overlay Canvas/HyperDriveRewardsInfo/Non Layout Elements/Resizing Window Root/BG",
  hyperdriveList: "Overlay Canvas/HyperDriveRewardsInfo/Unlocked Features Scroll View Canvas/Scroll View",
  hyperdriveContent: "Overlay Canvas/HyperDriveRewardsInfo/Unlocked Features Scroll View Canvas/Scroll View/Viewport/Content",
  hyperdriveBuyPos: "Overlay Canvas/HyperDriveRewardsInfo/Non Layout Elements/Info Container/StoreuyButtonPos",
  /** the page arrows and "1/2" */
  navigate: "Overlay Canvas/Navigate",
  prev: "Overlay Canvas/Navigate/Prev page button",
  next: "Overlay Canvas/Navigate/Next page button",
  progress: "Overlay Canvas/Navigate/progress",
} as const;
const GS = `${M}/Grants Scroll Canvas`;
/** the friend card a friend gift pack's details show (opened from a friend's row) */
export const GIFT_RECEIVER = {
  root: `${GS}/FriendInfo`,
  avatar: `${GS}/FriendInfo/PlayerAvatar/Avatar`,
  frame: `${GS}/FriendInfo/PlayerAvatar/Frame`,
  name: `${GS}/FriendInfo/Info/Name`,
  level: `${GS}/FriendInfo/Info/Level`,
  lastLogin: `${GS}/FriendInfo/Info/LastLoginLabel`,
  /** where the drops list goes while the card shows (its size and position) */
  grantsPlace: `${GS}/friendGiftRoot`,
} as const;
/** below each drop row */
export const GRANT_ROW = {
  heading: "Box/Right side/GroupTitle",
  name: "Box/Right side/Item Name",
  clubGift: "Box/Club Gift",
  item: "Box/Left side/InventoryItemListItem",
  several: "Box/Left side/Multiple items icon",
  quantityGroup: "Box/Right side/Quantity Fitter",
  quantity: "Box/Right side/Quantity Fitter/Quantity",
  ownedGroup: "Box/Right side/Owned Fitter",
  owned: "Box/Right side/Owned Fitter/Owned",
  previews: "Box/Right side/Content Previews",
  overflow: "Box/Right side/Content Preview Overflow",
  overflowLabel: "Box/Right side/Content Preview Overflow/Label",
} as const;
const PREVIEW = { item: "InventoryItemListItem", chance: "Chance Container/Chance Label" } as const;
/** the row prefab's content previews shown at most */
const MAX_PREVIEWS = 3;

const HIDDEN: readonly Hidden[] = [
  { path: "Overlay Canvas/Unit upgrades Container", why: "the units page (a pack's character upgrades): not built" },
  { path: GIFT_RECEIVER.root, why: "a friend gift's receiver: shown only when opened for a friend (bindGiftReceiver)" },
  { path: `${M}/Info Container/Buy Again Text`, why: "only after a purchase" },
  { path: `${M}/Info Container/ClubGiftsToggle`, why: "club gifts: not built" },
  { path: `${M}/Non Layout Elements/Ping`, why: "pings a found item: no item is looked for" },
];
const ITEM_HIDDEN = ["Alert Background", "Boost Icon", "Chance Icon", "Club Exclusive Container", "Club Exclusive Maxed Container", "Exclusive Container", "For Loss Container", "Persistent Reward Completed Container", "Persistent Reward Progress Container", "Vip Exclusive"];

/** a percentage as the popup words it (p: 0–100): below 0.01, above 99.99, whole, or with two decimals */
export function percentText(p: number, loc: Pick<Loc, "t">, keys: { low: string; high: string; whole: string; hundredths: string }): string {
  if (p < 0.01) return loc.t(keys.low);
  if (p < 100 && 100 - p < 0.01) return loc.t(keys.high);
  return p % 1 < 0.01 ? loc.t(keys.whole, String(Math.round(p))) : loc.t(keys.hundredths, p.toFixed(2));
}
const HEADING = { low: "STORE_CARDODDS_GROUP_HEADING_LOW_PERCENT", high: "STORE_CARDODDS_GROUP_HEADING_HIGH_PERCENT", whole: "STORE_CARDODDS_GROUP_HEADING", hundredths: "STORE_CARDODDS_GROUP_HEADING_WITH_HUNDREDTHS" };
const CHANCE = { low: "STORE_ITEM_DETAIL_LOW_PERCENT", high: "STORE_ITEM_DETAIL_HIGH_PERCENT", whole: "STORE_ITEM_DETAIL_PERCENT", hundredths: "STORE_ITEM_DETAIL_PERCENT_WITH_HUNDREDTHS" };


export interface GrantRow {
  heading: string;
  clubGift: boolean;
  name: string;
  /** a drop of one item: the item, its quantity, how many the player owns */
  single: { itemId: bigint; icon: string; quantity: string; owned: string } | null;
  /** a drop of several: the likeliest ones */
  previews: { itemId: bigint; icon: string; count: string; chance: string }[];
  /** "+n MORE!" ("": none) */
  overflow: string;
}

export interface StoreDetails {
  title: string;
  description: string;
  rows: GrantRow[];
  /** each drop's options for the odds grid, likeliest first */
  odds: { itemId: bigint; icon: string; count: string; chance: string }[][];
  /** the Sorcery Surge page's lines (null: no such page) */
  hyperdrive: string[] | null;
}

/** the popup's pages, in order: the drops, the Sorcery Surge progression (the units page is not built) */
export type DetailsPage = "grants" | "hyperdrive";
export const detailsPages = (d: StoreDetails): DetailsPage[] => {
  const pages: DetailsPage[] = [...(d.rows.length ? (["grants"] as const) : []), ...(d.hyperdrive !== null ? (["hyperdrive"] as const) : [])];
  return pages.length ? pages : ["grants"]; // a pack with nothing to show still shows its (empty) drops page
};

const intOf = (s: string | undefined): number | null => (s !== undefined && /^-?\d+$/.test(s.trim()) ? parseInt(s, 10) : null);
/** a float as the original prints it (its shortest form: 1.2, not 1.2000000476837158) */
const floatText = (v: number): string => String(Number(v.toPrecision(7)));

/**
 * The Sorcery Surge lines of a progression (null when it has none to show); lines with too few or bad attributes are
 * skipped. `keys`: the texts' key prefix (the store's details, or the pack opening's REWARD_HYPERDRIVE).
 */
export function hyperdriveLines(p: HyperdriveProgressionInfo | undefined, loc: Pick<Loc, "t">, keys = "STORE_ITEM_DETAIL_HYPERDRIVE"): string[] | null {
  if (!p) return null;
  const available = p.summonersChallengesProgress.length > 0 || p.campaignProgress.length > 0 || p.towerProgress !== undefined || p.rewardMultiplier > 0;
  if (!available) return null;
  const lines: string[] = [];
  for (const c of p.campaignProgress) {
    const a = c.attributes;
    const map = intOf(a[1]);
    const node = intOf(a[2]);
    if (a.length >= 4 && map !== null && node !== null) lines.push(loc.t(`${keys}_CAMPAIGN_PROGRESS`, loc.t(a[0]!), map + 1, node + 1, a[3]!));
  }
  const t = p.towerProgress?.attributes;
  const tower = intOf(t?.[1]);
  if (t && t.length >= 2 && tower !== null) lines.push(loc.t(`${keys}_TOWER_PROGRESS`, loc.t(t[0]!), tower + 1));
  for (const c of p.summonersChallengesProgress) {
    const a = c.attributes;
    const tier = intOf(a[2]);
    if (a.length >= 3 && tier !== null) lines.push(loc.t(`${keys}_SUMMONER_PROGRESS`, loc.t(a[0]!), a[1]!, tier + 1));
  }
  if (p.rewardMultiplier > 0) lines.push(loc.t(`${keys}_REWARD_MULTIPLIER`, floatText(p.rewardMultiplier), p.multiplierValidDays));
  return lines;
}

function grantRow(g: StoreItemGrant, index: number, gd: Gamedata, loc: Pick<Loc, "t">, owned: Owned): GrantRow {
  const items = gd.byId("inventoryItem");
  const p = (g.isClubGift ? 1 : g.percentChance) * 100;
  const opts = g.options.filter((o) => o.item);
  const first = opts[0]?.item;
  const same = first && opts.every((o) => o.item!.itemId === first.itemId);
  const base = { heading: percentText(p, loc, HEADING), clubGift: g.isClubGift };
  if (first && same) {
    const row = items.get(Number(first.itemId));
    const lo = Math.min(...opts.map((o) => Number(o.item!.countMin)));
    const hi = Math.max(...opts.map((o) => Number(o.item!.countMax)));
    return { ...base, name: loc.t(String(row?.nameKey ?? "")), single: { itemId: first.itemId, icon: String(row?.icon ?? ""), quantity: rangeText(lo, hi), owned: abbreviated(owned(Number(first.itemId)), "millions") }, previews: [], overflow: "" };
  }
  const sorted = [...opts].sort((a, b) => b.percentChance - a.percentChance);
  const previews = sorted.slice(0, MAX_PREVIEWS).map((o) => ({
    itemId: o.item!.itemId,
    icon: String(items.get(Number(o.item!.itemId))?.icon ?? ""),
    count: rangeText(o.item!.countMin, o.item!.countMax),
    chance: percentText(o.percentChance * 100, loc, CHANCE),
  }));
  const rest = sorted.length - previews.length;
  return {
    ...base,
    name: g.titleLocKey ? loc.t(g.titleLocKey) : loc.t("STORE_ODDS_POPUP_LIST_ITEM", index + 1),
    single: null,
    previews,
    overflow: rest > 0 ? loc.t("STORE_ITEM_CONTENT_PREVIEW_OVERFLOW", rest) : "",
  };
}

/** The popup's data: the response's title (else the item's name), short description and drops. */
export function storeDetails(res: StoreItemResponse, itemName: string, gd: Gamedata, loc: Pick<Loc, "t">, owned: Owned): StoreDetails {
  return {
    title: res.titleLocKey ? loc.t(res.titleLocKey) : itemName,
    description: res.shortDescriptionLocKey ? loc.t(res.shortDescriptionLocKey) : "",
    rows: res.grants.map((g, i) => grantRow(g, i, gd, loc, owned)),
    odds: res.grants.map((g) =>
      [...g.options.filter((o) => o.item)]
        .sort((a, b) => b.percentChance - a.percentChance)
        .map((o) => ({ itemId: o.item!.itemId, icon: String(gd.byId("inventoryItem").get(Number(o.item!.itemId))?.icon ?? ""), count: rangeText(o.item!.countMin, o.item!.countMax), chance: percentText(o.percentChance * 100, loc, CHANCE) })),
    ),
    hyperdrive: hyperdriveLines(res.progressionInfo, loc),
  };
}

export const detailsIcons = (d: StoreDetails): string[] =>
  [...d.rows.flatMap((r) => [...(r.single ? [r.single.icon] : []), ...r.previews.map((p) => p.icon)]), ...d.odds.flatMap((o) => o.map((x) => x.icon))].filter((s) => s.includes("/"));

function bindListItem(item: UiNode, { itemId, icon }: { itemId: bigint; icon: string }, count: string, icons: ReadonlyMap<string, ImageRef>): void {
  for (const name of ITEM_HIDDEN) {
    const c = item.children.find((x) => x.name === name);
    if (c) setActive(c, false);
  }
  showGearMark(item, itemId);
  bindItemIcon(item.find("InventoryItemIconWidget"), icon, icons);
  setText(item.find("Label"), count);
}

export function bindStoreDetails(tree: UiTree, d: StoreDetails, image: ImageRef | undefined, icons: ReadonlyMap<string, ImageRef>): void {
  const root = tree.root;
  hide(root, HIDDEN);
  setText(root.find(STORE_DETAILS.title), d.title);
  setText(root.find(STORE_DETAILS.description), d.description);
  showTexture(root.find(STORE_DETAILS.image), image);
  const proto = listItemIn(tree, STORE_DETAILS.grants);
  root.find(STORE_DETAILS.content).children = d.rows.map((r) => {
    const row = proto.clone();
    setActive(row, true);
    setText(row.find(GRANT_ROW.heading), r.heading);
    setActive(row.find(GRANT_ROW.clubGift), r.clubGift);
    setText(row.find(GRANT_ROW.name), r.name);
    setActive(row.find(GRANT_ROW.item), r.single !== null);
    setActive(row.find(GRANT_ROW.several), r.single === null);
    setActive(row.find(GRANT_ROW.quantityGroup), r.single !== null);
    setActive(row.find(GRANT_ROW.ownedGroup), r.single !== null);
    setActive(row.find(GRANT_ROW.previews), r.single === null);
    if (r.single) {
      bindListItem(row.find(GRANT_ROW.item), r.single, r.single.quantity, icons);
      setText(row.find(GRANT_ROW.quantity), r.single.quantity);
      setText(row.find(GRANT_ROW.owned), r.single.owned);
    }
    const previews = row.find(GRANT_ROW.previews);
    const template = previews.children[0];
    previews.children = template
      ? r.previews.map((p) => {
          const it = template.clone();
          setActive(it, true);
          bindListItem(it.find(PREVIEW.item), p, p.count, icons);
          setText(it.find(PREVIEW.chance), p.chance);
          return it;
        })
      : [];
    setActive(row.find(GRANT_ROW.overflow), r.overflow !== "");
    setText(row.find(GRANT_ROW.overflowLabel), r.overflow);
    return row;
  });
}

/** who gets a friend gift pack, as the details show them */
export interface GiftReceiver {
  /** the friend's player id */
  id: string;
  name: string;
  level: bigint;
  daysSinceLogin: bigint;
  avatar: ImageRef | undefined;
  /** the avatar frame (undefined: none) */
  frame: ImageRef | undefined;
}

/**
 * Shows the friend a gift pack is for: the friend card (avatar, frame, level, name, days since the last login) on, and
 * the drops list takes the size and position of the place kept for it below the card (its anchors stay).
 */
export function bindGiftReceiver(tree: UiTree, r: GiftReceiver, loc: Pick<Loc, "t">): void {
  const root = tree.root;
  setActive(root.find(GIFT_RECEIVER.root), true);
  showTexture(root.find(GIFT_RECEIVER.avatar), r.avatar);
  setActive(root.find(GIFT_RECEIVER.frame), r.frame !== undefined);
  if (r.frame) showTexture(root.find(GIFT_RECEIVER.frame), r.frame);
  setText(root.find(GIFT_RECEIVER.level), loc.t("HOME_PLAYER_LEVEL", r.level));
  setText(root.find(GIFT_RECEIVER.name), r.name);
  setText(root.find(GIFT_RECEIVER.lastLogin), loc.t("LAST_LOGIN_DAYS", r.daysSinceLogin));
  const grants = root.find(STORE_DETAILS.grants);
  const place = root.find(GIFT_RECEIVER.grantsPlace).rect;
  if (grants.rect && place) grants.rect = { ...grants.rect, sizeDelta: { ...place.sizeDelta }, anchoredPosition: { ...place.anchoredPosition } };
}

/** What the popup shows besides its data: the page, the drop whose odds show, the buy button's state. */
export interface DetailsState {
  page: number;
  /** the drop whose odds grid shows (null: the picture shows) */
  odds: number | null;
  /** the item to buy from the popup (null: no buy button) and whether its price waits for the confirming tap */
  item: ItemView | null;
  confirming: boolean;
  now: number;
}

/** the odds grid's list item (taken out of the grid the first time) */
const oddsItems = new WeakMap<UiTree, UiNode>();

/** Shows a page of the popup: the drops (with a drop's odds), or the Sorcery Surge lines; the arrows; the buy button. */
export function bindDetailsState(tree: UiTree, d: StoreDetails, st: DetailsState, icons: ReadonlyMap<string, ImageRef>, loc: Pick<Loc, "t">): void {
  const root = tree.root;
  const at = (p: string) => root.find(p);
  const pages = detailsPages(d);
  const page = pages[Math.min(Math.max(st.page, 0), pages.length - 1)]!;
  setActive(at(STORE_DETAILS.grantsPage), page === "grants");
  setActive(at(STORE_DETAILS.hyperdrive), page === "hyperdrive");
  setActive(at(STORE_DETAILS.navigate), pages.length > 1);
  setText(at(STORE_DETAILS.progress), `${pages.indexOf(page) + 1}/${pages.length}`);
  setInteractable(at(STORE_DETAILS.prev), st.page > 0);
  setInteractable(at(STORE_DETAILS.next), st.page < pages.length - 1);
  // the drop's odds grid in place of the picture
  const odds = st.odds !== null ? d.odds[st.odds] : undefined;
  setActive(at(STORE_DETAILS.odds), odds !== undefined);
  setActive(at(STORE_DETAILS.image), odds === undefined && !!at(STORE_DETAILS.image).component("RawImage")?.texture);
  let proto = oddsItems.get(tree);
  const grid = at(STORE_DETAILS.oddsContent);
  if (!proto) {
    proto = grid.children[0];
    if (proto) oddsItems.set(tree, proto);
  }
  grid.children =
    odds && proto
      ? odds.map((o) => {
          const it = proto.clone();
          setActive(it, true);
          bindListItem(it.find("InventoryItemListItemV2"), o, o.count, icons);
          setText(it.find(PREVIEW.chance), o.chance);
          return it;
        })
      : [];
  if (page === "hyperdrive") {
    setText(at(STORE_DETAILS.hyperdriveTitle), d.title);
    setText(at(STORE_DETAILS.hyperdriveDescription), d.description);
    const line = listItemIn(tree, STORE_DETAILS.hyperdriveList);
    at(STORE_DETAILS.hyperdriveContent).children = (d.hyperdrive ?? []).map((text) => {
      const it = line.clone();
      setActive(it, true);
      setText(it.find("Feature Name"), text);
      return it;
    });
  }
  // the buy button: under the page shown (the original moves it to that page's place)
  const buy = buyButtonsNode(tree);
  const pos = at(page === "hyperdrive" ? STORE_DETAILS.hyperdriveBuyPos : STORE_DETAILS.buyPos);
  const parent = buyParents.get(tree) ?? at(`${M}/Info Container`);
  if (parent !== pos) {
    moveUnder(buy, parent, pos);
    buyParents.set(tree, pos);
  }
  setActive(buy, st.item !== null);
  if (st.item) bindBuyButtons(buy, st.item, { confirming: st.confirming, now: st.now }, icons, loc);
  const expiry = st.item?.expiry ?? null;
  setActive(at(STORE_DETAILS.timer), page === "grants" && expiry !== null);
  if (expiry !== null) setText(at(STORE_DETAILS.timerLabel), formatTimeLeft(expiry - st.now, loc));
}

/** the buy buttons node, wherever the last bind put it, and where that is */
const buyNodes = new WeakMap<UiTree, UiNode>();
const buyParents = new WeakMap<UiTree, UiNode>();
function buyButtonsNode(tree: UiTree): UiNode {
  let n = buyNodes.get(tree);
  if (!n) {
    n = tree.root.find(STORE_DETAILS.buy);
    buyNodes.set(tree, n);
  }
  return n;
}

/** Moves a node from `from` to be the last child of `pos`, centred on it. */
function moveUnder(node: UiNode, from: UiNode, pos: UiNode): void {
  from.children = from.children.filter((c) => c !== node);
  pos.children = [...pos.children, node];
  if (node.rect) {
    node.rect.anchorMin = { x: 0.5, y: 0.5 };
    node.rect.anchorMax = { x: 0.5, y: 0.5 };
    node.rect.anchoredPosition = { x: 0, y: 0 };
  }
}

/** What a tap in the popup means. */
export type DetailsTap = { kind: "close" | "prev" | "next" | "buy" } | { kind: "odds"; row: number } | null;

export function detailsTap(tree: UiTree, on: readonly UiNode[]): DetailsTap {
  const root = tree.root;
  const at = (p: string) => root.find(p);
  const hit = (p: string) => at(p).active && on.includes(at(p));
  if (hit(STORE_DETAILS.prev)) return isInteractable(at(STORE_DETAILS.prev)) ? { kind: "prev" } : null;
  if (hit(STORE_DETAILS.next)) return isInteractable(at(STORE_DETAILS.next)) ? { kind: "next" } : null;
  const buy = buyButtonsNode(tree);
  if (buy.active && buy.children.some((b) => b.active && on.includes(b))) return { kind: "buy" };
  if (at(STORE_DETAILS.hyperdrive).active) {
    if (on.includes(at(STORE_DETAILS.hyperdriveClose)) || tappedOutside(on, at(STORE_DETAILS.scrim), at(STORE_DETAILS.hyperdriveWindow))) return { kind: "close" };
    return null;
  }
  if (storeDetailsCloses(tree, on)) return { kind: "close" };
  const row = at(STORE_DETAILS.content).children.findIndex((r) => on.includes(r) || r.children.some((c) => on.includes(c)));
  return row >= 0 ? { kind: "odds", row } : null;
}

/** What the popup shows (tests, the end-to-end hook). */
export function storeDetailsTexts(tree: UiTree): {
  title: string;
  rows: { heading: string; name: string; single: boolean; quantity: string; previews: string[]; overflow: string }[];
  /** "1/2" with more than one page ("" with one) */
  page: string;
  /** the odds grid's chances (null: the picture shows) */
  odds: string[] | null;
  /** the Sorcery Surge page's lines (null: another page shows) */
  hyperdrive: string[] | null;
  /** the buy button's text (null: none) */
  buy: string | null;
  /** the friend card of a gift pack bought for a friend (null: none shows) */
  receiver: { name: string; level: string; lastLogin: string } | null;
} {
  const root = tree.root;
  const buy = buyButtonsNode(tree);
  const button = buy.active ? buy.children.find((c) => c.active && c.name !== "Badge") : undefined;
  const label = button ? [...walkTexts(button)].find((t) => t.active && textOf(t) !== "") : undefined;
  return {
    page: root.find(STORE_DETAILS.navigate).active ? textOf(root.find(STORE_DETAILS.progress)) : "",
    odds: root.find(STORE_DETAILS.odds).active ? root.find(STORE_DETAILS.oddsContent).children.map((c) => textOf(c.find(PREVIEW.chance))) : null,
    hyperdrive: root.find(STORE_DETAILS.hyperdrive).active ? root.find(STORE_DETAILS.hyperdriveContent).children.map((c) => textOf(c.find("Feature Name"))) : null,
    buy: label ? textOf(label) : null,
    receiver: root.find(GIFT_RECEIVER.root).active
      ? { name: textOf(root.find(GIFT_RECEIVER.name)), level: textOf(root.find(GIFT_RECEIVER.level)), lastLogin: textOf(root.find(GIFT_RECEIVER.lastLogin)) }
      : null,
    title: textOf(root.find(STORE_DETAILS.title)),
    rows: root.find(STORE_DETAILS.content).children.map((r) => ({
      heading: textOf(r.find(GRANT_ROW.heading)),
      name: textOf(r.find(GRANT_ROW.name)),
      single: r.find(GRANT_ROW.item).active,
      quantity: r.find(GRANT_ROW.quantityGroup).active ? textOf(r.find(GRANT_ROW.quantity)) : "",
      previews: r.find(GRANT_ROW.previews).active ? r.find(GRANT_ROW.previews).children.map((p) => textOf(p.find(PREVIEW.chance))) : [],
      overflow: r.find(GRANT_ROW.overflow).active ? textOf(r.find(GRANT_ROW.overflowLabel)) : "",
    })),
  };
}

function* walkTexts(n: UiNode): Generator<UiNode> {
  if (!n.active) return;
  if (n.component("Text")) yield n;
  for (const c of n.children) yield* walkTexts(c);
}

/** closing taps: the close button or outside the window */
export const storeDetailsCloses = (tree: UiTree, on: readonly UiNode[]): boolean =>
  on.includes(tree.root.find(STORE_DETAILS.close)) || tappedOutside(on, tree.root.find(STORE_DETAILS.scrim), tree.root.find(STORE_DETAILS.window));

/** what the popup needs of the store screen */
export interface StoreDetailsHost {
  readonly scene: Scene | null | undefined;
  invalidate(): void;
  hitsIn(index: number, x: number, y: number): UiNode[];
  /** an action refused: the alert with its negative sound */
  refuse(text: string): void;
  /** buys the item (the popup has closed) */
  buy(item: ItemView): void;
  /** the time, epoch seconds */
  now(): number;
}

export class StoreDetailsPopup {
  private tree: UiTree | null = null;
  private scroll: VerticalScroll | null = null;
  /** the odds grid's scroll (while a drop's odds show, a drag or the wheel moves the grid) */
  private oddsScroll: VerticalScroll | null = null;
  private opening = 0;
  private data: StoreDetails | null = null;
  private icons: ReadonlyMap<string, ImageRef> = new Map();
  private state: DetailsState = { page: 0, odds: null, item: null, confirming: false, now: 0 };
  private confirmTimer = 0;

  constructor(
    private readonly session: Session,
    private readonly host: StoreDetailsHost,
  ) {}

  get open(): boolean {
    return this.tree !== null;
  }

  texts(): ReturnType<typeof storeDetailsTexts> | null {
    return this.tree ? storeDetailsTexts(this.tree) : null;
  }

  /**
   * the item's details: its id, its name and picture as the store shows them, and its buy button (`buy` false: none);
   * for a friend gift pack bought for a friend, that friend (`receiver`)
   */
  async show(item: ItemView, buy = true, receiver?: GiftReceiver): Promise<void> {
    const s = this.session;
    const opening = ++this.opening;
    const [gd, player, tree, res] = await Promise.all([
      s.gamedata("inventoryItem"),
      s.player(),
      s.assets.prefab(STORE_DETAILS_VIEW),
      read(s, "store_item", create(StoreItemRequestSchema, { storeItemId: item.id }), StoreItemResponseSchema, NO_SCRIM),
    ]);
    const d = storeDetails(res, item.name, gd, s.loc, ownedBy(player));
    const [icons, images] = await Promise.all([locateIcons(s.assets, [...detailsIcons(d), ...(item.image.includes("/") ? [item.image] : [])]), sceneImages(s.assets, [tree])]);
    bindStoreDetails(tree, d, icons.get(item.image), icons);
    if (receiver) bindGiftReceiver(tree, receiver, s.loc);
    const state: DetailsState = { page: 0, odds: null, item: buy ? item : null, confirming: false, now: this.host.now() };
    const priceIcons = await locateIcons(s.assets, item.priceIcon ? [item.priceIcon] : []);
    const all = new Map([...icons, ...priceIcons]);
    bindDetailsState(tree, d, state, all, s.loc);
    const more = await sceneImages(s.assets, [tree]);
    for (const [k, v] of more) if (!images.has(k)) images.set(k, v);
    else v.close();
    const scene = this.host.scene;
    if (!scene || opening !== this.opening) {
      for (const img of images.values()) img.close();
      return;
    }
    this.close();
    for (const [k, v] of images) if (!scene.images.has(k)) scene.images.set(k, v);
    scene.trees.push(tree);
    this.tree = tree;
    this.data = d;
    this.icons = all;
    this.state = state;
    this.scroll = new VerticalScroll(tree.root.find(`${STORE_DETAILS.grants}/Viewport`), tree.root.find(STORE_DETAILS.content));
    this.host.invalidate();
  }

  private rebind(): void {
    const tree = this.tree;
    if (!tree || !this.data) return;
    this.state.now = this.host.now();
    bindDetailsState(tree, this.data, this.state, this.icons, this.session.loc);
    this.host.invalidate();
    // a drop's odds grid shows images the popup did not show before
    const scene = this.host.scene;
    if (scene)
      void fetchMissingImages(this.session.assets, scene, [tree]).then(() => {
        if (this.tree === tree) this.host.invalidate();
      });
  }

  /** after a draw: the drops' scroll range (the screen's layouts, one per tree) */
  measure(laid: readonly LaidOut[][]): void {
    const scene = this.host.scene;
    const i = this.tree && scene ? scene.trees.indexOf(this.tree) : -1;
    if (this.scroll && i >= 0 && laid[i]) this.scroll.measure(laid[i]);
    if (this.oddsScroll && i >= 0 && laid[i]) this.oddsScroll.measure(laid[i]);
  }

  /** a drag or wheel while open: true when the popup took it */
  scrollBy(pixels: number): boolean {
    if (!this.tree) return false;
    const scroll = this.state.odds !== null ? this.oddsScroll : this.scroll;
    if (scroll?.byPixels(pixels)) this.host.invalidate();
    return true;
  }

  close(): void {
    const scene = this.host.scene;
    const i = this.tree && scene ? scene.trees.lastIndexOf(this.tree) : -1;
    if (i >= 0) scene!.trees.splice(i, 1);
    const was = this.tree !== null;
    this.tree = null;
    this.data = null;
    this.scroll = null;
    this.oddsScroll = null;
    clearTimeout(this.confirmTimer);
    if (was) this.host.invalidate();
  }

  /** a tap while open: true when the popup took it */
  tap(x: number, y: number): boolean {
    const tree = this.tree;
    const scene = this.host.scene;
    if (!tree || !scene) return false;
    const tap = detailsTap(tree, this.host.hitsIn(scene.trees.indexOf(tree), x, y));
    const st = this.state;
    const pages = this.data ? detailsPages(this.data).length : 1;
    switch (tap?.kind) {
      case "close":
        this.close();
        break;
      case "prev":
      case "next":
        st.page = Math.min(Math.max(st.page + (tap.kind === "next" ? 1 : -1), 0), pages - 1);
        this.rebind();
        break;
      case "odds":
        // another drop shows its odds; the same drop again puts the picture back
        st.odds = st.odds === tap.row ? null : tap.row;
        this.rebind();
        // the grid starts at its top
        this.oddsScroll?.to(0);
        this.oddsScroll = st.odds === null ? null : new VerticalScroll(tree.root.find(`${STORE_DETAILS.oddsList}/Viewport`), tree.root.find(STORE_DETAILS.oddsContent));
        break;
      case "buy": {
        const item = st.item;
        if (!item) break;
        if (item.cooldown !== null) {
          this.host.refuse(this.session.loc.t(COOLDOWN_ALERT));
          break;
        }
        if (st.confirming || item.suppressConfirm || item.button.kind !== "cost") {
          this.close();
          this.host.buy(item);
          break;
        }
        st.confirming = true;
        clearTimeout(this.confirmTimer);
        this.confirmTimer = window.setTimeout(() => {
          st.confirming = false;
          this.rebind();
        }, confirmWaitMs(tree.root));
        this.rebind();
        break;
      }
    }
    return true;
  }
}
