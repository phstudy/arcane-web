// Each badge source's rule: a pure count over the badge state (the player, the gamedata, what the server answered the
// screens, the marks kept in the browser, the time). A badge with a context (a list item's unit, quest or event, an
// ability row's index) counts that one thing; without one, the source's total. A source this client cannot count yet
// says why instead (its badges stay hidden).
import type { Gamedata } from "../content/gamedata";
import { featureId, featureUnlocked } from "../content/lockable-features";
import {
  ClubRole,
  FriendStatus,
  PlayerActivityType as T,
  RaidTierStates,
  StoreItemSize,
  type ClubDungeonStatus,
  type ClubInvite,
  type ClubItemRequest,
  type Event,
  type EventGroup,
  type EventMilestoneRewardStatus,
  type ExpeditionStatus,
  type Friend,
  type HomeClubWarResponse,
  type InventoryItem,
  type LeaderboardChallengeDefinition,
  type LimitedTimeArena,
  type LimitedTimeArenaStatus,
  type Player,
  type RaidDefinition,
  type RaidStatus,
  type RaidTier,
  type RaidTiersStatus,
  type StoreResponse,
  type TowerEvent,
} from "../gen/serverproto_pb";
import { collectionUnits } from "../screens/collection-data";
import { isActive, progressOf, statusOf, tierPasses } from "../screens/events-data";
import { warDef } from "../screens/club-war-data";
import { campaignCards, campaignGroups } from "../screens/campaign-data";
import { badgedQuest, hasGold, type Season } from "../screens/passport-data";
import { completeAllClaimable, dailyQuests } from "../screens/quests-data";
import { energyGifts, giftReady } from "../screens/energy-gifts";
import {
  canPromote,
  canTierUpGear,
  canUpgradeAbility,
  canUpgradeAnyAbility,
  gearSlots,
  gearSlotState,
  ownedBy,
  promotionTable,
  trainingStatus,
  trainingTable,
  UPGRADE_TABLES,
  type Owned,
} from "../screens/unit-upgrades";
import { CAMPAIGN_TABLES } from "../screens/campaign-data";
import { spellEntries } from "../screens/spell-collection";
import { GM_KOTH_DEFENSE } from "../screens/pvp-data";
import type { BadgeSourceName } from "./sources";

/** the gamedata tables the rules read */
export const BADGE_TABLES = [...new Set([...UPGRADE_TABLES, ...CAMPAIGN_TABLES, "spell", "clubWar", "energyConstants"])];

/** What was fetched from the server that badges count (absent: not fetched yet, the badge counts none). */
export interface BadgeInputs {
  /** unread mail (count_unread_inbox_messages) */
  inboxUnread?: number;
  /** when the news page last changed, epoch seconds (its Last-Modified) */
  newsModified?: number;
  /** the tournament's attack cooldown end, epoch seconds (home_koth) */
  tournamentCooldownEnd?: number;
  /** the scheduled events, their groups and the tower events (home_scheduled_events, the events screen) */
  scheduledEvents?: { events: readonly Event[]; groups: readonly EventGroup[]; towerEvents?: readonly TowerEvent[] };
  /** the event milestone tables' statuses (home_scheduled_events, the events screen) */
  milestones?: readonly EventMilestoneRewardStatus[];
  /** the running contests (home_scheduled_events, the contest and arena screens) */
  contests?: readonly LeaderboardChallengeDefinition[];
  /** the arena events and the player's statuses in them (home_scheduled_events, home_lta_statuses, the arena screens) */
  arenas?: readonly LimitedTimeArena[];
  arenaStatuses?: readonly LimitedTimeArenaStatus[];
  /** the passholder season running (its Gold item: which finished quests count) */
  passholderSeason?: Season | null;
  /** the player's friends and friend requests (home_friends, the friends screen) */
  friends?: readonly BadgeFriend[];
  /** the store's tabs (home_store, the store screen) */
  store?: StoreResponse;
  /** the club invites the player sees (home_club_invites): an officer's include the club's join requests */
  clubInvites?: readonly ClubInvite[];
  /** the club's item requests and the donations left today (home_club_donations) */
  clubDonations?: { requests: readonly ClubItemRequest[]; remaining: bigint };
  /** the club war's state for the player (home_club_war) */
  clubWar?: HomeClubWarResponse;
  /** the club's raids (home_get_raid_statuses) */
  raids?: { statuses: readonly RaidStatus[]; definitions: readonly RaidDefinition[]; tiers: readonly RaidTiersStatus[] };
  /** how many raid rewards wait to be opened (home_raid_pending_rewards) */
  raidPendingRewards?: number;
  /** the club's inventory (get_club_item_inventory): the club-only items a raid start costs */
  clubItems?: readonly InventoryItem[];
  /** the club expedition (get_expedition_status) */
  expedition?: ExpeditionStatus;
  /** the club dungeon's status for the player (club_dungeon_status; absent while it is locked) */
  clubDungeon?: ClubDungeonStatus;
}

/** a friend as the badges count them: a friend request, the gifts they sent, the brawl invites missed */
export interface BadgeFriend {
  /** the friend's public id */
  id: string;
  status: FriendStatus;
  /** free gifts this friend sent that wait to be claimed */
  toClaim: number;
  invitesMissed: number;
}

/** Marks kept in the browser per account (what the player has looked at). */
export interface BadgeMarks {
  /** units whose new skins were not looked at (new-items.ts) */
  newSkins: ReadonlySet<number>;
  /** emotes received and not looked at (new-items.ts) */
  newEmotes: ReadonlySet<number>;
  /** talismans received and not looked at (new-items.ts) */
  newPins: ReadonlySet<number>;
  /** the tournament cooldown end the player saw expire (the tournament screen opened after it) */
  tournamentCooldownSeen: number;
  /** store packs on offer whose tab the player has not looked at since they came */
  storeNew: ReadonlySet<bigint>;
  /** the club war registration end the player saw (the club war screen opened in the registration phase) */
  clubWarRegistrationSeen: number;
  /** the player's calendar day ("y-m-d") the club activities were last shown */
  clubActivitiesViewed: string;
  /** epoch seconds: club item requests made up to then were seen */
  clubRequestsSeen: number;
  /** epoch seconds the news page was last opened (0: never) */
  newsOpened: number;
  /** raid attempts whose raid the player has looked at */
  raidAttemptsViewed: ReadonlySet<string>;
  /** arena states looked at: "<id>:active", "<id>:preview", "<id>:closed:<index>" */
  arenasViewed: ReadonlySet<string>;
  /** campaigns opened */
  campaignsSeen: ReadonlySet<number>;
  /** features unlocked whose newly-unlocked mark was not cleared (their screen not opened yet) */
  newFeatures: ReadonlySet<number>;
  /** the club dungeon (its id: one per club and week) the player last opened */
  clubDungeonSeen: string;
}

export interface BadgeState {
  player: Player;
  gd: Gamedata;
  /** epoch seconds */
  now: number;
  inputs: BadgeInputs;
  marks: BadgeMarks;
}

/** What a badge counts for: a unit / quest / event id, and a place in a list (an ability row). */
export interface BadgeContext {
  id?: bigint;
  index?: number;
  /** a list item known by a string id (a friend's public id) */
  key?: string;
}

export type BadgeRule =
  | {
      count(s: BadgeState, ctx: BadgeContext): number;
      /** the source counts one thing per list item: a badge of a list item without its context shows nothing */
      perItem?: true;
    }
  | { untracked: string };

// --- units ------------------------------------------------------------------------------------------------------------

interface Units {
  owned: Owned;
  list: ReturnType<typeof collectionUnits>;
}
const unitsMemo = new WeakMap<BadgeState, Units>();
function units(s: BadgeState): Units {
  let u = unitsMemo.get(s);
  if (!u) unitsMemo.set(s, (u = { owned: ownedBy(s.player), list: collectionUnits(s.gd, s.player) }));
  return u;
}

/** a per-unit rule: the context's unit, else how many units it holds for */
function perUnit(test: (s: BadgeState, u: Units["list"][number], owned: Owned, ctx: BadgeContext) => boolean): BadgeRule {
  return {
    perItem: true,
    count(s, ctx) {
      const all = units(s);
      if (ctx.id === undefined) return all.list.filter((u) => test(s, u, all.owned, ctx)).length;
      const u = all.list.find((x) => BigInt(x.row.id as number) === ctx.id);
      return u && test(s, u, all.owned, ctx) ? 1 : 0;
    },
  };
}

const canGear = (s: BadgeState, u: Units["list"][number], owned: Owned): boolean => {
  if (!u.owned) return false;
  const slots = gearSlots(u.row, u.owned);
  const items = s.gd.byId("inventoryItem");
  const states = slots.map((_, i) => gearSlotState(u.owned!, slots, i, owned, items));
  return canTierUpGear(u.owned, u.row) || states.includes("can-equip") || states.includes("can-craft");
};

// --- quests -----------------------------------------------------------------------------------------------------------

/** finished quests of these types (the context's quest only) */
function finished(s: BadgeState, types: readonly T[], ctx: BadgeContext): number {
  return s.player.activities.filter((a) => types.includes(a.type) && (ctx.id === undefined || a.definitionId === ctx.id) && a.currentValue >= a.requiredValue).length;
}

/** the daily quest types the daily badge counts */
const DAILY_TYPES = [T.DAILY_PLAYER_ACTIVITY, T.TUTORIAL_PLAYER_ACTIVITY, T.DAILY_OPTIONAL_ACTIVITY];

// --- events -----------------------------------------------------------------------------------------------------------

/** An event the player can battle in now: running, its attempts left and cooldown over, a tier open to the squad. */
export function playableEvent(s: BadgeState, e: Event): boolean {
  if (!isActive(e, s.now)) return false;
  const status = statusOf(s.player, e.contentId);
  if (!status || status.battlesRemaining === 0n || s.now < Number(status.nextBattleCooldownTimestamp)) return false;
  return e.tiers.some((t) => !!t.id && (!e.requirePreviousTierCompletion || !!progressOf(s.player, t.id)) && tierPasses(s.gd, s.player, t));
}

const featureOpen = (s: BadgeState, name: string) => featureUnlocked(s.player, featureId(name));

const untracked = (why: string) => ({ untracked: why });

/**
 * The club dungeon's badge: while the player can take part, a dungeon not opened yet (a new week), or attempts left
 * while the player stands behind the club's furthest node (the furthest of the player and the members on the map).
 */
export function dungeonBadge(s: ClubDungeonStatus | undefined, seen: string): number {
  if (!s?.canParticipate) return 0;
  if (seen !== s.dungeonId) return 1;
  if (s.limitedAttemptsRemaining === 0n) return 0;
  const at = (p: { currentMap: bigint; currentNode: bigint }) => [p.currentMap, p.currentNode] as const;
  let club = at(s);
  for (const p of s.otherPlayers) {
    const o = at(p);
    if (o[0] > club[0] || (o[0] === club[0] && o[1] > club[1])) club = o;
  }
  const me = at(s);
  return me[0] < club[0] || (me[0] === club[0] && me[1] < club[1]) ? 1 : 0;
}

/** how many of an item the player holds */
const held = (p: Player, id: bigint): bigint => p.itemInventory.filter((i) => i.id === id).reduce((n, i) => n + i.count, 0n);

// --- event milestones -------------------------------------------------------------------------------------------------

/** the milestone table statuses asked for (one table, or all) that have not expired */
function liveMilestones(s: BadgeState, table?: bigint): EventMilestoneRewardStatus[] {
  return (s.inputs.milestones ?? []).filter((m) => (table === undefined || m.rewardTableId === table) && s.now < Number(m.expirationTimestamp));
}

/** personal milestone rewards the player reached and has not claimed (one table, or all) */
function personalMilestones(s: BadgeState, table?: bigint): number {
  return liveMilestones(s, table).reduce((n, m) => {
    const points = held(s.player, m.milestonePointItemId);
    return n + m.personalRewards.filter((r) => !r.claimed && r.requiredValue <= points).length;
  }, 0);
}

/** club milestone rewards the player's club reached and the player has not claimed (tables stamped with their club) */
function clubMilestones(s: BadgeState, table?: bigint): number {
  return liveMilestones(s, table).reduce((n, m) => {
    if (!m.stampedPublicClubId || m.stampedPublicClubId !== s.player.clubId) return n;
    return n + m.clubRewards.filter((r) => !r.claimed && r.requiredValue <= m.clubPoints).length;
  }, 0);
}

const milestones = (s: BadgeState, table: bigint) => personalMilestones(s, table) + clubMilestones(s, table);

// --- event groups -----------------------------------------------------------------------------------------------------

/** A group the player has not activated once its first event began: it counts one (to activate) and no milestones. */
function needsActivation(s: BadgeState, g: EventGroup | undefined): boolean {
  if (!g || g.hasPlayerActivated) return false;
  const e = s.inputs.scheduledEvents;
  const starts = [
    ...(e?.events ?? []).filter((x) => x.eventGroupId === g.contentId).map((x) => x.beginTimestamp),
    ...(e?.towerEvents ?? []).filter((x) => x.eventGroupId === g.contentId).map((x) => x.beginTimestamp),
  ];
  if (!starts.length) return false;
  return Number(starts.reduce((a, b) => (b < a ? b : a))) <= s.now;
}

/** a group's count: its playable events and the milestone rewards its tower events hold */
function groupCount(s: BadgeState, id: bigint): number {
  const e = s.inputs.scheduledEvents;
  if (needsActivation(s, e?.groups.find((g) => g.contentId === id))) return 1;
  const playable = (e?.events ?? []).filter((x) => x.eventGroupId === id && playableEvent(s, x)).length;
  return playable + (e?.towerEvents ?? []).filter((t) => t.eventGroupId === id).reduce((n, t) => n + milestones(s, t.milestoneRewardTableId), 0);
}

// --- arenas -----------------------------------------------------------------------------------------------------------

const arenaActive = (a: LimitedTimeArena, now: number) => Number(a.startTime) < now && now < Number(a.endTime);
const arenaPreview = (a: LimitedTimeArena, now: number) => now < Number(a.startTime);
/** how long after a closed spell ends the arena counts as just reopened (seconds) */
const JUST_CLOSED_S = 3600;

/** the closed spell of the arena that ended within the last hour, if any */
function justClosedIndex(a: LimitedTimeArena, now: number): number | undefined {
  const i = a.closedTimes.findIndex((c) => Number(c.closedEndTime) < now && now < Number(c.closedEndTime) + JUST_CLOSED_S);
  return i < 0 ? undefined : i;
}

/** the keys of the arena's states the player sees now (BadgeMarks.arenasViewed) */
export function arenaViewKeys(a: LimitedTimeArena, now: number): string[] {
  const id = String(a.definitionId);
  const closed = justClosedIndex(a, now);
  return [...(arenaActive(a, now) ? [`${id}:active`] : []), ...(arenaPreview(a, now) ? [`${id}:preview`] : []), ...(closed !== undefined ? [`${id}:closed:${closed}`] : [])];
}

/** a per-arena rule: the context's arena, else every arena; nothing until arenas are open to the player */
function perArena(count: (s: BadgeState, a: LimitedTimeArena) => number): BadgeRule {
  return {
    perItem: true,
    count: (s, ctx) => (featureOpen(s, "LIMITED_TIME_ARENA") ? (s.inputs.arenas ?? []).filter((a) => ctx.id === undefined || a.definitionId === ctx.id).reduce((n, a) => n + count(s, a), 0) : 0),
  };
}

/** a unit's free battles are spent and the player holds more stamina items than its next refresh costs */
function canRefreshStamina(s: BadgeState, a: LimitedTimeArena): boolean {
  const data = a.staminaData;
  const status = s.inputs.arenaStatuses?.find((x) => x.definitionId === a.definitionId);
  if (!data || !status) return false;
  const owned = held(s.player, data.staminaItemId);
  return status.unitStaminaData.some((u) => u.timesBattled >= data.freeStaminaUsageCount && u.timesRefreshed < BigInt(data.staminaCost.length) && owned > data.staminaCost[Number(u.timesRefreshed)]!);
}

// --- raids ------------------------------------------------------------------------------------------------------------

/** the raid statuses of the context's raid (all without one) */
const raidStatuses = (s: BadgeState, ctx: BadgeContext) => (s.inputs.raids?.statuses ?? []).filter((r) => ctx.id === undefined || r.raidId === ctx.id);
const raidDef = (s: BadgeState, id: bigint) => s.inputs.raids?.definitions.find((d) => d.id === id);
const officer = (s: BadgeState) => s.player.clubRole === ClubRole.CO_LEADER_ROLE || s.player.clubRole === ClubRole.LEADER_ROLE;

/** the club (for a club-only item) or the player holds what the tier's start costs */
function affordable(s: BadgeState, tier: RaidTier): boolean {
  const item = s.gd.byId("inventoryItem").get(Number(tier.startCostId));
  if (!item) return false;
  const owned = item.isClubInventoryExclusive ? (s.inputs.clubItems ?? []).filter((i) => i.id === tier.startCostId).reduce((n, i) => n + i.count, 0n) : held(s.player, tier.startCostId);
  return owned >= BigInt(tier.startCostCount);
}

// --- energy -----------------------------------------------------------------------------------------------------------

/** the energies whose daily gift waits unclaimed now (the quest list's gift rows that can be claimed) */
const energyGiftsOpen = (s: BadgeState): number => energyGifts(s.player, s.gd, s.now).filter((g) => giftReady(g, s.now)).length;

// --- store, clubs, friends --------------------------------------------------------------------------------------------

/** a store tab's new packs (the shipments tab: whether shipments were newly unlocked) */
function storeTabCount(s: BadgeState, tab: StoreResponse["tabs"][number]): number {
  if (tab.itemSize === StoreItemSize.SHIPMENT_STORE_ITEM_SIZE) return s.marks.newFeatures.has(featureId("SHIPMENTS")) ? 1 : 0;
  return tab.items.filter((i) => s.marks.storeNew.has(i.id)).length;
}

/** the player's calendar day as the club activities mark keeps it */
export const calendarDay = (p: Pick<Player, "currentCalendarDate">): string => (p.currentCalendarDate ? `${p.currentCalendarDate.year}-${p.currentCalendarDate.month}-${p.currentCalendarDate.day}` : "");
const isFriend = (f: Pick<Friend, "status">) => f.status === FriendStatus.FRIEND;

export const BADGE_RULES = {
  unitTraining: perUnit((s, u, owned) => !!u.owned && trainingStatus(u.owned, Number(s.player.level), owned, trainingTable(s.gd)) === "can-train"),
  unitPromotion: perUnit((s, u, owned) => canPromote(u.row, u.owned, owned, promotionTable(s.gd))),
  unitAbility: perUnit((_s, u, owned, ctx) => !!u.owned && (ctx.index === undefined ? canUpgradeAnyAbility(u.row, u.owned, owned) : canUpgradeAbility(u.row, u.owned, ctx.index, owned))),
  unitGear: perUnit(canGear),
  unitSkin: {
    perItem: true,
    count: (s, ctx) => (ctx.id !== undefined && s.marks.newSkins.has(Number(ctx.id)) ? 1 : 0),
  },
  dailyQuests: {
    perItem: true,
    count(s, ctx) {
      // an energy gift's row (key "gift <energy item>"): its gift is open
      if (ctx.key?.startsWith("gift ")) return energyGifts(s.player, s.gd, s.now).filter((g) => `gift ${g.itemId}` === ctx.key && giftReady(g, s.now)).length;
      const n = finished(s, DAILY_TYPES, ctx);
      if (ctx.id !== undefined) return n;
      return n + (completeAllClaimable(dailyQuests(s.player)) ? 1 : 0) + energyGiftsOpen(s);
    },
  },
  achievements: { perItem: true, count: (s, ctx) => finished(s, [T.LIFETIME_PLAYER_ACTIVITY], ctx) },
  passholderQuests: {
    perItem: true,
    count(s, ctx) {
      if (!featureOpen(s, "PASSPORT_SEASON")) return 0;
      const season = s.inputs.passholderSeason;
      const gold = !!season && hasGold(s.player, season);
      return s.player.activities.filter((a) => (ctx.id === undefined || a.definitionId === ctx.id) && badgedQuest(a, gold)).length;
    },
  },
  inbox: { count: (s) => s.inputs.inboxUnread ?? 0 },
  clubInvites: {
    count: (s) => (featureOpen(s, "CLUBS") && !s.player.clubId ? s.player.clubInvites.filter((i) => i.senderId !== s.player.id).length : 0),
  },
  tournament: {
    count(s) {
      const end = s.inputs.tournamentCooldownEnd;
      return end !== undefined && end > 0 && end < s.now && end !== s.marks.tournamentCooldownSeen ? 1 : 0;
    },
  },
  scheduledEvent: {
    perItem: true,
    count(s, ctx) {
      const events = s.inputs.scheduledEvents?.events ?? [];
      return events.filter((e) => (ctx.id === undefined || e.contentId === ctx.id) && playableEvent(s, e)).length;
    },
  },
  scheduledEventGroup: {
    perItem: true,
    count: (s, ctx) => (ctx.id !== undefined ? groupCount(s, ctx.id) : (s.inputs.scheduledEvents?.groups ?? []).reduce((n, g) => n + groupCount(s, g.contentId), 0)),
  },
  friendInvites: {
    count: (s) => (featureOpen(s, "FRIENDS") ? (s.inputs.friends ?? []).filter((f) => f.status === FriendStatus.PENDING_SELF_ACCEPT).length : 0),
  },
  friendGifts: { count: (s) => (s.inputs.friends ?? []).filter((f) => isFriend(f) && f.toClaim > 1).length },
  friendlyBrawlInvitesMissed: {
    perItem: true,
    count: (s, ctx) => (s.inputs.friends ?? []).filter((f) => isFriend(f) && (ctx.key === undefined || f.id === ctx.key)).reduce((n, f) => n + f.invitesMissed, 0),
  },
  store: {
    perItem: true,
    count(s, ctx) {
      const tabs = s.inputs.store?.tabs ?? [];
      if (ctx.id === undefined) return tabs.filter((t) => !t.hidden).reduce((n, t) => n + storeTabCount(s, t), 0);
      const tab = tabs.find((t) => t.id === ctx.id);
      return tab ? storeTabCount(s, tab) : 0;
    },
  },
  clubs: { count: (s) => (s.marks.newFeatures.has(featureId("CLUBS")) ? 1 : 0) },
  shipments: { count: (s) => (featureOpen(s, "SHIPMENTS") && s.marks.newFeatures.has(featureId("SHIPMENTS")) ? 1 : 0) },
  clubJoinRequests: {
    count: (s) => (featureOpen(s, "CLUBS") && s.player.clubId ? (s.inputs.clubInvites ?? []).filter((i) => i.clubId === s.player.clubId && i.playerId === i.senderId).length : 0),
  },
  clubDonations: {
    count(s) {
      const d = s.inputs.clubDonations;
      if (!featureOpen(s, "CLUBS") || !d) return 0;
      const n = d.requests.filter((r) => r.owner?.id !== s.player.id && held(s.player, r.itemId) > 0n && Number(r.created) > s.marks.clubRequestsSeen).length;
      return Math.min(n, Number(d.remaining));
    },
  },
  clubQuests: { count: (s) => (s.player.clubId && calendarDay(s.player) && calendarDay(s.player) !== s.marks.clubActivitiesViewed ? 1 : 0) },
  clubWarRegister: {
    count(s) {
      const w = s.inputs.clubWar;
      if (!w || w.isPlayerRegistered) return 0;
      const phase = warDef(s.gd, w.clubWarDefId)?.phases[Number(w.currentPhase)]?.phaseType;
      return phase === "REGISTRATION" && Number(w.currentPhaseEndTime) !== s.marks.clubWarRegistrationSeen ? 1 : 0;
    },
  },
  clubWarReward: { count: (s) => (s.inputs.clubWar?.hasUnclaimedReward ? 1 : 0) },
  sorcererStone: {
    perItem: true,
    count(s, ctx) {
      if (!featureOpen(s, "SORCERER_STONE")) return 0;
      const items = s.gd.byId("inventoryItem");
      if (!s.player.itemInventory.some((i) => items.get(Number(i.id))?.type === "SORCERER_STONE")) return 0;
      const bare = (u: Player["unitInventory"][number]) => u.sorcererStoneId === 0n;
      if (ctx.id === undefined) return s.player.unitInventory.some(bare) ? 1 : 0;
      const u = s.player.unitInventory.find((x) => x.definitionId === ctx.id);
      return u && bare(u) ? 1 : 0;
    },
  },
  eventMilestonePersonal: { perItem: true, count: (s, ctx) => personalMilestones(s, ctx.id) },
  eventMilestoneClub: { perItem: true, count: (s, ctx) => clubMilestones(s, ctx.id) },
  contestMilestones: {
    perItem: true,
    count: (s, ctx) => (s.inputs.contests ?? []).filter((c) => ctx.id === undefined || c.definitionId === ctx.id).reduce((n, c) => n + milestones(s, c.personalMilestoneTableId), 0),
  },
  newCampaigns: {
    count: (s) => campaignGroups(s.gd).reduce((n, g) => n + campaignCards(s.gd, s.player, g.id).filter((c) => c.unlocked && !s.marks.campaignsSeen.has(c.id)).length, 0),
  },
  raidNew: {
    perItem: true,
    count: (s, ctx) => raidStatuses(s, ctx).filter((r) => r.currentState === RaidTierStates.IN_PROGRESS && !!r.attemptId && !s.marks.raidAttemptsViewed.has(r.attemptId)).length,
  },
  raidAttempts: { perItem: true, count: (s, ctx) => raidStatuses(s, ctx).reduce((n, r) => n + (r.maxAttempts > 0n ? Number(r.remainingAttempts) : 0), 0) },
  raidMilestones: {
    perItem: true,
    count: (s, ctx) =>
      raidStatuses(s, ctx).reduce((n, r) => {
        const def = raidDef(s, r.raidId);
        return n + (def ? milestones(s, def.milestoneRewardTable) : 0);
      }, 0),
  },
  raidPendingRewards: { count: (s) => ((s.inputs.raidPendingRewards ?? 0) > 0 ? 1 : 0) },
  raidCurrency: {
    perItem: true,
    count: (s, ctx) => (officer(s) ? raidStatuses(s, ctx).filter((r) => r.currentState === RaidTierStates.UNSTARTED && !!raidDef(s, r.raidId)?.tiers.some((t) => affordable(s, t))).length : 0),
  },
  raidTierCurrency: {
    perItem: true,
    count(s, ctx) {
      if (!officer(s)) return 0;
      // a tier's badge names the tier's place in its raid's tier list
      return (s.inputs.raids?.statuses ?? []).filter((r) => {
        if (r.currentState !== RaidTierStates.UNSTARTED) return false;
        const tiers = s.inputs.raids?.tiers.find((t) => t.raidId === r.raidId)?.statuses ?? [];
        return (raidDef(s, r.raidId)?.tiers ?? []).some((t, i) => {
          const status = tiers.find((x) => Number(x.tierIndex) === i);
          return (ctx.id === undefined || ctx.id === BigInt(i)) && !!status && !status.isLocked && affordable(s, t);
        });
      }).length;
    },
  },
  arenaMilestones: perArena((s, a) => {
    const contest = (s.inputs.contests ?? []).find((c) => c.definitionId === a.leaderboardChallengeDefinition && c.startTime === a.startTime);
    return contest?.milestoneRewards ? milestones(s, contest.milestoneRewards.id) : 0;
  }),
  arenaFirstSeenActive: perArena((s, a) => (arenaActive(a, s.now) && !s.marks.arenasViewed.has(`${a.definitionId}:active`) ? 1 : 0)),
  arenaFirstSeenPreview: perArena((s, a) => (arenaPreview(a, s.now) && !s.marks.arenasViewed.has(`${a.definitionId}:preview`) ? 1 : 0)),
  arenaJustClosed: perArena((s, a) => {
    const i = justClosedIndex(a, s.now);
    return i !== undefined && !s.marks.arenasViewed.has(`${a.definitionId}:closed:${i}`) ? 1 : 0;
  }),
  arenaPendingRewards: perArena((s, a) => (s.inputs.arenaStatuses?.find((x) => x.definitionId === a.definitionId)?.pendingRewards.some((r) => !r.rewardClaimed) ? 1 : 0)),
  arenaStaminaRefresh: perArena((s, a) => (arenaActive(a, s.now) && canRefreshStamina(s, a) ? 1 : 0)),
  expeditionRewards: {
    count(s) {
      const e = s.inputs.expedition;
      const table = e?.milestoneRewardTable;
      const m = e?.milestoneRewardStatus;
      if (!featureOpen(s, "EXPEDITIONS") || !table || !m || s.now >= Number(table.expirationTimestamp)) return 0;
      const points = held(s.player, m.milestonePointItemId);
      return m.clubRewards.filter((r) => !r.claimed && r.requiredValue <= m.clubPoints).length + m.personalRewards.filter((r) => !r.claimed && r.requiredValue <= points).length;
    },
  },
  // the news page changed since the player last opened it (its feature open)
  news: { count: (s) => (featureOpen(s, "NEWSLETTER") && s.inputs.newsModified !== undefined && s.inputs.newsModified > s.marks.newsOpened ? 1 : 0) },
  dailyLogin: {
    // the daily login (its feature open): today's reward not claimed, a VIP's bonus not taken; the purchased login
    // calendars (daily rewards) are not counted yet
    count(s, ctx) {
      const st = s.player.dailyLoginStatus;
      // a calendar's own tab names it and counts its claimable daily rewards only (the reference shows no badge on the
      // daily login's tab while today's reward waits); those are not counted yet
      if (ctx.id !== undefined && ctx.id !== 0n) return 0;
      if (!featureOpen(s, "DAILY_LOGIN")) return 0;
      return (st?.todayClaimed ? 0 : 1) + (Number(s.player.vipExpireTimestamp) > s.now && !st?.todayBonusGranted ? 1 : 0);
    },
  },
  pins: {
    perItem: true,
    count(s, ctx) {
      if (!featureOpen(s, "PINS")) return 0;
      if (ctx.id !== undefined) return s.marks.newPins.has(Number(ctx.id)) ? 1 : 0;
      return s.marks.newFeatures.has(featureId("PINS")) ? 1 : s.marks.newPins.size;
    },
  },
  tournamentDefense: {
    // the defense squad short of what the player holds: fewer than two spells while more are owned, or fewer than five
    // units while more are owned
    count(s) {
      if (!featureOpen(s, "KOTH")) return 0;
      const sel = s.player.squadSelections.find((x) => x.gameMode === GM_KOTH_DEFENSE && x.slot === 0n);
      const spells = sel?.spellIds.length ?? 0;
      const units = sel?.unitIds.length ?? 0;
      return (spells < 2 && spells < s.player.spellInventory.length) || (units < 5 && units < s.player.unitInventory.length) ? 1 : 0;
    },
  },
  spellUpgrade: {
    perItem: true,
    count(s, ctx) {
      const all = spellEntries(s.gd, s.player, units(s).owned).filter((e) => e.canUpgrade);
      return ctx.id === undefined ? all.length : all.filter((e) => BigInt(e.id) === ctx.id).length;
    },
  },
  supportMessages: untracked("the support desk is not part of this client"),
  clubDungeon: { count: (s) => dungeonBadge(s.inputs.clubDungeon, s.marks.clubDungeonSeen) },
  newEmote: { perItem: true, count: (s, ctx) => (ctx.id === undefined ? s.marks.newEmotes.size : s.marks.newEmotes.has(Number(ctx.id)) ? 1 : 0) },
} satisfies Record<BadgeSourceName, BadgeRule>;

export type TrackedSource = { [K in BadgeSourceName]: (typeof BADGE_RULES)[K] extends { untracked: string } ? never : K }[BadgeSourceName];
