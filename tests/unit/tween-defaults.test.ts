// The tween engine's defaults: the engine's own until the app package's tween settings are read, then theirs (a
// tween made after takes them); without the app package nothing is read.
import { afterEach, describe, expect, test } from "vitest";
import { DEFAULT_EASE, DEFAULT_OVERSHOOT, DEFAULT_PERIOD, Ease, loadTweenDefaults, useTweenDefaults } from "../../src/motion/ease";
import { Tweener } from "../../src/motion/tween";

afterEach(() => useTweenDefaults({ ease: Ease.OutQuad, overshoot: 1.70158, period: 0 }));

describe("tween defaults", () => {
  test("the app package's settings", async () => {
    expect(DEFAULT_EASE).toBe(Ease.OutQuad);
    const read: string[] = [];
    await loadTweenDefaults({ hasPlayerData: async () => false, playerObject: async (p) => (read.push(p), {}) });
    expect(read).toEqual([]);
    await loadTweenDefaults({ hasPlayerData: async () => true, playerObject: async (p) => (read.push(p), { defaultEaseType: Ease.InOutSine, defaultEaseOvershootOrAmplitude: 2, defaultEasePeriod: 0.3 }) });
    expect(read).toEqual(["dotweensettings"]);
    expect([DEFAULT_EASE, DEFAULT_OVERSHOOT, DEFAULT_PERIOD]).toEqual([Ease.InOutSine, 2, 0.3]);
    expect(new Tweener({}, { size: 1, get: () => [0], set: () => {} } as never, [1], 1).ease).toBe(Ease.InOutSine);
  });
});
