import { describe, expect, test } from "vitest";
import { bakeInBackground, type BakeDone } from "../../src/content/bake/background";

/** a worker stand-in: answers each job when told (`finish`), records what it was sent */
class FakeWorker {
  static all: FakeWorker[] = [];
  jobs: string[] = [];
  terminated = false;
  onmessage: ((ev: MessageEvent<BakeDone>) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor() {
    FakeWorker.all.push(this);
  }
  postMessage(job: string) {
    this.jobs.push(job);
  }
  finish() {
    this.onmessage?.({ data: { done: this.jobs.at(-1)! } } as MessageEvent<BakeDone>);
  }
  terminate() {
    this.terminated = true;
  }
}

const settle = () => new Promise((r) => setTimeout(r, 0));

describe("background baking", () => {
  test("hands every bundle to one of its workers, a new one as each finishes, and ends them when all are done", async () => {
    FakeWorker.all = [];
    const bake = bakeInBackground({ todo: async () => ["", "a", "b", "c"], worker: () => new FakeWorker() as unknown as Worker }, 2, "t-bake-1");
    await settle();
    const [w1, w2] = FakeWorker.all;
    expect(FakeWorker.all).toHaveLength(2);
    expect([w1!.jobs, w2!.jobs]).toEqual([[""], ["a"]]);
    w1!.finish();
    w2!.finish();
    w1!.finish();
    expect([...w1!.jobs, ...w2!.jobs].sort()).toEqual(["", "a", "b", "c"]);
    w2!.finish();
    expect(FakeWorker.all.every((w) => w.terminated)).toBe(true);
    bake.stop();
  });

  test("a set with nothing to bake (a web pack) starts no worker; one tab bakes at a time", async () => {
    FakeWorker.all = [];
    bakeInBackground({ todo: async () => null, worker: () => new FakeWorker() as unknown as Worker }, 2, "t-bake-2");
    await settle();
    expect(FakeWorker.all).toHaveLength(0);
    const first = bakeInBackground({ todo: async () => ["a", "b"], worker: () => new FakeWorker() as unknown as Worker }, 1, "t-bake-3");
    await settle();
    bakeInBackground({ todo: async () => ["a", "b"], worker: () => new FakeWorker() as unknown as Worker }, 1, "t-bake-3");
    await settle();
    expect(FakeWorker.all).toHaveLength(1); // the second waits for nothing: the lock is taken
    first.stop();
    expect(FakeWorker.all[0]!.terminated).toBe(true);
  });
});
