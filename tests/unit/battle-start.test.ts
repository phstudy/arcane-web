import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { PveBattleStartRequestSchema, PveBattleStartResponseSchema } from "../../src/gen/serverproto_pb";
import type { BattleTicket } from "../../src/net/connection";
import type { PlayerChange } from "../../src/player-change";
import { RequestsInFlight } from "../../src/requests-in-flight";
import { BattleStarter } from "../../src/screens/battle-start";
import type { BattleStart } from "../../src/screens/nav";
import { fakeSession } from "../support/fake-session";
import { LIGHT_SCRIM } from "../../src/server-requests";

// BATTLE starts the battle once: a second tap while the start is under way, or after it started, sends nothing; a
// failed start (no energy, server down) can be tried again.

const ticket: BattleTicket = { battleServer: "b:1", battleId: "B1", playerToken: "t" };
const response = create(PveBattleStartResponseSchema, { playerId: 1n, inventoryDelta: { items: [{ id: 5n, count: -6n }] } });
const req = create(PveBattleStartRequestSchema, { units: [1n, 2n], spells: [50n], leaderUnit: 2n, squadSave: { gameMode: 1, slot: 16n } });

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => ((resolve = res), (reject = rej)));
  return { promise, resolve, reject };
}

function setup(requests = new RequestsInFlight()) {
  const calls: unknown[] = [];
  const pending: ReturnType<typeof deferred<{ response: typeof response; ticket: BattleTicket }>>[] = [];
  const applied: PlayerChange[] = [];
  const started: BattleStart[] = [];
  const starter = new BattleStarter(
    fakeSession({ conn: {}, requests }),
    (r) => {
      calls.push(r);
      const d = deferred<{ response: typeof response; ticket: BattleTicket }>();
      pending.push(d);
      return d.promise;
    },
    async (c) => void applied.push(c),
    (s) => started.push(s),
  );
  return { starter, calls, pending, applied, started };
}

describe("BattleStarter", () => {
  test("a start that lands after its screen is gone opens no battle (the cost is still applied: the server took it)", async () => {
    const { starter, pending, applied, started } = setup();
    const first = starter.start(req, LIGHT_SCRIM);
    starter.cancel();
    pending[0]!.resolve({ response, ticket });
    expect(await first).toBe("cancelled");
    expect(applied).toHaveLength(1);
    expect(started).toEqual([]);
  });

  test("one start for any number of taps; the cost is applied to the player before the battle opens, once", async () => {
    const { starter, calls, pending, applied, started } = setup();
    const first = starter.start(req, LIGHT_SCRIM);
    expect(starter.busy).toBe(true);
    expect(await starter.start(req, LIGHT_SCRIM)).toBe("busy");
    expect(calls).toHaveLength(1);
    pending[0]!.resolve({ response, ticket });
    expect(await first).toBe("started");
    // the cost, and the squad the server saved from the request (campaign.py _save_squad), in one change
    expect(applied).toEqual([{ delta: response.inventoryDelta, squadSave: { gameMode: 1, slot: 16n, units: [1n, 2n], spells: [50n], leader: 2n } }]);
    expect(started).toEqual([{ response, ticket }]);
    expect(await starter.start(req, LIGHT_SCRIM)).toBe("busy"); // started: this screen starts nothing more
    expect(calls).toHaveLength(1);
  });

  test("a failed start is reported and can be tried again", async () => {
    const { starter, calls, pending, started } = setup();
    const first = starter.start(req, LIGHT_SCRIM);
    pending[0]!.reject(new Error("energy"));
    await expect(first).rejects.toThrow("energy");
    expect(starter.busy).toBe(false);
    const again = starter.start(req, LIGHT_SCRIM);
    pending[1]!.resolve({ response, ticket });
    expect(await again).toBe("started");
    expect(calls).toHaveLength(2);
    expect(started).toHaveLength(1);
  });

  test("the start is the session's: a squad select opened again while one is out sends nothing", async () => {
    const requests = new RequestsInFlight();
    const a = setup(requests);
    const b = setup(requests);
    const first = a.starter.start(req, LIGHT_SCRIM);
    expect(await b.starter.start(req, LIGHT_SCRIM)).toBe("busy");
    expect(b.starter.busy).toBe(false); // its BATTLE works again once the other start is done
    a.pending[0]!.resolve({ response, ticket });
    expect(await first).toBe("started");
    expect(b.calls).toEqual([]);
  });
});
