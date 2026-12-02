import { create, fromBinary, toBinary, type MessageInitShape } from "@bufbuild/protobuf";
import { beforeEach, describe, expect, test } from "vitest";
import {
  BattleLib_PlayerMessageSchema,
  BattleLib_UpdateResultListSchema,
  type BattleLib_UpdateResultSchema,
  type BattleLib_PlayerMessage,
  type BattleLib_UpdateResult,
} from "../../src/gen/serverproto_pb";
import { ABANDON_MS, BattleSocket, type BattleSocketStatus } from "../../src/battle/socket";

class FakeSocket {
  static instances: FakeSocket[] = [];
  binaryType = "";
  readyState = 0;
  sent: (string | Uint8Array)[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: ArrayBuffer | string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public url: string) {
    FakeSocket.instances.push(this);
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  send(d: string | Uint8Array) {
    this.sent.push(d);
  }
  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.onclose?.();
  }
  /** the server dropped the connection */
  drop() {
    this.readyState = 3;
    this.onerror?.();
    this.onclose?.();
  }
  text(t: string) {
    this.onmessage?.({ data: t });
  }
  results(...results: MessageInitShape<typeof BattleLib_UpdateResultSchema>[]) {
    const bytes = toBinary(BattleLib_UpdateResultListSchema, create(BattleLib_UpdateResultListSchema, { results }));
    this.onmessage?.({ data: bytes.slice().buffer });
  }
  texts() {
    return this.sent.filter((d): d is string => typeof d === "string");
  }
  messages(): BattleLib_PlayerMessage[] {
    return this.sent.filter((d): d is Uint8Array => typeof d !== "string").map((d) => fromBinary(BattleLib_PlayerMessageSchema, d));
  }
}

function manualTimers() {
  let now = 0;
  const due = new Map<number, { at: number; fn: () => void }>();
  let next = 1;
  return {
    timers: {
      setTimeout: (fn: () => void, ms: number) => (due.set(next, { at: now + ms, fn }), next++),
      clearTimeout: (id: unknown) => void due.delete(id as number),
    },
    advance(ms: number) {
      const end = now + ms;
      for (;;) {
        const [id, t] = [...due].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0] ?? [];
        if (id === undefined || !t) break;
        now = t.at;
        due.delete(id);
        t.fn();
      }
      now = end;
    },
    pending: () => due.size,
  };
}

const ticket = { battleServer: "battle.test:18581", battleId: "b 1", playerToken: "tok&en" };

function setup(speed?: number) {
  const clock = manualTimers();
  const socket = BattleSocket.connect(ticket, 1, { WebSocket: FakeSocket as unknown as typeof WebSocket, timers: clock.timers, speed });
  const frames: { results: BattleLib_UpdateResult[]; catchUp: boolean }[] = [];
  const controls: { code: number; data: string[] }[] = [];
  const statuses: BattleSocketStatus[] = [];
  socket.onResults((results, catchUp) => frames.push({ results, catchUp }));
  socket.onControl((c) => controls.push(c));
  socket.onStatus((s) => statuses.push(s));
  return { socket, clock, frames, controls, statuses, ws: () => FakeSocket.instances.at(-1)! };
}

beforeEach(() => {
  FakeSocket.instances = [];
});

describe("BattleSocket", () => {
  test("opens the ticket's socket and says it is ready, with its speed", () => {
    const { ws, statuses } = setup(2);
    expect(ws().url).toBe("ws://battle.test:18581/?battle_id=b%201&player_token=tok%26en");
    expect(ws().binaryType).toBe("arraybuffer");
    ws().open();
    expect(ws().texts()).toEqual(["rc:1", "rc:5:1:2:0"]);
    expect(statuses).toEqual(["open"]);
  });

  test("a :443 battle server is reached over wss", () => {
    BattleSocket.connect({ ...ticket, battleServer: "battle.test:443" }, 1, { WebSocket: FakeSocket as unknown as typeof WebSocket, timers: manualTimers().timers });
    expect(FakeSocket.instances[0]!.url.startsWith("wss://battle.test:443/?")).toBe(true);
  });

  test("hands over update frames and control messages", () => {
    const { ws, frames, controls } = setup();
    ws().open();
    ws().text("rc:3");
    ws().text("rc:5:1:4:0");
    ws().text("hello");
    ws().results({ clockS: 1 }, { clockS: 2 });
    expect(controls).toEqual([
      { code: 3, data: [] },
      { code: 5, data: ["1", "4", "0"] },
    ]);
    expect(frames).toHaveLength(1);
    expect(frames[0]!.catchUp).toBe(false);
    expect(frames[0]!.results.map((r) => r.clockS)).toEqual([1, 2]);
  });

  test("sends player messages and speed changes", () => {
    const { socket, ws } = setup();
    expect(socket.send({ autoBattle: { enabled: true } })).toBe(false); // not open yet
    ws().open();
    expect(socket.send({ casts: [{ sourceType: 1, sourceId: 3, abilityId: 2, targetUnit: 0 }] })).toBe(true);
    socket.setSpeed(4);
    expect(ws().messages()[0]!.casts[0]).toMatchObject({ sourceType: 1, sourceId: 3, abilityId: 2 });
    expect(ws().texts().at(-1)).toBe("rc:5:1:4:0");
    socket.forfeit();
    expect(ws().texts().at(-1)).toBe("rc:7");
    socket.emote(5224180711975264n);
    expect(ws().texts().at(-1)).toBe("rc:4:1:5224180711975264");
  });

  test("acks each encounter's cinematic and transition once, and each event cinematic once", () => {
    const { ws } = setup();
    ws().open();
    ws().results({ encountersStarted: [0] }, { encountersStarted: [0] });
    ws().results({ eventCinematicStart: { eventIndex: 2 } }, { eventCinematicStart: { eventIndex: 2 } }, { encountersStarted: [1] });
    expect(ws().messages().map((m) => [m.cinematicDone?.encounterIndex, m.encounterTransitionDone?.encounterIndex, m.eventCinematicDone?.eventIndex])).toEqual([
      [0, undefined, undefined],
      [undefined, 0, undefined],
      [undefined, undefined, 2],
      [1, undefined, undefined],
      [undefined, 1, undefined],
    ]);
  });

  test("with a cinematics player: an encounter's cinematic is acked once its cinematics are done", async () => {
    const { ws, socket: connected } = setup();
    const socket = ws;
    let done: () => void = () => {};
    const played: number[] = [];
    ws().open();
    connected.setCinematics({
      encounter: (e) => {
        played.push(e);
        return new Promise<void>((r) => (done = r));
      },
    });
    socket().results({ encountersStarted: [0] });
    expect(played).toEqual([0]);
    expect(socket().messages().map((m) => [m.cinematicDone?.encounterIndex, m.encounterTransitionDone?.encounterIndex])).toEqual([[undefined, 0]]);
    done();
    await Promise.resolve();
    await Promise.resolve();
    expect(socket().messages().map((m) => [m.cinematicDone?.encounterIndex, m.encounterTransitionDone?.encounterIndex])).toEqual([
      [undefined, 0],
      [0, undefined],
    ]);
  });

  test("with cinematic players: an event's and an exit's cinematics are acked when they end", async () => {
    const { ws, socket: connected } = setup();
    const ends: (() => void)[] = [];
    const wait = () => new Promise<void>((r) => ends.push(r));
    ws().open();
    connected.setCinematics({ event: wait, exit: wait });
    ws().results({ eventCinematicStart: { eventIndex: 2 } }, { startEncounterExitCinematic: { encounterIndex: 1 } });
    expect(ws().messages()).toEqual([]);
    ends.forEach((f) => f());
    for (let i = 0; i < 4; i++) await Promise.resolve();
    expect(ws().messages().map((m) => [m.eventCinematicDone?.eventIndex, m.encounterEndCinematicDone?.encounterIndex])).toEqual([
      [2, undefined],
      [undefined, 1],
    ]);
  });

  test("reconnects with the same ticket after a drop; the first frame then is a catch-up and acks are not repeated", () => {
    const { ws, clock, frames, statuses } = setup();
    const first = ws();
    first.open();
    first.results({ encountersStarted: [0] });
    first.drop();
    expect(statuses.at(-1)).toBe("reconnecting");
    clock.advance(1000);
    const second = ws();
    expect(second).not.toBe(first);
    expect(second.url).toBe(first.url);
    second.open();
    expect(second.texts()).toEqual(["rc:1", "rc:5:1:1:0"]);
    second.results({ clockS: 8 }); // a broadcast tick before rc:3: the catch-up replaces it
    second.text("rc:3");
    second.results({ encountersStarted: [0], clockS: 9 });
    second.results({ clockS: 10 });
    expect(frames.map((f) => f.catchUp)).toEqual([false, true, false]);
    expect(second.messages()).toEqual([]);
    // the old socket's late events are ignored
    first.results({ clockS: 99 });
    expect(frames).toHaveLength(3);
  });

  test("recover() drops a live connection and reconnects with a catch-up, as after a drop", () => {
    const { ws, clock, frames, statuses, socket } = setup();
    const first = ws();
    first.open();
    socket.recover();
    expect(first.readyState).toBe(3);
    expect(statuses.at(-1)).toBe("reconnecting");
    clock.advance(1000);
    const second = ws();
    expect(second).not.toBe(first);
    second.open();
    second.text("rc:3");
    second.results({ clockS: 9 });
    expect(frames.map((f) => f.catchUp)).toEqual([true]);
    // a closed battle does not come back
    socket.close();
    socket.recover();
    clock.advance(60_000);
    expect(FakeSocket.instances).toHaveLength(2);
  });

  test("keeps trying with growing delays, and gives up when the server would have forfeited the battle", () => {
    const { ws, clock, statuses } = setup();
    ws().open();
    ws().drop();
    let attempts = 0;
    for (let t = 0; t < ABANDON_MS + 60_000; t += 500) {
      clock.advance(500);
      if (FakeSocket.instances.length > attempts + 1) {
        attempts++;
        ws().drop(); // never opens
      }
    }
    expect(attempts).toBeGreaterThan(3);
    expect(attempts).toBeLessThan(40);
    expect(statuses.at(-1)).toBe("lost");
    expect(clock.pending()).toBe(0);
  });

  test("a socket that comes back resets the backoff", () => {
    const { ws, clock, statuses } = setup();
    ws().open();
    ws().drop();
    clock.advance(1000);
    ws().open();
    ws().results({ clockS: 1 });
    expect(statuses.at(-1)).toBe("open");
    ws().drop();
    clock.advance(1000);
    expect(FakeSocket.instances).toHaveLength(3);
  });

  test("no reconnect after the battle ended, after close(), or after the server's failure", () => {
    const a = setup();
    a.ws().open();
    a.ws().results({ battleEnded: { winningTeam: 0 } });
    a.ws().drop();
    a.clock.advance(60_000);
    expect(FakeSocket.instances).toHaveLength(1);
    expect(a.statuses.at(-1)).toBe("closed");

    FakeSocket.instances = [];
    const b = setup();
    b.ws().open();
    b.socket.close();
    b.clock.advance(60_000);
    expect(FakeSocket.instances).toHaveLength(1);
    expect(b.ws().readyState).toBe(3);
    expect(b.statuses.at(-1)).toBe("closed");

    FakeSocket.instances = [];
    const c = setup();
    c.ws().open();
    c.ws().text("rc:6");
    c.ws().drop();
    c.clock.advance(60_000);
    expect(FakeSocket.instances).toHaveLength(1);
    expect(c.statuses.at(-1)).toBe("failed");
  });
});
