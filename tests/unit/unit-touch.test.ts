import { describe, expect, test } from "vitest";
import { nearestTouched, touchDistance, touchRadius, TouchAreaType, UNIT_HOLD_RADIUS, UNIT_TAP_RADIUS } from "../../src/battle/unit-touch";

/** a camera that looks straight down z: a scene point's x / y are its screen pixel */
const flat = (p: readonly [number, number, number]) => ({ x: p[0], y: p[1] });

describe("unit touch", () => {
  test("the radii are given for a 1920-wide screen and scale with the width, not the height", () => {
    expect(touchRadius(UNIT_TAP_RADIUS, 1920)).toBe(100);
    // a 20:9 phone at 2400 x 1080: the height would keep 100, the width makes it 125
    expect(touchRadius(UNIT_TAP_RADIUS, 2400)).toBe(125);
    expect(touchRadius(UNIT_HOLD_RADIUS, 960)).toBe(75);
  });

  test("by default the distance is the screen distance to the touch point", () => {
    expect(touchDistance({ x: 3, y: 4 }, [0, 0, 0], undefined, flat)).toBe(5);
    // a legacy area ignores its own scale and offsets
    expect(touchDistance({ x: 3, y: 4 }, [0, 0, 0], { type: TouchAreaType.Legacy, center: [9, 9, 0], end: [0, 0, 0], scale: 2 }, flat)).toBe(5);
    expect(touchDistance({ x: 3, y: 4 }, [0, 0, 0], undefined, () => null)).toBe(Infinity);
  });

  test("a point area moves the point and divides by its scale", () => {
    expect(touchDistance({ x: 10, y: 0 }, [0, 0, 0], { type: TouchAreaType.Point, center: [10, 8, 0], end: [0, 0, 0], scale: 2 }, flat)).toBe(4);
  });

  test("a capsule area measures to the nearer of its two ends, not to the segment between them", () => {
    const capsule = { type: TouchAreaType.Capsule, center: [0, 20, 0] as const, end: [0, 80, 0] as const, scale: 2 };
    expect(touchDistance({ x: 0, y: 70 }, [0, 0, 0], capsule, flat)).toBe(5);
    // halfway along the segment: 30 from either end
    expect(touchDistance({ x: 0, y: 50 }, [0, 0, 0], capsule, flat)).toBe(15);
  });

  test("the nearest unit within the radius wins; a negative radius takes any", () => {
    const d: Record<string, number> = { a: 90, b: 40, c: 120 };
    expect(nearestTouched(["a", "b", "c"], 100, (u) => d[u]!)).toBe("b");
    expect(nearestTouched(["a", "c"], 100, (u) => d[u]!)).toBe("a");
    expect(nearestTouched(["c"], 100, (u) => d[u]!)).toBeNull();
    expect(nearestTouched(["c"], -1, (u) => d[u]!)).toBe("c");
    expect(nearestTouched(["a"], 90, (u) => d[u]!)).toBe("a");
  });
});
