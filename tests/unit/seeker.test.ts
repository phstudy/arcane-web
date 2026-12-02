import { describe, expect, test } from "vitest";
import type { SeekerPlace } from "../../src/battle/battle-messages";
import { motion } from "../../src/motion/clock";
import { placeProxy, placeSeeker, Seeker, SEEKER, SEEKER_APPEAR_FROM, seekerTiming } from "../../src/screens/seeker";
import { RenderTextures } from "../../src/three/render-textures";
import { renderTextureOf } from "../../src/ui/render-texture";
import type { UiComponent, UiTree } from "../../src/ui/tree";
import { build, other, raw, view } from "../support/ui-tree";

const particles = (): UiComponent => ({ type: "ParticleSystem", enabled: true, kind: "Particles" }) as unknown as UiComponent;
const timing = { "_serializedFields.DisappearHideDelayS": 2, "_serializedFields.SeekerAppearTweenDurationS": 0.35, "_serializedFields.SeekerAppearTweenDelayS": 0.2, "_serializedFields.SeekerAppearEase": 15 };

function tree(): UiTree {
  const root = build("SeekerView", {
    [SEEKER.proxy]: [],
    [SEEKER.imageRoot]: [other("CanvasGroup", { kind: "CanvasGroup", alpha: 1, ignoreParentGroups: false } as Partial<UiComponent>)],
    [SEEKER.image]: [raw()],
    [SEEKER.appear]: [particles()],
    [SEEKER.disappear]: [particles()],
  });
  root.components.push(other("SeekerViewMonoBehaviour", { numberRefs: timing } as Partial<UiComponent>));
  return view("ui_view_seekerview", root);
}

const place: SeekerPlace = { animation: "excited", view: "BattleHealthBarsView", pointAtId: "*health_bar", anchor: { x: 1, y: 0.5 }, pivot: { x: 0, y: 1 }, offset: { x: 680, y: -100 } };
const fakeTextures = () => new RenderTextures(() => 0, { w: 512, h: 512 }, 1, { width: 0, height: 0 } as unknown as OffscreenCanvas);
const never = new Promise<never>(() => {});
const assets = { unit: () => never, prefabPart: () => never };

describe("seeker view", () => {
  test("its timing fields", () => {
    expect(seekerTiming(tree())).toEqual({ hideDelay: 2, appearDuration: 0.35, appearDelay: 0.2, appearEase: 15 });
  });

  test("the positioner on the proxy by the data's anchor, pivot and offset; the proxy on the target or the centre", () => {
    const t = tree();
    placeSeeker(t, place);
    const pos = t.root.find(SEEKER.positioner).rect!;
    expect([pos.anchorMin, pos.anchorMax, pos.pivot, pos.anchoredPosition]).toEqual([place.anchor, place.anchor, place.pivot, place.offset]);
    placeProxy(t, { x: 30, y: -40 }, { w: 200, h: 50 });
    const proxy = t.root.find(SEEKER.proxy).rect!;
    expect([proxy.anchoredPosition, proxy.sizeDelta]).toEqual([{ x: 30, y: -40 }, { x: 200, y: 50 }]);
    placeProxy(t, null, null);
    expect(t.root.find(SEEKER.proxy).rect!.anchoredPosition).toEqual({ x: 0, y: 0 });
  });

  test("shown: the image root grows from a tenth after the delay, the appear particles play; hidden: the disappear particles, the view after its delay", () => {
    const t = tree();
    let changes = 0;
    const s = new Seeker(t, assets, () => void changes++, fakeTextures());
    expect([t.root.active, s.shown, t.root.find(SEEKER.imageRoot).active]).toEqual([false, false, false]);
    // the flame is not loaded yet: its image waits transparent
    expect(t.root.find(SEEKER.imageRoot).component("CanvasGroup")!.alpha).toBe(0);
    expect(renderTextureOf(t.root.find(SEEKER.image).component("RawImage")!)).toBeDefined();
    s.show(place);
    const imageRoot = t.root.find(SEEKER.imageRoot);
    expect([t.root.active, s.shown, imageRoot.active, imageRoot.scale.x]).toEqual([true, true, true, SEEKER_APPEAR_FROM]);
    expect(t.root.find(SEEKER.appear).active).toBe(true);
    expect((t.root.find(SEEKER.appear).components[0] as { playedAt?: number }).playedAt).toBeDefined();
    motion.update(0.2, 0.2);
    expect(imageRoot.scale.x).toBeCloseTo(SEEKER_APPEAR_FROM);
    motion.update(0.35, 0.35);
    expect(imageRoot.scale.x).toBeCloseTo(1);
    s.hide();
    expect([imageRoot.active, t.root.find(SEEKER.disappear).active, s.shown]).toEqual([false, true, true]);
    motion.update(1.9, 1.9);
    expect(s.shown).toBe(true);
    motion.update(0.2, 0.2);
    expect([s.shown, t.root.active]).toEqual([false, false]);
    expect(changes).toBeGreaterThan(0);
    s.dispose();
  });

  test("shown again before it went: it stays, and appears at the new place", () => {
    const t = tree();
    const s = new Seeker(t, assets, () => {}, fakeTextures());
    s.show(place);
    s.hide();
    s.show({ ...place, offset: { x: 1, y: 2 } });
    motion.update(3, 3);
    expect([s.shown, t.root.find(SEEKER.imageRoot).active]).toEqual([true, true]);
    expect(t.root.find(SEEKER.positioner).rect!.anchoredPosition).toEqual({ x: 1, y: 2 });
    s.dispose();
  });
});
