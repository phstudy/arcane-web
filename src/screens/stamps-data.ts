// The stamp cards' data: the served settings (served-stamps.ts, read once per session in the asset worker, and again
// by a content update), whether the feature shows, the player's card from the server's stamp status, and what a card
// shows: its slots' stamps, the cumulative reward reached, and where a reward just stamped starts and ends.
import { create } from "@bufbuild/protobuf";
import type { Session } from "../app";
import type { ServedStamps, StampCard } from "../content/served-stamps";
import { StampStatuRequestSchema, StampStatusResponseSchema, type BasicStampProgressInfo, type StoreStampRewardInfo } from "../gen/serverproto_pb";
import { read, type RequestScrim } from "../server-requests";

type StampsSession = Pick<Session, "conn" | "assets">;

const served = new WeakMap<object, Promise<ServedStamps>>();

/** The served stamp settings, once per session (a failed read is not kept: the next ask tries again). */
export function servedStampsOf(session: StampsSession): Promise<ServedStamps> {
  const had = served.get(session);
  if (had) return had;
  const p = Promise.resolve().then(async () => session.assets.stamps(await session.conn.gamedataDelta()));
  served.set(session, p);
  p.catch(() => served.delete(session));
  return p;
}

/** Forgets the served settings (a content update): the next ask reads them from the new gamedata. */
export function forgetServedStamps(session: object): void {
  served.delete(session);
}

/**
 * The stamps feature shows: its settings are there and its kill switch is off (when it is age gated, the age-appropriate
 * design rules it waits on never apply in a browser).
 */
export const showStamps = (s: ServedStamps | null | undefined): boolean => !!s && !s.killSwitch && s.cards.length > 0;

/** The player's card as the server has it now (stamp_status); null when the server has none. */
export async function stampStatus(session: Pick<Session, "requests">, scrim: RequestScrim): Promise<BasicStampProgressInfo | null> {
  const res = await read(session, "stamp_status", create(StampStatuRequestSchema, {}), StampStatusResponseSchema, scrim);
  return res.stampProgress && res.stampProgress.setId !== 0n ? res.stampProgress : null;
}

/** the card of a progress (its set id), if the settings have it */
export const cardOf = (s: ServedStamps, progress: BasicStampProgressInfo | undefined): StampCard | undefined => (progress ? s.cards.find((c) => c.id === progress.setId) : undefined);

/** the slots stamped (any stamp type) */
export const stampedCount = (p: BasicStampProgressInfo): number => p.stampedSlots.filter((t) => t !== 0).length;

/**
 * Where a reward's stamps go on its card: `from` the first slot stamped now (the slots before it were stamped before),
 * `to` the last one (within the card), and `stamped` the slots stamped after it. A plain status (no stamps awarded)
 * has from = stamped.
 */
export function stampRange(reward: Pick<StoreStampRewardInfo, "progress" | "stampsAwardedCount">): { from: number; to: number; stamped: number } {
  const p = reward.progress;
  const stamped = p ? stampedCount(p) : 0;
  const from = Math.max(0, stamped - reward.stampsAwardedCount);
  const to = Math.min(from + reward.stampsAwardedCount - 1, (p?.stampedSlots.length ?? 0) - 1);
  return { from, to, stamped };
}

/** The card's cumulative reward reached with the first `stamped` slots stamped (their tokens), and its total. */
export function tokensReached(card: StampCard, stamped: number): { reached: number; total: number } {
  let reached = 0;
  let total = 0;
  card.slots.forEach((s, i) => {
    total += s.tokens;
    if (i < stamped) reached += s.tokens;
  });
  return { reached, total };
}

/** The stamps a gold stamp counts as (its stamp type's settings; 0: none): the info popup's line names it. */
export const goldStampCount = (s: ServedStamps): number => s.configs.find((c) => c.type === 2)?.count ?? 0;

/** the stamp rewards a purchase answered with, waiting for the store to play them (the session's, oldest first) */
const pending = new WeakMap<object, StoreStampRewardInfo[]>();

/** Keeps a purchase's stamp rewards for the store to play when it shows again (the old ones are dropped). */
export function keepStampRewards(session: object, rewards: readonly StoreStampRewardInfo[]): void {
  if (rewards.length) pending.set(session, [...rewards]);
}

/** The next stamp reward waiting to be played, taken. */
export function takeStampReward(session: object): StoreStampRewardInfo | undefined {
  return pending.get(session)?.shift();
}
