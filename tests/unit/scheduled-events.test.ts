import { create, type DescMessage, type Message, type MessageShape } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { GetScheduledEventsResponseSchema } from "../../src/gen/serverproto_pb";
import type { PlayerChange } from "../../src/player-change";
import { RequestsInFlight } from "../../src/requests-in-flight";
import { fetchScheduledEvents } from "../../src/screens/scheduled-events";
import { LIGHT_SCRIM, type Caller } from "../../src/server-requests";
import { fakeSession } from "../support/fake-session";

// The limited time events are read in one place, which applies the milestone rewards the server settled with them (a
// contest's end among them) and hands them to the events screen's popup.

function sessionAnswering(...answers: Parameters<typeof create<typeof GetScheduledEventsResponseSchema>>[1][]) {
  const applied: PlayerChange[] = [];
  const queue = [...answers];
  const conn: Caller = {
    call<S extends DescMessage>(_rpc: string, _req: Message): Promise<MessageShape<S>> {
      return Promise.resolve(create(GetScheduledEventsResponseSchema, queue.shift()) as unknown as MessageShape<S>);
    },
  };
  return { session: fakeSession({ conn, requests: new RequestsInFlight(), applyPlayer: async (c: PlayerChange) => void applied.push(c) }), applied };
}

describe("fetchScheduledEvents", () => {
  test("settled milestone rewards are applied once and handed on", async () => {
    const { session, applied } = sessionAnswering({ resolvedMilestoneRewards: { items: [{ id: 31n, count: 50n }] } }, {});
    const first = await fetchScheduledEvents(session, LIGHT_SCRIM);
    expect(first.settled?.items).toHaveLength(1);
    expect(applied).toHaveLength(1);
    const second = await fetchScheduledEvents(session, LIGHT_SCRIM);
    expect(second.settled).toBeNull();
    expect(applied).toHaveLength(1);
  });
});
