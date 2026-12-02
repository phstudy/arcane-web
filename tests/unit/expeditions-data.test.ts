import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import {
  ClubExpeditionBattleStartRequestSchema,
  ClubRole,
  ExpBattleSchema,
  ExpeditionDefinitionSchema,
  ExpeditionFloorLayoutSchema,
  ExpeditionStatusSchema,
  ExpRoomTypes,
  ExpRoomVisibility,
} from "../../src/gen/serverproto_pb";
import { RequestsInFlight } from "../../src/requests-in-flight";
import { RpcFailed } from "../../src/net/connection";
import { StartCancelled } from "../../src/screens/squad-target";
import { ResponseCode } from "../../src/gen/serverproto_pb";
import { StartExpeditionResponseSchema } from "../../src/gen/serverproto_pb";
import {
  startExpedition,
  expeditionEndRequest,
  boardRooms,
  bossStatus,
  canMarkTargets,
  markTap,
  roomMarks,
  canStartExpedition,
  EXPEDITION_CARD,
  expeditionCard,
  expeditionProgress,
  expeditionTarget,
  floorSelectTitle,
  GM_EXPEDITION,
  progressPercent,
  roomTap,
  sortedBattles,
  spentHeroes,
} from "../../src/screens/expeditions-data";
import { boardBounds, cameraPosition, cellCentre, ornamentCells, propPosition, roomFocus } from "../../src/three/expedition-board-world";
import { fakeSession, senderOf } from "../support/fake-session";

// The club expedition's rules, as the original shows its expedition views.
// Times are epoch seconds given by the tests; nothing reads a clock.

const END = 1_700_600_000;
const def = create(ExpeditionDefinitionSchema, {
  endTime: BigInt(END),
  difficultyLevels: [
    { nameKey: "TIER_1", recommendedKey: "REC_1", descriptionKey: "DESC_1", numFloors: 5 },
    { nameKey: "TIER_2", recommendedKey: "", descriptionKey: "DESC_2", numFloors: 5 },
  ],
});
const t = (k: string) => ({ CLUB_EXPEDITION_NAME: "CLUB EXPEDITION", CLOCK_SEPARATOR: ":", TIER_1: "TIER 1", TIER_2: "TIER 2" })[k] ?? k;
const { EMPTY, BATTLE, DEPLOY, CHEST, BOSS } = ExpRoomTypes;
const { LOCKED, UNLOCKED, COMPLETED } = ExpRoomVisibility;
const layout = create(ExpeditionFloorLayoutSchema, {
  floorNum: 0,
  rooms: [
    { x: 0, y: 0, type: EMPTY, visibility: COMPLETED, index: 0 },
    { x: 1, y: 0, type: BATTLE, visibility: UNLOCKED, index: 1 },
    { x: 2, y: 0, type: BATTLE, visibility: LOCKED, index: 2 },
    { x: 0, y: 1, type: DEPLOY, visibility: UNLOCKED, index: 3 },
    { x: 1, y: 1, type: DEPLOY, visibility: COMPLETED, index: 4 },
    { x: 0, y: 2, type: CHEST, visibility: COMPLETED, index: 5 },
    { x: 1, y: 2, type: CHEST, visibility: COMPLETED, index: 6 },
    { x: 3, y: 3, type: BOSS, visibility: LOCKED, index: 7 },
  ],
  chestRoomsWithPendingRewards: [5],
});

describe("the club adventures card", () => {
  test("the expedition shows as in progress, counting down to its end, after the raids", () => {
    expect(expeditionCard(def, true, "icons_club_expeditions/club_expeditions_default")).toEqual({
      raidId: EXPEDITION_CARD,
      nameKey: "CLUB_EXPEDITION_NAME",
      taglineKey: "",
      state: "inProgress",
      bottomKey: null,
      tier: null,
      until: END,
      health: null,
      segments: 0,
      image: "icons_club_expeditions/club_expeditions_default",
    });
  });
  test("outside a club the card asks to join one when no expedition is known", () => {
    expect(expeditionCard(undefined, false, "").bottomKey).toBe("CLUB_EXPEDITION_JOIN_CLUB");
    expect(expeditionCard(undefined, false, "").until).toBeNull();
  });
});

describe("the floor select", () => {
  test("the title names the difficulty once the club started", () => {
    expect(floorSelectTitle(def, undefined, t)).toBe("CLUB EXPEDITION");
    expect(floorSelectTitle(def, create(ExpeditionStatusSchema, { started: true, difficulty: 1 }), t)).toBe("CLUB EXPEDITION: TIER 2");
  });
  test("the progress is the mean of the floors' progress, shown in whole percent cut down", () => {
    expect(expeditionProgress(undefined)).toBe(0);
    const p = expeditionProgress(create(ExpeditionStatusSchema, { floorProgress: [0.1, 0.05, 0, 0, 0] }));
    expect(p).toBeCloseTo(0.03);
    expect(progressPercent(0.0299)).toBe(2);
  });
  test("co-leaders and leaders pick the difficulty; members cannot", () => {
    expect(canStartExpedition(ClubRole.MEMBER_ROLE)).toBe(false);
    expect(canStartExpedition(ClubRole.CO_LEADER_ROLE)).toBe(true);
    expect(canStartExpedition(ClubRole.LEADER_ROLE)).toBe(true);
  });
});

describe("the board", () => {
  test("each room of a known type is a tile, open when unlocked or completed", () => {
    expect(boardRooms(layout).map((r) => `${r.kind}${r.open ? "+" : "-"}`)).toEqual(["empty+", "battle+", "battle-", "deploy+", "deploy+", "chest+", "chest+", "boss-"]);
  });
  test("the boss icons count the beacon chambers still lit", () => {
    expect(bossStatus(layout)).toEqual({ alive: true, lit: 1, total: 2 });
  });
  test("a tap opens an open battle, beacon or boss room, a treasure room whose chest waits, nothing else", () => {
    expect(roomTap(layout, 1, 0).kind).toBe("battle");
    expect(roomTap(layout, 2, 0).kind).toBe("none"); // locked
    expect(roomTap(layout, 0, 1).kind).toBe("deploy");
    expect(roomTap(layout, 1, 1).kind).toBe("none"); // completed
    expect(roomTap(layout, 0, 2).kind).toBe("chest");
    expect(roomTap(layout, 1, 2).kind).toBe("none"); // chest taken
    expect(roomTap(layout, 3, 3).kind).toBe("none");
    expect(roomTap(layout, 9, 9).kind).toBe("none");
  });
  test("a room's cell: size × cell + offset, x mirrored; the camera stands at its offset from the point it looks at, first the layout's centre", () => {
    const d = { tileSize: 1, offset: [0.5, 0, 0.5] as [number, number, number], camera: { offset: [0, 5.25, -3.69] as [number, number, number] } };
    expect(cellCentre(d, 2, 3)).toEqual([-2.5, 0, 3.5]);
    expect(cameraPosition(d as never, [-2.5, 0, 3.5])).toEqual([-2.5, 5.25, 3.5 - 3.69]);
    // the layout's box: a unit box at the origin grown over the cells (the camera first looks at its centre)
    expect(boardBounds(d, [{ x: 0, y: 0 }, { x: 2, y: 3 }])).toEqual({ min: [-2.5, -0.5, -0.5], max: [0.5, 0.5, 3.5] });
    expect(boardBounds(d, [])).toEqual({ min: [-0.5, -0.5, -0.5], max: [0.5, 0.5, 0.5] });
    // back from a room: its cell without the tiles' offset, on the ground
    expect(roomFocus(d, 2, 3)).toEqual([-2, 0, 3]);
  });
  test("ornamental tiles: each cell next to an open or completed room that is not one itself, once (a locked room's cell too)", () => {
    const rooms = [
      { x: 0, y: 0, open: true },
      { x: 1, y: 0, open: true },
      { x: 0, y: 1, open: false },
    ];
    expect(ornamentCells(rooms)).toEqual([
      { x: -1, y: 0 },
      { x: 0, y: -1 },
      { x: 0, y: 1 },
      { x: 2, y: 0 },
      { x: 1, y: -1 },
      { x: 1, y: 1 },
    ]);
    expect(ornamentCells([{ x: 0, y: 0, open: false }])).toEqual([]);
  });
  test("a layout decoration stands on its cell, moved by half of what its size exceeds a room's", () => {
    const d = { tileSize: 1, offset: [0.5, 0, 0.5] as [number, number, number] };
    expect(propPosition(d, { x: -2, y: 0, sizeX: 1, sizeY: 1 })).toEqual([1.5, 0, 0.5]);
    expect(propPosition(d, { x: -1, y: 2, sizeX: 2, sizeY: 2 })).toEqual([-0, 0, 3]);
    expect(propPosition(d, { x: 0, y: -3, sizeX: 2, sizeY: 1 })).toEqual([-1, 0, -2.5]);
  });
});

describe("the battle room", () => {
  test("battles open to join come first, busy ones next, completed ones last, each keeping its index", () => {
    const b = (availableToJoin: boolean, completed: boolean) => create(ExpBattleSchema, { availableToJoin, completed });
    expect(sortedBattles([b(false, true), b(true, false), b(false, false), b(true, false)]).map((x) => x.index)).toEqual([1, 3, 2, 0]);
  });
});

describe("an expedition battle", () => {
  test("the heroes spent today cannot join", () => {
    const s = spentHeroes(create(ExpeditionStatusSchema, { unitStatus: { consumedUnits: [7n, 9n], refreshTime: BigInt(END) } }));
    // spent until the expedition's refresh: the picker's cooldown timer counts to it
    expect([...s.entries()]).toEqual([
      [7n, BigInt(END)],
      [9n, BigInt(END)],
    ]);
  });
  test("the start names the room, the battle and the floor, the squad and no squad save; it costs the room's energy", () => {
    const target = expeditionTarget({ floor: 2, x: 3, y: 4, battleIndex: 1, boss: false, restriction: 0, energy: { itemId: 55, count: 8 } }, undefined);
    expect(target.entryCost).toEqual({ itemId: 55, count: 8 });
    expect(target.save).toEqual({ gameMode: GM_EXPEDITION, slot: 0n });
    expect(target.back).toBe(2);
    const req = target.request({ units: [1n, 2n], spells: [3n], leader: 1n });
    expect(req).toEqual(create(ClubExpeditionBattleStartRequestSchema, { battleIndex: 1, roomX: 3, roomY: 4, floorDepth: 2, units: [1n, 2n], spells: [3n], leaderUnit: 1n, isBoss: false }));
    expect(req.squadSave).toBeUndefined();
  });
});

describe("starting the expedition", () => {
  test("goes out once however often it is asked while it is out (a difficulty select opened again included), and applies the start energy", async () => {
    let calls = 0;
    let answer: (v: unknown) => void = () => {};
    const applied: unknown[] = [];
    const session = fakeSession({
      requests: new RequestsInFlight(),
      conn: { call: () => (calls++, new Promise((r) => (answer = r))) },
      applyPlayer: async (c: unknown) => void applied.push(c),
    });
    const first = startExpedition(session as never, 0);
    expect(await startExpedition(session as never, 1)).toBe("busy");
    answer(create(StartExpeditionResponseSchema, { startEnergy: { items: [{ id: 5n, count: 24n }] } }));
    expect(await first).toBe("started");
    expect(calls).toBe(1);
    expect(applied).toHaveLength(1);
    expect(session.requests.has("expedition start")).toBe(false);
  });
});

describe("an expedition battle's end", () => {
  test("sends the win, the boss flag, the squad's units as the battle left them and whether it was forfeited", () => {
    const req = expeditionEndRequest(false, true, { units: [{ persistentId: 3n, alive: false, health: 0 }, { persistentId: 4n, alive: true, health: 0.5 }], quit: true });
    expect(req).toMatchObject({ win: false, isBoss: true, quit: true });
    expect(req.units.map((u) => [u.persistentId, u.isAlive, u.healthPercent])).toEqual([
      [3n, false, 0],
      [4n, true, 0.5],
    ]);
    expect(expeditionEndRequest(true, false)).toMatchObject({ win: true, isBoss: false, quit: false, units: [] });
  });
});

describe("a battle another member holds", () => {
  test("the start opens no battle: the original's OK dialog, then the board again", async () => {
    let busy = 0;
    const target = expeditionTarget({ floor: 0, x: 1, y: 0, battleIndex: 0, boss: false, restriction: 0, energy: null }, undefined, undefined, () => busy++);
    const session = fakeSession({ loc: { t: (k: string) => k }, conn: { remoteBattleStart: () => Promise.reject(new RpcFailed(ResponseCode.CLUB_EXP_BATTLE_UNAVAILABLE_TO_JOIN_ERROR, "busy")) } });
    const req = target.request({ units: [1n], spells: [], leader: 0n });
    const cancelled = await target.send(session as never, req, senderOf(session)).catch((e: unknown) => e);
    expect(cancelled).toBeInstanceOf(StartCancelled);
    expect((cancelled as StartCancelled).message).toBe("EXP_BATTLE_BUSY_ALERT");
    expect(busy).toBe(0); // the board comes back once the dialog's OK is tapped
    (cancelled as StartCancelled).afterDialog?.();
    expect(busy).toBe(1);
    const other = fakeSession({ ...session, conn: { remoteBattleStart: () => Promise.reject(new RpcFailed(ResponseCode.BAD_REQUEST, "no")) } });
    await expect(target.send(other as never, req, senderOf(other))).rejects.toBeInstanceOf(RpcFailed);
    expect(busy).toBe(1);
  });
});

describe("marked targets", () => {
  test("the leader and co-leaders mark; a room tapped joins or leaves the choice, marked only while open", () => {
    expect([ClubRole.MEMBER_ROLE, ClubRole.CO_LEADER_ROLE, ClubRole.LEADER_ROLE].map(canMarkTargets)).toEqual([false, true, true]);
    const open = { x: 1, y: 2, visibility: ExpRoomVisibility.UNLOCKED };
    const locked = { x: 3, y: 0, visibility: ExpRoomVisibility.LOCKED };
    const a = markTap([], open);
    expect(a).toEqual({ selected: [{ x: 1, y: 2 }], marked: true });
    const b = markTap(a.selected, locked);
    expect(b).toEqual({ selected: [{ x: 1, y: 2 }, { x: 3, y: 0 }], marked: false });
    expect(markTap(b.selected, open)).toEqual({ selected: [{ x: 3, y: 0 }], marked: false });
  });

  test("the tiles' marks for a set: chosen and open", () => {
    const l = create(ExpeditionFloorLayoutSchema, {
      rooms: [
        { x: 0, y: 0, type: ExpRoomTypes.BATTLE, visibility: ExpRoomVisibility.UNLOCKED },
        { x: 1, y: 0, type: ExpRoomTypes.BATTLE, visibility: ExpRoomVisibility.LOCKED },
        { x: 2, y: 0, type: ExpRoomTypes.CHEST, visibility: ExpRoomVisibility.UNLOCKED },
      ],
    });
    expect(roomMarks(l, [{ x: 0, y: 0 }, { x: 1, y: 0 }]).map((m) => m.marked)).toEqual([true, false, false]);
  });
});
