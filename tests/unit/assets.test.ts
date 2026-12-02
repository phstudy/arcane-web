import { describe, expect, test } from "vitest";
import { Assets, Channel, type Timers, type WorkerPort } from "../../src/content/assets";
import { serve, Transfer, type Handlers, type Request } from "../../src/content/rpc";

/** A loopback port: requests go straight to `serve`, replies come back through onmessage. */
function loopback<H extends Handlers>(handlers: H) {
  const transfers: Transferable[][] = [];
  const port: WorkerPort = {
    onmessage: null,
    postMessage(msg, transfer = []) {
      transfers.push(transfer);
      const answer = serve(handlers, { postMessage: (m, t = []) => (transfers.push(t), port.onmessage?.({ data: m } as MessageEvent)) });
      void answer(msg as Request);
    },
  };
  return { assets: new Channel<H>(port), transfers };
}

/** A port that never answers (a worker that hangs or died), with its error events at hand. */
function silent() {
  const posted: Request[] = [];
  const port: WorkerPort & { posted: Request[]; terminated: boolean } = {
    posted,
    terminated: false,
    onmessage: null,
    onerror: null,
    onmessageerror: null,
    postMessage: (m) => void posted.push(m as Request),
    terminate: () => void (port.terminated = true),
  };
  return port;
}

/** Timers run by hand: `fire()` runs the ones due within `ms` from now. */
function manualTimers() {
  let now = 0;
  const due = new Map<number, { at: number; fn: () => void }>();
  let next = 1;
  const timers: Timers = {
    setTimeout: (fn, ms) => (due.set(next, { at: now + ms, fn }), next++),
    clearTimeout: (id) => void due.delete(id as number),
  };
  const advance = (ms: number) => {
    now += ms;
    for (const [id, t] of [...due]) if (t.at <= now) (due.delete(id), t.fn());
  };
  return { timers, advance, pending: () => due.size };
}

describe("Assets channel", () => {
  test("returns results, bigints included, and transfers named buffers", async () => {
    const buf = new ArrayBuffer(4);
    const { assets, transfers } = loopback({
      add: (a: number, b: number) => a + b,
      big: (n: bigint) => n * 2n,
      buf: () => new Transfer({ buf }, [buf]),
    });
    expect(await assets.call("add", [1, 2])).toBe(3);
    expect(await assets.call("big", [5n])).toBe(10n);
    await assets.call("buf", []);
    expect(transfers.some((t) => t.includes(buf))).toBe(true);
    const out = new ArrayBuffer(2);
    await assets.call("add", [1, 1], [out]);
    expect(transfers.some((t) => t.includes(out))).toBe(true);
  });

  test("errors and unknown methods reject", async () => {
    const { assets } = loopback({
      boom: () => {
        throw new Error("bad bundle");
      },
    });
    await expect(assets.call("boom", [])).rejects.toThrow("bad bundle");
    // @ts-expect-error a method the worker does not have
    await expect(assets.call("nope", [])).rejects.toThrow("unknown asset method nope");
  });

  test("concurrent calls are matched to their answers", async () => {
    const { assets } = loopback({ slow: async (n: number) => (await Promise.resolve(), n) });
    expect(await Promise.all([1, 2, 3].map((n) => assets.call("slow", [n])))).toEqual([1, 2, 3]);
  });
});

describe("Assets channel failures", () => {
  test("a worker error rejects every pending call, and later calls, with the error", async () => {
    const port = silent();
    const assets = new Assets(port);
    const a = assets.read("b", 1n);
    const b = assets.named("b", "x");
    port.onerror!({ message: "SyntaxError: bad module" } as ErrorEvent);
    await expect(a).rejects.toThrow("asset worker failed: SyntaxError: bad module");
    await expect(b).rejects.toThrow("asset worker failed: SyntaxError: bad module");
    await expect(assets.read("b", 2n)).rejects.toThrow("asset worker failed");
    expect(port.terminated).toBe(true);
  });

  test("a message the page cannot read rejects the pending calls", async () => {
    const port = silent();
    const assets = new Assets(port);
    const a = assets.read("b", 1n);
    port.onmessageerror!({} as MessageEvent);
    await expect(a).rejects.toThrow(/asset worker failed: .*could not be read/);
  });

  test("a call the worker does not answer in time rejects; a late answer is ignored", async () => {
    const port = silent();
    const { timers, advance, pending } = manualTimers();
    const assets = new Assets(port, { timeoutMs: 1000, timers });
    const slow = assets.read("b", 1n);
    let settled = false;
    void slow.catch(() => (settled = true));
    advance(999);
    await Promise.resolve();
    expect(settled).toBe(false);
    advance(1);
    await expect(slow).rejects.toThrow("asset worker: read did not answer within 1 s");
    port.onmessage!({ data: { id: port.posted[0]!.id, ok: true, result: {} } } as MessageEvent);
    // the channel still works, and an answered call leaves no timer behind
    const fast = assets.read("b", 2n);
    port.onmessage!({ data: { id: port.posted[1]!.id, ok: true, result: { m_Name: "x" } } } as MessageEvent);
    expect(await fast).toEqual({ m_Name: "x" });
    expect(pending()).toBe(0);
  });

  test("call is typed by the worker's handler table", () => {
    const assets = new Assets(silent());
    // @ts-expect-error read takes (bundle, pathId)
    void assets.call("read", ["b"]).catch(() => {});
    // @ts-expect-error no such method
    void assets.call("reed", ["b", 1n]).catch(() => {});
    assets.close();
  });
});
