import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { PveBattleEndResponseSchema, ResponseCode } from "../../src/gen/serverproto_pb";
import { EndCancelled, endBattle, RESULT_PENDING, victoryStars } from "../../src/battle/result";
import { RpcFailed } from "../../src/net/connection";

/** fake timers: run() fires the next timer and says how long it waited */
function fakeTimers() {
  const waits: number[] = [];
  let pending: { fn: () => void; ms: number } | null = null;
  return {
    waits,
    timers: { setTimeout: (fn: () => void, ms: number) => ((pending = { fn, ms }), 1), clearTimeout: () => (pending = null) },
    async fire(): Promise<boolean> {
      await new Promise((r) => setImmediate(r));
      const p = pending;
      if (!p) return false;
      pending = null;
      waits.push(p.ms);
      p.fn();
      return true;
    },
  };
}

const pending = () => new RpcFailed(ResponseCode.ERROR, RESULT_PENDING);
const ok = create(PveBattleEndResponseSchema, { updatedProgress: { starLevel: 3n } });

describe("endBattle", () => {
  test("asks again with growing waits while the battle server has not reported", async () => {
    const f = fakeTimers();
    let calls = 0;
    const done = endBattle(async () => {
      calls++;
      if (calls < 4) throw pending();
      return ok;
    }, f.timers);
    while (await f.fire());
    expect(await done).toBe(ok);
    expect(calls).toBe(4);
    expect(f.waits).toEqual([1000, 2000, 4000]);
  });

  test("a lost connection is retried like a pending result", async () => {
    const f = fakeTimers();
    let calls = 0;
    const done = endBattle(async () => {
      if (calls++ === 0) throw new RpcFailed(-1, "connection lost");
      return ok;
    }, f.timers);
    while (await f.fire());
    expect(await done).toBe(ok);
  });

  test("gives up after about two minutes of waiting", async () => {
    const f = fakeTimers();
    let calls = 0;
    const done = endBattle(async () => {
      calls++;
      throw pending();
    }, f.timers);
    const failed = done.catch((e: unknown) => e);
    while (await f.fire());
    const e = await failed;
    expect(e).toBeInstanceOf(RpcFailed);
    expect((e as Error).message).toBe(RESULT_PENDING);
    const waited = f.waits.reduce((a, b) => a + b, 0);
    expect(waited).toBeLessThanOrEqual(120_000);
    expect(waited).toBeGreaterThan(110_000);
    expect(Math.max(...f.waits)).toBe(8000);
    expect(calls).toBe(f.waits.length + 1);
  });

  test("a cancelled end stops retrying: no more calls once the screen is gone", async () => {
    const f = fakeTimers();
    let calls = 0;
    const cancel = { cancelled: false };
    const done = endBattle(
      async () => {
        calls++;
        throw pending();
      },
      f.timers,
      cancel,
    );
    const failed = done.catch((e: unknown) => e);
    await f.fire(); // first retry
    cancel.cancelled = true;
    while (await f.fire());
    expect(await failed).toBeInstanceOf(EndCancelled);
    expect(calls).toBe(2);
  });

  test("any other error fails at once", async () => {
    const f = fakeTimers();
    const done = endBattle(async () => {
      throw new RpcFailed(ResponseCode.ERROR, "unknown battle");
    }, f.timers);
    await expect(done).rejects.toThrow("unknown battle");
    expect(f.waits).toEqual([]);
  });
});

describe("victoryStars", () => {
  const recorded = (starLevel: bigint) => create(PveBattleEndResponseSchema, { updatedProgress: { starLevel } });

  test("a win is at least one star, as the game server records it", () => {
    expect(victoryStars(0, recorded(3n))).toBe(1);
    expect(victoryStars(0, null)).toBe(1);
  });

  test("never more than the game server recorded for the battle (its best, this win included), nor more than 3", () => {
    expect(victoryStars(3, recorded(1n))).toBe(1); // a first clear the battle server reported with one star
    expect(victoryStars(2, recorded(3n))).toBe(2); // an earlier clear had three: this one shows its own two
    expect(victoryStars(5, null)).toBe(3);
  });

  test("no progress in the response (the end was not confirmed): the engine's count", () => {
    expect(victoryStars(2, create(PveBattleEndResponseSchema, {}))).toBe(2);
    expect(victoryStars(2, recorded(0n))).toBe(2);
  });
});
