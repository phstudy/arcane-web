import { describe, expect, it } from "vitest";
import { healthColor, healthColors, HealthBarReact } from "../../src/battle/health-bar";

describe("HealthBarReact", () => {
  it("a loss flashes 0.15 s, holds the drain 0.35 s, drains over 0.2 s, then the drain fill goes back to 0", () => {
    const r = new HealthBarReact();
    r.set(1, true);
    r.set(0.6);
    expect(r.health).toBe(0.6);
    expect(r.drain).toBe(1);
    expect(r.flashing).toBe(true);
    r.tick(0.16);
    expect(r.flashing).toBe(false);
    r.tick(0.2); // 0.36: the hold is over
    expect(r.drain).toBe(1);
    r.tick(0.1); // half the run
    expect(r.drain).toBeCloseTo(0.8);
    r.tick(0.1);
    expect(r.drain).toBe(0);
  });

  it("a queued loss drains on from the last; it holds unless more are queued behind it", () => {
    const r = new HealthBarReact();
    r.set(1, true);
    r.set(0.8);
    r.set(0.5);
    r.tick(0.36); // hold over
    r.tick(0.2); // first run done: on from 0.8, holding (the last queued)
    expect(r.drain).toBe(0.8);
    r.tick(0.36);
    r.tick(0.1);
    expect(r.drain).toBeCloseTo(0.65);
    const q = new HealthBarReact();
    q.set(1, true);
    q.set(0.9);
    q.set(0.7);
    q.set(0.5);
    q.tick(0.36);
    q.tick(0.2); // two still queued: no hold (the next frame starts the run)
    q.tick(0.01);
    q.tick(0.1);
    expect(q.drain).toBeCloseTo(0.8);
  });

  it("a gain shows the band from the old health, its lower end rising over 0.25 s, then hides", () => {
    const r = new HealthBarReact();
    r.set(0.4, true);
    r.set(0.7);
    expect(r.healShown).toBe(true);
    expect([r.healFrom, r.healTo]).toEqual([0.4, 0.7]);
    r.tick(0.125);
    expect(r.healFrom).toBeCloseTo(0.55);
    r.tick(0.13);
    expect(r.healShown).toBe(false);
  });

  it("colours by the gamedata's shares", () => {
    const c = healthColors({ unitHealthColorHigh: { r: 255, g: 0, b: 0, a: 1 }, unitHealthColorMedium: { r: 0, g: 255, b: 0, a: 1 }, unitHealthColorLow: { r: 0, g: 0, b: 255, a: 1 }, unitHealthHigh: 0.6, unitHealthMedium: 0.3 })!;
    expect(healthColor(c, 0.6)).toEqual([1, 0, 0, 1]);
    expect(healthColor(c, 0.3)).toEqual([0, 1, 0, 1]);
    expect(healthColor(c, 0.29)).toEqual([0, 0, 1, 1]);
    expect(healthColors({})).toBeNull();
  });
});
