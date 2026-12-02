import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { PlayerRequestSchema, PlayerResponseSchema } from "../../src/gen/serverproto_pb";
import type { Session } from "../../src/app";
import { RequestsInFlight } from "../../src/requests-in-flight";
import { bindConnection, LIGHT_SCRIM, LIGHT_SCRIM_AT_ONCE, NO_SCRIM, read, sendEach, sendOnce, type Caller, type RequestScrim } from "../../src/server-requests";
import { fakeSession } from "../support/fake-session";

function owner() {
  const sent: string[] = [];
  const answers: ((v: unknown) => void)[] = [];
  const conn: Caller = { call: (rpc) => (sent.push(rpc), new Promise((r) => answers.push(r as never))) };
  return { sent, answers, o: fakeSession({ conn, requests: new RequestsInFlight() }) };
}

describe("sendOnce", () => {
  test("one request per key: a second send while the first is out sends nothing and is busy; the key is out until the work is done", async () => {
    const { o, sent, answers } = owner();
    const first = sendOnce(o, "k", LIGHT_SCRIM, async (send) => {
      await send.call("buy", create(PlayerRequestSchema, {}), PlayerResponseSchema);
      return "done";
    });
    expect(o.requests.has("k")).toBe(true);
    expect(await sendOnce(o, "k", LIGHT_SCRIM, (send) => send.call("buy", create(PlayerRequestSchema, {}), PlayerResponseSchema))).toBe("busy");
    expect(await sendOnce(o, "other", LIGHT_SCRIM, async () => "free")).toBe("free"); // another key is not held up
    answers[0]!({});
    expect(await first).toBe("done");
    expect(sent).toEqual(["buy"]);
    expect(o.requests.has("k")).toBe(false);
  });

  test("a failed send rejects and frees its key", async () => {
    const { o } = owner();
    await expect(sendOnce(o, "k", LIGHT_SCRIM, async () => Promise.reject(new Error("BAD_REQUEST")))).rejects.toThrow("BAD_REQUEST");
    expect(o.requests.has("k")).toBe(false);
  });
});

describe("read", () => {
  test("sends a read-only RPC as is, again whenever asked", () => {
    const { o, sent } = owner();
    void read(o, "player", create(PlayerRequestSchema, {}), PlayerResponseSchema, NO_SCRIM);
    void read(o, "player", create(PlayerRequestSchema, {}), PlayerResponseSchema, NO_SCRIM);
    expect(sent).toEqual(["player", "player"]);
    // @ts-expect-error a request that changes the player is not a read: it goes through sendOnce
    void read(o, "buy_store_item", create(PlayerRequestSchema, {}), PlayerResponseSchema, NO_SCRIM);
  });
});

describe("sendEach", () => {
  test("a repeatable request (a chat message) goes out each time, also while one is out", () => {
    const { o, sent } = owner();
    void sendEach(o, "send_message", create(PlayerRequestSchema, {}), PlayerResponseSchema, NO_SCRIM);
    void sendEach(o, "send_message", create(PlayerRequestSchema, {}), PlayerResponseSchema, NO_SCRIM);
    expect(sent).toEqual(["send_message", "send_message"]);
    // @ts-expect-error a request that changes the player is not repeatable
    void sendEach(o, "buy_store_item", create(PlayerRequestSchema, {}), PlayerResponseSchema, NO_SCRIM);
  });

  test("a session's own conn offers no call: a screen cannot send around read / sendOnce", () => {
    const aliased = (session: Session) => {
      const c = session.conn;
      // @ts-expect-error no call on the session's connection (alias it or not)
      return c.call("start_raid", create(PlayerRequestSchema, {}), PlayerResponseSchema);
    };
    expect(typeof aliased).toBe("function");
  });

  test("a session without a bound connection sends nothing (the session's own conn has no call)", () => {
    expect(() => read({ conn: { call: () => Promise.resolve({}) } }, "player", create(PlayerRequestSchema, {}), PlayerResponseSchema, NO_SCRIM)).toThrow("no connection bound");
  });
});

describe("request scrims", () => {
  function withScrims() {
    const shown: string[] = [];
    const { o, answers } = owner();
    bindConnection(o, o.conn as never, {
      request: (options) => {
        shown.push(`show ${JSON.stringify(options)}`);
        return () => shown.push("end");
      },
    });
    return { o, answers, shown };
  }

  test("a request shows its scrim while it is out and ends it when it settles (sendOnce: when its work is done)", async () => {
    const { o, answers, shown } = withScrims();
    const r = read(o, "player", create(PlayerRequestSchema, {}), PlayerResponseSchema, LIGHT_SCRIM_AT_ONCE);
    expect(shown).toEqual(['show {"immediate":true}']);
    answers[0]!({});
    await r;
    expect(shown).toEqual(['show {"immediate":true}', "end"]);
    let applied!: () => void;
    const once = sendOnce(o, "k", LIGHT_SCRIM, async (send) => {
      await send.call("buy", create(PlayerRequestSchema, {}), PlayerResponseSchema);
      await new Promise<void>((r) => (applied = r)); // the response applied, the screen redrawn
    });
    expect(shown.at(-1)).toBe("show {}");
    answers[1]!({});
    await Promise.resolve();
    expect(shown.at(-1)).toBe("show {}");
    applied();
    await once;
    expect(shown.at(-1)).toBe("end");
  });

  test("a failed request ends its scrim; a busy one and one without a scrim show none", async () => {
    const { o, shown } = withScrims();
    await expect(sendOnce(o, "k", LIGHT_SCRIM, () => Promise.reject(new Error("BAD_REQUEST")))).rejects.toThrow("BAD_REQUEST");
    expect(shown).toEqual(["show {}", "end"]);
    void sendOnce(o, "held", NO_SCRIM, () => new Promise(() => {}));
    expect(await sendOnce(o, "held", LIGHT_SCRIM, async () => 1)).toBe("busy");
    expect(shown).toEqual(["show {}", "end"]);
  });

  test("every request names its scrim", () => {
    const unchecked = (o: ReturnType<typeof owner>["o"]) => {
      // @ts-expect-error a read without its scrim
      void read(o, "player", create(PlayerRequestSchema, {}), PlayerResponseSchema);
      // @ts-expect-error a send without its scrim
      void sendOnce(o, "k", async () => 1);
    };
    const none: RequestScrim = NO_SCRIM;
    expect([typeof unchecked, none]).toEqual(["function", null]);
  });
});
