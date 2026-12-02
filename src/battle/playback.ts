// Paces the battle server's results by their battle clock. The server sends a whole turn's results in one frame
// (a cast's start, its hits a second later, its end); the scene must see them as they happen, so they are handed out
// when the local battle clock reaches each one's clock_s. The local clock runs on the game's time (the battle's speed
// is the game's time scale: battle/battle-time.ts, and the catch-up after the app was away: battle/catch-up.ts), never
// ahead of the last result received (the server is the clock's source). A catch-up frame (after a reconnect) replaces
// whatever waits and comes out at once.
import type { BattleLib_UpdateResult } from "../gen/serverproto_pb";

export interface Batch {
  results: BattleLib_UpdateResult[];
  /** the results replace the state (a reconnect's catch-up) */
  catchUp: boolean;
}

export class Playback {
  private queue: BattleLib_UpdateResult[] = [];
  private catchUpFrame: BattleLib_UpdateResult[] | null = null;
  private now: number | null = null;
  /** clock of the last result handed out (results without a clock go with it) */
  private last = 0;

  /** the battle clock playback has reached, seconds */
  get clock(): number {
    return this.now ?? 0;
  }

  /** results received and not handed out yet */
  get pending(): number {
    return this.queue.length;
  }

  push(results: BattleLib_UpdateResult[], catchUp: boolean): void {
    if (catchUp) {
      this.queue = [];
      this.catchUpFrame = results;
      return;
    }
    this.queue.push(...results);
  }

  /** Lets `dt` seconds of the game's time pass; the results now due, in order. */
  advance(dt: number): Batch[] {
    const out: Batch[] = [];
    if (this.catchUpFrame) {
      const results = this.catchUpFrame;
      this.catchUpFrame = null;
      const c = Math.max(0, ...results.map((r) => r.clockS));
      this.now = c;
      this.last = c;
      out.push({ results, catchUp: true });
    }
    if (!this.queue.length) return out;
    if (this.now === null) this.now = this.queue[0]!.clockS;
    else this.now += dt;
    const due: BattleLib_UpdateResult[] = [];
    while (this.queue.length) {
      const r = this.queue[0]!;
      const c = r.clockS || this.last;
      if (c > this.now + 1e-9) break;
      this.queue.shift();
      this.last = Math.max(this.last, c);
      due.push(r);
    }
    if (!this.queue.length) this.now = Math.min(this.now, this.last);
    if (due.length) out.push({ results: due, catchUp: false });
    return out;
  }
}
