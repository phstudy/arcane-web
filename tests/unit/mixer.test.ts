import { describe, expect, test } from "vitest";
import { duckReduction, MixerState } from "../../src/audio/mixer";
import type { AudioMixerData } from "../../src/content/audio";

// a tiny mixer: master (param 0), music (param 1, exposed as music_vol), effect (param 2); a duck on music with its
// 7 parameters at 3..9, fed by a send from effect at level param 10
const mixer = (): AudioMixerData => ({
  name: "m",
  groups: [
    { key: "b:1", name: "Master", parent: -1, volume: 0 },
    { key: "b:2", name: "Music", parent: 0, volume: 1 },
    { key: "b:3", name: "Effect", parent: 0, volume: 2 },
  ],
  snapshots: [
    { name: "Main", values: [0, -7, 0, -20, 4, 0.1, 0.5, 0, 0, 1, 0] },
    { name: "Paused", values: [0, -13, -80, -20, 4, 0.1, 0.5, 0, 0, 1, -80] },
  ],
  start: 0,
  exposed: { music_vol: 1 },
  effects: [
    { group: 1, kind: "volume", params: [], target: -1, level: -1 },
    { group: 1, kind: "duck", params: [3, 4, 5, 6, 7, 8, 9], target: -1, level: -1 },
    { group: 2, kind: "volume", params: [], target: -1, level: -1 },
    { group: 2, kind: "send", params: [], target: 1, level: 10 },
  ],
});

describe("mixer state", () => {
  test("starts in the start snapshot; a transition moves every parameter in a straight line over its time", () => {
    const m = new MixerState(mixer());
    expect(m.value(2)).toBe(0);
    m.transitionTo("Paused", 0.4);
    m.tick(0.1, () => -120);
    expect(m.value(2)).toBeCloseTo(-20, 6);
    m.tick(0.3, () => -120);
    expect(m.value(2)).toBe(-80);
    m.tick(1, () => -120);
    expect(m.value(2)).toBe(-80);
    expect(m.transitionTo("Nope", 1)).toBe(false);
  });
  test("an exposed volume keeps the value set for it through snapshots", () => {
    const m = new MixerState(mixer());
    m.setExposed("music_vol", -80);
    m.transitionTo("Paused", 0);
    expect(m.value(1)).toBe(-80);
    m.setExposed("music_vol", 0);
    m.transitionTo("Main", 0);
    expect(m.value(1)).toBe(0);
  });
  test("a duck turns its group down by its ratio above its threshold, at its attack time, and comes back at its release time", () => {
    const m = new MixerState(mixer());
    expect(m.duckGain(1)).toBe(0);
    m.tick(0.1, () => -8); // 12 dB over -20 at ratio 4: 9 dB down, reached in one attack time
    expect(m.duckGain(1)).toBeCloseTo(-9, 6);
    m.tick(0.25, () => -120); // half the release time: half way back
    expect(m.duckGain(1)).toBeCloseTo(-4.5, 6);
  });
  test("duck reduction: none below the threshold, ratio slope above, a soft knee joining them", () => {
    expect(duckReduction(-30, -20, 4, 0)).toBe(0);
    expect(duckReduction(-10, -20, 4, 0)).toBeCloseTo(7.5, 6);
    expect(duckReduction(-20, -20, 4, 10)).toBeCloseTo((0.75 * 25) / 20, 6);
    expect(duckReduction(-10, -20, 4, 10)).toBeCloseTo(7.5, 6);
  });
});
