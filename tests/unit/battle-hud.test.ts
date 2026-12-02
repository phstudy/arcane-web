import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { Loc } from "../../src/content/loc";
import { BattleLib_BootstrapSchema, BattleLib_UpdateResultSchema } from "../../src/gen/serverproto_pb";
import { createBattleState, reduceAll, type Card } from "../../src/battle/state";
import { AUTO, BAR, BattleHud, CARD, FLYING, HAND, HEALTH, hudData, placeFrom, type Place, hudTexts, SPELL, TARGET_UNIT, TURN, TURN_FIELDS, TURN_TWEEN, TURN_ITEM, type HudLook, type HudTrees } from "../../src/screens/battle-hud";
import { MENU, MENU_TOGGLES } from "../../src/screens/battle-menu";
import { BUFF_CONTAINER } from "../../src/screens/battle-buffs";
import { PVE_RULES, PVP_RULES } from "../../src/screens/battle-rules";
import type { UiNode } from "../../src/ui/tree";
import { build, image, label, other, raw, sprite, view } from "../support/ui-tree";

// The battle HUD bound from a synthetic battle state onto synthetic views with the paths of the v29 prefabs.

const r = (init: MessageInitShape<typeof BattleLib_UpdateResultSchema>) => create(BattleLib_UpdateResultSchema, init);
const fill = (amount = 1) => ({ ...image(sprite(1n)), imageType: 3, fillAmount: amount }) as ReturnType<typeof image>;
const group = () => other("CanvasGroup", { kind: "CanvasGroup", alpha: 1, ignoreParentGroups: false } as never);

function trees(): HudTrees {
  const bar = "Overlay Canvas/Unit Health Bars/HealthBarArchetype";
  const health = build("BattleHealthBarsView", {
    [`${bar}/${BAR.speed}`]: [fill(0.5)],
    [`${bar}/${BAR.health}`]: [fill(0.4)],
    [`${bar}/${BAR.damage}`]: [fill()],
    [`${bar}/${BAR.heal}`]: [fill()],
    [`${bar}/${BAR.shieldFill}`]: [fill()],
    [`${bar}/Bars Container/CC Immune Background`]: [image()],
    [`${bar}/Bars Container/Buff Icon Container/More Buffs`]: [image()],
  });
  const w = `${TURN.container}/${TURN.widget}`;
  const turn = build("BattleTurnOrderView", {
    [`${w}/${TURN_ITEM.icon}`]: [raw()],
    [`${w}/${TURN_ITEM.level}`]: [label("*L0")],
    [`${w}/Tween Root/Button/Extra Details Root/Star`]: [image()],
    [`${w}/Tween Root/Button/Extra Details Root/Gear Tier Label`]: [label()],
    [`${w}/Tween Root/Button/Extra Details Root/Stars Label`]: [label()],
    [`${w}/${TURN_ITEM.border}`]: [image()],
    [TURN.next]: [label("PROSSIMA")],
    "Overlay Canvas/Turn Fuse Root": [],
    [`${TARGET_UNIT}/${TURN_ITEM.icon}`]: [raw()],
    [`${TARGET_UNIT}/${TURN_ITEM.border}`]: [image()],
    [`${TARGET_UNIT}/${TURN_ITEM.level}`]: [label()],
    [`${TARGET_UNIT}/${TURN_ITEM.gearTier}`]: [label()],
    [`${TARGET_UNIT}/${TURN_ITEM.stars}`]: [label()],
    // the prefab leaves the target widget's button off
    [`-${TARGET_UNIT}/Tween Root/Button`]: [],
  });
  turn.components.push(other("BattleTurnOrderViewMonoBehaviour", { numberRefs: { [TURN_FIELDS.max]: 4 }, colorRefs: { [TURN_FIELDS.friendly]: [0, 0.6, 0.89, 1], [TURN_FIELDS.enemy]: [1, 0.29, 0.44, 1] } } as never));
  const c = `${HAND.cards}/${HAND.card}`;
  const pips = Object.fromEntries(["Charge", ...Array.from({ length: 9 }, (_, i) => `Charge (${i + 1})`)].map((n) => [`${c}/${CARD.pips}/${n}`, [image(sprite(2n))]]));
  const hand = build("BattlePlayerHandView", {
    [HAND.field]: [group()],
    [`${c}/${CARD.image}`]: [raw()],
    [`${c}/${CARD.scrim}`]: [image()],
    [`${c}/${CARD.pipBg}`]: [image()],
    ...pips,
    [`${c}/${CARD.cancel}`]: [image()],
    [`${c}/AbilityCardWidget/Ability Content Container/Special Image`]: [raw()],
    [`${c}/Unit Status Container`]: [],
    ...Object.fromEntries(["Crit Chance Up", "Crit Chance Down", "Crit Power Up", "Crit Power Down", "Offense Up", "Offense Down", "Tactics"].map((n) => [`${c}/Buff Status Container/${n}`, [image()]])),
    [`${HAND.spell}/${SPELL.image}`]: [raw()],
    [`${HAND.spell}/${SPELL.scrim}`]: [image()],
    [`${HAND.spell}/${SPELL.cancel}`]: [image()],
    [`${HAND.spell}/${SPELL.charge}`]: [fill(0.48)],
    [HAND.spell]: [other("BattleAbilityCardWidget", { numberRefs: { _notEnoughManaAlpha: 0.5 } } as never)],
    [`${HAND.spell}/${SPELL.widget}`]: [group()],
    ...Object.fromEntries(["Offense Up", "Tactics"].map((n) => [`${HAND.spell}/AbilityCardWidget/Buff Status Container/${n}`, [image()]])),
    [`${HAND.passives}/${HAND.card}/${CARD.image}`]: [raw()],
    [`${HAND.passives}/${HAND.card}/${CARD.scrim}`]: [image()],
    [`${HAND.passives}/${HAND.card}/${CARD.pipBg}`]: [image()],
    [`${HAND.passives}/${HAND.card}/${CARD.pips}`]: [],
    [`${HAND.passives}/${HAND.card}/${CARD.cancel}`]: [image()],
    [`${HAND.passives}/${HAND.card}/Unit Status Container`]: [],
    [`${HAND.passives}/${HAND.card}/Buff Status Container`]: [],
    [`${HAND.passives}/${HAND.card}/AbilityCardWidget/Ability Content Container/Special Image`]: [raw()],
    [HAND.granted]: [],
    [`${HAND.playerAuras}/${HAND.aura}`]: [raw()],
    [`${HAND.opponentAuras}/${HAND.aura}`]: [raw()],
    [`${HAND.opponentAuras}/${HAND.choice}`]: [raw()],
  });
  const auto = build("BattleAutoBattleView", {
    [AUTO.turnLimitLabel]: [label("99")],
    [AUTO.badConnection]: [],
    [AUTO.round]: [label("0 / 0")],
    [AUTO.speedLabel]: [label("1.5x")],
    [AUTO.on]: [image()],
    [AUTO.off]: [image()],
    [AUTO.autoLabel]: [label("*AUTO")],
    [AUTO.menu]: [image()],
    "Overlay Canvas/Button Container/ChatPreviewIconWidget": [],
    [AUTO.catchUpLabel]: [label("*RESUMING")],
  });
  const menu = build("BattleMenuView", {
    [MENU.scrim]: [image()],
    [MENU.title]: [label("*GAME_SETTINGS")],
    ...Object.fromEntries(Object.values(MENU_TOGGLES).flatMap((p) => [`${p}/BG/On Icon`, `${p}/BG/Off Icon`].map((n) => [n, [image()]]).concat([`${p}/ON Text`, `${p}/OFF Text`].map((n) => [n, [label()]])))),
    [MENU.quitDisabled]: [label()],
    [MENU.forfeit]: [image()],
    [MENU.forfeitText]: [label()],
    [MENU.resumeText]: [label()],
  });
  const flying = build("BattleFlyingTextView", {
    [`${FLYING.template}/${FLYING.group}`]: [group()],
    [`${FLYING.template}/${FLYING.label}`]: [label("11")],
    [`${FLYING.template}/${FLYING.header}`]: [label("CRIT")],
  });
  return {
    health: view("ui_view_battlehealthbarsview", health),
    turn: view("ui_view_battleturnorderview", turn),
    hand: view("ui_view_battleplayerhandview", hand),
    auto: view("ui_view_battleautobattleview", auto),
    menu: view("ui_view_battlemenuview", menu),
    flying: view("ui_view_battleflyingtextview", flying),
  };
}

const loc = new Loc(
  new Map([
    ["BATTLE_NEXT_CARD", "NEXT"],
    ["BATTLE_AUTOBATTLE_TITLE", "AUTO"],
    ["BATTLE_AUTOBATTLE_ENABLED", "{0}x"],
    ["BATTLE_CATCHUP", "RESUMING BATTLE..."],
    ["SETTINGS_HEADER", "SETTINGS"],
    ["BATTLE_MENU_QUIT", "FORFEIT"],
    ["BATTLE_MENU_RESUME", "RESUME"],
    ["BATTLE_CRIT", "CRIT!"],
    ["BATTLE_UNIT_CARD_LEVEL_ABBREVIATED_FORMAT", "L{0}"],
  ]),
);

const bootstrap = create(BattleLib_BootstrapSchema, {
  players: [
    { playerId: 1, teamId: 0, isHuman: true, squads: [{ units: [{ bootstrapUniqueId: 1, abilities: [{ id: 0, abilityType: 1 }, { id: 2, abilityType: 3, manaCost: 3 }] }] }], spells: [{ ability: { id: 9, icon: "icons_spells/fire" } }] },
    { playerId: 0, teamId: 1, squads: [{ units: [{ bootstrapUniqueId: 2 }, { bootstrapUniqueId: 3 }] }] },
  ],
});

const state = () =>
  reduceAll(createBattleState({ playerId: 1, bootstrap }), [
    r({
      encountersStarted: [0],
      spawns: [
        { unitId: 0, teamId: 1, playerId: 0, bootstrapUniqueId: 2, maxHp: 100 },
        { unitId: 1, teamId: 1, playerId: 0, bootstrapUniqueId: 3, maxHp: 100 },
        { unitId: 3, teamId: 0, playerId: 1, bootstrapUniqueId: 1, maxHp: 100 },
      ],
      spellHands: [{ playerId: 1, spells: [{ sourceType: 2, sourceId: 0, abilityId: 9, manaCost: 4 }] }],
      spellCharge: [{ playerId: 1, currentCharge: 1, chargeMax: 4 }],
    }),
    r({
      health: [
        { unitId: 0, healthPercent: 0.25, speedBarPercent: 0.5, shieldPercent: 0.1 },
        { unitId: 3, healthPercent: 1, speedBarPercent: 1 },
      ],
      unitTurnInfo: [
        { unitId: 3, turnOrder: 0 },
        { unitId: 1, turnOrder: 2 },
        { unitId: 0, turnOrder: 1 },
      ],
    }),
    r({ deaths: [1] }),
    r({ unitTurnStarted: { unitId: 3, playerId: 1 }, hands: [{ playerId: 1, hand: [{ sourceType: 1, sourceId: 3, abilityId: 0, abilityType: 1 }, { sourceType: 1, sourceId: 3, abilityId: 2, abilityType: 3, manaCost: 2 }] }] }),
  ]);

const look: HudLook = {
  barAt: (u) => (u === 0 ? { x: 900, y: 100 } : u === 3 ? { x: 300, y: 200 } : null),
  portrait: (u) => `icons_units/p${u}`,
  level: (u) => 10 + u,
  details: (u) => ({ gearTier: u === 3 ? 2 : 0, stars: u + 1 }),
  gearTierColor: (tier) => (tier === 2 ? [0, 1, 0, 1] : null),
  abilityIcon: (c: Card) => `icons_abilities/a${c.abilityId}`,
  encounters: 2,
};
const icons = new Map([
  ["icons_units/p0", { bundle: "icons_units", pathId: 10n }],
  ["icons_units/p3", { bundle: "icons_units", pathId: 13n }],
  ["icons_abilities/a0", { bundle: "icons_abilities", pathId: 20n }],
]);
const ui = { auto: false, speed: 1, reconnecting: false, catchingUp: false, menu: null, rules: PVE_RULES, aimed: null, handShown: true };
const openMenu = { allowQuit: true, quitReason: "", settings: { music: true, sfx: true, damageNumbers: true, abilityCameras: false }, forfeit: null };
/** a 1000 × 500 screen whose containers are centred and unscaled */
const place: Place = (_c, at) => ({ x: at.x - 500, y: 250 - at.y });
const fillOf = (n: UiNode) => n.component("Image")!.fillAmount;

describe("battle HUD", () => {
  test("placeFrom maps a screen pixel into a laid-out container's centre-anchored space", () => {
    const t = trees();
    const container = t.health.root.find(HEALTH.container);
    // the container is 225 × 60 units, drawn at 0.5 px per unit with its top-left at pixel (100, 200)
    const laid = [[{ node: container, size: { w: 225, h: 60 }, matrix: [0.5, 0, 0, 0.5, 100, 200] }]] as never;
    expect(placeFrom(laid)(container, { x: 100 + 112.5 * 0.5, y: 200 + 30 * 0.5 })).toEqual({ x: 0, y: 0 });
    expect(placeFrom(laid)(container, { x: 100, y: 200 })).toEqual({ x: -112.5, y: 30 });
    expect(placeFrom(laid)(t.flying.root, { x: 0, y: 0 })).toBeNull();
  });

  test("health bars for the living units at their screen positions, filled from the state", () => {
    const t = trees();
    const hud = new BattleHud(t, loc, icons);
    const d = hudData(state(), look, ui);
    hud.apply(d, place);
    expect(d.bars.map((b) => b.unit)).toEqual([0, 3]);
    const bar = hud.barOf(0)!;
    expect(bar.rect!.anchoredPosition).toEqual({ x: 400, y: 150 });
    expect(fillOf(bar.find(BAR.health))).toBe(0.25);
    expect(fillOf(bar.find(BAR.speed))).toBe(0.5);
    expect(bar.find(BAR.shield).active).toBe(true);
    expect(hud.barOf(3)!.find(BAR.shield).active).toBe(false);
    expect(bar.find("Bars Container/CC Immune Background").active).toBe(false);
    expect(t.health.root.find(HEALTH.container).children).toHaveLength(2);
    // the same node is kept for a unit from frame to frame
    hud.apply(d, place);
    expect(hud.barOf(0)).toBe(bar);
  });

  test("status effect icons over a bar, bound again only when the unit's effects change; a boss has no bar", () => {
    const t = trees();
    t.health.root.components.push(other("BattleHealthBarsViewMonoBehaviour", { prefabRefs: { "_serializedFields.BuffIconPrefab": "s:1", "_serializedFields.BuffStatsPrefab": "s:2" } } as never));
    t.health.prefabs["s:1"] = build("BattleBuffIconComponent", { Icon: [image()] });
    t.health.prefabs["s:2"] = build("BattleBuffStatsComponent", { "Stack Label": [label()], "Duration Label": [label()] });
    const table = new Map([[6, { iconType: 6, beneficial: true, color: [1, 1, 1, 1] as [number, number, number, number], sprite: sprite(7n), nameKey: "HASTE", descKey: "", sortOrder: 0 }]]);
    const hud = new BattleHud(t, loc, icons, { table, max: 8 });
    const s = reduceAll(state(), [r({ unitEffects: [{ unitId: 0, effects: [{ iconType: 6, durationTurns: 2, stackCount: 1 }, { iconType: 99, durationTurns: 1 }] }] })]);
    hud.apply(hudData(s, look, ui), place);
    const c = hud.barOf(0)!.find(BUFF_CONTAINER);
    expect(c.children.map((n) => n.name)).toEqual(["BattleBuffIconComponent", "BattleBuffStatsComponent", "More Buffs"]);
    const icon = c.children[0]!;
    hud.apply(hudData(s, look, ui), place);
    expect(hud.barOf(0)!.find(BUFF_CONTAINER).children[0]).toBe(icon); // same effects: not bound again
    expect(hud.barOf(3)!.find(BUFF_CONTAINER).children.map((n) => n.name)).toEqual(["More Buffs"]);
    expect(hudData(s, { ...look, noBar: (u) => u === 0 }, ui).bars.map((b) => b.unit)).toEqual([3]);
  });

  test("turn order (living units, portraits and levels), the hand and the spell", () => {
    const t = trees();
    const hud = new BattleHud(t, loc, icons);
    hud.apply(hudData(state(), look, { ...ui, aimed: state().hand[0]! }), place);
    const read = hudTexts(t);
    expect(read.turnOrder).toEqual(["L13", "L10"]);
    expect(textOf(t.turn.root.find(TURN.next))).toBe("NEXT");
    // the acting unit's widget comes last (the next unit before it, by the NEXT label)
    const [second, first] = t.turn.root.find(TURN.container).children as [UiNode, UiNode];
    expect(first.find(TURN_ITEM.icon).component("RawImage")!.texture).toEqual({ bundle: "icons_units", pathId: 13n });
    // the acting unit's widget shows its details: the star and its count, the gear tier in its colour
    expect(first.find(TURN_ITEM.details).active).toBe(true);
    expect(first.find("Tween Root/Button/Extra Details Root/Star").active).toBe(true);
    expect(textOf(first.find(TURN_ITEM.stars))).toBe("4");
    expect(textOf(first.find(TURN_ITEM.gearTier))).toBe("2");
    expect(first.find(TURN_ITEM.gearTier).component("Text")!.color).toEqual([0, 1, 0, 1]);
    // the others show none (their bindings stay: none at gear tier 0)
    expect(second.find(TURN_ITEM.details).active).toBe(false);
    expect(second.find(TURN_ITEM.gearTier).active).toBe(false);
    expect(textOf(second.find(TURN_ITEM.stars))).toBe("1");
    expect(read.cards).toBe(2);
    expect(read.ready).toEqual([true, false]); // the special has 2 of 3 charges
    const cards = t.hand.root.find(HAND.cards).children;
    expect(cards[0]!.find(CARD.cancel).active).toBe(true); // aimed
    expect(cards[1]!.find(CARD.cancel).active).toBe(false);
    expect(cards[0]!.find(CARD.pipBg).active).toBe(false); // a basic costs nothing: no pips
    const pips = cards[1]!.find(CARD.pips).children;
    expect(pips.map((p) => p.active)).toEqual([true, true, true, false, false, false, false, false, false, false]);
    expect(pips.slice(0, 3).map((p) => p.component("Image")!.color[3])).toEqual([1, 1, 0.3]);
    expect(cards[1]!.find(CARD.image).active).toBe(false); // its icon was not located
    // short of charge: its image greyed by the grayscale material's switch (red 0), no scrim (the caster is not impaired)
    expect(cards[1]!.find(CARD.image).component("RawImage")!.color).toEqual([0, 1, 1, 1]);
    expect(cards[0]!.find(CARD.image).component("RawImage")!.color).toEqual([1, 1, 1, 1]);
    expect(cards.map((w) => w.find(CARD.scrim).active)).toEqual([false, false]);
    expect(fillOf(t.hand.root.find(`${HAND.spell}/${SPELL.charge}`))).toBe(0.25);
    // the spell, 1 of 4 charged, fades its card to the widget's not-enough-mana alpha
    expect(t.hand.root.find(`${HAND.spell}/${SPELL.widget}`).component("CanvasGroup")!.alpha).toBe(0.5);
  });

  test("a card's stat change marks follow its buff status flags; its special mark shows only with a special icon", () => {
    const t = trees();
    const hud = new BattleHud(t, loc, new Map([...icons, ["icons_special/s2", { bundle: "icons_special", pathId: 30n }]]));
    const buffed = reduceAll(state(), [
      r({ hands: [{ playerId: 1, hand: [{ sourceType: 1, sourceId: 3, abilityId: 0, abilityType: 1, abilityBuffStatus: 1 | 32 }, { sourceType: 1, sourceId: 3, abilityId: 2, abilityType: 3, manaCost: 2, abilityBuffStatus: 64 }] }], spellHands: [{ playerId: 1, spells: [{ sourceType: 2, sourceId: 0, abilityId: 9, manaCost: 4, abilityBuffStatus: 16 }] }] }),
    ]);
    hud.apply(hudData(buffed, { ...look, specialIcon: (c) => (c.abilityId === 2 ? "icons_special/s2" : "") }, ui), place);
    const cards = t.hand.root.find(HAND.cards).children;
    const on = (w: UiNode, container: string) => w.find(container).children.filter((m) => m.active).map((m) => m.name);
    expect(on(cards[0]!, CARD.buffs)).toEqual(["Crit Chance Up", "Offense Down"]);
    expect(on(cards[1]!, CARD.buffs)).toEqual(["Tactics"]);
    expect(on(t.hand.root.find(HAND.spell), SPELL.buffs)).toEqual(["Offense Up"]);
    expect(cards.map((w) => w.find(CARD.special).active)).toEqual([false, true]);
    expect(cards[1]!.find(CARD.special).component("RawImage")!.texture).toEqual({ bundle: "icons_special", pathId: 30n });
  });

  test("turn order borders in either side's colour; the target unit's widget shows the unit abilities go to, none without one", () => {
    const t = trees();
    const hud = new BattleHud(t, loc, icons);
    hud.apply(hudData(state(), look, { ...ui, target: 0 }), place);
    const [theirs, mine] = t.turn.root.find(TURN.container).children;
    expect(mine!.find(TURN_ITEM.border).component("Image")!.color).toEqual([0, 0.6, 0.89, 1]);
    expect(theirs!.find(TURN_ITEM.border).component("Image")!.color).toEqual([1, 0.29, 0.44, 1]);
    const target = t.turn.root.find(TARGET_UNIT);
    expect(target.active).toBe(true);
    expect(target.find(TURN_ITEM.icon).component("RawImage")!.texture).toEqual({ bundle: "icons_units", pathId: 10n });
    expect(target.find(TURN_ITEM.border).component("Image")!.color).toEqual([1, 0.29, 0.44, 1]);
    expect(textOf(target.find(TURN_ITEM.level))).toBe("L10");
    // its button stays as the prefab leaves it
    expect(target.find("Tween Root/Button").active).toBe(false);
    hud.apply(hudData(state(), look, { ...ui, target: null }), place);
    expect(target.active).toBe(false);
  });

  test("the acting unit's widget turns and grows over its tween (real time) when a new unit acts; the others rest", () => {
    const t = trees();
    t.turn.root.find(`${TURN.container}/${TURN.widget}`).components.push(other("BattleTurnOrderUnitWidget", { numberRefs: { [TURN_TWEEN.duration]: 0.3, [TURN_TWEEN.rotation]: -10, [TURN_TWEEN.scale]: 1.15 } } as never));
    const hud = new BattleHud(t, loc, icons);
    const data = hudData(state(), look, ui);
    hud.apply(data, place);
    const [next, acting] = t.turn.root.find(TURN.container).children as [UiNode, UiNode];
    const root = acting.find(TURN_ITEM.tweenRoot);
    expect([root.rotZ + 0, root.scale.x]).toEqual([0, 1]);
    hud.tick(0.15);
    expect(root.rotZ).toBeLessThan(-5);
    expect(root.scale.x).toBeGreaterThan(1.1);
    hud.tick(0.2);
    expect(root.rotZ).toBeCloseTo(-10);
    expect(root.scale.x).toBeCloseTo(1.15);
    // the same unit still acting: it stays turned; the next unit's widget rests
    hud.apply(data, place);
    expect(root.rotZ).toBeCloseTo(-10);
    expect([next.find(TURN_ITEM.tweenRoot).rotZ, next.find(TURN_ITEM.tweenRoot).scale.x]).toEqual([0, 1]);
    // another unit acts: its tween starts from rest
    const later = reduceAll(state(), [r({ unitTurnInfo: [{ unitId: 0, turnOrder: 0 }, { unitId: 3, turnOrder: 1 }] })]);
    hud.apply(hudData(later, look, ui), place);
    expect([root.rotZ + 0, root.scale.x]).toEqual([0, 1]);
  });

  test("the turn order shows as many units as its view's prefab says", () => {
    const t = trees();
    t.turn.root.components.find((c) => c.numberRefs)!.numberRefs![TURN_FIELDS.max] = 1;
    const hud = new BattleHud(t, loc, icons);
    hud.apply(hudData(state(), look, ui), place);
    expect(hudTexts(t).turnOrder).toEqual(["L13"]);
  });

  test("the turn-order widgets are made once and reused by position: a later frame clones none", () => {
    const t = trees();
    const hud = new BattleHud(t, loc, icons);
    const data = hudData(state(), look, ui);
    hud.apply(data, place);
    const first = [...t.turn.root.find(TURN.container).children];
    expect(first).toHaveLength(2);
    hud.apply(data, place);
    const again = t.turn.root.find(TURN.container).children;
    expect(again.map((n, i) => n === first[i])).toEqual([true, true]);
  });

  test("the hand hides while the player may not cast (enemy turn, auto battle, busy); the spell card stays bound (its tray comes and goes by itself)", () => {
    const t = trees();
    const hud = new BattleHud(t, loc, icons);
    const d = hudData(state(), look, { ...ui, handShown: false });
    expect(d.cards).toEqual([]);
    expect(d.spell).not.toBeNull();
    hud.apply(d, place);
    expect(hudTexts(t).cards).toBe(0);
    expect(t.hand.root.find(HAND.spellTray).active).toBe(true);
  });

  test("no cards while another unit acts", () => {
    const t = trees();
    const hud = new BattleHud(t, loc, icons);
    hud.apply(hudData({ ...state(), activeUnit: null }, look, ui), place);
    expect(hudTexts(t).cards).toBe(0);
  });

  test("auto battle, speed, round and the reconnect notice", () => {
    const t = trees();
    const hud = new BattleHud(t, loc, icons);
    hud.apply(hudData(state(), look, { ...ui, auto: true, speed: 1.5, reconnecting: true }), place);
    const read = hudTexts(t);
    expect(read).toMatchObject({ auto: true, reconnecting: true, speed: "1.5x", round: "1 / 2" });
    expect(t.auto.root.find(AUTO.off).active).toBe(false);
    expect(t.auto.root.find(AUTO.turnLimit).active).toBe(false);
    // the catch-up indicator follows the catch-up after the app was away, not the connection
    expect(t.auto.root.find(AUTO.catchUp).active).toBe(false);
    expect(textOf(t.auto.root.find(AUTO.autoLabel))).toBe("AUTO");
    hud.apply(hudData(state(), look, { ...ui, catchingUp: true }), place);
    expect(hudTexts(t)).toMatchObject({ reconnecting: false, catchingUp: true });
  });

  test("the menu shows only while open, with forfeit and resume", () => {
    const t = trees();
    const hud = new BattleHud(t, loc, icons);
    expect(hud.shown(hudData(state(), look, ui))).not.toContain(t.menu);
    hud.apply(hudData(state(), look, { ...ui, menu: openMenu }), place);
    expect(hud.shown(hudData(state(), look, { ...ui, menu: openMenu }))).toContain(t.menu);
    expect(textOf(t.menu.root.find(MENU.forfeitText))).toBe("FORFEIT");
    expect(textOf(t.menu.root.find(MENU.resumeText))).toBe("RESUME");
    expect(t.menu.root.find(`${MENU_TOGGLES.abilityCameras}/BG/Off Icon`).active).toBe(true);
  });

  test("the round counter, speed and menu buttons show as the mode's rules allow", () => {
    const t = trees();
    const hud = new BattleHud(t, loc, icons);
    hud.apply(hudData(state(), look, ui), place);
    expect([AUTO.round, AUTO.speed, AUTO.menu].map((p) => t.auto.root.find(p).active)).toEqual([true, true, true]);
    hud.apply(hudData(state(), look, { ...ui, rules: { ...PVP_RULES, speedToggle: false } }), place);
    expect([AUTO.round, AUTO.speed, AUTO.menu].map((p) => t.auto.root.find(p).active)).toEqual([false, false, true]);
  });

  test("the layers in order: bars, numbers, the players, turn order, hand, buttons, what shows over them, the menu", () => {
    const t = trees();
    const hud = new BattleHud(t, loc, icons);
    const players = { ...t.turn, bundle: "ui_view_pvpbattlehudview" };
    const tip = { ...t.turn, bundle: "ui_view_battleabilitytooltipview" };
    expect(hud.shown(hudData(state(), look, { ...ui, menu: openMenu }), { players, over: [tip] })).toEqual([t.health, t.flying, players, t.turn, t.hand, t.auto, tip, t.menu]);
  });
});

const textOf = (n: UiNode) => (n.component("Text") as { text: string }).text;

describe("battle HUD extras", () => {
  const kinds = create(BattleLib_BootstrapSchema, {
    players: [
      { playerId: 1, teamId: 0, isHuman: true, squads: [{ units: [{ bootstrapUniqueId: 1, abilities: [{ id: 0, abilityType: 1 }, { id: 1, abilityType: 4 }, { id: 2, abilityType: 3, battleGrantedId: 5n }] }] }] },
      { playerId: 0, teamId: 1, squads: [{ units: [{ bootstrapUniqueId: 2 }] }] },
    ],
  });
  const extras = () =>
    reduceAll(createBattleState({ playerId: 1, bootstrap: kinds }), [
      r({ encountersStarted: [0], spawns: [{ unitId: 0, teamId: 1, playerId: 0, bootstrapUniqueId: 2, maxHp: 100 }, { unitId: 3, teamId: 0, playerId: 1, bootstrapUniqueId: 1, maxHp: 100 }] }),
      r({ health: [{ unitId: 0, healthPercent: 1, isCcImmune: true }, { unitId: 3, healthPercent: 1 }] }),
      r({
        unitTurnStarted: { unitId: 3, playerId: 1 },
        hands: [{ playerId: 1, hand: [{ sourceType: 1, sourceId: 3, abilityId: 0 }, { sourceType: 1, sourceId: 3, abilityId: 1 }, { sourceType: 1, sourceId: 3, abilityId: 2 }] }],
        auras: [{ playerId: 0, auraContentId: 7n }, { playerId: 1, auraContentId: 8n }, { playerId: 0, auraContentId: 9n }],
        battleChoiceAccepted: { id: 1n, icon: "icons_contracts/c" },
      }),
    ]);

  test("a crowd-control immune unit's bar shows its marker", () => {
    const t = trees();
    const hud = new BattleHud(t, loc, icons);
    hud.apply(hudData(extras(), look, ui), place);
    expect(hud.barOf(0)!.find(BAR.ccImmune).active).toBe(true);
    expect(hud.barOf(3)!.find(BAR.ccImmune).active).toBe(false);
    expect(hudTexts(t).ccImmune).toBe(1);
  });

  test("passive cards go to their own row, granted abilities to theirs; the nodes keep the hand's order", () => {
    const t = trees();
    const hud = new BattleHud(t, loc, icons);
    hud.apply(hudData(extras(), look, ui), place);
    expect(hudTexts(t)).toMatchObject({ cards: 1, passives: 1, granted: 1 });
    const nodes = hud.cardNodes();
    expect(nodes[0]).toBe(t.hand.root.find(HAND.cards).children[0]);
    expect(nodes[1]).toBe(t.hand.root.find(HAND.passives).children[0]);
    expect(nodes[2]).toBe(t.hand.root.find(HAND.granted).children[0]);
  });

  test("auras show on their side, those a mode's view shows left out; running choices show by the other side's auras", () => {
    const t = trees();
    const hud = new BattleHud(t, loc, icons);
    const d = hudData(extras(), { ...look, auraIcon: (a) => `icons_auras/${a.auraId}`, hiddenAuras: new Set([9n]) }, ui);
    expect(d.auras).toEqual({ mine: [{ at: 1, icon: "icons_auras/8" }], theirs: [{ at: 0, icon: "icons_auras/7" }] });
    hud.apply(d, place);
    expect(hudTexts(t).auras).toEqual({ mine: 1, theirs: 2 });
    expect(hud.auraNodes(d).map((a) => a.at)).toEqual([1, 0]);
  });
});
