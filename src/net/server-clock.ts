// The server's time, as the game keeps it: every timestamp the server sends (expiries, cooldowns, resets, event
// windows) is compared with the time the server last said it was, moved on by the real time since, not with the
// device's clock. The player response carries the server's time (sync_time, Unix seconds); the session syncs this
// clock from each one (src/app.ts). A server that runs on a calendar of its own (a test server frozen on a date, a
// server whose clock is off) then shows the same countdowns and lists as one whose clock matches the device.
//
// One clock for the app, as the game has one: a new session starts it over (unsynced: the device's time).

/** a monotonic clock in milliseconds (performance.now) */
type Monotonic = () => number;

export class ServerClock {
  /** the server's time at the last sync (Unix seconds), and the monotonic clock's reading then */
  private synced: { serverS: number; atMs: number } | null = null;

  constructor(private readonly monotonic: Monotonic = () => performance.now()) {}

  /** The server's time now, in Unix seconds: its last sync moved on by the real time since (the device's time before any). */
  now(): number {
    const s = this.synced;
    if (!s) return Date.now() / 1000;
    return s.serverS + (this.monotonic() - s.atMs) / 1000;
  }

  /** The server said it is `syncTimeS` (Unix seconds); 0 says nothing (the game keeps its last sync then). */
  sync(syncTimeS: bigint | number): void {
    const serverS = Number(syncTimeS);
    if (!serverS) return;
    this.synced = { serverS, atMs: this.monotonic() };
  }

  /** Forgets the last sync (a new session). */
  reset(): void {
    this.synced = null;
  }
}

/** the app's server clock (src/app.ts Session syncs it) */
export const serverClock = new ServerClock();

/** The server's time now, in Unix seconds (see serverClock): what every server timestamp is compared with. */
export const serverNow = (): number => serverClock.now();

