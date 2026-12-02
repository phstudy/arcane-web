import { create, toBinary } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { Session } from "../../src/app";
import type { Assets } from "../../src/content/assets";
import { Loc } from "../../src/content/loc";
import {
  CampaignProgressSchema,
  ChatChannelType,
  ChatMessageSchema,
  ClubMemberRoleChangedDynamicMessageSchema,
  ClubRole,
  DynamicMessageSchema,
  DynamicMessageType,
  ContextualMessageUnlockedMessageSchema,
  LockableFeatureUpdatedSchema,
  EventProgressSchema,
  EventStatusSchema,
  EventUnlockedSchema,
  InventoryDeltaSchema,
  InventoryItemSchema,
  PlayerActivitySchema,
  PlayerActivityType,
  PlayerResponseSchema,
  PlayerSchema,
  PlayerSquadSelectionSchema,
  PvpScoreSchema,
  UnitSchema,
  type DynamicMessage,
} from "../../src/gen/serverproto_pb";
import type { Connection } from "../../src/net/connection";
import { applyChange } from "../../src/player-change";
import { claimOnce } from "../../src/screens/reward-claims";
import { GM_CAMPAIGN } from "../../src/screens/campaign-data";
import { LIGHT_SCRIM } from "../../src/server-requests";

// RPC responses and pushes applied to the session's shared player, so every screen shows what the server now holds.

const ENERGY = 2694745420183802n;
const ident = (node: number) => ({ campaignId: 16n, mapIndex: 0n, nodeIndex: BigInt(node), battleIndex: 0n });

function player() {
  return create(PlayerSchema, {
    level: 10n,
    itemInventory: [create(InventoryItemSchema, { id: ENERGY, count: 60n }), create(InventoryItemSchema, { id: 13n, count: 1000n })],
    unitInventory: [create(UnitSchema, { definitionId: 1n, level: 5n })],
    campaignProgress: [create(CampaignProgressSchema, { campaignIdentifier: ident(0), starLevel: 0n })],
  });
}

describe("applyChange", () => {
  test("an inventory delta: item counts are differences (new items added), units and spells replace the owned copy, a level up sets the level", () => {
    const p = player();
    applyChange(p, {
      delta: create(InventoryDeltaSchema, {
        items: [{ id: ENERGY, count: -6n }, { id: 31n, count: 5n }],
        units: [{ definitionId: 1n, level: 6n }, { definitionId: 2n, level: 1n }],
        spells: [{ definitionId: 50n, level: 2n }],
        playerLevelUp: { playerLevel: 11n, inventoryDelta: { items: [{ id: 13n, count: 100n }] } },
      }),
    });
    expect(p.itemInventory.map((i) => [i.id, i.count])).toEqual([
      [ENERGY, 54n],
      [13n, 1100n],
      [31n, 5n],
    ]);
    expect(p.unitInventory.map((u) => [u.definitionId, u.level])).toEqual([
      [1n, 6n],
      [2n, 1n],
    ]);
    expect(p.spellInventory.map((s) => [s.definitionId, s.level])).toEqual([[50n, 2n]]);
    expect(p.level).toBe(11n);
  });

  test("campaign progress: an entry for a battle replaces the one held, a new battle is added", () => {
    const p = player();
    applyChange(p, { campaignProgress: [create(CampaignProgressSchema, { campaignIdentifier: ident(0), starLevel: 3n }), create(CampaignProgressSchema, { campaignIdentifier: ident(1) })] });
    expect(p.campaignProgress.map((c) => [c.campaignIdentifier?.nodeIndex, c.starLevel])).toEqual([
      [0n, 3n],
      [1n, 0n],
    ]);
  });
});

describe("applyChange: the squad a battle start saved", () => {
  test("replaces the squad held for that mode and slot, or adds it; other squads stay", () => {
    const p = player();
    p.squadSelections.push(create(PlayerSquadSelectionSchema, { gameMode: GM_CAMPAIGN, slot: 16n, unitIds: [9n], leaderUnitId: 9n }));
    p.squadSelections.push(create(PlayerSquadSelectionSchema, { gameMode: GM_CAMPAIGN, slot: 7n, unitIds: [8n] }));
    applyChange(p, { squadSave: { gameMode: GM_CAMPAIGN, slot: 16n, units: [1n, 2n], spells: [50n], leader: 2n } });
    applyChange(p, { squadSave: { gameMode: 4, slot: 0n, units: [3n], spells: [], leader: 3n } });
    expect(p.squadSelections.map((s) => [s.gameMode, s.slot, s.unitIds, s.spellIds, s.leaderUnitId])).toEqual([
      [GM_CAMPAIGN, 16n, [1n, 2n], [50n], 2n],
      [GM_CAMPAIGN, 7n, [8n], [], 0n],
      [4, 0n, [3n], [], 3n],
    ]);
  });
});

describe("applyChange: quests (player activities)", () => {
  const quest = (id: bigint, current: bigint, required = 3n, type = PlayerActivityType.DAILY_PLAYER_ACTIVITY) =>
    create(PlayerActivitySchema, { definitionId: id, currentValue: current, requiredValue: required, type });

  test("an activity the server sent replaces the one with its id, or is added", () => {
    const p = player();
    p.activities.push(quest(1n, 0n), quest(2n, 1n));
    applyChange(p, { activities: [quest(2n, 2n), quest(3n, 0n)] });
    expect(p.activities.map((a) => [a.definitionId, a.currentValue])).toEqual([
      [1n, 0n],
      [2n, 2n],
      [3n, 0n],
    ]);
  });

  test("a claimed activity goes; the watch-a-video quest stays as it was (the server's push counts the video) until its last video", () => {
    const p = player();
    p.activities.push(quest(1n, 3n), quest(9n, 1n, 3n, PlayerActivityType.DAILY_WATCH_AD_PLAYER_ACTIVITY));
    applyChange(p, { claimedActivity: { id: 1n, at: 3n } });
    applyChange(p, { claimedActivity: { id: 9n, at: 1n } });
    expect(p.activities.map((a) => [a.definitionId, a.currentValue])).toEqual([[9n, 1n]]);
    applyChange(p, { claimedActivity: { id: 9n, at: 2n } }); // the last video
    expect(p.activities).toEqual([]);
    applyChange(p, { claimedActivity: { id: 5n, at: 0n } }); // not held: nothing changes
    expect(p.activities).toEqual([]);
  });
});

describe("applyChange: events", () => {
  const id = (cid: bigint, tier: bigint) => ({ eventContentId: cid, tierIndex: tier });
  test("an event's tier progress replaces the one with its tier id, or is added; a status replaces its event's, or is added", () => {
    const p = create(PlayerSchema, {
      eventProgress: [create(EventProgressSchema, { id: id(5n, 0n), starCount: 1n }), create(EventProgressSchema, { id: id(6n, 0n), starCount: 3n })],
      eventStatus: [create(EventStatusSchema, { eventContentId: 5n, battlesRemaining: 3n })],
    });
    applyChange(p, {
      eventProgress: [create(EventProgressSchema, { id: id(5n, 0n), starCount: 2n }), create(EventProgressSchema, { id: id(5n, 1n) })],
      eventStatuses: [create(EventStatusSchema, { eventContentId: 5n, battlesRemaining: 2n }), create(EventStatusSchema, { eventContentId: 7n, battlesRemaining: 1n })],
    });
    expect(p.eventProgress.map((e) => [e.id!.eventContentId, e.id!.tierIndex, e.starCount])).toEqual([
      [5n, 0n, 2n],
      [6n, 0n, 3n],
      [5n, 1n, 0n],
    ]);
    expect(p.eventStatus.map((s) => [s.eventContentId, s.battlesRemaining])).toEqual([
      [5n, 2n],
      [7n, 1n],
    ]);
  });

  test("a tier won keeps its best stars: at least one, at most three; the chest's claim stays", () => {
    const p = create(PlayerSchema, { eventProgress: [create(EventProgressSchema, { id: id(5n, 0n), starCount: 2n, rewardChestClaimed: true })] });
    applyChange(p, { eventWon: { id: id(5n, 0n), stars: 1 } });
    expect(p.eventProgress[0]).toMatchObject({ starCount: 2n, rewardChestClaimed: true });
    applyChange(p, { eventWon: { id: id(5n, 0n), stars: 5 } });
    expect(p.eventProgress[0]!.starCount).toBe(3n);
    applyChange(p, { eventWon: { id: id(5n, 2n), stars: 0 } });
    expect(p.eventProgress[1]).toMatchObject({ starCount: 1n });
  });

  test("a claimed chest marks its tier", () => {
    const p = create(PlayerSchema, { eventProgress: [create(EventProgressSchema, { id: id(5n, 0n), starCount: 2n })] });
    applyChange(p, { eventChestClaimed: id(5n, 0n) });
    expect(p.eventProgress[0]!.rewardChestClaimed).toBe(true);
  });
});

describe("Session.applyPlayer", () => {
  function session() {
    const listeners: ((m: DynamicMessage) => void)[] = [];
    const conn = {
      close() {},
      call: async () => create(PlayerResponseSchema, { player: player() }),
      onPush: (cb: (m: DynamicMessage) => void) => (listeners.push(cb), () => {}),
    } as unknown as Connection;
    const push = (m: DynamicMessage) => listeners.forEach((l) => l(m));
    return { s: new Session(conn, { close() {} } as unknown as Assets, new Loc(new Map())), push };
  }

  test("applies to the shared player the screens get", async () => {
    const { s } = session();
    const p = await s.player();
    await s.applyPlayer({ delta: create(InventoryDeltaSchema, { items: [{ id: ENERGY, count: -6n }] }) });
    expect((await s.player()).itemInventory[0]!.count).toBe(54n);
    expect(await s.player()).toBe(p);
  });

  test("the server's campaign progress pushes (battles a win opened) reach the player", async () => {
    const { s, push } = session();
    const p = await s.player();
    push(create(DynamicMessageSchema, { type: DynamicMessageType.CAMPAIGN_PROGRESS_DYNAMIC_MESSAGE, payload: toBinary(CampaignProgressSchema, create(CampaignProgressSchema, { campaignIdentifier: ident(1) })) }));
    push(create(DynamicMessageSchema, { type: DynamicMessageType.CHAT_DYNAMIC_MESSAGE, payload: toBinary(ChatMessageSchema, create(ChatMessageSchema, { messageId: "m", channelType: ChatChannelType.CLUB_CHANNEL })) }));
    await s.player(); // applied in order with the session's other uses of the player
    expect(p.campaignProgress).toHaveLength(2);
    expect(s.chat.channel(ChatChannelType.CLUB_CHANNEL).map((m) => m.messageId)).toEqual(["m"]); // a chat line is the chat's, not the player's
  });

  test("refresh: the server's player again, applied to the shared player (same object), with its chat history", async () => {
    let calls = 0;
    const conn = {
      close() {},
      call: async () =>
        calls++ === 0
          ? create(PlayerResponseSchema, { player: player() })
          : create(PlayerResponseSchema, { player: { ...player(), clubId: "C1", clubName: "Badgers" }, chatHistory: [{ messageId: "h", channelType: ChatChannelType.CLUB_CHANNEL }] }),
      onPush: () => () => {},
    } as unknown as Connection;
    const s = new Session(conn, { close() {} } as unknown as Assets, new Loc(new Map()));
    const p = await s.player();
    let told = 0;
    s.onPlayerChange(() => told++);
    await s.refresh();
    expect(await s.player()).toBe(p);
    expect([p.clubId, p.clubName]).toEqual(["C1", "Badgers"]);
    expect(s.chat.channel(ChatChannelType.CLUB_CHANNEL).map((m) => m.messageId)).toEqual(["h"]);
    expect(told).toBe(1);
  });

  test("the server's club role pushes reach the player", async () => {
    const { s, push } = session();
    const p = await s.player();
    push(create(DynamicMessageSchema, { type: DynamicMessageType.CLUB_MEMBER_ROLE_CHANGED_DYNAMIC_MESSAGE, payload: toBinary(ClubMemberRoleChangedDynamicMessageSchema, create(ClubMemberRoleChangedDynamicMessageSchema, { newClubRole: ClubRole.CO_LEADER_ROLE })) }));
    await s.player();
    expect(p.clubRole).toBe(ClubRole.CO_LEADER_ROLE);
  });

  test("the server's feature pushes unlock and lock features of the player", async () => {
    const { s, push } = session();
    const p = await s.player();
    p.unlockedFeatures = [3n, 4n];
    const msg = create(LockableFeatureUpdatedSchema, { updatedFeatures: [{ featureIndex: 32n, isUnlocked: true }, { featureIndex: 3n, isUnlocked: false }, { featureIndex: 4n, isUnlocked: true }] });
    push(create(DynamicMessageSchema, { type: DynamicMessageType.LOCKABLE_FEATURE_UPDATED_DYNAMIC_MESSAGE, payload: toBinary(LockableFeatureUpdatedSchema, msg) }));
    await s.player();
    expect(p.unlockedFeatures).toEqual([4n, 32n]);
  });

  test("the server's event pushes (tiers a win opened, statuses) reach the player", async () => {
    const { s, push } = session();
    const p = await s.player();
    const msg = create(EventUnlockedSchema, { progress: [{ id: { eventContentId: 5n, tierIndex: 1n } }], status: [{ eventContentId: 5n, battlesRemaining: 2n }] });
    push(create(DynamicMessageSchema, { type: DynamicMessageType.EVENT_UNLOCKED_DYNAMIC_MESSAGE, payload: toBinary(EventUnlockedSchema, msg) }));
    await s.player();
    expect(p.eventProgress.map((e) => e.id!.tierIndex)).toEqual([1n]);
    expect(p.eventStatus.map((e) => e.battlesRemaining)).toEqual([2n]);
  });

  test("the server's quest progress pushes reach the player, and listeners hear of every change", async () => {
    const { s, push } = session();
    const p = await s.player();
    const heard: number[] = [];
    const stop = s.onPlayerChange(() => heard.push(p.activities.length));
    const a = create(PlayerActivitySchema, { definitionId: 7n, currentValue: 1n, requiredValue: 3n, type: PlayerActivityType.DAILY_PLAYER_ACTIVITY });
    push(create(DynamicMessageSchema, { type: DynamicMessageType.PLAYER_ACTIVITY_DYNAMIC_MESSAGE, payload: toBinary(PlayerActivitySchema, a) }));
    await s.player();
    await Promise.resolve();
    expect(p.activities.map((x) => x.currentValue)).toEqual([1n]);
    await s.applyPlayer({ claimedActivity: { id: 7n, at: 1n } });
    expect(heard).toEqual([1, 0]);
    stop();
    await s.applyPlayer({ delta: create(InventoryDeltaSchema, {}) });
    expect(heard).toEqual([1, 0]);
  });

  test("a watch-a-video claim whose response brings the server's push first counts one video, not two; the last video removes it", async () => {
    const listeners: ((m: DynamicMessage) => void)[] = [];
    const ad = (current: bigint) => create(PlayerActivitySchema, { definitionId: 9n, currentValue: current, requiredValue: 3n, type: PlayerActivityType.DAILY_WATCH_AD_PLAYER_ACTIVITY });
    const p = player();
    p.activities.push(ad(0n));
    let pushed = 0n;
    const conn = {
      close() {},
      onPush: (cb: (m: DynamicMessage) => void) => (listeners.push(cb), () => {}),
      call: async (rpc: string) => {
        if (rpc === "player") return create(PlayerResponseSchema, { player: p });
        // the server: one more video, pushed with the response unless it was the last (the connection hands pushes on first)
        pushed += 1n;
        if (pushed < 3n) for (const l of listeners) l(create(DynamicMessageSchema, { type: DynamicMessageType.PLAYER_ACTIVITY_DYNAMIC_MESSAGE, payload: toBinary(PlayerActivitySchema, ad(pushed)) }));
        return create(InventoryDeltaSchema, {});
      },
    } as unknown as Connection;
    const s = new Session(conn, { close() {} } as unknown as Assets, new Loc(new Map()));
    const held = await s.player();
    const watch = async () => {
      const a = held.activities.find((x) => x.definitionId === 9n)!;
      const at = a.currentValue;
      await claimOnce(s, "quest 9", LIGHT_SCRIM, () => conn.call("claim_activity", {} as never, {} as never) as never, { claimedActivity: { id: 9n, at } });
    };
    await watch();
    expect(held.activities.map((a) => a.currentValue)).toEqual([1n]);
    await watch();
    expect(held.activities.map((a) => a.currentValue)).toEqual([2n]);
    await watch();
    expect(held.activities).toEqual([]);
  });
});

describe("applyChange: arena and tournament", () => {
  test("the season score after a PvP battle, the tournament rank after an attack and the next payout replace the player's", () => {
    const p = create(PlayerSchema, { kothRank: 546n, pvpScore: { currentSeasonScore: 0n } });
    applyChange(p, { pvpScore: create(PvpScoreSchema, { currentSeasonScore: 20n, currentSeasonHighScore: 20n }), kothRank: 545n, kothPayoutTimestamp: 1234n });
    expect(p.pvpScore?.currentSeasonScore).toBe(20n);
    expect(p.pvpScore?.currentSeasonHighScore).toBe(20n);
    expect(p.kothRank).toBe(545n);
    expect(p.kothPayoutTimestamp).toBe(1234n);
    applyChange(p, {});
    expect(p.kothRank).toBe(545n);
  });
});

describe("guide groups", () => {
  test("the server's push adds the groups it unlocked and removes those it completed; a dismissed group goes", async () => {
    const listeners: ((m: DynamicMessage) => void)[] = [];
    const p = create(PlayerSchema, { unlockedContextualMessageGroupIds: [1n, 2n] });
    const conn = {
      close() {},
      onPush: (cb: (m: DynamicMessage) => void) => (listeners.push(cb), () => {}),
      call: async () => create(PlayerResponseSchema, { player: p }),
    } as unknown as Connection;
    const s = new Session(conn, { close() {} } as unknown as Assets, new Loc(new Map()));
    const held = await s.player();
    let told = 0;
    s.onPlayerChange(() => told++);
    const payload = toBinary(ContextualMessageUnlockedMessageSchema, create(ContextualMessageUnlockedMessageSchema, { unlockedMessageGroupIds: [3n, 2n], autoCompletedExistingMessageGroupIds: [1n] }));
    for (const l of listeners) l(create(DynamicMessageSchema, { type: DynamicMessageType.CONTEXTUAL_MESSAGE_UNLOCK_DYNAMIC_MESSAGE, payload }));
    await Promise.resolve();
    await Promise.resolve();
    expect(held.unlockedContextualMessageGroupIds).toEqual([2n, 3n]);
    expect(told).toBe(1);
    applyChange(held, { guideGroups: { unlocked: [], completed: [2n] } });
    expect(held.unlockedContextualMessageGroupIds).toEqual([3n]);
  });
});
