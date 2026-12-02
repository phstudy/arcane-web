import { create, fromBinary, toBinary, type MessageInitShape } from "@bufbuild/protobuf";
import { expect, test } from "vitest";
import {
  AuthTokenRequestSchema,
  AuthTokenResponseSchema,
  AuthType,
  DynamicMessageSchema,
  MetadataResponseSchema,
  PveBattleStartRequestSchema,
  PveBattleStartResponseSchema,
  RequestEnvelopeSchema,
  ResponseCode,
  ResponseEnvelopeSchema,
} from "../../src/gen/serverproto_pb";
import { Connection, RpcFailed } from "../../src/net/connection";
import { CLIENT_VERSION } from "../../src/net/release";

const BASE = "http://srv:8080";

function envBytes(init: MessageInitShape<typeof ResponseEnvelopeSchema>): Uint8Array<ArrayBuffer> {
  return toBinary(ResponseEnvelopeSchema, create(ResponseEnvelopeSchema, init));
}

class FakeSocket {
  static instances: FakeSocket[] = [];
  /** open on the next microtask (else the test calls open()) */
  static autoOpen = true;
  binaryType = "";
  readyState = 0;
  sent: Uint8Array[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: ArrayBuffer }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public url: string) {
    FakeSocket.instances.push(this);
    if (FakeSocket.autoOpen) queueMicrotask(() => this.open());
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  send(d: Uint8Array) {
    this.sent.push(d);
  }
  close() {
    this.readyState = 3;
    this.onclose?.();
  }
  receive(bytes: Uint8Array) {
    const copy = bytes.slice().buffer;
    this.onmessage?.({ data: copy });
  }
  request(i: number) {
    return fromBinary(RequestEnvelopeSchema, this.sent[i]!);
  }
}

function manualTimers() {
  let now = 0;
  const due = new Map<number, { at: number; fn: () => void }>();
  let next = 1;
  return {
    now: () => now,
    timers: {
      setTimeout: (fn: () => void, ms: number) => (due.set(next, { at: now + ms, fn }), next++),
      clearTimeout: (id: unknown) => void due.delete(id as number),
    },
    advance(ms: number) {
      now += ms;
      for (const [id, t] of [...due]) if (t.at <= now) (due.delete(id), t.fn());
    },
  };
}

function setup(fetchImpl?: (url: string, init: RequestInit) => Promise<Response>, extra: { timers?: ReturnType<typeof manualTimers>["timers"]; now?: () => number; callTimeoutMs?: number; device?: () => { timezone: string; language: string } } = {}) {
  FakeSocket.instances = [];
  FakeSocket.autoOpen = true;
  const calls: { url: string; body: Uint8Array }[] = [];
  const fetchFake = (async (url: string, init: RequestInit) => {
    calls.push({ url, body: init.body as Uint8Array });
    return fetchImpl!(url, init);
  }) as unknown as typeof fetch;
  const conn = new Connection(BASE, {
    fetch: fetchFake,
    WebSocket: FakeSocket as unknown as typeof WebSocket,
    ...extra,
  });
  return { conn, calls };
}

const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

async function loggedIn(conn: Connection) {
  await conn.login("anon-1");
}

const loginFetch = async () =>
  new Response(
    envBytes({
      payload: toBinary(AuthTokenResponseSchema, create(AuthTokenResponseSchema, { publicId: "P1", authToken: "tok" })),
    }),
  );

test("meta posts a RequestEnvelope with the client version and decodes the metadata", async () => {
  const { conn, calls } = setup(async () =>
    new Response(
      envBytes({
        payload: toBinary(MetadataResponseSchema, create(MetadataResponseSchema, { bundleVersion: "b1" })),
      }),
    ),
  );
  const meta = await conn.meta();
  expect(meta.bundleVersion).toBe("b1");
  expect(calls[0]!.url).toBe(`${BASE}/meta`);
  const req = fromBinary(RequestEnvelopeSchema, calls[0]!.body);
  expect(req.clientVersion).toBe(CLIENT_VERSION);
  expect(req.rpcName).toBe("meta");
});

test("login sends an anonymous Android AuthTokenRequest and returns the ids", async () => {
  const { conn, calls } = setup(loginFetch);
  const r = await conn.login("anon-1");
  expect(r).toEqual({ publicId: "P1", authToken: "tok" });
  expect(calls[0]!.url).toBe(`${BASE}/auth_token`);
  const env = fromBinary(RequestEnvelopeSchema, calls[0]!.body);
  expect(env.clientVersion).toBe(CLIENT_VERSION);
  const body = fromBinary(AuthTokenRequestSchema, env.payload);
  expect(body.authType).toBe(AuthType.ANON_ANDROID);
  expect(body.anonId).toBe("anon-1");
  expect(body.clientAppVersion).toBe("29.0");
});

test("login sends the device's time zone and the player's language, as the server computes the player's day in that zone", async () => {
  const { conn, calls } = setup(loginFetch, { device: () => ({ timezone: "America/Los_Angeles", language: "French" }) });
  await conn.login("anon-1");
  const body = fromBinary(AuthTokenRequestSchema, fromBinary(RequestEnvelopeSchema, calls[0]!.body).payload);
  expect(body.timezone).toBe("America/Los_Angeles");
  expect(body.language).toBe("French");
});

test("by default login sends the browser's IANA time zone and the kept language", async () => {
  const { conn, calls } = setup(loginFetch);
  await conn.login("anon-1");
  const body = fromBinary(AuthTokenRequestSchema, fromBinary(RequestEnvelopeSchema, calls[0]!.body).payload);
  expect(body.timezone).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
  expect(body.timezone).not.toBe("");
  expect(body.language).not.toBe("");
});

test("two concurrent calls resolve by correlation id when answered out of order", async () => {
  const { conn } = setup(loginFetch);
  await loggedIn(conn);
  const a = conn.call("rpc_a", create(AuthTokenRequestSchema, {}), AuthTokenResponseSchema);
  const b = conn.call("rpc_b", create(AuthTokenRequestSchema, {}), AuthTokenResponseSchema);
  await flush();
  const sock = FakeSocket.instances[0]!;
  expect(sock.url).toBe(`ws://srv:8080/?auth_token=tok&auth_id_type=5&client_version=${CLIENT_VERSION}`);
  const ra = sock.request(0);
  const rb = sock.request(1);
  expect(ra.rpcName).toBe("rpc_a");
  expect(ra.authToken).toBe("tok");
  expect(ra.clientVersion).toBe(CLIENT_VERSION);
  expect(rb.correlationId).toBeGreaterThan(ra.correlationId);
  const pay = (id: string) => toBinary(AuthTokenResponseSchema, create(AuthTokenResponseSchema, { publicId: id }));
  sock.receive(envBytes({ correlationId: rb.correlationId, payload: pay("B") }));
  sock.receive(envBytes({ correlationId: ra.correlationId, payload: pay("A") }));
  expect((await a).publicId).toBe("A");
  expect((await b).publicId).toBe("B");
});

test("an out-of-band envelope reaches onPush and resolves no call", async () => {
  const { conn } = setup(loginFetch);
  await loggedIn(conn);
  const pushes: number[] = [];
  const off = conn.onPush((m) => pushes.push(m.type));
  const p = conn.call("x", create(AuthTokenRequestSchema, {}), AuthTokenResponseSchema);
  await flush();
  const sock = FakeSocket.instances[0]!;
  const cid = sock.request(0).correlationId;
  sock.receive(
    envBytes({ outOfBand: true, correlationId: cid, dynamicMessages: [create(DynamicMessageSchema, { type: 7 })] }),
  );
  expect(pushes).toEqual([7]);
  let settled = false;
  void p.then(() => (settled = true), () => (settled = true));
  await flush();
  expect(settled).toBe(false);
  sock.receive(envBytes({ correlationId: cid }));
  await p;
  off();
  sock.receive(envBytes({ outOfBand: true, dynamicMessages: [create(DynamicMessageSchema, { type: 8 })] }));
  expect(pushes).toEqual([7]);
});

test("dynamic messages riding on a response reach onPush before the call resolves (a battle end's unlocks)", async () => {
  const { conn } = setup(loginFetch);
  await loggedIn(conn);
  const seen: string[] = [];
  conn.onPush((m) => seen.push(`push ${m.type}`));
  const p = conn.call("x", create(AuthTokenRequestSchema, {}), AuthTokenResponseSchema).then(() => seen.push("resolved"));
  await flush();
  const sock = FakeSocket.instances[0]!;
  sock.receive(envBytes({ correlationId: sock.request(0).correlationId, dynamicMessages: [create(DynamicMessageSchema, { type: 3 }), create(DynamicMessageSchema, { type: 4 })] }));
  await p;
  expect(seen).toEqual(["push 3", "push 4", "resolved"]);
});

test("a non-OK response code rejects with RpcFailed carrying the code", async () => {
  const { conn } = setup(loginFetch);
  await loggedIn(conn);
  const p = conn.call("x", create(AuthTokenRequestSchema, {}), AuthTokenResponseSchema);
  await flush();
  const sock = FakeSocket.instances[0]!;
  sock.receive(
    envBytes({
      correlationId: sock.request(0).correlationId,
      responseCode: ResponseCode.BAD_REQUEST,
      errorMessage: "nope",
    }),
  );
  const err = await p.catch((e) => e);
  expect(err).toBeInstanceOf(RpcFailed);
  expect(err.code).toBe(ResponseCode.BAD_REQUEST);
  expect(err.message).toContain("nope");
});

test("socket loss rejects pending calls and the next call reconnects with the same token", async () => {
  const { timers, now, advance } = manualTimers();
  const { conn } = setup(loginFetch, { timers, now });
  await loggedIn(conn);
  const p = conn.call("x", create(AuthTokenRequestSchema, {}), AuthTokenResponseSchema);
  await flush();
  FakeSocket.instances[0]!.close();
  const err = await p.catch((e) => e);
  expect(err).toBeInstanceOf(RpcFailed);
  expect(err.code).toBe(-1);
  expect(err.message).toBe("connection lost");
  const p2 = conn.call("y", create(AuthTokenRequestSchema, {}), AuthTokenResponseSchema);
  await flush();
  expect(FakeSocket.instances).toHaveLength(1); // 7 s after the last connect attempt
  advance(6999);
  expect(FakeSocket.instances).toHaveLength(1);
  advance(1);
  await flush();
  expect(FakeSocket.instances).toHaveLength(2);
  expect(FakeSocket.instances[1]!.url).toBe(FakeSocket.instances[0]!.url);
  const s2 = FakeSocket.instances[1]!;
  s2.receive(envBytes({ correlationId: s2.request(0).correlationId }));
  await p2;
});

test("remoteBattleStart posts to the web remote route and decodes envelope and ticket", async () => {
  let n = 0;
  const { conn, calls } = setup(async () => {
    if (n++ === 0) return loginFetch();
    const inner = envBytes({
      payload: toBinary(PveBattleStartResponseSchema, create(PveBattleStartResponseSchema, {})),
      dynamicMessages: [create(DynamicMessageSchema, { type: 5 })],
    });
    return new Response(
      JSON.stringify({
        envelope: btoa(String.fromCharCode(...inner)),
        battle_server: "bs:1",
        battle_id: "B9",
        player_token: "pt",
      }),
    );
  });
  await loggedIn(conn);
  const pushes: number[] = [];
  conn.onPush((m) => pushes.push(m.type));
  const r = await conn.remoteBattleStart(create(PveBattleStartRequestSchema, {}));
  expect(pushes).toEqual([5]); // its dynamic messages reach the listeners too
  expect(calls[1]!.url).toBe(`${BASE}/web/remote/pve_battle_start`);
  const env = fromBinary(RequestEnvelopeSchema, calls[1]!.body);
  expect(env.rpcName).toBe("pve_battle_start");
  expect(env.authToken).toBe("tok");
  expect(r.ticket).toEqual({ battleServer: "bs:1", battleId: "B9", playerToken: "pt" });
  expect(r.response).toBeDefined();
});

test("close() while the socket is still opening does not bring it back when it opens", async () => {
  const { conn } = setup(loginFetch);
  await loggedIn(conn);
  FakeSocket.autoOpen = false;
  const p = conn.call("x", create(AuthTokenRequestSchema, {}), AuthTokenResponseSchema);
  await flush();
  const first = FakeSocket.instances[0]!;
  conn.close();
  expect((await p.catch((e) => e)).message).toBe("connection lost");
  first.open(); // the open lands after close()
  expect(first.readyState).toBe(3);
  first.receive(envBytes({ outOfBand: true, dynamicMessages: [create(DynamicMessageSchema, { type: 7 })] }));
  FakeSocket.autoOpen = true;
  const pushes: number[] = [];
  conn.onPush((m) => pushes.push(m.type));
  const p2 = conn.call("y", create(AuthTokenRequestSchema, {}), AuthTokenResponseSchema);
  await flush();
  expect(FakeSocket.instances).toHaveLength(2);
  expect(first.sent).toHaveLength(0);
  first.receive(envBytes({ outOfBand: true, dynamicMessages: [create(DynamicMessageSchema, { type: 7 })] }));
  expect(pushes).toEqual([]); // a socket that is not current is not listened to
  const s2 = FakeSocket.instances[1]!;
  s2.receive(envBytes({ correlationId: s2.request(0).correlationId }));
  await p2;
});

test("an HTTP error status rejects with RpcFailed carrying the status and the body", async () => {
  const { conn } = setup(async () => new Response("upstream down", { status: 502, statusText: "Bad Gateway" }));
  const err = await conn.meta().catch((e) => e);
  expect(err).toBeInstanceOf(RpcFailed);
  expect(err.httpStatus).toBe(502);
  expect(err.message).toBe("/meta: HTTP 502: upstream down");
  const login = await conn.login("a").catch((e) => e);
  expect(login).toBeInstanceOf(RpcFailed);
  expect(login.httpStatus).toBe(502);
});

test("remoteBattleStart maps an HTTP error status to RpcFailed instead of parsing the body as JSON", async () => {
  let n = 0;
  const { conn } = setup(async () => (n++ === 0 ? loginFetch() : new Response("no battle server", { status: 503 })));
  await loggedIn(conn);
  const err = await conn.remoteBattleStart(create(PveBattleStartRequestSchema, {})).catch((e) => e);
  expect(err).toBeInstanceOf(RpcFailed);
  expect(err.httpStatus).toBe(503);
  expect(err.message).toBe("/web/remote/pve_battle_start: HTTP 503: no battle server");
});

test("a call not answered in time rejects, drops the socket, and the next call reconnects", async () => {
  const { timers, now, advance } = manualTimers();
  const { conn } = setup(loginFetch, { timers, now, callTimeoutMs: 5000 });
  await loggedIn(conn);
  const other = conn.call("other", create(AuthTokenRequestSchema, {}), AuthTokenResponseSchema);
  await flush();
  const p = conn.call("x", create(AuthTokenRequestSchema, {}), AuthTokenResponseSchema);
  await flush();
  advance(4999);
  const s1 = FakeSocket.instances[0]!;
  s1.receive(envBytes({ correlationId: s1.request(0).correlationId })); // "other" is answered in time
  await other;
  advance(1);
  const err = await p.catch((e) => e);
  expect(err).toBeInstanceOf(RpcFailed);
  expect(err.message).toBe("rpc x: no answer within 5 s");
  expect(s1.readyState).toBe(3);
  const p2 = conn.call("y", create(AuthTokenRequestSchema, {}), AuthTokenResponseSchema);
  advance(2000); // 7 s after the first connect attempt
  await flush();
  expect(FakeSocket.instances).toHaveLength(2);
  const s2 = FakeSocket.instances[1]!;
  s2.receive(envBytes({ correlationId: s2.request(0).correlationId }));
  await p2;
});

test("a request that cannot go out waits: one more connect attempt, then the connection failure; RETRY connects and sends it", async () => {
  const { timers, now, advance } = manualTimers();
  const { conn } = setup(loginFetch, { timers, now, callTimeoutMs: 5000 });
  await loggedIn(conn);
  const failures: number[] = [];
  conn.onNetworkFailure(() => failures.push(now()));
  FakeSocket.autoOpen = false;
  let settled = false;
  const p = conn.call("x", create(AuthTokenRequestSchema, {}), AuthTokenResponseSchema).finally(() => (settled = true));
  await flush();
  FakeSocket.instances[0]!.close(); // the first attempt fails
  advance(6999);
  expect(FakeSocket.instances).toHaveLength(1);
  expect(failures).toEqual([]);
  advance(1); // 7 s after that attempt, with the request still waiting: the dialog, no more attempts
  expect(failures).toEqual([7000]);
  advance(60_000);
  await flush();
  expect(FakeSocket.instances).toHaveLength(1);
  expect(settled).toBe(false); // not failed: it waits for RETRY
  conn.retry();
  expect(FakeSocket.instances).toHaveLength(2);
  const s2 = FakeSocket.instances[1]!;
  s2.open();
  expect(s2.request(0).rpcName).toBe("x");
  s2.receive(envBytes({ correlationId: s2.request(0).correlationId }));
  await p;
});

test("a dropped established socket gets one attempt before the dialog, and an idle one keeps reconnecting without it", async () => {
  const { timers, now, advance } = manualTimers();
  const { conn } = setup(loginFetch, { timers, now });
  await loggedIn(conn);
  const failures: number[] = [];
  conn.onNetworkFailure(() => failures.push(now()));
  const p = conn.call("a", create(AuthTokenRequestSchema, {}), AuthTokenResponseSchema);
  await flush();
  const s1 = FakeSocket.instances[0]!;
  s1.receive(envBytes({ correlationId: s1.request(0).correlationId }));
  await p;
  advance(60_000);
  FakeSocket.autoOpen = false;
  s1.close(); // idle: connected again at once (the last attempt is long past), no dialog
  expect(FakeSocket.instances).toHaveLength(2);
  FakeSocket.instances[1]!.close();
  advance(7000);
  expect(FakeSocket.instances).toHaveLength(3);
  expect(failures).toEqual([]);
  void conn.call("b", create(AuthTokenRequestSchema, {}), AuthTokenResponseSchema);
  FakeSocket.instances[2]!.close();
  advance(7000);
  expect(failures).toEqual([74_000]);
});

test("a socket that never opens is given up as a failed attempt", async () => {
  const { timers, now, advance } = manualTimers();
  const { conn } = setup(loginFetch, { timers, now, callTimeoutMs: 5000 });
  await loggedIn(conn);
  const failures: number[] = [];
  conn.onNetworkFailure(() => failures.push(now()));
  FakeSocket.autoOpen = false;
  void conn.call("x", create(AuthTokenRequestSchema, {}), AuthTokenResponseSchema);
  await flush();
  advance(5000);
  expect(FakeSocket.instances[0]!.readyState).toBe(3);
  advance(2000);
  expect(failures).toEqual([7000]);
});

test("a battle start that never reached the server is held, and RETRY sends it again", async () => {
  let n = 0;
  const { conn, calls } = setup(async () => {
    n++;
    if (n === 1) return loginFetch();
    if (n === 2) throw new TypeError("Failed to fetch");
    const inner = envBytes({ payload: toBinary(PveBattleStartResponseSchema, create(PveBattleStartResponseSchema, {})) });
    return new Response(JSON.stringify({ envelope: btoa(String.fromCharCode(...inner)), battle_server: "bs:1", battle_id: "B9", player_token: "pt" }));
  });
  await loggedIn(conn);
  let failed = 0;
  conn.onNetworkFailure(() => failed++);
  const p = conn.remoteBattleStart(create(PveBattleStartRequestSchema, {}));
  await flush();
  expect(failed).toBe(1);
  expect(calls).toHaveLength(2);
  conn.retry();
  const r = await p;
  expect(calls).toHaveLength(3);
  expect(calls[2]!.body).toEqual(calls[1]!.body);
  expect(r.ticket.battleId).toBe("B9");
});

test("a battle start not answered in time rejects (its fetch aborted), so its lock is released and BATTLE works again", async () => {
  const { timers, advance } = manualTimers();
  let signal: AbortSignal | undefined;
  let n = 0;
  const { conn } = setup(
    async (_url, init) => {
      if (n++ === 0) return loginFetch();
      signal = init.signal ?? undefined;
      return new Promise<Response>((_, reject) => init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))));
    },
    { timers, callTimeoutMs: 5000 },
  );
  await loggedIn(conn);
  const p = conn.remoteBattleStart(create(PveBattleStartRequestSchema, {}));
  await flush();
  advance(4999);
  expect(signal?.aborted).toBe(false);
  advance(1);
  const err = await p.catch((e) => e);
  expect(err).toBeInstanceOf(RpcFailed);
  expect(err.message).toBe("/web/remote/pve_battle_start: no answer within 5 s");
});
