// The limited time events (get_scheduled_events), read in one place: milestone rewards the server settled by itself
// (reached, not claimed before their time ran out) arrive once, with whichever events answer comes first, and are
// applied to the player here, so no reader of the events drops them. The events screen also shows them (its settled
// rewards popup); other readers only apply them, as the game does.
import { create } from "@bufbuild/protobuf";
import type { Session } from "../app";
import { GetScheduledEventsRequestSchema, GetScheduledEventsResponseSchema, type GetScheduledEventsResponse, type InventoryDelta } from "../gen/serverproto_pb";
import { read, type RequestScrim } from "../server-requests";

/** the events answer and the rewards the server settled with it (none: nothing settled) */
export async function fetchScheduledEvents(session: Pick<Session, "applyPlayer">, scrim: RequestScrim): Promise<{ res: GetScheduledEventsResponse; settled: InventoryDelta | null }> {
  const res = await read(session, "get_scheduled_events", create(GetScheduledEventsRequestSchema, {}), GetScheduledEventsResponseSchema, scrim);
  const settled = res.resolvedMilestoneRewards?.items.length ? res.resolvedMilestoneRewards : null;
  if (settled) await session.applyPlayer({ delta: settled });
  return { res, settled };
}
