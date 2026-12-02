import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { ExpeditionDefinitionSchema, ExpeditionStatusSchema } from "../../src/gen/serverproto_pb";
import { difficultyWidgetPoint, floorSelectScene, floorSelectSetup, highestAvailableFloor, isFloorUnlocked, readFloorSelectKept, readOutroSeen, scrollBackFloor, writeFloorSelectKept, writeOutroSeen } from "../../src/screens/expedition-floor-select";

const NOW = 1_000_000;
const def = create(ExpeditionDefinitionSchema, { endTime: 5_000_000n, difficultyLevels: [{ numFloors: 4 }, { numFloors: 6 }], floorUnlockTimes: [0n, 0n, 900_000n, 2_000_000n] });
const status = (highest: number) => create(ExpeditionStatusSchema, { difficulty: 0, started: true, highestUnlockedFloor: highest, floorProgress: [1, 0.25] });

describe("expedition floor select", () => {
  test("a floor is open when the club unlocked it and its time came", () => {
    expect(isFloorUnlocked(def, status(2), 2, NOW)).toBe(true);
    expect(isFloorUnlocked(def, status(2), 3, NOW)).toBe(false);
    expect(isFloorUnlocked(def, status(3), 3, NOW)).toBe(false);
    expect(isFloorUnlocked(def, undefined, 0, NOW)).toBe(false);
    expect(highestAvailableFloor(def, NOW)).toBe(2);
  });

  test("a greyed ENTER FLOOR scrolls to the floor before the first one still timed, else to the first", () => {
    expect(scrollBackFloor(def, status(3), NOW)).toBe(0);
    expect(scrollBackFloor(def, status(3), 800_000)).toBe(1);
  });

  test("first visit: floor 0, nothing played, widgets by unlock and time", () => {
    const s = floorSelectSetup(def, status(2), null, NOW);
    expect(s).toMatchObject({ numFloors: 4, initialFloor: 0, highestUnlocked: 2, firstVisit: true, unlock: { floor: 2, play: false } });
    expect(s.widgets.map((w) => w.unlocked)).toEqual([true, true, true, false]);
    expect(s.widgets[1]!.progress).toBe(0.25);
    expect(s.widgets[3]!.unlocksAt).toBe(2_000_000);
    expect(s.keep).toEqual({ expedition: "5000000", lastFloor: 0, shownUnlocked: 2 });
  });

  test("a floor unlocked since the last visit plays its unlock; the camera starts where it was", () => {
    const s = floorSelectSetup(def, status(2), { expedition: "5000000", lastFloor: 3, shownUnlocked: 1 }, NOW);
    expect(s).toMatchObject({ initialFloor: 3, firstVisit: false, unlock: { floor: 2, play: true } });
    expect(floorSelectSetup(def, status(2), { expedition: "5000000", lastFloor: 9, shownUnlocked: 2 }, NOW)).toMatchObject({ initialFloor: 0, unlock: null });
  });

  test("an unlock whose time has not come does not play", () => {
    expect(floorSelectSetup(def, status(3), { expedition: "5000000", lastFloor: 0, shownUnlocked: 2 }, NOW).unlock).toBeNull();
  });

  test("kept per account", () => {
    const m = new Map<string, string>();
    const store = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) } as unknown as Storage;
    expect(readFloorSelectKept(7n, store)).toBeNull();
    writeFloorSelectKept(7n, { expedition: "1", lastFloor: 2, shownUnlocked: 3 }, store);
    expect(readFloorSelectKept(7n, store)).toEqual({ expedition: "1", lastFloor: 2, shownUnlocked: 3 });
    expect(readFloorSelectKept(8n, store)).toBeNull();
  });
});

describe("expedition difficulty select scene", () => {
  test("shown until the expedition started and its door was seen opening; the outro plays once started", () => {
    expect(floorSelectScene(def, undefined, null)).toEqual({ difficulty: true, outro: false });
    expect(floorSelectScene(def, undefined, "5000000")).toEqual({ difficulty: true, outro: false });
    expect(floorSelectScene(def, status(0), null)).toEqual({ difficulty: true, outro: true });
    // another expedition's door seen: this one's still opens
    expect(floorSelectScene(def, status(0), "4000000")).toEqual({ difficulty: true, outro: true });
    expect(floorSelectScene(def, status(0), "5000000")).toEqual({ difficulty: false, outro: false });
  });

  test("the door seen is kept per account", () => {
    const m = new Map<string, string>();
    const store = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) } as unknown as Storage;
    expect(readOutroSeen("p1", store)).toBeNull();
    writeOutroSeen("p1", def, store);
    expect(readOutroSeen("p1", store)).toBe("5000000");
    expect(readOutroSeen("p2", store)).toBeNull();
  });

  test("the widget's place: its anchored position on a canvas matching the screen's height", () => {
    const w = { position: [530, 298] as const, reference: [1080, 600] as const };
    // 2400×1080: the canvas is 1080 / 600 = 1.8 screen pixels a unit
    const p = difficultyWidgetPoint(w, 2400, 1080);
    expect(p.x).toBeCloseTo((530 * 1.8) / 2400);
    expect(p.y).toBeCloseTo(298 / 600);
  });
});
