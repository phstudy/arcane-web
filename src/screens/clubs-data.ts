// Clubs as the club screens hold them, from the server's clubs and the player: who may do what by role (settings,
// invites, promote, demote, kick), the roster sorted as the hub shows it (role first, then who joined first), the hub's
// buttons for the player (join, request, cancel the request, settings, invites, invite friends, leave), the club list's
// buttons (create while its cooldown allows, auto join, the player's own club) and its pages, the choices a tap on a
// club or a member offers, the join lock leaving a club sets, the create / settings form's rules, the club avatars the
// player owns, the donation and support requests, the club quest tiers and the player's club change a join, create or
// leave makes. Times are epoch seconds.
import { featureId, featureUnlocked } from "../content/lockable-features";
import { listSort } from "../dotnet-sort";
import { create } from "@bufbuild/protobuf";
import type { Gamedata } from "../content/gamedata";
import {
  type ChatChannelType,
  ClubInvitePolicy,
  ClubInvitePolicyFilter,
  ClubRole,
  ClubSupportRequestState,
  ClubSupportRequestType,
  FilterClubsRequestSchema,
  type ChatMessage,
  type Club,
  type ClubActivity,
  type ClubItemRequest,
  type ClubMemberContributor,
  type ClubSettings,
  type ClubSupportRequest,
  type FilterClubsRequest,
  type FilterClubsResponse,
  type Player,
  type PlayerProfileSimple,
} from "../gen/serverproto_pb";
import type { PlayerChange } from "../player-change";
import { AVATAR_TYPES } from "./avatar";

// ---- roles ------------------------------------------------------------------------------------------------------

/** the lowest role that may change the club's settings, answer join requests, promote / demote and kick */
const OFFICER = ClubRole.CO_LEADER_ROLE;

export const canManageSettings = (role: ClubRole): boolean => role >= OFFICER;
export const canManageInvites = (role: ClubRole): boolean => role >= OFFICER;
export const canPromote = (role: ClubRole, other: ClubRole): boolean => role >= OFFICER && other < role;
export const canDemote = (role: ClubRole, other: ClubRole): boolean => role >= OFFICER && other < role && other > ClubRole.MEMBER_ROLE;
export const canKick = (role: ClubRole, other: ClubRole): boolean => role >= OFFICER && other < role;

export function roleKey(role: ClubRole): string {
  if (role === ClubRole.LEADER_ROLE) return "CLUB_ROLE_LEADER";
  if (role === ClubRole.CO_LEADER_ROLE) return "CLUB_ROLE_CO_LEADER";
  return "CLUB_ROLE_MEMBER";
}

export function policyKey(policy: ClubInvitePolicy): string {
  if (policy === ClubInvitePolicy.OPEN_INVITE_POLICY) return "CLUB_SETTING_INVITE_POLICY_OPEN";
  if (policy === ClubInvitePolicy.REQUEST_INVITE_POLICY) return "CLUB_SETTING_INVITE_POLICY_BY_REQUEST";
  return "CLUB_SETTING_INVITE_POLICY_INVITE_ONLY";
}

// ---- constants --------------------------------------------------------------------------------------------------

/** the gamedata constants the club screens use */
export interface ClubConstants {
  maxRoster: number;
  pageSize: number;
  createCooldownS: number;
  createCost: { itemId: bigint; count: bigint } | null;
  minLevel: number;
  /** the highest level a club can require (the player level table's last) */
  maxLevel: number;
  /** join lock per lock level (the last repeats) */
  joinLockS: number[];
  /** leaving again within this long after leaving raises the lock level */
  joinLockResetS: number;
  /**
   * AUTO JOIN is offered: always, unless constants.ageGateClubAutoJoin keeps it from players the age-appropriate design
   * rules cover (none in the browser: it has no age gate)
   */
  showAutoJoin: boolean;
}

const num = (v: unknown, d = 0) => (typeof v === "number" ? v : typeof v === "bigint" ? Number(v) : typeof v === "string" && v !== "" ? Number(v) : d);

export function clubConstants(gd: Gamedata): ClubConstants {
  const c = gd.single("constants");
  const cost = ((c.createClubCost as { itemId?: unknown; count?: unknown }[] | undefined) ?? [])[0];
  const levels = ((c.playerLevelTable as { levels?: unknown[] } | undefined)?.levels ?? []).length;
  return {
    maxRoster: num(c.clubMaxRosterSize, 50),
    pageSize: num(c.clubFindPageSize, 10),
    createCooldownS: num(c.createClubCooldownTimeHours) * 3600,
    createCost: cost ? { itemId: BigInt(num(cost.itemId)), count: BigInt(num(cost.count)) } : null,
    minLevel: num(c.clubMinPlayerLevel, 1),
    maxLevel: Math.max(0, levels - 1),
    joinLockS: ((c.joinClubLockTimeS as unknown[] | undefined) ?? []).map((x) => num(x)),
    joinLockResetS: num(c.joinClubLockResetTimeS),
    showAutoJoin: showAutoJoin(c.ageGateClubAutoJoin === true, false),
  };
}

/** AUTO JOIN's rule: shown unless the age gate setting is on and the age-appropriate design rules apply to the player */
export const showAutoJoin = (ageGateAutoJoin: boolean, ageRulesApply: boolean): boolean => !ageGateAutoJoin || !ageRulesApply;

// ---- join lock --------------------------------------------------------------------------------------------------

/** How long a join lock of `level` lasts (0 without a lock table). */
export function lockDuration(level: bigint, k: ClubConstants): number {
  if (!k.joinLockS.length) return 0;
  return k.joinLockS[Math.min(Number(level), k.joinLockS.length - 1)]!;
}

/** Seconds until the player may join a club again (0: now). */
export function joinLockedFor(player: Pick<Player, "leftClubTimestamp" | "joinClubLockLevel">, k: ClubConstants, now: number): number {
  if (!player.leftClubTimestamp) return 0;
  return Math.max(0, Number(player.leftClubTimestamp) + lockDuration(player.joinClubLockLevel, k) - now);
}

/** The lock leaving now would set: the level goes up when the player left recently, else starts over. */
export function nextLockDuration(player: Pick<Player, "leftClubTimestamp" | "joinClubLockLevel">, k: ClubConstants, now: number): number {
  const recent = player.leftClubTimestamp !== 0n && now - Number(player.leftClubTimestamp) < k.joinLockResetS;
  return lockDuration(recent ? player.joinClubLockLevel + 1n : 0n, k);
}

/** What the leave confirmation says (the lock it sets, or that the club disbands with its last member). */
export function leaveQuestion(t: (key: string, ...a: (string | number)[]) => string, rosterCount: number, lockS: number, formatLock: (s: number) => string): string {
  if (rosterCount === 1) return t("CLUB_LEAVE_CONFIRM_TEXT") + t("CLUB_LEAVE_DISBAND_CONFIRM_TEXT");
  return lockS > 0 ? t("CLUB_LEAVE_CONFIRM_TEXT_WITH_LOCK", formatLock(lockS)) : t("CLUB_LEAVE_CONFIRM_TEXT");
}

// ---- roster -----------------------------------------------------------------------------------------------------

export interface RosterEntry {
  id: string;
  name: string;
  role: ClubRole;
  profile: PlayerProfileSimple;
  joined: bigint;
  lastLogin: bigint;
  donations: bigint;
  local: boolean;
  /** the member's contributions to the club (get_club_contributions; 0 when unknown) */
  contributions: { daily: bigint; seasonal: bigint; lifetime: bigint; seasonalTitans: bigint; lifetimeTitans: bigint };
}

/** the roster's sorts in the sort popup's order (their Loc keys); -1 is the default order (role) */
export const ROSTER_SORTS = [
  "CLUB_SORT_DONATION_COUNT",
  "CLUB_SORT_LAST_LOGIN",
  "CLUB_SORT_COLLECTION_SCORE",
  "CLUB_SORT_JOIN_DATE",
  "CLUB_SORT_CONTRIBUTION_DAILY",
  "CLUB_SORT_CONTRIBUTION_SEASONAL",
  "CLUB_SORT_CONTRIBUTION_LIFETIME",
  "CLUB_SORT_CONTRIBUTION_SEASONAL_TITANS",
  "CLUB_SORT_CONTRIBUTION_LIFETIME_TITANS",
] as const;
/** the default order's name */
export const ROSTER_SORT_ROLE = "CLUB_SORT_ROLE";

const desc = (a: bigint, b: bigint) => (a < b ? 1 : a > b ? -1 : 0);
/** the more first, ties in the default order */
const more = (f: (e: RosterEntry) => bigint) => (a: RosterEntry, b: RosterEntry) => desc(f(a), f(b)) || compareRoster(a, b);
/** the more first, ties as they stand */
const moreOnly = (f: (e: RosterEntry) => bigint) => (a: RosterEntry, b: RosterEntry) => desc(f(a), f(b));
const ROSTER_COMPARE: readonly ((a: RosterEntry, b: RosterEntry) => number)[] = [
  more((e) => e.donations),
  moreOnly((e) => e.lastLogin),
  more((e) => e.profile.collectionPower),
  (a, b) => (a.joined < b.joined ? -1 : a.joined > b.joined ? 1 : 0),
  moreOnly((e) => e.contributions.daily),
  moreOnly((e) => e.contributions.seasonal),
  moreOnly((e) => e.contributions.lifetime),
  moreOnly((e) => e.contributions.seasonalTitans),
  moreOnly((e) => e.contributions.lifetimeTitans),
];

/** The roster in sort `mode` (an index into ROSTER_SORTS; -1 the default order). */
export function sortRoster(entries: readonly RosterEntry[], mode: number): RosterEntry[] {
  return listSort([...entries], ROSTER_COMPARE[mode] ?? compareRoster);
}

/** the name of sort `mode` */
export const rosterSortKey = (mode: number): string => ROSTER_SORTS[mode] ?? ROSTER_SORT_ROLE;

const contributionsOf = (c: ClubMemberContributor | undefined): RosterEntry["contributions"] => ({
  daily: c?.dailyContribution ?? 0n,
  seasonal: c?.seasonalContribution ?? 0n,
  lifetime: c?.lifetimeContribution ?? 0n,
  seasonalTitans: c?.seasonalTitansContribution ?? 0n,
  lifetimeTitans: c?.lifetimeTitansContribution ?? 0n,
});

/** default order: role (leader first), then who joined first */
export function compareRoster(a: RosterEntry, b: RosterEntry): number {
  if (a.role !== b.role) return b.role - a.role;
  return a.joined < b.joined ? -1 : a.joined > b.joined ? 1 : 0;
}

export function rosterEntries(club: Club, playerId: string, contributors: readonly ClubMemberContributor[] = []): RosterEntry[] {
  const by = new Map(contributors.map((c) => [c.publicId, c]));
  return club.roster
    .filter((r) => r.player)
    .map((r) => ({
      id: r.player!.id,
      name: r.player!.username,
      role: r.player!.clubRole,
      profile: r.player!,
      joined: r.joinedTimestamp,
      lastLogin: r.lastLoginTimestamp,
      donations: r.donationCount,
      local: r.player!.id === playerId,
      contributions: contributionsOf(by.get(r.player!.id)),
    }))
    .sort(compareRoster);
}

// ---- the hub's buttons ------------------------------------------------------------------------------------------

export interface HubButtons {
  join: boolean;
  request: boolean;
  cancel: boolean;
  /** the avatar is the settings button: interactable (with its edit icon) for officers of the player's club */
  settings: boolean;
  invites: boolean;
  inviteFriends: boolean;
  leave: boolean;
}

/**
 * The hub's buttons for the player: in their own club the officer buttons and invite friends / leave; viewing another
 * club while in one, none; without a club, cancel when a join request to it is out, else join (open club) or send a
 * join request (club by request) when the player's level is high enough.
 */
export function hubButtons(player: Pick<Player, "clubId" | "clubRole" | "level">, club: Club, requested: boolean): HubButtons {
  const none: HubButtons = { join: false, request: false, cancel: false, settings: false, invites: false, inviteFriends: false, leave: false };
  if (player.clubId) {
    if (player.clubId !== club.id) return none;
    return { ...none, settings: canManageSettings(player.clubRole), invites: canManageInvites(player.clubRole), inviteFriends: true, leave: true };
  }
  if (requested) return { ...none, cancel: true };
  const s = club.settings;
  if (!s || player.level < s.levelRequirement) return none;
  return { ...none, join: s.invitePolicy === ClubInvitePolicy.OPEN_INVITE_POLICY, request: s.invitePolicy === ClubInvitePolicy.REQUEST_INVITE_POLICY };
}

// ---- action popups ----------------------------------------------------------------------------------------------

/** a generic action popup's button: its look (standard, action, negative), label key and whether a second tap confirms */
export interface Choice<A extends string> {
  act: A;
  look: "standard" | "action" | "negative";
  key: string;
  confirm: boolean;
}

export type ClubChoice = "lobby" | "join" | "cancel";

/** A tap on a club of the list: its lobby, and (without a club) join / request to join, or cancel a request out. */
export function clubChoices(player: Pick<Player, "clubId" | "level">, club: Club, requested: boolean): Choice<ClubChoice>[] {
  const out: Choice<ClubChoice>[] = [{ act: "lobby", look: "standard", key: "CLUB_HUB_BUTTON", confirm: false }];
  if (player.clubId) return out;
  if (requested) return [...out, { act: "cancel", look: "negative", key: "CLUB_JOIN_CANCEL_BUTTON", confirm: true }];
  const s = club.settings;
  if (!s || player.level < s.levelRequirement) return out;
  if (s.invitePolicy === ClubInvitePolicy.OPEN_INVITE_POLICY) out.push({ act: "join", look: "action", key: "CLUB_JOIN_BUTTON", confirm: true });
  else if (s.invitePolicy === ClubInvitePolicy.REQUEST_INVITE_POLICY) out.push({ act: "join", look: "action", key: "CLUB_JOIN_REQUEST_BUTTON", confirm: true });
  return out;
}

export type MemberChoice = "profile" | "promote" | "demote" | "kick" | "gift" | "leave";

/**
 * A tap on a roster member: the profile first; in the player's own club the role actions the player's role allows on
 * them and a gift, or leave on the player's own row. A single choice (another club's roster) opens at once.
 */
export function memberChoices(myRole: ClubRole, ownClub: boolean, member: RosterEntry): Choice<MemberChoice>[] {
  const out: Choice<MemberChoice>[] = [{ act: "profile", look: "standard", key: "PLAYER_PROFILE_TITLE", confirm: false }];
  if (!ownClub) return out;
  if (member.local) return [...out, { act: "leave", look: "negative", key: "CLUB_ROSTER_LEAVE_BUTTON", confirm: true }];
  if (canPromote(myRole, member.role)) out.push({ act: "promote", look: "action", key: "CLUB_ROSTER_PROMOTE_BUTTON", confirm: false });
  if (canDemote(myRole, member.role)) out.push({ act: "demote", look: "negative", key: "CLUB_ROSTER_DEMOTE_BUTTON", confirm: false });
  if (canKick(myRole, member.role)) out.push({ act: "kick", look: "negative", key: "CLUB_ROSTER_KICK_BUTTON", confirm: false });
  out.push({ act: "gift", look: "standard", key: "FRIEND_GIFT_FRIEND_SEND_A_GIFT", confirm: false });
  return out;
}

// ---- the club list ----------------------------------------------------------------------------------------------

/** every invite policy (the list's default filter) */
export const ALL_POLICIES = ClubInvitePolicyFilter.OPEN_INVITE_POLICY_FILTER | ClubInvitePolicyFilter.REQUEST_INVITE_POLICY_FILTER | ClubInvitePolicyFilter.INVITE_ONLY_INVITE_POLICY_FILTER;

/** the list filter popup's columns: the policies (each its filter bit, in order) and the club types */
export const LIST_FILTER_POLICIES = [ClubInvitePolicy.OPEN_INVITE_POLICY, ClubInvitePolicy.REQUEST_INVITE_POLICY, ClubInvitePolicy.INVITE_ONLY_INVITE_POLICY] as const;
export const LIST_FILTER_TYPES = ["CLUB_TYPE_SOCIAL", "CLUB_TYPE_COMPETETIVE"] as const;

/**
 * The list's request after the filter popup closed on (policy, type) (-1: ALL / DEFAULT): a policy is its own filter
 * bit (else every policy); a type index names the sort type the server gets (else the shown page's).
 */
export function filteredRequest(policy: number, type: number, shown: Pick<FilterClubsRequest, "sortType"> | null): FilterClubsRequest {
  return create(FilterClubsRequestSchema, { policy: policy < 0 ? ALL_POLICIES : 1 << policy, sortType: type >= 0 ? type : (shown?.sortType ?? 1) });
}

/** The list's request: every policy, full clubs included; a search adds the name. */
export function listRequest(name = ""): FilterClubsRequest {
  return create(FilterClubsRequestSchema, { name, policy: ALL_POLICIES, showFullClubs: true });
}

/** The next page's request after `res` answered `req`, or null when the server says there is none. */
export function nextPageRequest(req: FilterClubsRequest, res: FilterClubsResponse, k: Pick<ClubConstants, "pageSize">): FilterClubsRequest | null {
  if (!res.hasNextPage) return null;
  const last = res.clubs[res.clubs.length - 1];
  return create(FilterClubsRequestSchema, {
    name: req.name,
    policy: req.policy,
    sortType: req.sortType,
    showFullClubs: true,
    createdAfterTimestamp: last?.createdTimestamp ?? 0n,
    offset: res.offset + BigInt(k.pageSize),
  });
}

/**
 * The club list's pages: the page shown, its request, the next page's request, the pages before (for PREV) and the one
 * request out at a time. The page stack changes only when an answer arrives; NEXT and PREV wait while a request is
 * out; a search typed meanwhile is kept and asked for once the answer is in.
 */
export class ClubPages {
  clubs: Club[] | null = null;
  request: FilterClubsRequest = listRequest();
  next: FilterClubsRequest | null = null;
  prev: { request: FilterClubsRequest; count: number }[] = [];
  private out: { request: FilterClubsRequest; kind: "next" | "prev" | "search" } | null = null;
  private queued: FilterClubsRequest | null = null;

  constructor(private readonly k: Pick<ClubConstants, "pageSize">) {}

  get loading(): boolean {
    return this.out !== null;
  }

  /** the rank of the page's first club, less one */
  get first(): number {
    return this.prev.reduce((n, p) => n + p.count, 0);
  }

  get canNext(): boolean {
    return !this.out && this.next !== null && this.clubs !== null;
  }

  get canPrev(): boolean {
    return !this.out && this.prev.length > 0;
  }

  /** NEXT: the request to send, or null (none, or one out) */
  goNext(): FilterClubsRequest | null {
    if (!this.canNext) return null;
    this.out = { request: this.next!, kind: "next" };
    return this.out.request;
  }

  goPrev(): FilterClubsRequest | null {
    if (!this.canPrev) return null;
    this.out = { request: this.prev[this.prev.length - 1]!.request, kind: "prev" };
    return this.out.request;
  }

  /** A search (the first page of a name): sent now, or kept until the request out is answered. */
  search(request: FilterClubsRequest): FilterClubsRequest | null {
    if (this.out) {
      this.queued = request;
      return null;
    }
    this.out = { request, kind: "search" };
    return request;
  }

  /** The answer to the request out: the page it shows; returns a search kept meanwhile, to send now. */
  answered(res: FilterClubsResponse): FilterClubsRequest | null {
    const out = this.out;
    if (!out) return null;
    if (out.kind === "next") this.prev.push({ request: this.request, count: this.clubs?.length ?? 0 });
    else if (out.kind === "prev") this.prev.pop();
    else this.prev = [];
    this.request = out.request;
    this.clubs = res.clubs;
    this.next = nextPageRequest(out.request, res, this.k);
    this.out = null;
    return this.takeQueued();
  }

  /** The request out failed: the pages stay as they were; returns a search kept meanwhile. */
  failed(): FilterClubsRequest | null {
    this.out = null;
    return this.takeQueued();
  }

  private takeQueued(): FilterClubsRequest | null {
    const q = this.queued;
    this.queued = null;
    return q ? this.search(q) : null;
  }
}

export interface ListButtons {
  create: { shown: boolean; interactable: boolean };
  autoJoin: boolean;
  /** the player's club's name (its button), or null without one */
  playerClub: string | null;
}

export function listButtons(player: Pick<Player, "clubId" | "clubName" | "createClubTimestamp">, k: ClubConstants, now: number): ListButtons {
  const inClub = player.clubId !== "";
  return {
    create: { shown: !inClub, interactable: Number(player.createClubTimestamp) + k.createCooldownS < now },
    autoJoin: !inClub && k.showAutoJoin,
    playerClub: inClub ? player.clubName : null,
  };
}

// ---- create / settings ------------------------------------------------------------------------------------------

export const NAME_MIN = 4;
export const NAME_MAX = 64;
export const DESCRIPTION_MAX = 256;

/** what the create form's CREATE checks: a name of four characters or more and a description */
export function createProblems(name: string, settings: Pick<ClubSettings, "description">): { name: boolean; description: boolean } {
  return { name: name.length < NAME_MIN, description: settings.description === "" };
}

/** the settings form's OK: a description, and something changed */
export function settingsChanged(a: ClubSettings, b: ClubSettings): boolean {
  return a.avatarId !== b.avatarId || a.description !== b.description || a.levelRequirement !== b.levelRequirement || a.invitePolicy !== b.invitePolicy;
}

/** the item types a club can show as its avatar (the player's pins) */
const CLUB_AVATAR_TYPES: readonly string[] = [...AVATAR_TYPES, "SEASONAL_PASSPORT_PIN"];

/** The club avatars the player owns (pins), in inventory order. */
export function ownedClubAvatars(player: Pick<Player, "itemInventory">, gd: Gamedata): bigint[] {
  const items = gd.byId("inventoryItem");
  return player.itemInventory.filter((i) => i.count > 0n && CLUB_AVATAR_TYPES.includes(String(items.get(Number(i.id))?.type ?? ""))).map((i) => i.id);
}

/** A new club's avatar: the player's club's when gamedata knows it, else the first pin the player owns (0: none). */
export function defaultClubAvatar(player: Pick<Player, "clubAvatarId" | "itemInventory">, gd: Gamedata): bigint {
  if (player.clubAvatarId && gd.byId("inventoryItem").has(Number(player.clubAvatarId))) return player.clubAvatarId;
  return ownedClubAvatars(player, gd)[0] ?? 0n;
}

// ---- the player's club ------------------------------------------------------------------------------------------

/** The player's club after joining or creating `club` (the role the roster gives the player; a creator leads). */
export function joinedChange(club: Club, playerId: string, fallback: ClubRole = ClubRole.MEMBER_ROLE): PlayerChange["club"] {
  const me = club.roster.find((r) => r.player?.id === playerId)?.player;
  return { id: club.id, name: club.name, avatarId: club.settings?.avatarId ?? 0n, role: me?.clubRole || fallback };
}

/** Whether the server's answer to a join put the player in the club (a request to a club by request does not). */
export const joinedBy = (club: Club | undefined, playerId: string): boolean => !!club?.roster.some((r) => r.player?.id === playerId);

export const leftChange = (lock: { leftClubTimestamp: bigint; joinClubLockLevel: bigint } | undefined): PlayerChange["club"] => ({
  id: "",
  name: "",
  avatarId: 0n,
  role: ClubRole.INVALID_ROLE,
  ...(lock ? { leftTimestamp: lock.leftClubTimestamp, joinLockLevel: lock.joinClubLockLevel } : {}),
});

// ---- donations / support ----------------------------------------------------------------------------------------

export type ClubRequest = { kind: "item"; data: ClubItemRequest; own: boolean; expiry: number } | { kind: "support"; data: ClubSupportRequest; own: boolean; expiry: number };
export type RequestFilter = "all" | "items" | "support";

/** The club's open requests (item requests not expired, support requests not fulfilled), soonest to expire first. */
export function clubRequests(club: Club, playerId: string, now: number): ClubRequest[] {
  const items: ClubRequest[] = club.itemRequests
    .filter((r) => Number(r.expiry) > now)
    .map((r) => ({ kind: "item", data: r, own: r.owner?.id === playerId, expiry: Number(r.expiry) }));
  const support: ClubRequest[] = club.supportRequests
    .filter((s) => s.state === ClubSupportRequestState.UNFULFILLED && Number(s.expiryTimestamp) > now)
    .map((s) => ({ kind: "support", data: s, own: s.owner?.id === playerId, expiry: Number(s.expiryTimestamp) }));
  return [...items, ...support].sort((a, b) => a.expiry - b.expiry);
}

export const filtered = (rows: readonly ClubRequest[], f: RequestFilter): ClubRequest[] => rows.filter((r) => f === "all" || (f === "items" ? r.kind === "item" : r.kind === "support"));

/** What an item request's DONATE does for the player: donate, or why not. */
export function donateState(r: ClubItemRequest, owned: bigint, donationsLeft: bigint): "donate" | "full" | "none-left" | "no-item" {
  if (r.donationCount >= r.donationCapacity) return "full";
  if (owned <= 0n) return "no-item";
  if (donationsLeft <= 0n) return "none-left";
  return "donate";
}

export const supportMessageKey = (t: ClubSupportRequestType): string => `CLUB_SUPPORT_REQUEST_MSG_${ClubSupportRequestType[t]?.replace("CLUB_SUPPORT_REQUEST_", "") ?? "INVALID"}`;

// ---- club quests ------------------------------------------------------------------------------------------------

export interface QuestTierRow {
  activity: ClubActivity;
  tierIndex: number;
  nameKey: string;
  descKey: string;
  required: bigint;
  /** the club's total in the quest */
  value: bigint;
  done: boolean;
}

/** One row per tier of every quest (quests by sort order); a quest's value is the sum of its players'. */
export function questRows(activities: readonly ClubActivity[]): QuestTierRow[] {
  return [...activities]
    .sort((a, b) => (a.sortOrder < b.sortOrder ? -1 : a.sortOrder > b.sortOrder ? 1 : 0))
    .flatMap((a) => {
      const value = a.players.reduce((n, p) => n + p.currentValue, 0n);
      return a.tiers.map((t, tierIndex) => ({ activity: a, tierIndex, nameKey: t.name, descKey: t.description, required: t.requiredValue, value, done: value >= t.requiredValue }));
    });
}

/** The club's members with their value in a quest, highest first (members without one count 0). */
export function questContributors(club: Club, activity: ClubActivity): { name: string; value: bigint }[] {
  const by = new Map(activity.players.map((p) => [p.publicId, p.currentValue]));
  return club.roster
    .filter((r) => r.player)
    .map((r) => ({ name: r.player!.username, value: by.get(r.player!.id) ?? 0n }))
    .sort((a, b) => (a.value > b.value ? -1 : a.value < b.value ? 1 : 0));
}

/** Friendly Brawls (the social PvP feature) in Player.unlocked_features (the client's LockableFeature enum value) */
export const SOCIAL_PVP_FEATURE = featureId("SOCIAL_PVP");
export const friendlyBrawlsUnlocked = (p: Pick<Player, "unlockedFeatures" | "disabledFeatures">): boolean => featureUnlocked(p, SOCIAL_PVP_FEATURE);

// ---- chat -------------------------------------------------------------------------------------------------------

export interface ChatChannel {
  type: ChatChannelType;
  /** the channel's name on the server (the club id) */
  name: string;
  /** what the channel list shows */
  label: string;
}

/** the time a message was sent, as the feed shows it ("3:35 PM", in the browser's time zone) */
export function messageTime(m: Pick<ChatMessage, "timestamp">, locale = "en-US", timeZone?: string): string {
  return new Date(Number(m.timestamp) * 1000).toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit", ...(timeZone ? { timeZone } : {}) });
}
