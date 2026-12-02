import { expect, test } from "vitest";
import { GEAR_PATHS, GEAR_VIEW, bindGear, gearModel, gearTexts } from "../../src/screens/unit-gear-bindings";
import { slotBackgrounds } from "../../src/screens/unit-details-bindings";
import { UiNode } from "../../src/ui/tree";
import { build, image, label, other, raw, view } from "../support/ui-tree";
import { GEAR, HERO_ROW, LOC, gamedata, heroUnit } from "../support/unit-gamedata";

// The gear view for one slot: every slot's state, the selected item, its requirement, EQUIP / EQUIP ALL / TIER UP.

const loc = LOC;
function gearView() {
  const root = build("UnitGearView", {
    ...Object.fromEntries(Object.values(GEAR_PATHS).map((p) => [p, []])),
    [GEAR_PATHS.tierLabel]: [label("GEAR TIER X")],
    [GEAR_PATHS.stats]: [label("+10")],
    [`${GEAR_PATHS.itemIcon}/Icon`]: [raw()],
    [`${GEAR_PATHS.itemIcon}/Overlay 1`]: [image()],
    [`${GEAR_PATHS.itemIcon}/Overlay 2`]: [image()],
    [GEAR_PATHS.owned]: [label("YOU OWN: 999")],
    [GEAR_PATHS.name]: [label("NAME")],
    [GEAR_PATHS.requirement]: [label("REQ")],
    [GEAR_PATHS.tierIndicator]: [image()],
    [GEAR_PATHS.usedByCount]: [label("000")],
    [GEAR_PATHS.buyAndEquipCost]: [label("1")],
    [GEAR_PATHS.buyAllCost]: [label("1")],
    [GEAR_PATHS.buyAndEquipCostIcon]: [raw()],
    [GEAR_PATHS.buyAllCostIcon]: [raw()],
  });
  const slot = (i: number) => {
    const n = (name: string, comps = [image()]) => new UiNode({ name, active: true, rect: null, components: comps, children: [] });
    const sfx = i ? ` (${i})` : "";
    return new UiNode({ name: "Gear Slot", active: true, rect: null, components: [], children: [n(`BGa${sfx}`), n(`Glow${sfx}`), n("Selected"), n("Slot State"), n(`State Label${sfx}`, [label("*")]), n(`Buy And Equip Indicator${sfx}`)] });
  };
  const statRow = (i: number) => {
    const sfx = i ? ` (${i})` : "";
    const n = (name: string, comps = [label(name)]) => new UiNode({ name, active: true, rect: null, components: comps, children: [] });
    return new UiNode({
      name: `Gear Stat Row${sfx}`,
      active: true,
      rect: { anchorMin: { x: 0, y: 1 }, anchorMax: { x: 0, y: 1 }, pivot: { x: 0, y: 1 }, anchoredPosition: { x: 5, y: -40 * i }, sizeDelta: { x: 300, y: 40 } },
      components: [],
      children: [n("BG", [image()]), n("Stat Name"), n("Stat Value"), n("Stat Base Value"), n(`Mystery Label${sfx}`)],
    });
  };
  root.find(GEAR_PATHS.statRows).children = Array.from({ length: 11 }, (_, i) => statRow(i));
  root.find(GEAR_PATHS.slots).children.push(...Array.from({ length: 6 }, (_, i) => slot(i)));
  root.components.push(other("UnitGearViewMonoBehaviour", { numberRefs: { "_serializedFields.GearNoStatsMysteryLabelCount": 4 }, colorRefs: { "_serializedFields.RequirementMetLabelColor": [1, 1, 1, 1], "_serializedFields.RequirementFailedLabelColor": [1, 0, 0, 1] } }));
  return view(GEAR_VIEW, root);
}

const owns = (items: Record<number, number>) => (id: number) => items[id] ?? 0;

test("the selected slot's item, owned count and requirement (red when unmet); the slots' states", async () => {
  const gd = await gamedata();
  const v = gearView();
  const m = gearModel(HERO_ROW, heroUnit({ level: 3n }), 2, gd, loc, owns({ [GEAR.c]: 2, [GEAR.b]: 1 }));
  expect(m.canEquip).toBe(false); // level 3 < 20
  bindGear(v, m, loc, new Map(), slotBackgrounds(v, GEAR_PATHS.slots));
  expect(gearTexts(v)).toMatchObject({ tier: "GEAR TIER: 1", slots: ["", "EQUIP", "EQUIP", "FIND", "FIND", "FIND"], owned: "ITEM_OWNED_COUNT", equipAll: true, tierUp: false });
  expect(v.root.find(GEAR_PATHS.requirement).component("Text")!.color).toEqual([1, 0, 0, 1]);
  const slots = v.root.find(GEAR_PATHS.slots).children.filter((c) => c.name === "Gear Slot");
  expect(slots.map((s) => s.find("Selected").active)).toEqual([false, false, true, false, false, false]);
});

test("every slot on: the slots give way to the tier-up button", async () => {
  const gd = await gamedata();
  const v = gearView();
  bindGear(v, gearModel(HERO_ROW, heroUnit({ gearSlotEquipped: [true, true, true, true, true, true] }), 0, gd, loc, owns({})), loc, new Map(), slotBackgrounds(v, GEAR_PATHS.slots));
  expect(gearTexts(v)).toMatchObject({ slots: [], tierUp: true, equipAll: false });
});

test("the item's stat rows: what it adds (one value for as many stats as the slot gives) and the unit's value, stacked", async () => {
  const gd = await gamedata();
  const v = gearView();
  // slot b gives offense and health: the table's values for two stats
  bindGear(v, gearModel(HERO_ROW, heroUnit({ level: 3n, offense: 1234n, health: 89012n }), 1, gd, loc, owns({})), loc, new Map(), slotBackgrounds(v, GEAR_PATHS.slots));
  expect(gearTexts(v).stats).toEqual(["OFFENSE 7 1,234", "UNIT_STAT_HEALTH 60 89,012"]);
  const rows = v.root.find(GEAR_PATHS.statRows).children;
  // offense fills the first place, health (the view's third row) the second
  expect([rows[0]!.rect!.anchoredPosition.y, rows[2]!.rect!.anchoredPosition.y]).toEqual([-0, -40]);
  // an equipped slot shows the unit's values only
  bindGear(v, gearModel(HERO_ROW, heroUnit({ offense: 1234n, health: 89012n }), 0, gd, loc, owns({})), loc, new Map(), slotBackgrounds(v, GEAR_PATHS.slots));
  expect(gearTexts(v).stats).toEqual(["OFFENSE 1,234"]);
});

test("a slot giving no stat: the mystery rows", async () => {
  const gd = await gamedata();
  const v = gearView();
  bindGear(v, gearModel(HERO_ROW, heroUnit(), 3, gd, loc, owns({})), loc, new Map(), slotBackgrounds(v, GEAR_PATHS.slots));
  expect(gearTexts(v).stats).toEqual(["UNIT_GEAR_MYSTERY_STAT", "UNIT_GEAR_MYSTERY_STAT", "UNIT_GEAR_MYSTERY_STAT", "UNIT_GEAR_MYSTERY_STAT"]);
});

test("an owned item with the level met: EQUIP works", async () => {
  const gd = await gamedata();
  expect(gearModel(HERO_ROW, heroUnit({ level: 3n }), 1, gd, loc, owns({ [GEAR.b]: 1 })).canEquip).toBe(true);
});

test("VIP: BUY AND EQUIP in place of EQUIP for an item not on hand, BUY ALL with the summed cost; the other units needing the item", async () => {
  const gd = await gamedata();
  for (const id of [GEAR.d, GEAR.f]) (gd.byId("inventoryItem").get(id) as Record<string, unknown>).buyAndEquipCost = { itemId: 31, count: 40 };
  const v = gearView();
  const unit = heroUnit({ level: 3n });
  const m = gearModel(HERO_ROW, unit, 3, gd, loc, owns({}), { vip: true, usedBy: 2 });
  expect(m.buyable).toEqual([false, false, false, true, false, true]);
  bindGear(v, m, loc, new Map(), slotBackgrounds(v, GEAR_PATHS.slots));
  expect(gearTexts(v)).toMatchObject({ buyAndEquip: "40", buyAll: "80", usedBy: "2" });
  expect(v.root.find(GEAR_PATHS.equip).active).toBe(false);
  // not VIP: EQUIP as before, nothing to buy
  const plain = gearModel(HERO_ROW, unit, 3, gd, loc, owns({}), { vip: false, usedBy: 0 });
  bindGear(v, plain, loc, new Map(), slotBackgrounds(v, GEAR_PATHS.slots));
  expect(gearTexts(v)).toMatchObject({ buyAndEquip: null, buyAll: null, usedBy: null });
  expect(v.root.find(GEAR_PATHS.equip).active).toBe(true);
});
