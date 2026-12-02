// The friend list as the friends screen holds it, from the server's friends_list: one row per friend or invite, sorted
// with received invites first, then sent ones, then friends, each by name; the tab a row belongs to (FRIENDS: friends,
// INVITES: received / sent); whether a free gift can be claimed from or sent to a friend, and for the whole list (the
// CLAIM ALL / GIFT ALL buttons); and what a gift claim or send answered, applied to the rows. Times are epoch seconds.
import { FriendStatus, PlayerAvailabilityStatus, SocialGrantItemActionStatus, type Friend, type PlayerProfileSimple, type SocialGrantItemStatus } from "../gen/serverproto_pb";

export interface FriendRow {
  id: string;
  name: string;
  level: bigint;
  avatarId: bigint;
  frameId: bigint;
  clubName: string;
  daysSinceLogin: bigint;
  status: FriendStatus;
  /** free gifts this friend sent that wait to be claimed */
  toClaim: number;
  /** a free gift can still be sent to this friend today */
  canGift: boolean;
  /** takes friendly brawl challenges now */
  available: boolean;
  /** friendly brawl invites from this friend the player missed */
  invitesMissed: number;
  /** a friendly brawl challenge the player sent this friend, still open */
  challengeSent: boolean;
  /** a friendly brawl challenge from this friend, still open */
  challengeReceived: boolean;
  /** that challenge's battle is under way (the player can resume it) */
  challengeActive: boolean;
  /** the open challenge's id (sent or received; "" none) */
  challengeId: string;
  /** the friend's profile as the server sent it (a challenge's lobby shows it) */
  profile: PlayerProfileSimple;
}

/** the screen's lists: friends, invites received (pending), invites sent; in the friendly brawl list, the challenges */
export type FriendsTab = "friends" | "received" | "sent" | "challenges";

const TAB_STATUS: Record<Exclude<FriendsTab, "challenges">, FriendStatus> = {
  friends: FriendStatus.FRIEND,
  received: FriendStatus.PENDING_SELF_ACCEPT,
  sent: FriendStatus.PENDING_FRIEND_ACCEPT,
};

/** received invites first, then sent ones, then friends; each by name (ordinal, as the server's names compare) */
export function compareRows(a: FriendRow, b: FriendRow): number {
  if (a.status !== b.status) return b.status - a.status;
  return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
}

function rowsFrom(friends: readonly Friend[]): FriendRow[] {
  return friends
    .filter((f) => f.profile && f.status !== FriendStatus.INVALID_afc9)
    .map((f) => {
      const p = f.profile!;
      return {
        id: p.id,
        name: p.username,
        level: p.level,
        avatarId: p.avatarId,
        frameId: p.frameId,
        clubName: p.clubName,
        daysSinceLogin: p.daysSinceLastLogin,
        status: f.status,
        toClaim: f.socialInfo?.countOfItemsToClaim ?? 0,
        canGift: f.socialInfo?.canFriendGrantItem ?? false,
        available: p.availabilityStatus === PlayerAvailabilityStatus.PLAYER_AVAILABLE,
        invitesMissed: f.socialPvpStats?.invitesMissed ?? 0,
        challengeSent: (f.socialPvpStats?.activeInviteSent ?? "") !== "",
        challengeReceived: (f.socialPvpStats?.activeInviteReceived ?? "") !== "",
        challengeActive: f.socialPvpStats?.isChallengeActive ?? false,
        challengeId: f.socialPvpStats?.activeInviteReceived || f.socialPvpStats?.activeInviteSent || "",
        profile: p,
      };
    });
}

/** the friend list's rows, sorted (compareRows) */
export const friendRows = (friends: readonly Friend[]): FriendRow[] => rowsFrom(friends).sort(compareRows);

/** the friendly brawl list's rows (social_pvp_challenges): in the server's order */
export const brawlRows = (friends: readonly Friend[]): FriendRow[] => rowsFrom(friends);

/** a tab's rows: by status; the challenges, the friends with a challenge open either way */
export const rowsOf = (rows: readonly FriendRow[], tab: FriendsTab): FriendRow[] =>
  rows.filter((r) => (tab === "challenges" ? r.challengeSent || r.challengeReceived : r.status === TAB_STATUS[tab]));

/** a friend row's friendly brawl buttons: CHALLENGE without a challenge open, else the open challenge's answers */
export function brawlButtons(r: Pick<FriendRow, "challengeSent" | "challengeReceived" | "challengeActive">): ("challenge" | "cancel" | "accept" | "reject" | "resume")[] {
  if (r.challengeReceived) return [r.challengeActive ? "resume" : "accept", "reject"];
  if (r.challengeSent) return ["cancel", "resume"];
  return ["challenge"];
}

/** whether anything waits for CLAIM ALL / GIFT ALL (friends only) */
export function giftState(rows: readonly FriendRow[]): { anyToClaim: boolean; anyToGift: boolean } {
  const friends = rowsOf(rows, "friends");
  return { anyToClaim: friends.some((r) => r.toClaim > 0), anyToGift: friends.some((r) => r.canGift) };
}


export type GiftWay = "send" | "claim";

/**
 * Applies a gift request's per-friend answers to the rows (a friend sent to cannot be sent to again today, a claimed
 * friend has nothing left to claim) and says what the screen tells the player: "sent" after a successful send, nothing
 * after a successful claim (the header shows the new count), "maxed" when every claim hit the currency's cap, "failed"
 * when nothing succeeded otherwise.
 */
export function applyGiftAnswers(rows: FriendRow[], way: GiftWay, answers: readonly SocialGrantItemStatus[]): "sent" | "maxed" | "failed" | null {
  let ok = false;
  let capped = false;
  for (const a of answers) {
    const row = rows.find((r) => r.id === a.playerId);
    if (a.status === SocialGrantItemActionStatus.SUCCESS_a937) {
      ok = true;
      if (row && way === "send") row.canGift = false;
      if (row && way === "claim") row.toClaim = 0;
    } else if (a.status === SocialGrantItemActionStatus.CAP_LIMIT_REACHED) capped = true;
  }
  if (!ok) return capped ? "maxed" : "failed";
  return way === "send" ? "sent" : null;
}
