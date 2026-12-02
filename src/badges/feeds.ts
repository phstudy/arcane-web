// What the badges count that the player does not carry: fetched from the server when the session starts and each time
// the home screen shows (as the home screen's own tiles are), so a badge shows before the screen it belongs to was
// opened. Each feed sets one input of the badge model (rules.ts BadgeInputs); a failed fetch leaves its input as it
// was. Screens that fetch the same things set the inputs too (setEventInputs, the store state).
import { homeAsks, type HomeRequest } from "../screens/home-requests";
import { create } from "@bufbuild/protobuf";
import type { Session } from "../app";
import {
  GetClubItemInventoryRequestSchema,
  GetClubItemInventoryResponseSchema,
  HomeClubDonationsRequestSchema,
  HomeClubDonationsResponseSchema,
  HomeClubInvitesRequestSchema,
  HomeClubInvitesResponseSchema,
  HomeClubWarRequestSchema,
  HomeClubWarResponseSchema,
  HomeFriendsRequestSchema,
  HomeFriendsResponseSchema,
  HomeKothRequestSchema,
  HomeKothResponseSchema,
  HomeLtaStatusRequestSchema,
  HomeLtaStatusResponseSchema,
  HomeRaidPendingRewardsRequestSchema,
  HomeRaidPendingRewardsResponseSchema,
  HomeRaidStatusesRequestSchema,
  HomeRaidStatusesResponseSchema,
  HomeScheduledEventsRequestSchema,
  HomeScheduledEventsResponseSchema,
  InboxUnreadCountRequestSchema,
  InboxUnreadCountResponseSchema,
  type Event,
  type EventGroup,
  type EventMilestoneRewardStatus,
  type HomeClubWarResponse,
  type HomeRaidStatusesResponse,
  type LeaderboardChallengeDefinition,
  type LimitedTimeArena,
  type TowerEvent,
} from "../gen/serverproto_pb";
import { featureId, featureUnlocked } from "../content/lockable-features";
import { LIGHT_SCRIM_AT_ONCE, NO_SCRIM, read } from "../server-requests";
import { fetchExpeditionStatus } from "../screens/expedition-status";
import { storeState } from "../screens/store-state";
import { isOfficer } from "../screens/raids-data";
import { currentSeason } from "../screens/passport-season";
import { friendRows } from "../screens/friends-data";
import { newsLastModifiedUrl } from "../screens/news";
import { clubDungeonUnlocked, fetchDungeonStatus } from "../screens/club-dungeon";
import { serverNow } from "../net/server-clock";

/** a feed: what it fetches, set as its badge input; `now` in epoch seconds */
type Feed = (session: Session, now: number) => Promise<void>;

/** What an events answer brings that badges count (home_scheduled_events and get_scheduled_events carry the same). */
export interface EventAnswer {
  scheduledEvents: readonly Event[];
  eventGroups: readonly EventGroup[];
  towerEvents: readonly TowerEvent[];
  milestoneRewardStatuses: readonly EventMilestoneRewardStatus[];
  contests: readonly LeaderboardChallengeDefinition[];
  limitedTimeArenas: readonly LimitedTimeArena[];
}

/** Sets the badge inputs an events answer brings: the events, groups, milestone statuses, contests and arenas. */
export function setEventInputs(session: Pick<Session, "badges">, r: EventAnswer): void {
  session.badges.set("scheduledEvents", { events: r.scheduledEvents, groups: r.eventGroups, towerEvents: r.towerEvents });
  session.badges.set("milestones", r.milestoneRewardStatuses);
  session.badges.set("contests", r.contests);
  session.badges.set("arenas", r.limitedTimeArenas);
}

/** Sets the badge inputs the club war's home answer brings. */
export const setClubWarInput = (session: Pick<Session, "badges">, r: HomeClubWarResponse): void => session.badges.set("clubWar", r);

/** Sets the badge inputs the raids' home answer brings. */
export const setRaidInputs = (session: Pick<Session, "badges">, r: HomeRaidStatusesResponse): void =>
  session.badges.set("raids", { statuses: r.raidStatuses, definitions: r.raidDefinitions, tiers: r.raidTiersStatuses });

/** When the server's news page last changed (the Last-Modified of a HEAD on its news address), epoch seconds. */
export async function newsModified(server: string): Promise<number | undefined> {
  const res = await fetch(newsLastModifiedUrl(server), { method: "HEAD", cache: "no-store" });
  const at = Date.parse(res.headers.get("Last-Modified") ?? "");
  return res.ok && Number.isFinite(at) ? at / 1000 : undefined;
}

/** whether home asks for `rpc` for the session's player (home-requests.ts) */
const asks = async (session: Session, rpc: HomeRequest) => homeAsks(await session.player(), rpc);

/** every feed, by what it feeds */
export const BADGE_FEEDS = {
  news: async (s) => s.badges.set("newsModified", await newsModified(s.conn.server)),
  inbox: async (s) => s.badges.set("inboxUnread", Number((await read(s, "count_unread_inbox_messages", create(InboxUnreadCountRequestSchema, {}), InboxUnreadCountResponseSchema, NO_SCRIM)).count)),
  tournament: async (s) => (await asks(s, "home_koth")) ? s.badges.set("tournamentCooldownEnd", Number((await read(s, "home_koth", create(HomeKothRequestSchema, {}), HomeKothResponseSchema, NO_SCRIM)).attackCooldownEndTime)) : s.badges.set("tournamentCooldownEnd", undefined),
  events: async (s) => {
    if (!(await asks(s, "home_scheduled_events"))) return;
    const r = await read(s, "home_scheduled_events", create(HomeScheduledEventsRequestSchema, {}), HomeScheduledEventsResponseSchema, NO_SCRIM);
    setEventInputs(s, { ...r, contests: r.leaderboardChallengeDefinitions });
  },
  arenaStatuses: async (s) => s.badges.set("arenaStatuses", (await asks(s, "home_lta_statuses")) ? (await read(s, "home_lta_statuses", create(HomeLtaStatusRequestSchema, {}), HomeLtaStatusResponseSchema, NO_SCRIM)).ltaStatuses : []),
  friends: async (s) => s.badges.set("friends", (await asks(s, "home_friends")) ? friendRows((await read(s, "home_friends", create(HomeFriendsRequestSchema, {}), HomeFriendsResponseSchema, NO_SCRIM)).friends) : []),
  passholderSeason: async (s, now) => s.badges.set("passholderSeason", (await currentSeason(s, now)).season),
  store: async (s) => s.badges.set("store", await storeState(s).get(LIGHT_SCRIM_AT_ONCE)),
  clubInvites: async (s) => s.badges.set("clubInvites", (await asks(s, "home_club_invites")) ? (await read(s, "home_club_invites", create(HomeClubInvitesRequestSchema, {}), HomeClubInvitesResponseSchema, NO_SCRIM)).invites : []),
  clubDonations: async (s) => {
    if (!(await asks(s, "home_club_donations"))) return s.badges.set("clubDonations", undefined);
    const r = await read(s, "home_club_donations", create(HomeClubDonationsRequestSchema, {}), HomeClubDonationsResponseSchema, NO_SCRIM);
    s.badges.set("clubDonations", { requests: r.itemRequests, remaining: BigInt(r.itemDonationsRemaining) });
  },
  clubWar: async (s) => {
    if (!(await asks(s, "home_club_war"))) return s.badges.set("clubWar", undefined);
    setClubWarInput(s, await read(s, "home_club_war", create(HomeClubWarRequestSchema, {}), HomeClubWarResponseSchema, NO_SCRIM));
  },
  raids: async (s) => {
    if (await asks(s, "home_get_raid_statuses")) setRaidInputs(s, await read(s, "home_get_raid_statuses", create(HomeRaidStatusesRequestSchema, {}), HomeRaidStatusesResponseSchema, NO_SCRIM));
  },
  raidPendingRewards: async (s) =>
    s.badges.set("raidPendingRewards", (await asks(s, "home_raid_pending_rewards")) ? (await read(s, "home_raid_pending_rewards", create(HomeRaidPendingRewardsRequestSchema, {}), HomeRaidPendingRewardsResponseSchema, NO_SCRIM)).pendingRewards.length : 0),
  clubItems: async (s) => {
    const p = await s.player();
    if (!p.clubId || !isOfficer(p.clubRole)) return;
    s.badges.set("clubItems", (await read(s, "get_club_item_inventory", create(GetClubItemInventoryRequestSchema, {}), GetClubItemInventoryResponseSchema, NO_SCRIM)).clubItemInventory);
  },
  clubDungeon: async (s) => {
    const p = await s.player();
    if (!p.clubId || !clubDungeonUnlocked(p)) return s.badges.set("clubDungeon", undefined);
    s.badges.set("clubDungeon", await fetchDungeonStatus(s, NO_SCRIM));
  },
  expedition: async (s) => {
    const p = await s.player();
    if (!p.clubId || !featureUnlocked(p, featureId("EXPEDITIONS"))) return s.badges.set("expedition", undefined);
    s.badges.set("expedition", await fetchExpeditionStatus(s));
  },
} satisfies Record<string, Feed>;

export type BadgeFeed = keyof typeof BADGE_FEEDS;

/** a feed fetched this recently is not fetched again (seconds): the session's start and the first home screen share one */
const FRESH_S = 60;
const fetchedAt = new WeakMap<Session, Map<BadgeFeed, number>>();

export interface FetchOptions {
  /** feeds a screen fetches itself (it sets their inputs from its own answers) */
  except?: readonly BadgeFeed[];
  /** epoch seconds */
  now?: number;
  log?: (e: unknown) => void;
}

/** Fetches the feeds not fetched within the last minute; a failure is logged and leaves its input, never thrown. */
export async function fetchBadgeInputs(session: Session, o: FetchOptions = {}): Promise<void> {
  const now = o.now ?? serverNow();
  let at = fetchedAt.get(session);
  if (!at) fetchedAt.set(session, (at = new Map()));
  const names = (Object.keys(BADGE_FEEDS) as BadgeFeed[]).filter((n) => !o.except?.includes(n) && !(now - (at.get(n) ?? -Infinity) < FRESH_S));
  for (const n of names) at.set(n, now);
  await Promise.all(
    names.map((n) =>
      BADGE_FEEDS[n](session, now).catch((e: unknown) => {
        at.delete(n); // asked again next time
        o.log?.(e);
      }),
    ),
  );
}
