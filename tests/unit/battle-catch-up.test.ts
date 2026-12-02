import { describe, expect, test } from "vitest";
import { BattleCatchUp } from "../../src/battle/catch-up";
import { TimeScale, TimeScalePriority } from "../../src/motion/time-scale";

const constants = { speed: 3, durationS: 2, timeoutS: 10 };

describe("battle catch-up", () => {
  test("away for at least 2 s: 3x above the battle's speed until the player casts", () => {
    const t = new TimeScale();
    const speed = t.begin(2, TimeScalePriority.AutoBattle);
    const c = new BattleCatchUp(constants, t);
    c.away(100);
    expect(c.back(102)).toBe("catchUp");
    expect(c.active).toBe(true);
    expect(t.value).toBe(3);
    // the menu's stop is above it
    const menu = t.begin(0, TimeScalePriority.BattleMenu);
    expect(t.value).toBe(0);
    t.end(menu);
    c.cast();
    expect(c.active).toBe(false);
    expect(t.value).toBe(2);
    t.end(speed);
  });

  test("a shorter absence changes nothing, however long the battle lags", () => {
    const t = new TimeScale();
    const c = new BattleCatchUp(constants, t);
    c.away(100);
    expect(c.back(101.9)).toBe("none");
    expect(c.active).toBe(false);
    expect(t.value).toBe(1);
    // coming back without having gone away
    expect(c.back(200)).toBe("none");
  });

  test("away for 10 s or more: the connection is recovered instead", () => {
    const t = new TimeScale();
    const c = new BattleCatchUp(constants, t);
    c.away(0);
    expect(c.back(10)).toBe("recover");
    expect(c.active).toBe(false);
  });

  test("a speed of 1 or less turns it off", () => {
    const c = new BattleCatchUp({ ...constants, speed: 1 }, new TimeScale());
    c.away(0);
    expect(c.back(5)).toBe("none");
    expect(c.back(50)).toBe("none");
  });
});
