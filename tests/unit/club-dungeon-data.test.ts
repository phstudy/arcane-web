import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { ClubDungeonMapSchema, ClubDungeonNodeSchema, ClubDungeonPlayerSchema, ClubDungeonSchema, ClubDungeonStatusSchema, BattleNodeSchema } from "../../src/gen/serverproto_pb";
import { currentMapIndex, mapItemY, mapListOffset, mapListRange, attemptsPanel, battleRefusal, dungeonCard, hubDungeonButton, clubDungeonTarget, dungeonState, mapNodes, openDoors, playersOn, selectAlert, stateLine } from "../../src/screens/club-dungeon-data";

const dungeon = () =>
  create(ClubDungeonSchema, {
    expireTimestamp: 1000n,
    endTimestamp: 2000n,
    maps: [0, 1].map((m) => create(ClubDungeonMapSchema, { nodes: [0, 1, 2, 3].map((n) => create(ClubDungeonNodeSchema, { id: BigInt(m * 4 + n), nodeType: n === 3 ? 2n : 0n, battleData: create(BattleNodeSchema, { battleRestriction: 5n, unitBonusRestriction: n === 1 ? 9n : 0n }) })) })),
  });
const status = (over: Record<string, unknown> = {}) =>
  create(ClubDungeonStatusSchema, {
    currentMap: 0n,
    currentNode: 2n,
    limitedAttemptsRemaining: 2n,
    limitedAttemptResetTime: 500n,
    canParticipate: true,
    otherPlayers: [create(ClubDungeonPlayerSchema, { publicId: "a", currentMap: 0n, currentNode: 2n }), create(ClubDungeonPlayerSchema, { publicId: "b", currentMap: 1n, currentNode: 3n })],
    ...over,
  });

describe("club dungeon rules", () => {
  test("state and its line: expires, then collecting rewards until the end, then ended", () => {
    const d = dungeon();
    expect([dungeonState(d, 999), dungeonState(d, 1000), dungeonState(d, 2000)]).toEqual(["active", "expired", "ended"]);
    expect(stateLine(d, "active")).toEqual({ key: "CLUB_DUNGEON_EXPIRES_IN_LABEL", until: 1000, attempts: true });
    expect(stateLine(d, "expired")).toEqual({ key: "CLUB_DUNGEON_ENDS_IN_LABEL", until: 2000, attempts: false });
    expect(stateLine(d, "ended").until).toBeNull();
  });
  test("node widgets: number = id + 1, completed before the current node, players on it, the boss sprite, the bonus restriction", () => {
    const nodes = mapNodes(dungeon(), status(), 0);
    expect(nodes.map((n) => [n.label, n.completed, n.current, n.players, n.sprite, n.bonusRestriction])).toEqual([
      [1, true, false, 0, "normal", false],
      [2, true, false, 0, "normal", true],
      [3, false, true, 1, "normal", false],
      [4, false, false, 0, "boss", false],
    ]);
    const last = mapNodes(dungeon(), status({ currentMap: 1n, currentNode: 3n, finalNodeWins: 2n }), 1)[3]!;
    expect([last.current, last.finalCompleted, last.players]).toEqual([true, true, 1]);
    expect(playersOn(status(), 7)).toEqual(["b"]);
  });
  test("BATTLE refusals in order: another node, joined after the start, not running, no attempts", () => {
    expect(battleRefusal(status(), "active", 2)).toBeNull();
    expect(battleRefusal(status({ canParticipate: false }), "expired", 1)).toBe("CLUB_DUNGEON_NODE_LOCKED");
    expect(battleRefusal(status({ canParticipate: false }), "expired", 2)).toBe("CLUB_DUNGEON_PLAYER_JOINED_AFTER_START");
    expect(battleRefusal(status({ limitedAttemptsRemaining: 0n }), "expired", 2)).toBe("CLUB_DUNGEON_COLLECTING_REWARDS_ALERT");
    expect(battleRefusal(status({ limitedAttemptsRemaining: 0n }), "active", 2)).toBe("CLUB_DUNGEON_NO_ATTEMPTS");
    expect([selectAlert(status(), 1), selectAlert(status(), 2)]).toEqual(["CLUB_DUNGEON_NODE_COMPLETED_ALERT", null]);
  });
  test("attempts, the squad target (slot of game mode 7, the node's restriction) and the doors left", () => {
    const t = clubDungeonTarget(dungeon().maps[0]!.nodes[2]!);
    expect([t.restriction, t.save, t.back]).toEqual([5, { gameMode: 7, slot: 0n }, 2]);
    expect(t.request({ units: [1n], spells: [], leader: 1n } as never).squadSave?.gameMode).toBe(7);
    expect(openDoors([1n, 3n])).toEqual([0, 2, 4]);
  });
  test("attempts panel: the VIP share is used last and gone once the bonus is claimed; the bonus once none are left", () => {
    const vip = { vipFeature: true, vip: true, vipBonus: 1, bonusFeature: true };
    const plain = { ...vip, vip: false };
    // a VIP with 4 left: 3 plain + the VIP one
    expect(attemptsPanel(status({ limitedAttemptsRemaining: 4n }), vip)).toEqual({ attempts: 3, vip: { shown: true, count: 1 }, vipLocks: false, bonus: false, vipButton: true, any: true, resetAt: 500 });
    // only the VIP one left: no plain part
    expect(attemptsPanel(status({ limitedAttemptsRemaining: 1n }), vip).attempts).toBeNull();
    // not VIP: the VIP part shows locked (an upsell) without a count
    expect(attemptsPanel(status({ limitedAttemptsRemaining: 2n }), plain)).toMatchObject({ attempts: 2, vip: { shown: true, count: null }, vipLocks: true });
    // none left: the bonus button instead of the VIP button; claimed: the "no attempts" part
    expect(attemptsPanel(status({ limitedAttemptsRemaining: 0n }), plain)).toMatchObject({ bonus: true, vipButton: false, any: true, vip: { shown: false } });
    expect(attemptsPanel(status({ limitedAttemptsRemaining: 0n, claimedBonusAttempt: true }), plain)).toMatchObject({ bonus: false, vipButton: true, any: false });
    // the bonus claimed: every attempt left counts as plain
    expect(attemptsPanel(status({ limitedAttemptsRemaining: 1n, claimedBonusAttempt: true }), vip)).toMatchObject({ attempts: 1, vip: { shown: false, count: null } });
  });
  test("the club adventures card and the hub button", () => {
    const card = dungeonCard({ endTimestamp: 900n, completedAttemptsToday: 1n, maxAttemptsToday: 4n }, "icons/banner");
    expect([card.nameKey, card.tagline, card.until, card.state, card.bottomKey, card.image]).toEqual(["CLUB_DUNGEON_NAME", "1/4", 900, "inProgress", "", "icons/banner"]);
    expect(dungeonCard(undefined, "x").tagline).toBe("");
    const running = { isDungeonActive: true, canParticipate: true, limitedAttemptsRemaining: 2n };
    expect(hubDungeonButton(true, true, running)).toEqual({ shown: true, attempts: 2 });
    expect(hubDungeonButton(true, true, { ...running, isDungeonActive: false })).toEqual({ shown: true, attempts: null });
    expect(hubDungeonButton(false, true, running).shown).toBe(false);
    expect(hubDungeonButton(true, false, running).shown).toBe(false);
  });
});

describe("the map list", () => {
  test("it opens on the player's map, brought to the list's top, the map's centre 40 canvas units above the canvas's", () => {
    expect(mapListRange(5)).toBe(5 * 620 - 85 - 530);
    expect(mapListOffset(5, 2)).toBe(1240);
    expect(mapItemY(2, mapListOffset(5, 2))).toBe(40);
    expect(mapItemY(0, 0)).toBe(40);
    // the next map stands one item lower
    expect(mapItemY(3, mapListOffset(5, 2))).toBe(40 - 620);
    // the last map's offset stays within the range
    expect(mapListOffset(5, 4)).toBe(Math.min(mapListRange(5), 4 * 620));
    expect(currentMapIndex(dungeon(), status({ currentMap: 7n }))).toBe(1);
  });
});
