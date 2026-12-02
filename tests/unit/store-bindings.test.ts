import { describe, expect, test } from "vitest";
import { Loc } from "../../src/content/loc";
import { StoreItemSize } from "../../src/gen/serverproto_pb";
import { bindItemWidget, bindHyperdriveLines, bindPackPages, bindPackSummary, bindStoreItems, bindTabs, confirmWaitMs, GOAL_ALERT, PACK, SCROLL_OF, storeTexts, TABS } from "../../src/screens/store-bindings";
import type { ItemView } from "../../src/screens/store-data";
import { textOf, type ImageRef } from "../../src/ui/tree";
import { build, image, label, other, raw, view } from "../support/ui-tree";

const loc = new Loc(
  new Map([
    ["BUTTON_CONFIRM", "CONFIRM"],
    ["STORE_BUY_FREE_ITEM_BUTTON", "FREE"],
    ["STORE_TAB_FREE", "FREE"],
    ["STORE_ITEM_CONTENT_PREVIEW_OVERFLOW", "+{0} MORE!"],
    ["VIP_STORE_ITEM_INITIAL_GEMS", "UPFRONT GEMS"],
    ["VIP_STORE_ITEM_DAILY_GEMS", "DAILY GEMS"],
    ["VIP_STORE_ITEM_TOTAL_GEMS", "TOTAL GEMS"],
    ["TIME_SUFFIX_DAY", "d"],
    ["TIME_SUFFIX_HOUR", "h"],
    ["TIME_SUFFIX_MINUTE", "m"],
    ["TIME_SUFFIX_SECOND", "s"],
  ]),
);
const NOW = 1_800_000_000;
const icons = new Map<string, ImageRef>([
  ["icons/gems", { bundle: "icons", pathId: 1n }],
  ["art/pack", { bundle: "art", pathId: 2n }],
  ["icons/shard", { bundle: "icons", pathId: 3n }],
]);

const withComponent = <T extends { components: unknown[]; children: { name: string }[] }>(n: T, c: unknown, widget = false): T => {
  n.components.push(c);
  if (widget) {
    // the prefab names one node "Timer/Sticker Root" (a slash in the name) and the bottom bar "BG (1)"
    n.children.find((x) => x.name === "Sticker Root")!.name = "Timer/Sticker Root";
    n.children.find((x) => x.name === "Bottom BG")!.name = "BG (1)";
  }
  return n;
};
const widget = (max = 2) =>
  withComponent(build("StoreItemWidget_MediumV2", {
    "Main Image": [raw()],
    "Pack name label": [label()],
    "Pack subtitle label": [label()],
    "Sticker Root/Sticker/Sticker Label": [label()],
    "Sticker Root/Timer/Timer Label": [label()],
    "Bottom BG": [image()],
    "StoreBuyButtons/CostButton/Cost Text": [label()],
    "StoreBuyButtons/CostButton/Cost Text/Cost Image": [raw()],
    "-StoreBuyButtons/CostButton/confirm text": [label("CONFIRM")],
    "-StoreBuyButtons/CostButton/cooldown text": [label()],
    "-StoreBuyButtons/Get button/TEXT": [label("BUTTON")],
    "-StoreBuyButtons/Get button/cooldown text": [label()],
    "-StoreBuyButtons/Ad Button/cooldown text": [label()],
    "-StoreBuyButtons/Real Currency Purchase Button/TEXT": [label()],
    "StoreBuyButtons/Badge": [image()],
    "VIP/Initial Gems/Gem Count": [label()],
    "VIP/Initial Gems/Title Label": [label()],
    "VIP/Daily Gems/Gem Count": [label()],
    "VIP/Daily Gems/Title Label": [label()],
    "VIP/Total Gems/Gem Count": [label()],
    "VIP/Total Gems/Title Label": [label()],
    "Content Previews/StoreItemContentPreview/InventoryItemIconWidget/Icon": [raw()],
    "Content Previews/StoreItemContentPreview/Preview Label": [label()],
    "Content Previews/StoreItemContentPreview/Chance Icon": [image()],
    "Content Preview Overflow/Label": [label()],
    "Bottom label": [label()],
    "CostOverrideInfo": [label()],
    "StampBadge/icon": [raw()],
  }), other("StoreItemWidget", { numberRefs: { _maxContentPreviews: max } }), true);

const priced = (extra: Partial<ItemView> = {}): ItemView => ({
  id: 5n,
  name: "THE CLAW",
  sticker: "EVENT EXCLUSIVE",
  subtitle: "",
  image: "art/pack",
  previews: [
    { itemId: 77n, icon: "icons/shard", range: "10 - 120" },
    { itemId: 31n, icon: "icons/gems", range: "50" },
    { itemId: 13n, icon: "icons/gold", range: "5" },
  ],
  limit: "0 / 30 AVAILABLE",
  button: { kind: "cost", itemId: 31n, count: 800n },
  price: "800",
  priceIcon: "icons/gems",
  cooldown: null,
  expiry: null,
  vip: null,
  locked: false,
  suppressConfirm: false,
  vfx: "",
  friendGift: false,
  secondary: "",
  offerWall: false,
  ...extra,
});
const at = (n: ReturnType<typeof widget>, p: string) => n.find(p);

describe("item widget", () => {
  test("the sticker stands at the root's start while the timer is hidden, at its prefab place while it shows", () => {
    const w = widget();
    const root = w.children.find((c) => c.name === "Timer/Sticker Root")!;
    root.find("Sticker").rect!.anchoredPosition = { x: 188, y: 0 };
    bindItemWidget(w, priced(), { confirming: false, now: NOW }, icons, loc);
    expect(root.find("Sticker").rect!.anchoredPosition).toEqual({ x: 0, y: 0 });
    // bound again with a timer: back where the prefab has it (the widget kept it when it was set up)
    bindItemWidget(w, priced({ expiry: NOW + 600 }), { confirming: false, now: NOW }, icons, loc);
    expect(root.find("Timer").active).toBe(true);
    expect(root.find("Sticker").rect!.anchoredPosition).toEqual({ x: 188, y: 0 });
    bindItemWidget(w, priced(), { confirming: false, now: NOW }, icons, loc);
    expect(root.find("Sticker").rect!.anchoredPosition).toEqual({ x: 0, y: 0 });
  });

  test("texts, image, price button, previews up to the widget's count with the rest counted, the limit line", () => {
    const w = widget();
    bindItemWidget(w, priced(), { confirming: false, now: NOW }, icons, loc);
    expect(textOf(at(w, "Pack name label"))).toBe("THE CLAW");
    expect(at(w, "Pack subtitle label").active).toBe(false);
    expect(textOf(w.children.find((c) => c.name === "Timer/Sticker Root")!.find("Sticker/Sticker Label"))).toBe("EVENT EXCLUSIVE");
    expect(w.children.find((c) => c.name === "Timer/Sticker Root")!.find("Timer").active).toBe(false);
    expect(w.children.find((c) => c.name === "BG (1)")!.active).toBe(true);
    expect(at(w, "Main Image").component("RawImage")!.texture).toEqual({ bundle: "art", pathId: 2n });
    expect(textOf(at(w, "StoreBuyButtons/CostButton/Cost Text"))).toBe("800");
    expect(at(w, "StoreBuyButtons/CostButton/confirm text").active).toBe(false);
    expect(at(w, "StoreBuyButtons/Get button").active).toBe(false);
    expect(at(w, "StoreBuyButtons/Badge").active).toBe(false);
    expect(at(w, "CostOverrideInfo").active).toBe(false);
    const previews = at(w, "Content Previews").children;
    expect(previews.map((p) => textOf(p.find("Preview Label")))).toEqual(["10 - 120", "50"]);
    expect(previews[0]!.find("Chance Icon").active).toBe(false);
    expect(textOf(at(w, "Content Preview Overflow/Label"))).toBe("+1 MORE!");
    expect(textOf(at(w, "Bottom label"))).toBe("0 / 30 AVAILABLE");
    expect(at(w, "VIP").active).toBe(false);
  });

  test("CONFIRM in place of the price while waiting for the second tap; FREE; a cooldown's time left; VIP gems", () => {
    const w = widget();
    bindItemWidget(w, priced(), { confirming: true, now: NOW }, icons, loc);
    expect(at(w, "StoreBuyButtons/CostButton/Cost Text").active).toBe(false);
    expect(textOf(at(w, "StoreBuyButtons/CostButton/confirm text"))).toBe("CONFIRM");
    expect(at(w, "StoreBuyButtons/CostButton/confirm text").active).toBe(true);

    const f = widget();
    bindItemWidget(f, priced({ button: { kind: "free" }, price: "", priceIcon: "" }), { confirming: false, now: NOW }, icons, loc);
    expect(at(f, "StoreBuyButtons/CostButton").active).toBe(false);
    expect(at(f, "StoreBuyButtons/Get button").active).toBe(true);
    expect(textOf(at(f, "StoreBuyButtons/Get button/TEXT"))).toBe("FREE");

    const c = widget();
    bindItemWidget(c, priced({ button: { kind: "free" }, cooldown: NOW + 86340 }), { confirming: false, now: NOW }, icons, loc);
    expect(at(c, "StoreBuyButtons/Get button/TEXT").active).toBe(false);
    expect(textOf(at(c, "StoreBuyButtons/Get button/cooldown text"))).toBe("23h 59m");

    const v = widget();
    bindItemWidget(v, priced({ vip: { initial: "1,000", daily: "150", total: "5,500" } }), { confirming: false, now: NOW }, icons, loc);
    expect(at(v, "VIP").active).toBe(true);
    expect(textOf(at(v, "VIP/Daily Gems/Gem Count"))).toBe("150");
    expect(textOf(at(v, "VIP/Total Gems/Title Label"))).toBe("TOTAL GEMS");
  });
});

const MEDIUM = SCROLL_OF[StoreItemSize.MEDIUM_STORE_ITEM_SIZE]!;
const SQUARE = SCROLL_OF[StoreItemSize.SQUARE_STORE_ITEM_SIZE]!;
const storeView = () =>
  view(
    "ui_view_storeview",
    build("StoreView", {
      [MEDIUM]: [other("WrappedScrollRect", { prefabRefs: { _listItem: "w:1" } })],
      [`${MEDIUM}/Mask/Viewport/Content`]: [],
      [SQUARE]: [other("WrappedScrollRect", { prefabRefs: { _listItem: "w:1" } })],
      [`${SQUARE}/Mask/Viewport/Content`]: [],
      [SCROLL_OF[StoreItemSize.THIN_STORE_ITEM_SIZE]!]: [],
      [SCROLL_OF[StoreItemSize.WIDE_STORE_ITEM_SIZE]!]: [],
      [SCROLL_OF[StoreItemSize.VIP_STORE_ITEM_SIZE]!]: [],
      [SCROLL_OF[StoreItemSize.PASSPORT_STORE_ITEM_SIZE]!]: [],
      "Overlay Canvas/HyperDrive Root": [],
    }),
    { "w:1": widget() },
  );

describe("store view", () => {
  test("the tab's size picks its scroll view (the others off); one widget per item", () => {
    const v = storeView();
    expect(bindStoreItems(v, StoreItemSize.MEDIUM_STORE_ITEM_SIZE, [priced(), priced({ name: "BUCKET" })], () => ({ confirming: false, now: NOW }), icons, loc)).toBe(true);
    expect(v.root.find(MEDIUM).active).toBe(true);
    expect(v.root.find(SQUARE).active).toBe(false);
    expect(v.root.find("Overlay Canvas/HyperDrive Root").active).toBe(false);
    expect(storeTexts(v, StoreItemSize.MEDIUM_STORE_ITEM_SIZE)).toEqual([
      { name: "THE CLAW", limit: "0 / 30 AVAILABLE", button: "800", stamp: null },
      { name: "BUCKET", limit: "0 / 30 AVAILABLE", button: "800", stamp: null },
    ]);
    expect(bindStoreItems(v, StoreItemSize.MAGIC_LEAP, [], () => ({ confirming: false, now: NOW }), icons, loc)).toBe(false);
  });

  test("an item's effect prefab goes into its widget just above the main image, its pivot on the widget's", () => {
    const v = storeView();
    const fx = view("store_po_store_item_01", build("PO_store_item_01", {}));
    bindStoreItems(v, StoreItemSize.MEDIUM_STORE_ITEM_SIZE, [priced({ vfx: "store_po_store_item_01/PO_store_item_01" }), priced()], () => ({ confirming: false, now: NOW }), icons, loc, new Map([["store_po_store_item_01/PO_store_item_01", fx]]));
    const [first, second] = v.root.find(`${MEDIUM}/Mask/Viewport/Content`).children;
    const names = first!.children.map((c) => c.name);
    expect(names.indexOf("PO_store_item_01")).toBe(names.indexOf("Main Image") + 1);
    expect(first!.children[names.indexOf("PO_store_item_01")]!.rect!.anchoredPosition).toEqual({ x: 0, y: 0 });
    expect(second!.children.some((c) => c.name === "PO_store_item_01")).toBe(false);
  });

  test("the tab column: one tab per shown tab, the selected one in its colour and glow, FREE where a free item waits", () => {
    const tab = withComponent(build("Store Ui Tab", {
      "Tab/Background": [image()],
      glow: [raw()],
      Icon: [raw()],
      "Icon/Badge": [image()],
      "Free Indicator/Free Label": [label()],
    }), other("StoreUiTab", { colorRefs: { _selectedColor: [1, 0, 0, 1], _unselectedColor: [0, 0, 1, 1] } }));
    const tabs = view("ui_view_storetabview", build("StoreTabView", { [TABS.scroll]: [other("WrappedScrollRect")], [`${TABS.content}/Store Ui Tab`]: [], [TABS.unused]: [] }));
    tabs.root.find(TABS.content).children = [tab];
    bindTabs(tabs, [{ id: 1n, icon: "icons/gems", free: false }, { id: 2n, icon: "icons/gems", free: true }], 1, icons, loc);
    const shown = tabs.root.find(TABS.content).children;
    expect(shown).toHaveLength(2);
    expect(shown[1]!.find("Tab/Background").component("Image")!.color).toEqual([1, 0, 0, 1]);
    expect(shown[0]!.find("Tab/Background").component("Image")!.color).toEqual([0, 0, 1, 1]);
    expect(shown.map((t) => t.find("glow").active)).toEqual([false, true]);
    expect(shown.map((t) => t.find("Free Indicator").active)).toEqual([false, true]);
    expect(tabs.root.find(TABS.unused).active).toBe(false);
  });
});

describe("pack opening", () => {
  test("the granted items with their counts, CONTINUE, and OPEN AGAIN with the item's button when it can be bought again", () => {
    const item = build("PackOpeningInventoryItemListItem", { "Icon/InventoryItemIconWidget/Icon": [raw()], Label: [label()], "Alert Background": [image()], "Alert Background/Alert Label": [label()], CanUseGearIndicator: [image()] });
    const again = build("x", {
      "StoreBuyButtonsV2/CostButton/Cost Text": [label()],
      "StoreBuyButtonsV2/CostButton/Cost Text/Cost Image": [raw()],
      "-StoreBuyButtonsV2/CostButton/confirm text": [label()],
      "-StoreBuyButtonsV2/Get button/TEXT": [label()],
    });
    const v = view(
      "ui_view_packopeningview",
      build("PackOpeningView", {
        [PACK.list]: [other("WrappedScrollRect", { prefabRefs: { _listItem: "p:1" } })],
        [`${PACK.content}`]: [],
        [`${PACK.continue}/Text`]: [label()],
        "Overlay Canvas/Fast Forward Button": [],
        [PACK.againButtons]: [],
      }),
      { "p:1": item },
    );
    v.root.find(PACK.againButtons).children = again.find("StoreBuyButtonsV2").children;
    bindPackSummary(v, [{ icon: "icons/gems", count: 19640n }, { icon: "icons/shard", count: 2n }], { item: priced(), state: { confirming: false, now: NOW } }, icons, loc);
    const items = v.root.find(PACK.content).children;
    expect(items.map((i) => textOf(i.find("Label")))).toEqual(["19,640", "2"]);
    expect(items[0]!.find("Alert Background").active).toBe(false);
    expect(items[0]!.find("CanUseGearIndicator").active).toBe(false);
    expect(v.root.find(PACK.again).active).toBe(true);
    expect(textOf(v.root.find(`${PACK.againButtons}/CostButton/Cost Text`))).toBe("800");
    bindPackSummary(v, [], null, icons, loc);
    expect(v.root.find(PACK.again).active).toBe(false);
    // an item with a next goal shows the player's count toward it on its alert (green, cream text); usable gear its marker
    bindPackSummary(v, [{ icon: "icons/shard", count: 5n, goal: "12 / 145" }, { icon: "icons/gems", count: 1n, gear: true }], null, icons, loc);
    const [shard, gear] = v.root.find(PACK.content).children;
    expect(shard!.find("Alert Background").active).toBe(true);
    expect(textOf(shard!.find("Alert Background/Alert Label"))).toBe("12 / 145");
    expect(shard!.find("Alert Background").component("Image")?.color).toEqual(GOAL_ALERT.background);
    expect(shard!.find("CanUseGearIndicator").active).toBe(false);
    expect(gear!.find("Alert Background").active).toBe(false);
    expect(gear!.find("CanUseGearIndicator").active).toBe(true);
  });

  test("the pack opening's pages and buttons follow its flow; the Sorcery Surge lines start hidden and fade by their alpha", () => {
    const line = build("PlayerLevelUpFeatureUnlockedListItem", { Label: [label()], Icon: [raw()] });
    const v = view(
      "ui_view_packopeningview",
      build("PackOpeningView", {
        [`${PACK.continue}/Text`]: [label()],
        [`${PACK.fastForward}/Text`]: [label()],
        [PACK.groupCount]: [label()],
        [PACK.allItems]: [],
        [PACK.units]: [],
        [PACK.hyperdriveList]: [other("WrappedScrollRect", { prefabRefs: { _listItem: "p:2" } })],
        [PACK.hyperdriveContent]: [],
        "Overlay Canvas/video reward": [],
      }),
      { "p:2": line },
    );
    bindHyperdriveLines(v, ["a", "b"]);
    const lines = v.root.find(PACK.hyperdriveContent).children;
    expect(lines.map((l) => textOf(l.find("Label")))).toEqual(["a", "b"]);
    expect(lines.map((l) => l.component("CanvasGroup")?.alpha)).toEqual([0, 0]);
    bindPackPages(v, { fastForward: true, continue: false, groupLabel: { revealed: 2, total: 7 }, summary: false, units: false, hyperdrive: true, lineAlpha: [1, 0.5] });
    expect(v.root.find(PACK.fastForward).active).toBe(true);
    expect(v.root.find(PACK.continue).active).toBe(false);
    expect(textOf(v.root.find(PACK.groupCount))).toBe("2 / 7");
    expect(v.root.find(PACK.hyperdrive).active).toBe(true);
    expect(v.root.find("Overlay Canvas/video reward").active).toBe(false);
    expect(lines.map((l) => l.component("CanvasGroup")?.alpha)).toEqual([1, 0.5]);
  });

  test("a price button waits for its confirming tap as long as its confirmation component says", () => {
    const v = build("V", { "Widget/StoreBuyButtons/CostButton": [other("ButtonConfirmation", { numberRefs: { _confirmTimeoutSeconds: 2.5 } })], Other: [] });
    expect(confirmWaitMs(v.find("Widget/StoreBuyButtons/CostButton"))).toBe(2500);
    expect(confirmWaitMs(v)).toBe(2500);
    expect(() => confirmWaitMs(v.find("Other"))).toThrow(/no confirmation component/);
  });
});
