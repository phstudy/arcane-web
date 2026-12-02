import { describe, expect, test } from "vitest";
import { Ease, evaluate } from "../../src/motion/ease";
import { HudTally, tallyParams, tallySeconds, tallyValue } from "../../src/motion/hud-tally";
import { Motion } from "../../src/motion/tween";
import { build, other } from "../support/ui-tree";

const params = tallyParams(
  other("HudItemComponent", {
    numberRefs: {
      "_tweenParams.IncreaseIdleDuration": 0.04,
      "_tweenParams.IncreaseScaleDuration": 0.1,
      "_tweenParams.IncreaseScaleXMagnitude": 1.2,
      "_tweenParams.IncreaseScaleYMagnitude": 1.3,
      "_tweenParams.IncreaseScaleYPhaseOffset": 0.02,
      "_tweenParams.DecreasePunchDuration": 1,
      "_tweenParams.DecreasePunchVibrato": 12,
      "_tweenParams.DecreasePunch.x": -6,
      "_tweenParams.DecreasePunch.y": 0,
    },
  }) as never,
)!;

describe("header item count", () => {
  test("counts over log base 200 of the change (at least 0.1 s), out circ, in whole steps toward the end", () => {
    expect(tallySeconds(100, 1100)).toBeCloseTo(Math.log(1000) / Math.log(200), 9);
    expect(tallySeconds(5, 6)).toBe(0.1);
    expect(tallyValue(100, 1100, 0.4999)).toBe(599);
    expect(tallyValue(100, 1100, 1)).toBe(1100);
    const label = build("Item", { Label: [] }).find("Label");
    const shown: number[] = [];
    const m = new Motion();
    const t = new HudTally(label, (n) => shown.push(n), params, m);
    t.set(100);
    expect(shown).toEqual([100]); // the first count shows at once
    t.set(1100);
    const d = tallySeconds(100, 1100);
    m.update(d / 2);
    expect(shown.at(-1)).toBe(100 + Math.trunc(1000 * evaluate(Ease.OutCirc, d / 2, d)));
    m.update(d);
    expect(shown.at(-1)).toBe(1100);
  });

  test("a rise squashes and stretches the label back to 1; a drop punches it sideways back to its place", () => {
    const label = build("Item", { Label: [] }).find("Label");
    const m = new Motion();
    const t = new HudTally(label, () => {}, params, m);
    t.set(0);
    t.set(100000);
    m.update(0.05);
    expect(label.scale.x).toBeGreaterThan(1.1);
    m.update(1);
    expect([label.scale.x, label.scale.y]).toEqual([1, 1]);
    t.set(10);
    m.update(0.006); // in the punch's first (shortest) swing
    expect(label.localPosition.x).toBeLessThan(0);
    m.update(2);
    expect(label.localPosition.x).toBeCloseTo(0, 9);
  });
});
