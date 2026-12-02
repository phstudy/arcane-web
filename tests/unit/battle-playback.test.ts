import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { BattleLib_UpdateResultSchema, type BattleLib_UpdateResult } from "../../src/gen/serverproto_pb";
import { Playback } from "../../src/battle/playback";

const at = (clockS: number, tag = 0): BattleLib_UpdateResult => create(BattleLib_UpdateResultSchema, { clockS, deaths: tag ? [tag] : [] });
const clocks = (batches: { results: BattleLib_UpdateResult[] }[]) => batches.flatMap((b) => b.results.map((r) => r.clockS));

describe("Playback", () => {
  test("hands results out when the battle clock reaches them, one turn's frame over its seconds", () => {
    const p = new Playback();
    p.push([at(0), at(0.1), at(1.6), at(3.6)], false);
    expect(clocks(p.advance(0))).toEqual([0]); // the first result starts the clock
    expect(clocks(p.advance(0.1))).toEqual([0.1]);
    expect(clocks(p.advance(1))).toEqual([]);
    expect(clocks(p.advance(0.5))).toEqual([1.6]);
    expect(clocks(p.advance(2))).toEqual([3.6]);
    expect(p.pending).toBe(0);
  });

  test("never runs ahead of the server: an empty queue holds the clock at the last result", () => {
    const p = new Playback();
    p.push([at(5)], false);
    p.advance(0);
    expect(clocks(p.advance(10))).toEqual([]);
    expect(p.clock).toBe(5);
    p.push([at(5.5)], false);
    expect(clocks(p.advance(0.4))).toEqual([]);
    expect(clocks(p.advance(0.1))).toEqual([5.5]);
  });

  test("a result without a clock goes with the one before it", () => {
    const p = new Playback();
    p.push([at(1), at(0, 7), at(2)], false);
    expect(clocks(p.advance(0))).toEqual([1, 0]);
  });

  test("does not speed up on its own however far behind it is (the game's time scale decides)", () => {
    const p = new Playback();
    p.push([at(0), at(10), at(20)], false);
    p.advance(0);
    expect(clocks(p.advance(9.9))).toEqual([]);
    expect(p.clock).toBeCloseTo(9.9);
  });

  test("a catch-up frame replaces whatever was waiting and comes out at once", () => {
    const p = new Playback();
    p.push([at(0), at(5), at(6)], false);
    p.advance(0);
    p.push([at(9)], true);
    const out = p.advance(0);
    expect(out).toEqual([{ results: [at(9)], catchUp: true }]);
    expect(p.clock).toBe(9);
    expect(p.pending).toBe(0);
  });
});
