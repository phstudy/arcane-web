// Test page for the screens' lifecycles: the connect screen over a scripted content store, the home screen over a
// scripted scene load, both in a real App on a real page.
import { standaloneSprite } from "../../src/content/assets";
import type { HomeSceneData } from "../../src/content/home-scene";
import { App, Session, type Screen } from "../../src/app";
import { Loc } from "../../src/content/loc";
import { chatLine } from "../../src/chat-lines";
import type { ImportReport } from "../../src/content/store";
import type { Connection } from "../../src/net/connection";
import { connectScreen, type ConnectStore } from "../../src/screens/connect";
import { create } from "@bufbuild/protobuf";
import { Gamedata } from "../../src/content/gamedata";
import { InventoryItemSchema, PlayerSchema, PveBattleStartResponseSchema, UnitSchema, type PveBattleStartRequest } from "../../src/gen/serverproto_pb";
import type { BattleTicket } from "../../src/net/connection";
import { battleStartRequest, CAMPAIGN_TABLES, prefillSquad } from "../../src/screens/campaign-data";
import { applyHudBindings, GEMS, GOLD, HOME_BATTLE, HOME_COLLECTION, HUD_BACK, HUD_FLYUP, HUD_GRID, HUD_HOME, HUD_ITEM, HUD_ITEM_BUY, HUD_ITEM_HIDDEN, HUD_SETTINGS, LEVEL_PATH, NAME_PATH } from "../../src/screens/home-bindings";
import { homeScreen, type HomeScene } from "../../src/screens/home";
import { applyChatPreviewBindings, chatPreviewModel, chatPreviewTexts, PREVIEW } from "../../src/screens/chat-preview";
import { ChatChannelType, ChatMessageSchema, ChatMessageType } from "../../src/gen/serverproto_pb";
import { featureId } from "../../src/content/lockable-features";
import { HOME_PROFILE } from "../../src/screens/home-social";
import { HOME_PASSPORT } from "../../src/screens/home-passport";
import { Nav, type ScreenFactory } from "../../src/screens/nav";
import { rosterScreen, type RosterScene } from "../../src/screens/roster";
import { TAB_BUTTONS } from "../../src/screens/inventory-tabs";
import { CONTENT, HEADER, ITEM, PANEL, rosterCards, rosterLook, SCRIM, SCROLL_VIEW, VIEWPORT } from "../../src/screens/roster-bindings";
import { INVENTORY, POPUP } from "../../src/screens/collection-bindings";
import { SLOT, SPELL_ITEM, SQUAD, SQUAD_HIDDEN } from "../../src/screens/squad-bindings";
import { bindSquadScene, squadSelectScreen, type SquadScene } from "../../src/screens/squad-select";
import { ViewCanvas, type Scene } from "../../src/screens/view-canvas";
import { setActive, UiNode, type RectData, type UiComponent, type UiTree } from "../../src/ui/tree";
import "../../src/style.css";
import { fakeAssets, fakeConnection } from "./fakes";
import { box, rawImage, solid, stretch, text, ui, v, viewWith } from "./synthetic-views";

const root = document.getElementById("app")!;
const closed: string[] = [];
const fakeSession = () =>
  new Session(fakeConnection({ close: () => void closed.push("conn") }), fakeAssets({ close: () => void closed.push("assets") }), new Loc(new Map()));

/** a tree holding the given paths, every node a label reading its own name */
function treeOf(paths: string[]): UiTree {
  const node = (name: string) =>
    new UiNode({
      name,
      active: true,
      rect: null,
      components: [{ type: "Label", enabled: true, kind: "Text", text: name, font: null, material: null, size: 10, autoSize: false, sizeMin: 10, sizeMax: 10, color: [1, 1, 1, 1], halign: 1, valign: 256, style: 0, spacing: 0, lineSpacing: 0, wrap: false, margin: [0, 0, 0, 0] }],
      children: [],
    });
  const top = new UiNode({ name: "root", active: true, rect: null, components: [], children: [] });
  for (const path of paths) {
    let at = top;
    for (const name of path.split("/")) {
      let next = at.children.find((c) => c.name === name);
      if (!next) at.children.push((next = node(name)));
      at = next;
    }
  }
  return { root: top, prefabs: {} } as unknown as UiTree;
}

const label = (text: string): UiComponent => ({ type: "Label", enabled: true, kind: "Text", text, font: null, material: null, size: 10, autoSize: false, sizeMin: 10, sizeMax: 10, color: [1, 1, 1, 1], halign: 1, valign: 256, style: 0, spacing: 0, lineSpacing: 0, wrap: false, margin: [0, 0, 0, 0] });

/** The currency header as the home screen draws it: the view's nodes at the paths the bindings use, bound to two items (gold, gems). */
function homeHud(): UiTree {
  const hud = viewWith([
    [HUD_BACK, box(0, 0, 10, 10)],
    [HUD_HOME, box(0, 0, 10, 10)],
    [HUD_SETTINGS, box(0, 0, 10, 10)],
    [`${HUD_GRID}/${HUD_ITEM}/Label`, box(0, 0, 10, 10), [label("0")]],
    [`${HUD_GRID}/${HUD_ITEM}/Icon`, box(0, 0, 10, 10), [rawImage()]],
    [`${HUD_GRID}/${HUD_ITEM}/${HUD_ITEM_BUY}`, box(0, 0, 10, 10)],
    ...HUD_ITEM_HIDDEN.map((h): [string, RectData, UiComponent[]] => [`${HUD_GRID}/${HUD_ITEM}/${h.path}`, box(0, 0, 1, 1), []]),
  ]);
  hud.root.children.push(ui(HUD_FLYUP, null)); // under the view's root, not its canvas
  applyHudBindings(hud, create(PlayerSchema, {}), { shown: { back: false, right: "home", items: [{ itemId: GOLD }, { itemId: GEMS }] }, icons: new Map() });
  return hud;
}

async function scene(): Promise<HomeScene> {
  const bitmap = await createImageBitmap(new ImageData(new Uint8ClampedArray([255, 0, 0, 255]), 1, 1));
  return {
    trees: [treeOf([NAME_PATH, LEVEL_PATH, HOME_PASSPORT.buyButtons]), homeHud()],
    images: new Map([["x:1", standaloneSprite(bitmap)]]),
  };
}


const SYNTHETIC_CARDS = 12;

/**
 * The collection as the synthetic views lay it out: a 4-column grid of 150 × 200 cards (20 apart) at (100, 100) in an
 * 800 × 350 viewport, the filter / sort button at (20, 100), 60 × 60. The popup: ALL at (100, 100) over two filters
 * ("odd ids", "ids up to 4") 60 apart, DEFAULT at (500, 100) over one sort ("reversed"), each 300 × 50; its close
 * button at (900, 20), 60 × 60; elsewhere its scrim. The cards are units 1..12 in id order.
 */
function rosterScene(): RosterScene {
  const grid: UiComponent = { type: "GridLayoutGroup", enabled: true, kind: "GridLayout", padding: { left: 0, right: 0, top: 0, bottom: 0 }, cellSize: v(150, 200), spacing: v(20, 20), startCorner: 0, startAxis: 0, constraint: 0, constraintCount: 2, childAlignment: 0 };
  const list = viewWith([
    [INVENTORY.header, box(100, 40, 800, 50), [text("CHARACTERS")]],
    [INVENTORY.filterButton, box(20, 100, 60, 60), [solid(0.9, 0.9, 0.9)]],
    [INVENTORY.unitCanvas, box(100, 100, 800, 350)],
    [INVENTORY.viewport, stretch, [{ type: "RectMask2D", enabled: true, kind: "Mask", rect2d: true, showGraphic: true }]],
    [INVENTORY.content, { anchorMin: v(0, 1), anchorMax: v(1, 1), pivot: v(0, 1), anchoredPosition: v(0, 0), sizeDelta: v(0, 100) }, [grid]],
  ]);
  const option = (y: number, x: number) => ui("option", box(x, y, 300, 50), [solid(0.4, 0.4, 0.6)], [ui("Checkbox BG", box(0, 0, 50, 50), [solid(0.5, 0.5, 0.5)], [ui("Checkmark", box(5, 5, 40, 40), [solid(0, 1, 0)])])]);
  const popup = viewWith([
    [POPUP.scrim, stretch, [solid(0, 0, 0)]],
    [POPUP.close, box(900, 20, 60, 60), [solid(0.9, 0.2, 0.2)]],
    [POPUP.window, box(0, 0, 1000, 440)], // the window (its options are placed from its top left: the screen's)
    [POPUP.all, box(100, 100, 300, 50), [solid(0.4, 0.4, 0.6)]],
    [`${POPUP.filters}/Viewport/Content`, stretch],
    [POPUP.default, box(500, 100, 300, 50), [solid(0.4, 0.4, 0.6)]],
    [`${POPUP.sorts}/Viewport/Content`, stretch],
  ]);
  for (const path of [POPUP.all, POPUP.default]) popup.root.find(path).children = option(0, 0).children;
  popup.root.find(`${POPUP.filters}/Viewport/Content`).children = [option(160, 100), option(220, 100)];
  popup.root.find(`${POPUP.sorts}/Viewport/Content`).children = [option(160, 500)];
  setActive(popup.root, false);
  const hud = viewWith([
    [HUD_BACK, box(0, 0, 100, 80), [solid(0.9, 0.9, 0.9)]],
    [HUD_HOME, box(900, 0, 100, 80), [solid(0.9, 0.9, 0.9)]],
  ]);
  const ids = Array.from({ length: SYNTHETIC_CARDS }, (_, i) => i + 1);
  const scene: RosterScene = {
    trees: [viewWith(Object.values(TAB_BUTTONS).map((p, i) => [p, box(-200, i * 100, 50, 50)])), list, hud, popup], // the tabs: off the canvas (the characters tab alone)
    images: new Map(),
    tab: 0,
    cards: [],
    targetIndex: () => -1,
    spells: [],
    emotes: [],
    pins: [],
    async show(_tab, { filter, sort }) {
      const shown = ids.filter((id) => (filter === 0 ? id % 2 === 1 : filter === 1 ? id <= 4 : true));
      if (sort === 0) shown.reverse();
      scene.cards = shown.map((id) => ({ definitionId: BigInt(id), owned: true }));
      list.root.find(INVENTORY.content).children = shown.map((id) => ui(`card ${id}`, box(0, 0, 150, 200), [solid(0.2 + id / 20, 0.3, 0.6)]));
    },
    showPopup({ filter, sort }) {
      const check = (n: UiNode, on: boolean) => setActive(n.find("Checkbox BG/Checkmark"), on);
      check(popup.root.find(POPUP.all), filter < 0);
      check(popup.root.find(POPUP.default), sort < 0);
      popup.root.find(`${POPUP.filters}/Viewport/Content`).children.forEach((o, i) => check(o, i === filter));
      popup.root.find(`${POPUP.sorts}/Viewport/Content`).children.forEach((o, i) => check(o, i === sort));
    },
  };
  void scene.show(0, { filter: -1, sort: -1 });
  return scene;
}

/** a screen that only names itself (the screens around the one under test) */
const stub =
  (name: string): ScreenFactory =>
  () => {
    const el = document.createElement("p");
    el.className = "stub";
    el.textContent = name;
    return { el, dispose() {} };
  };

// ---- the squad select over synthetic views ------------------------------------------------------------------------


/** a unit list item with every part the card bindings fill, under `name`, at (0, 0) of its parent, 150 × 200 */
function unitCard(name: string): UiNode {
  const card = ui(name, box(0, 0, 150, 200), [solid(0.3, 0.3, 0.7)]);
  const add = (path: string, comps: UiComponent[]) => {
    let at = card;
    for (const n of path.split("/")) {
      let next = at.children.find((c) => c.name === n);
      if (!next) at.children.push((next = ui(n, box(0, 0, 10, 10))));
      at = next;
    }
    at.components.push(...comps);
  };
  add(ITEM.portrait, [rawImage()]);
  add(ITEM.gearColor, []);
  add(ITEM.gearBadge, []);
  add(ITEM.gearTierLabel, [text()]);
  add(ITEM.stars, []);
  add(ITEM.level, [text()]);
  add(ITEM.stoneImage, [rawImage()]);
  add(ITEM.healthFill, []);
  add("Selected", [solid(0, 1, 0)]);
  add("Active Bonus", []);
  return card;
}

/** the starts BATTLE sent, waiting to be answered by squadStartAnswer */
const starts: { req: PveBattleStartRequest; answer(t: BattleTicket): void }[] = [];

/** A campaign squad select over synthetic views: five 150 × 200 slots across (0, 100)-(1000, 300), CLEAR at (700, 400), BATTLE at (800, 400). */
async function squadScene(): Promise<SquadScene> {
  // each with an unlocked leader ability, so every slot shows the leader mark a tap selects
  const unitRows = [1, 2, 3, 4, 5, 6].map((id) => ({ id, icon: "", categories: [], abilities: [{ abilityType: "LEADER", levels: [{}] }] }));
  const tables: Record<string, unknown> = { unit: unitRows, campaign: [{ id: 16, maps: [{ nodes: [{ battles: [{ nameKey: "1-A", entryCostId: 99, entryCostCount: 6, battleRestriction: 0 }] }] }] }], inventoryItem: [], constants: [{}], spell: [] };
  const gd = await Gamedata.load({ tables: async (n) => Object.fromEntries(n.filter((k) => k in tables).map((k) => [k, tables[k]])) }, new Loc(new Map()), CAMPAIGN_TABLES);
  const units = [1, 2, 3, 4, 5, 6].map((id) => create(UnitSchema, { definitionId: BigInt(id), level: BigInt(id), rarity: 1n, gearTier: 1n, powerRating: BigInt(100 - id), abilityLevel: [1n] }));
  const player = create(PlayerSchema, { unitInventory: units });

  const spellSlot = (name: string, item: string, info: string, x: number): [string, RectData, UiComponent[]][] => [
    [`${SQUAD.spells}/${name}`, box(x, 0, 60, 80), [solid(0.4, 0.2, 0.4)]],
    [`${SQUAD.spells}/${name}/Add Icon Parent`, box(0, 0, 10, 10), []],
    [`${SQUAD.spells}/${name}/${item}/${SPELL_ITEM.icon}`, box(0, 0, 10, 10), [rawImage()]],
    [`${SQUAD.spells}/${name}/${item}/${SPELL_ITEM.level}`, box(0, 0, 10, 10), [text()]],
    ...SPELL_ITEM.hidden.map((h): [string, RectData, UiComponent[]] => [`${SQUAD.spells}/${name}/${item}/${h.path}`, box(0, 0, 1, 1), []]),
    [`${SQUAD.spells}/${name}/${info}`, box(0, 0, 10, 10), []],
  ];
  const view = viewWith([
    [SQUAD.units, box(0, 100, 1000, 200)],
    ...[SLOT.leaderSelected, SLOT.abilityDisabled, SLOT.info, SLOT.health, SLOT.spinner].map((p): [string, RectData, UiComponent[]] => [`${SQUAD.units}/Unit Slot/${p}`, box(0, 0, 30, 30), []]),
    [SQUAD.spells, box(850, 120, 150, 100)],
    [SQUAD.spellsLabel, box(0, 0, 100, 20), [text()]],
    ...spellSlot("Spell Slot", "SpellListItem", "Info Button (2)", 0),
    ...spellSlot("Spell Slot 2", "SpellListItem (1)", "Info Button (1)", 70),
    [SQUAD.requirements, box(20, 380, 300, 100), [text()]],
    [SQUAD.clear, box(700, 400, 60, 60), [solid(0.9, 0.2, 0.3)]],
    [SQUAD.battle, box(800, 400, 150, 60), [solid(0.9, 0.7, 0.2)]],
    [SQUAD.battleText, box(0, 0, 100, 60), [text()]],
    [SQUAD.battleCost, box(100, 0, 50, 60), [text()]],
    [SQUAD.setSquad, box(800, 400, 150, 60)],
    [SQUAD.setSquadText, box(0, 0, 10, 10), [text()]],
    [SQUAD.battleCostImage, box(0, 0, 10, 10), [rawImage()]],
    [SQUAD.power, box(700, 340, 250, 40), [text()]],
    [SQUAD.saved, box(400, 400, 100, 60), [solid(0.2, 0.6, 0.9)]],
    [SQUAD.savedText, box(0, 0, 10, 10), [text()]],
    ...SQUAD_HIDDEN.map((h): [string, RectData, UiComponent[]] => [h.path, box(0, 0, 1, 1), []]),
    ["Overlay Canvas/Opponent Container/Units And Spells", box(0, 0, 1, 1)],
  ]);
  const slot = view.root.find(`${SQUAD.units}/Unit Slot`);
  slot.rect = box(0, 0, 150, 200);
  slot.components = [{ type: "CanvasGroup", enabled: true, kind: "CanvasGroup", alpha: 0, ignoreParentGroups: false }, { type: "NonDrawingGraphic", enabled: true, kind: "Other" }];
  view.root.find("Overlay Canvas/Opponent Container/Units And Spells").children = [unitCard("UnitListItemV2")];

  const grid: UiComponent = { type: "GridLayoutGroup", enabled: true, kind: "GridLayout", padding: { left: 0, right: 0, top: 0, bottom: 0 }, cellSize: v(150, 200), spacing: v(20, 20), startCorner: 0, startAxis: 0, constraint: 0, constraintCount: 2, childAlignment: 0 };
  const picker = viewWith([
    [SCRIM, stretch, [solid(0.1, 0, 0.2)]],
    // the panel (BG) under the header and the list, its corner button: a tap on them does not close the picker
    [PANEL[0], box(80, 30, 840, 440), [solid(0.2, 0.2, 0.3)]],
    [PANEL[1], box(10, 10, 60, 60)],
    [PANEL[2], box(10, 10, 60, 60)],
    [HEADER, box(100, 40, 800, 50), [text("COLLECTION")]],
    ["Overlay Canvas/Scroll View Canvas", box(100, 100, 800, 350)],
    [SCROLL_VIEW, stretch, [{ type: "WrappedScrollRect", enabled: true, kind: "Other", prefabRefs: { _listItem: "s:1" } }]],
    [VIEWPORT, stretch, [{ type: "RectMask2D", enabled: true, kind: "Mask", rect2d: true, showGraphic: true }]],
    [CONTENT, { anchorMin: v(0, 1), anchorMax: v(1, 1), pivot: v(0, 1), anchoredPosition: v(0, 0), sizeDelta: v(0, 100) }, [grid]],
  ]);
  picker.prefabs["s:1"] = unitCard("UnitListItem");
  const hud = viewWith([
    [HUD_BACK, box(0, 0, 100, 80), [solid(0.9, 0.9, 0.9)]],
    [HUD_HOME, box(900, 0, 100, 80), [solid(0.9, 0.9, 0.9)]],
  ]);
  const scene: SquadScene = {
    trees: [view, picker, hud],
    extras: 0,
    template: view.root.clone(),
    images: new Map(),
    model: {
      gd,
      loc: new Loc(new Map()),
      look: rosterLook(gd),
      icons: new Map(),
      target: {
        restriction: 0,
        entryCost: { itemId: 99, count: 6 },
        save: { gameMode: 1, slot: 16n },
        request: (squad) => battleStartRequest({ campaignId: 16, mapIndex: 0, nodeIndex: 0, battleIndex: 0 }, squad),
        send: (_session, req, send) => send.remoteBattleStart(req, "pve_battle_start", PveBattleStartResponseSchema),
        back: 3,
      },
      restriction: 0,
      eligible: rosterCards(units, gd),
      units: new Map(units.map((u) => [u.definitionId, u])),
      spells: [],
      spellPower: new Map(),
      energy: { count: 6, icon: "" },
      squad: prefillSquad(gd, player, { gameMode: 1, slot: 16n }, 0),
    },
  };
  bindSquadScene(scene, false);
  return scene;
}

const screens = {
  /** the connect screen over a store whose import waits for importDone / importFails */
  connect(): void {
    let settle: { ok(r: ImportReport): void; fail(e: Error): void } | undefined;
    let imported = false;
    // the store as the connect screen uses it (ConnectStore: a method it starts calling fails the typecheck here)
    const store: ConnectStore = {
      hasContent: async () => imported,
      contentProblem: async () => null,
      linkServed: async () => false,
      importZip: () =>
        new Promise<ImportReport>((ok, fail) => (settle = { ok: (r) => ((imported = r.ok), ok(r)), fail })),
      readFile: () => Promise.reject(new Error("no content set in this test")),
      setHashes: () => Promise.reject(new Error("no content set in this test")),
      playerData: () => ({ hasContent: async () => false }),
    };
    const started = async () => {
      while (!settle) await new Promise((r) => setTimeout(r, 10));
      const s = settle;
      settle = undefined;
      return s;
    };
    Object.assign(screens, {
      // the import starts once the screen asked the server for its pins (none here: the dev server has no release)
      importDone: async (r: ImportReport) => (await started()).ok(r),
      importFails: async (msg: string) => (await started()).fail(new Error(msg)),
    });
    const app = new App(root);
    app.show(connectScreen(app, store));
  },
  importDone: async (_r: ImportReport): Promise<void> => {},
  importFails: async (_msg: string): Promise<void> => {},

  /** The home screen left before its scene landed: what became of the scene. */
  async homeLeftEarly(): Promise<{ bitmapWidth: number; ready: boolean; exposed: boolean; closed: string[]; status: string }> {
    closed.length = 0;
    const app = new App(root);
    app.begin(fakeSession());
    let land!: (s: HomeScene) => void;
    let screen!: Screen;
    new Nav(app).start((nav) => (screen = homeScreen(nav, { world: async () => null, load: () => new Promise((r) => (land = r)) })));
    app.dispose(); // the player leaves (page hidden) while the scene loads
    const s = await scene();
    land(s);
    for (let i = 0; i < 10; i++) await Promise.resolve();
    return {
      bitmapWidth: s.images.get("x:1")!.bitmap.width, // 0 once closed
      ready: screen.el.dataset.ready === "true",
      exposed: window.__arcaneHome !== undefined,
      closed: [...closed],
      status: screen.el.querySelector(".status")?.textContent ?? "",
    };
  },

  /** Home, then the collection over synthetic views: a card opens "unit <id> of <the list's ids in order>"; back and home return to "home". */
  /** a view whose box (200 × 100 at (100, 100)) its ready step moves down to (100, 300), with no draw of its own */
  readyMoves(): void {
    const app = new App(root);
    app.begin(fakeSession());
    new Nav(app).start(() => {
      const view = new ViewCanvas<Scene>("ready-moves", "a view");
      view.run(
        async () => ({ trees: [viewWith([["Overlay Canvas/Box", box(100, 100, 200, 100), [solid(1, 0, 0)]]])], images: new Map() }),
        "a view",
        () => {},
        (scene) => void (scene.trees[0]!.root.find("Overlay Canvas/Box").rect!.anchoredPosition.y = -300),
      );
      return { el: view.el, dispose: () => view.dispose() };
    });
  },

  roster(): void {
    const app = new App(root);
    app.begin(fakeSession());
    const nav = new Nav(app);
    nav.start(stub("home"));
    nav.push((n) => rosterScreen(n, { load: async () => rosterScene(), unit: (cycle, i) => stub(`unit ${cycle[i]} of ${cycle.join(" ")}`) }));
    Object.assign(window, { nav });
  },

  /**
   * The home screen over a synthetic home view: COLLECTION at (100, 200), BATTLE at (700, 350), 200 × 100 units each.
   * `brokenWorld`: its 3D world's data cannot be built (as a scene record missing a part).
   */
  homeToRoster(brokenWorld = false): void {
    const app = new App(root);
    app.begin(fakeSession());
    const home = viewWith([
      [HOME_COLLECTION, box(100, 200, 200, 100), [solid(0.8, 0.6, 0.2)]],
      [HOME_BATTLE, box(700, 350, 200, 100), [solid(0.9, 0.7, 0.2)]],
      // what the home screen publishes on an ?e2e page (under the avatar's container, kept small: it opens the profile)
      [HOME_PROFILE, box(0, 0, 10, 10), []],
      [NAME_PATH, box(0, 0, 10, 10), [label("name")]],
      [LEVEL_PATH, box(0, 0, 10, 10), [label("level")]],
      // the passholder widget, which every home view has (its carousel publishes the buy button shown)
      [HOME_PASSPORT.buyButtons, box(0, 0, 1, 1)],
    ]);
    const hud = homeHud();
    const world = async () => (brokenWorld ? ({} as HomeSceneData) : null);
    new Nav(app).start((nav) => homeScreen(nav, { world, load: async () => ({ trees: [home, hud], images: new Map() }), collection: stub("roster"), battle: stub("campaigns") }));
  },

  /**
   * The home screen with the chat preview at (0, 500) 300 × 100 over a synthetic view: the preview shows the global
   * channel's lines; a tap on it opens "chat <channel type>", a tap on COLLECTION at (100, 200) a stand-in screen.
   * Returns how to feed the session's chat and what the preview and the subscriptions show.
   */
  homeChat(): void {
    const app = new App(root);
    const player = create(PlayerSchema, { globalChatChannelName: "g", unlockedFeatures: [BigInt(featureId("CHAT"))] });
    const conn = fakeConnection({}, player);
    const session = new Session(conn, fakeAssets(), new Loc(new Map()));
    let live = 0;
    const subscribe = session.chat.onChange.bind(session.chat);
    session.chat.onChange = (fn) => {
      live++;
      const stop = subscribe(fn);
      return () => (live--, stop());
    };
    app.begin(session);
    const hud = homeHud();
    const home = viewWith([
      [HOME_COLLECTION, box(100, 200, 200, 100), [solid(0.8, 0.6, 0.2)]],
      [HOME_PASSPORT.buyButtons, box(0, 0, 1, 1)],
    ]);
    const chat = viewWith([
      [PREVIEW.button, box(0, 500, 300, 100), [solid(0.2, 0.5, 0.8)]],
      [PREVIEW.line, box(0, 0, 300, 30), [text("placeholder")]],
    ]);
    new Nav(app).start((nav) =>
      homeScreen(nav, {
        world: async () => null,
        load: async () => {
          const model = chatPreviewModel(session, player);
          applyChatPreviewBindings(chat, model);
          return { trees: [home, hud, chat], images: new Map(), chat: model };
        },
        collection: stub("roster"),
        chat: (n, o) => stub(`chat ${o?.channel}`)(n),
      }),
    );
    Object.assign(window, {
      homeChatProbe: {
        say: (id: string, timestamp: number, message: string) =>
          session.chat.add(chatLine(create(ChatMessageSchema, { messageId: id, timestamp: BigInt(timestamp), messageType: ChatMessageType.USER_CHAT_MESSAGE, channelType: ChatChannelType.GLOBAL_CHANNEL, channelName: "g", playerId: "p", playerUsername: "amy", message }), session.loc)!),
        mute: () => session.chat.removeFrom("p"),
        lines: () => chatPreviewTexts(chat),
        subscriptions: () => live,
      },
    });
  },

  /**
   * Home, then a campaign squad select over synthetic views (squadScene), in a session whose connection answers the
   * player (60 energy) and holds each battle start until squadStartAnswer; the battle opened is a stand-in.
   */
  squad(): void {
    starts.length = 0;
    const app = new App(root);
    const player = create(PlayerSchema, { itemInventory: [create(InventoryItemSchema, { id: 99n, count: 60n })] });
    const conn = fakeConnection({
      remoteBattleStart: ((req: PveBattleStartRequest) =>
        new Promise((resolve) =>
          starts.push({ req, answer: (ticket) => resolve({ response: create(PveBattleStartResponseSchema, { playerId: 1n, inventoryDelta: { items: [{ id: 99n, count: -6n }] } }), ticket }) }),
        )) as unknown as Connection["remoteBattleStart"],
    }, player);
    const session = new Session(conn, fakeAssets(), new Loc(new Map()));
    app.begin(session);
    const nav = new Nav(app);
    // the battle a start opens: a stand-in showing the battle id (the battle screen has its own tests)
    nav.battle = (start) => () => {
      const el = document.createElement("div");
      el.className = "screen battle-started";
      el.dataset.battleId = start.ticket.battleId;
      el.dataset.back = String(start.back);
      return { el, dispose() {} };
    };
    nav.start(stub("home"));
    nav.push((n) => squadSelectScreen(n, { campaignId: 16, mapIndex: 0, nodeIndex: 0, battleIndex: 0 }, { load: squadScene }));
    Object.assign(window, { squadSession: session });
  },
  /** how many starts BATTLE sent, and the units of the last */
  squadStarts: () => ({ count: starts.length, units: starts.at(-1)?.req.units.map(Number) ?? [] }),
  squadStartAnswer: (battleId: string) => starts.at(-1)!.answer({ battleServer: "b:1", battleId, playerToken: "t" }),
  squadEnergy: async () => Number((await (window as unknown as { squadSession: Session }).squadSession.player()).itemInventory[0]!.count),

  /** The home screen shown on a page without ?e2e: drawn, but nothing published for tests. */
  async homeShown(): Promise<{ ready: boolean; exposed: boolean; status: string }> {
    const app = new App(root);
    app.begin(fakeSession());
    let screen!: Screen;
    new Nav(app).start((nav) => (screen = homeScreen(nav, { world: async () => null, load: scene })));
    for (let i = 0; i < 50 && screen.el.dataset.ready !== "true" && !screen.el.querySelector(".status")?.textContent?.startsWith("Could"); i++)
      await new Promise((r) => requestAnimationFrame(r));
    return { ready: screen.el.dataset.ready === "true", exposed: window.__arcaneHome !== undefined, status: screen.el.querySelector(".status")?.textContent ?? "" };
  },
};

declare global {
  interface Window {
    screens: typeof screens;
    homeChatProbe: { say(id: string, timestamp: number, message: string): void; mute(): void; lines(): ReturnType<typeof chatPreviewTexts>; subscriptions(): number };
  }
}
window.screens = screens;
document.title = "ready";
