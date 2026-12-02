import { describe, expect, test } from "vitest";
import type { UnitEffect } from "../../src/battle/state";
import { BUFF_CONTAINER, BuffIcons, buffPosition, buffTable, overheadBuffs, stackText, durationText } from "../../src/screens/battle-buffs";
import { UiNode, textOf } from "../../src/ui/tree";
import { build, image, label, other, sprite, view } from "../support/ui-tree";

// Status effect icons over the health bars: which effects show, in what order, where, with which labels.

const fx = (iconType: number, turns = 2, stacks = 1, permanent = false): UnitEffect => ({ iconType, stackId: 0, permanent, turns, stacks });
const row = (type: number, sortOrder: number, extra: Record<string, unknown> = {}) => ({
  EffectIconType: type,
  Beneficial: type % 2,
  Color: { r: 1, g: 0.5, b: 0, a: 1 },
  LocKeyName: `NAME_${type}`,
  LocKeyDescription: `DESC_${type}`,
  SortOrder: sortOrder,
  ...extra,
});

function healthView() {
  const root = build("BattleHealthBarsView", {
    "Overlay Canvas/Unit Health Bars/HealthBarArchetype/Bars Container/Buff Icon Container/More Buffs": [image()],
  });
  const spriteRefs = Object.fromEntries([0, 1, 2, 3].map((i) => [`_serializedFields.BuffIconUiData._iconData.${i}.Image`, sprite(BigInt(100 + i))]));
  root.components.push(other("BattleHealthBarsViewMonoBehaviour", { spriteRefs, prefabRefs: { "_serializedFields.BuffIconPrefab": "s:1", "_serializedFields.BuffStatsPrefab": "s:2" } } as never));
  const bar = root.find("Overlay Canvas/Unit Health Bars/HealthBarArchetype");
  bar.components.push(other("BattleHealthBarBuffIconsComponent", { numberRefs: { _maxBuffIconsInRow: 2, _buffIconHMargin: -2, _buffIconVMargin: -2, alignment: 0 } } as never));
  const icon = build("BattleBuffIconComponent", { Icon: [image()] });
  icon.rect!.sizeDelta = { x: 30, y: 20 };
  const stats = build("BattleBuffStatsComponent", { "Stack Label": [label("x4")], "Duration Label": [label("x4")] });
  return { tree: view("ui_view_battlehealthbarsview", root, { "s:1": icon, "s:2": stats }), bar };
}

const table = (v = healthView().tree) => buffTable({ _iconData: [row(1, 400), row(3, 200), row(6, 0), row(9, 200)] }, v);
const loc = { t: (key: string, ...a: unknown[]) => (key === "BATTLE_EFFECT_STACK_COUNT" ? `x${a[0]}` : key) };

describe("battle buff icons", () => {
  test("the table: rows by icon type with the view's sprites by row", () => {
    const t = table();
    expect(t.get(3)).toMatchObject({ iconType: 3, beneficial: true, sortOrder: 200, nameKey: "NAME_3", descKey: "DESC_3", color: [1, 0.5, 0, 1] });
    expect(t.get(3)!.sprite!.pathId).toBe(101n);
    expect(t.get(9)!.sprite!.pathId).toBe(103n);
    expect(buffTable(null, healthView().tree).size).toBe(0);
  });

  test("only effects the table knows, by sort order (ties keep the stream's order), at most the max", () => {
    const t = table();
    const effects = [fx(1), fx(42), fx(9), fx(6), fx(3)];
    expect(overheadBuffs(effects, t, 8).shown.map((e) => e.iconType)).toEqual([6, 9, 3, 1]);
    expect(overheadBuffs(effects, t, 8).more).toBe(false);
    const cut = overheadBuffs(effects, t, 2);
    expect(cut.shown.map((e) => e.iconType)).toEqual([6, 9]);
    expect(cut.more).toBe(true);
  });

  test("centred rows: the first row's icons centred, rows stacked upwards with the last lowest", () => {
    const l = { perRow: 4, hMargin: -2, vMargin: -2, alignment: 0 };
    // one icon: centred on the container, half a step up
    expect(buffPosition(0, 1, 30, 20, l)).toEqual({ x: 0, y: 9 });
    // three in one row
    expect([0, 1, 2].map((i) => buffPosition(i, 3, 30, 20, l).x)).toEqual([-28, 0, 28]);
    // six: two rows, the first one higher
    expect(buffPosition(0, 6, 30, 20, l)).toEqual({ x: -42, y: 27 });
    expect(buffPosition(4, 6, 30, 20, l)).toEqual({ x: -42, y: 9 });
    expect(buffPosition(1, 2, 30, 20, { ...l, alignment: 1 })).toEqual({ x: 28, y: -0 });
    expect(buffPosition(1, 2, 30, 20, { ...l, alignment: 2 })).toEqual({ x: -28, y: -0 });
  });

  test("labels: turns left unless permanent, the stack count from two", () => {
    expect(durationText(fx(1, 3))).toBe("3");
    expect(durationText(fx(1, 3, 1, true))).toBe("");
    expect(stackText(fx(1, 3, 1), loc)).toBe("");
    expect(stackText(fx(1, 3, 4), loc)).toBe("x4");
  });

  test("a bar gets an icon and its labels per shown effect, tinted, placed; the more mark when some did not fit", () => {
    const { tree, bar } = healthView();
    const icons = new BuffIcons(tree, bar, table(tree), 3, loc);
    expect(icons.layout).toEqual({ perRow: 2, hMargin: -2, vMargin: -2, alignment: 0 });
    const b = bar.clone();
    icons.bind(b.find(BUFF_CONTAINER), [fx(1, 5, 3), fx(6, 1, 1, true)]);
    const c = b.find(BUFF_CONTAINER);
    expect(c.children.map((n) => n.name)).toEqual(["BattleBuffIconComponent", "BattleBuffIconComponent", "BattleBuffStatsComponent", "BattleBuffStatsComponent", "More Buffs"]);
    expect(c.children[4]!.active).toBe(false);
    const first = c.children[0]!.find("Icon").component("Image")!;
    expect(first.sprite!.pathId).toBe(102n); // haste (6) sorts first
    expect(first.color).toEqual([1, 0.5, 0, 1]);
    expect(c.children[0]!.rect!.anchoredPosition).toEqual({ x: -14, y: 9 });
    expect(c.children[1]!.rect!.anchoredPosition).toEqual({ x: 14, y: 9 });
    expect(textOf(c.children[2]!.find("Duration Label"))).toBe("");
    expect(textOf(c.children[3]!.find("Duration Label"))).toBe("5");
    expect(textOf(c.children[3]!.find("Stack Label"))).toBe("x3");
    icons.bind(b.find(BUFF_CONTAINER), [fx(1), fx(3), fx(6), fx(9)]);
    expect(c.children.filter((n) => n.name === "BattleBuffIconComponent")).toHaveLength(3);
    expect(c.children.at(-1)!.active).toBe(true);
    icons.bind(b.find(BUFF_CONTAINER), []);
    expect(c.children.map((n) => n.name)).toEqual(["More Buffs"]);
    expect(b).toBeInstanceOf(UiNode);
  });
});
