import { create } from "@bufbuild/protobuf";
import { afterEach, describe, expect, test, vi } from "vitest";
import { Session } from "../../src/app";
import type { Assets } from "../../src/content/assets";
import { Loc } from "../../src/content/loc";
import { PlayerResponseSchema, PlayerSchema } from "../../src/gen/serverproto_pb";
import type { Connection } from "../../src/net/connection";
import { ServerClock, serverNow } from "../../src/net/server-clock";

// Server timestamps are compared with the server's own time (its player response's sync time moved on by the real
// time since), not with the device's clock: a server on a calendar of its own shows the same lists and countdowns.

const DEVICE_S = 1_800_000_000; // the device's clock
const SERVER_S = 1_701_432_000; // the server's (2023-12-01 12:00 UTC)

afterEach(() => vi.useRealTimers());

describe("server clock", () => {
  test("the device's time before any sync; the server's time moved on by the real time since after one; 0 says nothing", () => {
    vi.useFakeTimers({ now: DEVICE_S * 1000 });
    let mono = 5_000;
    const clock = new ServerClock(() => mono);
    expect(clock.now()).toBe(DEVICE_S);
    clock.sync(BigInt(SERVER_S));
    expect(clock.now()).toBe(SERVER_S);
    mono += 90_000;
    expect(clock.now()).toBe(SERVER_S + 90);
    clock.sync(0n);
    expect(clock.now()).toBe(SERVER_S + 90);
    clock.reset();
    expect(clock.now()).toBe(DEVICE_S);
  });

  test("the session syncs it from each player response (the first fetch and a refresh); a new session starts it over", async () => {
    vi.useFakeTimers({ now: DEVICE_S * 1000 });
    let sync = SERVER_S;
    const conn = { close() {}, call: async () => create(PlayerResponseSchema, { player: create(PlayerSchema, {}), syncTime: BigInt(sync) }), onPush: () => () => {} } as unknown as Connection;
    const s = new Session(conn, { close() {} } as unknown as Assets, new Loc(new Map()));
    expect(Math.round(serverNow())).toBe(DEVICE_S);
    await s.player();
    expect(Math.round(serverNow())).toBe(SERVER_S);
    sync = SERVER_S + 3600;
    await s.refresh();
    expect(Math.round(serverNow())).toBe(SERVER_S + 3600);
    new Session(conn, { close() {} } as unknown as Assets, new Loc(new Map()));
    expect(Math.round(serverNow())).toBe(DEVICE_S);
  });
});
