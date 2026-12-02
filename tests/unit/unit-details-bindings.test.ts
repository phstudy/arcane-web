import { describe, expect, test } from "vitest";
import { ABILITY_ITEM, DETAILS, DETAILS_HIDDEN, bindDetails, detailsIcons, detailsModel, detailsTexts, slotBackgrounds, type DetailsModel } from "../../src/screens/unit-details-bindings";
import { ownedBy } from "../../src/screens/unit-upgrades";
import { UiNode, type Rgba, type UiTree } from "../../src/ui/tree";
import { build, image, label, other, raw, sprite, view } from "../support/ui-tree";
import { GEAR, GOLD, HERO_ROW, LOC, POTIONS, TOKENS, gamedata, heroUnit } from "../support/unit-gamedata";

// The unit details view bound to a unit: the player's own (stars, level, power, gear, promotion) or one not owned yet
// (the unlock progress), from gamedata and the player as the original fills it.

const STATE_DATA = "_serializedFields.GearSlotStateData.";
const COLORS: Record<string, Rgba> = {
  EquippedColor: [1, 1, 0.9, 1],
  UnequippedColor: [0.1, 1, 0.9, 1],
  CanEquipColor: [0.2, 0.9, 0.9, 1],
  CanEquipFailsRequirementsColor: [1, 0.3, 0.4, 1],
  CanCraftColor: [0.3, 0.8, 0.9, 1],
  CanCraftFailsRequirementsColor: [1, 0.3, 0.4, 1],
};

function gearSlot(i: number): UiNode {
  const n = (name: string, comps = [image()]) => new UiNode({ name, active: true, rect: null, components: comps, children: [] });
  const suffix = i ? ` (${i})` : "";
  return new UiNode({
    name: "Gear Slot",
    active: true,
    rect: null,
    components: [],
    children: [n(`BGa${suffix}`, [{ ...image(), color: [0.5, 0.5, 0.5, 1] } as never]), n(`Glow${suffix}`), n("Slot State"), n(`State Label${suffix}`, [label("*")])],
  });
}

function detailsView(): UiTree {
  const root = build("UnitDetailsView", {
    [DETAILS.name]: [label("UNIT NAME")],
    [DETAILS.cycleLeft]: [image()],
    [DETAILS.cycleRight]: [image()],
    [DETAILS.spinner]: [image()],
    [DETAILS.powerLabel]: [label("000")],
    [DETAILS.categories]: [label("CAT")],
    [DETAILS.statsButton]: [image()],
    [DETAILS.originIcon]: [image()],
    [DETAILS.originLabel]: [label("ORIGIN")],
    [DETAILS.level]: [label("LEVEL")],
    [DETAILS.train]: [image()],
    [`${DETAILS.train}/Badge`]: [image()],
    [`${DETAILS.rarity}/Rarity Icon`]: [image()],
    [DETAILS.promoMaterialIcon]: [raw()],
    [DETAILS.promoCount]: [label("0 / 0")],
    [DETAILS.promoteCost]: [label("1")],
    [DETAILS.promoteCostIcon]: [raw()],
    [`${DETAILS.promote}/Badge`]: [image()],
    [DETAILS.find]: [image()],
    [DETAILS.promoteOff]: [],
    [DETAILS.lockedProgress]: [image()],
    [DETAILS.lockedProgressLabel]: [label("000 / 000")],
    [DETAILS.lockedMaterialIcon]: [raw()],
    [DETAILS.lockedDescription]: [label("desc")],
    [`${DETAILS.unlock}/Badge`]: [image()],
    [DETAILS.lockedFind]: [image()],
    [`${DETAILS.lockedRarity}/Rarity Icon`]: [image()],
    [DETAILS.gearSlots]: [],
    [DETAILS.gearTier]: [label("GEAR TIER")],
    [DETAILS.equipAll]: [image()],
    [DETAILS.gearStats]: [label("+10 Health")],
    [DETAILS.tierUp]: [image()],
    [DETAILS.affinity]: [],
    [DETAILS.skins]: [image()],
    [`${DETAILS.skins}/badge (1)`]: [image()],
    [DETAILS.stoneImage]: [raw()],
    [DETAILS.favoriteIcon]: [image()],
    [DETAILS.abilityContent]: [],
    [DETAILS.backgroundFrame]: [image()],
    ...Object.fromEntries(DETAILS_HIDDEN.map((h) => [h.path, []])),
  });
  // seven stars per widget, all the same name as in the prefab
  for (const w of [DETAILS.rarity, DETAILS.lockedRarity]) {
    const widget = root.find(w);
    widget.components.push(other("UnitRarityWidget", { spriteRefs: { _filledSprite: sprite(1n), _emptySprite: sprite(2n) } }));
    widget.children = Array.from({ length: 7 }, () => widget.children[0]!.clone());
  }
  root.find(DETAILS.gearSlots).children = Array.from({ length: 6 }, (_, i) => gearSlot(i));
  root.components.push(
    other("UnitDetailsViewMonoBehaviour", {
      spriteRefs: {
        [`${STATE_DATA}EquippedSprite`]: sprite(10n),
        [`${STATE_DATA}CanEquipSprite`]: sprite(11n),
        [`${STATE_DATA}CanCraftSprite`]: sprite(12n),
        [`${STATE_DATA}FindSprite`]: sprite(13n),
        "_serializedFields.UnitOriginSpriteLookup._sprites.0": { ...sprite(20n), name: "affinity_kingdom" },
        "_serializedFields.UnitOriginSpriteLookup._sprites.1": { ...sprite(21n), name: "affinity_other" },
      },
      colorRefs: Object.fromEntries(Object.entries(COLORS).map(([k, v]) => [`${STATE_DATA}${k}`, v])),
    }),
  );
  root.find(DETAILS.abilities).components.push(other("WrappedScrollRect", { prefabRefs: { _listItem: "shared:1" } }));
  const item = build("Ability List Item", {
    [ABILITY_ITEM.icon]: [raw()],
    [ABILITY_ITEM.frame]: [image()],
    [ABILITY_ITEM.chargeBg]: [image()],
    [ABILITY_ITEM.special]: [raw()],
    [ABILITY_ITEM.level]: [label("LVL 4")],
    [ABILITY_ITEM.locked]: [image()],
    [ABILITY_ITEM.leader]: [image()],
    [ABILITY_ITEM.name]: [label("name")],
    [ABILITY_ITEM.type]: [label("type")],
    [ABILITY_ITEM.badge]: [image()],
  });
  item.find("AbilityCardWidget").components.push(other("AbilityCardWidget", { spriteRefs: { _unitFrameSprite: sprite(30n) } }));
  const pips = new UiNode({ name: "Charge Root", active: true, rect: null, components: [other("AbilityChargeWidget", { colorRefs: { _emptyColor: [1, 1, 0, 1], _fullColor: [1, 0, 1, 1], _allFullColor: [0, 1, 0, 1] } })], children: [] });
  pips.children = Array.from({ length: 10 }, (_, i) => new UiNode({ name: `Charge${i ? ` (${i})` : ""}`, active: true, rect: null, components: [image()], children: [] }));
  item.find("AbilityCardWidget/Ability Content Container").children.push(pips);
  return view("ui_view_unitdetailsview", root, { "shared:1": item });
}

async function bound(unit: ReturnType<typeof heroUnit> | undefined, items: Record<number, number>, playerLevel = 10, cycle = true) {
  const gd = await gamedata();
  const m = detailsModel(HERO_ROW, unit, gd, LOC, playerLevel, ownedBy({ itemInventory: Object.entries(items).map(([id, count]) => ({ id: BigInt(id), count: BigInt(count) })) } as never));
  const v = detailsView();
  const icons = new Map(detailsIcons(m).map((icon, i) => [icon, { bundle: "icons", pathId: BigInt(100 + i) }]));
  bindDetails(v, m, LOC, { cycle, loading: false, icons, slotBackgrounds: slotBackgrounds(v), findUnlocked: true });
  return { v, m };
}

test("the stone button and the favourite button each wait for their own feature (the stone's also for an owned unit)", async () => {
  const gd = await gamedata();
  const shown = (unit: ReturnType<typeof heroUnit> | undefined, extras: { favorite: boolean | null; stones?: boolean }) => {
    const v = detailsView();
    bindDetails(v, detailsModel(HERO_ROW, unit, gd, LOC, 10, () => 0, extras), LOC, { cycle: true, loading: false, icons: new Map(), slotBackgrounds: slotBackgrounds(v), findUnlocked: true });
    return [v.root.find(DETAILS.favorite).active, v.root.find(DETAILS.stone).active];
  };
  expect(shown(heroUnit(), { favorite: false, stones: false })).toEqual([true, false]);
  expect(shown(heroUnit(), { favorite: null, stones: true })).toEqual([false, true]);
  expect(shown(heroUnit(), { favorite: null })).toEqual([false, false]);
  expect(shown(undefined, { favorite: true, stones: true })).toEqual([true, false]);
});

const stars = (v: UiTree, path: string) => v.root.find(path).children.filter((s) => s.component("Image")!.sprite?.pathId === 1n).length;

describe("the player's own unit", () => {
  test("name, stars, level, power, categories and origin", async () => {
    const { v } = await bound(heroUnit({ rarity: 2n, level: 3n, powerRating: 1234567n }), {});
    const t = detailsTexts(v);
    expect(t).toMatchObject({ name: "HERO", level: "LEVEL: 3", power: "1,234,567", categories: "HERO", origin: "KINGDOM", cycle: true });
    expect(stars(v, DETAILS.rarity)).toBe(2);
    // an empty star is black, a filled one white
    expect(v.root.find(DETAILS.rarity).children[2]!.component("Image")!.color).toEqual([0, 0, 0, 1]);
    // the visual tier's name colour; the origin's icon from the view's sprite lookup by its name
    expect(v.root.find(DETAILS.name).component("Text")!.color).toEqual([1, 0, 0, 1]);
    expect(v.root.find(DETAILS.originIcon).component("Image")!.sprite!.pathId).toBe(20n);
  });

  test("a worn skin's name; one unit in the cycle list: no prev / next", async () => {
    const { v } = await bound(heroUnit({ skinItemId: 8001n }), {}, 10, false);
    expect(detailsTexts(v)).toMatchObject({ name: "SKINNED HERO", cycle: false });
  });

  test("abilities in their details order, with level, type and the leader mark; a locked one shows its lock", async () => {
    const { v } = await bound(heroUnit({ abilityLevel: [1n, 2n, 0n] }), {});
    expect(detailsTexts(v).abilities).toEqual([
      { name: "STRIKE", type: "BASIC", level: "LVL 1" },
      { name: "LUCK", type: "CHANCE (Auto)", level: "LVL 2" },
      { name: "COMMAND", type: "LEADER", level: null },
    ]);
    const items = v.root.find(DETAILS.abilityContent).children;
    expect(items.map((i) => [i.find(ABILITY_ITEM.locked).active, i.find(ABILITY_ITEM.leader).active])).toEqual([
      [false, false],
      [false, false],
      [true, true],
    ]);
    expect(items[0]!.find(ABILITY_ITEM.icon).component("RawImage")!.texture).not.toBeNull();
  });

  test("an ability's charge pips: as many as it costs, all in the full colour when it starts charged", async () => {
    const def = structuredClone(HERO_ROW);
    def.abilities[0]!.levels[0] = { ...def.abilities[0]!.levels[0]!, initialMana: 1, manaCost: 3 } as never;
    const gd = await gamedata();
    const v = detailsView();
    bindDetails(v, detailsModel(def, heroUnit(), gd, LOC, 10, () => 0), LOC, { cycle: true, loading: false, icons: new Map(), slotBackgrounds: slotBackgrounds(v), findUnlocked: true });
    const pips = v.root.find(DETAILS.abilityContent).children[0]!.find(ABILITY_ITEM.charges).children;
    expect(pips.map((p) => p.active)).toEqual([true, true, true, false, false, false, false, false, false, false]);
    expect(pips.slice(0, 3).map((p) => p.component("Image")!.color)).toEqual([
      [1, 0, 1, 1],
      [1, 1, 0, 1],
      [1, 1, 0, 1],
    ]);
  });

  test("promotion: PROMOTE with the shards on hand, FIND without; the max-rarity part at the last star", async () => {
    expect(detailsTexts((await bound(heroUnit({ rarity: 2n }), { [TOKENS]: 30, [GOLD]: 5000 })).v)).toMatchObject({ promote: "promote", shards: "30 / 25" });
    const short = await bound(heroUnit({ rarity: 2n }), { [TOKENS]: 3 });
    expect(detailsTexts(short.v)).toMatchObject({ promote: "find", shards: "3 / 25" });
    expect(short.v.root.find(DETAILS.promoteCost).component("Text")!.text).toBe("2,000");
    const max = await bound(heroUnit({ rarity: 3n }), {});
    expect(detailsTexts(max.v).promote).toBe("max");
    expect(max.v.root.find(DETAILS.rarity).active).toBe(false);
  });

  test("gear: the tier, each slot's state label, the tier-up button only once every slot is on", async () => {
    const { v, m } = await bound(heroUnit({ level: 3n }), { [GEAR.b]: 1, [GEAR.c]: 1, [GEAR.thread]: 3 });
    expect(detailsTexts(v)).toMatchObject({ gearTier: "GEAR TIER: 1", gear: ["", "EQUIP", "EQUIP", "FIND", "COMBINE", "FIND"] });
    expect(m.canEquipAny).toBe(true);
    expect(v.root.find(DETAILS.tierUp).active).toBe(false);
    const slots = v.root.find(DETAILS.gearSlots).children;
    // the state's icon and colour, from the view's gear slot state data
    expect(slots[0]!.find("Slot State").component("Image")!.sprite!.pathId).toBe(10n);
    expect(slots[2]!.find("Slot State").component("Image")!.color).toEqual(COLORS.CanEquipFailsRequirementsColor);
    expect(slots[1]!.find("Glow (1)").active).toBe(true);
    expect(slots[0]!.find("Glow").active).toBe(false);
    // backgrounds keep their own colour until the tier can go up
    expect(slots[0]!.find("BGa").component("Image")!.color).toEqual([0.5, 0.5, 0.5, 1]);

    const full = await bound(heroUnit({ gearSlotEquipped: [true, true, true, true, true, true] }), {});
    expect(full.v.root.find(DETAILS.tierUp).active).toBe(true);
    expect(full.v.root.find(DETAILS.gearSlots).children[0]!.find("BGa").component("Image")!.color).toEqual([0, 1, 0, 1]);
  });

  test("the level-up button stops at the player's level", async () => {
    expect((await bound(heroUnit({ level: 5n }), { [POTIONS]: 999 }, 5)).m.canTrain).toBe(false);
    expect((await bound(heroUnit({ level: 4n }), {}, 5)).m.canTrain).toBe(true);
  });

  test("placeholders for flows not wired are hidden; the equip stat label starts empty", async () => {
    const { v } = await bound(heroUnit(), {});
    for (const h of DETAILS_HIDDEN) expect(v.root.find(h.path).active, h.path).toBe(false);
    expect(v.root.find(DETAILS.gearStats).component("Text")!.text).toBe("");
  });
});

describe("a unit the player does not own", () => {
  test("its unlock rarity, the token progress and description; no level, gear or promotion part", async () => {
    const { v, m } = await bound(undefined, { [TOKENS]: 10 });
    const t = detailsTexts(v);
    expect(t).toMatchObject({ name: "HERO", level: null, gearTier: null, gear: [], promote: "locked-find", shards: "10 / 25", power: "0" });
    expect(stars(v, DETAILS.lockedRarity)).toBe(2);
    expect(v.root.find(DETAILS.lockedDescription).component("Text")!.text).toBe("COLLECT 25 TOKENS<br>TO UNLOCK<br>HERO");
    expect(v.root.find(DETAILS.lockedProgress).component("Image")!.fillAmount).toBeCloseTo(0.4);
    expect(m.abilities.every((a) => a.level === 0)).toBe(true);
    expect(detailsTexts((await bound(undefined, { [TOKENS]: 25 })).v).promote).toBe("unlock");
  });
});

test("the icons a model draws: abilities, the stone, the gold", async () => {
  const gd = await gamedata();
  const m: DetailsModel = detailsModel(HERO_ROW, heroUnit(), gd, LOC, 10, () => 0);
  expect(detailsIcons(m)).toEqual(["icons_units_hero/basic", "icons_units_hero/passive", "icons_units_hero/leader", "icons_currency/gold"]);
});
