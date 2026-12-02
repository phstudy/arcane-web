import { describe, expect, test } from "vitest";
import { Loc } from "../../src/content/loc";
import { FlyingTexts, Strength } from "../../src/screens/battle-flying";
import { FlyingAnim, flyingTextSequence } from "../../src/motion/flying-text";
import { Motion } from "../../src/motion/tween";
import type { Place } from "../../src/screens/battle-hud";
import type { UiNode } from "../../src/ui/tree";
import { build, label, other } from "../support/ui-tree";

const behaviour = () =>
  other("BattleFlyingText", {
    numberRefs: { _generalTextScale: 1.3, _damageScale: 1, _critScale: 1.2, _critPunchScale: 2.5, _procScale: 0.8, "_globalOffset.x": 0, "_globalOffset.y": 25, _horizontalOffsetRange: 20, _minDistanceToTopOfScreen: 25 },
    materialRefs: { _defaultTextMaterial: "m:default", _healTextMaterial: "m:heal", _critTextMaterial: "m:crit", _alertTextMaterial: "m:alert" },
  });

function view() {
  const root = build("View", {
    "Overlay Canvas/FlyingText": [behaviour()],
    "Overlay Canvas/FlyingText/Tween Root": [],
    "Overlay Canvas/FlyingText/Tween Root/Label": [label("0")],
    "Overlay Canvas/FlyingText/Tween Root/Label/Header Label": [label("")],
  });
  const parent = root.find("Overlay Canvas");
  return { template: parent.find("FlyingText"), parent };
}

const loc = new Loc(new Map([["BATTLE_CRIT", "CRIT!"], ["BATTLE_DAMAGE_STRONG", "STRONG"], ["BATTLE_DAMAGE_WEAK", "WEAK"], ["KEY", "Stunned"]]));
const textOf = (n: UiNode) => (n.component("Text") as { text: string }).text;
const materialOf = (n: UiNode) => (n.component("Text") as { materialRef?: string }).materialRef;
/** place: canvas pixels as they are */
const place = (_c: UiNode, at: { x: number; y: number }) => ({ x: at.x, y: at.y });

/** the texts on a test clock: `update(dt, place)` lets the clock run, then places them */
function onClock(f: FlyingTexts, clock: Motion) {
  return {
    f,
    update(dt: number, place: Place) {
      clock.update(dt);
      f.update(place);
    },
  };
}

function texts(random = 0.5) {
  const v = view();
  const clock = new Motion();
  const f = new FlyingTexts(v.template, v.parent, loc, { unitAt: () => ({ x: 500, y: 400 }), worldAt: () => ({ x: 300, y: 400 }), size: () => ({ w: 1000, h: 800 }), widthOf: () => 40 }, () => random, clock);
  return { f, t: onClock(f, clock), parent: v.parent };
}

describe("flying texts", () => {
  test("a crit number: the crit word over it, the default look, rising 40 px a second from the hit's point plus the global offset", () => {
    const { f, t, parent } = texts();
    f.damage(1, "hit point", 120, true, Strength.None, true);
    t.update(0.5, place);
    const [w] = parent.children;
    expect(textOf(w!.find("Tween Root/Label"))).toBe("120");
    expect(textOf(w!.find("Tween Root/Label/Header Label"))).toBe("CRIT!");
    expect(materialOf(w!.find("Tween Root/Label"))).toBe("m:default");
    // y up: 800 − 400 + 25 + 40 × 0.5 = 445 → y down 355
    expect(w!.rect!.anchoredPosition).toEqual({ x: 300, y: 355 });
  });

  test("turned off (a cinematic hides the HUD) the texts showing go and none new show until turned on", () => {
    const { f, t, parent } = texts();
    f.damage(1, "p", 30, false, Strength.None, true);
    t.update(0, place);
    expect(parent.children).toHaveLength(1);
    f.setEnabled(false);
    expect(f.count).toBe(0);
    f.damage(1, "p", 30, false, Strength.None, true);
    f.text("hi", 1, null, 0, 0);
    t.update(0, place);
    expect(parent.children).toHaveLength(0);
    f.setEnabled(true);
    f.damage(1, "p", 30, false, Strength.None, true);
    t.update(0, place);
    expect(parent.children).toHaveLength(1);
  });

  test("a heal in the heal look; numbers off: only the word, following the unit, in its type's look", () => {
    const { f, t, parent } = texts();
    f.damage(1, "p", -30, false, Strength.None, true);
    t.update(0, place);
    expect(materialOf(parent.children[0]!.find("Tween Root/Label"))).toBe("m:heal");
    expect(textOf(parent.children[0]!.find("Tween Root/Label"))).toBe("30");
    f.clear();
    f.damage(1, "p", 30, false, Strength.None, false);
    t.update(0, place);
    expect(parent.children).toHaveLength(0);
    f.damage(1, "p", 30, true, Strength.None, false);
    t.update(0, place);
    expect(textOf(parent.children[0]!.find("Tween Root/Label"))).toBe("CRIT!");
    expect(materialOf(parent.children[0]!.find("Tween Root/Label"))).toBe("m:crit");
    expect(parent.children[0]!.rect!.anchoredPosition.x).toBe(500);
  });

  test("kept below the top and inside the width; gone when its sequence is done", () => {
    const v = view();
    const clock = new Motion();
    const f = new FlyingTexts(v.template, v.parent, loc, { unitAt: () => ({ x: 990, y: 5 }), worldAt: () => null, size: () => ({ w: 1000, h: 800 }), widthOf: () => 40 }, () => 0.5, clock);
    const t = onClock(f, clock);
    f.text("Stunned", 1, null, FlyingAnim.Text, 4);
    t.update(0.3, place);
    const w = v.parent.children[0]!;
    expect(materialOf(w.find("Tween Root/Label"))).toBe("m:alert");
    const s = w.find("Tween Root").scale.x;
    expect(w.rect!.anchoredPosition.y).toBeCloseTo(25 * s);
    expect(w.rect!.anchoredPosition.x).toBeCloseTo(1000 - 20 * s);
    t.update(0.8, place);
    expect(f.count).toBe(0);
  });

  test("the crit sequence punches the scale, then holds and shrinks to 0.7 while fading", () => {
    const v = view();
    const label = v.template.find("Tween Root/Label");
    const header = v.template.find("Tween Root/Label/Header Label");
    const root = v.template.find("Tween Root");
    const m = new Motion();
    const seq = m.add(flyingTextSequence(FlyingAnim.CritDamage, label, header, root, { general: 1.3, damage: 1, crit: 1.2, critPunch: 2.5, proc: 0.8 }), "scaled");
    seq.restart();
    m.update(0.1);
    expect(root.scale.x).toBeCloseTo(2.5);
    m.update(0.1);
    expect(root.scale.x).toBeCloseTo(1.2);
    m.update(1.7); // 1.9: the end
    expect(root.scale.x).toBeCloseTo(1.2 * 0.7);
    expect((label.component("Text") as { color: number[] }).color[3]).toBeCloseTo(0);
  });
});
