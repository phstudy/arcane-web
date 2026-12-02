import { describe, expect, test } from "vitest";
import { TRAINING, TRAINING_VIEW, bindCelebration, bindTraining, levelAt, trainingLook, trainingModel, trainingTexts } from "../../src/screens/unit-training-bindings";
import type { UiComponent } from "../../src/ui/tree";
import { build, image, label, other, raw, view } from "../support/ui-tree";
import { GOLD, HERO_ROW, LOC, POTIONS, gamedata, heroUnit } from "../support/unit-gamedata";

// The level-up popup: the slider from the unit's level to the player's, what the chosen level costs, the stats it
// gives, the "MAX n" marker; after the level up, the celebration.

const owns = (items: Record<number, number>) => (id: number) => items[id] ?? 0;
const row = (name: string) => ({ [`Overlay Canvas/Right Container/Stats Window/${name} Row/Before`]: [label("1")], [`Overlay Canvas/Right Container/Stats Window/${name} Row/Now`]: [label("2")], [`Overlay Canvas/Right Container/Stats Window/${name} Row/Carat`]: [image()] });

function trainingView() {
  const root = build("UnitTrainingView", {
    ...Object.fromEntries(Object.values(TRAINING).map((p) => [p, []])),
    [TRAINING.value]: [label("0")],
    [TRAINING.min]: [label("0")],
    [TRAINING.max]: [label("20")],
    [TRAINING.cappedLabel]: [label("MAX 99")],
    [TRAINING.potions]: [{ ...label("9,999,999"), color: [1, 1, 1, 1] } as UiComponent],
    [TRAINING.gold]: [{ ...label("9,999,999"), color: [0.9, 0.9, 0.9, 1] } as UiComponent],
    [TRAINING.potionIcon]: [raw()],
    [TRAINING.goldIcon]: [raw()],
    [TRAINING.oldPower]: [label("000,000")],
    [TRAINING.newPower]: [label("000,000")],
    [TRAINING.celebrationLevel]: [label("LEVEL 99")],
    ...row("Offense"),
    ...row("Defense"),
    ...row("Health"),
  });
  root.components.push(other("UnitTrainingViewMonoBehaviour", { colorRefs: { "_serializedFields.InsufficientCurrencyLabelColor": [1, 0.25, 0.5, 1] } }));
  return view(TRAINING_VIEW, root);
}

describe("the level-up popup", () => {
  test("starts at the highest affordable level: its cost, the stats it gives, the MAX marker where the potions run out", async () => {
    const gd = await gamedata();
    const unit = heroUnit({ level: 3n });
    const m = trainingModel(HERO_ROW, unit, 6, owns({ [POTIONS]: 70, [GOLD]: 10000 }), gd);
    expect(m).toMatchObject({ min: 3, max: 6, value: 5, capped: 5, potions: { cost: 70, short: false }, gold: { cost: 700, short: false }, canTrain: true });
    expect(m.cappedAt).toBeCloseTo(2 / 3);
    const v = trainingView();
    const look = trainingLook(v);
    bindTraining(v, m, LOC, look, new Map());
    expect(trainingTexts(v)).toEqual({ value: "5", min: "3", max: "6", capped: "MAX 5", potions: "70", gold: "700", train: true, celebrating: false, level: null });
    // the handle and the fill follow the value
    // the handle and the fill follow the value, spanning their areas vertically (their stored anchors are 0)
    expect(v.root.find(TRAINING.handle).rect!.anchorMin).toEqual({ x: expect.closeTo(2 / 3), y: 0 });
    expect(v.root.find(TRAINING.handle).rect!.anchorMax).toEqual({ x: expect.closeTo(2 / 3), y: 1 });
    expect(v.root.find(TRAINING.fill).rect!.anchorMin).toEqual({ x: 0, y: 0 });
    expect(v.root.find(TRAINING.fill).rect!.anchorMax).toEqual({ x: expect.closeTo(2 / 3), y: 1 });
    expect([v.root.find(TRAINING.min).active, v.root.find(TRAINING.max).active]).toEqual([true, true]);
    // at the end, the handle covers the end's label
    bindTraining(v, trainingModel(HERO_ROW, unit, 6, owns({ [POTIONS]: 70, [GOLD]: 10000 }), gd, 6), LOC, look, new Map());
    expect([v.root.find(TRAINING.min).active, v.root.find(TRAINING.max).active]).toEqual([true, false]);
  });

  test("a level past what is owned: its cost turns red; gold and potions can be bought with gems, so LEVEL UP still works", async () => {
    const gd = await gamedata();
    const m = trainingModel(HERO_ROW, heroUnit({ level: 3n }), 6, owns({ [POTIONS]: 70, [GOLD]: 10000 }), gd, 6);
    expect(m).toMatchObject({ value: 6, potions: { cost: 120, short: true }, gold: { short: false }, canTrain: true });
    const v = trainingView();
    const look = trainingLook(v);
    bindTraining(v, m, LOC, look, new Map());
    expect(v.root.find(TRAINING.potions).component("Text")!.color).toEqual([1, 0.25, 0.5, 1]);
    expect(v.root.find(TRAINING.gold).component("Text")!.color).toEqual([0.9, 0.9, 0.9, 1]);
  });

  test("at the unit's own level: no cost, (CURRENT LEVEL) instead of LEVEL UP", async () => {
    const gd = await gamedata();
    const m = trainingModel(HERO_ROW, heroUnit({ level: 3n }), 6, owns({}), gd, 3);
    expect(m.canTrain).toBe(false);
    const v = trainingView();
    bindTraining(v, m, LOC, trainingLook(v), new Map());
    expect(trainingTexts(v).train).toBe(false);
    expect(v.root.find(TRAINING.current).active).toBe(true);
    expect(v.root.find("Overlay Canvas/Right Container/Stats Window/Offense Row/Carat").active).toBe(false);
  });

  test("a point on the slider picks a whole level", () => {
    expect(levelAt({ min: 3, max: 6 }, 0)).toBe(3);
    expect(levelAt({ min: 3, max: 6 }, 0.5)).toBe(5);
    expect(levelAt({ min: 3, max: 6 }, 2)).toBe(6);
  });

  test("the celebration: power before and after, the new level", async () => {
    const v = trainingView();
    bindCelebration(v, heroUnit({ level: 3n, powerRating: 1000n }), heroUnit({ level: 5n, powerRating: 1500n, offense: 1300n }), LOC);
    expect(trainingTexts(v)).toMatchObject({ celebrating: true, level: "LEVEL: 5" });
    expect(v.root.find(TRAINING.newPower).component("Text")!.text).toBe("1,500");
    expect(v.root.find("Overlay Canvas/Right Container/Stats Window/Offense Row/Carat").active).toBe(true);
    expect(v.root.find("Overlay Canvas/Right Container/Stats Window/Defense Row/Carat").active).toBe(false);
  });
});
