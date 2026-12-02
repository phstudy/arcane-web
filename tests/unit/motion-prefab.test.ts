import { describe, expect, test } from "vitest";
import { prefabTween, pressSquish } from "../../src/content/prefab";
import { Ease, evaluate } from "../../src/motion/ease";
import { makePrefabTween, PrefabTweens } from "../../src/motion/prefab-tweens";
import { selectSquish, Squishes, SQUISH_S } from "../../src/motion/squish";
import { ViewMotion } from "../../src/motion/view-motion";
import { Motion } from "../../src/motion/tween";
import type { PrefabTween, UiComponent } from "../../src/ui/tree";
import { build, image, other, view } from "../support/ui-tree";

/** the component's fields as a prefab stores them (defaults: a 1 s linear tween, played once) */
const fields = (o: Record<string, unknown> = {}): Record<string, unknown> => ({
  delay: 0,
  duration: 1,
  easeType: 1,
  easeCurve: { m_Curve: [] },
  loopType: 0,
  loops: 1,
  id: "",
  isRelative: 0,
  isFrom: 0,
  autoKill: 1,
  autoPlay: 1,
  animationType: 5,
  targetType: 11,
  endValueFloat: 0,
  endValueV3: { x: 0, y: 0, z: 0 },
  endValueColor: { r: 1, g: 1, b: 1, a: 1 },
  optionalBool0: 0,
  optionalInt0: 0,
  optionalFloat0: 0,
  optionalRotationMode: 0,
  ...o,
});
const tweenComp = (o: Record<string, unknown> = {}): UiComponent => ({ type: "Tween", enabled: true, kind: "Tween", ...prefabTween(fields(o)) });

function run(m: Motion, seconds: number, step = 0.05): void {
  for (let i = 0; i < Math.round(seconds / step); i++) m.update(step);
}

describe("the prefab's tween components", () => {
  test("fields are read as the prefab stores them", () => {
    const c: PrefabTween = prefabTween(fields({ easeType: 37, easeCurve: { m_Curve: [{ time: 0, value: 0, inSlope: 0, outSlope: 1 }] }, id: "pulse", loops: -1, isFrom: 1 }));
    expect(c).toMatchObject({ animation: 5, targetType: 11, ease: 37, curve: [0, 0, 0, 1], id: "pulse", loops: -1, isFrom: true, autoPlay: true });
  });

  test("a badge pulse: uniform scale to 1.2, out back, yoyo forever", () => {
    const root = build("V", { Badge: [tweenComp({ animationType: 5, optionalBool0: 1, endValueFloat: 1.2, easeType: Ease.OutBack, loops: -1, loopType: 1 })] });
    const m = new Motion();
    const p = new PrefabTweens(m, view("v", root));
    expect(p.update()).toBe(true);
    run(m, 1);
    expect(root.find("Badge").scale.x).toBeCloseTo(1.2, 6);
    run(m, 1);
    expect(root.find("Badge").scale.x).toBeCloseTo(1, 6);
  });

  test("a time-scale independent tween runs on real time: it turns while the game's time is stopped", () => {
    const root = build("V", { Spinner: [tweenComp({ animationType: 4, endValueV3: { x: 0, y: 0, z: -360 }, isRelative: 1, loops: -1, isIndependentUpdate: 1 })], Still: [tweenComp({ animationType: 4, endValueV3: { x: 0, y: 0, z: -360 }, isRelative: 1, loops: -1 })] });
    const m = new Motion();
    new PrefabTweens(m, view("v", root)).update();
    m.update(0, 0.25);
    expect(root.find("Spinner").rotZ).toBeCloseTo(-90, 6);
    expect(root.find("Still").rotZ).toBeCloseTo(0, 6);
  });

  test("a spinner: relative rotation by -360 over 1 s, linear, endless", () => {
    const root = build("V", { Spinner: [tweenComp({ animationType: 4, endValueV3: { x: 0, y: 0, z: -360 }, isRelative: 1, loops: -1, autoKill: 0 })] });
    const m = new Motion();
    new PrefabTweens(m, view("v", root)).update();
    run(m, 0.25);
    expect(root.find("Spinner").rotZ).toBeCloseTo(-90, 6);
    run(m, 1);
    expect(root.find("Spinner").rotZ).toBeCloseTo(-90, 6);
  });

  test("a from tween starts at its value at once and waits for its delay; a hidden node's tween is made when it shows", () => {
    const root = build("V", { "-Hidden": [], "Hidden/Badge": [tweenComp({ animationType: 5, isFrom: 1, delay: 1, duration: 2, easeType: Ease.Linear })] });
    const m = new Motion();
    const p = new PrefabTweens(m, view("v", root));
    p.update();
    const badge = root.find("Hidden/Badge");
    expect(badge.scale.x).toBe(1);
    root.find("Hidden").active = true;
    p.update();
    expect(badge.scale.x).toBe(0);
    run(m, 2);
    expect(badge.scale.x).toBeCloseTo(0.5, 6);
    run(m, 2);
    expect(badge.scale.x).toBe(1);
  });

  test("fades: a canvas group's alpha, an image's alpha and colour", () => {
    const root = build("V", {
      Group: [other("CanvasGroup", { kind: "CanvasGroup", alpha: 0, ignoreParentGroups: false } as Partial<UiComponent>), tweenComp({ animationType: 7, targetType: 2, endValueFloat: 1 })],
      Glow: [image(), tweenComp({ animationType: 7, targetType: 3, endValueFloat: 0.25 })],
      Tint: [image(), tweenComp({ animationType: 6, targetType: 3, endValueColor: { r: 1, g: 0, b: 0, a: 1 } })],
    });
    const m = new Motion();
    new PrefabTweens(m, view("v", root)).update();
    run(m, 0.5);
    expect(root.find("Group").component("CanvasGroup")!.alpha).toBeCloseTo(0.5, 6);
    expect(root.find("Glow").component("Image")!.color[3]).toBeCloseTo(0.625, 6);
    expect(root.find("Tint").component("Image")!.color).toEqual([1, 0.5, 0.5, 1]);
  });

  test("a rect's move tweens its anchored position along its curve; a paused tween waits to be played by id", () => {
    const root = build("V", {
      Strip: [tweenComp({ animationType: 1, targetType: 5, endValueV3: { x: 576, y: -10, z: 0 }, easeType: 37, easeCurve: { m_Curve: [{ time: 0, value: 0, inSlope: 1, outSlope: 1 }, { time: 1, value: 1, inSlope: 1, outSlope: 1 }] } })],
      Pop: [tweenComp({ animationType: 11, endValueV3: { x: 0.15, y: 0.15, z: 0.15 }, duration: 0.15, optionalInt0: 20, optionalFloat0: 1, autoPlay: 0, id: "pop" })],
    });
    const m = new Motion();
    const p = new PrefabTweens(m, view("v", root));
    p.update();
    run(m, 0.5);
    expect(root.find("Strip").rect!.anchoredPosition.x).toBeCloseTo(288, 3);
    expect(root.find("Pop").scale.x).toBe(1);
    const [pop] = p.byId("pop");
    pop!.play();
    m.update(0.02);
    expect(root.find("Pop").scale.x).toBeGreaterThan(1);
  });

  test("a punch marked as a from tween stays a punch about its scale (the engine's punches take no from setup); a view restarts it", () => {
    // a selected item's buttons: a paused punch of 0.15 over 0.15 s, its from flag left on in the prefab
    const root = build("V", { Context: [tweenComp({ animationType: 11, isFrom: 1, endValueV3: { x: 0.15, y: 0.15, z: 0.15 }, duration: 0.15, optionalInt0: 20, optionalFloat0: 1, autoPlay: 0, autoKill: 0 })] });
    const m = new Motion();
    const p = new PrefabTweens(m, view("v", root));
    const context = root.find("Context");
    p.restart(context); // asked before its tween is made: made and played at the next update
    expect(p.update()).toBe(true);
    expect(context.scale.x).toBe(1);
    m.update(0.02);
    expect(context.scale.x).toBeGreaterThan(1);
    run(m, 0.2, 0.01);
    expect(context.scale.x).toBeCloseTo(1, 6);
    p.restart(context);
    p.update();
    m.update(0.02);
    expect(context.scale.x).toBeGreaterThan(1);
  });

  test("a tween whose node left the view is killed; an animation the client does not play makes none", () => {
    const root = build("V", { Item: [tweenComp({ animationType: 5, loops: -1, endValueFloat: 2, optionalBool0: 1 })] });
    const m = new Motion();
    const p = new PrefabTweens(m, view("v", root));
    p.update();
    const [t] = m.of(root.find("Item"));
    root.children.length = 0;
    p.update();
    expect(t!.killed).toBe(true);
    expect(makePrefabTween(root, { ...prefabTween(fields({ animationType: 12 })) })).toBeNull();
  });
});

describe("press squish", () => {
  const squishy = (extra: Record<string, unknown> = {}) => ({ type: "Squish", enabled: true, kind: "Squish" as const, ...pressSquish({ _scaleDown: 0, _overridePressScale: 0, ...extra }) });

  test("pressed it grows to 1.15 with an elastic ease over 0.25 s; released it eases back", () => {
    const root = build("V", { Button: [squishy()] });
    const b = root.find("Button");
    const m = new Motion();
    const s = new Squishes(m);
    const hit = Squishes.find([b, root])!; // the press lands on the button (its squish takes presses)
    s.down(hit.node, hit.squish, root);
    for (let t = 0; t < SQUISH_S; t += 0.01) m.update(0.01);
    expect(b.scale.x).toBeGreaterThan(1.13);
    expect(b.scale.x).toBeLessThan(1.17);
    s.up();
    expect(b.scale.x).toBeCloseTo(1.15, 6); // the release starts from the press scale
    for (let t = 0; t < SQUISH_S + 0.01; t += 0.01) m.update(0.01);
    expect(b.scale.x).toBe(1);
    expect(s.update()).toBe(false);
  });

  test("posed, a squish settling is put where it is the given time after its last change", () => {
    const root = build("V", { Button: [squishy()] });
    const b = root.find("Button");
    const m = new Motion();
    const s = new Squishes(m);
    const hit = Squishes.find([b, root])!;
    s.down(hit.node, hit.squish, root);
    m.update(0.03);
    m.pose(0.1);
    const posed = b.scale.x;
    expect(posed).toBeCloseTo(1 + 0.15 * evaluate(Ease.OutElastic, 0.1, SQUISH_S, 0, 0), 6);
    expect(posed).toBeGreaterThan(1.15); // the elastic overshoot
    m.pose(1);
    expect(b.scale.x).toBeCloseTo(1.15, 6);
  });

  test("selected: eased, from the press scale to 1.075; immediate, it stays where it is; deselected, back to its scale", () => {
    const root = build("V", { Tab: [squishy()], Other: [squishy()] });
    const tab = root.find("Tab");
    const m = new Motion();
    selectSquish(tab, true, false, root, m);
    expect(tab.scale.x).toBeCloseTo(1.15, 6);
    m.update(SQUISH_S + 0.01);
    expect(tab.scale.x).toBeCloseTo(1.075, 6);
    selectSquish(tab, false, false, root, m);
    m.update(SQUISH_S + 0.01);
    expect(tab.scale.x).toBe(1);
    const other = root.find("Other");
    selectSquish(other, true, true, root, m);
    m.update(1);
    expect(other.scale.x).toBe(1);
  });

  test("a scale-down squish, the prefab's own press scale, and a squish that scales another node", () => {
    const target = build("T", { Art: [] }).find("Art");
    target.refIds = ["art"];
    const root = build("V", {
      Down: [{ type: "Squish", enabled: true, kind: "Squish", ...pressSquish({ _scaleDown: 1 }) }],
      Own: [{ type: "Squish", enabled: true, kind: "Squish", ...pressSquish({ _overridePressScale: 1, _overridePressScaleValue: { x: 0.95, y: 0.9, z: 1 } }) }],
      Driver: [{ type: "Squish", enabled: true, kind: "Squish", nodeRefs: { _overrideTransformValue: "art" }, ...pressSquish({ _overrideTransform: 1 }) }],
    });
    root.children.push(target);
    const m = new Motion();
    const s = new Squishes(m);
    /** the scales at the end of a press on `name` */
    const pressed = (name: string, of = name) => {
      const n = root.find(name);
      s.down(n, n.component("Squish")!, root);
      m.update(SQUISH_S + 0.01);
      const at = { ...(of === "Art" ? target : root.find(of)).scale };
      s.up();
      return at;
    };
    expect(pressed("Down").x).toBeCloseTo(0.85, 5);
    expect(pressed("Own")).toMatchObject({ x: expect.closeTo(0.95, 5), y: expect.closeTo(0.9, 5) });
    expect(pressed("Driver", "Art").x).toBeCloseTo(1.15, 5);
    expect(root.find("Driver").scale.x).toBe(1);
  });
});

describe("pop-in", () => {
  const popup = () => {
    const root = build("Popup", { "Overlay/Window": [other("CanvasGroup", { kind: "CanvasGroup", alpha: 1, ignoreParentGroups: false } as Partial<UiComponent>)] });
    root.components.push(other("BattleUnitDetailPopupViewMonoBehaviour"));
    const win = root.find("Overlay/Window");
    win.fieldIds = ["TweenRoot"];
    return { root, win, alpha: () => win.component("CanvasGroup")!.alpha };
  };

  test("a popup's window pops in when shown: from transparent at 0.8 to opaque at full size over 0.5 s", () => {
    const { root, win, alpha } = popup();
    const m = new Motion();
    const v = new ViewMotion(m, view("v", root));
    expect(v.update()).toBe(true);
    expect(alpha()).toBe(0);
    expect(win.scale.x).toBeCloseTo(0.8, 9);
    m.update(0.05);
    // out expo: half-way to opaque at 0.05 s; out elastic: past full size soon after
    expect(alpha()).toBeCloseTo(0.5, 6);
    expect(win.scale.x).toBeGreaterThan(1.1);
    for (let i = 0; i < 11; i++) m.update(0.05);
    expect(alpha()).toBe(1);
    expect(win.scale.x).toBe(1);
    expect(v.update()).toBe(false);
  });

  test("a popup choosing between windows pops in the one it shows", () => {
    const group = () => other("CanvasGroup", { kind: "CanvasGroup", alpha: 1, ignoreParentGroups: false } as Partial<UiComponent>);
    const root = build("Popup", { "-Large": [group()], "-Medium": [group()] });
    root.components.push(other("SpecialOfferPopupViewMonoBehaviour"));
    const large = root.find("Large");
    const medium = root.find("Medium");
    large.fieldIds = ["SpecialOfferRoot"];
    medium.fieldIds = ["MediumRoot"];
    const m = new Motion();
    const v = new ViewMotion(m, view("v", root));
    expect(v.update()).toBe(false);
    medium.active = true;
    expect(v.update()).toBe(true);
    expect(medium.component("CanvasGroup")!.alpha).toBe(0);
    expect(large.component("CanvasGroup")!.alpha).toBe(1);
  });

  test("hidden and shown again, it pops in again; a view without a pop-in has none", () => {
    const { root, win, alpha } = popup();
    const m = new Motion();
    const v = new ViewMotion(m, view("v", root));
    v.update();
    for (let i = 0; i < 12; i++) m.update(0.05);
    root.find("Overlay").active = false;
    v.update();
    root.find("Overlay").active = true;
    v.update();
    expect(alpha()).toBe(0);
    expect(win.scale.x).toBeCloseTo(0.8, 9);
    const plain = build("Other", { Window: [] });
    expect(new ViewMotion(m, view("o", plain)).update()).toBe(false);
  });
});
