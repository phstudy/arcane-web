import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { applyBadges, setBadgeContext, type ShownBadge } from "../../src/badges/apply";
import { badgeLit } from "../../src/screens/badge";
import { MarkStore } from "../../src/badges/marks";
import { BadgeModel } from "../../src/badges/model";
import { GM_KOTH_DEFENSE } from "../../src/screens/pvp-data";
import { BADGE_RULES, type BadgeContext, type BadgeInputs, type TrackedSource } from "../../src/badges/rules";
import { BADGE_SOURCES, sourcesOf, type BadgeSourceName } from "../../src/badges/sources";
import { Gamedata } from "../../src/content/gamedata";
import { featureId } from "../../src/content/lockable-features";
import {
  ClubDungeonStatusSchema,
  ClubInviteSchema,
  ClubItemRequestSchema,
  ClubRole,
  DailyLoginStatusSchema,
  EventGroupSchema,
  EventMilestoneRewardStatusSchema,
  EventSchema,
  ExpeditionStatusSchema,
  FriendStatus,
  HomeClubWarResponseSchema,
  LeaderboardChallengeDefinitionSchema,
  LimitedTimeArenaSchema,
  LimitedTimeArenaStatusSchema,
  PlayerActivityType as T,
  RaidDefinitionSchema,
  RaidStatusSchema,
  RaidTierStates,
  RaidTiersStatusSchema,
  StoreResponseSchema,
  TowerEventSchema,
  type Player,
} from "../../src/gen/serverproto_pb";
import type { Season } from "../../src/screens/passport-data";
import { noteNew } from "../../src/screens/new-items";
import type { Session } from "../../src/app";
import { fetchBadgeInputs } from "../../src/badges/feeds";
import { fakeSession } from "../support/fake-session";
import { badgeComponent, badgeModel, masksOf, MemoryStorage } from "../support/badges";
import { EMOTE, GEAR, GOLD, HERO, HERO_ROW, LOC, PIN_ITEM, POTIONS, SPELL, SPELL_SHARDS, TABLES, TOKENS, heroUnit, playerWith } from "../support/unit-gamedata";
import { build, image, view } from "../support/ui-tree";

// The badge model: one list of sources (src/badges/sources.ts), each with its rule or why it is not tracked
// (src/badges/rules.ts), every tracked one tested here, and the badges of every drawn view bound from it.

const NOW = 1_000_000;
/** an item the tests use for points, stamina and raid costs */
const POINTS = 77;
/** a club-only item */
const CLUB_ITEM = 78;
const STONE = 88;
const ENERGY = 500;

/** tables beside the unit ones: a club war, energies with daily gifts, a campaign, items of several kinds */
const EXTRA: Record<string, unknown[]> = {
  clubWar: [{ id: 5, phases: [{ phaseType: "REGISTRATION", durationS: 60 }, { phaseType: "BATTLE", durationS: 60 }] }],
  energyConstants: [{ id: 600, dailyGiftExpireSeconds: 7200 }],
  campaignGroup: [{ id: 1, sortOrder: 0, nameKey: "G" }],
  campaign: [{ id: 100, campaignGroup: 1, maps: [{ nodes: [{ battles: [{}] }] }] }],
};
const EXTRA_ITEMS = [
  { id: POINTS, icon: "icons/points" },
  { id: CLUB_ITEM, icon: "icons/club", isClubInventoryExclusive: true },
  { id: STONE, icon: "icons/stone", type: "SORCERER_STONE" },
];

/** the unit gamedata with the hero in the collection, and the tables above */
const gamedata = () =>
  Gamedata.load(
    {
      tables: async (names) =>
        Object.fromEntries(
          names
            .filter((n) => n in TABLES || n in EXTRA)
            .map((n) => {
              if (n === "unit") return [n, [{ ...structuredClone(HERO_ROW), obtainable: true }]];
              if (n === "inventoryItem") return [n, [...structuredClone(TABLES.inventoryItem), ...EXTRA_ITEMS]];
              if (n === "constants") return [n, [{ ...structuredClone(TABLES.constants[0]), energyIds: { towerEvent: { itemId: ENERGY, energyConstants: 600 } } }]];
              return [n, structuredClone(n in EXTRA ? EXTRA[n] : TABLES[n as keyof typeof TABLES])];
            }),
        ),
    },
    LOC,
    [...Object.keys(TABLES), ...Object.keys(EXTRA)],
  );

interface Setup {
  inputs?: BadgeInputs;
  ctx?: BadgeContext;
  store?: Storage;
}

/** a model over the player with these inputs, and what a badge counting `name` shows */
async function modelFor(player: Player, inputs: BadgeInputs = {}, store?: Storage) {
  const { model, clock } = await badgeModel(player, await gamedata(), NOW, store);
  for (const [k, v] of Object.entries(inputs)) model.set(k as keyof BadgeInputs, v as never);
  const count = (name: BadgeSourceName, ctx?: BadgeContext) => {
    const { mask1, mask2 } = masksOf(name);
    return model.count(mask1, mask2, ctx);
  };
  return { model, clock, count };
}

/** what a badge counting `name` shows for the player */
async function countOf(name: BadgeSourceName, player: Player, s: Setup = {}): Promise<number> {
  return (await modelFor(player, s.inputs, s.store)).count(name, s.ctx);
}

const features = (...names: string[]) => names.map((n) => BigInt(featureId(n)));
const quest = (id: number, type: T, current: number, required = 5) => ({ definitionId: BigInt(id), type, currentValue: BigInt(current), requiredValue: BigInt(required) });
const withActivities = (acts: ReturnType<typeof quest>[], unlocked: bigint[] = []) => {
  const p = playerWith([], {});
  p.activities = acts.map((a) => ({ ...a }) as Player["activities"][number]);
  p.unlockedFeatures = unlocked;
  return p;
};
/** a player of an account, in a club, with these features and items */
const member = (o: { features?: string[]; items?: Record<number, number>; club?: string; role?: ClubRole; units?: Player["unitInventory"] } = {}) => {
  const p = playerWith(o.units ?? [], o.items ?? {});
  p.id = "me";
  p.clubId = o.club ?? "";
  p.clubRole = o.role ?? ClubRole.MEMBER_ROLE;
  p.unlockedFeatures = features(...(o.features ?? []));
  return p;
};
const rich = { [POTIONS]: 1000, [GOLD]: 100000, [TOKENS]: 100, [GEAR.b]: 1, 133: 50 };
const event = (id: number, group: number, begin = NOW - 10, end = NOW + 1000) =>
  create(EventSchema, { contentId: BigInt(id), eventGroupId: BigInt(group), beginTimestamp: BigInt(begin), endTimestamp: BigInt(end), tiers: [{ id: { eventContentId: BigInt(id), tierIndex: 0n }, battleNode: {} }] });
const eventPlayer = (remaining: bigint, cooldown = 0) => {
  const p = playerWith([heroUnit()], {});
  p.eventStatus = [{ eventContentId: 7n, battlesRemaining: remaining, nextBattleCooldownTimestamp: BigInt(cooldown) } as Player["eventStatus"][number]];
  return p;
};
/** a milestone table 9 with one personal reward at 5 points (one claimed) and one club reward at 5 club points */
const table9 = (o: { expires?: number; club?: string } = {}) =>
  create(EventMilestoneRewardStatusSchema, {
    rewardTableId: 9n,
    milestonePointItemId: BigInt(POINTS),
    expirationTimestamp: BigInt(o.expires ?? NOW + 100),
    stampedPublicClubId: o.club ?? "",
    clubPoints: 10n,
    personalRewards: [{ requiredValue: 5n }, { requiredValue: 5n, claimed: true }, { requiredValue: 50n }],
    clubRewards: [{ requiredValue: 5n }],
  });
const arena = (o: { start?: number; closedEnd?: number } = {}) =>
  create(LimitedTimeArenaSchema, {
    definitionId: 4n,
    leaderboardChallengeDefinition: 3n,
    startTime: BigInt(o.start ?? NOW - 10),
    endTime: BigInt(NOW + 1000),
    closedTimes: o.closedEnd ? [{ closedStartTime: BigInt(o.closedEnd - 100), closedEndTime: BigInt(o.closedEnd) }] : [],
    staminaData: { staminaItemId: BigInt(POINTS), freeStaminaUsageCount: 2n, staminaCost: [3n] },
  });
const ARENAS = ["LIMITED_TIME_ARENA"];
const raids = (state: RaidTierStates, o: { max?: bigint; locked?: boolean; cost?: number } = {}): NonNullable<BadgeInputs["raids"]> => ({
  statuses: [create(RaidStatusSchema, { raidId: 1n, attemptId: "a1", currentState: state, maxAttempts: o.max ?? 3n, remainingAttempts: 2n })],
  definitions: [create(RaidDefinitionSchema, { id: 1n, milestoneRewardTable: 9n, tiers: [{ startCostId: BigInt(o.cost ?? POINTS), startCostCount: 5 }] })],
  tiers: [create(RaidTiersStatusSchema, { raidId: 1n, statuses: [{ tierIndex: 0, isLocked: o.locked ?? false }] })],
});
const friend = (status: FriendStatus, toClaim: number, invitesMissed: number, id = "f1") => ({ id, status, toClaim, invitesMissed });

/** For each tracked source: its count when it has something to show, and when it has not (must be 0). */
const CASES = {
  unitTraining: async () => [await countOf("unitTraining", playerWith([heroUnit({ level: 3n })], rich)), await countOf("unitTraining", playerWith([heroUnit({ level: 3n })], {}))],
  unitPromotion: async () => [await countOf("unitPromotion", playerWith([], { [TOKENS]: 25 })), await countOf("unitPromotion", playerWith([], {}))],
  unitAbility: async () => [
    await countOf("unitAbility", playerWith([heroUnit({ gearTier: 3n })], rich), { ctx: { id: BigInt(HERO), index: 0 } }),
    await countOf("unitAbility", playerWith([heroUnit({ gearTier: 3n })], rich), { ctx: { id: BigInt(HERO), index: 1 } }), // the leader has one level
  ],
  unitGear: async () => [await countOf("unitGear", playerWith([heroUnit()], rich)), await countOf("unitGear", playerWith([heroUnit()], {}))],
  unitSkin: async () => {
    const store = new MemoryStorage();
    const p = playerWith([heroUnit()], {});
    p.id = "acct";
    noteNew("acct", { skins: [HERO] }, store);
    return [await countOf("unitSkin", p, { store, ctx: { id: BigInt(HERO) } }), await countOf("unitSkin", p, { store, ctx: { id: 99n } })];
  },
  spellUpgrade: async () => [
    await countOf("spellUpgrade", playerWith([], { [SPELL_SHARDS]: 30 }), { ctx: { id: BigInt(SPELL) } }),
    await countOf("spellUpgrade", playerWith([], { [SPELL_SHARDS]: 29 }), { ctx: { id: BigInt(SPELL) } }),
  ],
  newEmote: async () => {
    const store = new MemoryStorage();
    const p = playerWith([], { [EMOTE]: 1 });
    p.id = "acct";
    noteNew("acct", { emotes: [EMOTE] }, store);
    return [await countOf("newEmote", p, { store, ctx: { id: BigInt(EMOTE) } }), await countOf("newEmote", p, { store, ctx: { id: 99n } })];
  },
  tournamentDefense: async () => {
    // the tournament's defense squad short of units or spells the player holds
    const defending = (units: bigint[]) => {
      const p = member({ features: ["KOTH"], units: [heroUnit()] });
      p.squadSelections = [{ gameMode: GM_KOTH_DEFENSE, slot: 0n, unitIds: units, spellIds: [] } as unknown as Player["squadSelections"][number]];
      return p;
    };
    return [await countOf("tournamentDefense", defending([])), await countOf("tournamentDefense", defending([BigInt(HERO)]))];
  },
  pins: async () => {
    const store = new MemoryStorage();
    const p = member({ features: ["PINS"], items: { [PIN_ITEM]: 1 } });
    noteNew("me", { pins: [PIN_ITEM] }, store);
    const closed = member({ items: { [PIN_ITEM]: 1 } });
    return [await countOf("pins", p, { store }), await countOf("pins", closed, { store })];
  },
  dailyQuests: async () => {
    // a daily energy gift waiting (its energy's gift window open) counts once the gifts are open
    const gifted = (unlocked: string[], start: number) => {
      const p = member({ features: unlocked });
      p.energyTrackers = [{ itemId: BigInt(ENERGY), dailyGifts: [{ startTimestamp: BigInt(start), claimed: false }] } as Player["energyTrackers"][number]];
      return p;
    };
    expect(await countOf("dailyQuests", gifted(["DAILY_ENERGY_GIFT"], NOW - 10))).toBe(1);
    expect(await countOf("dailyQuests", gifted(["DAILY_ENERGY_GIFT"], NOW - 7300))).toBe(0); // expired
    expect(await countOf("dailyQuests", gifted([], NOW - 10))).toBe(0);
    // the gift's own row in the quest list: its energy's gift open
    expect(await countOf("dailyQuests", gifted(["DAILY_ENERGY_GIFT"], NOW - 10), { ctx: { key: `gift ${ENERGY}` } })).toBe(1);
    expect(await countOf("dailyQuests", gifted(["DAILY_ENERGY_GIFT"], NOW + 10), { ctx: { key: `gift ${ENERGY}` } })).toBe(0); // opens later
    return [
      await countOf("dailyQuests", withActivities([quest(1, T.DAILY_PLAYER_ACTIVITY, 5), quest(2, T.DAILY_OPTIONAL_ACTIVITY, 9), quest(3, T.DAILY_PLAYER_ACTIVITY, 1)])),
      await countOf("dailyQuests", withActivities([quest(3, T.DAILY_PLAYER_ACTIVITY, 1), quest(4, T.LIFETIME_PLAYER_ACTIVITY, 5)])),
    ];
  },
  achievements: async () => [await countOf("achievements", withActivities([quest(1, T.LIFETIME_PLAYER_ACTIVITY, 5)])), await countOf("achievements", withActivities([quest(1, T.DAILY_PLAYER_ACTIVITY, 5)]))],
  passholderQuests: async () => {
    const qs = [quest(1, T.SEASONAL_FREE_PLAYER_ACTIVITY, 5), quest(2, T.SEASONAL_PLAYER_ACTIVITY, 5), quest(3, T.SEASONAL_FREE_PLAYER_ACTIVITY, 1)];
    // a Gold quest counts only while the player holds the running season's Gold item; nothing while the feature is locked
    const season = { passportItem: POINTS } as Season;
    expect(await countOf("passholderQuests", withActivities(qs, features("PASSPORT_SEASON")), { inputs: { passholderSeason: season } })).toBe(1);
    const gold = withActivities(qs, features("PASSPORT_SEASON"));
    gold.itemInventory = [{ id: BigInt(POINTS), count: 1n } as Player["itemInventory"][number]];
    return [await countOf("passholderQuests", gold, { inputs: { passholderSeason: season } }), await countOf("passholderQuests", withActivities(qs))];
  },
  inbox: async () => [await countOf("inbox", playerWith([], {}), { inputs: { inboxUnread: 4 } }), await countOf("inbox", playerWith([], {}))],
  clubInvites: async () => {
    const p = playerWith([], {});
    p.id = "me";
    p.unlockedFeatures = features("CLUBS");
    p.clubInvites = [{ senderId: "them" }, { senderId: "me" }] as Player["clubInvites"];
    const inClub = structuredClone(p);
    inClub.clubId = "club";
    return [await countOf("clubInvites", p), await countOf("clubInvites", inClub)];
  },
  tournament: async () => {
    const store = new MemoryStorage();
    const p = playerWith([], {});
    p.id = "acct";
    const { model } = await badgeModel(p, await gamedata(), NOW, store);
    const { mask1, mask2 } = masksOf("tournament");
    model.set("tournamentCooldownEnd", NOW + 60);
    expect(model.count(mask1, mask2)).toBe(0); // still cooling down
    model.set("tournamentCooldownEnd", NOW - 60);
    const on = model.count(mask1, mask2);
    model.sawTournament(); // the tournament screen opened: seen
    return [on, model.count(mask1, mask2)];
  },
  scheduledEvent: async () => [
    await countOf("scheduledEvent", eventPlayer(2n), { inputs: { scheduledEvents: { events: [event(7, 3)], groups: [] } }, ctx: { id: 7n } }),
    await countOf("scheduledEvent", eventPlayer(0n), { inputs: { scheduledEvents: { events: [event(7, 3)], groups: [] } }, ctx: { id: 7n } }),
  ],
  scheduledEventGroup: async () => {
    const group = (activated: boolean) => create(EventGroupSchema, { contentId: 3n, hasPlayerActivated: activated });
    const events = { events: [event(7, 3)], groups: [group(true)] };
    // on cooldown, or not begun: nothing to play
    expect(await countOf("scheduledEventGroup", eventPlayer(2n, NOW + 5), { inputs: { scheduledEvents: events } })).toBe(0);
    expect(await countOf("scheduledEventGroup", eventPlayer(2n), { inputs: { scheduledEvents: { events: [event(7, 3, NOW + 5)], groups: [group(true)] } } })).toBe(0);
    // a group not activated yet counts one (to activate), whatever it holds
    expect(await countOf("scheduledEventGroup", eventPlayer(0n), { inputs: { scheduledEvents: { events: [event(7, 3)], groups: [group(false)] } } })).toBe(1);
    // a tower event's milestone rewards count for its group
    const tower = create(TowerEventSchema, { contentId: 8n, eventGroupId: 3n, beginTimestamp: BigInt(NOW - 10), milestoneRewardTableId: 9n });
    const towers = { scheduledEvents: { events: [], groups: [group(true)], towerEvents: [tower] }, milestones: [table9()] };
    expect(await countOf("scheduledEventGroup", member({ items: { [POINTS]: 10 } }), { inputs: towers })).toBe(1);
    return [await countOf("scheduledEventGroup", eventPlayer(2n), { inputs: { scheduledEvents: events }, ctx: { id: 3n } }), await countOf("scheduledEventGroup", eventPlayer(2n), { inputs: { scheduledEvents: events }, ctx: { id: 4n } })];
  },
  friendInvites: async () => {
    const p = playerWith([], {});
    p.unlockedFeatures = features("FRIENDS");
    const friends = [friend(FriendStatus.PENDING_SELF_ACCEPT, 0, 0), friend(FriendStatus.PENDING_FRIEND_ACCEPT, 0, 0), friend(FriendStatus.FRIEND, 0, 0)];
    return [await countOf("friendInvites", p, { inputs: { friends } }), await countOf("friendInvites", playerWith([], {}), { inputs: { friends } })];
  },
  friendGifts: async () => [
    await countOf("friendGifts", member(), { inputs: { friends: [friend(FriendStatus.FRIEND, 2, 0), friend(FriendStatus.PENDING_SELF_ACCEPT, 5, 0)] } }),
    await countOf("friendGifts", member(), { inputs: { friends: [friend(FriendStatus.FRIEND, 1, 0)] } }), // more than one waiting, as the original counts
  ],
  friendlyBrawlInvitesMissed: async () => {
    // a friend row's badge counts that friend's missed invites
    const two = { friends: [friend(FriendStatus.FRIEND, 0, 3, "a"), friend(FriendStatus.FRIEND, 0, 2, "b")] };
    expect(await countOf("friendlyBrawlInvitesMissed", member(), { inputs: two, ctx: { key: "b" } })).toBe(2);
    expect(await countOf("friendlyBrawlInvitesMissed", member(), { inputs: two, ctx: { key: "c" } })).toBe(0);
    return [
      await countOf("friendlyBrawlInvitesMissed", member(), { inputs: { friends: [friend(FriendStatus.FRIEND, 0, 3)] } }),
      await countOf("friendlyBrawlInvitesMissed", member(), { inputs: { friends: [friend(FriendStatus.PENDING_SELF_ACCEPT, 0, 3)] } }),
    ];
  },
  store: async () => {
    const store = create(StoreResponseSchema, { tabs: [{ id: 1n, items: [{ id: 10n }, { id: 11n }] }, { id: 2n, hidden: true, items: [{ id: 12n }] }] });
    const { model, count } = await modelFor(member(), { store });
    expect(count("store")).toBe(0); // nothing on offer told yet
    model.offerStorePacks([10n, 11n, 12n]); // first told: every pack is new
    expect([count("store"), count("store", { id: 1n }), count("store", { id: 2n })]).toEqual([2, 2, 1]); // hidden tabs left out of the total
    model.sawStorePacks([10n]);
    const on = count("store");
    model.offerStorePacks([10n, 11n, 12n]); // told again: packs looked at stay seen
    expect(count("store")).toBe(1);
    model.sawStorePacks([11n]);
    return [on, count("store")];
  },
  clubs: async () => {
    const { model, count } = await modelFor(member());
    model.unlockedFeatures([featureId("CLUBS"), featureId("PVP")]);
    const on = count("clubs");
    model.sawFeature("CLUBS");
    return [on, count("clubs")];
  },
  shipments: async () => {
    const { model, count } = await modelFor(member({ features: ["SHIPMENTS"] }));
    model.unlockedFeatures([featureId("SHIPMENTS")]);
    const on = count("shipments");
    model.sawFeature("SHIPMENTS");
    return [on, count("shipments")];
  },
  clubJoinRequests: async () => {
    const invites = [create(ClubInviteSchema, { clubId: "c", playerId: "x", senderId: "x" }), create(ClubInviteSchema, { clubId: "c", playerId: "y", senderId: "me" }), create(ClubInviteSchema, { clubId: "d", playerId: "z", senderId: "z" })];
    return [await countOf("clubJoinRequests", member({ club: "c", features: ["CLUBS"] }), { inputs: { clubInvites: invites } }), await countOf("clubJoinRequests", member({ features: ["CLUBS"] }), { inputs: { clubInvites: invites } })];
  },
  clubDonations: async () => {
    const req = (item: number, owner: string, created = NOW - 10) => create(ClubItemRequestSchema, { itemId: BigInt(item), owner: { id: owner }, created: BigInt(created) });
    const requests = [req(POINTS, "them"), req(POINTS, "me"), req(GOLD, "them"), req(POINTS, "other")];
    const { model, count } = await modelFor(member({ club: "c", features: ["CLUBS"], items: { [POINTS]: 1 } }), { clubDonations: { requests, remaining: 1n } });
    const on = count("clubDonations"); // two to give, one donation left today
    expect(on).toBe(1);
    model.sawClubRequests();
    return [on, count("clubDonations")];
  },
  clubQuests: async () => {
    const p = member({ club: "c" });
    p.currentCalendarDate = { year: 2026n, month: 11n, day: 26n } as Player["currentCalendarDate"];
    const { model, count } = await modelFor(p);
    const on = count("clubQuests");
    model.sawClubActivities();
    expect(count("clubQuests")).toBe(0);
    p.currentCalendarDate = { year: 2026n, month: 11n, day: 27n } as Player["currentCalendarDate"];
    model.refresh();
    expect(count("clubQuests")).toBe(1); // a new day
    return [on, await countOf("clubQuests", member())];
  },
  clubWarRegister: async () => {
    const war = (phase: bigint, registered = false) => create(HomeClubWarResponseSchema, { clubWarDefId: 5n, currentPhase: phase, currentPhaseEndTime: BigInt(NOW + 100), isPlayerRegistered: registered });
    expect(await countOf("clubWarRegister", member({ club: "c" }), { inputs: { clubWar: war(1n) } })).toBe(0); // the battle phase
    expect(await countOf("clubWarRegister", member({ club: "c" }), { inputs: { clubWar: war(0n, true) } })).toBe(0);
    const { model, count } = await modelFor(member({ club: "c" }), { clubWar: war(0n) });
    const on = count("clubWarRegister");
    model.sawClubWarRegistration();
    return [on, count("clubWarRegister")];
  },
  clubDungeon: async () => {
    // a new week's dungeon badges until opened; then attempts left while the club is further on
    const behind = create(ClubDungeonStatusSchema, { dungeonId: "w1", canParticipate: true, limitedAttemptsRemaining: 2n, currentMap: 0n, currentNode: 1n, otherPlayers: [{ publicId: "x", currentMap: 1n, currentNode: 0n }] });
    const { model, count } = await modelFor(member({ club: "c" }), { clubDungeon: behind });
    const fresh = count("clubDungeon");
    model.sawClubDungeon("w1");
    const stillBehind = count("clubDungeon");
    model.set("clubDungeon", create(ClubDungeonStatusSchema, { ...behind, limitedAttemptsRemaining: 0n }));
    const noAttempts = count("clubDungeon");
    model.set("clubDungeon", create(ClubDungeonStatusSchema, { ...behind, otherPlayers: [] }));
    const ahead = count("clubDungeon");
    return [fresh + stillBehind - 1, noAttempts + ahead + (await countOf("clubDungeon", member({ club: "c" })))];
  },
  clubWarReward: async () => [
    await countOf("clubWarReward", member({ club: "c" }), { inputs: { clubWar: create(HomeClubWarResponseSchema, { hasUnclaimedReward: true }) } }),
    await countOf("clubWarReward", member({ club: "c" }), { inputs: { clubWar: create(HomeClubWarResponseSchema, {}) } }),
  ],
  sorcererStone: async () => {
    const units = [heroUnit()];
    expect(await countOf("sorcererStone", member({ features: ["SORCERER_STONE"], items: { [STONE]: 1 }, units: [heroUnit({ sorcererStoneId: 5n })] }))).toBe(0);
    return [await countOf("sorcererStone", member({ features: ["SORCERER_STONE"], items: { [STONE]: 1 }, units }), { ctx: { id: BigInt(HERO) } }), await countOf("sorcererStone", member({ features: ["SORCERER_STONE"], units }))];
  },
  eventMilestonePersonal: async () => [
    await countOf("eventMilestonePersonal", member({ items: { [POINTS]: 10 } }), { inputs: { milestones: [table9()] } }),
    await countOf("eventMilestonePersonal", member({ items: { [POINTS]: 10 } }), { inputs: { milestones: [table9({ expires: NOW - 1 })] } }),
  ],
  eventMilestoneClub: async () => [
    await countOf("eventMilestoneClub", member({ club: "c" }), { inputs: { milestones: [table9({ club: "c" })] }, ctx: { id: 9n } }),
    await countOf("eventMilestoneClub", member({ club: "c" }), { inputs: { milestones: [table9({ club: "d" })] } }),
  ],
  contestMilestones: async () => {
    const inputs = { milestones: [table9()], contests: [create(LeaderboardChallengeDefinitionSchema, { definitionId: 3n, personalMilestoneTableId: 9n })] };
    return [await countOf("contestMilestones", member({ items: { [POINTS]: 10 } }), { inputs, ctx: { id: 3n } }), await countOf("contestMilestones", member({ items: { [POINTS]: 10 } }), { inputs, ctx: { id: 4n } })];
  },
  newCampaigns: async () => {
    const p = member();
    p.campaignProgress = [{ campaignIdentifier: { campaignId: 100n } } as Player["campaignProgress"][number]];
    const { model, count } = await modelFor(p);
    const on = count("newCampaigns");
    model.sawCampaign(100);
    return [on, count("newCampaigns")];
  },
  raidNew: async () => {
    const { model, count } = await modelFor(member({ club: "c" }), { raids: raids(RaidTierStates.IN_PROGRESS) });
    const on = count("raidNew", { id: 1n });
    expect(count("raidNew", { id: 2n })).toBe(0);
    model.sawRaidAttempt("a1");
    return [on, count("raidNew")];
  },
  raidAttempts: async () => [
    await countOf("raidAttempts", member({ club: "c" }), { inputs: { raids: raids(RaidTierStates.IN_PROGRESS) } }),
    await countOf("raidAttempts", member({ club: "c" }), { inputs: { raids: raids(RaidTierStates.IN_PROGRESS, { max: 0n }) } }),
  ],
  raidMilestones: async () => [
    await countOf("raidMilestones", member({ club: "c", items: { [POINTS]: 10 } }), { inputs: { raids: raids(RaidTierStates.IN_PROGRESS), milestones: [table9()] } }),
    await countOf("raidMilestones", member({ club: "c", items: { [POINTS]: 10 } }), { inputs: { raids: raids(RaidTierStates.IN_PROGRESS) } }),
  ],
  raidPendingRewards: async () => [await countOf("raidPendingRewards", member(), { inputs: { raidPendingRewards: 2 } }), await countOf("raidPendingRewards", member(), { inputs: { raidPendingRewards: 0 } })],
  raidCurrency: async () => {
    const leader = (items: Record<number, number>) => member({ club: "c", role: ClubRole.LEADER_ROLE, items });
    // a club-only cost is paid from the club's inventory
    const clubCost = { raids: raids(RaidTierStates.UNSTARTED, { cost: CLUB_ITEM }) };
    expect(await countOf("raidCurrency", leader({ [CLUB_ITEM]: 9 }), { inputs: clubCost })).toBe(0);
    expect(await countOf("raidCurrency", leader({}), { inputs: { ...clubCost, clubItems: [{ id: BigInt(CLUB_ITEM), count: 5n } as Player["itemInventory"][number]] } })).toBe(1);
    expect(await countOf("raidCurrency", leader({ [POINTS]: 5 }), { inputs: { raids: raids(RaidTierStates.IN_PROGRESS) } })).toBe(0); // already started
    return [
      await countOf("raidCurrency", leader({ [POINTS]: 5 }), { inputs: { raids: raids(RaidTierStates.UNSTARTED) } }),
      await countOf("raidCurrency", member({ club: "c", items: { [POINTS]: 5 } }), { inputs: { raids: raids(RaidTierStates.UNSTARTED) } }), // not an officer
    ];
  },
  raidTierCurrency: async () => {
    const leader = member({ club: "c", role: ClubRole.CO_LEADER_ROLE, items: { [POINTS]: 5 } });
    expect(await countOf("raidTierCurrency", leader, { inputs: { raids: raids(RaidTierStates.UNSTARTED) }, ctx: { id: 1n } })).toBe(0); // another tier
    return [
      await countOf("raidTierCurrency", leader, { inputs: { raids: raids(RaidTierStates.UNSTARTED) }, ctx: { id: 0n } }),
      await countOf("raidTierCurrency", leader, { inputs: { raids: raids(RaidTierStates.UNSTARTED, { locked: true }) } }),
    ];
  },
  arenaMilestones: async () => {
    const inputs = { arenas: [arena()], milestones: [table9()], contests: [create(LeaderboardChallengeDefinitionSchema, { definitionId: 3n, startTime: BigInt(NOW - 10), milestoneRewards: { id: 9n } })] };
    return [await countOf("arenaMilestones", member({ features: ARENAS, items: { [POINTS]: 10 } }), { inputs, ctx: { id: 4n } }), await countOf("arenaMilestones", member({ items: { [POINTS]: 10 } }), { inputs })];
  },
  arenaFirstSeenActive: async () => {
    const { model, count } = await modelFor(member({ features: ARENAS }), { arenas: [arena()] });
    const on = count("arenaFirstSeenActive");
    model.sawArena(arena());
    return [on, count("arenaFirstSeenActive")];
  },
  arenaFirstSeenPreview: async () => {
    const a = arena({ start: NOW + 10 });
    const { model, count } = await modelFor(member({ features: ARENAS }), { arenas: [a] });
    const on = count("arenaFirstSeenPreview");
    expect(count("arenaFirstSeenActive")).toBe(0);
    model.sawArena(a);
    return [on, count("arenaFirstSeenPreview")];
  },
  arenaJustClosed: async () => {
    const a = arena({ closedEnd: NOW - 10 });
    expect(await countOf("arenaJustClosed", member({ features: ARENAS }), { inputs: { arenas: [arena({ closedEnd: NOW - 3700 })] } })).toBe(0); // over an hour ago
    const { model, count } = await modelFor(member({ features: ARENAS }), { arenas: [a] });
    const on = count("arenaJustClosed");
    model.sawArena(a);
    return [on, count("arenaJustClosed")];
  },
  arenaPendingRewards: async () => {
    const status = (claimed: boolean) => create(LimitedTimeArenaStatusSchema, { definitionId: 4n, pendingRewards: [{ rewardClaimed: claimed }] });
    return [
      await countOf("arenaPendingRewards", member({ features: ARENAS }), { inputs: { arenas: [arena()], arenaStatuses: [status(false)] } }),
      await countOf("arenaPendingRewards", member({ features: ARENAS }), { inputs: { arenas: [arena()], arenaStatuses: [status(true)] } }),
    ];
  },
  arenaStaminaRefresh: async () => {
    const statuses = [create(LimitedTimeArenaStatusSchema, { definitionId: 4n, unitStaminaData: [{ unitId: BigInt(HERO), timesBattled: 2n, timesRefreshed: 0n }] })];
    return [
      await countOf("arenaStaminaRefresh", member({ features: ARENAS, items: { [POINTS]: 4 } }), { inputs: { arenas: [arena()], arenaStatuses: statuses } }),
      await countOf("arenaStaminaRefresh", member({ features: ARENAS, items: { [POINTS]: 3 } }), { inputs: { arenas: [arena()], arenaStatuses: statuses } }), // more than the cost, as the original asks
    ];
  },
  expeditionRewards: async () => {
    const status = (expires: number) =>
      create(ExpeditionStatusSchema, {
        milestoneRewardTable: { expirationTimestamp: BigInt(expires) },
        milestoneRewardStatus: { milestonePointItemId: BigInt(POINTS), clubPoints: 5n, clubRewards: [{ requiredValue: 5n }], personalRewards: [{ requiredValue: 100n }] },
      });
    return [
      await countOf("expeditionRewards", member({ club: "c", features: ["EXPEDITIONS"] }), { inputs: { expedition: status(NOW + 10) } }),
      await countOf("expeditionRewards", member({ club: "c", features: ["EXPEDITIONS"] }), { inputs: { expedition: status(NOW - 10) } }),
    ];
  },
  dailyLogin: async () => {
    const login = (claimed: boolean, vip = false, bonus = false) => {
      const p = member({ features: ["DAILY_LOGIN"] });
      p.dailyLoginStatus = create(DailyLoginStatusSchema, { todayClaimed: claimed, todayBonusGranted: bonus });
      if (vip) p.vipExpireTimestamp = BigInt(NOW + 100);
      return p;
    };
    const closed = login(false);
    closed.unlockedFeatures = [];
    return [
      (await countOf("dailyLogin", login(false))) + (await countOf("dailyLogin", login(true, true))) - 1,
      (await countOf("dailyLogin", login(true))) + (await countOf("dailyLogin", login(true, true, true))) + (await countOf("dailyLogin", closed)),
    ];
  },
  news: async () => {
    const open = member({ features: ["NEWSLETTER"] });
    const { model, count } = await modelFor(open, { newsModified: NOW - 10 });
    const before = count("news");
    model.sawNews(); // opened: nothing until the page changes again
    const after = count("news");
    model.set("newsModified", NOW + 3600);
    return [before + count("news") - 1, after + (await countOf("news", open)) + (await countOf("news", member({}), { inputs: { newsModified: NOW } }))];
  },
} satisfies Record<TrackedSource, () => Promise<number[]>>;

describe("the badge sources", () => {
  test("every source has a rule or says why it is not tracked, and the masks name them", () => {
    for (const s of BADGE_SOURCES) {
      const rule = BADGE_RULES[s.name];
      // a source without a rule: add one to src/badges/rules.ts (with its case in CASES here) or say why it is not tracked
      expect("count" in rule || ("untracked" in rule && rule.untracked.length > 0), s.name).toBe(true);
    }
    expect(BADGE_SOURCES.filter((s) => s.mask === 1)).toHaveLength(32);
    expect(sourcesOf(1 | 2 | 4 | 8, 0)).toEqual(["unitTraining", "unitPromotion", "unitAbility", "unitGear"]);
    expect(sourcesOf(0, 512)).toEqual(["newCampaigns"]);
    expect(sourcesOf(-2147483648, 0)).toEqual(["friendGifts"]);
  });

  test("every tracked source has a case here that shows it and one that does not", async () => {
    const tracked = BADGE_SOURCES.map((s) => s.name).filter((n) => "count" in BADGE_RULES[n]);
    expect(Object.keys(CASES).sort()).toEqual([...tracked].sort());
    for (const [name, run] of Object.entries(CASES)) {
      const [on, off] = await run();
      expect(on, `${name} shows`).toBeGreaterThan(0);
      expect(off, `${name} shows nothing`).toBe(0);
    }
  });
});

describe("the model", () => {
  test("a badge counts the sum of its sources; a unit badge without a unit counts every unit, with one only that unit", async () => {
    const p = playerWith([heroUnit({ level: 3n })], rich);
    const { model } = await badgeModel(p, await gamedata());
    const all = masksOf("unitTraining", "unitPromotion", "unitAbility", "unitGear");
    const each = (["unitTraining", "unitPromotion", "unitAbility", "unitGear"] as const).map((n) => model.count(masksOf(n).mask1, 0));
    expect(each).toEqual([1, 1, 0, 1]);
    expect(model.count(all.mask1, all.mask2)).toBe(3);
    expect(model.count(all.mask1, all.mask2, { id: BigInt(HERO) })).toBe(3);
    expect(model.count(all.mask1, all.mask2, { id: 4242n })).toBe(0);
  });

  test("counts again after a player change and a new input; listeners hear of it", async () => {
    const p = playerWith([heroUnit({ level: 3n })], {});
    const { model, notify } = await badgeModel(p, await gamedata());
    let heard = 0;
    model.onChange(() => heard++);
    const { mask1, mask2 } = masksOf("unitTraining", "inbox");
    expect(model.count(mask1, mask2)).toBe(0);
    p.itemInventory = [
      { id: BigInt(POTIONS), count: 1000n },
      { id: BigInt(GOLD), count: 100000n },
    ] as Player["itemInventory"];
    notify();
    expect(model.count(mask1, mask2)).toBe(1);
    model.set("inboxUnread", 2);
    expect(model.count(mask1, mask2)).toBe(3);
    expect(heard).toBe(2);
  });

  test("time-bound rules follow the model's clock, not the wall clock", async () => {
    const p = playerWith([], {});
    p.id = "acct";
    const { model, clock } = await badgeModel(p, await gamedata());
    model.set("tournamentCooldownEnd", NOW + 30);
    const { mask1, mask2 } = masksOf("tournament");
    expect(model.count(mask1, mask2)).toBe(0);
    clock.now = NOW + 31;
    expect(model.count(mask1, mask2)).toBe(1);
  });
});

describe("the marks and the feeds", () => {
  test("marks are kept per account in the storage, and a mark asked for before the player loads applies once it has", async () => {
    const store = new MemoryStorage();
    const p = member();
    p.unlockedFeatures = [];
    const listeners = new Set<() => void>();
    let loaded!: (pl: Player) => void;
    const model = new BadgeModel({ player: () => new Promise((r) => (loaded = r)), gamedata: async (...t) => { const gd = await gamedata(); await gd.use(...t); return gd; }, onPlayerChange: (fn) => (listeners.add(fn), () => listeners.delete(fn)) }, () => NOW, store);
    const started = model.start();
    model.unlockedFeatures([featureId("CLUBS")]); // a push before the player came
    loaded(p);
    await started;
    const { mask1, mask2 } = masksOf("clubs");
    expect(model.count(mask1, mask2)).toBe(1);
    // another model of the same account (a new session) reads the same marks; another account none
    expect((await modelFor(member(), {}, store)).count("clubs")).toBe(1);
    const other = member();
    other.id = "someone";
    expect((await modelFor(other, {}, store)).count("clubs")).toBe(0);
  });

  test("a damaged stored mark is dropped, the rest of the marks still read", () => {
    const store = new MemoryStorage();
    store.setItem("arcane.badgeMarks.me", JSON.stringify({ storeNew: ["12", "oops", "3x", "-4", "7"], campaignsSeen: [1, "x"], clubRequestsSeen: "late" }));
    const marks = new MarkStore(store).marks("me");
    expect([...marks.storeNew].sort()).toEqual([12n, 7n]);
    expect([...marks.campaignsSeen]).toEqual([1]);
    expect(marks.clubRequestsSeen).toBe(0);
  });

  test("marks of raid attempts, arenas and campaigns that are no longer listed are dropped when the listing comes", async () => {
    const store = new MemoryStorage();
    const key = "arcane.badgeMarks.me";
    store.setItem(key, JSON.stringify({ raidAttemptsViewed: ["a1", "gone"], arenasViewed: ["4:active", "4:closed:0", "99:active", "99:preview"], campaignsSeen: [100, 98765] }));
    const kept = () => JSON.parse(store.getItem(key)!) as { raidAttemptsViewed: string[]; arenasViewed: string[]; campaignsSeen: number[] };
    const p = member({ features: ARENAS, club: "c" });
    const { model } = await modelFor(p, {}, store);
    model.set("raids", raids(RaidTierStates.IN_PROGRESS));
    model.set("arenas", [arena()]);
    expect(kept().raidAttemptsViewed).toEqual(["a1"]);
    expect(kept().arenasViewed).toEqual(["4:active", "4:closed:0"]);
    // a listing not fetched yet keeps what it has; a campaign that is not in the tables goes at the start
    expect(kept().campaignsSeen.includes(98765)).toBe(false);
  });

  test("the feeds set their inputs, skip what a screen fetches itself and what was fetched within the minute", async () => {
    const asked: string[] = [];
    const answers: Record<string, unknown> = {
      count_unread_inbox_messages: { count: 2 },
      home_friends: { friends: [{ profile: { id: "f" }, status: FriendStatus.FRIEND, socialInfo: { countOfItemsToClaim: 3 } }] },
    };
    // home asks only for what the player's features open (home-requests.ts): friends and the tournament, not raids
    const p = member({ club: "", features: ["FRIENDS", "KOTH"] });
    const { model } = await badgeModel(p, await gamedata(), NOW);
    const session = fakeSession({
      conn: { call: async (rpc: string, _req: unknown, schema: Parameters<typeof create>[0]) => (asked.push(rpc), create(schema, (answers[rpc] ?? {}) as never)) },
      badges: model,
      player: async () => p,
      gamedata: async (...t: string[]) => { const gd = await gamedata(); await gd.use(...t); return gd; },
      applyPlayer: async () => {},
      onPlayerChange: () => () => {},
    }) as unknown as Session;
    await fetchBadgeInputs(session, { except: ["tournament"], now: NOW });
    expect(asked).toContain("count_unread_inbox_messages");
    expect(asked).not.toContain("home_koth");
    expect(asked).not.toContain("home_club_war"); // not in a club
    expect(asked).not.toContain("home_get_raid_statuses"); // raids locked
    expect(asked).not.toContain("home_lta_statuses"); // the arenas locked
    expect(model.count(masksOf("inbox").mask1, 0)).toBe(2);
    expect(model.count(masksOf("friendGifts").mask1, 0)).toBe(1);
    asked.length = 0;
    await fetchBadgeInputs(session, { now: NOW + 30 });
    expect(asked).toEqual(["home_koth"]); // the others are fresh
    asked.length = 0;
    await fetchBadgeInputs(session, { now: NOW + 61 });
    expect(asked).toContain("count_unread_inbox_messages");
  });
});

describe("binding the drawn views", () => {
  const LIST = "Scroll View/Viewport/Content";
  const tree = () =>
    view(
      "ui_view_test",
      build("TestView", {
        "Inventory/Badge": [image(), badgeComponent("unitTraining", "unitPromotion", "unitAbility", "unitGear")],
        "Inbox/Badge": [image(), badgeComponent("inbox")],
        "Banner/Badge": [image(), badgeComponent()],
        [`${LIST}/Item/Badge`]: [image(), badgeComponent("unitTraining", "unitPromotion", "unitAbility", "unitGear")],
        [`${LIST}/Quest/Badge`]: [image(), badgeComponent("dailyQuests")],
      }),
    );

  test("a sourced badge shows its count's sprite and hides at none; a badge without sources is left to its view", async () => {
    const { model } = await badgeModel(playerWith([heroUnit({ level: 3n })], rich), await gamedata());
    const t = tree();
    const at = (p: string) => t.root.find(p);
    at("Banner/Badge").active = true;
    applyBadges([t], model);
    expect(badgeLit(at("Inventory/Badge"))).toBe(true);
    expect(at("Inventory/Badge").component("Image")?.sprite?.pathId).toBe(903n); // 4: the "3+" sprite
    expect(badgeLit(at("Inbox/Badge"))).toBe(false);
    expect(badgeLit(at("Banner/Badge"))).toBe(true);
    model.set("inboxUnread", 1);
    applyBadges([t], model);
    expect(badgeLit(at("Inbox/Badge"))).toBe(true);
    expect(at("Inbox/Badge").component("Image")?.sprite?.pathId).toBe(901n);
  });

  test("a list item's badge counts the item its screen names, and shows nothing without one", async () => {
    const { model } = await badgeModel(playerWith([heroUnit({ level: 3n })], rich), await gamedata());
    const t = tree();
    const item = t.root.find(`${LIST}/Item/Badge`);
    applyBadges([t], model);
    expect(badgeLit(item)).toBe(false);
    setBadgeContext(item, { id: BigInt(HERO) });
    applyBadges([t], model);
    expect(badgeLit(item)).toBe(true);
  });

  test("the items of a grid count like a scroll list's: per-item sources need their item", async () => {
    const { model } = await badgeModel(playerWith([heroUnit({ level: 3n })], rich), await gamedata());
    const t = view("ui_view_test", build("TestView", { "Grid/Card/Badge": [image(), badgeComponent("unitTraining")] }));
    t.root.find("Grid").components.push({ kind: "GridLayout" } as never);
    const badge = t.root.find("Grid/Card/Badge");
    applyBadges([t], model);
    expect(badgeLit(badge)).toBe(false);
    setBadgeContext(badge, { id: BigInt(HERO) });
    applyBadges([t], model);
    expect(badgeLit(badge)).toBe(true);
  });

  test("a badge goes on and off by its image, as the game's badge does: its node keeps the activity the view gave it", async () => {
    const { model } = await badgeModel(playerWith([heroUnit({ level: 3n })], rich), await gamedata());
    const t = tree();
    const inbox = t.root.find("Inbox/Badge");
    inbox.active = true;
    applyBadges([t], model);
    expect([inbox.active, inbox.components.find((c) => c.kind === "Image")?.enabled, badgeLit(inbox)]).toEqual([true, false, false]);
    model.set("inboxUnread", 1);
    applyBadges([t], model);
    expect([inbox.active, inbox.components.find((c) => c.kind === "Image")?.enabled, badgeLit(inbox)]).toEqual([true, true, true]);
    // a badge whose node is off stays off (its view did not show it), whatever its count, and is not listed as shown
    inbox.active = false;
    const shown: ShownBadge[] = [];
    applyBadges([t], model, shown);
    expect([inbox.active, badgeLit(inbox)]).toEqual([false, false]);
    expect(shown.map((b) => b.path)).not.toContain("Inbox/Badge");
  });

  test("without a session every sourced badge is hidden", () => {
    const t = tree();
    t.root.find("Inventory/Badge").active = true;
    applyBadges([t], undefined);
    expect(badgeLit(t.root.find("Inventory/Badge"))).toBe(false);
    expect(BadgeModel.perItem(masksOf("inbox").mask1, 0)).toBe(false);
  });
});

// --- the check: screens never bind a sourced badge themselves -------------------------------------------------------

const SRC = join(__dirname, "../../src");
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return f === "gen" ? [] : files(p);
    return p.endsWith(".ts") ? [p] : [];
  });
}

/**
 * Badges the screens set themselves, each one a badge without source masks in its prefab (the view's own code drives
 * it in the original too), or one that is no Badge component at all.
 */
const OWN_BADGES = [
  "screens/quests-bindings.ts: setActive(root.find(DAILY.banner.badge), claimable); // the banner's own badge: its view turns its node on and off", // the complete-all banner: no sources
  "screens/inbox-bindings.ts: setActive(row.find(ROW.badge), m.status === InboxMessageStatus.UNREAD); // a mail row's dot (no Badge component)", // a mail row's dot: no Badge component
  "screens/towers-bindings.ts: setActive(item.find(CARD.badge), c.badge);", // the tower select card's dot: no Badge component
  "screens/raids-bindings.ts: setActive(root.find(SELECT.chatBadge), false);", // the chat preview widget's count: no Badge component
  "screens/raids-bindings.ts: setActive(root.find(SUMMARY.chatBadge), false);",
];

test("screens leave sourced badges to the badge model", () => {
  const bad: string[] = [];
  for (const f of files(SRC)) {
    const rel = relative(SRC, f);
    if (rel.startsWith("badges/") || rel === "screens/badge.ts") continue;
    readFileSync(f, "utf8")
      .split("\n")
      .forEach((line, i) => {
        const t = line.trim();
        const sets = /setBadge\(|setActive\([^;]*[Bb]adge\b/.test(t) && !/gearBadge/.test(t); // the gear tier label is no red badge
        // a hidden list entry whose path names a badge (a literal ".../Badge" or a constant like WAR.rewardsBadge): a
        // hidden sourced badge could never light, as only its image goes on and off
        const hides = /\{ path: [^,]*[Bb]adge\b[^,]*,/.test(t) && !/ChatPreviewIconWidget|gearBadge/.test(t);
        if ((sets || hides) && !OWN_BADGES.includes(`${rel}: ${t}`)) bad.push(`${rel}:${i + 1}: ${t}`);
      });
  }
  // A red badge with source masks follows the badge model on every draw (src/badges/apply.ts): do not set or hide it in
  // a screen (a hidden one never lights: only its image goes on and off). Give a list item's badge its item with
  // setBadgeContext; give the model what it counts with session.badges.set(...) or a rule in src/badges/rules.ts. A badge
  // without masks (its view's own) goes on OWN_BADGES.
  expect(bad).toEqual([]);
});
