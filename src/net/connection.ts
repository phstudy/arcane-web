import { create, createRegistry, fromBinary, toBinary, type DescMessage, type Message, type MessageShape } from "@bufbuild/protobuf";
import {
  AuthTokenRequestSchema,
  AuthTokenResponseSchema,
  AuthType,
  MetadataRequestSchema,
  MetadataResponseSchema,
  PveBattleStartResponseSchema,
  RequestEnvelopeSchema,
  ResponseCode,
  ResponseEnvelopeSchema,
  file_serverproto,
  type DynamicMessage,
  type MetadataResponse,
  type ResponseEnvelope,
} from "../gen/serverproto_pb";
import { readPrefs } from "../prefs";
import { CLIENT_VERSION } from "./release";

/** A failed request: `code` is the server's ResponseCode, or -1 when the transport failed (then `httpStatus` may say why). */
export class RpcFailed extends Error {
  constructor(
    public code: number,
    message: string,
    public httpStatus?: number,
  ) {
    super(message);
    this.name = "RpcFailed";
  }
}

export interface Timers {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(id: unknown): void;
}

export interface BattleTicket {
  battleServer: string;
  battleId: string;
  playerToken: string;
}

/** What the login tells the server about the player's device: the server computes the player's day (resets,
 *  countdowns) in this time zone and picks the news language by this language. */
export interface DeviceInfo {
  /** IANA zone id, e.g. America/Los_Angeles */
  timezone: string;
  /** the game language (Loc_<language>.txt), e.g. English */
  language: string;
}

/** the browser's time zone and the language the player chose */
export const browserDevice = (): DeviceInfo => ({
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
  language: readPrefs().language,
});

interface Deps {
  fetch?: typeof fetch;
  device?: () => DeviceInfo;
  WebSocket?: typeof WebSocket;
  timers?: Timers;
  /** how long a sent websocket call may wait for its answer, and a socket may take to open */
  callTimeoutMs?: number;
  /** a monotonic clock in ms (the reconnect wait is measured from the last connect attempt) */
  now?: () => number;
}

/** a socket left dead (e.g. iOS suspended the page) answers nothing: give up and reconnect after this long */
const DEFAULT_CALL_TIMEOUT_MS = 30_000;

/** after a connect attempt the next one waits this long; a request that cannot go out gets one more attempt before
 *  the connection failure dialog */
export const RECONNECT_WAIT_MS = 7000;

interface Pending {
  rpc: string;
  resolve: (env: ResponseEnvelope) => void;
  reject: (e: Error) => void;
  /** the request went out on the socket (a lost socket fails it); unsent ones wait for the next socket */
  sent: boolean;
  timer: unknown;
}

const LOST = "connection lost";

/** Speaks arcane-server's protocol: meta and auth_token over HTTP, then RPCs and pushes over one websocket. */
export class Connection {
  private readonly fetchFn: typeof fetch;
  private readonly WebSocketCtor: typeof WebSocket;
  private readonly timers: Timers;
  private readonly callTimeoutMs: number;
  private readonly device: () => DeviceInfo;
  private readonly now: () => number;
  private authToken = "";
  /** the socket being opened or open; events of any other socket are ignored */
  private current: WebSocket | null = null;
  private socket: WebSocket | null = null;
  private nextCid = 0n;
  private readonly pending = new Map<bigint, Pending>();
  /** the requests not sent yet, in order: they go out when a socket opens */
  private readonly unsent: { cid: bigint; bytes: Uint8Array }[] = [];
  /** a socket was asked for: a lost one is connected again (until close()) */
  private started = false;
  /** connect attempts since a socket last opened */
  private attempts = 0;
  /** connecting again is allowed (off while the connection failure waits for retry()) */
  private allowReconnect = true;
  private lastAttempt = -Infinity;
  /** the scheduled reconnect check */
  private tick: unknown = null;
  /** HTTP requests that did not reach the server, re-sent on retry() */
  private held: { resend: () => void; fail: (e: Error) => void }[] = [];
  private readonly listeners = new Set<(m: DynamicMessage) => void>();
  private readonly failureListeners = new Set<() => void>();

  /** the game server's address (the news page and other pages it serves live there) */
  get server(): string {
    return this.base;
  }

  constructor(
    private readonly base: string,
    deps: Deps = {},
  ) {
    this.fetchFn = deps.fetch ?? ((...a) => globalThis.fetch(...a));
    this.WebSocketCtor = deps.WebSocket ?? globalThis.WebSocket;
    this.timers = deps.timers ?? { setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms), clearTimeout: (id) => globalThis.clearTimeout(id as number) };
    this.callTimeoutMs = deps.callTimeoutMs ?? DEFAULT_CALL_TIMEOUT_MS;
    this.device = deps.device ?? browserDevice;
    this.now = deps.now ?? (() => performance.now());
  }

  async meta(): Promise<MetadataResponse> {
    const env = await this.post("/meta", "meta", toBinary(MetadataRequestSchema, create(MetadataRequestSchema, {})));
    return fromBinary(MetadataResponseSchema, ok(env).payload);
  }

  /** The server's status (its maintenance JSON); null when it answers none. */
  async serverStatus(): Promise<Record<string, unknown> | null> {
    const r = await this.fetchFn(`${this.base}/status/maintenance.json`);
    if (!r.ok) return null;
    const v: unknown = await r.json();
    return v && typeof v === "object" ? (v as Record<string, unknown>) : null;
  }

  async login(anonId: string): Promise<{ publicId: string; authToken: string }> {
    const body = create(AuthTokenRequestSchema, {
      authType: AuthType.ANON_ANDROID,
      anonId,
      clientAppVersion: "29.0",
      ...this.device(),
    });
    const env = await this.post("/auth_token", "auth_token", toBinary(AuthTokenRequestSchema, body));
    const res = fromBinary(AuthTokenResponseSchema, ok(env).payload);
    this.authToken = res.authToken;
    return { publicId: res.publicId, authToken: res.authToken };
  }

  /**
   * An RPC over the websocket (opened on first use). It waits for an open socket; once sent it rejects when the
   * socket is lost or no answer comes in time. A request that cannot go out waits through the connection failure
   * (onNetworkFailure) until retry() connects again.
   */
  async call<S extends DescMessage>(rpc: string, req: Message, resSchema: S): Promise<MessageShape<S>> {
    const cid = this.nextCid++;
    const bytes = this.envelope(rpc, toBinary(descOf(req), req), cid);
    const env = await new Promise<ResponseEnvelope>((resolve, reject) => {
      const p: Pending = {
        rpc,
        resolve: (e) => (this.timers.clearTimeout(p.timer), resolve(e)),
        reject: (e) => (this.timers.clearTimeout(p.timer), reject(e)),
        sent: false,
        timer: null,
      };
      this.pending.set(cid, p);
      this.unsent.push({ cid, bytes });
      this.started = true;
      this.pump();
    });
    return fromBinary(resSchema, ok(env).payload);
  }

  /** A request could not reach the server and no more connect attempts are made: `cb` (the connection failure
   *  dialog) until retry(). */
  onNetworkFailure(cb: () => void): () => void {
    this.failureListeners.add(cb);
    return () => void this.failureListeners.delete(cb);
  }

  /** The connection failure dialog's RETRY: connects again and sends the requests that waited (HTTP ones too). */
  retry(): void {
    this.attempts = 0;
    this.allowReconnect = true;
    const held = this.held;
    this.held = [];
    for (const h of held) h.resend();
    this.check();
  }

  onPush(cb: (m: DynamicMessage) => void): () => void {
    this.listeners.add(cb);
    return () => void this.listeners.delete(cb);
  }

  /**
   * A battle start through the game server's web route for remote battles (`rpc`: the mode's start RPC, e.g.
   * pve_battle_start, event_battle_start): its answer and the battle server ticket.
   */
  async remoteBattleStart<S extends DescMessage = typeof PveBattleStartResponseSchema>(
    req: Message,
    rpc = "pve_battle_start",
    resSchema: S = PveBattleStartResponseSchema as unknown as S,
  ): Promise<{ response: MessageShape<S>; ticket: BattleTicket }> {
    const path = `/web/remote/${rpc}`;
    const body = this.envelope(rpc, toBinary(descOf(req), req), 0n) as BodyInit;
    let j: { envelope: string; battle_server: string; battle_id: string; player_token: string };
    for (;;) {
      // the same time limit as a call's: a start that hangs fails (and frees the start's send-once lock)
      const abort = new AbortController();
      const timer = this.timers.setTimeout(() => abort.abort(), this.callTimeoutMs);
      try {
        const r = await this.fetchFn(`${this.base}${path}`, { method: "POST", body, signal: abort.signal });
        await httpOk(path, r);
        j = (await r.json()) as typeof j;
        break;
      } catch (e) {
        if (abort.signal.aborted) throw new RpcFailed(-1, `${path}: no answer within ${this.callTimeoutMs / 1000} s`);
        // it never reached the server: held, and sent again on the connection failure dialog's RETRY
        if (!(e instanceof TypeError)) throw e;
        await new Promise<void>((resend, fail) => {
          this.held.push({ resend, fail });
          this.fail();
        });
      } finally {
        this.timers.clearTimeout(timer);
      }
    }
    const env = fromBinary(ResponseEnvelopeSchema, Uint8Array.from(atob(j.envelope), (c) => c.charCodeAt(0)));
    this.dispatch(env);
    return {
      response: fromBinary(resSchema, ok(env).payload),
      ticket: { battleServer: j.battle_server, battleId: j.battle_id, playerToken: j.player_token },
    };
  }

  /** Ends the connection: the socket (an opening one included) closes, every call waiting rejects, nothing connects
   *  again; a later call starts over with a new socket. */
  close(): void {
    this.timers.clearTimeout(this.tick);
    this.tick = null;
    const s = this.current;
    this.current = null;
    this.socket = null;
    s?.close();
    this.unsent.length = 0;
    const all = [...this.pending.values()];
    this.pending.clear();
    for (const p of all) p.reject(new RpcFailed(-1, LOST));
    const held = this.held;
    this.held = [];
    for (const h of held) h.fail(new RpcFailed(-1, LOST));
    this.started = false;
    this.attempts = 0;
    this.allowReconnect = true;
    this.lastAttempt = -Infinity;
  }

  /** The socket is given up (a call or the opening timed out): the calls sent on it fail; then as a lost socket. */
  private drop(): void {
    const s = this.current;
    this.current = null;
    this.socket = null;
    s?.close();
    this.failSent();
    this.check();
  }

  /** Sends the waiting requests on the open socket, or works towards one. */
  private pump(): void {
    const s = this.socket;
    if (!s) return this.check();
    for (let w = this.unsent.shift(); w; w = this.unsent.shift()) {
      const p = this.pending.get(w.cid);
      if (!p) continue;
      p.sent = true;
      p.timer = this.timers.setTimeout(() => {
        if (!this.pending.delete(w.cid)) return;
        p.reject(new RpcFailed(-1, `rpc ${p.rpc}: no answer within ${this.callTimeoutMs / 1000} s`));
        this.drop(); // the socket is likely dead: it is connected again
      }, this.callTimeoutMs);
      s.send(w.bytes as Uint8Array<ArrayBuffer>);
    }
  }

  /**
   * No socket: once the wait since the last connect attempt is over, a request still waiting after an attempt is the
   * connection failure (no more attempts until retry()); else, while allowed, the next attempt.
   */
  private check(): void {
    if (!this.started || this.current || this.tick !== null) return;
    const wait = this.lastAttempt + RECONNECT_WAIT_MS - this.now();
    if (wait > 0) {
      this.tick = this.timers.setTimeout(() => {
        this.tick = null;
        this.check();
      }, wait);
      return;
    }
    if ((this.unsent.length || this.held.length) && this.attempts >= 1) {
      this.fail();
      return;
    }
    if (!this.allowReconnect) return;
    this.attempts++;
    this.lastAttempt = this.now();
    this.open();
  }

  /** the connection failure: no more attempts, the listeners (its dialog) told once until retry() */
  private fail(): void {
    if (!this.allowReconnect) return;
    this.allowReconnect = false;
    for (const cb of [...this.failureListeners]) cb();
  }

  private envelope(rpc: string, payload: Uint8Array, cid: bigint): Uint8Array {
    return toBinary(
      RequestEnvelopeSchema,
      create(RequestEnvelopeSchema, {
        rpcName: rpc,
        correlationId: cid,
        authToken: this.authToken,
        clientVersion: CLIENT_VERSION,
        payload,
      }),
    );
  }

  /**
   * The server's changes to the content set's gamedata .bin (its passholder season rotation, …) as a delta (see
   * content/served-seasons.ts); null when the server serves none. `version`: meta's gamedata version (the server
   * answers its current one for a version it does not know).
   */
  async gamedataDelta(version = "current"): Promise<Uint8Array | null> {
    const path = `/gamedata/${encodeURIComponent(version)}/gamedata-static.delta`;
    const r = await this.fetchFn(`${this.base}${path}`);
    if (r.status === 404) return null;
    await httpOk(path, r);
    return new Uint8Array(await r.arrayBuffer());
  }

  private async post(path: string, rpc: string, payload: Uint8Array): Promise<ResponseEnvelope> {
    const r = await this.fetchFn(`${this.base}${path}`, {
      method: "POST",
      body: this.envelope(rpc, payload, 0n) as BodyInit,
    });
    await httpOk(path, r);
    return fromBinary(ResponseEnvelopeSchema, new Uint8Array(await r.arrayBuffer()));
  }

  private open(): void {
    const url = new URL(this.base);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    const target = `${url.origin}/?auth_token=${encodeURIComponent(this.authToken)}&auth_id_type=5&client_version=${CLIENT_VERSION}`;
    const ws = new this.WebSocketCtor(target);
    this.current = ws;
    ws.binaryType = "arraybuffer";
    // a socket that does not open in time is given up as a failed attempt
    const opening = this.timers.setTimeout(() => {
      if (this.current === ws && this.socket !== ws) this.drop();
    }, this.callTimeoutMs);
    ws.onopen = () => {
      this.timers.clearTimeout(opening);
      if (this.current !== ws) {
        ws.close(); // closed (or replaced) while opening
        return;
      }
      this.socket = ws;
      this.attempts = 0;
      this.allowReconnect = true;
      this.pump();
    };
    ws.onmessage = (e) => {
      if (this.current === ws) this.onMessage(new Uint8Array(e.data as ArrayBuffer));
    };
    const lost = () => {
      this.timers.clearTimeout(opening);
      if (this.current !== ws) return;
      this.current = null;
      this.socket = null;
      this.failSent();
      this.check();
    };
    ws.onclose = lost;
    ws.onerror = lost;
  }

  private onMessage(bytes: Uint8Array): void {
    const env = fromBinary(ResponseEnvelopeSchema, bytes);
    this.dispatch(env);
    if (env.outOfBand) return;
    const p = this.pending.get(env.correlationId);
    if (p) {
      this.pending.delete(env.correlationId);
      p.resolve(env);
    }
  }

  /** Dynamic messages come out of band or on an RPC's response (e.g. the battles a win opened, on pve_battle_end's;
   *  a battle start's over HTTP): the listeners see them before the call resolves. */
  private dispatch(env: ResponseEnvelope): void {
    for (const m of env.dynamicMessages) for (const cb of [...this.listeners]) cb(m);
  }

  /** the calls sent on a lost socket fail (no answer can come); the unsent ones wait for the next socket */
  private failSent(): void {
    for (const [cid, p] of [...this.pending]) {
      if (!p.sent) continue;
      this.pending.delete(cid);
      p.reject(new RpcFailed(-1, LOST));
    }
  }
}

/** An HTTP error status as RpcFailed, with the body the server sent. */
async function httpOk(path: string, r: Response): Promise<void> {
  if (r.ok) return;
  const body = (await r.text().catch(() => "")).trim();
  throw new RpcFailed(-1, `${path}: HTTP ${r.status}${body ? `: ${body}` : r.statusText ? ` ${r.statusText}` : ""}`, r.status);
}

function ok(env: ResponseEnvelope): ResponseEnvelope {
  if (env.responseCode !== ResponseCode.OK) throw new RpcFailed(env.responseCode, env.errorMessage || `rpc failed (${env.responseCode})`);
  return env;
}

const registry = createRegistry(file_serverproto);

function descOf(m: Message): DescMessage {
  const d = registry.getMessage(m.$typeName);
  if (!d) throw new Error(`unknown message type ${m.$typeName}`);
  return d;
}
