import { create, toBinary } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import {
  BuyStoreItemResponseSchema,
  DynamicMessageSchema,
  DynamicMessageType,
  ExpireRpcCacheMessageSchema,
  PlayerSchema,
  StoreResponseSchema,
  type DynamicMessage,
} from "../../src/gen/serverproto_pb";
import { applyChange } from "../../src/player-change";
import { RequestsInFlight } from "../../src/requests-in-flight";
import { packOf } from "../../src/screens/pack-opening";
import { buyItem } from "../../src/screens/store-purchase";
import { storeState } from "../../src/screens/store-state";
import { fakeSession } from "../support/fake-session";

/** a connection stand-in: answers `store` and `buy_store_item`, counts the calls, delivers pushes */
function fakeConn() {
  const pushes = new Set<(m: DynamicMessage) => void>();
  const calls: string[] = [];
  let release: () => void = () => {};
  const conn = {
    calls,
    push: (m: DynamicMessage) => pushes.forEach((f) => f(m)),
    hold: () => new Promise<void>((r) => (release = r)),
    release: () => release(),
    gate: undefined as Promise<void> | undefined,
    onPush(f: (m: DynamicMessage) => void) {
      pushes.add(f);
      return () => pushes.delete(f);
    },
    async call(name: string) {
      calls.push(name);
      if (name === "store") return create(StoreResponseSchema, { tabs: [{ id: BigInt(calls.length) }] });
      await conn.gate;
      return create(BuyStoreItemResponseSchema, {
        inventoryDelta: { items: [{ id: 31n, count: -800n }, { id: 77n, count: 2n }] },
        refreshedStore: { tabs: [{ id: 99n }] },
      });
    },
  };
  return conn;
}

const push = (type: DynamicMessageType, payload: Uint8Array) => create(DynamicMessageSchema, { type, payload });

describe("store state", () => {
  test("the store is asked once, kept, asked again after the server expires it", async () => {
    const conn = fakeConn();
    const s = storeState(fakeSession({ conn }) as never);
    expect((await s.get(null)).tabs[0]!.id).toBe(1n);
    await s.get(null);
    expect(conn.calls).toEqual(["store"]);
    conn.push(push(DynamicMessageType.EXPIRE_RPC_CACHE_MESSAGE, toBinary(ExpireRpcCacheMessageSchema, create(ExpireRpcCacheMessageSchema, { rpcName: "pvp" }))));
    await s.get(null);
    expect(conn.calls).toEqual(["store"]);
    conn.push(push(DynamicMessageType.EXPIRE_RPC_CACHE_MESSAGE, toBinary(ExpireRpcCacheMessageSchema, create(ExpireRpcCacheMessageSchema, { rpcName: "store" }))));
    expect((await s.get(null)).tabs[0]!.id).toBe(2n);
  });

  test("a purchase goes out once however often it is asked, applies its delta and keeps the store it answers with", async () => {
    const conn = fakeConn();
    const player = create(PlayerSchema, { itemInventory: [{ id: 31n, count: 1000n }] });
    const session = fakeSession({ conn, requests: new RequestsInFlight(), player: async () => player, applyPlayer: async (c: Parameters<typeof applyChange>[1]) => applyChange(player, c) });
    conn.gate = conn.hold();
    const first = buyItem(session as never, 7n, 31n);
    const second = await buyItem(session as never, 7n, 31n);
    expect(second).toBe("busy");
    conn.release();
    const got = await first;
    expect(conn.calls).toEqual(["buy_store_item"]);
    expect(got !== "busy" && got.granted).toEqual([{ itemId: 77n, count: 2n }]);
    expect(player.itemInventory.find((i) => i.id === 31n)!.count).toBe(200n);
    expect((await storeState(session as never).get(null)).tabs[0]!.id).toBe(99n);
  });

  test("the VIP end the server pushes reaches the player", () => {
    const player = create(PlayerSchema, {});
    applyChange(player, { vipExpire: 1_800_000_000n });
    expect(player.vipExpireTimestamp).toBe(1_800_000_000n);
  });

  test("a purchase that levelled the player up opens its pack with the level up to show after it", () => {
    const response = create(BuyStoreItemResponseSchema, { inventoryDelta: { items: [{ id: 77n, count: 1n }], playerLevelUp: { playerLevel: 5n, inventoryDelta: { items: [{ id: 31n, count: 25n }] } } } });
    const pack = packOf({ granted: [{ itemId: 77n, count: 1n }], response, levelBefore: 4 }, 9n);
    expect(pack.again).toBe(9n);
    expect(pack.levelUp?.from).toBe(4);
    expect(pack.levelUp?.up.playerLevel).toBe(5n);
    expect(packOf({ granted: [], response: create(BuyStoreItemResponseSchema, {}), levelBefore: 4 }, 9n).levelUp).toBeUndefined();
  });

  test("a purchase's conversions go to its pack (its cards deal what was converted)", () => {
    const response = create(BuyStoreItemResponseSchema, { inventoryDelta: { items: [{ id: 50n, count: 30n }], itemConversions: [{ from: { id: 7n, count: 3n }, to: { id: 50n, count: 30n } }] } });
    const pack = packOf({ granted: [{ itemId: 50n, count: 30n }], response, levelBefore: 4 }, 9n);
    expect(pack.conversions).toEqual([{ from: { itemId: 7n, count: 3n }, to: { itemId: 50n, count: 30n } }]);
  });
});
