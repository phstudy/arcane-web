// Buying a store item (from the store, a special offer popup, or OPEN AGAIN after a pack opening): one request per
// item however often its button is tapped (the request out is the session's), the purchase's inventory delta applied to
// the session's player, the store the server answers with kept, and the items granted handed to the pack opening. The
// request says whether the stamps feature shows; the stamps a purchase put on the card wait for the store to play them.
// A failed purchase changes nothing and throws: the screen says why.
import { create } from "@bufbuild/protobuf";
import type { Session } from "../app";
import { BuyStoreItemRequestSchema, BuyStoreItemResponseSchema, type BuyStoreItemResponse } from "../gen/serverproto_pb";
import { claimOnce } from "./reward-claims";
import { storeState } from "./store-state";
import { keepStampRewards, servedStampsOf, showStamps } from "./stamps-data";
import { LIGHT_SCRIM_AT_ONCE } from "../server-requests";

export interface Purchase {
  granted: { itemId: bigint; count: bigint }[];
  response: BuyStoreItemResponse;
  /** the player's level before the purchase (a level up's popup lists what the levels in between unlocked) */
  levelBefore: number;
}

/**
 * Buys `itemId`, paid with `costItemId` (0: its own price; a free item has none). A friend gift pack is bought the same
 * way, without its gift id (the game sends that only with a store-platform purchase): the server gives the pack to
 * the friend chosen last. "busy" while a purchase of it is out.
 */
export async function buyItem(session: Pick<Session, "conn" | "requests" | "applyPlayer" | "player" | "assets">, itemId: bigint, costItemId: bigint): Promise<Purchase | "busy"> {
  let response: BuyStoreItemResponse | undefined;
  const levelBefore = Number((await session.player()).level);
  const isStampsFeatureEnabled = showStamps(await servedStampsOf(session).catch(() => null));
  const granted = await claimOnce(session, `store ${itemId}`, LIGHT_SCRIM_AT_ONCE, async (send) => {
    response = await send.call("buy_store_item", create(BuyStoreItemRequestSchema, { storeItemId: itemId, costItemId, isStampsFeatureEnabled }), BuyStoreItemResponseSchema);
    return response;
  });
  if (granted === "busy" || !response) return "busy";
  if (response.refreshedStore) storeState(session).replace(response.refreshedStore);
  keepStampRewards(session, response.storeStampRewards);
  return { granted, response, levelBefore };
}
