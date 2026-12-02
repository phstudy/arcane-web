// The battle's catch-up after the app was away: while the page is hidden the battle server plays on, so on coming
// back after at least `durationS` the game's time runs at `speed` (above the battle's own speed, below the menu's
// stop) until the player next casts; after at least `timeoutS` the battle's connection is dropped and recovered
// instead (the server's catch-up frame replaces the state). A shorter absence changes nothing. The values are the
// gamedata constants'; a speed of 1 or less turns it off.
import { gameTime, TimeScalePriority, type TimeScale } from "../motion/time-scale";

export interface CatchUpConstants {
  speed: number;
  durationS: number;
  timeoutS: number;
}

/** what coming back does: nothing, the catch-up speed, or the connection's recovery */
export type CatchUpResume = "none" | "catchUp" | "recover";

export class BattleCatchUp {
  /** real seconds the app went away at, null: here */
  private awayAt: number | null = null;
  private id = 0;

  constructor(
    private readonly c: CatchUpConstants,
    private readonly time: TimeScale = gameTime,
  ) {}

  /** the catch-up speed is on (the auto battle view shows its indicator and leaves its toggle alone) */
  get active(): boolean {
    return this.id !== 0;
  }

  /** The app went away at `now` (real seconds). */
  away(now: number): void {
    this.awayAt = now;
  }

  /** The app came back at `now` (real seconds). */
  back(now: number): CatchUpResume {
    const at = this.awayAt;
    this.awayAt = null;
    if (at === null || this.c.speed <= 1) return "none";
    const gone = now - at;
    if (this.c.timeoutS > 0 && gone >= this.c.timeoutS) return "recover";
    if (this.c.durationS > 0 && gone >= this.c.durationS) {
      this.end();
      this.id = this.time.begin(this.c.speed, TimeScalePriority.BattleCatchUp);
      return "catchUp";
    }
    return "none";
  }

  /** The player cast: the catch-up is over. */
  cast(): void {
    this.end();
  }

  dispose(): void {
    this.end();
  }

  private end(): void {
    if (this.id) this.time.end(this.id);
    this.id = 0;
  }
}
