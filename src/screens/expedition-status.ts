// The club expedition's status (get_expedition_status), read in one place: a milestone the server settled with the
// answer arrives as an inventory delta (once, to whichever request the server answers first), and is applied to the
// player here, so the badge feed and the expedition screens never differ in who updates the player; the expedition
// screens shown then hear of it (onExpeditionSettled) and show the settled rewards popup.
import { create } from "@bufbuild/protobuf";
import type { Session } from "../app";
import { ExpeditionStatusRequestSchema, ExpeditionStatusResponseSchema, type ExpeditionStatus, type InventoryDelta } from "../gen/serverproto_pb";
import { LIGHT_SCRIM, read } from "../server-requests";

export async function fetchExpeditionStatus(session: Pick<Session, "applyPlayer">): Promise<ExpeditionStatus | undefined> {
  const r = await read(session, "get_expedition_status", create(ExpeditionStatusRequestSchema, {}), ExpeditionStatusResponseSchema, LIGHT_SCRIM);
  const settled = r.resolvedMilestoneRewards;
  if (settled?.items.length) {
    await session.applyPlayer({ delta: settled });
    for (const cb of [...(listeners.get(session) ?? [])]) cb(settled);
  }
  return r.status;
}

const listeners = new WeakMap<object, Set<(delta: InventoryDelta) => void>>();

/** Hears the milestone rewards the server settles with an expedition status answer; returns the stop. */
export function onExpeditionSettled(session: object, cb: (delta: InventoryDelta) => void): () => void {
  let set = listeners.get(session);
  if (!set) listeners.set(session, (set = new Set()));
  set.add(cb);
  return () => set.delete(cb);
}
