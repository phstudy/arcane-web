// The store tabs and items the game opens by name: their ids are in the gamedata (constants.storeTabs), so the
// passholder upgrade opens the passholder tab, home's VIP button the VIP tab and a GIFT GEMS button the friend gift
// pack, whatever ids the content set gives them.
import type { Session } from "../app";
import type { Gamedata } from "../content/gamedata";
import type { Nav } from "./nav";

/** the named tabs (and the friend gift pack, a store item) of constants.storeTabs this client opens */
export type StoreTabName = "passportTab" | "vipTab" | "friendGiftItemId";

/** The id of the named store tab or item (0n: the content set names none). */
export function storeTabIdIn(gd: Pick<Gamedata, "single">, name: StoreTabName): bigint {
  const tabs = gd.single("constants").storeTabs as Record<string, unknown> | undefined;
  return BigInt(Number(tabs?.[name] ?? 0));
}

/** The id of the named store tab or item, from the session's gamedata. */
export async function storeTabId(session: Pick<Session, "gamedata">, name: StoreTabName): Promise<bigint> {
  return storeTabIdIn(await session.gamedata("constants"), name);
}

/**
 * A GIFT GEMS button (a club member's choices, the club war's registered members): the store opened at the friend
 * gift pack, whose purchase then asks which friend gets it (friend-gift.ts).
 */
export function openFriendGiftPack(nav: Nav): Promise<void> {
  return Promise.all([storeTabId(nav.session, "friendGiftItemId"), import("./store")]).then(([item, { storeScreen }]) => nav.push((n) => storeScreen(n, { item })));
}
