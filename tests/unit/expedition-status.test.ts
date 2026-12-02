import { create, type DescMessage, type Message, type MessageShape } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { ExpeditionStatusResponseSchema } from "../../src/gen/serverproto_pb";
import type { PlayerChange } from "../../src/player-change";
import { fetchExpeditionStatus, onExpeditionSettled } from "../../src/screens/expedition-status";
import type { Caller } from "../../src/server-requests";
import { RequestsInFlight } from "../../src/requests-in-flight";
import { fakeSession } from "../support/fake-session";

// The expedition status is read in one place, which applies the milestone rewards the server settled with it: the
// badge feed and the expedition screens both go through it.

function sessionAnswering(...answers: Parameters<typeof create<typeof ExpeditionStatusResponseSchema>>[1][]) {
  const applied: PlayerChange[] = [];
  const queue = [...answers];
  const conn: Caller = {
    call<S extends DescMessage>(_rpc: string, _req: Message): Promise<MessageShape<S>> {
      return Promise.resolve(create(ExpeditionStatusResponseSchema, queue.shift()) as unknown as MessageShape<S>);
    },
  };
  return { session: fakeSession({ conn, requests: new RequestsInFlight(), applyPlayer: async (c: PlayerChange) => void applied.push(c) }), applied };
}

describe("fetchExpeditionStatus", () => {
  test("the settled milestone rewards are applied once, with the answer that carries them", async () => {
    const { session, applied } = sessionAnswering({ resolvedMilestoneRewards: { items: [{ id: 13n, count: 500n }] } }, {});
    await fetchExpeditionStatus(session);
    expect(applied).toHaveLength(1);
    expect(applied[0]!.delta?.items).toHaveLength(1);
    await fetchExpeditionStatus(session); // the next answer carries none
    expect(applied).toHaveLength(1);
  });

  test("no rewards, nothing applied", async () => {
    const { session, applied } = sessionAnswering({});
    expect(await fetchExpeditionStatus(session)).toBeUndefined();
    expect(applied).toEqual([]);
  });

  test("the expedition screens shown hear of the settled rewards (until they stop listening)", async () => {
    const rewards = { resolvedMilestoneRewards: { items: [{ id: 13n, count: 500n }] } };
    const { session } = sessionAnswering(rewards, rewards);
    const heard: unknown[] = [];
    const stop = onExpeditionSettled(session, (d) => heard.push(d));
    await fetchExpeditionStatus(session);
    expect(heard).toHaveLength(1);
    stop();
    await fetchExpeditionStatus(session);
    expect(heard).toHaveLength(1);
  });
});
