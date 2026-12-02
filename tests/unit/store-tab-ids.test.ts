import { expect, test, vi } from "vitest";
import { Gamedata } from "../../src/content/gamedata";
import { Loc } from "../../src/content/loc";
import type { Nav } from "../../src/screens/nav";

// The store tabs opened by name: their ids come from the gamedata (home's VIP button opens the VIP tab). GIFT GEMS (a
// club member's choices, the club war's registered members) opens the store at the friend gift pack, the store item
// the gamedata names as constants.storeTabs.friendGiftItemId.
vi.mock("../../src/screens/store", () => ({ storeScreen: (_n: unknown, options: unknown) => ({ store: options }) }));
const { openFriendGiftPack, storeTabIdIn } = await import("../../src/screens/store-tab-ids");

test("a named tab's id is the gamedata's; 0 when the content set names none", async () => {
  const gd = await Gamedata.load({ tables: async () => ({ constants: [{ storeTabs: { vipTab: 5918528553057363, passportTab: 77 } }] }) }, new Loc(new Map()), ["constants"]);
  expect(storeTabIdIn(gd, "vipTab")).toBe(5918528553057363n);
  expect(storeTabIdIn(gd, "passportTab")).toBe(77n);
  const none = await Gamedata.load({ tables: async () => ({ constants: [{}] }) }, new Loc(new Map()), ["constants"]);
  expect(storeTabIdIn(none, "vipTab")).toBe(0n);
});

test("GIFT GEMS opens the store at the friend gift pack", async () => {
  const gd = await Gamedata.load({ tables: async () => ({ constants: [{ storeTabs: { vipTab: 7, friendGiftItemId: 8514892599689522 } }] }) }, new Loc(new Map()), ["constants"]);
  const pushed: unknown[] = [];
  const nav = { session: { gamedata: async () => gd }, push: (make: (n: Nav) => unknown) => pushed.push(make(nav)) } as unknown as Nav;
  await openFriendGiftPack(nav);
  expect(pushed).toEqual([{ store: { item: 8514892599689522n } }]);
});
