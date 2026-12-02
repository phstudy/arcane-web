import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { Session } from "../../src/app";
import type { Assets } from "../../src/content/assets";
import { Loc } from "../../src/content/loc";
import { InventoryDeltaSchema, InventoryItemSchema, PassportSeasonLevelUpSchema, PlayerResponseSchema, PlayerSchema } from "../../src/gen/serverproto_pb";
import type { Connection } from "../../src/net/connection";
import { applyChange } from "../../src/player-change";

const XP = 300n;
const GEMS = 31n;
const item = (id: bigint, count: bigint) => create(InventoryItemSchema, { id, count });

/** a response's delta: 500 season XP, and the tier rewards the server paid with it */
const delta = () =>
  create(InventoryDeltaSchema, {
    items: [item(XP, 500n)],
    passportSeasonLevelUp: create(PassportSeasonLevelUpSchema, { inventoryDelta: create(InventoryDeltaSchema, { items: [item(GEMS, 20n), item(13n, 200n)] }) }),
  });

describe("passholder tier rewards in a delta", () => {
  test("the rewards the server paid with a tier reach the player with the rest of the delta", () => {
    const p = create(PlayerSchema, { itemInventory: [item(GEMS, 100n)] });
    applyChange(p, { delta: delta() });
    const count = (id: bigint) => p.itemInventory.find((i) => i.id === id)?.count;
    expect(count(XP)).toBe(500n);
    expect(count(GEMS)).toBe(120n);
    expect(count(13n)).toBe(200n);
  });

  test("the session keeps the tiers paid until a screen takes them for their popup", async () => {
    const conn = { close() {}, call: async () => create(PlayerResponseSchema, { player: create(PlayerSchema, {}) }), onPush: () => () => {} } as unknown as Connection;
    const s = new Session(conn, { close() {} } as unknown as Assets, new Loc(new Map()));
    await s.applyPlayer({ delta: create(InventoryDeltaSchema, { items: [item(GEMS, 1n)] }) });
    expect(s.pendingPassportLevelUp).toBeUndefined();
    await s.applyPlayer({ delta: delta() });
    const up = s.takePassportLevelUp();
    expect(up?.inventoryDelta?.items.map((i) => i.count)).toEqual([20n, 200n]);
    expect(s.takePassportLevelUp()).toBeUndefined();
  });
});

describe("payouts and buying", () => {
  const session = (call: () => Promise<unknown>) =>
    new Session({ close() {}, call, onPush: () => () => {} } as unknown as Connection, { close() {} } as unknown as Assets, new Loc(new Map()));
  const playerCall = async () => create(PlayerResponseSchema, { player: create(PlayerSchema, {}) });

  test("a second payout before the popup is shown adds its rewards to the pending one (none is lost)", async () => {
    const s = session(playerCall);
    await s.applyPlayer({ delta: delta() });
    await s.applyPlayer({ delta: delta() });
    expect(s.takePassportLevelUp()?.inventoryDelta?.items.map((i) => i.count)).toEqual([20n, 200n, 20n, 200n]);
  });

  test("a tier is bought once however often BUY is pressed; the request is the session's while it is out", async () => {
    const { buyPassportLevel, BUY_LEVEL } = await import("../../src/screens/passport-purchase");
    let release: (() => void) | undefined;
    let sent = 0;
    const s = session(async () => {
      sent++;
      if (sent === 1) return create(PlayerResponseSchema, { player: create(PlayerSchema, {}) });
      await new Promise<void>((r) => (release = r));
      return { inventoryDelta: delta() };
    });
    await s.player();
    const seen: boolean[] = [];
    s.requests.watch(BUY_LEVEL, (out) => seen.push(out));
    const first = buyPassportLevel(s);
    expect(await buyPassportLevel(s)).toBe("busy"); // a second press (or a reopened screen) while it is out
    expect(s.requests.has(BUY_LEVEL)).toBe(true);
    while (!release) await Promise.resolve();
    release!();
    expect(await first).toBe("bought");
    expect(sent).toBe(2);
    expect(s.requests.has(BUY_LEVEL)).toBe(false);
    expect(seen).toEqual([true, false]);
    expect(s.pendingPassportLevelUp).toBeDefined(); // its popup comes next
  });
});
