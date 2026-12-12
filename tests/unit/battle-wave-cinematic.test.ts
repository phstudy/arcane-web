// A wave's cinematics against the battle stream as the battle server sends it: one frame carries the last unit's
// death, the wave's end and the next wave's start with its spawns (the next wave reusing the dead units' ids), ahead
// of the battle clock. Wired as the battle screen wires it: the socket starts the cinematics, the playback hands the
// results out on the battle clock, the state folds them, the cues (gating the screen's cinematic players) let a
// cinematic start once its result is reached, and the focus is picked from the state then.
import { create, fromBinary, toBinary, type MessageInitShape } from "@bufbuild/protobuf";
import { beforeEach, describe, expect, test } from "vitest";
import { BattleLib_BootstrapSchema, BattleLib_PlayerMessageSchema, BattleLib_UpdateResultListSchema, type BattleLib_UpdateResultSchema } from "../../src/gen/serverproto_pb";
import { CinematicCues } from "../../src/battle/cinematic-cues";
import { BOSS_SLOT, FocusType, battleFocus } from "../../src/battle/cinematic-focus";
import { Playback } from "../../src/battle/playback";
import { BattleSocket, type CinematicPlayers } from "../../src/battle/socket";
import { catchUp, createBattleState, reduceAll, type BattleState, type BattleUnit } from "../../src/battle/state";

type Result = MessageInitShape<typeof BattleLib_UpdateResultSchema>;

class FakeSocket {
  static last: FakeSocket | null = null;
  binaryType = "";
  readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: ArrayBuffer | string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  sent: Uint8Array[] = [];
  constructor(public url: string) {
    FakeSocket.last = this;
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  send(d: string | Uint8Array) {
    if (typeof d !== "string") this.sent.push(d);
  }
  close() {
    this.readyState = 3;
  }
  drop() {
    this.readyState = 3;
    this.onerror?.();
    this.onclose?.();
  }
  /** the encounters whose cinematics were acked as done */
  cinematicsDone() {
    return this.sent.map((d) => fromBinary(BattleLib_PlayerMessageSchema, d).cinematicDone?.encounterIndex).filter((e) => e !== undefined);
  }
  frame(...results: Result[]) {
    const bytes = toBinary(BattleLib_UpdateResultListSchema, create(BattleLib_UpdateResultListSchema, { results }));
    this.onmessage?.({ data: bytes.slice().buffer });
  }
}

/** timers the test fires by hand (the reconnect's retry) */
function manualTimers() {
  const due: (() => void)[] = [];
  return {
    timers: { setTimeout: (fn: () => void) => due.push(fn), clearTimeout: () => {} },
    fire: () => due.splice(0).forEach((fn) => fn()),
  };
}
const ME = 1;

/** wave 1: three minions; wave 2: its boss (boss slot) and a minion; my squad of two; names by bootstrap id */
const NAMES = new Map([
  [6, "Minion A"],
  [7, "Minion B"],
  [8, "Minion C"],
  [9, "The Boss"],
  [10, "Boss Guard"],
  [1, "My Leader"],
  [2, "My Second"],
  [11, "Guest Ally"],
]);
const bootstrap = create(BattleLib_BootstrapSchema, {
  players: [
    { playerId: ME, teamId: 0, isHuman: true, squads: [{ units: [{ bootstrapUniqueId: 1, definitionId: 10n }, { bootstrapUniqueId: 2, definitionId: 39n }] }] },
    {
      playerId: 0,
      teamId: 1,
      squads: [
        { units: [6, 7, 8].map((b) => ({ bootstrapUniqueId: b, definitionId: 135n })) },
        { units: [{ bootstrapUniqueId: 9, definitionId: 50n, unitSlotType: BOSS_SLOT }, { bootstrapUniqueId: 10, definitionId: 77n }] },
      ],
    },
    { playerId: 2, teamId: 0, squads: [{ units: [{ bootstrapUniqueId: 11, definitionId: 90n }] }] },
  ],
});
const byBootstrap = new Map(bootstrap.players.flatMap((p) => p.squads.flatMap((s) => s.units.map((u) => [u.bootstrapUniqueId, u] as const))));
const of = (u: BattleUnit) => byBootstrap.get(u.bootstrapId);

const spawn = (unitId: number, b: number, teamId: number, playerId: number) => ({ unitId, bootstrapUniqueId: b, teamId, playerId, unitContentId: byBootstrap.get(b)!.definitionId, maxHp: 100 });
const WAVE1 = [spawn(0, 6, 1, 0), spawn(1, 7, 1, 0), spawn(2, 8, 1, 0), spawn(3, 1, 0, ME), spawn(4, 2, 0, ME), spawn(5, 11, 0, 2)];

/** the battle screen's wiring, with the cinematic players given */
function battle(players: (state: () => BattleState) => CinematicPlayers) {
  let state = createBattleState({ playerId: ME, bootstrap });
  const playback = new Playback();
  const cues = new CinematicCues();
  const clock = manualTimers();
  const socket = BattleSocket.connect({ battleServer: "battle.test:1", battleId: "b", playerToken: "t" }, ME, { WebSocket: FakeSocket as unknown as typeof WebSocket, timers: clock.timers });
  const ws = FakeSocket.last!;
  ws.open();
  socket.setCinematics(cues.gate(players(() => state)));
  socket.onResults((results, isCatchUp) => playback.push(results, isCatchUp));
  return {
    ws,
    /** the connection drops and comes back: the next socket */
    reconnect() {
      FakeSocket.last!.drop();
      clock.fire();
      FakeSocket.last!.open();
      return FakeSocket.last!;
    },
    state: () => state,
    /** lets the battle clock run `seconds` in frames of 0.1 s, settling what the cinematics await after each */
    async run(seconds: number) {
      for (let t = 0; t < seconds - 1e-9; t += 0.1) {
        for (const b of playback.advance(0.1)) {
          state = b.catchUp ? catchUp(state, b.results) : reduceAll(state, b.results);
          cues.passed(b.results, b.catchUp);
        }
        for (let i = 0; i < 5; i++) await Promise.resolve();
      }
    },
  };
}

/** the name a wave's cinematic of focus type `type` shows (what the boss cinematic titles), as it starts */
function bossCinematicNames(type: number, priority: string[] = []) {
  const shown: { encounter: number; clock: number; name: string | null }[] = [];
  const b = battle((state) => ({
    encounter: async (e) => {
      const s = state();
      const focus = battleFocus(s.units.values(), of, type, priority, { team: s.team, player: ME });
      shown.push({ encounter: e, clock: s.clock, name: focus ? NAMES.get(focus.bootstrapId)! : null });
    },
  }));
  return { ...b, shown };
}

const killWave1Frame = (wave2: ReturnType<typeof spawn>[]): Result[] => [
  { clockS: 4.55, deaths: [0] },
  { clockS: 11.53, deaths: [1] },
  { clockS: 11.57, deaths: [2] },
  { clockS: 13.37, encountersEnded: [0] },
  { clockS: 14.17, encountersStarted: [1], spawns: wave2 },
];

beforeEach(() => {
  FakeSocket.last = null;
});

describe("a wave's cinematic names the new wave's unit, never the one that just fell", () => {
  test("the boss wave's cinematic is about its boss, once the battle reaches the wave's start (ids of the dead reused)", async () => {
    const b = bossCinematicNames(FocusType.Boss);
    b.ws.frame({ clockS: 0, encountersStarted: [0], spawns: WAVE1 });
    await b.run(1);
    // the server sends the rest of the wave and the next wave's start in one frame, the clock well behind it
    b.ws.frame(...killWave1Frame([spawn(0, 9, 1, 0), spawn(1, 10, 1, 0)]));
    await b.run(20);
    expect(b.shown.map((s) => s.name)).toEqual(["Minion A", "The Boss"]);
    expect(b.shown[1]!.clock).toBeCloseTo(14.17);
  });

  test("the focus never is a dead unit of an earlier wave, whatever the focus type", async () => {
    const wave2 = [spawn(8, 10, 1, 0), spawn(9, 9, 1, 0)]; // new ids: the dead wave stays in the state
    // no boss slot in the wave: the first enemy of the new wave
    const noBoss = bossCinematicNames(FocusType.Boss);
    noBoss.ws.frame({ clockS: 0, encountersStarted: [0], spawns: WAVE1 });
    noBoss.ws.frame(...killWave1Frame([spawn(8, 10, 1, 0)]));
    await noBoss.run(20);
    expect(noBoss.shown.at(-1)?.name).toBe("Boss Guard");
    // by definition id: the earlier wave's (dead) minions rank first in the list
    const byDef = bossCinematicNames(FocusType.EnemyFromDefId, ["135", "50"]);
    byDef.ws.frame({ clockS: 0, encountersStarted: [0], spawns: WAVE1 });
    byDef.ws.frame(...killWave1Frame(wave2));
    await byDef.run(20);
    expect(byDef.shown.at(-1)?.name).toBe("The Boss");
    // a computer ally that died is not the one to protect
    const ally = bossCinematicNames(FocusType.CpuAlly);
    ally.ws.frame({ clockS: 0, encountersStarted: [0], spawns: WAVE1 });
    ally.ws.frame({ clockS: 3, deaths: [5] }, ...killWave1Frame(wave2));
    await ally.run(20);
    expect(ally.shown.at(-1)?.name).toBe("My Leader");
  });

  test("an event's and an exit cinematic start when the battle reaches them, not when their frame comes", async () => {
    const started: [string, number][] = [];
    const b = battle((state) => ({
      event: async (i) => {
        started.push([`event ${i}`, state().clock]);
      },
      exit: async (e) => {
        started.push([`exit ${e}`, state().clock]);
      },
    }));
    b.ws.frame({ clockS: 0, encountersStarted: [0], spawns: WAVE1 }, { clockS: 6, eventCinematicStart: { eventIndex: 2 } }, { clockS: 9, deaths: [0, 1, 2], startEncounterExitCinematic: { encounterIndex: 0 } });
    await b.run(0.5);
    expect(started).toEqual([]);
    await b.run(10);
    expect(started).toEqual([
      ["event 2", 6],
      ["exit 0", 9],
    ]);
  });

  test("a reconnect before the battle reached the boss wave: its catch-up lets the cinematic go, about the boss, and acks it", async () => {
    const b = bossCinematicNames(FocusType.Boss);
    b.ws.frame({ clockS: 0, encountersStarted: [0], spawns: WAVE1 });
    await b.run(1);
    b.ws.frame(...killWave1Frame([spawn(0, 9, 1, 0), spawn(1, 10, 1, 0)]));
    await b.run(0.5);
    expect(b.shown).toHaveLength(1);
    const second = b.reconnect();
    second.frame({ clockS: 14.5 }); // a broadcast tick before the server says all are ready: the catch-up replaces it
    second.onmessage?.({ data: "rc:3" });
    // the catch-up: the battle as it stands, wave 2 under way
    second.frame({ clockS: 0, encountersStarted: [0], spawns: WAVE1 }, ...killWave1Frame([spawn(0, 9, 1, 0), spawn(1, 10, 1, 0)]));
    await b.run(0.2);
    expect(b.shown.map((s) => s.name)).toEqual(["Minion A", "The Boss"]);
    expect(second.cinematicsDone()).toEqual([1]);
  });

  test("the battle leaving lets every waiting cinematic go", async () => {
    const cues = new CinematicCues();
    const done: string[] = [];
    void cues.until("encounter", 1).then(() => done.push("encounter 1"));
    void cues.until("exit", 1).then(() => done.push("exit 1"));
    cues.passed([], false);
    await Promise.resolve();
    expect(done).toEqual([]);
    cues.passed([], true); // the catch-up stands for the battle so far
    await Promise.resolve();
    expect(done).toEqual(["encounter 1", "exit 1"]);
    const gone = new CinematicCues();
    void gone.until("event", 0).then(() => done.push("event 0"));
    gone.release();
    await Promise.resolve();
    expect(done).toContain("event 0");
    await gone.until("encounter", 5); // after the battle left, nothing waits
  });
});
