// Claiming rewards (a mail's attachments, a quest's rewards, …): one request per thing claimed however often its
// button is tapped and however often its screen is opened again (the request out is the session's, RequestsInFlight);
// what the server granted comes back as the response's inventory delta and goes to the session's player
// (Session.applyPlayer) with whatever else the claim changed (a claimed quest leaves the player). A failed claim
// changes nothing and throws: the screen says why and its button works again.
import type { InventoryDelta } from "../gen/serverproto_pb";
import type { PlayerChange } from "../player-change";
import { sendOnce, type RequestOwner, type RequestScrim, type Sender } from "../server-requests";

/** an item the server granted, and how many */
export interface Granted {
  itemId: bigint;
  count: bigint;
}

/** The items a delta granted (a level up's own delta included), in its order; spent items are not granted. */
export function grantedItems(delta: InventoryDelta | undefined): Granted[] {
  if (!delta) return [];
  const out = delta.items.filter((i) => i.count > 0n).map((i) => ({ itemId: i.id, count: i.count }));
  return delta.playerLevelUp?.inventoryDelta ? [...out, ...grantedItems(delta.playerLevelUp.inventoryDelta)] : out;
}

/** a claim's request key: one per thing claimed (e.g. "mail <id>", "quest <id>") */
export type ClaimKey = string;

/**
 * Sends `claim` (through sendOnce, with the scrim the original shows at it) unless a claim under `key` is out ("busy"
 * then), applies its delta and `also` (the change the claim makes besides the delta, or made from the response) to the player, and returns what it granted.
 */
export function claimOnce<R extends object & { inventoryDelta?: InventoryDelta }>(
  owner: RequestOwner & { applyPlayer(change: PlayerChange): Promise<void> },
  key: ClaimKey,
  scrim: RequestScrim,
  claim: (send: Sender) => Promise<R>,
  also: Omit<PlayerChange, "delta"> | ((res: R) => Omit<PlayerChange, "delta">) = {},
): Promise<Granted[] | "busy"> {
  return sendOnce(owner, key, scrim, async (send) => {
    const res = await claim(send);
    const more = typeof also === "function" ? also(res) : also;
    await owner.applyPlayer({ ...more, ...(res.inventoryDelta ? { delta: res.inventoryDelta } : {}) });
    return grantedItems(res.inventoryDelta);
  });
}
