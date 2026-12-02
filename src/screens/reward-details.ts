// A reward list's item, tapped, opens the item's details over the screen (the screen's item details popup, the one its
// header's items open), marked VIP-only when the list shows it so. One rule for every list that opens details: the
// list items are marked as they are bound (reward-items.ts markReward), and a screen whose lists open details takes
// their taps with rewardDetailsTaps.
import { headerEnergy } from "./header-energy";
import type { Nav } from "./nav";
import { rewardIn } from "./reward-items";
import type { Scene, ViewCanvas } from "./view-canvas";

/**
 * Taps on a reward list item of the view (the topmost graphic under the tap is in one) open its item's details, with
 * the list's VIP flag. Returns the function that stops it.
 */
export function rewardDetailsTaps<S extends Scene>(nav: Nav, view: ViewCanvas<S>): () => void {
  return view.interceptTaps((x, y) => {
    const at = view.raycastAt(x, y);
    const reward = at && rewardIn(at.path);
    if (!reward) return false;
    void headerEnergy(nav, view)
      .details.show(reward.itemId, { vip: reward.vip })
      .catch((e: unknown) => nav.log(e));
    return true;
  });
}
