// Home's club requests gift box: how many of the club's support requests the player can
// still fulfil, shown while there is at least one; a tap opens the club's REQUESTS. Counted when the home screen
// loads (from the club's requests the server holds: home_club_donations), as the game counts them then.
import type { ClubSupportRequest } from "../gen/serverproto_pb";
import { ClubSupportRequestState } from "../gen/serverproto_pb";
import { grouped } from "../ui/number-format";
import { setActive, setText, textOf, type UiTree } from "../ui/tree";

const BOX = "Overlay Canvas/Club Support";
export const HOME_CLUB_SUPPORT = { container: BOX, button: `${BOX}/Club Support Button`, count: `${BOX}/Club Support Button/Text` } as const;

/** The club's support requests the player can fulfil: another member's, not fulfilled yet and not expired at `now`
 *  (epoch seconds). */
export function clubSupportCount(requests: readonly ClubSupportRequest[], playerId: string, now: number): number {
  return requests.filter((r) => r.owner?.id !== playerId && r.state === ClubSupportRequestState.UNFULFILLED && now < Number(r.expiryTimestamp)).length;
}

/** The gift box: shown with its count while the count is above zero, hidden otherwise. */
export function applyHomeClubSupport(view: UiTree, count: number): void {
  const root = view.root;
  setActive(root.find(HOME_CLUB_SUPPORT.container), count > 0);
  setText(root.find(HOME_CLUB_SUPPORT.count), grouped(count));
}

/** what the gift box shows: its count, or null while hidden */
export function homeClubSupportText(view: UiTree): string | null {
  const root = view.root;
  return root.find(HOME_CLUB_SUPPORT.container).active ? textOf(root.find(HOME_CLUB_SUPPORT.count)) : null;
}
