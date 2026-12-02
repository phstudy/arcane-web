// The pack opening's own counters (screens/pack-hud.ts): out of view until an item flies to one, then it slides in
// from the view's offset (easing out), counts from the count owned before to the new one after the view's tally
// wait, stays and slides back out; another fly-up while it shows keeps it in view for a whole stay again.
import { describe, expect, test } from "vitest";
import { Motion } from "../../src/motion/tween";
import { PackHudItem, packFlyupCount } from "../../src/screens/pack-hud";
import { view } from "../support/ui-tree";
import { layoutTree } from "../../src/ui/layout";
import { build, label, other } from "../support/ui-tree";

const TIMES = { appear: 0.35, offsetY: 200, stay: 1.5, tallyDelay: 0.5, tally: 0.75 };

function counter() {
  const root = build("Canvas", { "Hud/Label": [label("")], "Hud/Icon": [] });
  const hud = root.find("Hud");
  hud.components.push(other("HudItemComponent"));
  return { root, hud };
}
/** where the counter's pivot is drawn, in the canvas's units (y up from its centre) */
const yOf = (root: ReturnType<typeof counter>["root"], hud: ReturnType<typeof counter>["hud"]) => {
  const l = layoutTree({ root }, { w: 400, h: 400 }).find((x) => x.node === hud)!;
  return 200 - (l.matrix[5] + l.matrix[3] * l.size.h * 0.5);
};

describe("pack counters", () => {
  test("slide in, count up after the tally wait, stay, slide out", () => {
    const { root, hud } = counter();
    const clock = new Motion();
    const rest = yOf(root, hud);
    const item = new PackHudItem(hud, TIMES, clock);
    // out of view before anything flies
    expect(yOf(root, hud)).toBeCloseTo(200);
    item.fly(31n, 100, 250);
    const text = () => (hud.find("Label").component("Text") as { text: string }).text;
    expect(text()).toBe("100");
    clock.update(0.1);
    const mid = yOf(root, hud);
    // easing out: more than its share of the way in already
    expect(mid).toBeLessThan(200 - (200 - rest) * (0.1 / 0.35));
    clock.update(0.25);
    expect(yOf(root, hud)).toBeCloseTo(rest);
    clock.update(0.49);
    expect(text()).toBe("100");
    // the count starts in the frame after the wait ends
    clock.update(0.02);
    clock.update(0.75);
    expect(text()).toBe("250");
    expect(item.playing).toBe(true);
    // a second item for it while it shows: a whole stay again
    clock.update(0.5);
    item.fly(31n, 250, 300);
    clock.update(0.86);
    clock.update(0.54);
    expect(yOf(root, hud)).toBeCloseTo(rest);
    clock.update(0.11 + 0.35);
    expect(yOf(root, hud)).toBeCloseTo(200);
    expect(text()).toBe("300");
    expect(item.playing).toBe(false);
  });
});

describe("pack fly-ups", () => {
  test("the view keeps as many fly-ups as its card slots and counters together (its own and the copies it makes)", () => {
    const root = build("PackOpeningView", { "Overlay Canvas/Hud/A": [], "Overlay Canvas/Hud/B": [], "Overlay Canvas/Hud/C": [], "Overlay Canvas/Hud/D": [] });
    const hud = ["A", "B", "C", "D"].map((n) => root.find(`Overlay Canvas/Hud/${n}`));
    hud.forEach((n, i) => (n.refIds = [`hud${i}`]));
    root.components.push(other("PackOpeningViewMonoBehaviour", { numberRefs: { "_serializedFields.MaxCards": 5 }, nodeRefs: Object.fromEntries(hud.map((_, i) => [`_serializedFields.HudItems.${i}`, `hud${i}`])) }));
    expect(packFlyupCount(view("ui_view_packopeningview", root))).toBe(9);
  });
});
