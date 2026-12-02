// The game's time scale (motion/time-scale.ts): requests by priority, and what runs on the game's time follows it
// (the motion clock's tweens and time, the sound groups that follow the game's time).
import { describe, expect, test } from "vitest";
import { gameTime, TimeScale, TimeScalePriority } from "../../src/motion/time-scale";
import { BattleTime, futureDeaths } from "../../src/battle/battle-time";
import { create } from "@bufbuild/protobuf";
import { BattleLib_UpdateResultSchema, BattleLib_UpdateResult_DamageSchema } from "../../src/gen/serverproto_pb";
import { motion, motionClock, motionNow, tickMotion } from "../../src/motion/clock";
import { Ease } from "../../src/motion/ease";
import type { Channel } from "../../src/motion/tween";

const X: Channel<{ x: number }> = { size: 1, get: (t, o) => void (o[0] = t.x), set: (t, v) => void (t.x = v[0]!) };

describe("time scale", () => {
  test("the highest priority sets the scale (of equals the earliest); with none left it is 1 again", () => {
    const t = new TimeScale();
    const seen: number[] = [];
    t.onChange((s) => seen.push(s));
    const a = t.begin(1.5, TimeScalePriority.Default);
    expect(t.value).toBe(1.5);
    const b = t.begin(2, TimeScalePriority.AutoBattle);
    const c = t.begin(3, TimeScalePriority.AutoBattle);
    expect(t.value).toBe(2);
    t.end(b);
    expect(t.value).toBe(3);
    t.modify(c, 0);
    expect(t.value).toBe(0);
    t.end(c);
    t.end(c);
    expect(t.value).toBe(1.5);
    t.end(a);
    expect(t.value).toBe(1);
    expect(seen).toEqual([1.5, 2, 3, 0, 1.5, 1]);
  });

  test("the motion clock runs on the game's time: tweens and its time at the scale, continuous across a change", () => {
    const saved = motionClock.now;
    let real = 1000;
    motionClock.now = () => real;
    try {
      tickMotion();
      const box = { x: 0 };
      const tw = motion.to(box, X, [10], 10, "scaled").setEase(Ease.Linear);
      const start = motionNow();
      const id = gameTime.begin(1.5, TimeScalePriority.Default);
      real += 0.2;
      tickMotion();
      expect(box.x).toBeCloseTo(0.3);
      expect(motionNow() - start).toBeCloseTo(0.3);
      gameTime.end(id);
      real += 0.2;
      tickMotion();
      expect(box.x).toBeCloseTo(0.5);
      expect(motionNow() - start).toBeCloseTo(0.5);
      tw.kill();
    } finally {
      motionClock.now = saved;
    }
  });
  test("a tween on real time goes on at its pace while the game's time is stopped; one on the game's time waits", () => {
    const saved = motionClock.now;
    let real = 2000;
    motionClock.now = () => real;
    try {
      tickMotion();
      const scaled = { x: 0 };
      const unscaled = { x: 0 };
      const a = motion.to(scaled, X, [10], 10, "scaled").setEase(Ease.Linear);
      const b = motion.to(unscaled, X, [10], 10, "unscaled").setEase(Ease.Linear);
      const id = gameTime.begin(0, TimeScalePriority.BattleMenu);
      real += 0.25;
      tickMotion();
      expect(scaled.x).toBe(0);
      expect(unscaled.x).toBeCloseTo(0.25);
      expect(motion.realTime).toBeGreaterThan(0);
      gameTime.end(id);
      real += 0.25;
      tickMotion();
      expect(scaled.x).toBeCloseTo(0.25);
      expect(unscaled.x).toBeCloseTo(0.5);
      a.kill();
      b.kill();
    } finally {
      motionClock.now = saved;
    }
  });
});

const result = (clockS: number, deaths: number[] = [], hit: number[] = []) =>
  create(BattleLib_UpdateResultSchema, { clockS, deaths, damage: hit.map((unitId) => create(BattleLib_UpdateResult_DamageSchema, { unitId, amount: 10 })) });

describe("a battle's time", () => {
  const slowMo = { preS: 0.5, postS: 0.5, scale: 0.2 };
  const base = { speed: 1, menuPaused: false, guideScale: null, ended: false, clock: 0, enemies: [] as number[] };

  test("a unit's known death: the last hit on it after its death in the frame, else the death's own time", () => {
    const d = futureDeaths([result(1, [5, 6]), result(1.2, [], [5]), result(1.6, [], [5, 7]), result(2, [], [6])].slice(0, 3));
    expect([...d]).toEqual([
      [5, 1.6],
      [6, 1],
    ]);
  });

  test("speed, then the menu's stop over it, the guide's pause over both; the battle's end drops the speed", () => {
    const t = new TimeScale();
    const b = new BattleTime(slowMo, t);
    b.update({ ...base, speed: 2 }, 0.016);
    expect(t.value).toBe(2);
    b.update({ ...base, speed: 1.5 }, 0.016);
    expect(t.value).toBe(1.5);
    b.update({ ...base, speed: 1.5, menuPaused: true }, 0.016);
    expect(t.value).toBe(0);
    b.update({ ...base, speed: 1.5, menuPaused: true, guideScale: 0.5 }, 0.016);
    expect(t.value).toBe(0.5);
    b.update({ ...base, speed: 1.5, guideScale: 0.25 }, 0.016);
    expect(t.value).toBe(0.25);
    b.update({ ...base, speed: 1.5 }, 0.016);
    expect(t.value).toBe(1.5);
    b.update({ ...base, speed: 1.5, ended: true }, 0.016);
    expect(t.value).toBe(1);
    b.dispose();
  });

  test("the battle's base scale from its start to its end, at the default priority (of equals the earliest)", () => {
    const t = new TimeScale();
    const b = new BattleTime(slowMo, t);
    const later = t.begin(0.5, TimeScalePriority.Default);
    expect(t.value).toBe(1);
    b.dispose();
    expect(t.value).toBe(0.5);
    t.end(later);
  });

  test("killing blow: every enemy known to die and the last death within the slowed lead, slow motion for pre + post real seconds", () => {
    const t = new TimeScale();
    const b = new BattleTime(slowMo, t);
    b.received([result(10, [1]), result(10.5, [], [1]), result(10.45, [2])]);
    const at = (clock: number, enemies: number[], dt = 0.1) => {
      b.update({ ...base, speed: 2, clock, enemies }, dt);
      return t.value;
    };
    // an enemy not known to die keeps it off
    expect(at(10.45, [1, 2, 3])).toBe(2);
    // the last death (10.5) is more than 0.2 × 0.5 = 0.1 s ahead
    expect(at(10.3, [1, 2])).toBe(2);
    expect(at(10.42, [1, 2])).toBe(0.2);
    // it holds for 1 real second whatever happens meanwhile
    for (let i = 0; i < 9; i++) expect(at(10.5, [])).toBe(0.2);
    expect(at(10.5, [], 0.11)).toBe(2);
    b.dispose();
    expect(t.value).toBe(1);
  });
});
