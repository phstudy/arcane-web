// A scroll rect's inertia (src/ui/scroll-inertia.ts) as the engine's scroll rect moves its content after a drag: the
// dragged velocity eased towards each frame's movement, the release's glide slowed to the deceleration rate each second
// and stopped under one canvas unit a second; the scroll rect's own values from its component.
import { describe, expect, test } from "vitest";
import { CLAMPED, DEFAULT_SCROLL_MOTION, DragInertia, dragVelocity, glide, rubberDelta, ScrollAxis, scrollBy, scrollMotionOf, smoothDamp, type ScrollTarget } from "../../src/ui/scroll-inertia";
import { VerticalScroll } from "../../src/ui/scroll";
import { UiNode, type UiComponent } from "../../src/ui/tree";
import { build, other } from "../support/ui-tree";

describe("scroll rect inertia", () => {
  test("the dragged velocity eases towards the frame's movement over a tenth of a second", () => {
    expect(dragVelocity(0, 10, 1 / 60)).toBeCloseTo(600 / 6, 6); // a sixth of the way to 600 units a second
    expect(dragVelocity(100, 0, 0.2)).toBe(0); // a long frame takes the new velocity whole
    expect(dragVelocity(50, 5, 0)).toBe(50);
  });

  test("released, the speed keeps the deceleration rate's share each second and stops under one unit a second", () => {
    const a = glide(1000, 0.135, 1);
    expect(a.velocity).toBeCloseTo(135, 6);
    expect(a.moved).toBeCloseTo(135, 6);
    let v = 1000;
    let travelled = 0;
    let frames = 0;
    while (v !== 0 && frames < 10_000) {
      const g = glide(v, 0.135, 1 / 60);
      v = g.velocity;
      travelled += g.moved;
      frames++;
    }
    // ∫ 1000·0.135^t dt from 0 until it falls under 1: about 1000 / ln(1 / 0.135) less the tail
    expect(travelled).toBeGreaterThan(490);
    expect(travelled).toBeLessThan(500);
    expect(frames).toBeLessThan(60 * 4);
    expect(glide(0.9, 0.135, 1 / 60).velocity).toBe(0);
  });

  test("a scroll view's values come from its scroll rect (the defaults without one)", () => {
    const motion = { inertia: false, decelerationRate: 0.2, elasticity: 0.1, movementType: 2, horizontal: false };
    // linked as a prefab's tree is (each node made with its children)
    const node = (name: string, components: UiComponent[], children: UiNode[] = []) => new UiNode({ name, active: true, rect: null, components, children });
    const viewport = node("Viewport", [], [node("Content", [])]);
    node("Scroll View", [other("WrappedScrollRect", { scroll: motion } as Partial<UiComponent>)], [viewport]);
    expect(scrollMotionOf(viewport)).toEqual(motion);
    expect(scrollMotionOf(build("V", { Viewport: [] }).find("Viewport"))).toEqual(DEFAULT_SCROLL_MOTION);
  });

  test("a drag moves a list as its scroll rect does; the release glides on in drag pixels at the list's scale", () => {
    const axis = new ScrollAxis(DEFAULT_SCROLL_MOTION);
    axis.viewSize = 500;
    axis.setRange(10_000);
    axis.to(5_000);
    // the screen's drag handler moves the list against the drag (a drag down scrolls back), 2 pixels a unit
    const target: ScrollTarget = { axis, along: "y", pixelsPerUnit: 2 };
    const handler = (dy: number) => scrollBy(target, -dy);
    const d = new DragInertia();
    // 60 frames of 20 px each (10 units): 600 units a second, the list going back
    for (let i = 0; i < 60; i++) {
      d.drag(0, 20, () => handler(20));
      d.frame(1 / 60);
    }
    expect(axis.offset).toBeCloseTo(4_400, 6);
    d.release();
    expect(d.gliding).toBe(true);
    const seen: number[] = [];
    d.step(1 / 60, (dx, dy) => (seen.push(dx, dy), handler(dy)));
    expect(seen[0]).toBe(0);
    // the drag movement that moves the list on is in the drag's direction, at its scale
    expect(seen[1]! / 2).toBeCloseTo(600 * Math.pow(0.135, 1 / 60) * (1 / 60), 0);
    let n = 0;
    while (d.step(1 / 60, (_x, dy) => handler(dy)) && n < 1000) n++;
    expect(n).toBeLessThan(400);
    // ∫ 600·0.135^t dt: about 600 / ln(1 / 0.135) ≈ 300 units on, less the tail under a unit a second
    expect(4_400 - axis.offset).toBeGreaterThan(290);
    expect(4_400 - axis.offset).toBeLessThan(300);
    // outside a drag the code moves it within the range
    expect(scrollBy(target, -1_000_000)).toBe(true);
    expect(axis.offset).toBe(0);
  });

  test("dragged past an end an elastic list follows with the rubber band, and springs back once let go", () => {
    const axis = new ScrollAxis(DEFAULT_SCROLL_MOTION);
    axis.viewSize = 400;
    axis.setRange(1_000);
    const target: ScrollTarget = { axis, along: "y", pixelsPerUnit: 1 };
    const d = new DragInertia();
    // 300 units past the start in one drag: the engine's rubber band, (1 − 1 / (300·0.55/400 + 1)) · 400 back
    d.drag(0, 300, () => scrollBy(target, -300));
    expect(axis.offset).toBeCloseTo(-rubberDelta(300, 400), 6);
    expect(rubberDelta(300, 400)).toBeCloseTo((1 - 1 / ((300 * 0.55) / 400 + 1)) * 400, 9);
    // a layout meanwhile keeps it where the drag has it
    axis.setRange(1_000);
    expect(axis.past).toBeLessThan(0);
    d.frame(1 / 60);
    d.release();
    expect(d.gliding).toBe(true);
    let n = 0;
    const path: number[] = [];
    while (d.step(1 / 60, (_x, dy) => scrollBy(target, -dy)) && n < 1000) (path.push(axis.offset), n++);
    // back at its start, without passing it, in about a second (its elasticity: 0.1 s; the last hundredths of a unit take longest)
    expect(axis.offset).toBe(0);
    expect(path.every((o) => o <= 0)).toBe(true);
    expect(n).toBeLessThan(90);
    // a clamped list stops at its end
    const clamped = new ScrollAxis({ ...DEFAULT_SCROLL_MOTION, movementType: CLAMPED });
    clamped.setRange(1_000);
    const c = new DragInertia();
    c.drag(0, 300, () => scrollBy({ axis: clamped, along: "y", pixelsPerUnit: 1 }, -300));
    expect(clamped.offset).toBe(0);
  });

  test("the engine's spring: it nears its target over its smooth time without passing it", () => {
    let v = 0;
    let x = -100;
    for (let i = 0; i < 6; i++) {
      const s = smoothDamp(x, 0, v, 0.1, 1 / 60);
      expect(s.value).toBeGreaterThan(x);
      expect(s.value).toBeLessThanOrEqual(0);
      x = s.value;
      v = s.velocity;
    }
    // after 0.1 s about 60% of the way (a critically damped spring: 1 − 3e⁻² ≈ 0.59)
    expect(x).toBeGreaterThan(-45);
    expect(x).toBeLessThan(-35);
  });

  test("a scroll list moves only when a drag moves it along its range", () => {
    const root = build("V", { Viewport: [], "Viewport/Content": [] });
    const scroll = new VerticalScroll(root.find("Viewport"), root.find("Viewport/Content"));
    const d = new DragInertia();
    d.drag(0, 10, () => scroll.byPixels(10)); // no range, no layout yet: a rubber band over a viewport of nothing
    expect(scroll.offset).toBe(0);
    expect(scroll.to(50)).toBe(false);
  });
});
