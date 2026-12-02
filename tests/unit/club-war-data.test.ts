import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { ClubRole, ClubWarBattleStartRequestSchema, ClubWarDefenseSchema, ClubWarRewardSchema, ClubWarSchema, ClubWarSquadSchema, PlayerProfileSimpleSchema } from "../../src/gen/serverproto_pb";
import {
  canEditDefenses,
  canMoveSquad,
  canRemoveDefenses,
  chestRefusal,
  chestState,
  createRefusal,
  ownBaseSlots,
  rosterLists,
  rosterRows,
  allowViewAllSquads,
} from "../../src/screens/club-war-data";
import { baseOwners, openingBase, canAttack, canSetTarget, membersNeededText, canTargetBase, clubWarDefenseTarget, clubWarTarget, defenderCount, defenseButton, phaseHeaderKey, phaseType, teamOf, usedUnits, warEdges, type WarDef } from "../../src/screens/club-war-data";
import { panBounds, panRange } from "../../src/three/club-war-world";

// The club war's rules, as the original shows its club war views. Times are
// epoch seconds given by the tests; nothing reads a clock.

const NOW = 1_700_000_000;
const def: WarDef = {
  id: 1,
  scene: "env_club_war_1v1/env_club_war_1v1",
  phases: [{ phaseType: "PLANNING", durationS: 10 }, { phaseType: "BATTLE", durationS: 10 }],
  nodes: [
    { id: "A", home: true, initialOwner: "TEAM_A" },
    { id: "A1", home: false, initialOwner: "TEAM_A" },
    { id: "B1", home: false, initialOwner: "TEAM_B" },
    { id: "B2", home: false, initialOwner: "TEAM_B" },
  ],
  edges: [
    { a: "A", b: "A1" },
    { a: "A1", b: "B1" },
    { a: "B1", b: "B2" },
  ],
  rebuildS: 2700,
  threshold: 0,
  maxCommitted: 3,
  minMembers: 10,
  maxDefenders: new Map([["A1", 5]]),
};
const war = (phase: number, rebuild = 0) =>
  create(ClubWarSchema, {
    phase: BigInt(phase),
    clubs: [
      { club: { id: "mine", name: "MINE" }, gdTeamId: 1n, score: 10n },
      { club: { id: "them", name: "THEM" }, gdTeamId: 2n, score: 20n },
    ],
    nodes: [
      { gdNodeId: "A", ownerTeamId: 1n, numDefenders: 5n },
      { gdNodeId: "A1", ownerTeamId: 1n, numDefenders: 5n, numDefendersDefeated: 2n },
      { gdNodeId: "B1", ownerTeamId: 2n, numDefenders: 5n, rebuildFinishTime: BigInt(rebuild) },
      { gdNodeId: "B2", ownerTeamId: 2n, numDefenders: 5n },
    ],
    playerState: { usedAttackUnitIds: [7n], usedAttackSpellIds: [9n] },
  });

describe("the registered members popup", () => {
  const loc = { t: (key: string, ...args: unknown[]) => [key, ...args].join(" ") };
  const reg = { ...def, phases: [{ phaseType: "REGISTRATION", durationS: 10 }, ...def.phases] };
  test("in the registration phase: how many more members the club needs, or that it is ready; nothing in the others", () => {
    expect(membersNeededText(reg, 0, 0, loc)).toBe("CLUB_WAR_NEED_MEMBERS_TEXT 10");
    expect(membersNeededText(reg, 0, 7, loc)).toBe("CLUB_WAR_NEED_MEMBERS_TEXT 3");
    expect(membersNeededText(reg, 0, 10, loc)).toBe("CLUB_WAR_ENOUGH_MEMBERS_TEXT");
    expect(membersNeededText(reg, 0, 12, loc)).toBe("CLUB_WAR_ENOUGH_MEMBERS_TEXT");
    expect(membersNeededText(reg, 1, 3, loc)).toBeNull();
    expect(membersNeededText(reg, 2, 3, loc)).toBeNull();
  });
});

describe("the war map", () => {
  test("the phase by its index, its header key; the club's team", () => {
    expect(phaseType(def, 1n)).toBe("BATTLE");
    expect(phaseType(def, 5n)).toBe("");
    expect(phaseHeaderKey("BATTLE")).toBe("CLUB_WAR_PHASE_HEADER_BATTLE");
    expect(teamOf(war(1), "them")).toBe(2);
    expect(teamOf(war(1), "nobody")).toBe(0);
  });
  test("a connection takes the colour of the team holding both its ends", () => {
    expect(warEdges(def, war(1)).map((e) => e.team)).toEqual([1, 0, 2]);
  });
  test("an enemy base next to one the team holds can be attacked in the BATTLE phase, unless it is rebuilding", () => {
    expect(canAttack(def, war(1), 1, "B1", NOW)).toBe(true);
    expect(canAttack(def, war(1), 1, "B2", NOW)).toBe(false); // not next to the team's bases
    expect(canAttack(def, war(1), 1, "A1", NOW)).toBe(false); // the team's own
    expect(canAttack(def, war(0), 1, "B1", NOW)).toBe(false); // planning
    expect(canAttack(def, war(1, NOW + 60), 1, "B1", NOW)).toBe(false); // rebuilding
  });
  test("a base's defenders: standing of all", () => {
    expect(defenderCount(war(1).nodes[1])).toEqual({ standing: 3, total: 5 });
    expect(defenderCount(undefined)).toEqual({ standing: 0, total: 0 });
  });
  test("the camera pans over the bases' box widened by the scene's extent (x mirrored)", () => {
    const nodes = { A: [0, 0, 0] as [number, number, number], B: [-10, 0, 4] as [number, number, number] };
    expect(panBounds({ nodes, extent: { min: [-5, 0, -5], max: [5, 0, 5] }, camera: { position: [0, 20, 0], quaternion: [0, 0, 0, 1], fov: 30, near: 0.3, far: 1000 } })).toEqual({ min: [-15, -5], max: [5, 9] });
  });
  test("the camera's ground point stays in the middle half of that box (half an extent each way from its centre)", () => {
    const nodes = { A: [0, 0, 0] as [number, number, number], B: [-10, 0, 4] as [number, number, number] };
    expect(panRange({ nodes, extent: { min: [-5, 0, -5], max: [5, 0, 5] }, camera: { position: [0, 20, 0], quaternion: [0, 0, 0, 1], fov: 30, near: 0.3, far: 1000 } })).toEqual({ min: [-10, -1.5], max: [0, 5.5] });
  });
  test("the map opens on the club's target, else its own home base; a club not in the war: none", () => {
    const w = war(1);
    expect(openingBase(def, { ...w, nodeTarget: "" }, 1)).toBe("A");
    expect(openingBase(def, { ...w, nodeTarget: "B2" }, 1)).toBe("B2");
    expect(openingBase(def, { ...w, nodeTarget: "" }, 0)).toBeNull();
  });
  test("each base's holder by node id (the tint)", () => {
    expect(baseOwners(war(1))).toEqual(Object.fromEntries(war(1).nodes.map((n) => [n.gdNodeId, Number(n.ownerTeamId)])));
  });
});

describe("the base popup", () => {
  test("an enemy base's defenses have BATTLE, disabled when the base cannot be attacked or the defense fell; the club's own none", () => {
    const standing = create(ClubWarDefenseSchema, { squad: { id: "d1" } });
    const fallen = create(ClubWarDefenseSchema, { squad: { id: "d2", dead: true } });
    expect(defenseButton(false, true, standing)).toEqual({ battle: true, enabled: true });
    expect(defenseButton(false, true, fallen)).toEqual({ battle: true, enabled: false });
    expect(defenseButton(false, false, standing)).toEqual({ battle: true, enabled: false });
    expect(defenseButton(true, true, standing)).toEqual({ battle: false, enabled: false });
  });
  test("co-leaders and leaders set the club's target base", () => {
    expect(canSetTarget(ClubRole.MEMBER_ROLE)).toBe(false);
    expect(canSetTarget(ClubRole.CO_LEADER_ROLE)).toBe(true);
  });
  test("TARGET BASE shows on any base a club of the war holds (own ones too, in any phase), never on a vacant one", () => {
    expect(canTargetBase(ClubRole.LEADER_ROLE, war(0), { ownerTeamId: 1n })).toBe(true);
    expect(canTargetBase(ClubRole.LEADER_ROLE, war(1), { ownerTeamId: 2n })).toBe(true);
    expect(canTargetBase(ClubRole.LEADER_ROLE, war(1), { ownerTeamId: 0n })).toBe(false);
    expect(canTargetBase(ClubRole.MEMBER_ROLE, war(1), { ownerTeamId: 2n })).toBe(false);
  });
});

describe("an attack", () => {
  test("the characters and spells used this round cannot attack again; the start names the base and the defense", () => {
    expect([...usedUnits(war(1)).entries()]).toEqual([[7n, { alive: false, health: 0 }]]);
    const t = clubWarTarget("B1", "d1", war(1));
    expect([...(t.usedSpells ?? [])]).toEqual([9n]);
    expect(t.back).toBe(2);
    expect(t.request({ units: [1n], spells: [2n], leader: 1n })).toEqual(create(ClubWarBattleStartRequestSchema, { gdNodeId: "B1", defenseId: "d1", units: [1n], spells: [2n], leaderUnit: 1n }));
  });
});

describe("defenses", () => {
  const sq = (id: string, owner: string, node = "", dead = false) => create(ClubWarSquadSchema, { id, profile: { id: owner }, gdNodeId: node, dead });
  const squads = [sq("m1", "me"), sq("m2", "me", "A1"), sq("o1", "other"), sq("x", "me", "", true)];

  test("the lists: standing defenses only, the player's apart", () => {
    const l = rosterLists(squads, "me");
    expect(l.all.map((s) => s.id)).toEqual(["m1", "m2", "o1"]);
    expect(l.mine.map((s) => s.id)).toEqual(["m1", "m2"]);
  });

  test("the player's list: a row per defense the player may have, EDIT / REMOVE on the own ones not on a base, EDIT on an empty slot while allowed", () => {
    const l = rosterLists(squads, "me");
    const rows = rosterRows(l, def, { allClub: false, mode: "edit", me: "me", role: ClubRole.MEMBER_ROLE, createAllowed: true });
    expect(rows.map((r) => [r.squad?.id ?? null, r.actions])).toEqual([
      ["m1", ["edit", "remove"]],
      ["m2", []],
      [null, ["edit"]],
    ]);
    expect(rosterRows(l, def, { allClub: false, mode: "edit", me: "me", role: ClubRole.MEMBER_ROLE, createAllowed: false })[2]!.actions).toEqual([]);
  });

  test("the club's list in assign mode: ASSIGN on the defenses the player may move that are not on a base", () => {
    const l = rosterLists(squads, "me");
    const member = rosterRows(l, def, { allClub: true, mode: "assign", me: "me", role: ClubRole.MEMBER_ROLE, createAllowed: true });
    expect(member.map((r) => [r.squad?.id, r.actions])).toEqual([
      ["m1", ["assign"]],
      ["m2", []],
      ["o1", []],
    ]);
    const leader = rosterRows(l, def, { allClub: true, mode: "assign", me: "me", role: ClubRole.LEADER_ROLE, createAllowed: true });
    expect(leader[2]!.actions).toEqual(["assign"]);
    expect(canMoveSquad(ClubRole.CO_LEADER_ROLE, sq("o", "other"), "me")).toBe(true);
  });

  test("making one more: under the war's maximum, or for a rebuilding base", () => {
    const full = rosterLists([sq("a", "me"), sq("b", "me"), sq("c", "me")], "me");
    expect(createRefusal(full, def, false)).toBe("CLUB_WAR_ERROR_ALERT_AT_DEFENSE_CAP");
    expect(createRefusal(full, def, true)).toBeNull();
    expect(createRefusal(rosterLists([sq("a", "me")], "me"), def, false)).toBeNull();
  });

  test("the filter toggle shows past matchmaking", () => {
    expect(["REGISTRATION", "MATCHMAKING", "PLANNING", "BATTLE"].map(allowViewAllSquads)).toEqual([false, false, true, true]);
  });

  test("a base's own defenses: taken off in planning; empty slots set in planning / downtime or while rebuilding", () => {
    const w = create(ClubWarSchema, { registeredPlayerIds: ["me"] });
    expect(canRemoveDefenses(true, w, "me", "PLANNING")).toBe(true);
    expect(canRemoveDefenses(true, w, "me", "BATTLE")).toBe(false);
    expect(canRemoveDefenses(false, w, "me", "PLANNING")).toBe(false);
    expect(canRemoveDefenses(true, w, "you", "PLANNING")).toBe(false);
    expect(canEditDefenses(true, w, "me", "DOWNTIME", false)).toBe(true);
    expect(canEditDefenses(true, w, "me", "BATTLE", false)).toBe(false);
    expect(canEditDefenses(true, w, "me", "BATTLE", true)).toBe(true);
    expect(ownBaseSlots(2, 5, { canRemove: true, canEdit: true, battleRebuilding: false })).toEqual({ empty: 3, emptyActions: ["assign"], removable: true });
    expect(ownBaseSlots(5, 5, { canRemove: false, canEdit: true, battleRebuilding: true })).toEqual({ empty: 0, emptyActions: ["assign", "rebuild"], removable: false });
  });
});

describe("reward chests", () => {
  const chest = (id: string, by?: string) => create(ClubWarRewardSchema, { id, ...(by ? { profile: create(PlayerProfileSimpleSchema, { id: by, username: by }) } : {}) });

  test("the player's state: opened one, else eligible or not", () => {
    expect(chestState([chest("a", "me"), chest("b")], true, "me")).toBe("opened");
    expect(chestState([chest("a", "x"), chest("b")], true, "me")).toBe("eligible");
    expect(chestState([chest("b")], false, "me")).toBe("ineligible");
    expect(["ineligible", "opened", "eligible"].map((s) => chestRefusal(s as never))).toEqual(["CLUB_WAR_REWARDS_PLAYER_INELIGIBLE", "CLUB_WAR_REWARDS_PLAYER_ALREADY_OPENED", null]);
  });

  test("a defense's squad select: an edited one opens with its squad, a new one with the club war defense slot's (empty without one)", () => {
    const edit = { squadId: "", squad: null, kept: true, nodeId: null, used: { units: new Set<bigint>(), spells: new Set<bigint>() }, owned: { units: [1n], spells: [] } };
    const fresh = clubWarDefenseTarget(edit, () => {});
    expect(fresh.squad).toBeUndefined();
    expect(fresh.save).toEqual({ gameMode: 12, slot: 0n });
    const squad = { units: [1n], spells: [], leader: 1n };
    expect(clubWarDefenseTarget({ ...edit, squadId: "s", squad }, () => {}).squad).toEqual(squad);
    expect(clubWarDefenseTarget({ ...edit, kept: false }, () => {}).squad).toEqual({ units: [], spells: [], leader: 0n });
  });
});
