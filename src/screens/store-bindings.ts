// What the store shows, bound onto its views: the tab column (ui_view_storetabview: one tab per shown tab, its icon,
// the selected look and the FREE marker), the items of the selected tab (ui_view_storeview: the scroll view of the
// tab's item size, one item widget per item), the pack opening summary after a purchase (ui_view_packopeningview:
// the granted items, CONTINUE and OPEN AGAIN). Paths start below each prefab's root and were read from the v29
// prefabs.
import { motion } from "../motion/clock";
import { MAGIC_LEAP_PULSE, magicLeapPulse } from "../motion/recipes";
import type { Sequence } from "../motion/tween";
import { setBadgeContext } from "../badges/apply";
import type { Loc } from "../content/loc";
import { StoreItemSize } from "../gen/serverproto_pb";
import { formatTimeLeft } from "../ui/time-format";
import { refNode, setActive, setText, textOf, type ImageRef, type Rgba, type UiNode, type UiTree } from "../ui/tree";
import { listItemIn, listItemOf, showTexture } from "./bind";
import { setInteractable } from "./button-state";
import { abbreviated } from "../ui/number-format";
import type { ItemView, PageGroup } from "./store-data";
import { selectSquish } from "../motion/squish";
import { VerticalScroll } from "../ui/scroll";

export const STORE_VIEW = "ui_view_storeview";
export const STORE_TAB_VIEW = "ui_view_storetabview";
export const PACK_VIEW = "ui_view_packopeningview";
/** the home view's STORE button */
export const HOME_STORE = "Overlay Canvas/Left column/Store";
/** the home view's EXCHANGE button */
export const HOME_EXCHANGE = "Overlay Canvas/Left column/Shipment";
/**
 * How long a price button waits for its confirming tap, in ms: the confirmation timeout of the first confirmation
 * component at or below `under` (the button, or a view holding it). Every button that asks for a confirming tap has one.
 */
export function confirmWaitMs(under: UiNode | undefined): number {
  const stack = under ? [under] : [];
  for (let n = stack.pop(); n; n = stack.pop()) {
    for (const c of n.components) {
      const s = c.numberRefs?._confirmTimeoutSeconds;
      if (s !== undefined) return s * 1000;
    }
    for (let i = n.children.length - 1; i >= 0; i--) stack.push(n.children[i]!);
  }
  throw new Error(`no confirmation component under ${under?.name ?? "(nothing)"}: a price button that asks for a confirming tap carries one in its prefab`);
}

const ITEMS = "Overlay Canvas/Store Item Scroll View Canvas";
/** the scroll view each item size lists its items in (sizes without one are not listed here) */
export const SCROLL_OF: Partial<Record<StoreItemSize, string>> = {
  [StoreItemSize.THIN_STORE_ITEM_SIZE]: `${ITEMS}/Thin Store Item Scroll View`,
  [StoreItemSize.MEDIUM_STORE_ITEM_SIZE]: `${ITEMS}/Medium Store Item Scroll View`,
  [StoreItemSize.WIDE_STORE_ITEM_SIZE]: `${ITEMS}/Wide Store Item Scroll View`,
  [StoreItemSize.SQUARE_STORE_ITEM_SIZE]: "Overlay Canvas/Square Item Scroll View Canvas/Square Item Scroll View",
  [StoreItemSize.VIP_STORE_ITEM_SIZE]: "Overlay Canvas/Vip Root/Thin Store Item Scroll View",
  [StoreItemSize.PASSPORT_STORE_ITEM_SIZE]: "Overlay Canvas/Passport Root/Medium Store Item Scroll View",
};
/** the roots a tab size switches on (each active only for its size) */
const ROOTS: [path: string, size: StoreItemSize][] = [
  ["Overlay Canvas/Vip Root", StoreItemSize.VIP_STORE_ITEM_SIZE],
  ["Overlay Canvas/Passport Root", StoreItemSize.PASSPORT_STORE_ITEM_SIZE],
];
/**
 * The showcase widget: the store hides it on every tab (its view binds it hidden whatever the tab), with its part on
 * the world canvas and its 3D model's root. The world canvas itself (the panel behind the store's lists) shows.
 */
export const SHOWCASE_OFF = ["Overlay Canvas/Showcase Widget (Overlay)", "World Space/Camera/Canvas/Showcase Widget (World)", "World Space/Camera/Showcase Prefab Marker/Root Offset"];
/** parts of the store view a tab never shows here (the view's "Overlay Canvas/Shadow" is not among them: the prefab
 *  leaves it off and nothing in the store turns it on) */
const STORE_OFF = [
  ...SHOWCASE_OFF,
  // the passholder season panel needs the season state
  "Overlay Canvas/Passport Root/PassportWidget",
];

export const TABS = {
  scroll: "Overlay Canvas/Tabs Scroll View Canvas/Scroll View",
  content: "Overlay Canvas/Tabs Scroll View Canvas/Scroll View/Viewport/Content",
  viewport: "Overlay Canvas/Tabs Scroll View Canvas/Scroll View/Viewport",
  /** the inactive tab group the prefab also holds */
  unused: "Overlay Canvas/Tabs",
  header: "Overlay Canvas/Current tab label",
} as const;
/** below each tab */
export const TAB = { button: "Tab", background: "Tab/Background", glow: "glow", icon: "Icon", badge: "Icon/Badge", free: "Free Indicator", freeLabel: "Free Indicator/Free Label", shadow: "Shadow" } as const;

/** below each item widget (some widgets keep the name label in a container: found by name) */
export const WIDGET = {
  name: "Pack name label",
  subtitle: "Pack subtitle label",
  /** one node whose name holds a slash */
  stickerRoot: "Timer/Sticker Root",
  sticker: "Sticker",
  stickerLabel: "Sticker/Sticker Label",
  timer: "Timer",
  timerLabel: "Timer/Timer Label",
  image: "Main Image",
  previews: "Content Previews",
  overflow: "Content Preview Overflow",
  overflowLabel: "Content Preview Overflow/Label",
  bottom: "Bottom label",
  /** the bar behind the bottom label (shown with it) */
  bottomBg: "BG (1)",
  info: "Info",
  locked: "Locked Container",
  vip: "VIP",
  cost: "CostButton",
  free: "Get button",
  ad: "Ad Button",
} as const;
/** parts of a widget this client never shows (real money, video ads' extras, promotion counters), and the stamp badge until bound */
const WIDGET_OFF = ["CostOverrideInfo", "StampBadge", "StampBadge (1)", "Progress BG", "FindButtonSheen", "FOOTER TXT BG"];
const BUTTONS_OFF = ["Real Currency Purchase Button", "Badge", "Text", "DeepLinkToStoreButton"];
const PREVIEW_OFF = ["Talisman Bg", "Emote bg", "Emote", "Chance Icon", "CanUseGearIndicator", "InventoryItemIconWidget/Overlay 1", "InventoryItemIconWidget/Overlay 2"];
const VIP_ROWS = [
  ["Initial Gems", "initial", "VIP_STORE_ITEM_INITIAL_GEMS"],
  ["Daily Gems", "daily", "VIP_STORE_ITEM_DAILY_GEMS"],
  ["Total Gems", "total", "VIP_STORE_ITEM_TOTAL_GEMS"],
] as const;

/** A child by name, or undefined. */
const child = (n: UiNode, name: string) => n.children.find((c) => c.name === name);
/** A node by path, or undefined (widgets differ in which parts they have). */
function at(n: UiNode, path: string): UiNode | undefined {
  let cur: UiNode | undefined = n;
  for (const name of path.split("/")) cur = cur && child(cur, name);
  return cur;
}
/** The first descendant with this name, depth first. */
function named(n: UiNode, name: string): UiNode | undefined {
  for (const c of n.children) {
    if (c.name === name) return c;
    const d = named(c, name);
    if (d) return d;
  }
  return undefined;
}
const off = (n: UiNode | undefined) => n && setActive(n, false);

/** A widget's info button (opens the item's details), when it has one showing. */
export function infoButtonOf(widget: UiNode): UiNode | undefined {
  const info = named(widget, WIDGET.info);
  return info?.active ? info : undefined;
}
/** Shows `s` on a label, or hides the label for none (a label whose text component the prefab disabled stays hidden). */
function text(n: UiNode | undefined, s: string | null): void {
  if (!n) return;
  const shown = !!s && !!n.component("Text");
  setActive(n, shown);
  if (shown) setText(n, s);
}

/** The buy buttons of a widget (named StoreBuyButtons or StoreBuyButtonsV2). */
export const buyButtonsOf = (widget: UiNode): UiNode | undefined => widget.children.find((c) => c.name.startsWith("StoreBuyButtons"));

/** What a buy button shows besides the item: waiting for a second tap (CONFIRM), or the time until it can be bought. */
export interface ButtonState {
  confirming: boolean;
  now: number;
  /** the stamps feature shows: an item that earns stamps shows its stamp badge */
  stamps?: boolean;
}

/** Fills a widget's buy buttons: the one that applies, its price or FREE, CONFIRM, or its cooldown. */
export function bindBuyButtons(buttons: UiNode, v: ItemView, state: ButtonState, icons: ReadonlyMap<string, ImageRef>, loc: Pick<Loc, "t">): void {
  for (const name of BUTTONS_OFF) off(child(buttons, name));
  const cost = child(buttons, WIDGET.cost);
  const free = child(buttons, WIDGET.free);
  const ad = child(buttons, WIDGET.ad);
  const kind = v.button.kind;
  if (cost) setActive(cost, kind === "cost");
  if (free) setActive(free, kind === "free");
  if (ad) setActive(ad, kind === "ad");
  const cooldown = v.cooldown !== null ? formatTimeLeft(v.cooldown - state.now, loc) : null;
  if (cost && kind === "cost") {
    // the special offer widgets show the price in "prize" (their "Cost Text" stays off), the others in "Cost Text"
    const priceLabel = named(cost, "prize") ?? named(cost, "Cost Text");
    const confirm = named(cost, "confirm text");
    const image = named(cost, "Cost Image");
    if (priceLabel) {
      setText(priceLabel, v.price);
      setActive(priceLabel, !state.confirming && cooldown === null);
    }
    if (image) showTexture(image, cooldown === null && !state.confirming ? icons.get(v.priceIcon) : undefined);
    if (confirm) {
      setText(confirm, loc.t("BUTTON_CONFIRM"));
      setActive(confirm, state.confirming && cooldown === null);
    }
    text(named(cost, "cooldown text"), cooldown);
    setInteractable(cost, !v.button.short);
  }
  if (free && kind === "free") {
    const label = child(free, "TEXT");
    if (label) {
      setText(label, loc.t("STORE_BUY_FREE_ITEM_BUTTON"));
      setActive(label, cooldown === null);
    }
    text(child(free, "cooldown text"), cooldown);
  }
  if (ad && kind === "ad") text(child(ad, "cooldown text"), cooldown);
}

/** The widget's stamp badge (its own fields): the badge image and "x<count>" while the item earns stamps. */
function bindStampBadge(widget: UiNode, stamp: ItemView["stamp"] | undefined, icons: ReadonlyMap<string, ImageRef>): void {
  const stampMark = refNode(widget, widget, "_stampBadge"); // the widget's stamp marker (no count badge)
  const icon = refNode(widget, widget, "_stampBadgeIcon");
  if (!stampMark) return;
  const ref = stamp ? icons.get(stamp.badge) : undefined;
  setActive(stampMark, !!stamp && !!icon);
  if (!stamp || !icon) return;
  showTexture(icon, ref);
  const count = refNode(widget, widget, "_stampCountLabel");
  if (count) setText(count, `x${stamp.count}`);
}

/** each sticker's place as its widget was set up (the prefab's, which the widget keeps) */
const stickerHome = new WeakMap<UiNode, { x: number; y: number }>();

/**
 * The sticker beside the timer at its prefab place, or at the start of its root when the timer is hidden
 * (as the store's item and showcase widgets place it: its anchored position, or zero).
 */
export function placeSticker(sticker: UiNode, timerShown: boolean): void {
  const r = sticker.rect;
  if (!r) return;
  let home = stickerHome.get(sticker);
  if (!home) stickerHome.set(sticker, (home = { ...r.anchoredPosition }));
  r.anchoredPosition = timerShown ? { ...home } : { x: 0, y: 0 };
}

/** Fills one item widget. `max`: how many content previews it shows (the widget's own setting). */
export function bindItemWidget(widget: UiNode, v: ItemView, state: ButtonState, icons: ReadonlyMap<string, ImageRef>, loc: Pick<Loc, "t">, vfx: ReadonlyMap<string, UiTree | null> = new Map()): void {
  setActive(widget, true);
  for (const name of WIDGET_OFF) off(child(widget, name));
  text(named(widget, WIDGET.name), v.name);
  text(child(widget, WIDGET.subtitle), v.subtitle);
  const stickers = child(widget, WIDGET.stickerRoot);
  const sticker = stickers && at(stickers, WIDGET.sticker);
  if (stickers && sticker) {
    setActive(sticker, !!v.sticker);
    if (v.sticker) setText(at(stickers, WIDGET.stickerLabel)!, v.sticker);
  }
  const timer = stickers && at(stickers, WIDGET.timer);
  if (stickers && timer) {
    setActive(timer, v.expiry !== null);
    if (v.expiry !== null) setText(at(stickers, WIDGET.timerLabel)!, formatTimeLeft(v.expiry - state.now, loc));
  }
  if (sticker && timer) placeSticker(sticker, timer.active);
  const image = child(widget, WIDGET.image);
  if (image) showTexture(image, v.image ? icons.get(v.image) : undefined);
  placeVfx(widget, image, v.vfx ? vfx.get(v.vfx) : undefined);
  bindStampBadge(widget, state.stamps ? v.stamp : null, icons);
  bindPreviews(widget, v, icons, loc);
  text(child(widget, WIDGET.bottom), v.limit);
  const bottomBg = child(widget, WIDGET.bottomBg);
  if (bottomBg) setActive(bottomBg, v.limit !== null);
  const locked = child(widget, WIDGET.locked);
  if (locked) setActive(locked, v.locked);
  // the details icon, and the bundle description's icon on the title button of a card that has one
  const infoIcon = refNode(widget, widget, "_infoIcon");
  if (infoIcon) setActive(infoIcon, !v.offerWall);
  const secondaryIcon = refNode(widget, widget, "_magicLeapInfoIcon");
  if (secondaryIcon) setActive(secondaryIcon, !v.offerWall && !!v.secondary);
  if (secondaryIcon?.active) pulse(secondaryIcon);
  const vip = child(widget, WIDGET.vip);
  if (vip) {
    setActive(vip, v.vip !== null);
    if (v.vip)
      for (const [row, field, key] of VIP_ROWS) {
        const r = child(vip, row);
        if (!r) continue;
        setText(r.find("Gem Count"), v.vip[field]);
        setText(r.find("Title Label"), loc.t(key));
      }
  }
  const buttons = buyButtonsOf(widget);
  if (buttons) bindBuyButtons(buttons, v, state, icons, loc);
}

const previewTemplates = new WeakMap<UiNode, UiNode>();

function bindPreviews(widget: UiNode, v: ItemView, icons: ReadonlyMap<string, ImageRef>, loc: Pick<Loc, "t">): void {
  const row = child(widget, WIDGET.previews);
  if (!row) return;
  let proto = previewTemplates.get(row);
  if (!proto) {
    proto = row.children[0];
    if (!proto) return;
    previewTemplates.set(row, proto);
  }
  // the widget keeps its archetype and copies up to its preview count (at least the one); more previews than that
  // count are counted on the overflow marker, where the widget has one
  const max = widget.components.find((c) => c.type === "StoreItemWidget")?.numberRefs?._maxContentPreviews ?? 1;
  const shown = v.previews.slice(0, Math.max(1, max));
  row.children = shown.map((p) => {
    const item = proto.clone();
    setActive(item, true);
    for (const path of PREVIEW_OFF) off(at(item, path));
    const icon = at(item, "InventoryItemIconWidget/Icon");
    // a widget whose prefab keeps the icon off shows the count alone (the gem packs)
    if (icon?.active) showTexture(icon, icons.get(p.icon));
    text(child(item, "Preview Label"), p.range);
    return item;
  });
  const overflow = child(widget, WIDGET.overflow);
  if (overflow) {
    const more = v.previews.length - max;
    setActive(overflow, more > 0);
    if (more > 0) setText(overflow.find("Label"), loc.t("STORE_ITEM_CONTENT_PREVIEW_OVERFLOW", more));
  }
}

/** a tab of the column as it shows */
export interface TabView {
  /** the store tab's id (its badge counts its new packs) */
  id: bigint;
  /** "<bundle>/<asset>" of its icon */
  icon: string;
  free: boolean;
}

/** Fills a row of store tabs (the column, or a group's page row): one tab per tab, the selected one in its selected look. */
function fillTabs(view: UiTree, scroll: string, tabs: readonly TabView[], selected: number, icons: ReadonlyMap<string, ImageRef>, loc: Pick<Loc, "t">): void {
  const proto = listItemIn(view, scroll);
  view.root.find(`${scroll}/Viewport/Content`).children = tabs.map((t, i) => {
    const tab = proto.clone();
    setActive(tab, true);
    const colors = tab.components.find((c) => c.type === "StoreUiTab")?.colorRefs ?? {};
    const bg = tab.find(TAB.background).component("Image");
    const color = colors[i === selected ? "_selectedColor" : "_unselectedColor"];
    if (bg && color) bg.color = [...color];
    setActive(tab.find(TAB.glow), i === selected);
    const squish = refNode(tab, tab, "_inputSquish");
    if (squish) selectSquish(squish, i === selected, i === selected, tab); // a list tab's bind: the selected one at once, the others settle
    showTexture(tab.find(TAB.icon), icons.get(t.icon));
    setActive(tab.find(TAB.free), t.free);
    setBadgeContext(tab.find(TAB.badge), { id: t.id });
    setText(tab.find(TAB.freeLabel), loc.t("STORE_TAB_FREE"));
    return tab;
  });
}

/** Fills the tab column: one tab per shown tab, the selected one in its selected look (-1: none, a page shown alone). */
export function bindTabs(view: UiTree, tabs: readonly TabView[], selected: number, icons: ReadonlyMap<string, ImageRef>, loc: Pick<Loc, "t">): void {
  setActive(view.root.find(TABS.unused), false);
  fillTabs(view, TABS.scroll, tabs, selected, icons, loc);
}

/**
 * Shows the selected tab's items: the scroll view of its item size (the others off) with one widget per item; false
 * when the size has no list here (nothing shown).
 */
/**
 * An item's effect (its prefab's root) placed in its widget as the item sets it up: a child of the widget, its transform
 * reset (its pivot on the widget's pivot), just above the main image.
 */
function placeVfx(widget: UiNode, image: UiNode | undefined, tree: UiTree | null | undefined): void {
  if (!tree) return;
  const fx = tree.root.clone();
  const pivot = widget.rect?.pivot ?? { x: 0.5, y: 0.5 };
  if (fx.rect) fx.rect = { ...fx.rect, anchorMin: { ...pivot }, anchorMax: { ...pivot }, anchoredPosition: { x: 0, y: 0 } };
  const at = image ? widget.children.indexOf(image) : -1;
  widget.children.splice(at >= 0 ? at + 1 : widget.children.length, 0, fx);
}

/** the bundle description icons' pulses of the cards bound now (every rebind makes the cards anew) */
const pulses = new Set<Sequence>();
/** the pulses' common start: a card bound anew pulses in step with the one it replaces */
const PULSE_EPOCH = 0;

function pulse(icon: UiNode): void {
  const seq = motion.add(magicLeapPulse(icon), "scaled");
  const loop = MAGIC_LEAP_PULSE.delay + MAGIC_LEAP_PULSE.duration;
  seq.goto((((motion.time - PULSE_EPOCH) % loop) + loop) % loop, true);
  pulses.add(seq);
}

/** Stops the pulses of the cards bound so far (before they are bound anew, and when the store goes). */
export function stopPulses(): void {
  for (const s of pulses) s.kill();
  pulses.clear();
}

export function bindStoreItems(view: UiTree, size: StoreItemSize, items: readonly ItemView[], state: (v: ItemView) => ButtonState, icons: ReadonlyMap<string, ImageRef>, loc: Pick<Loc, "t">, vfx: ReadonlyMap<string, UiTree | null> = new Map()): boolean {
  const root = view.root;
  for (const p of STORE_OFF) off(at(root, p));
  for (const [p, s] of ROOTS) setActive(root.find(p), s === size);
  for (const [s, p] of Object.entries(SCROLL_OF)) setActive(root.find(p), Number(s) === size);
  off(at(root, GROUP.special.root));
  off(at(root, GROUP.surge.root));
  const scroll = SCROLL_OF[size];
  if (!scroll) return false;
  const proto = listItemOf(view, scroll);
  stopPulses();
  root.find(itemsContent(scroll)).children = items.map((v) => {
    const w = proto.clone();
    bindItemWidget(w, v, state(v), icons, loc, vfx);
    return w;
  });
  return true;
}

/** the group pages' parts: the page row, the card lists, the large special offer card, the Sorcery Surge title */
export const GROUP = {
  special: {
    root: "Overlay Canvas/Special Offer Root",
    pages: "Overlay Canvas/Special Offer Root/Special Offer Tab Canvas/Special Offer Tab Scroll View",
    list: "Overlay Canvas/Special Offer Root/Special Store Item Scroll View",
    /** a magic leap page's cards */
    magicLeap: "Overlay Canvas/Special Offer Root/Magic Leap  Item Scroll View ",
    large: "Overlay Canvas/Special Offer Root/Special Store Item Scroll View/Mask/Viewport/StoreItemWidget_SpecialOfferV2",
  },
  surge: {
    root: "Overlay Canvas/HyperDrive Root",
    pages: "Overlay Canvas/HyperDrive Root/Tab Canvas/Tab Scroll View",
    list: "Overlay Canvas/HyperDrive Root/item Scroll View ",
    title: "Overlay Canvas/HyperDrive Root/item Scroll View /bundleName/title",
  },
} as const;
/** the gap between the large special offer card and the list below it (canvas units) */
const LARGE_CARD_GAP = 18;

/** a group page as it shows */
export interface GroupPageView {
  kind: PageGroup;
  /** the page row and the selected page */
  pages: readonly TabView[];
  page: number;
  /** a magic leap page: its own card list */
  magicLeap: boolean;
  cards: readonly ItemView[];
  /** the special offer shown large above the list */
  large: ItemView | null;
  /** the Sorcery Surge page's title */
  title: string;
}

/** The scroll view a group page lists its cards in. */
export const groupList = (g: Pick<GroupPageView, "kind" | "magicLeap">): string => (g.kind === "surge" ? GROUP.surge.list : g.magicLeap ? GROUP.special.magicLeap : GROUP.special.list);

const largeTemplates = new WeakMap<UiTree, { node: UiNode; parent: UiNode; padTop: number }>();

/**
 * Shows a group's page in place of the item lists: its root (the other lists off), its page row, its cards and, for the
 * special offers, the large card at the head of the list (it scrolls with the list: the list starts below it).
 */
export function bindGroupPage(view: UiTree, g: GroupPageView, state: (v: ItemView) => ButtonState, icons: ReadonlyMap<string, ImageRef>, loc: Pick<Loc, "t">, vfx: ReadonlyMap<string, UiTree | null> = new Map()): void {
  const root = view.root;
  for (const p of STORE_OFF) off(at(root, p));
  for (const [p] of ROOTS) setActive(root.find(p), false);
  for (const p of Object.values(SCROLL_OF)) setActive(root.find(p), false);
  setActive(root.find(GROUP.special.root), g.kind === "special");
  setActive(root.find(GROUP.surge.root), g.kind === "surge");
  const parts = g.kind === "special" ? GROUP.special : GROUP.surge;
  fillTabs(view, parts.pages, g.pages, g.page, icons, loc);
  const list = groupList(g);
  if (g.kind === "special") {
    setActive(root.find(GROUP.special.list), !g.magicLeap);
    setActive(root.find(GROUP.special.magicLeap), g.magicLeap);
  } else setText(root.find(GROUP.surge.title), g.title);
  const proto = listItemOf(view, list);
  stopPulses();
  root.find(itemsContent(list)).children = g.cards.map((v) => {
    const w = proto.clone();
    bindItemWidget(w, v, state(v), icons, loc, vfx);
    return w;
  });
  if (g.kind === "special") placeLarge(view, g, state, icons, loc, vfx);
}

/** The large special offer card: in the list's content, out of its layout, the list's cells starting below it. */
function placeLarge(view: UiTree, g: GroupPageView, state: (v: ItemView) => ButtonState, icons: ReadonlyMap<string, ImageRef>, loc: Pick<Loc, "t">, vfx: ReadonlyMap<string, UiTree | null>): void {
  let kept = largeTemplates.get(view);
  const content = view.root.find(itemsContent(GROUP.special.list));
  const grid = content.component("GridLayout");
  if (!kept) {
    const node = view.root.find(GROUP.special.large);
    kept = { node, parent: node.parent!, padTop: grid?.padding.top ?? 0 };
    kept.parent.children = kept.parent.children.filter((c) => c !== node);
    largeTemplates.set(view, kept);
  }
  if (grid) grid.padding.top = kept.padTop;
  const was = largeOf.get(view);
  if (was) content.children = content.children.filter((c) => c !== was);
  largeOf.delete(view);
  if (!g.large || g.magicLeap) return;
  const w = kept.node.clone();
  bindItemWidget(w, g.large, state(g.large), icons, loc, vfx);
  const h = w.rect?.sizeDelta.y ?? 0;
  if (w.rect) w.rect = { ...w.rect, anchorMin: { x: 0.5, y: 1 }, anchorMax: { x: 0.5, y: 1 }, pivot: { x: 0.5, y: 0.5 }, anchoredPosition: { x: 0, y: -(h / 2 + LARGE_CARD_GAP) } };
  w.components.push({ kind: "LayoutElement", enabled: true, ignore: true, minW: -1, minH: -1, prefW: -1, prefH: -1, flexW: -1, flexH: -1 } as never);
  if (grid) grid.padding.top = kept.padTop + h + LARGE_CARD_GAP;
  content.children.unshift(w);
  largeOf.set(view, w);
}

const largeOf = new WeakMap<UiTree, UiNode>();
/** The large special offer card shown now (its own taps). */
export const largeCard = (view: UiTree): UiNode | undefined => {
  const w = largeOf.get(view);
  return w && view.root.find(itemsContent(GROUP.special.list)).children[0] === w ? w : undefined;
};

/** the store view's scroll views keep their viewport under a mask */
export const itemsViewport = (scroll: string): string => `${scroll}/Mask/Viewport`;
export const itemsContent = (scroll: string): string => `${scroll}/Mask/Viewport/Content`;

/** The scroll view listing a tab's items. */
export const itemsScroll = (size: StoreItemSize): string | undefined => SCROLL_OF[size];

/** The images a list of item widgets draws (main images, previews, price icons), to locate before binding. */
export const itemIcons = (views: readonly ItemView[]): string[] =>
  views.flatMap((v) => [v.image, v.priceIcon, ...(v.stamp ? [v.stamp.badge] : []), ...v.previews.map((p) => p.icon)]).filter((s) => s.includes("/"));

export const PACK = {
  list: "Overlay Canvas/All Items Root/Scroll View Canvas/Scroll View",
  content: "Overlay Canvas/All Items Root/Scroll View Canvas/Scroll View/Viewport/Content",
  allItems: "Overlay Canvas/All Items Root",
  continue: "Overlay Canvas/Continue Button",
  again: "Overlay Canvas/Panel/Buy Again Container",
  againButtons: "Overlay Canvas/Panel/Buy Again Container/Buy Again/StoreBuyButtonsV2",
  fastForward: "Overlay Canvas/Fast Forward Button",
  groupCount: "Overlay Canvas/Pack Group Count",
  units: "Overlay Canvas/All Units Upgraded",
  unitsList: "Overlay Canvas/All Units Upgraded/Scroll View Canvas/Scroll View",
  unitsContent: "Overlay Canvas/All Units Upgraded/Scroll View Canvas/Scroll View/Viewport/Content",
  hyperdrive: "Overlay Canvas/HyperDriveRewardsInfo",
  hyperdriveList: "Overlay Canvas/HyperDriveRewardsInfo/Unlocked Features Scroll View Canvas/Scroll View",
  hyperdriveContent: "Overlay Canvas/HyperDriveRewardsInfo/Unlocked Features Scroll View Canvas/Scroll View/Viewport/Content",
  hudItems: "Overlay Canvas/Hud Item Container",
} as const;
/** the pack opening view's parts no pack shows here: its video chest, its progressive chest text */
const PACK_OFF = ["Overlay Canvas/progressivTextMessage", "Overlay Canvas/video reward", "Overlay Canvas/Panel/Open Ad Chest"];

/** what the pack opening's flow shows (screens/pack-flow.ts PackFlowUi) */
export interface PackPages {
  fastForward: boolean;
  continue: boolean;
  groupLabel: { revealed: number; total: number } | null;
  summary: boolean;
  units: boolean;
  hyperdrive: boolean;
  lineAlpha: readonly number[];
}

/** Shows the pack opening's pages and buttons as its flow has them now. */
export function bindPackPages(view: UiTree, ui: PackPages): void {
  const root = view.root;
  for (const p of PACK_OFF) off(at(root, p));
  setActive(root.find(PACK.fastForward), ui.fastForward);
  setActive(root.find(PACK.continue), ui.continue);
  setActive(root.find(PACK.groupCount), ui.groupLabel !== null);
  // the revealed cards over all the pack's cards
  if (ui.groupLabel) setText(root.find(PACK.groupCount), `${ui.groupLabel.revealed} / ${ui.groupLabel.total}`);
  setActive(root.find(PACK.allItems), ui.summary);
  setActive(root.find(PACK.units), ui.units);
  setActive(root.find(PACK.hyperdrive), ui.hyperdrive);
  root.find(PACK.hyperdriveContent).children.forEach((line, i) => {
    const group = line.component("CanvasGroup");
    if (group) group.alpha = ui.lineAlpha[i] ?? 0;
  });
}

/** The Sorcery Surge progress lines the pack granted, one list item each (each starts hidden: its fade shows it). */
export function bindHyperdriveLines(view: UiTree, lines: readonly string[]): void {
  const proto = listItemIn(view, PACK.hyperdriveList);
  view.root.find(PACK.hyperdriveContent).children = lines.map((text) => {
    const item = proto.clone();
    setActive(item, true);
    const label = [...walkAll(item)].find((n) => n.component("Text"));
    if (label) setText(label, text);
    for (const n of walkAll(item)) if (n !== item && n.component("RawImage")) setActive(n, false);
    let group = item.component("CanvasGroup");
    if (!group) item.components.push((group = { kind: "CanvasGroup", enabled: true, alpha: 0, ignoreParentGroups: false } as never));
    group.alpha = 0;
    return item;
  });
}

function* walkAll(n: UiNode): Generator<UiNode> {
  yield n;
  for (const c of n.children) yield* walkAll(c);
}
const PACK_ITEM_OFF = ["Chance Icon", "Exclusive Container", "Club Exclusive Container", "Icon/InventoryItemIconWidget/Overlay 1", "Icon/InventoryItemIconWidget/Overlay 2"];

/** a granted item as the summary lists it */
export interface GrantedView {
  icon: string;
  count: bigint;
  /** the player's count of it toward its next goal ("12 / 145": a character's shards toward its next star, a spell's
   *  toward its next level, an outfit's toward its count), shown on the item's alert; null: no goal */
  goal?: string | null;
  /** gear a unit of the player's can use (its marker shows) */
  gear?: boolean;
}

/** the alert an item with a goal shows: its background and text colours */
export const GOAL_ALERT = { background: [0, 0.6039216, 0.1568628, 1] as Rgba, text: [0.9960784, 0.9725490, 0.8941177, 1] as Rgba };

/** The pack's two lists (the granted items' summary, the upgraded units) scroll up and down, as their scroll views do
 *  (a summary taller than its view: 20 items at a wide screen's scale show their last row once scrolled). */
export function packScrolls(view: UiTree): VerticalScroll[] {
  return [PACK.list, PACK.unitsList].map((list) => new VerticalScroll(view.root.find(`${list}/Viewport`), view.root.find(`${list}/Viewport/Content`)));
}

/** Fills the pack opening summary: the granted items, CONTINUE, and OPEN AGAIN with the item's buttons (null: none). */
export function bindPackSummary(view: UiTree, granted: readonly GrantedView[], again: { item: ItemView; state: ButtonState } | null, icons: ReadonlyMap<string, ImageRef>, loc: Pick<Loc, "t">): void {
  const root = view.root;
  const proto = listItemOf(view, PACK.list);
  root.find(PACK.content).children = granted.map((g) => {
    const item = proto.clone();
    setActive(item, true);
    for (const p of PACK_ITEM_OFF) off(at(item, p));
    // the emote image the item's icon sits in: empty for items, and an empty image draws white
    for (const c of item.find("Icon").components) if (c.kind === "RawImage") c.enabled = false;
    showTexture(item.find("Icon/InventoryItemIconWidget/Icon"), icons.get(g.icon));
    setText(item.find("Label"), abbreviated(g.count));
    setActive(item.find("CanUseGearIndicator"), g.gear === true);
    const alert = item.find("Alert Background");
    setActive(alert, !!g.goal);
    if (g.goal) {
      const bg = alert.component("Image");
      if (bg) bg.color = [...GOAL_ALERT.background];
      const label = alert.find("Alert Label");
      setText(label, g.goal);
      const t = label.component("Text");
      if (t) t.color = [...GOAL_ALERT.text];
    }
    return item;
  });
  setActive(root.find(PACK.again), again !== null);
  if (again) bindBuyButtons(root.find(PACK.againButtons), again.item, again.state, icons, loc);
}

/** What the store shows (tests, end-to-end hooks): per widget its name, limit line and button text. */
export function storeTexts(view: UiTree, size: StoreItemSize, list?: string): { name: string; limit: string; button: string; stamp: string | null }[] {
  const scroll = list ?? SCROLL_OF[size];
  if (!scroll) return [];
  return view.root.find(itemsContent(scroll)).children.map((w) => {
    const label = (n: UiNode | undefined) => (n && n.active ? textOf(n) : "");
    const b = buyButtonsOf(w);
    const shown = b?.children.find((c) => c.active && c.name !== "Badge");
    const btnText = !shown ? "" : [...walk(shown)].filter((n) => n.active && n.component("Text") && n.name !== "Badge").map((n) => textOf(n)).join(" ");
    const badge = refNode(w, w, "_stampBadge");
    return { name: label(named(w, WIDGET.name)), limit: label(child(w, WIDGET.bottom)), button: btnText, stamp: badge?.active ? label(refNode(w, w, "_stampCountLabel")) : null };
  });
}

function* walk(n: UiNode): Generator<UiNode> {
  yield n;
  for (const c of n.children) if (c.active) yield* walk(c);
}
