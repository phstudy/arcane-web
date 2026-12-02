import { describe, expect, test } from "vitest";
import { createBattleState, type BattleState, type BattleUnit } from "../../src/battle/state";
import { BOSS, BOSS_NAME, BOSS_SLOT, BOSS_WIDGET, BossHud, BossRoster, bossShown, RAID_BAR, raidHealth, type BootstrapOf, bossCards, abilityUsage } from "../../src/screens/battle-boss-hud";
import { CARD } from "../../src/screens/battle-hud";
import { textOf } from "../../src/ui/tree";
import { build, image, label, raw, view } from "../support/ui-tree";

// The boss HUD: which units count as bosses, which widget shows them, what each widget shows.

const unit = (id: number, extra: Partial<BattleUnit> = {}): BattleUnit => ({
  id,
  team: 1,
  player: 2,
  definitionId: BigInt(id),
  bootstrapId: id,
  spawnIndex: 0,
  altPrefabId: 0,
  x: 0,
  y: 0,
  maxHp: 100,
  hp: 100,
  healthPercent: 0.5,
  shieldPercent: 0,
  speedBar: 0.25,
  alive: true,
  visible: true,
  effects: [],
  autoTarget: null,
  ccImmune: false,
  ...extra,
});
const withUnits = (units: BattleUnit[], encounter = 0): BattleState => ({ ...createBattleState({ playerId: 1 }), units: new Map(units.map((u) => [u.id, u])), encounter: { current: encounter, started: [encounter], ended: [] } });
/** units 10 and 11 are bosses, 12 a boss without a health bar, the rest regular */
const of: BootstrapOf = (u) => ({ unitSlotType: u.id >= 10 && u.id <= 12 ? BOSS_SLOT : 0, noHealthBar: u.id === 12, nameKey: `NAME_${u.id}`, icon: `icons/u${u.id}`, persistentId: u.id === 10 || u.id === 11 ? u.id : 0, abilities: [] });
const loc = { t: (k: string) => k.toLowerCase() };

function bossView() {
  const widget = (p: string, name: string) => ({
    [`${p}/${BOSS_WIDGET.health}`]: [image()],
    [`${p}/${BOSS_WIDGET.damage}`]: [image()],
    [`${p}/${BOSS_WIDGET.heal}`]: [image()],
    [`${p}/${BOSS_WIDGET.shieldFill}`]: [image()],
    [`${p}/${BOSS_WIDGET.speed}`]: [image()],
    [`${p}/${BOSS_WIDGET.portrait}`]: [raw()],
    [`${p}/${name}`]: [label("URSULA")],
    [`${p}/${BOSS_WIDGET.buffs}/More Buffs`]: [image()],
    [`${p}/${BOSS_WIDGET.cards}/${BOSS_WIDGET.card}/${BOSS_WIDGET.cardImage}`]: [raw()],
    [`${p}/${BOSS_WIDGET.cards}/${BOSS_WIDGET.card}/AbilityCardWidget/Ability Content Container/Scrim`]: [image()],
    [`${p}/${BOSS_WIDGET.cards}/${BOSS_WIDGET.card}/${CARD.stunned}`]: [image()],
    [`${p}/${BOSS_WIDGET.cards}/${BOSS_WIDGET.card}/${CARD.busy}`]: [image()],
  });
  return view(
    "ui_view_battlebosshudview",
    build("BattleBossHudView", {
      [RAID_BAR.fill]: [image()],
      [`${RAID_BAR.segments}/${RAID_BAR.divider}`]: [image()],
      "Overlay Canvas/Important Mutators Widget": [],
      ...widget(BOSS.wide, BOSS_NAME.wide),
      ...widget(BOSS.left, BOSS_NAME.left),
      ...widget(BOSS.right, BOSS_NAME.right),
    }),
  );
}

describe("battle boss HUD", () => {
  test("bosses: boss-slot units with a health bar, in spawn order; a dead one stays until the next encounter", () => {
    const r = new BossRoster();
    expect(r.update(withUnits([unit(1), unit(12), unit(11), unit(10)]), of)).toEqual([11, 10]);
    expect(r.has(11)).toBe(true);
    expect(r.has(1)).toBe(false);
    const dead = withUnits([unit(11, { alive: false }), unit(10)]);
    expect(r.update(dead, of)).toEqual([11, 10]);
    expect(r.update({ ...dead, encounter: { current: 1, started: [0, 1], ended: [0] } }, of)).toEqual([10]);
    const same = r.update({ ...dead, encounter: { current: 1, started: [0, 1], ended: [0] } }, of);
    expect(same).toBe(r.update({ ...dead, encounter: { current: 1, started: [0, 1], ended: [0] } }, of));
  });

  test("one boss in the wide widget with its name, portrait and bars; two in the left and right ones", () => {
    const t = bossView();
    const icons = new Map([["icons/u10", { bundle: "icons", pathId: 7n }]]);
    const hud = new BossHud(t, icons, null);
    expect(t.root.find("Overlay Canvas/RaidHealthBarWidget").active).toBe(false);
    const s = withUnits([unit(10)]);
    expect(hud.apply(bossShown(s, [10], of, loc))).toBe(true);
    const wide = t.root.find(BOSS.wide);
    expect([wide.active, t.root.find(BOSS.left).active, t.root.find(BOSS.right).active]).toEqual([true, false, false]);
    expect(textOf(wide.find(BOSS_NAME.wide))).toBe("name_10");
    expect(wide.find(BOSS_WIDGET.health).component("Image")!.fillAmount).toBe(0.5);
    expect(wide.find(BOSS_WIDGET.speed).component("Image")!.fillAmount).toBe(0.25);
    expect(wide.find(BOSS_WIDGET.portrait).component("RawImage")!.texture).toEqual({ bundle: "icons", pathId: 7n });
    expect(wide.find(BOSS_WIDGET.cards).children).toEqual([]);

    const two = withUnits([unit(10, { alive: false, healthPercent: 0 }), unit(11)]);
    hud.apply(bossShown(two, [10, 11], of, loc));
    expect([wide.active, t.root.find(BOSS.left).active, t.root.find(BOSS.right).active]).toEqual([false, true, true]);
    expect(textOf(t.root.find(BOSS.right).find(BOSS_NAME.right))).toBe("name_11");
    expect(t.root.find(BOSS.left).find(BOSS_WIDGET.portrait).component("RawImage")!.color).toEqual([0, 0, 0, 1]);
    // straight from the state: the same binding
    hud.applyState(withUnits([unit(11, { healthPercent: 0.75 })]), [11], of, loc);
    expect(textOf(wide.find(BOSS_NAME.wide))).toBe("name_11");
    expect(wide.find(BOSS_WIDGET.health).component("Image")!.fillAmount).toBe(0.75);
    expect(hud.apply([])).toBe(false);
  });

  test("the raid's total health: sequential encounters, or separate battles each over its own units", () => {
    // sequential: 3 encounters of 1 boss; the second encounter's boss at half health
    expect(raidHealth(0.5, 1, { unitsPerEncounter: [1, 1, 1], battleIndex: 0, others: [] })).toBeCloseTo((0.5 + 3 - 2) / 3);
    // separate battles: this one (index 1, two units) at 1.5 summed; battle 0's enemy at 0.4, battle 2's two at 1 and 0
    const s = { unitsPerEncounter: [1, 2, 2], battleIndex: 1, others: [{ battleIndex: 0, health: 0.4 }, { battleIndex: 1, health: 1 }, { battleIndex: 2, health: 1 }, { battleIndex: 2, health: 0 }] };
    expect(raidHealth(1.5, 0, s)).toBeCloseTo((0.75 + 0.4 + 0.5) / 3);
    expect(raidHealth(1, 0, { unitsPerEncounter: [], battleIndex: 0, others: [] })).toBe(0);
  });

  test("the raid bar: a divider between encounters, filled from the persistent bosses; hidden without a raid", () => {
    const t = bossView();
    const hud = new BossHud(t, new Map(), null, { unitsPerEncounter: [1, 1, 1, 1], battleIndex: 0, others: [] });
    const r = t.root;
    expect(r.find(RAID_BAR.root).active).toBe(true);
    const dividers = r.find(RAID_BAR.segments).children;
    expect(dividers.map((d) => d.rect!.anchorMin.x)).toEqual([0.25, 0.5, 0.75]);
    hud.applyState(withUnits([unit(10, { healthPercent: 0.5 })], 2), [10], of, loc);
    expect(r.find(RAID_BAR.fill).component("Image")!.fillAmount).toBeCloseTo((0.5 + 4 - 3) / 4);
    const plain = bossView();
    new BossHud(plain, new Map(), null);
    expect(plain.root.find(RAID_BAR.root).active).toBe(false);
  });
});

describe("boss hand", () => {
  const abilities = [
    { id: 2, icon: "icons/b", manaCost: 3, initialMana: 0, sortOrder: 2 },
    { id: 0, icon: "icons/a", manaCost: 0, initialMana: 0, sortOrder: 1 },
  ];
  const card = (abilityId: number, charge: number) => ({ sourceType: 1, sourceId: 10, abilityId, abilityType: 3, charge, cost: 0, ready: false, cooldownTurns: 0, impairment: 0, passive: false, granted: false });

  test("a card per ability in sort order, charged as the boss player's last hand says (none yet: its initial mana)", () => {
    expect(bossCards(unit(10), abilities, undefined)).toEqual([
      { icon: "icons/a", charged: true, impairment: 0 },
      { icon: "icons/b", charged: false, impairment: 0 },
    ]);
    expect(bossCards(unit(10), abilities, [card(2, 3)])).toEqual([
      { icon: "icons/a", charged: true, impairment: 0 },
      { icon: "icons/b", charged: true, impairment: 0 },
    ]);
    expect(bossCards(unit(11), abilities, [card(2, 3)])[1]!.charged).toBe(false);
    expect(bossCards(unit(10), [{ ...abilities[0]!, initialMana: 3 }], undefined)[0]!.charged).toBe(true);
  });

  test("a stunned boss's cards are impaired; one left its basic ability keeps only ability 0", () => {
    const effect = (iconType: number) => ({ iconType }) as never;
    expect(abilityUsage([effect(30)])).toBe("none");
    expect(abilityUsage([effect(39)])).toBe("basic");
    expect(abilityUsage([effect(1)])).toBe("all");
    // ability 0 (icons/a) first by its sort order, then ability 2
    expect(bossCards(unit(10, { effects: [effect(28)] }), abilities, undefined).map((c) => c.impairment)).toEqual([1, 1]);
    expect(bossCards(unit(10, { effects: [effect(39)] }), abilities, undefined).map((c) => c.impairment)).toEqual([0, 1]);
  });

  test("the wide widget draws the cards, grey until charged", () => {
    const t = bossView();
    const hud = new BossHud(t, new Map([["icons/b", { bundle: "icons", pathId: 3n }]]), null);
    const withAbilities: BootstrapOf = (u) => ({ ...of(u)!, abilities: abilities as never });
    const s = { ...withUnits([unit(10)]), otherHands: new Map([[2, [card(2, 1)]]]) };
    hud.applyState(s, [10], withAbilities, loc);
    const cards = t.root.find(BOSS.wide).find(BOSS_WIDGET.cards).children;
    expect(cards).toHaveLength(2);
    expect(cards.map((c) => c.find(BOSS_WIDGET.cardImage).component("RawImage")!.color[0])).toEqual([1, 0]);
    // no scrim; the caster marks off while it can use them, the stunned mark while it cannot
    expect(cards.map((c) => [c.find("AbilityCardWidget/Ability Content Container/Scrim").active, c.find(CARD.status).active])).toEqual([
      [false, false],
      [false, false],
    ]);
    hud.applyState({ ...s, units: new Map([[10, unit(10, { effects: [{ iconType: 30 } as never] })]]) }, [10], withAbilities, loc);
    const stunned = t.root.find(BOSS.wide).find(BOSS_WIDGET.cards).children;
    expect(stunned.map((c) => [c.find(CARD.status).active, c.find(CARD.stunned).active, c.find(CARD.busy).active])).toEqual([
      [true, true, false],
      [true, true, false],
    ]);
  });
});
