import { describe, expect, test } from "vitest";
import { FloorRig, nearestFloor, SeekerFlight, slerp3 } from "../../src/motion/expedition-floor";

describe("expedition floor select motion", () => {
  test("the rig waits for the opening, then drags along x within the entrances", () => {
    const rig = new FloorRig({ x: true, z: false, sensitivity: -0.04 });
    rig.configure([0, 0, 0], [26, 0, 0], [13, 0, 0]);
    let opened = 0;
    rig.zoomIn([0, 1, -1.5], 1, () => opened++);
    expect(rig.position).toEqual([13, 1, -1.5]);
    rig.drag(-100, 0);
    rig.update(0.5);
    expect(opened).toBe(0);
    rig.update(0.5);
    expect(opened).toBe(1);
    expect(rig.position).toEqual([13, 0, 0]);
    rig.drag(-100, 50);
    expect(rig.position[0]).toBeCloseTo(17);
    expect(rig.position[2]).toBe(0);
    rig.drag(-10000, 0);
    expect(rig.position[0]).toBe(26);
    rig.drag(10000, 0);
    expect(rig.position[0]).toBe(0);
  });

  test("a move calls back part way and leaves the drag off unless asked", () => {
    const rig = new FloorRig({ x: true, z: false, sensitivity: 1 });
    rig.configure([0, 0, 0], [26, 0, 0], [0, 0, 0]);
    const calls: number[] = [];
    rig.moveTo([13, 0, 6], 0.5, false, { at: 0.1, fn: () => calls.push(1) });
    rig.update(0.1);
    expect(calls).toEqual([1]);
    rig.update(1);
    expect(rig.position).toEqual([13, 0, 6]);
    expect(rig.dragging).toBe(false);
  });

  test("a move asked while another runs takes over from where the rig is; the first one's call never runs", () => {
    const rig = new FloorRig({ x: true, z: false, sensitivity: 1 });
    rig.configure([0, 0, 0], [26, 0, 0], [0, 0, 0]);
    const calls: string[] = [];
    rig.moveTo([26, 0, 0], 1, true, { at: 1, fn: () => calls.push("back") }); // a scroll back
    rig.update(0.5);
    const mid = [...rig.position];
    expect(mid[0]).toBeGreaterThan(0);
    expect(mid[0]).toBeLessThan(26);
    rig.moveTo([13, 0, 6], 0.5, false, { at: 0.5, fn: () => calls.push("enter") }); // ENTER FLOOR meanwhile
    expect(rig.position).toEqual(mid);
    rig.update(1);
    expect(rig.position).toEqual([13, 0, 6]);
    expect(calls).toEqual(["enter"]);
  });

  test("the floor nearest the rig", () => {
    expect(nearestFloor([0, 13, 26], 7)).toBe(1);
    expect(nearestFloor([0, 13, 26], 6.5)).toBe(0);
    expect(nearestFloor([0, 13, 26], 99)).toBe(2);
  });

  test("slerp turns along the arc and lerps the length", () => {
    const m = slerp3([1, 0, 0], [0, 2, 0], 0.5);
    expect(Math.hypot(...m)).toBeCloseTo(1.5);
    expect(m[0]).toBeCloseTo(m[1]);
  });

  test("the seeker lands, then the glow spreads from where it landed", () => {
    const s = new SeekerFlight({ speed: 0.35, swirl: 90, maxEmission: 1.1 }, [0, 3, 0.5], () => 0.5);
    let landed = 0;
    s.fly([0, 3, 0.5], [13, 3, 0.5], () => landed++);
    let frames = 0;
    let shown = false;
    let last = null as null | { distance: number };
    while (s.busy && frames < 2000) {
      const f = s.update(1 / 30);
      if (f.showUnlocked) shown = true;
      if (f.emission) last = f.emission;
      frames++;
    }
    expect(landed).toBe(1);
    expect(shown).toBe(true);
    expect(s.trail).toEqual([13, 3, 0.5]);
    expect(last!.distance).toBeGreaterThan(1.09);
    expect(frames).toBeLessThan(2000);
  });

  test("the first visit: in at the last floor, a hold there, then back to the first; the drag works from then", () => {
    const rig = new FloorRig({ x: true, z: false, sensitivity: 1 });
    rig.configure([0, 0, 0], [26, 0, 0], [0, 0, 0]);
    let done = 0;
    rig.firstTimeIntro([0, 0, 0], [26, 0, 0], [0, 1, -1.5], 1, 0.5, 0.9, () => done++);
    expect(rig.position).toEqual([26, 1, -1.5]);
    rig.update(1);
    expect(rig.position).toEqual([26, 0, 0]);
    expect(rig.dragging).toBe(false);
    rig.update(0.4);
    expect(rig.position).toEqual([26, 0, 0]); // holding
    rig.update(0.1 + 0.9);
    expect(rig.position[0]).toBeCloseTo(0);
    expect(done).toBe(1);
    expect(rig.dragging).toBe(true);
  });
});
