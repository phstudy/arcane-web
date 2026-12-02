import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { Gamedata, type GamedataSource } from "../../src/content/gamedata";
import { Loc, parseLoc } from "../../src/content/loc";
import { UnitSchema } from "../../src/gen/serverproto_pb";
import {
  applyRosterBindings,
  CONTENT,
  HEADER,
  ITEM,
  ITEM_HIDDEN,
  rosterCards,
  rosterLook,
  rosterTexts,
  SCROLL_VIEW,
  type RosterCard,
} from "../../src/screens/roster-bindings";
import { LIST_ITEM_FIELD } from "../../src/screens/bind";
import { textOf, UiNode, type SpriteRef, type UiComponent, type UiTree } from "../../src/ui/tree";

// The roster's list filled from the player's units: a synthetic unit list view (only the nodes the bindings touch) and
// gamedata tables shaped like the content set's.

const label = (s: string): UiComponent => ({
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
const sprite = (pathId: bigint): SpriteRef => ({ bundle: "shared", pathId, w: 16, h: 16, border: [0, 0, 0, 0], ppu: 100 });
const EMPTY = sprite(1n);
const FILLED = sprite(2n);
const image = (s: SpriteRef | null = null): UiComponent => ({
  type: "Image",
  enabled: true,
  kind: "Image",
  sprite: s,
  color: [1, 1, 1, 1],
  imageType: 0,
  fillMethod: 0,
  fillAmount: 1,
  fillOrigin: 0,
  fillClockwise: true,
  preserveAspect: false,
  fillCenter: true,
  ppuMul: 1,
  slicedFill: false,
});
const raw = (): UiComponent => ({ type: "RawImage", enabled: true, kind: "RawImage", texture: null, color: [1, 1, 1, 1], uvRect: { x: 0, y: 0, w: 1, h: 1 } });
const node = (name: string, components: UiComponent[] = [], children: UiNode[] = []) => new UiNode({ name, active: true, rect: null, components, children });

function item(): UiNode {
  const stars = Array.from({ length: 7 }, (_, i) => node(`Rarity Icon ${i + 1}`, [image(EMPTY)]));
  return node("UnitListItem", [], [
    node("Unit Icon", [raw()]),
    node("BG", [image()]),
    node("Card Color", [image()], [node("Color Level Label", [label("1")])]),
    node("Rarity Widget", [{ type: "UnitRarityWidget", enabled: true, kind: "Other", spriteRefs: { _emptySprite: EMPTY, _filledSprite: FILLED } }], stars),
    node("Level Label Number", [label("99")]),
    node("Selected", [image()]),
    node("Active Bonus", [raw()]),
    node("Stone Container", [], [node("Stone Image", [raw()])]),
    node("Health Bar", [], [node("Fill", [image()])]),
  ]);
}

function view(): UiTree {
  const content = node("Content", [{ type: "WrappedGridLayoutGroup", enabled: true, kind: "Other" }]);
  const scroll = node("Scroll View", [{ type: "WrappedScrollRect", enabled: true, kind: "Other", prefabRefs: { [LIST_ITEM_FIELD]: "shared:100" } }], [node("Viewport", [], [content])]);
  const root = node("UnitListView", [], [node("Overlay Canvas", [], [node("Header Label", [label("*HEADER")]), node("Scroll View Canvas", [], [scroll])])]);
  return { bundle: "ui_view_unitlistview", path: "p", root, prefabs: { "shared:100": item() } };
}

const color = (r: number, g: number, b: number, a = 1) => ({ r, g, b, a });
const ALICE = 101;
const ZEUS = 102;
const MERIDA = 103;
const STONE = 900;
const MERIDA_SKIN = 901;
const TABLES: Record<string, unknown> = {
  unit: [
    { id: ALICE, nameKey: "ALICE_UNIT_NAME", icon: "icons_units_alice/portrait_alice", skins: [] },
    { id: ZEUS, nameKey: "ZEUS_UNIT_NAME", icon: "icons_units_zeus/portrait_zeus", skins: [] },
    { id: MERIDA, nameKey: "MERIDA_UNIT_NAME", icon: "icons_units_merida/portrait_merida", skins: [{ skinItemId: MERIDA_SKIN, unitIcon: "icons_units_merida_ballgown/portrait_merida_ballgown" }] },
  ],
  constants: {
    gearTierColors: [color(250, 249, 245), color(184, 233, 134), color(74, 144, 226), color(185, 78, 255), color(255, 176, 8)],
    unitHealthColorHigh: color(98, 255, 28),
    unitHealthColorMedium: color(255, 159, 0),
    unitHealthColorLow: color(246, 15, 76),
    unitHealthHigh: 0.6,
    unitHealthMedium: 0.3,
  },
  inventoryItem: [{ id: STONE, type: "SORCERER_STONE", icon: "icons_inventory_stone/offense_00" }],
};
const source: GamedataSource = { tables: async (names) => Object.fromEntries(names.filter((n) => n in TABLES).map((n) => [n, TABLES[n]])) };
const gamedata = () => Gamedata.load(source, new Loc(new Map()), ["unit", "constants", "inventoryItem"]);
const LOC = new Loc(parseLoc("UNIT_LIST_VIEW_TITLE|COLLECTION"));

const unit = (definitionId: number, p: MessageInitShape<typeof UnitSchema> = {}) =>
  create(UnitSchema, { definitionId: BigInt(definitionId), level: 1n, rarity: 1n, gearTier: 1n, powerRating: 100n, ...p });

describe("roster cards", () => {
  test("the player's units, strongest first, with portrait (the skin's when one is worn), stone icon, level, stars and gear tier", async () => {
    const units = [
      unit(ALICE, { level: 87n, rarity: 5n, gearTier: 4n, powerRating: 9000n }),
      unit(ZEUS, { level: 90n, rarity: 7n, gearTier: 5n, powerRating: 12000n, sorcererStoneId: BigInt(STONE) }),
      unit(MERIDA, { level: 50n, rarity: 3n, gearTier: 2n, powerRating: 4000n, skinItemId: BigInt(MERIDA_SKIN) }),
      unit(424242, { powerRating: 99999n }), // no gamedata row (not in this content set): left out
    ];
    expect(rosterCards(units, await gamedata())).toEqual<RosterCard[]>([
      { definitionId: BigInt(ZEUS), level: 90, rarity: 7, gearTier: 5, portrait: "icons_units_zeus/portrait_zeus", stone: "icons_inventory_stone/offense_00" },
      { definitionId: BigInt(ALICE), level: 87, rarity: 5, gearTier: 4, portrait: "icons_units_alice/portrait_alice", stone: null },
      { definitionId: BigInt(MERIDA), level: 50, rarity: 3, gearTier: 2, portrait: "icons_units_merida_ballgown/portrait_merida_ballgown", stone: null },
    ]);
  });

  test("equal power: by name key, as the game compares two owned units", async () => {
    const units = [unit(ZEUS, { powerRating: 500n }), unit(MERIDA, { powerRating: 500n }), unit(ALICE, { powerRating: 500n })];
    expect(rosterCards(units, await gamedata()).map((c) => Number(c.definitionId))).toEqual([ALICE, MERIDA, ZEUS]);
  });

  test("gear tier colours and health colours from constants, as 0..1 colours", async () => {
    const look = rosterLook(await gamedata());
    expect(look.gearTierColors[3]).toEqual([185 / 255, 78 / 255, 1, 1]);
    expect(look.healthColor(1)).toEqual([98 / 255, 1, 28 / 255, 1]);
    expect(look.healthColor(0.6)).toEqual([98 / 255, 1, 28 / 255, 1]);
    expect(look.healthColor(0.59)).toEqual([1, 159 / 255, 0, 1]);
    expect(look.healthColor(0.1)).toEqual([246 / 255, 15 / 255, 76 / 255, 1]);
  });
});

describe("roster bindings", () => {
  const cards: RosterCard[] = [
    { definitionId: 1n, level: 90, rarity: 7, gearTier: 5, portrait: "icons_units_zeus/portrait_zeus", stone: "icons_inventory_stone/offense_00" },
    { definitionId: 2n, level: 87, rarity: 5, gearTier: 4, portrait: "icons_units_alice/portrait_alice", stone: null, health: 0.25 },
  ];
  const icons = new Map([
    ["icons_units_zeus/portrait_zeus", { bundle: "icons_units_zeus", pathId: 7n }],
    ["icons_inventory_stone/offense_00", { bundle: "icons_inventory_stone", pathId: 8n }],
  ]);

  test("one list item per card, from the prefab the scroll view names, each filled from its card", async () => {
    const v = view();
    applyRosterBindings(v, cards, LOC, rosterLook(await gamedata()), icons);
    expect(textOf(v.root.find(HEADER))).toBe("COLLECTION");
    const items = v.root.find(CONTENT).children;
    expect(items).toHaveLength(2);
    expect(items[0]).not.toBe(v.prefabs["shared:100"]); // copies: the prefab itself stays as extracted

    const [zeus, alice] = items as [UiNode, UiNode];
    expect(zeus.find(ITEM.portrait).component("RawImage")!.texture).toEqual({ bundle: "icons_units_zeus", pathId: 7n });
    expect(alice.find(ITEM.portrait).component("RawImage")!.texture).toBeNull(); // not located: drawn as nothing
    expect(zeus.find(ITEM.portrait).active).toBe(true);
    expect(alice.find(ITEM.portrait).active).toBe(false);
    expect(textOf(zeus.find(ITEM.level))).toBe("90");
    expect(textOf(zeus.find(ITEM.gearTierLabel))).toBe("5");
    for (const path of [ITEM.gearColor, ITEM.gearBadge]) {
      expect(zeus.find(path).component("Image")!.color, path).toEqual([1, 176 / 255, 8 / 255, 1]);
      expect(alice.find(path).component("Image")!.color, path).toEqual([185 / 255, 78 / 255, 1, 1]);
    }
    const stars = (n: UiNode) => n.find(ITEM.stars).children.map((s) => (s.component("Image")!.sprite?.pathId === FILLED.pathId ? "*" : "."));
    expect(stars(zeus).join("")).toBe("*******");
    expect(stars(alice).join("")).toBe("*****..");
    // the sorcerer stone where one is equipped
    expect(zeus.find(ITEM.stone).active).toBe(true);
    expect(zeus.find(ITEM.stoneImage).component("RawImage")!.texture).toEqual({ bundle: "icons_inventory_stone", pathId: 8n });
    expect(alice.find(ITEM.stone).active).toBe(false);
    // health only where the card has it (squads in raids); the collection shows none
    expect(zeus.find(ITEM.health).active).toBe(false);
    expect(alice.find(ITEM.health).active).toBe(true);
    const fill = alice.find(ITEM.healthFill).component("Image")!;
    expect(fill.fillAmount).toBe(0.25);
    expect(fill.color).toEqual([246 / 255, 15 / 255, 76 / 255, 1]);
    for (const item of items) for (const h of ITEM_HIDDEN) expect(item.find(h.path).active, h.path).toBe(false);
  });

  test("the squad picker marks the units already in the squad with the check mark", async () => {
    const v = view();
    applyRosterBindings(v, cards, LOC, rosterLook(await gamedata()), icons, new Set([cards[1]!.definitionId]));
    expect(v.root.find(CONTENT).children.map((i) => i.find("Selected").active)).toEqual([false, true]);
  });

  test("rosterTexts reads back what each card shows (the test hook)", async () => {
    const v = view();
    applyRosterBindings(v, cards, LOC, rosterLook(await gamedata()), icons);
    expect(rosterTexts(v)).toEqual([
      { level: "90", gearTier: "5", stars: 7 },
      { level: "87", gearTier: "4", stars: 5 },
    ]);
  });

  test("a view whose scroll view names no list item prefab is refused", async () => {
    const v = view();
    v.root.find(SCROLL_VIEW).components = [];
    const look = rosterLook(await gamedata());
    expect(() => applyRosterBindings(v, cards, LOC, look, icons)).toThrow(/list item/);
  });

  test("every hidden placeholder says why", () => {
    for (const h of ITEM_HIDDEN) expect(h.why.length, h.path).toBeGreaterThan(10);
  });
});
