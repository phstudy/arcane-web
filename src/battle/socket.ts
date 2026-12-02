// The battle server's websocket (arcane-server battle_server): text control messages `rc:<code>[:data…]` both ways,
// BattleLib_PlayerMessage up, BattleLib_UpdateResultList down. Acks the encounter transitions itself, and an
// encounter's cinematics, an event's cinematic and an encounter's exit cinematic once they are done (the battle waits
// for them: the screen plays them, see setCinematics; without a player the encounter's and the event's are acked at
// once), and reconnects with the same ticket when the socket drops: the server then sends "rc:3" and one catch-up frame
// holding the whole battle.

import { create, fromBinary, toBinary, type MessageInitShape } from "@bufbuild/protobuf";
import {
  BattleLib_Bootstrap_RemoteControl as RC,
  BattleLib_PlayerMessageSchema,
  BattleLib_UpdateResultListSchema,
  type BattleLib_UpdateResult,
} from "../gen/serverproto_pb";
import type { BattleTicket, Timers } from "../net/connection";

export type PlayerMessage = MessageInitShape<typeof BattleLib_PlayerMessageSchema>;

/** who plays the battle's cinematics: an encounter's (intro, boss), an event's, an encounter's exit */
export interface CinematicPlayers {
  encounter?(encounter: number): Promise<void>;
  event?(event: number): Promise<void>;
  exit?(encounter: number): Promise<void>;
}

/** open; a drop -> reconnecting -> open again, or lost once the server would have forfeited the player; failed:
 *  the server gave up the battle (rc:6); closed: the battle ended or close() was called. The last three are final. */
export type BattleSocketStatus = "open" | "reconnecting" | "lost" | "failed" | "closed";

export interface ControlMessage {
  code: number;
  data: string[];
}

interface Deps {
  WebSocket?: typeof WebSocket;
  timers?: Timers;
  /** the battle speed asked for (the server plays the slowest connected player's), 0.1..4 */
  speed?: number;
}

/** a player away this long forfeits (arcane-server battle.py ABANDON_S): reconnecting later is pointless */
export const ABANDON_MS = 120_000;
const FIRST_RETRY_MS = 500;
const MAX_RETRY_MS = 8_000;

export class BattleSocket {
  private readonly WebSocketCtor: typeof WebSocket;
  private readonly timers: Timers;
  private readonly url: string;
  private speed: number;
  /** the socket being opened or open; events of any other socket are ignored */
  private current: WebSocket | null = null;
  private isOpen = false;
  /** on a reconnected socket: frames before "rc:3" are dropped (deltas the catch-up replaces; the server attaches
   *  the socket to its broadcasts before it sends rc:3), the first frame after it is the catch-up */
  private catchUp: "none" | "awaitingReady" | "next" = "none";
  private retryMs = FIRST_RETRY_MS;
  private retryTimer: unknown = null;
  private giveUpTimer: unknown = null;
  private ended = false;
  private finished = false;
  private readonly ackedEncounters = new Set<number>();
  /** who plays the battle's cinematics (each resolves when they are done) */
  private cinematics: CinematicPlayers = {};
  private readonly ackedExits = new Set<number>();
  private readonly ackedEvents = new Set<number>();
  private readonly resultListeners = new Set<(results: BattleLib_UpdateResult[], catchUp: boolean) => void>();
  private readonly controlListeners = new Set<(c: ControlMessage) => void>();
  private readonly statusListeners = new Set<(s: BattleSocketStatus) => void>();

  private constructor(
    ticket: BattleTicket,
    private readonly playerId: number,
    deps: Deps,
  ) {
    this.WebSocketCtor = deps.WebSocket ?? globalThis.WebSocket;
    this.timers = deps.timers ?? { setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms), clearTimeout: (id) => globalThis.clearTimeout(id as number) };
    this.speed = deps.speed ?? 1;
    const secure = ticket.battleServer.endsWith(":443") || globalThis.location?.protocol === "https:";
    this.url = `${secure ? "wss" : "ws"}://${ticket.battleServer}/?battle_id=${encodeURIComponent(ticket.battleId)}&player_token=${encodeURIComponent(ticket.playerToken)}`;
  }

  /** Who plays the battle's cinematics: each one's ack goes once it is done (set before frames come in). */
  setCinematics(players: CinematicPlayers): void {
    this.cinematics = players;
  }

  /** acks `msg` once `play` (if any) is done */
  private after(what: string, play: (() => Promise<void>) | null, msg: PlayerMessage): void {
    if (!play) {
      this.send(msg);
      return;
    }
    void play()
      .catch((err: unknown) => console.warn(`${what}:`, err))
      .then(() => this.send(msg));
  }

  /** Opens the ticket's socket right away; listeners added in the same task see everything. */
  static connect(ticket: BattleTicket, playerId: number, deps: Deps = {}): BattleSocket {
    const s = new BattleSocket(ticket, playerId, deps);
    s.open(false);
    return s;
  }

  /** Each update frame's results; `catchUp` is set on the first frame after a reconnect, which replaces the state. */
  onResults(cb: (results: BattleLib_UpdateResult[], catchUp: boolean) => void): () => void {
    this.resultListeners.add(cb);
    return () => void this.resultListeners.delete(cb);
  }

  onControl(cb: (c: ControlMessage) => void): () => void {
    this.controlListeners.add(cb);
    return () => void this.controlListeners.delete(cb);
  }

  onStatus(cb: (s: BattleSocketStatus) => void): () => void {
    this.statusListeners.add(cb);
    return () => void this.statusListeners.delete(cb);
  }

  /** Sends a player message; false when the socket is not open (a cast is then lost: the turn comes back with the catch-up). */
  send(msg: PlayerMessage): boolean {
    if (!this.isOpen || !this.current) return false;
    this.current.send(toBinary(BattleLib_PlayerMessageSchema, create(BattleLib_PlayerMessageSchema, msg)));
    return true;
  }

  setSpeed(speed: number): void {
    this.speed = speed;
    this.sendText(`rc:${RC.BATTLE_SPEED}:${this.playerId}:${speed}:0`);
  }

  /** Sends an emote (the server echoes it to every player, this one included: it plays on the echo). */
  emote(emoteId: bigint): void {
    this.sendText(`rc:${RC.EMOTE}:${this.playerId}:${emoteId}`);
  }

  forfeit(): void {
    this.sendText(`rc:${RC.FORFEIT}`);
  }

  close(): void {
    this.finish("closed");
  }

  /** Drops the connection and reconnects as after a drop (the server's catch-up frame then replaces the state). */
  recover(): void {
    const ws = this.current;
    if (!ws || this.finished) return;
    this.dropped(ws);
    ws.close();
  }

  private status(s: BattleSocketStatus): void {
    for (const cb of [...this.statusListeners]) cb(s);
  }

  private sendText(t: string): boolean {
    if (!this.isOpen || !this.current) return false;
    this.current.send(t);
    return true;
  }

  private open(reconnect: boolean): void {
    const ws = new this.WebSocketCtor(this.url);
    this.current = ws;
    this.isOpen = false;
    this.catchUp = reconnect ? "awaitingReady" : "none";
    ws.binaryType = "arraybuffer";
    ws.onopen = () => {
      if (this.current !== ws) return;
      this.isOpen = true;
      this.retryMs = FIRST_RETRY_MS;
      this.clearTimer("giveUpTimer");
      this.sendText(`rc:${RC.CLIENT_READY}`);
      this.sendText(`rc:${RC.BATTLE_SPEED}:${this.playerId}:${this.speed}:0`);
      this.status("open");
    };
    ws.onmessage = (e: MessageEvent) => {
      if (this.current !== ws) return;
      if (typeof e.data === "string") this.onText(e.data);
      else this.onFrame(new Uint8Array(e.data as ArrayBuffer));
    };
    const lost = () => this.dropped(ws);
    ws.onclose = lost;
    ws.onerror = lost;
  }

  /** `ws` closed or failed: reconnect (unless finished or the battle ended), giving up once the server forfeits */
  private dropped(ws: WebSocket): void {
    if (this.current !== ws) return;
    this.current = null;
    this.isOpen = false;
    if (this.finished) return;
    if (this.ended) {
      this.finish("closed");
      return;
    }
    this.status("reconnecting");
    this.giveUpTimer ??= this.timers.setTimeout(() => this.finish("lost"), ABANDON_MS);
    this.retryTimer = this.timers.setTimeout(() => {
      this.retryTimer = null;
      this.open(true);
    }, this.retryMs);
    this.retryMs = Math.min(this.retryMs * 2, MAX_RETRY_MS);
  }

  private onText(text: string): void {
    if (!text.startsWith("rc:")) return;
    const [code, ...data] = text.slice(3).split(":");
    const c = { code: Number(code), data };
    if (!Number.isInteger(c.code)) return;
    if (c.code === RC.ALL_CLIENTS_READY && this.catchUp === "awaitingReady") this.catchUp = "next";
    for (const cb of [...this.controlListeners]) cb(c);
    if (c.code === RC.SERVER_SOCKET_FAILURE) this.finish("failed");
  }

  private onFrame(bytes: Uint8Array): void {
    const results = fromBinary(BattleLib_UpdateResultListSchema, bytes).results;
    for (const r of results) {
      for (const e of r.encountersStarted) {
        if (this.ackedEncounters.has(e)) continue;
        this.ackedEncounters.add(e);
        const play = this.cinematics.encounter;
        if (!play) this.send({ cinematicDone: { encounterIndex: e } });
        this.send({ encounterTransitionDone: { encounterIndex: e } });
        if (play) this.after(`encounter ${e} cinematics`, () => play(e), { cinematicDone: { encounterIndex: e } });
      }
      const ev = r.eventCinematicStart?.eventIndex;
      if (ev !== undefined && !this.ackedEvents.has(ev)) {
        this.ackedEvents.add(ev);
        const play = this.cinematics.event;
        this.after(`event ${ev} cinematic`, play ? () => play(ev) : null, { eventCinematicDone: { eventIndex: ev } });
      }
      const exit = r.startEncounterExitCinematic?.encounterIndex;
      const playExit = this.cinematics.exit;
      if (exit !== undefined && playExit && !this.ackedExits.has(exit)) {
        this.ackedExits.add(exit);
        this.after(`encounter ${exit} exit cinematic`, () => playExit(exit), { encounterEndCinematicDone: { encounterIndex: exit } });
      }
      if (r.battleEnded) this.ended = true;
    }
    if (this.catchUp === "awaitingReady") return;
    const catchUp = this.catchUp === "next";
    this.catchUp = "none";
    for (const cb of [...this.resultListeners]) cb(results, catchUp);
  }

  /** Stops for good: no more reconnects, the socket closed. */
  private finish(how: "closed" | "failed" | "lost"): void {
    if (this.finished) return;
    this.finished = true;
    this.clearTimer("retryTimer");
    this.clearTimer("giveUpTimer");
    const ws = this.current;
    this.current = null;
    this.isOpen = false;
    ws?.close();
    this.status(how);
  }

  private clearTimer(which: "retryTimer" | "giveUpTimer"): void {
    if (this[which] === null) return;
    this.timers.clearTimeout(this[which]);
    this[which] = null;
  }
}
