import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { Loc, parseLoc } from "../../src/content/loc";
import { localizeView } from "../../src/ui/localize";
import { InventoryItemSchema, PlayerSchema, type Player } from "../../src/gen/serverproto_pb";
import { HOME_RAIDS } from "../../src/screens/home-raids";
import {
  applyHomeBindings,
  applyHudBindings,
  GEMS,
  GOLD,
  HOME_HIDDEN,
  HUD_GRID,
  HUD_ITEM,
  HUD_ITEM_HIDDEN,
  HUD_ITEM_UNUSED,
  HUD_BACK,
  HUD_HOME,
  homeTexts,
  NAME_PATH,
  LEVEL_PATH,
  SHORT_LEVEL_PATH,
} from "../../src/screens/home-bindings";
import type { BoundHud } from "../../src/screens/hud-config";
import { textOf, UiNode, type UiComponent, type UiTree } from "../../src/ui/tree";

const text = (s: string): UiComponent => ({
  type: "Label",
  enabled: true,
  kind: "Text",
  text: s,
  font: null,
  material: null,
  size: 10,
  autoSize: false,
  sizeMin: 10,
  sizeMax: 10,
  color: [1, 1, 1, 1],
  halign: 1,
  valign: 256,
  style: 0,
  spacing: 0,
  lineSpacing: 0,
  wrap: false,
  margin: [0, 0, 0, 0],
});
const raw: UiComponent = { type: "RawImage", enabled: true, kind: "RawImage", texture: null, color: [1, 1, 1, 1], uvRect: { x: 0, y: 0, w: 1, h: 1 } };

/** A tree holding exactly the given paths (every node a label, so any of them can be bound). */
function treeOf(rootName: string, paths: string[], inactive: string[] = []): UiTree {
  const root = new UiNode({ name: rootName, active: true, rect: null, components: [], children: [] });
  for (const path of paths) {
    let at = root;
    let sofar = "";
    for (const name of path.split("/")) {
      sofar = sofar ? `${sofar}/${name}` : name;
      let next = at.children.find((c) => c.name === name);
      if (!next) {
        next = new UiNode({ name, active: !inactive.includes(sofar), rect: null, components: [text(`placeholder ${name}`)], children: [] });
        at.children.push(next);
      }
      at = next;
    }
  }
  return { bundle: "b", path: "p", root, prefabs: {} };
}

const LOC_EN = ["HOME_PLAYER_LEVEL|PLAYER LEVEL {0}", "HOME_INBOX|INBOX", "HOME_INVENTORY|COLLECTION", "ONLY_EN|english"].join("\n");
/** a fixed label of the home view: its Loc key comes from the view's localized-fields list */
const INBOX_LABEL = "Overlay Canvas/Inbox/Inbox Label";

function player(): Player {
  return create(PlayerSchema, {
    username: "Tester",
    level: 42n,
    itemInventory: [create(InventoryItemSchema, { id: BigInt(GOLD), count: 4_751_234n }), create(InventoryItemSchema, { id: BigInt(GEMS), count: 20_000n })],
  });
}

function views() {
  const home = treeOf(
    "HomeView",
    [LEVEL_PATH, SHORT_LEVEL_PATH, NAME_PATH, INBOX_LABEL, ...HOME_HIDDEN.map((h) => h.path), HOME_RAIDS.noClub, HOME_RAIDS.subtitle, HOME_RAIDS.timer],
    [SHORT_LEVEL_PATH, NAME_PATH],
  );
  const hud = treeOf("HudView", [
    `${HUD_GRID}/${HUD_ITEM}/Icon`,
    `${HUD_GRID}/${HUD_ITEM}/Label`,
    `${HUD_GRID}/${HUD_ITEM}/PlusButton`,
    `${HUD_GRID}/${HUD_ITEM_UNUSED}/Label`,
    ...HUD_ITEM_HIDDEN.map((h) => `${HUD_GRID}/${HUD_ITEM}/${h.path}`),
    HUD_BACK,
    HUD_HOME,
    "Overlay Canvas/Settings Button",
    "Flyup Particle Canvas",
  ]);
  hud.root.find(`${HUD_GRID}/${HUD_ITEM}/Icon`).components = [raw];
  home.root.find(INBOX_LABEL).components = [{ ...text("INBOX MORE TEXT"), locKey: "HOME_INBOX" } as UiComponent];
  return { home, hud };
}

describe("Loc", () => {
  test("parses key|text lines as the server reads them", () => {
    const m = parseLoc("A|one\r\nB|two|parts\nno separator\n\nC|\n");
    expect([...m]).toEqual([
      ["A", "one"],
      ["B", "two|parts"],
      ["C", ""],
    ]);
  });

  test("formats {n} arguments, falls back to English, then to the key", () => {
    const loc = new Loc(parseLoc("HOME_PLAYER_LEVEL|NIVEAU {0}"), parseLoc(LOC_EN));
    expect(loc.t("HOME_PLAYER_LEVEL", 7)).toBe("NIVEAU 7");
    expect(loc.t("ONLY_EN")).toBe("english");
    expect(loc.t("MISSING_KEY")).toBe("MISSING_KEY");
  });
});

/** the home screen's header as the table resolves it: gold and gems, settings at the right */
const homeHeader = (icons: BoundHud["icons"] = new Map()): BoundHud => ({ shown: { back: false, right: "settings", items: [{ itemId: GOLD, buy: true }, { itemId: GEMS, buy: true }] }, icons });

describe("home bindings", () => {
  test("binds name, level, gold and gems and hides the listed placeholders", () => {
    const { home, hud } = views();
    const icons = new Map([[GOLD, { bundle: "icons", pathId: 5n }]]);
    const loc = new Loc(parseLoc(LOC_EN));
    localizeView(home, loc); // as the views load
    applyHomeBindings({ home, hud }, player(), loc, homeHeader(icons));

    // as on the original home screen: the long "PLAYER LEVEL n" row; the short level + name pair stays hidden (its
    // name label is filled, for the screens that show it)
    expect(textOf(home.root.find(LEVEL_PATH))).toBe("PLAYER LEVEL 42");
    expect(textOf(home.root.find(NAME_PATH))).toBe("Tester");
    expect([LEVEL_PATH, SHORT_LEVEL_PATH, NAME_PATH].map((p) => home.root.find(p).active)).toEqual([true, false, false]);
    for (const h of HOME_HIDDEN) expect(home.root.find(h.path).active, h.path).toBe(false);
    // the club adventures tile before any raid: outside a club, no progress line (raids and the club dungeon locked), no countdown
    expect([HOME_RAIDS.noClub, HOME_RAIDS.subtitle, HOME_RAIDS.timer].map((p) => home.root.find(p).active)).toEqual([true, false, false]);
    expect([HUD_BACK, HUD_HOME, "Overlay Canvas/Settings Button", "Flyup Particle Canvas"].map((p) => hud.root.find(p).active)).toEqual([false, false, true, false]);
    // a fixed label: the view's list localized it, the bindings leave it
    expect(textOf(home.root.find(INBOX_LABEL))).toBe("INBOX");

    // one HUD item per currency, in order, from the template; the unused second template is gone
    const items = hud.root.find(HUD_GRID).children;
    expect(items.map((c) => c.active)).toEqual([true, true]);
    expect(items.map((c) => textOf(c.find("Label")))).toEqual(["4.75 M", "20,000"]);
    const icon = items[0]!.find("Icon").component("RawImage")!;
    expect(icon.texture).toEqual({ bundle: "icons", pathId: 5n });
    expect(items[1]!.find("Icon").component("RawImage")!.texture).toBeNull();
    for (const item of items) for (const h of HUD_ITEM_HIDDEN) expect(item.find(h.path).active, h.path).toBe(false);
  });

  test("a player without a name gets the same level row; missing currencies show 0", () => {
    const { home, hud } = views();
    const p = player();
    p.username = "";
    p.itemInventory = [];
    applyHomeBindings({ home, hud }, p, new Loc(parseLoc(LOC_EN)), homeHeader());
    expect(textOf(home.root.find(LEVEL_PATH))).toBe("PLAYER LEVEL 42");
    expect([LEVEL_PATH, SHORT_LEVEL_PATH, NAME_PATH].map((p) => home.root.find(p).active)).toEqual([true, false, false]);
    expect(hud.root.find(HUD_GRID).children.map((c) => textOf(c.find("Label")))).toEqual(["0", "0"]);
  });

  test("homeTexts reads back what the bound views show (the E2E hook)", () => {
    const { home, hud } = views();
    applyHomeBindings({ home, hud }, player(), new Loc(parseLoc(LOC_EN)), homeHeader());
    expect(homeTexts({ home, hud })).toEqual({ name: "Tester", level: "PLAYER LEVEL 42", gold: "4.75 M", gems: "20,000" });
  });

  test("the header on the other screens: back and home shown, settings hidden, the items as resolved", () => {
    const { hud } = views();
    applyHudBindings(hud, player(), { shown: { back: true, right: "home", items: [{ itemId: GEMS, buy: true }] }, icons: new Map() });
    const root = hud.root;
    expect([HUD_BACK, HUD_HOME, "Overlay Canvas/Settings Button"].map((p) => root.find(p).active)).toEqual([true, true, false]);
    expect(root.find(HUD_GRID).children.map((c) => textOf(c.find("Label")))).toEqual(["20,000"]);
  });

  test("every hidden placeholder says why", () => {
    for (const h of [...HOME_HIDDEN, ...HUD_ITEM_HIDDEN]) expect(h.why.length, h.path).toBeGreaterThan(10);
  });
});
