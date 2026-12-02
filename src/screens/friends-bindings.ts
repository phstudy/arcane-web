// What the friends screen shows, bound onto ui_view_socialtabview (the social section's tab column and its title),
// ui_view_friendsview (the friend list, the invites, the player search) and the currency header: the rows of the shown
// list (name, level, last login, club, the CLAIM / GIFT buttons of a friend, CANCEL of a sent invite, ACCEPT / REJECT
// of a received one), the friend count against the list's size, CLAIM ALL and GIFT ALL (the time until the next gift
// day once every friend got one), the INVITES badge, the search results, and the friend coins in the header. Paths
// start below each prefab's root and were read from the v29 prefabs (the opt-in real render applies them).
import type { Loc } from "../content/loc";
import { FriendStatus, type FindPlayerProfile, type Player } from "../gen/serverproto_pb";
import { fraction } from "../ui/number-format";
import { formatTimeLeft } from "../ui/time-format";
import { setActive, setText, textOf, type ImageRef, type UiNode, type UiTree } from "../ui/tree";
import { hide, listItemIn, showTexture, type Hidden } from "./bind";
import { applyTabLook } from "./tab-look";
import { setBadgeContext } from "../badges/apply";
import { isInteractable, setInteractable } from "./button-state";
import { brawlButtons, giftState, rowsOf, type FriendRow, type FriendsTab } from "./friends-data";
import { badgeLit } from "./badge";

export const SOCIAL_VIEW = "ui_view_socialtabview";
export const FRIENDS_VIEW = "ui_view_friendsview";

/** the social section's tabs, in the column's order */
export type SocialTab = "club" | "requests" | "friends" | "chat" | "invites" | "socialPvp";
const TABS = "Overlay Canvas/Tab Group";
export const SOCIAL_TAB: Record<SocialTab, { tab: string; title: string }> = {
  club: { tab: `${TABS}/Club Tab`, title: "Overlay Canvas/Club label" },
  requests: { tab: `${TABS}/Requests Tab`, title: "Overlay Canvas/Club requests label" },
  friends: { tab: `${TABS}/Friends Tab`, title: "Overlay Canvas/Friends Label" },
  chat: { tab: `${TABS}/Chat Tab`, title: "Overlay Canvas/Chat Label" },
  invites: { tab: `${TABS}/Invites Tab`, title: "Overlay Canvas/Invites label" },
  socialPvp: { tab: `${TABS}/SocialPvp Tab`, title: "Overlay Canvas/SocialPvp label" },
};

const O = "Overlay Canvas";
export const FRIENDS = {
  noFriends: `${O}/No Friends Text`,
  noInvites: `${O}/No Friends Invites Text`,
  noChallenges: `${O}/No SocialPvp Challenges`,
  count: `${O}/FriendsCount/Label`,
  friendsTab: `${O}/Friends Tabs/Friends`,
  invitesTab: `${O}/Friends Tabs/Invites`,
  invitesBadge: `${O}/Friends Tabs/Invites/Badge`,
  socialPvpTab: `${O}/Friends Tabs/SocialPvp`,
  inviteTabs: `${O}/InvitesTab`,
  receivedTab: `${O}/InvitesTab/InvitesPending`,
  sentTab: `${O}/InvitesTab/InviteSent`,
  giftButtons: `${O}/SocialGiftButtons`,
  claimAll: `${O}/SocialGiftButtons/CollectAll`,
  claimAllBadge: `${O}/SocialGiftButtons/CollectAll/Badge`,
  giftAll: `${O}/SocialGiftButtons/GiftSendAll`,
  giftAllTimer: `${O}/SocialGiftButtons/GiftSendAll/gift_timer`,
  giftAllLabel: `${O}/SocialGiftButtons/GiftSendAll/gift_send_all`,
  /** the list's scroll rect (its list item, PlayerListItem, is the first row of its content) */
  list: `${O}/Scroll View Canvas/Scroll View`,
  viewport: `${O}/Scroll View Canvas/Scroll View/Viewport`,
  content: `${O}/Scroll View Canvas/Scroll View/Viewport/Content`,
  search: `${O}/PlayerSearchCanvas/Scroll View`,
  searchContent: `${O}/PlayerSearchCanvas/Scroll View/Viewport/Content`,
  searchLoading: `${O}/PlayerSearchCanvas/Scroll View/Viewport/Search results loading scrim`,
  notFound: `${O}/PlayerSearchCanvas/Scroll View/Viewport/NoPlayerFoundText`,
  input: `${O}/InputField`,
  inputText: `${O}/InputField/Text Area/Text`,
  inputPlaceholder: `${O}/InputField/Text Area/Placeholder`,
  invite: `${O}/InviteWidget`,
  next: `${O}/PlayerSearch Next page button`,
  prev: `${O}/PlayerSearch Prev page button`,
  pips: `${O}/SearchPip`,
} as const;

const PC = "Player/Club";
/** below each friend row */
export const ROW = {
  /** the row's background: a tap on it (not on a button) opens the friend's options */
  bg: "BG",
  name: `${PC}/Level/Name/Name`,
  level: `${PC}/Level/Name/Level`,
  lastLogin: `${PC}/Level/Name/LastLogin`,
  club: `${PC}/Club`,
  clubName: `${PC}/Club/Name`,
  avatar: "Icon container/PlayerAvatar/Avatar",
  frame: "Icon container/PlayerAvatar/Frame",
  available: "Icon container/AvailableForBattleIcon",
  giftPack: "Send A Gift",
  cancel: "Cancel Invite Button",
  reject: "Reject Friend Button",
  accept: "Accept Friend Button",
  claim: "CollectCurrencyGiftButton (1)",
  claimCount: "CollectCurrencyGiftButton (1)/collect_friend_gift",
  gift: "SendCurrencyGiftButton",
  giftCount: "SendCurrencyGiftButton/Count",
  challenges: "Social Pvp",
  challenge: "Social Pvp/Challenge Friend Button",
  challengeCancel: "Social Pvp/Challenge Cancel Button",
  challengeAccept: "Social Pvp/Challenge Accept Button",
  challengeReject: "Social Pvp/Challenge Reject Button",
  challengeResume: "Social Pvp/Challenge Resume Button",
  challengeBadge: "Social Pvp/Badge",
} as const;

/** a friend row's friendly brawl buttons by what they do */
const BRAWL_BUTTON = { challenge: ROW.challenge, cancel: ROW.challengeCancel, accept: ROW.challengeAccept, reject: ROW.challengeReject, resume: ROW.challengeResume } as const;
const BRAWL_LABEL: Record<keyof typeof BRAWL_BUTTON, string> = {
  challenge: "BTN_SOCIAL_PVP_CHALLENGE_FRIEND",
  cancel: "SOCIAL_PVP_CANCEL_CHALLENGE",
  accept: "SOCIAL_PVP_ACCEPT_CHALLENGE",
  reject: "SOCIAL_PVP_REJECT_CHALLENGE",
  resume: "SOCIAL_PVP_RESUME_CHALLENGE",
};

export const ROW_HIDDEN: readonly Hidden[] = [
  { path: "Rank icon", why: "a friend list has no ranks" },
  { path: "Rank", why: "a friend list has no ranks" },
  { path: "Rank delta", why: "a friend list has no ranks" },
  { path: "Score container", why: "a friend list has no scores" },
  { path: "Unblock button", why: "blocking belongs to the chat" },
  { path: "Icon container/BuddyIcon", why: "buddies are not marked on this server" },
  { path: ROW.challenges, why: "friendly brawl challenges show only in the friendly brawl list" },
];

/** below each search result */
export const FOUND = {
  name: `${PC}/Level/Name/Name`,
  level: `${PC}/Level/Name/Level`,
  club: `${PC}/Club`,
  clubName: `${PC}/Club/Name`,
  avatar: "Icon container/PlayerAvatar/Avatar",
  frame: "Icon container/PlayerAvatar/Frame",
  add: "SendFriendRequest",
  isFriend: "IconFrnd",
  sent: "IconFrndRequestSent",
  received: "IconFrndRequestRecieved",
} as const;
const FOUND_HIDDEN: readonly Hidden[] = [
  { path: "Rank icon", why: "search results have no ranks" },
  { path: "Rank", why: "search results have no ranks" },
  { path: "Rank delta", why: "search results have no ranks" },
  { path: "Score container", why: "search results have no scores" },
  { path: "Unblock button", why: "blocking belongs to the chat" },
];

export const FRIENDS_HIDDEN: readonly Hidden[] = [
  { path: FRIENDS.searchLoading, why: "shown only while a search is out" },
  { path: `${O}/bg (1)`, why: "inactive in the prefab" },
];

/** which tabs of the column a player sees: club requests in a club, club invites without one */
export function socialTabs(player: Pick<Player, "clubId">): SocialTab[] {
  return ["club", player.clubId ? "requests" : "invites", "friends", "chat", "socialPvp"];
}

/** Shows the column's tabs for the player with `open` selected (its title shown, its glow on). */
export function applySocialTabBindings(view: UiTree, player: Pick<Player, "clubId">, open: SocialTab): void {
  const root = view.root;
  const shown = socialTabs(player);
  for (const [name, at] of Object.entries(SOCIAL_TAB) as [SocialTab, (typeof SOCIAL_TAB)[SocialTab]][]) {
    const tab = root.find(at.tab);
    setActive(tab, shown.includes(name));
    setActive(root.find(at.title), name === open);
    applyTabLook(root, tab, name === open);
    for (const c of tab.find("Icon").children) {
      if (c.name === "Lock") setActive(c, false); // every social tab unlocks at level 1
    }
    const beta = tab.children.find((c) => c.name === "betaTag");
    if (beta) setActive(beta, false);
  }
}

/** a toggle shows its "on" look while selected */
function setToggle(toggle: UiNode, on: boolean): void {
  setActive(toggle.find("Toggled On"), on);
}

export interface FriendsModel {
  rows: FriendRow[];
  tab: FriendsTab;
  /** constants.friendListSize */
  capacity: number;
  /** when the next gift day starts (FriendsListResponse.next_refresh_time_stamp), epoch seconds */
  giftDayEnds: number;
  /** what one free gift is worth (FriendsListResponse.social_free_gift_count), shown on each GIFT button */
  giftCount: number;
  /** the friendly brawl list (the column's SocialPvp tab): FRIENDS and BRAWL INVITES, a challenge per friend, no gifts */
  brawls?: boolean;
}

/** Fills the friends view: the tabs, the list of the selected tab, the count, the gift buttons, the badges. */
export function applyFriendsBindings(view: UiTree, m: FriendsModel, now: number, loc: Loc, avatars: ReadonlyMap<bigint, ImageRef>): void {
  const root = view.root;
  hide(root, FRIENDS_HIDDEN);
  const brawls = m.brawls ?? false;
  const friendsTab = m.tab === "friends";
  const challenges = m.tab === "challenges";
  setToggle(root.find(FRIENDS.friendsTab), friendsTab);
  setToggle(root.find(FRIENDS.invitesTab), !friendsTab && !challenges);
  setToggle(root.find(FRIENDS.socialPvpTab), challenges);
  setToggle(root.find(FRIENDS.receivedTab), m.tab === "received");
  setToggle(root.find(FRIENDS.sentTab), m.tab === "sent");
  // the friendly brawl list: its BRAWL INVITES instead of INVITES, no gift buttons, no invite link
  setActive(root.find(FRIENDS.invitesTab), !brawls);
  setActive(root.find(FRIENDS.socialPvpTab), brawls);
  setActive(root.find(FRIENDS.invite), !brawls);
  setActive(root.find(FRIENDS.inviteTabs), !friendsTab && !challenges);
  setActive(root.find(FRIENDS.giftButtons), friendsTab && !brawls);
  setText(root.find(FRIENDS.count), fraction(rowsOf(m.rows, "friends").length, m.capacity));

  const shown = rowsOf(m.rows, m.tab);
  const proto = listItemIn(view, FRIENDS.list);
  root.find(FRIENDS.content).children = shown.map((r) => bindRow(proto.clone(), r, m.giftCount, loc, avatars, brawls));
  setActive(root.find(FRIENDS.noFriends), friendsTab && shown.length === 0);
  setActive(root.find(FRIENDS.noInvites), !friendsTab && !challenges && shown.length === 0);
  setActive(root.find(FRIENDS.noChallenges), challenges && shown.length === 0);

  const { anyToClaim, anyToGift } = giftState(m.rows);
  const claimAll = root.find(FRIENDS.claimAll);
  setInteractable(claimAll, anyToClaim);
  const giftAll = root.find(FRIENDS.giftAll);
  setInteractable(giftAll, anyToGift);
  setActive(root.find(FRIENDS.giftAllLabel), anyToGift);
  setActive(root.find(FRIENDS.giftAllTimer), !anyToGift);
  refreshGiftTimer(view, m, now, loc);
}

/** GIFT ALL's timer alone (it ticks): the time until the next gift day, while no friend can get a gift. */
export function refreshGiftTimer(view: UiTree, m: FriendsModel, now: number, loc: Loc): void {
  setText(view.root.find(FRIENDS.giftAllTimer), formatTimeLeft(m.giftDayEnds - now, loc));
}

function bindRow(row: UiNode, r: FriendRow, giftCount: number, loc: Loc, avatars: ReadonlyMap<bigint, ImageRef>, brawls: boolean): UiNode {
  setActive(row, true);
  hide(row, ROW_HIDDEN);
  setText(row.find(ROW.name), r.name);
  setText(row.find(ROW.level), loc.t("HOME_PLAYER_LEVEL", r.level));
  setText(row.find(ROW.lastLogin), loc.t("LAST_LOGIN_DAYS", r.daysSinceLogin));
  setActive(row.find(ROW.lastLogin), true);
  setActive(row.find(ROW.club), r.clubName !== "");
  setText(row.find(ROW.clubName), r.clubName);
  setActive(row.find("Player/Club/Club/Leader icon container"), false);
  showTexture(row.find(ROW.avatar), avatars.get(r.avatarId));
  setActive(row.find(ROW.frame), false);
  setActive(row.find(ROW.available), r.status === FriendStatus.FRIEND && r.available);
  const friend = r.status === FriendStatus.FRIEND;
  setActive(row.find(ROW.cancel), r.status === FriendStatus.PENDING_FRIEND_ACCEPT);
  setActive(row.find(ROW.reject), r.status === FriendStatus.PENDING_SELF_ACCEPT);
  setActive(row.find(ROW.accept), r.status === FriendStatus.PENDING_SELF_ACCEPT);
  setActive(row.find(ROW.claim), friend);
  setActive(row.find(ROW.gift), friend);
  setActive(row.find(ROW.giftPack), friend);
  setText(row.find(ROW.claimCount), String(r.toClaim));
  setText(row.find(ROW.giftCount), String(giftCount));
  setInteractable(row.find(ROW.claim), r.toClaim > 0);
  setInteractable(row.find(ROW.gift), r.canGift);
  if (brawls) {
    // the friendly brawl list: the challenge buttons instead of the gifts and the last login; CHALLENGE pressable while
    // the friend takes challenges; the badge counts the friend's challenges the player missed
    for (const p of [ROW.lastLogin, ROW.claim, ROW.gift, ROW.giftPack]) setActive(row.find(p), false);
    setActive(row.find(ROW.challenges), true);
    const shown = brawlButtons(r);
    for (const [name, path] of Object.entries(BRAWL_BUTTON) as [keyof typeof BRAWL_BUTTON, string][]) {
      setActive(row.find(path), shown.includes(name));
      setText(row.find(`${path}/Text`), loc.t(BRAWL_LABEL[name]));
    }
    setInteractable(row.find(ROW.challenge), r.available);
    setBadgeContext(row.find(ROW.challengeBadge), { key: r.id });
  }
  return row;
}

/** Fills the search results (or says none was found); a found player's marker says where they stand with the player. */
export function applySearchBindings(view: UiTree, found: readonly FindPlayerProfile[] | null, page: { prev: boolean; next: boolean }, loc: Loc, avatars: ReadonlyMap<bigint, ImageRef>): void {
  const root = view.root;
  const proto = listItemIn(view, FRIENDS.search);
  root.find(FRIENDS.searchContent).children = (found ?? []).map((f) => {
    const item = proto.clone();
    const p = f.profile;
    setActive(item, true);
    hide(item, FOUND_HIDDEN);
    setText(item.find(FOUND.name), p?.username ?? "");
    setText(item.find(FOUND.level), String(p?.level ?? 0n));
    setActive(item.find(FOUND.club), !!p?.clubName);
    setText(item.find(FOUND.clubName), p?.clubName ?? "");
    showTexture(item.find(FOUND.avatar), p ? avatars.get(p.avatarId) : undefined);
    setActive(item.find(FOUND.frame), false);
    setActive(item.find(FOUND.add), f.status === FriendStatus.INVALID_afc9);
    setActive(item.find(FOUND.isFriend), f.status === FriendStatus.FRIEND);
    setActive(item.find(FOUND.sent), f.status === FriendStatus.PENDING_FRIEND_ACCEPT);
    setActive(item.find(FOUND.received), f.status === FriendStatus.PENDING_SELF_ACCEPT);
    return item;
  });
  setActive(root.find(FRIENDS.notFound), !found || found.length === 0);
  setInteractable(root.find(FRIENDS.prev), page.prev);
  setInteractable(root.find(FRIENDS.next), page.next);
  setActive(root.find(FRIENDS.pips), false);
  void loc;
}

/** The search field: the text typed, or its placeholder while empty. */
export function applySearchText(view: UiTree, text: string): void {
  const root = view.root;
  setText(root.find(FRIENDS.inputText), text);
  setActive(root.find(FRIENDS.inputPlaceholder), text === "");
}

/** What the friends view shows: read back for tests and the end-to-end hook. */
export function friendsTexts(view: UiTree): {
  count: string;
  rows: { name: string; level: string; buttons: string[]; claim: string; gift: string; brawl: string[]; brawlBadge: boolean }[];
  claimAll: boolean;
  giftAll: boolean | string;
  invitesBadge: boolean;
  empty: boolean;
} {
  const root = view.root;
  const giftAllTimer = root.find(FRIENDS.giftAllTimer);
  return {
    count: textOf(root.find(FRIENDS.count)),
    rows: root.find(FRIENDS.content).children.map((r) => ({
      name: textOf(r.find(ROW.name)),
      level: textOf(r.find(ROW.level)),
      buttons: (["cancel", "reject", "accept", "claim", "gift"] as const).filter((b) => r.find(ROW[b]).active && (b !== "claim" && b !== "gift" ? true : isInteractable(r.find(ROW[b])))),
      claim: textOf(r.find(ROW.claimCount)),
      gift: textOf(r.find(ROW.giftCount)),
      // the friendly brawl buttons shown (a CHALLENGE that cannot be pressed: "challenge-off")
      brawl: r.find(ROW.challenges).active
        ? (Object.entries(BRAWL_BUTTON) as [string, string][]).filter(([, p]) => r.find(p).active).map(([n, p]) => (n === "challenge" && !isInteractable(r.find(p)) ? "challenge-off" : n))
        : [],
      // the friendly brawl row's badge (the friend's challenges the player missed)
      brawlBadge: r.find(ROW.challenges).active && badgeLit(r.find(ROW.challengeBadge)),
    })),
    claimAll: isInteractable(root.find(FRIENDS.claimAll)),
    giftAll: isInteractable(root.find(FRIENDS.giftAll)) || textOf(giftAllTimer),
    invitesBadge: badgeLit(root.find(FRIENDS.invitesBadge)),
    empty: root.find(FRIENDS.noFriends).active || root.find(FRIENDS.noInvites).active || root.find(FRIENDS.noChallenges).active,
  };
}
