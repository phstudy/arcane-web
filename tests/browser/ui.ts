// Test page for the uGUI layer: draws hand-built trees (pixel checks) and real views from the content set.
import { create } from "@bufbuild/protobuf";
import { Assets, standaloneSprite } from "../../src/content/assets";
import { Loc, parseLoc } from "../../src/content/loc";
import { Gamedata } from "../../src/content/gamedata";
import { ChatChannelType, ChatMessageSchema, BattleNodeSchema, CampaignProgressSchema, EventGroupSchema, EventProgressSchema, EventSchema, EventStatusSchema, InventoryItemSchema, LootTag, PlayerSchema, PlayerSquadSelectionSchema, SpellSchema, UnitSchema, type Player } from "../../src/gen/serverproto_pb";
import { campaignTexts, selectorTexts } from "../../src/screens/campaign-bindings";
import { loadCampaignMap, loadSelector } from "../../src/screens/campaign";
import { CAMPAIGN_TABLES, campaignTarget, GM_CAMPAIGN } from "../../src/screens/campaign-data";
import { loadNodeDetails } from "../../src/screens/node-details";
import { bindEventScene, loadEventScene } from "../../src/screens/events";
import { EVENT_TABLES, eventViewTexts, type Level } from "../../src/screens/events-bindings";
import { eventGroups, type GroupModel } from "../../src/screens/events-data";
import { nodeDetailsTexts } from "../../src/screens/node-details-bindings";
import { loadSquadSelect } from "../../src/screens/squad-select";
import { squadTexts } from "../../src/screens/squad-bindings";
import type { Scene } from "../../src/screens/view-canvas";
import { loadRoster } from "../../src/screens/roster";
import { collectionTexts, filterSortTexts } from "../../src/screens/collection-bindings";
import { COLLECTION_TABLES } from "../../src/screens/collection-data";
import { UPGRADE_TABLES } from "../../src/screens/unit-upgrades";
import { drawScene } from "../../src/screens/view-canvas";
import { GEMS, GOLD } from "../../src/screens/home-bindings";
import { loadHome } from "../../src/screens/home";
import { previewLines } from "../../src/screens/chat-data";
import { HOME_HUD_TABLES } from "../../src/screens/home-hud";
import { featureId } from "../../src/content/lockable-features";
import type { SpriteBitmap } from "../../src/content/images";
import { loadImages, type Images } from "../../src/ui/draw";
import { fonts, loadTreeFonts } from "../../src/ui/font-store";
import { loadTreeMaterials, materials } from "../../src/ui/materials";
import { imageKey, setActive, textOf, UiNode, type RectData, type Rgba, type UiComponent } from "../../src/ui/tree";
import { applyBadges } from "../../src/badges/apply";

export type Pixel = [number, number, number, number];

const base = { type: "", enabled: true };
const topLeft = (x: number, y: number, w: number, h: number): RectData => ({
  anchorMin: { x: 0, y: 1 },
  anchorMax: { x: 0, y: 1 },
  pivot: { x: 0, y: 1 },
  anchoredPosition: { x, y: -y },
  sizeDelta: { x: w, y: h },
});
const node = (name: string, rect: RectData, components: UiComponent[], children: UiNode[] = []) => new UiNode({ name, active: true, rect, components, children });
function image(color: Rgba, sprite: { key: string; w: number; h: number; border: [number, number, number, number]; ppu: number } | null, imageType = 0): UiComponent {
  const [bundle, id] = sprite ? sprite.key.split(":") : ["", "0"];
  return {
    ...base,
    kind: "Image",
    sprite: sprite ? { bundle: bundle!, pathId: BigInt(id!), w: sprite.w, h: sprite.h, border: sprite.border, ppu: sprite.ppu } : null,
    color,
    imageType,
    fillMethod: 0,
    fillAmount: 1,
    fillOrigin: 0,
    fillClockwise: true,
    preserveAspect: false,
    fillCenter: true,
    ppuMul: 1,
    slicedFill: false,
  };
}

async function bitmap(w: number, h: number, colorAt: (x: number, y: number) => Pixel): Promise<ImageBitmap> {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set(colorAt(x, y), (y * w + x) * 4);
  return createImageBitmap(new ImageData(data, w, h));
}

/** the texts of a tree's shown labels (active node chain, enabled, not empty) */
const shownTexts = (n: UiNode): string[] =>
  n.active ? [...n.components.flatMap((c) => (c.kind === "Text" && c.enabled && c.text.trim() ? [c.text] : [])), ...n.children.flatMap(shownTexts)] : [];

const ui = {
  /** draws the hand-built tree on a black 240 × 240 canvas and returns named sample pixels (and the rich label's runs) */
  async synthetic(): Promise<{ px: Record<string, Pixel>; rich: Record<"red" | "green" | "white" | "blue" | "other", { n: number; x: number }> }> {
    const RED: Pixel = [255, 0, 0, 255];
    const GREEN: Pixel = [0, 255, 0, 255];
    const BLUE: Pixel = [0, 0, 255, 255];
    const edge = (v: number) => v < 2 || v > 3;
    const frame: SpriteBitmap = standaloneSprite(await bitmap(6, 6, (x, y) => (edge(x) && edge(y) ? RED : edge(x) || edge(y) ? GREEN : BLUE)), [2, 2, 2, 2], 50);
    const white: SpriteBitmap = standaloneSprite(await bitmap(2, 2, () => [255, 255, 255, 255]));
    const whiteFrame: SpriteBitmap = standaloneSprite(await bitmap(6, 6, () => [255, 255, 255, 255]), [2, 2, 2, 2]);
    const images: Images = new Map([
      [imageKey({ bundle: "t", pathId: 1n }), frame],
      [imageKey({ bundle: "t", pathId: 2n }), white],
      [imageKey({ bundle: "t", pathId: 3n }), whiteFrame],
    ]);
    const label: UiComponent = { ...base, kind: "Text", text: "MM", font: "Titillium-Black SDF", material: null, size: 30, autoSize: false, sizeMin: 30, sizeMax: 30, color: [1, 1, 1, 1], halign: 2, valign: 512, style: 0, spacing: 0, lineSpacing: 0, wrap: false, margin: [0, 0, 0, 0] };
    const root = node("Canvas", { ...topLeft(0, 0, 0, 0), anchorMax: { x: 1, y: 1 } }, [
      { ...base, kind: "Canvas", sortingOrder: 0, overrideSorting: false },
      { ...base, kind: "Scaler", mode: 1, ref: { x: 240, y: 160 }, match: 0, screenMatchMode: 0, scaleFactor: 1, refPpu: 100 },
    ], [
      node("frame", topLeft(10, 10, 200, 100), [image([1, 1, 1, 1], { key: "t:1", w: 6, h: 6, border: [2, 2, 2, 2], ppu: 50 }, 1)]),
      node("group", topLeft(10, 120, 40, 30), [{ ...base, kind: "CanvasGroup", alpha: 0.5, ignoreParentGroups: false }], [
        node("tinted", topLeft(0, 0, 40, 30), [image([1, 0.5, 0, 1], { key: "t:2", w: 2, h: 2, border: [0, 0, 0, 0], ppu: 100 })]),
      ]),
      node("mask", topLeft(60, 120, 40, 30), [{ ...base, kind: "Mask", rect2d: true, showGraphic: true }], [node("wide", topLeft(0, 0, 80, 30), [image([1, 0, 0, 1], null)])]),
      node("text", topLeft(150, 115, 80, 40), [label]),
      // a tinted 9-sliced image (the roster's gear tier frames): every slice tinted, the centre included
      node("tinted frame", topLeft(115, 120, 25, 30), [image([1, 0.5, 0, 1], { key: "t:3", w: 6, h: 6, border: [2, 2, 2, 2], ppu: 100 }, 1)]),
      // rich text: a red run, then a nested green one inside a blue one, then the label's own colour (white); left aligned
      node("rich", topLeft(10, 160, 220, 35), [{ ...label, text: "<color=#FF0000>MM</color><color=blue><#00FF00>MM</color></color>MM", halign: 1 }]),
      // a white label at half alpha: drawn at half (the label's alpha applies once). One glyph: neighbouring glyph quads
      // overlap where they touch, and blend there twice as the original's do
      node("half", topLeft(10, 200, 80, 35), [{ ...label, text: "M", color: [1, 1, 1, 0.5] }]),
    ]);
    const ctx = readable(paint({ trees: [{ bundle: "test", path: "", root, prefabs: {} }], images }, 240, 240, true), "#000");
    const at = (x: number, y: number) => [...ctx.getImageData(x, y, 1, 1).data] as Pixel;
    const brightest = (x: number, y: number, w: number, h: number): Pixel => {
      const d = ctx.getImageData(x, y, w, h).data;
      let best = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i]! > d[best]!) best = i;
      return [d[best]!, d[best + 1]!, d[best + 2]!, d[best + 3]!];
    };
    // the rich label's glyph pixels by colour: how many, and their mean x (the runs' order)
    const rich = (() => {
      const d = ctx.getImageData(0, 160, 240, 35).data;
      const runs = { red: { n: 0, x: 0 }, green: { n: 0, x: 0 }, white: { n: 0, x: 0 }, blue: { n: 0, x: 0 }, other: { n: 0, x: 0 } };
      for (let k = 0; k < d.length / 4; k++) {
        const [r, g, b] = [d[k * 4]!, d[k * 4 + 1]!, d[k * 4 + 2]!];
        if (r + g + b < 200) continue; // background and glyph edges
        const kind = r > 200 && g < 60 && b < 60 ? "red" : g > 200 && r < 60 && b < 60 ? "green" : r > 200 && g > 200 && b > 200 ? "white" : b > 120 && r < 80 && g < 80 ? "blue" : "other";
        runs[kind].n++;
        runs[kind].x += k % 240;
      }
      for (const v of Object.values(runs)) v.x = v.n ? v.x / v.n : 0;
      return runs;
    })();
    const px = {
      "frame corner": at(10, 10),
      "frame corner inner": at(11, 11),
      "frame top edge": at(110, 11),
      "frame left edge": at(11, 60),
      "frame centre": at(110, 60),
      "frame bottom right": at(208, 108),
      "outside frame": at(5, 5),
      tinted: at(30, 135),
      "tinted frame centre": at(127, 135),
      "tinted frame corner": at(116, 121),
      "masked inside": at(70, 135),
      "masked outside": at(110, 135),
      "text lit": brightest(150, 115, 80, 40),
      "half lit": brightest(10, 200, 80, 35),
      "text outside": at(145, 112),
    };
    return { px, rich };
  },

  /**
   * Renders a view bundle of the real content set at w × h; the PNG as a data URL. `list` fills a list's content node
   * with copies of the item prefab a component references (what the view's code does with real entries).
   */
  async real(bundle: string, w: number, h: number, list?: { content: string; ref: string; count: number }, name?: string): Promise<{ png: string; nodes: number; images: number }> {
    const assets = new Assets(new Worker(new URL("./ui-real.worker.ts", import.meta.url), { type: "module" }));
    try {
      const tree = await assets.prefab(bundle, name);
      if (list) {
        const key = Object.values(tree.prefabs).length ? findRef(tree.root, list.ref) : undefined;
        const item = key ? tree.prefabs[key] : undefined;
        if (!item) throw new Error(`${bundle}: no prefab referenced as ${list.ref}`);
        tree.root.find(list.content).children = Array.from({ length: list.count }, () => item.clone());
      }
      fonts.use(assets);
      materials.use(assets);
      await Promise.all([loadTreeFonts([tree]), loadTreeMaterials([tree])]);
      const images = await loadImages(assets, tree);
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const [laidOut] = drawScene(canvas, { trees: [tree], images });
      return { png: readable(canvas).canvas.toDataURL("image/png"), nodes: laidOut!.length, images: images.size };
    } finally {
      assets.close();
    }
  },

  /** The home screen bound to a made-up player (English texts from the set), at w × h; the PNG as a data URL. */
  async home(w: number, h: number): Promise<{ png: string; texts: string[] }> {
    const loc = new Loc(parseLoc(await (await fetch("/__test_content/localization/Loc_English.txt")).text()));
    const assets = new Assets(new Worker(new URL("./ui-real.worker.ts", import.meta.url), { type: "module" }), { loc });
    try {
      const gd = await Gamedata.load(assets, loc, HOME_HUD_TABLES);
      const pve = BigInt((gd.single("constants").energyIds as { pve: { itemId: number } }).pve.itemId);
      const player = create(PlayerSchema, {
        username: "TESTER",
        level: 27n,
        itemInventory: [
          create(InventoryItemSchema, { id: BigInt(GOLD), count: 4_751_234n }),
          create(InventoryItemSchema, { id: BigInt(GEMS), count: 20_000n }),
          create(InventoryItemSchema, { id: pve, count: 61n }),
        ],
        unlockedFeatures: ["VILLAIN_CAMPAIGN", "VIP", "CHAT"].map((f) => BigInt(featureId(f))),
      });
      // the header's energy, the XP bar, VIP (JOIN NOW) and the chat preview with a line
      const newest = create(ChatMessageSchema, { playerUsername: "Ann", message: "hello", channelType: ChatChannelType.GLOBAL_CHANNEL });
      const chat = { shown: true, type: ChatChannelType.GLOBAL_CHANNEL, lines: previewLines([newest]) };
      const scene = await loadHome(assets, loc, player, { gd, now: 1_700_000_000, chat });
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      drawScene(canvas, scene);
      return { png: canvas.toDataURL("image/png"), texts: scene.trees.flatMap((t) => shownTexts(t.root)) };
    } finally {
      assets.close();
    }
  },

  /**
   * The collection bound to a made-up player with twelve units and the shards to unlock one more, at w × h; the PNG
   * as a data URL and what the list shows; with `popup`, the filter / sort popup open over it with the offense sort checked.
   */
  async roster(w: number, h: number, popup = false): Promise<{ png: string; texts: ReturnType<typeof collectionTexts>; popup: ReturnType<typeof filterSortTexts>; titles: string[] }> {
    const loc = new Loc(parseLoc(await (await fetch("/__test_content/localization/Loc_English.txt")).text()));
    const assets = new Assets(new Worker(new URL("./ui-real.worker.ts", import.meta.url), { type: "module" }), { loc });
    try {
      const gd = await Gamedata.load(assets, loc, [...COLLECTION_TABLES, ...UPGRADE_TABLES]); // the tables the roster screen loads (its badges read the upgrade tables)
      const STONE_A = 5680646742594476n; // crit power
      const STONE_B = 318931986155377n; // starlight
      // a made-up roster of twelve units, strongest first: level 90, the first five at gear tier 10, two stones
      const IDS = [5595621495782876n, 3841813098601882n, 6404465037911908n, 8440189078217169n, 792577974612189n, 6967976029580759n, 1727796772827020n, 8073126432543904n, 1224792624962111n, 2516666220254955n, 3077390668497398n, 1198211944242711n];
      const units = IDS.map((id, i): [bigint, number, number, bigint] => [id, 90, i < 5 ? 10 : 9, i % 2 ? STONE_B : STONE_A]);
      const SHARDS_OF = gd.table("unit").find((r) => r.obtainable && !units.some(([id]) => id === BigInt(Number(r.id))))!.id;
      const player = create(PlayerSchema, {
        itemInventory: [
          create(InventoryItemSchema, { id: BigInt(GOLD), count: 4_751_234n }),
          create(InventoryItemSchema, { id: BigInt(GEMS), count: 20_000n }),
          // a pile of one unit's shards: enough to unlock it
          create(InventoryItemSchema, { id: BigInt(gd.byId("unit").get(Number(SHARDS_OF))!.promotionMaterial as number), count: 200n }),
        ],
        unitInventory: units.map(([id, level, gearTier, stone], i) =>
          create(UnitSchema, { definitionId: id, level: BigInt(level), gearTier: BigInt(gearTier), rarity: 7n, sorcererStoneId: stone, powerRating: BigInt(100 - i) }),
        ),
      });
      const scene = await loadRoster(assets, loc, gd, player);
      if (popup) {
        scene.showPopup({ filter: -1, sort: 3 });
        setActive(scene.trees[3].root, true);
      }
      // the badges as a screen draws them (badges/apply.ts): no badge model here, so each counts nothing
      applyBadges(scene.trees, undefined);
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      drawScene(canvas, scene);
      return { png: canvas.toDataURL("image/png"), texts: collectionTexts(scene.trees[1]), popup: filterSortTexts(scene.trees[3]), titles: ["Filter", "Sort"].map((c) => textOf(scene.trees[3].root.find(`Overlay Canvas/Filter Sort Container/Tween Root/${c} Scroll View Canvas/Title`))) };
    } finally {
      assets.close();
    }
  },
};

const HERO = 16;
const GRAND = 7495537894870835;
const ENERGY = 2694745420183802n;

/**
 * A made-up player in the campaigns: the hero campaign's first map won (3, 3, 2, 3, 1, 3 stars) and its second map
 * open, the grand campaign's first battle open; a roster of units (Maleficent, a villain,
 * first), two spells, and a saved hero campaign squad.
 */
function campaignPlayer(): Player {
  const progress = (campaignId: number, mapIndex: number, nodeIndex: number, starLevel: number) =>
    create(CampaignProgressSchema, { campaignIdentifier: { campaignId: BigInt(campaignId), mapIndex: BigInt(mapIndex), nodeIndex: BigInt(nodeIndex), battleIndex: 0n }, starLevel: BigInt(starLevel) });
  const units: [bigint, number, number][] = [
    [5595621495782876n, 90, 10], // Maleficent
    [3841813098601882n, 90, 10], // Zeus
    [6404465037911908n, 90, 10], // Kida
    [8440189078217169n, 90, 10], // Ralph
    [792577974612189n, 90, 10], // Snow White
    [6967976029580759n, 90, 9], // Alice
    [1727796772827020n, 90, 9], // Rapunzel
  ];
  return create(PlayerSchema, {
    level: 60n,
    itemInventory: [
      create(InventoryItemSchema, { id: BigInt(GOLD), count: 3_731_000n }),
      create(InventoryItemSchema, { id: BigInt(GEMS), count: 15_013n }),
      create(InventoryItemSchema, { id: ENERGY, count: 120n }),
    ],
    // level 90 units with every ability unlocked: the squad leader (Zeus, the one with a leader ability) shows its mark
    unitInventory: units.map(([id, level, gearTier], i) => create(UnitSchema, { definitionId: id, level: BigInt(level), gearTier: BigInt(gearTier), rarity: 7n, powerRating: BigInt(300 - i), abilityLevel: Array.from({ length: 8 }, () => 1n) })),
    spellInventory: [create(SpellSchema, { definitionId: 4635352387481613n, level: 4n, powerRating: 40n }), create(SpellSchema, { definitionId: 6023951210974998n, level: 4n, powerRating: 30n })],
    campaignProgress: [...[3, 3, 2, 3, 1, 3].map((s, n) => progress(HERO, 0, n, s)), progress(HERO, 1, 0, 0), progress(GRAND, 0, 0, 0)],
    squadSelections: [create(PlayerSquadSelectionSchema, { gameMode: GM_CAMPAIGN, slot: BigInt(HERO), unitIds: [3841813098601882n, 6404465037911908n, 792577974612189n], spellIds: [4635352387481613n], leaderUnitId: 3841813098601882n })],
  });
}

/** Draws a scene at w × h: the PNG as a data URL. */
function png(scene: Scene, w: number, h: number): string {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  drawScene(canvas, scene);
  return canvas.toDataURL("image/png");
}

async function realSession() {
  const assets = new Assets(new Worker(new URL("./ui-real.worker.ts", import.meta.url), { type: "module" }));
  const loc = new Loc(parseLoc(await (await fetch("/__test_content/localization/Loc_English.txt")).text()));
  const gd = await Gamedata.load(assets, loc, CAMPAIGN_TABLES);
  return { assets, loc, gd };
}

const campaigns = {
  /** The campaign selector (main group) for the made-up player. */
  async selector(w: number, h: number): Promise<{ png: string; cards: ReturnType<typeof selectorTexts> }> {
    const { assets, loc, gd } = await realSession();
    try {
      const scene = await loadSelector(assets, loc, gd, campaignPlayer());
      return { png: png(scene, w, h), cards: selectorTexts(scene.trees[0]) };
    } finally {
      assets.close();
    }
  },

  /** The hero campaign's map, opened on the player's current map. */
  async map(w: number, h: number): Promise<{ png: string; texts: ReturnType<typeof campaignTexts> }> {
    const { assets, loc, gd } = await realSession();
    try {
      const scene = await loadCampaignMap(assets, loc, gd, campaignPlayer(), HERO);
      const { HorizontalScroll } = await import("../../src/ui/scroll");
      const { WORLD, mapStartOffset } = await import("../../src/screens/campaign-bindings");
      const world = scene.trees[0];
      const scroll = new HorizontalScroll(world.root.find(WORLD.viewport), world.root.find(WORLD.content));
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      scroll.measure(drawScene(canvas, scene)[0]!);
      scroll.to(mapStartOffset(world, scene.selected));
      return { png: png(scene, w, h), texts: campaignTexts(scene.trees[1], world) };
    } finally {
      assets.close();
    }
  },

  /** Node 1-A of the hero campaign as the server previews it (its enemies and loot). */
  async node(w: number, h: number): Promise<{ png: string; texts: ReturnType<typeof nodeDetailsTexts> }> {
    const { assets, loc, gd } = await realSession();
    try {
      const node = create(BattleNodeSchema, {
        name: "CAMPAIGNNODE_01_A_NAME",
        entryCostId: ENERGY,
        entryCostCount: 6n,
        enemyStats: { level: 7n, rarity: 1n, gearTier: 1n },
        possibleEnemies: [
          { contentId: 2616075322296139n, icon: "icons_units_rhino_guard/portrait_rhinoguard" },
          { contentId: 8449478245108925n, icon: "icons_units_shan_yu_scout/portrait_shan_yu_scout" },
          { contentId: 1477612890596684n, icon: "icons_units_frollo_archer/portrait_frollo_archer" },
          { contentId: 7941268070872890n, icon: "icons_units_goon/portrait_goon" },
        ],
        possibleRewardRanges: [
          { itemId: 3179470540328821n, countMin: 2, countMax: 2, lootTag: LootTag.FIRST_TIME_REWARD },
          { itemId: 3179470540328821n, countMin: 1, countMax: 1 },
          { itemId: 13n, countMin: 550, countMax: 550 },
          { itemId: 26n, countMin: 10, countMax: 10 },
          { itemId: 7073777338032942n, countMin: 24, countMax: 24 },
          { itemId: 30n, countMin: 6, countMax: 6 },
        ],
      });
      const scene = await loadNodeDetails(assets, loc, gd, campaignPlayer(), node);
      return { png: png(scene, w, h), texts: nodeDetailsTexts(scene.trees[0]) };
    } finally {
      assets.close();
    }
  },

  /** The squad select of hero 1-A, prefilled from the saved squad; with the unit picker open when `picker`. */
  async squad(w: number, h: number, picker = false): Promise<{ png: string; texts: ReturnType<typeof squadTexts> }> {
    const { assets, loc, gd } = await realSession();
    try {
      const scene = await loadSquadSelect(assets, loc, gd, campaignPlayer(), campaignTarget(gd, { campaignId: HERO, mapIndex: 0, nodeIndex: 0, battleIndex: 0 }));
      scene.trees[1]!.root.active = picker;
      return { png: png(scene, w, h), texts: squadTexts(scene.trees[0]!) };
    } finally {
      assets.close();
    }
  },
};

/** An event group of the set's Sorcerer's Trials with one event of three tiers (the second with a reward chest). */
function trials(): GroupModel[] {
  const GROUP = 8813873355469199n;
  const EVENT = 4014865103971579n;
  const group = create(EventGroupSchema, {
    contentId: GROUP,
    name: "ST_202004_AbilityUpgradeMaterials_META_NAME",
    description: "ST_202004_AbilityUpgradeMaterials_META_DESC",
    image: "icons_scheduled_events_sorcerers_trials/abilityupgrade_event_meta",
    showcaseItems: [133n, 3883066061505188n, 6221535176831871n],
    hasPlayerActivated: true,
  });
  const tier = (i: number) => ({
    id: { eventContentId: EVENT, tierIndex: BigInt(i) },
    battleNode: {
      name: `ST_202004_AbilityUpgradeMaterials_A_${i}_NAME`,
      description: "ST_202004_AbilityUpgradeMaterials_A_Tiers_DESC",
      recommendedDescription: `ST_202004_AbilityUpgradeMaterials_A_${i}_RECOMMENDED`,
      possibleRewardRanges: [
        { itemId: 133n, countMin: 12 + 4 * i, countMax: 16 + 4 * i },
        { itemId: 3883066061505188n, countMin: 4, countMax: 6 },
        { itemId: 13n, countMin: 5000, countMax: 5000, lootTag: LootTag.FIRST_TIME_REWARD },
      ],
    },
    ...(i === 1 ? { rewardChest: { name: "ST_202004_AbilityUpgradeMaterials_META_NAME", possibleRewards: [] } } : {}),
  });
  const event = create(EventSchema, {
    contentId: EVENT,
    name: "ST_202004_AbilityUpgradeMaterials_A_NAME",
    description: "ST_202004_AbilityUpgradeMaterials_A_DESC",
    image: "icons_scheduled_events_sorcerers_trials/st_abilityupgradematerials_meta_layer",
    battleLimit: 2n,
    beginTimestamp: 1_000n,
    endTimestamp: 1_000_000n,
    requirePreviousTierCompletion: true,
    allowInstantBattle: true,
    showcaseItems: [133n, 3883066061505188n],
    eventGroupId: GROUP,
    battleLimitRefreshCost: [{ itemId: 31n, count: 150n }],
    tiers: [0, 1, 2].map(tier),
  });
  return eventGroups("scheduled", [event], 0, [group]);
}

function trialsPlayer(): Player {
  const p = campaignPlayer();
  const id = (i: number) => ({ eventContentId: 4014865103971579n, tierIndex: BigInt(i) });
  p.eventProgress = [create(EventProgressSchema, { id: id(0), starCount: 3n }), create(EventProgressSchema, { id: id(1), starCount: 2n })];
  p.eventStatus = [create(EventStatusSchema, { eventContentId: 4014865103971579n, battlesRemaining: 1n, nextBattleLimitResetTimestamp: 50_000n })];
  return p;
}

const events = {
  /** The event view at one of its lists (the trials' group, its event, its tiers), bound to the real view. */
  async render(level: Level, w: number, h: number): Promise<{ png: string; texts: ReturnType<typeof eventViewTexts> }> {
    const loc = new Loc(parseLoc(await (await fetch("/__test_content/localization/Loc_English.txt")).text()));
    // the view's fixed labels localized as the app's assets do
    const assets = new Assets(new Worker(new URL("./ui-real.worker.ts", import.meta.url), { type: "module" }), { loc });
    try {
      const gd = await Gamedata.load(assets, loc, EVENT_TABLES);
      const player = trialsPlayer();
      const scene = await loadEventScene(assets, gd, player, trials());
      await bindEventScene(assets, loc, scene, { kind: "scheduled", level, group: 0, eventId: 4014865103971579n, panel: "Rewards" }, player, 20_000, { play: (t) => t });
      return { png: png(scene, w, h), texts: eventViewTexts(scene.trees[0]) };
    } finally {
      assets.close();
    }
  },
};

/** the prefab key a component somewhere in the tree references by field `ref` */
function findRef(n: UiNode, ref: string): string | undefined {
  for (const c of n.components) if (c.prefabRefs?.[ref]) return c.prefabRefs[ref];
  for (const ch of n.children) {
    const k = findRef(ch, ref);
    if (k) return k;
  }
  return undefined;
}

/** draws a scene on the UI layer onto a new w × h canvas */
function paint(scene: Scene, w: number, h: number, transparent = false): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  drawScene(canvas, scene, transparent);
  return canvas;
}

/** a 2D copy of a drawn canvas to read pixels from (over `background`, if given) */
function readable(drawn: HTMLCanvasElement, background?: string): CanvasRenderingContext2D {
  const copy = document.createElement("canvas");
  copy.width = drawn.width;
  copy.height = drawn.height;
  const ctx = copy.getContext("2d", { willReadFrequently: true })!;
  if (background) {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, copy.width, copy.height);
  }
  ctx.drawImage(drawn, 0, 0);
  return ctx;
}

declare global {
  interface Window {
    ui: typeof ui;
    campaigns: typeof campaigns;
    events: typeof events;
  }
}
window.ui = ui;
window.campaigns = campaigns;
window.events = events;
document.title = "ready";
