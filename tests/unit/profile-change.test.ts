import { create, toBinary } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { Session } from "../../src/app";
import type { Assets } from "../../src/content/assets";
import { Loc } from "../../src/content/loc";
import {
  DynamicMessageSchema,
  DynamicMessageType,
  PlayerCollectionPowerUpdatedSchema,
  PlayerResponseSchema,
  PlayerSchema,
  type DynamicMessage,
} from "../../src/gen/serverproto_pb";
import type { Connection } from "../../src/net/connection";
import { applyChange } from "../../src/player-change";

describe("profile changes", () => {
  test("a profile change sets only what it names", () => {
    const p = create(PlayerSchema, { username: "Old", avatarId: 1n, profileFrameId: 2n, collectionPower: 5n });
    applyChange(p, { profile: { username: "New", avatarId: 7n } });
    expect([p.username, p.avatarId, p.profileFrameId, p.collectionPower]).toEqual(["New", 7n, 2n, 5n]);
    applyChange(p, { profile: { frameId: 0n } });
    expect(p.profileFrameId).toBe(0n);
  });

  test("the server's summoner score push reaches the session's player", async () => {
    const listeners: ((m: DynamicMessage) => void)[] = [];
    const conn = {
      close() {},
      call: async () => create(PlayerResponseSchema, { player: create(PlayerSchema, { collectionPower: 10n }) }),
      onPush: (cb: (m: DynamicMessage) => void) => (listeners.push(cb), () => {}),
    } as unknown as Connection;
    const s = new Session(conn, { close() {} } as unknown as Assets, new Loc(new Map()));
    const p = await s.player();
    let told = 0;
    s.onPlayerChange(() => told++);
    const payload = toBinary(PlayerCollectionPowerUpdatedSchema, create(PlayerCollectionPowerUpdatedSchema, { collectionPower: 4321n }));
    for (const l of listeners) l(create(DynamicMessageSchema, { type: DynamicMessageType.PLAYER_COLLECTION_POWER_DYNAMIC_MESSAGE, payload }));
    await s.player();
    expect(p.collectionPower).toBe(4321n);
    expect(told).toBe(1);
  });
});
