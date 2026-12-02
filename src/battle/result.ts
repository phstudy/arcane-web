// The end of a remote battle on the game server (pve_battle_end, event_battle_end, …: every mode's end RPC). The game server takes the result from the battle
// server's report, which may land after the client saw the end: until then it answers ERROR with RESULT_PENDING, and
// the client asks again with growing waits for about two minutes (as long as the battle server retries its report).
// A lost connection is retried the same way; anything else fails at once.
import type { Timers } from "../net/connection";
import { RpcFailed } from "../net/connection";
import { ResponseCode, type PveBattleEndResponse } from "../gen/serverproto_pb";

/** arcane-server remote_pve.RESULT_PENDING */
export const RESULT_PENDING = "the battle server has not reported this battle yet: try again";
const FIRST_WAIT_MS = 1000;
const MAX_WAIT_MS = 8000;
/** the battle server retries its report for about two minutes */
export const GIVE_UP_MS = 120_000;

/** the end was given up because its screen went away */
export class EndCancelled extends Error {
  constructor() {
    super("the battle end was cancelled");
  }
}

const retryable = (e: unknown) => e instanceof RpcFailed && ((e.code === ResponseCode.ERROR && e.message === RESULT_PENDING) || e.code === -1);

/** `cancel.cancelled` set (the screen left): no further attempt, the wait ends with EndCancelled */
export async function endBattle<R>(call: () => Promise<R>, timers: Timers, cancel: { cancelled: boolean } = { cancelled: false }): Promise<R> {
  let wait = FIRST_WAIT_MS;
  let waited = 0;
  for (;;) {
    if (cancel.cancelled) throw new EndCancelled();
    try {
      return await call();
    } catch (e) {
      if (!retryable(e) || waited + wait > GIVE_UP_MS) throw e;
    }
    const ms = wait;
    await new Promise<void>((resolve) => timers.setTimeout(resolve, ms));
    waited += ms;
    if (cancel.cancelled) throw new EndCancelled();
    wait = Math.min(wait * 2, MAX_WAIT_MS);
  }
}

/**
 * The stars a victory view shows: what the game server recorded for the win, not the engine's own count. The game
 * server takes the battle server's report and counts a win as at least one star (max(stars, 1), at most 3); the
 * response carries the node's progress, its best so far with this win included, so this win's stars are at most
 * that. Without progress in the response (the end was not confirmed) the engine's count stands, as the server would
 * record it.
 */
export function victoryStars(engineStars: number, response: PveBattleEndResponse | null): number {
  const own = Math.min(Math.max(engineStars, 1), 3);
  const best = Number(response?.updatedProgress?.starLevel ?? 0n);
  return best > 0 ? Math.min(own, best) : own;
}

