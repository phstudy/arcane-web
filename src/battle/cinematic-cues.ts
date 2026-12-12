// When the battle's cinematics may start. The battle server asks for them in its results (an encounter's start, an
// event's cinematic, an encounter's exit cinematic), and a frame carries a whole turn of results ahead of the battle
// clock: the killing blow, the wave's end, the next wave's start and its spawns all come at once. As in the client,
// a cinematic starts when the battle reaches the result that asks for it (battle/playback.ts hands it out), so it
// sees that result's spawns and deaths: a wave's boss cinematic is about the new wave's boss, never about the unit
// that just fell. The socket acks each cinematic once it is done (battle/socket.ts); until then the battle waits.
import type { BattleLib_UpdateResult } from "../gen/serverproto_pb";
import type { CinematicPlayers } from "./socket";

export type CinematicCue = "encounter" | "event" | "exit";

const key = (cue: CinematicCue, index: number) => `${cue} ${index}`;

function cuesOf(r: BattleLib_UpdateResult): string[] {
  const out = r.encountersStarted.map((e) => key("encounter", e));
  if (r.eventCinematicStart) out.push(key("event", r.eventCinematicStart.eventIndex));
  if (r.startEncounterExitCinematic) out.push(key("exit", r.startEncounterExitCinematic.encounterIndex));
  return out;
}

export class CinematicCues {
  private readonly reached = new Set<string>();
  private readonly waiting = new Map<string, (() => void)[]>();
  /** everything waiting may go (a catch-up replaced the state, or the battle left) */
  private released = false;

  /**
   * The results the battle has reached (applied to its state, in order). A catch-up stands for the whole battle so
   * far: whatever waits goes.
   */
  passed(results: readonly BattleLib_UpdateResult[], catchUp: boolean): void {
    for (const r of results) for (const k of cuesOf(r)) this.reach(k);
    if (catchUp) for (const k of [...this.waiting.keys()]) this.reach(k);
  }

  /** Resolves once the battle has reached the result asking for the cinematic (at once when it already has). */
  until(cue: CinematicCue, index: number): Promise<void> {
    const k = key(cue, index);
    if (this.released || this.reached.has(k)) return Promise.resolve();
    return new Promise((resolve) => {
      const list = this.waiting.get(k);
      if (list) list.push(resolve);
      else this.waiting.set(k, [resolve]);
    });
  }

  /** The players, each starting its cinematic once the battle reaches the result asking for it (those not given stay so). */
  gate(players: CinematicPlayers): CinematicPlayers {
    const gated: CinematicPlayers = {};
    const { encounter, event, exit } = players;
    if (encounter) gated.encounter = (e) => this.until("encounter", e).then(() => encounter(e));
    if (event) gated.event = (i) => this.until("event", i).then(() => event(i));
    if (exit) gated.exit = (e) => this.until("exit", e).then(() => exit(e));
    return gated;
  }

  /** The battle is gone: nothing waits any more. */
  release(): void {
    this.released = true;
    for (const k of [...this.waiting.keys()]) this.reach(k);
  }

  private reach(k: string): void {
    this.reached.add(k);
    const list = this.waiting.get(k);
    if (!list) return;
    this.waiting.delete(k);
    for (const resolve of list) resolve();
  }
}
