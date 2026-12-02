import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { InventoryDeltaSchema } from "../../src/gen/serverproto_pb";
import type { PlayerChange } from "../../src/player-change";
import { RequestsInFlight } from "../../src/requests-in-flight";
import { claimOnce, grantedItems } from "../../src/screens/reward-claims";
import { fakeSession } from "../support/fake-session";
import { LIGHT_SCRIM } from "../../src/server-requests";

const delta = create(InventoryDeltaSchema, {
  items: [{ id: 31n, count: 10n }, { id: 13n, count: -5n }],
  playerLevelUp: { playerLevel: 5n, inventoryDelta: { items: [{ id: 30n, count: 20n }] } },
});

function owner() {
  const applied: PlayerChange[] = [];
  return { applied, o: fakeSession({ conn: { call: async () => ({}) } as never, requests: new RequestsInFlight(), applyPlayer: async (c: PlayerChange) => void applied.push(c) }) };
}

describe("claimOnce", () => {
  test("what a delta granted: positive counts, the level up's delta after", () => {
    expect(grantedItems(delta)).toEqual([
      { itemId: 31n, count: 10n },
      { itemId: 30n, count: 20n },
    ]);
    expect(grantedItems(undefined)).toEqual([]);
  });

  test("one request per key: a second claim while the first is out is busy; the delta and the extra change reach the player", async () => {
    const { o, applied } = owner();
    let answer!: (v: { inventoryDelta: typeof delta }) => void;
    const first = claimOnce(o, "quest 7", LIGHT_SCRIM, () => new Promise<{ inventoryDelta: typeof delta }>((r) => (answer = r)), { claimedActivity: { id: 7n, at: 3n } });
    expect(await claimOnce(o, "quest 7", LIGHT_SCRIM, async () => ({}))).toBe("busy");
    answer({ inventoryDelta: delta });
    expect(await first).toHaveLength(2);
    expect(applied).toEqual([{ claimedActivity: { id: 7n, at: 3n }, delta }]);
    expect(o.requests.has("quest 7")).toBe(false);
  });

  test("a failed claim changes nothing and frees its key", async () => {
    const { o, applied } = owner();
    await expect(claimOnce(o, "mail a", LIGHT_SCRIM, async () => Promise.reject(new Error("BAD_REQUEST")))).rejects.toThrow("BAD_REQUEST");
    expect(applied).toEqual([]);
    expect(o.requests.has("mail a")).toBe(false);
  });
});
