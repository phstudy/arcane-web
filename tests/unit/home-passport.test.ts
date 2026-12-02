import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { Session } from "../../src/app";
import type { Assets } from "../../src/content/assets";
import { Gamedata } from "../../src/content/gamedata";
import { Loc } from "../../src/content/loc";
import { InventoryDeltaSchema, PassportSeasonLevelUpSchema, PlayerResponseSchema, PlayerSchema } from "../../src/gen/serverproto_pb";
import type { Connection } from "../../src/net/connection";
import { homePassport } from "../../src/screens/home-passport";
import { PASSPORT_FEATURE } from "../../src/screens/passport-data";

const NOW = 1_800_000_000;
const SEASON = { id: 7, nameKey: "S", passportItem: 100, xpItem: 300, homeShowcaseImage: "a/show", levelRewards: [], weeks: [] };

/** a session on a stand-in server: one active season (the served windows), the player's features as given */
function session(features: bigint[]) {
  const conn = {
    close() {},
    call: async () => create(PlayerResponseSchema, { player: create(PlayerSchema, { unlockedFeatures: features }) }),
    onPush: () => () => {},
    gamedataDelta: async () => new Uint8Array([1]),
  } as unknown as Connection;
  const loc = new Loc(new Map());
  const assets = {
    close() {},
    seasonWindows: async () => [{ id: 7n, begin: NOW - 86400, end: NOW + 86400 }],
    named: async (bundle: string) => ({ bundle, pathId: 1n }),
    tables: async () => ({ passportSeason: [SEASON], constants: [{}], inventoryItem: [{ id: 100, icon: "a/gold" }] }),
  } as unknown as Assets;
  const s = new Session(conn, assets, loc);
  s.gamedata = (...t: string[]) => Gamedata.load(assets, loc, t);
  return s;
}
const payout = () => create(InventoryDeltaSchema, { passportSeasonLevelUp: create(PassportSeasonLevelUpSchema, { inventoryDelta: create(InventoryDeltaSchema, { items: [{ id: 31n, count: 20n }] }) }) });

describe("the home screen's passholder entries", () => {
  test("tiers paid while the player was elsewhere: home is handed them for its popup, which takes them", async () => {
    const s = session([BigInt(PASSPORT_FEATURE)]);
    await s.applyPlayer({ delta: payout() });
    const home = await homePassport(s, NOW);
    expect(home?.season.id).toBe(7);
    expect(home?.locked).toBe(false);
    expect(home?.levelUp?.inventoryDelta?.items.map((i) => i.count)).toEqual([20n]);
    expect(s.pendingPassportLevelUp).toBeDefined(); // until its popup shows
    s.takePassportLevelUp();
    expect((await homePassport(s, NOW))?.levelUp).toBeUndefined(); // shown once
  });

  test("below the feature's level the entries show it locked and nothing is taken", async () => {
    const s = session([]);
    await s.applyPlayer({ delta: payout() });
    const home = await homePassport(s, NOW);
    expect(home).toMatchObject({ locked: true, levelUp: undefined });
    expect(s.pendingPassportLevelUp).toBeDefined();
  });

  test("no season running: nothing to show", async () => {
    expect(await homePassport(session([BigInt(PASSPORT_FEATURE)]), NOW + 2 * 86400)).toBeNull();
  });
});
