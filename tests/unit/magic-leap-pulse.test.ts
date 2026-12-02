import { describe, expect, test } from "vitest";
import { magicLeapPulse, MAGIC_LEAP_PULSE } from "../../src/motion/recipes";
import { Motion } from "../../src/motion/tween";
import { UiNode } from "../../src/ui/tree";

describe("the store card's bundle description icon pulse", () => {
  test("still for 4 s, a punch over 1 s, then again, for ever", () => {
    const m = new Motion();
    const icon = new UiNode({ name: "Info", active: true, rect: null, components: [], children: [] });
    m.add(magicLeapPulse(icon), "scaled");
    m.update(3.9);
    expect(icon.scale.x).toBe(1);
    m.update(0.3);
    expect(icon.scale.x).toBeGreaterThan(1);
    m.update(0.9);
    expect(icon.scale.x).toBeCloseTo(1);
    m.update(MAGIC_LEAP_PULSE.delay + 0.2);
    expect(icon.scale.x).toBeGreaterThan(1);
  });
});
