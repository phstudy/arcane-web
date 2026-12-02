// Expedition board tiles opening and completing: which rooms changed since the floor last showed, how long a changed
// tile waits (spreading from a completed room), what the browser keeps of the seen rooms, how long an effect plays.
import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { ExpeditionFloorLayoutSchema, ExpRoomTypes, ExpRoomVisibility } from "../../src/gen/serverproto_pb";
import { boardRooms, revealDelay, roomChanges, seenOf, spreadDistance } from "../../src/screens/expeditions-data";
import { readSeenRooms, writeSeenRooms } from "../../src/screens/expedition-seen-rooms";
import { effectSeconds } from "../../src/three/expedition-board-world";

const V = ExpRoomVisibility;
const layout = (vis: ExpRoomVisibility[]) => create(ExpeditionFloorLayoutSchema, { rooms: vis.map((visibility, x) => ({ x, y: 0, type: ExpRoomTypes.BATTLE, visibility })) });

/** an in-memory Storage */
function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return { get length() { return m.size; }, clear: () => m.clear(), getItem: (k) => m.get(k) ?? null, key: (i) => [...m.keys()][i] ?? null, removeItem: (k) => void m.delete(k), setItem: (k, v) => void m.set(k, v) };
}

describe("tile changes", () => {
  test("a floor never seen opens every open room; later only the rooms newly open or completed", () => {
    const first = layout([V.LOCKED, V.UNLOCKED, V.COMPLETED]);
    expect(roomChanges(new Map(), first)).toEqual([
      { x: 1, y: 0, completed: false },
      { x: 2, y: 0, completed: true },
    ]);
    const next = layout([V.UNLOCKED, V.COMPLETED, V.COMPLETED]);
    expect(roomChanges(seenOf(first), next)).toEqual([
      { x: 0, y: 0, completed: false },
      { x: 1, y: 0, completed: true },
    ]);
    expect(roomChanges(seenOf(next), next)).toEqual([]);
  });

  test("a changed room keeps its faded model until it plays; a completed room says so", () => {
    const rooms = boardRooms(layout([V.UNLOCKED, V.COMPLETED]), [{ x: 1, y: 0, completed: true }]);
    expect(rooms.map((r) => [r.pending ?? false, r.completed ?? false])).toEqual([
      [false, false],
      [true, true],
    ]);
  });

  test("the wait: half a second, then a quarter of the distance from where it spreads and a random 0..0.5", () => {
    expect(revealDelay(0, 0)).toBe(0.5);
    expect(revealDelay(0, 1)).toBe(0.625);
    expect(revealDelay(2, 0)).toBe(1);
    const board = { tileSize: 1, offset: [0.5, 0, 0.5] };
    expect(spreadDistance(board, { x: 3, y: 4 })).toBe(0);
    // from a completed room's cell corner (x, 0, y) to the tile's centre
    expect(spreadDistance(board, { x: 3, y: 4 }, { x: 3, y: 4 })).toBeCloseTo(Math.SQRT1_2);
    expect(spreadDistance(board, { x: 0, y: 0 }, { x: 3, y: 4 })).toBeCloseTo(Math.hypot(2.5, 3.5));
  });

  test("the seen rooms are kept per account and floor, for one expedition", () => {
    const store = memoryStorage();
    const seen = seenOf(layout([V.UNLOCKED, V.COMPLETED]));
    writeSeenRooms("p1", "100", 0, seen, store);
    writeSeenRooms("p1", "100", 1, new Map([["5,5", V.LOCKED]]), store);
    expect(readSeenRooms("p1", "100", 0, store)).toEqual(seen);
    expect(readSeenRooms("p1", "100", 1, store).get("5,5")).toBe(V.LOCKED);
    expect(readSeenRooms("p2", "100", 0, store).size).toBe(0);
    // another expedition: nothing seen, and its board forgets the old one's floors
    expect(readSeenRooms("p1", "200", 0, store).size).toBe(0);
    writeSeenRooms("p1", "200", 0, seen, store);
    expect(readSeenRooms("p1", "100", 1, store).size).toBe(0);
    store.setItem("arcane.expeditionSeenRooms.p1", "{not json");
    expect(readSeenRooms("p1", "200", 0, store).size).toBe(0);
  });

  test("an effect plays for its longest system's delay, duration and particle life", () => {
    expect(effectSeconds({ particles: [{ delay: 0.2, duration: 1, lifetime: [0.5, 2] } as never, { delay: 0, duration: 3, lifetime: [0.1, 0.1] } as never] })).toBeCloseTo(3.2);
    expect(effectSeconds({ particles: [] })).toBe(0);
  });
});
