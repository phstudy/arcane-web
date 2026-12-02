// The content update on changes of screen (content-update.ts): at most every five minutes and not on the way
// into a squad select or a battle against another player, unless forced; the server's status first (maintenance: its
// dialog, the next change forced, nothing else), then the metadata and the served gamedata of its version (read again
// when the version changed or forced, later asks take it); a failure ends in the fatal dialog.
import { describe, expect, test } from "vitest";
import { ContentResult, ContentUpdates, UPDATE_CONTENT_THROTTLE_S, type ContentFailure } from "../../src/content-update";
import { seasonWindows } from "../../src/screens/passport-season";
import { Loc } from "../../src/content/loc";
import { RpcFailed } from "../../src/net/connection";
import { ResponseCode } from "../../src/gen/serverproto_pb";

function setup(
  opts: {
    meta?: () => Promise<{ gamedataVersion: string; bundleVersion: string }>;
    status?: () => Promise<Record<string, unknown> | null>;
    player?: { dayEndTimestamp: bigint; kothPayoutTimestamp: bigint };
    clock?: () => number;
  } = {},
) {
  const jobs: string[] = [];
  const asked: (string | undefined)[] = [];
  let n = 0;
  let now = 1000;
  const shown: { maintenance: string[]; fatal: ContentFailure[] } = { maintenance: [], fatal: [] };
  let metas = 0;
  const session = {
    conn: {
      meta: opts.meta ?? (async () => (metas++, { gamedataVersion: "v1", bundleVersion: "b1" })),
      gamedataDelta: async (version?: string) => (asked.push(version), new Uint8Array([++n])),
    },
    assets: { seasonWindows: async (delta: Uint8Array | null) => [{ id: delta![0]! }] },
    gamedata: async () => ({}),
    loc: new Loc(new Map([["SERVER_MAINTENANCE_TEXT", "Down for {0}."]])),
  } as never;
  const updates = new ContentUpdates(
    session,
    {
      maintenance: (t) => shown.maintenance.push(t),
      fatal: (f) => shown.fatal.push(f),
      now: () => now,
      status: opts.status ?? (async () => ({ UnderMaintenance: false })),
      log: () => {},
      player: () => opts.player,
      clock: opts.clock ?? (() => 1_800_000_000),
      refreshPlayer: async () => void jobs.push("player"),
      kothPayout: async () => void jobs.push("payout"),
    },
    { gamedataVersion: "v1", bundleVersion: "b1" },
  );
  return { session, updates, asked, shown, jobs, metas: () => metas, advance: (s: number) => (now += s) };
}

describe("content update", () => {
  test("an expired season card tapped: the next change of screen fetches the player again, once", async () => {
    const t = setup();
    await t.updates.screenChanged({});
    expect(t.jobs).toEqual([]);
    t.updates.playerNext();
    expect(await t.updates.screenChanged({ keepsContent: true })).toBe(ContentResult.UpToDate);
    expect(t.jobs).toEqual(["player"]);
    expect(t.updates.screenChanged({ keepsContent: true })).toBeNull();
  });

  test("runs on the first change of screen, then at most every five minutes; never on the way into a screen that keeps the content", async () => {
    const t = setup();
    expect(t.updates.screenChanged({ keepsContent: true })).toBeNull();
    expect(t.metas()).toBe(0);
    expect(await t.updates.screenChanged({})).toBe(ContentResult.UpToDate);
    expect(t.metas()).toBe(1);
    t.advance(UPDATE_CONTENT_THROTTLE_S - 1);
    expect(t.updates.screenChanged({})).toBeNull();
    t.advance(1);
    expect(t.updates.screenChanged({ keepsContent: true })).toBeNull();
    await t.updates.screenChanged({});
    expect(t.metas()).toBe(2);
    expect(t.asked).toEqual([]); // the same gamedata version: not read again
  });

  test("forced (a change of language): runs on the next change whatever the screen, reads the served gamedata again; later asks take it", async () => {
    const t = setup({ meta: async () => ({ gamedataVersion: "v2", bundleVersion: "b1" }) });
    expect(await seasonWindows(t.session)).toEqual([{ id: 1 }]);
    await t.updates.screenChanged({});
    expect(t.asked).toEqual([undefined, "v2"]);
    expect(await seasonWindows(t.session)).toEqual([{ id: 2 }]);
    t.updates.forceNext();
    expect(await t.updates.screenChanged({ keepsContent: true })).toBe(ContentResult.NewGamedata);
    expect(t.asked).toEqual([undefined, "v2", "v2"]);
  });

  test("under maintenance: its dialog, nothing fetched, and the next change runs a forced update", async () => {
    let down = true;
    const t = setup({ status: async () => (down ? { UnderMaintenance: true, MaintenanceDuration: "an hour" } : null) });
    await t.updates.screenChanged({});
    expect(t.shown.maintenance).toEqual(["Down for an hour."]);
    expect(t.metas()).toBe(0);
    down = false;
    expect(await t.updates.screenChanged({ keepsContent: true })).toBe(ContentResult.NewGamedata);
    expect(t.metas()).toBe(1);
  });

  test("a failed update ends in the fatal dialog: an update required when the server refuses the client's version", async () => {
    const failing = setup({ meta: async () => Promise.reject(new Error("offline")) });
    expect(await failing.updates.screenChanged({})).toBe(ContentResult.Error);
    expect(failing.shown.fatal).toEqual(["connection"]);
    const old = setup({ meta: async () => Promise.reject(new RpcFailed(ResponseCode.INVALID_CLIENT_VERSION, "old")) });
    expect(await old.updates.screenChanged({})).toBe(ContentResult.Error | ContentResult.InvalidClientVersion);
    expect(old.shown.fatal).toEqual(["clientVersion"]);
  });

  test("a new bundle version is noted", async () => {
    const t = setup({ meta: async () => ({ gamedataVersion: "v1", bundleVersion: "b2" }) });
    expect(await t.updates.screenChanged({})).toBe(ContentResult.NewAssets);
  });
});

describe("the day's jobs on a change of screen", () => {
  const T = 1_800_000_000;
  test("the player's day ended: the player is asked for again, whether the update ran or not (a squad select too)", async () => {
    const t = setup({ player: { dayEndTimestamp: BigInt(T - 1), kothPayoutTimestamp: BigInt(T - 1) }, clock: () => T });
    await t.updates.screenChanged({});
    await t.updates.screenChanged({ keepsContent: true }); // the update not due, the day's jobs still run
    expect(t.jobs).toEqual(["player", "player"]);
  });

  test("the payout time passed (strictly) and the day goes on: the prizes due are asked for", async () => {
    let now = T;
    const t = setup({ player: { dayEndTimestamp: BigInt(T + 3600), kothPayoutTimestamp: BigInt(T) }, clock: () => now });
    await t.updates.screenChanged({}); // the update runs; the payout time is now, not passed
    expect(t.updates.screenChanged({})).toBeNull();
    now = T + 1;
    await t.updates.screenChanged({});
    expect(t.jobs).toEqual(["payout"]);
  });

  test("new gamedata: the player is asked for again", async () => {
    const t = setup({ meta: async () => ({ gamedataVersion: "v2", bundleVersion: "b1" }), player: { dayEndTimestamp: BigInt(T + 3600), kothPayoutTimestamp: BigInt(T + 3600) }, clock: () => T });
    expect(await t.updates.screenChanged({})).toBe(ContentResult.NewGamedata);
    expect(t.jobs).toEqual(["player"]);
  });

  test("no player yet: nothing to do but the update", async () => {
    const t = setup({ clock: () => T });
    await t.updates.screenChanged({});
    expect(t.updates.screenChanged({})).toBeNull();
    expect(t.jobs).toEqual([]);
  });
});
