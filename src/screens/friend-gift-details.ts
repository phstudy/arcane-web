// A friend gift pack for one friend (a friend row's gift pack button): the friend gift pack's details popup over the
// friends screen, with the friend's card above the drops. Its buy button opens the store at the pack, where the
// server is told who gets it and the pack is bought (no friend list is asked). Closed by its close button or a tap
// outside. The pack is the store item the gamedata names as constants.storeTabs.friendGiftItemId; a store that does
// not sell it opens nothing.
import type { Screen } from "../app";
import { featureDisabled, featureId, featureUnlocked, lockedMessageKey } from "../content/lockable-features";
import { serverNow } from "../net/server-clock";
import { LIGHT_SCRIM_AT_ONCE } from "../server-requests";
import { alertPopup } from "./alert-popup";
import { avatarIcon, frameIcon, locateAvatars } from "./avatar";
import type { FriendRow } from "./friends-data";
import { popupView, type Nav } from "./nav";
import { refuse } from "./refusal";
import { storeScreen } from "./store";
import { itemView } from "./store-data";
import { StoreDetailsPopup, type GiftReceiver } from "./store-details";
import { storeState } from "./store-state";
import { storeTabId } from "./store-tab-ids";
import { exposeForTests, ViewCanvas, type Scene } from "./view-canvas";

declare global {
  interface Window {
    /** the friend gift pack's details for a friend, on pages opened with ?e2e */
    __arcaneFriendGiftDetails?: ReturnType<StoreDetailsPopup["texts"]>;
  }
}

/** the feature that opens gift packs for a friend from the friend's row */
export const FRIEND_GIFT_FEATURE = "FRIEND_GIFTING_IAP";

/**
 * A friend row's gift pack button: the pack's details for that friend, once the feature is open (closed: what opens
 * it; turned off: nothing) and the store sells the pack.
 */
export async function openFriendGiftDetails(nav: Nav, friend: FriendRow): Promise<void> {
  const session = nav.session;
  const [player, gd] = await Promise.all([session.player(), session.gamedata("inventoryItem", "lockableFeature")]);
  const feature = featureId(FRIEND_GIFT_FEATURE);
  if (!featureUnlocked(player, feature)) {
    if (!featureDisabled(player, feature)) nav.push(alertPopup(session.loc.t(lockedMessageKey(gd, player, FRIEND_GIFT_FEATURE))));
    return;
  }
  const [itemId, store] = await Promise.all([storeTabId(session, "friendGiftItemId"), storeState(session).get(LIGHT_SCRIM_AT_ONCE)]);
  const item = store.tabs.flatMap((t) => t.items).find((i) => i.id === itemId);
  if (!item) return;
  const held = (id: bigint) => player.itemInventory.filter((i) => i.id === id).reduce((n, i) => n + i.count, 0n);
  const [avatars, frames] = await Promise.all([
    locateAvatars(session.assets, gd, [friend.avatarId], avatarIcon),
    friend.frameId ? locateAvatars(session.assets, gd, [friend.frameId], frameIcon) : new Map(),
  ]);
  const receiver: GiftReceiver = {
    id: friend.id,
    name: friend.name,
    level: friend.level,
    daysSinceLogin: friend.daysSinceLogin,
    avatar: avatars.get(friend.avatarId),
    frame: friend.frameId ? frames.get(friend.frameId) : undefined,
  };
  nav.push(friendGiftDetailsScreen(itemView(item, gd, session.loc, held, serverNow()), receiver));
}

function friendGiftDetailsScreen(item: ReturnType<typeof itemView>, receiver: GiftReceiver) {
  return popupView((nav: Nav): Screen => {
    const session = nav.session;
    const view = new ViewCanvas<Scene>("friend-gift-details", "friend gift pack", true);
    /** the buy went on to the store (this popup is already off the stack) */
    let bought = false;
    const details = new StoreDetailsPopup(session, {
      get scene() {
        return view.scene;
      },
      invalidate: () => {
        view.invalidate();
        if (exposeForTests()) window.__arcaneFriendGiftDetails = details.texts();
      },
      hitsIn: (i, x, y) => view.hitsIn(i, x, y),
      refuse: (text) => refuse(session.assets, view, text),
      buy: (v) => {
        bought = true;
        nav.back();
        nav.push((n) => storeScreen(n, { item: v.id, purchase: v.id, giftTo: receiver.id }));
      },
      now: serverNow,
    });
    view.run(
      async () => ({ trees: [], images: new Map() }),
      "the friend gift pack",
      (e) => nav.log(e),
      () => details.show(item, true, receiver).catch((e: unknown) => nav.log(e)),
    );
    view.onPointer({
      drag: (dy) => void details.scrollBy(-dy),
      wheel: (dy) => void details.scrollBy(dy),
      tap(x, y) {
        if (!details.open) return;
        details.tap(x, y);
        if (!details.open && !bought) nav.back(); // closed by its close button or a tap outside
      },
    });
    view.afterDraw = (laid) => details.measure(laid);
    return {
      el: view.el,
      dispose() {
        details.close();
        view.dispose();
        delete window.__arcaneFriendGiftDetails;
      },
    };
  });
}
