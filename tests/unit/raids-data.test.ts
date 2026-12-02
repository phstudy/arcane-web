import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import {
  BattleLib_UpdateResult_BattleEnded_Reason_ac53 as EndReason,
  ClubRole,
  RaidBattleEndResponseSchema,
  RaidBattleQuitResponseSchema,
  RaidBattleStartRequestSchema,
  RaidDefinitionSchema,
  RaidStatusSchema,
  RaidTierSchema,
  RaidTierStates,
  RaidType,
  TierStatusSchema,
  UnitSchema,
} from "../../src/gen/serverproto_pb";
import { applyHomeRaids, HOME_RAIDS, homeRaidsTexts } from "../../src/screens/home-raids";
import { hudItemsOf } from "../../src/screens/raids-bindings";
import {
  bossAuraIcons,
  detailsSections,
  enemyList,
  forfeitQuestion,
  initialEnemyStages,
  selectionStages,
  GM_RAID,
  healthPercentText,
  heroStates,
  homeRaidItem,
  raidCards,
  raidTarget,
  raidUnitOrder,
  selectEnemy,
  showcaseEnvironment,
  showcasePhase,
  summaryState,
  tierTap,
} from "../../src/screens/raids-data";
import type { Gamedata } from "../../src/content/gamedata";
import { Loc } from "../../src/content/loc";
import { build, label, view } from "../support/ui-tree";
import { ENEMY } from "../../src/three/raid-showcase-world";

// The raid screens' rules, as the original binds its raid views. Times are epoch
// seconds; NOW is fixed.

const NOW = 1_700_000_000;
const def = (init: MessageInitShape<typeof RaidDefinitionSchema> = {}) =>
  create(RaidDefinitionSchema, {
    id: 5n,
    nameKey: "RAID_X_NAME",
    taglineKey: "RAID_X_TAGLINE",
    descriptionKey: "RAID_X_DESCRIPTION",
    imageAssetPath: "raids_x/banner",
    startTimestamp: BigInt(NOW - 1000),
    permanent: true,
    tiers: [
      { startCostId: 9n, startCostCount: 30000, battleRestriction: 11n, forfeitRaidAllowed: true, forfeitRaidRefundAmount: 15000 },
      { startCostId: 9n, startCostCount: 40000, titleOverride: "RAID_X_HEROIC" },
    ],
    ...init,
  });
const status = (init: MessageInitShape<typeof RaidStatusSchema> = {}) => create(RaidStatusSchema, { raidId: 5n, currentlyActiveTierIndex: -1, currentTierStages: 3, currentHealth: 1, ...init });
const inProgress = (init: MessageInitShape<typeof RaidStatusSchema> = {}) =>
  status({ currentState: RaidTierStates.IN_PROGRESS, attemptId: "a1", currentlyActiveTierIndex: 0, currentHealth: 0.4567, endTime: BigInt(NOW + 3600), maxAttempts: 3n, remainingAttempts: 1n, nextAttemptsRefreshTime: BigInt(NOW + 600), ...init });

describe("club adventures cards", () => {
  test("a raid that has not opened is a preview; without a status it asks to join a club", () => {
    const [preview, clubless] = raidCards([def({ startTimestamp: BigInt(NOW + 100), permanent: false }), def({ id: 6n })], [], NOW);
    expect(preview).toMatchObject({ state: "preview", bottomKey: "RAID_EARN_GEAR", until: NOW + 100 });
    expect(clubless).toMatchObject({ state: "unstarted", bottomKey: "RAID_JOIN_CLUB", until: null, health: null });
  });

  test("not started, in progress (tier, health, end) and on cooldown", () => {
    const d = def();
    expect(raidCards([d], [status()], NOW)[0]).toMatchObject({ state: "unstarted", bottomKey: null, taglineKey: "RAID_X_TAGLINE" });
    expect(raidCards([d], [inProgress()], NOW)[0]).toMatchObject({ state: "inProgress", tier: { key: "RAID_TIER_N", n: 1 }, health: 0.4567, until: NOW + 3600, segments: 3 });
    expect(raidCards([d], [inProgress({ currentlyActiveTierIndex: 1, endTime: 0n })], NOW)[0]).toMatchObject({ tier: { key: "RAID_X_HEROIC" }, until: null });
    expect(raidCards([d], [status({ currentState: RaidTierStates.FINISHED, endTime: BigInt(NOW + 50) })], NOW)[0]).toMatchObject({ state: "cantJoin", taglineKey: "RAID_ON_COOLDOWN", until: NOW + 50 });
  });
});

test("HEALTH REMAINING keeps two decimals, never 100 or 0 while some health is taken or left", () => {
  expect(healthPercentText(1)).toBe("100.00");
  expect(healthPercentText(0.99999)).toBe("99.99");
  expect(healthPercentText(0.45678)).toBe("45.68");
  expect(healthPercentText(0.0000001)).toBe("0.01");
  expect(healthPercentText(0)).toBe("0.00");
});

describe("summary", () => {
  test("not started: CHOOSE DIFFICULTY for officers, PREVIEW otherwise; the opening countdown only while ahead", () => {
    const s = summaryState(def(), status(), undefined, ClubRole.LEADER_ROLE, NOW);
    expect(s).toMatchObject({ mode: "unstarted", officer: true, countdown: null, forfeit: false, store: false });
    expect(summaryState(def({ startTimestamp: BigInt(NOW + 5) }), undefined, undefined, ClubRole.MEMBER_ROLE, NOW)).toMatchObject({ officer: false, countdown: { key: "EVENT_GROUP_STARTS_IN", at: NOW + 5 } });
  });

  test("in progress: the end, tier, health, attempts done of the daily limit and their refresh", () => {
    const s = summaryState(def(), inProgress(), create(TierStatusSchema, { tierIndex: 0 }), ClubRole.CO_LEADER_ROLE, NOW);
    expect(s).toMatchObject({ mode: "inProgress", countdown: { key: "RAID_ENDS_IN", at: NOW + 3600 }, tier: { key: "RAID_TIER_N", n: 1 }, progress: "45.67", attempts: { done: 2, max: 3 }, refreshAt: NOW + 600, lockedReason: null, forfeit: true, sequential: true });
    expect(summaryState(def(), inProgress(), undefined, ClubRole.MEMBER_ROLE, NOW).forfeit).toBe(false);
  });

  test("BATTLE cannot be used without attempts, nor on a locked tier (its own text); no limit hides the attempts", () => {
    expect(summaryState(def(), inProgress({ remainingAttempts: 0n }), undefined, ClubRole.MEMBER_ROLE, NOW).lockedReason).toEqual({ key: "RAID_NO_ATTEMPTS" });
    const locked = summaryState(def(), inProgress(), create(TierStatusSchema, { isLocked: true, lockedDescription: "NEEDS 20 MEMBERS" }), ClubRole.MEMBER_ROLE, NOW);
    expect(locked).toMatchObject({ lockedReason: { text: "NEEDS 20 MEMBERS" }, attempts: null });
    expect(summaryState(def(), inProgress({ maxAttempts: 0n, remainingAttempts: 0n }), undefined, ClubRole.MEMBER_ROLE, NOW)).toMatchObject({ attempts: null, refreshAt: null, lockedReason: null });
  });

  test("finished: on cooldown until the end time; the store button only with a store tab", () => {
    expect(summaryState(def({ storeTabDeepLink: 7n }), status({ currentState: RaidTierStates.FINISHED, endTime: BigInt(NOW + 9) }), undefined, ClubRole.MEMBER_ROLE, NOW)).toMatchObject({ mode: "finished", countdown: { key: "RAID_COOLDOWN_ENDS_IN", at: NOW + 9 }, store: true });
    expect(summaryState(def({ raidType: RaidType.NON_SEQUENTIAL }), inProgress(), undefined, ClubRole.MEMBER_ROLE, NOW).sequential).toBe(false);
  });

  test("the forfeit question names the refund when there is one", () => {
    expect(forfeitQuestion(def().tiers[0], "RAID TICKETS")).toEqual({ key: "RAID_FORFEIT_CONFIRMATION_PROMPT_WITH_AMOUNT", args: [15000, "RAID TICKETS"] });
    expect(forfeitQuestion(def().tiers[1], "RAID TICKETS")).toEqual({ key: "RAID_FORFEIT_CONFIRMATION_PROMPT", args: [] });
  });
});

test("START RAID: says when the raid opens, then that only officers start, a locked tier does nothing, else asks", () => {
  expect(tierTap(def({ startTimestamp: BigInt(NOW + 60) }), undefined, ClubRole.LEADER_ROLE, NOW)).toEqual({ kind: "alert", key: "EVENT_GROUP_STARTS_IN", wait: 60 });
  expect(tierTap(def(), undefined, ClubRole.MEMBER_ROLE, NOW)).toEqual({ kind: "alert", key: "RPC_ERROR_CLUB_NO_LONGER_RANKING_OFFICER" });
  expect(tierTap(def(), create(TierStatusSchema, { isLocked: true }), ClubRole.LEADER_ROLE, NOW)).toEqual({ kind: "locked" });
  expect(tierTap(def(), create(TierStatusSchema, {}), ClubRole.CO_LEADER_ROLE, NOW)).toEqual({ kind: "confirm" });
});

describe("a raid battle as the squad select's target", () => {
  test("the active tier's restriction, the raid slot, the survivors' health, the spells used, the start request", () => {
    const s = inProgress({
      unitStatus: [
        { definitionId: 100n, isAlive: true, healthPercent: 0.25 },
        { definitionId: 101n, isAlive: false, healthPercent: 0 },
        { definitionId: 900n, isEnemy: true, isAlive: true, healthPercent: 0.5 },
      ],
      usedSpellIds: [7n],
    });
    expect([...heroStates(s)]).toEqual([
      [100n, { alive: true, health: 0.25 }],
      [101n, { alive: false, health: 0 }],
    ]);
    const t = raidTarget(def(), s, 0);
    expect(t).toMatchObject({ restriction: 11, entryCost: null, save: { gameMode: GM_RAID, slot: 0n }, back: 2 });
    expect([...t.usedSpells!]).toEqual([7n]);
    const req = t.request({ units: [100n], spells: [8n], leader: 100n });
    expect(req.$typeName).toBe(RaidBattleStartRequestSchema.typeName);
    expect(req).toMatchObject({ raid: { raidId: 5n, tierIndex: 0 }, units: [100n], spells: [8n], leaderUnit: 100n, attemptId: "a1", battleIndex: 0, squadSave: { gameMode: 13, slot: 0n } });
  });
});

describe("the end of a raid battle", () => {
  const sender = (calls: { method: string; req: unknown }[]) =>
    ({
      call: async (method: string, req: unknown) => {
        calls.push({ method, req });
        return method === "raid_battle_quit" ? create(RaidBattleQuitResponseSchema, { raidStatus: inProgress({ attemptId: "after" }) }) : create(RaidBattleEndResponseSchema, { earnedMilestoneXp: 3n });
      },
    }) as never;
  const progress = async () => ({ trees: [], images: new Map(), continueNode: () => ({}) as never, tap: () => undefined, texts: () => ({ progress: true }) });

  test("a battle played out ends through raid_battle_end and shows the raid's progress", async () => {
    const mode = raidTarget(def(), inProgress(), 1, progress).mode!;
    const calls: { method: string; req: unknown }[] = [];
    const r = await mode.end({} as never, false, 0, { units: [], quit: false }, sender(calls));
    expect(calls.map((c) => c.method)).toEqual(["raid_battle_end"]);
    expect(calls[0]!.req).toMatchObject({ win: false, attemptId: "a1", raidId: 5n, battleIndex: 1 });
    const v = await mode.result!({} as never, { won: false, stars: 0, reason: EndReason.ALLY_DIED, response: r as never });
    expect(v?.texts()).toEqual({ progress: true });
  });

  test("a forfeited battle is quit (raid_battle_quit) and shows the standard defeat view, not the raid's progress", async () => {
    const mode = raidTarget(def(), inProgress(), 1, progress).mode!;
    const calls: { method: string; req: unknown }[] = [];
    const r = (await mode.end({} as never, false, 0, { units: [], quit: true }, sender(calls))) as { raidStatus?: { attemptId: string } };
    expect(calls.map((c) => c.method)).toEqual(["raid_battle_quit"]);
    expect(calls[0]!.req).toMatchObject({ attemptId: "a1" });
    expect(r.raidStatus?.attemptId).toBe("after");
    expect(await mode.result!({} as never, { won: false, stars: 0, reason: EndReason.FORFEIT, response: r as never })).toBeNull();
  });
});

describe("home tile", () => {
  const home = () => view("ui_view_homeview", build("HomeView", { [HOME_RAIDS.title]: [label("CLUB ADVENTURES")], [HOME_RAIDS.subtitle]: [label("*CLUB ADVENTURES")], [HOME_RAIDS.timer]: [label("24D 24H")], [HOME_RAIDS.badge]: [], [HOME_RAIDS.locked]: [] }));
  const loc = new Loc(new Map([["RAID_X_NAME", "THE RAID"], ["HOME_CLUB_DUNGEON", "CLUB ADVENTURES"], ["TIME_SUFFIX_DAY", "D"], ["TIME_SUFFIX_HOUR", "H"], ["TIME_SUFFIX_MINUTE", "M"], ["TIME_SUFFIX_SECOND", "S"]]));

  test("the first raid of the response (its status by index), CLUB ADVENTURES, and the end of a raid in progress", () => {
    const v = home();
    expect(homeRaidsTexts(v)).toBeNull(); // the placeholder until the server's raids are bound
    applyHomeRaids(v, { raidDefinitions: [def(), def({ id: 6n, nameKey: "OTHER" })], raidStatuses: [inProgress()] }, loc, NOW);
    expect(homeRaidsTexts(v)).toEqual({ title: "THE RAID", subtitle: "CLUB ADVENTURES", timer: "1H 0M" });
    applyHomeRaids(v, { raidDefinitions: [def()], raidStatuses: [status()] }, loc, NOW);
    expect(homeRaidsTexts(v)?.timer).toBeNull();
  });

  test("without raids the tile keeps its own texts", () => {
    const v = home();
    applyHomeRaids(v, { raidDefinitions: [], raidStatuses: [] }, loc, NOW);
    expect(homeRaidsTexts(v)?.subtitle).toBe("*CLUB ADVENTURES");
    expect(homeRaidItem([], [], NOW)).toBeNull();
  });
});

describe("details tab", () => {
  test("a section per description element: its title, texts, then a highlight per item and per custom object", () => {
    const loc = new Loc(new Map([["P1", "PHASE 1"], ["T1", "first text"], ["IT_N", "SHELL"], ["IT_D", "an item"], ["AB_N", "Chomp"], ["AB_D", "bites"], ["P2", "PHASE 2"]]));
    const gd = { byId: () => new Map([[7, { nameKey: "IT_N", descriptionKey: "IT_D", icon: "icons_x/shell" }]]) };
    const tier = create(RaidTierSchema, {
      description: [
        { titleKey: "P1", textKeys: ["T1"], items: [7n, 8n], customObjects: [{ titleKey: "AB_N", descriptionKey: "AB_D", icon: "icons_y/chomp" }] },
        { titleKey: "P2" },
      ],
    });
    expect(detailsSections(tier, gd, loc)).toEqual([
      { title: "PHASE 1", texts: ["first text"], highlights: [{ title: "SHELL", text: "an item", icon: "icons_x/shell" }, { title: "Chomp", text: "bites", icon: "icons_y/chomp" }] },
      { title: "PHASE 2", texts: [], highlights: [] },
    ]);
    expect(detailsSections(undefined, gd, loc)).toEqual([]);
  });
});

test("a raid's header items: its own currency, then its tiers' start costs (each once), items the gamedata knows", () => {
  const gd = { byId: () => new Map([[7, {}], [71, {}], [72, {}]]) } as unknown as Parameters<typeof hudItemsOf>[1];
  const def = create(RaidDefinitionSchema, { hudCurrencyId: 7n, tiers: [{ startCostId: 71n }, { startCostId: 71n }, { startCostId: 99n }, { startCostId: 72n }] });
  expect(hudItemsOf(def, gd)).toEqual([7, 71, 72]);
  expect(hudItemsOf(create(RaidDefinitionSchema, { tiers: [{ startCostId: 71n }] }), gd)).toEqual([71]);
  expect(hudItemsOf(undefined, gd)).toEqual([]);
});

describe("raid units tab order", () => {
  const gd = { byId: () => new Map([[1, { nameKey: "B" }], [2, { nameKey: "A" }], [3, { nameKey: "C" }], [4, { nameKey: "D" }]]) } as unknown as Gamedata;
  const unit = (id: number, power: number) => create(UnitSchema, { definitionId: BigInt(id), powerRating: BigInt(power) });
  test("puts the eligible units first (fallen last, stronger first, then by name key) and keeps the others as held", () => {
    const units = [unit(4, 50), unit(1, 10), unit(2, 10), unit(3, 99)];
    const { allowed, others } = raidUnitOrder(units, (u) => u.definitionId !== 4n, (u) => u.definitionId === 3n, gd);
    expect(allowed.map((u) => u.definitionId)).toEqual([2n, 1n, 3n]);
    expect(others.map((u) => u.definitionId)).toEqual([4n]);
  });
  test("keeps the ineligible ones in inventory order", () => {
    const units = [unit(1, 1), unit(4, 99), unit(3, 50)];
    expect(raidUnitOrder(units, () => false, () => false, gd).others.map((u) => u.definitionId)).toEqual([1n, 4n, 3n]);
  });
});

describe("the summary's showcase scene", () => {
  const envs = ["env_a/env_a", "env_b/env_b", "env_c/env_c"];
  const status = (state: RaidTierStates, encounter: number, stages = 3) => create(RaidStatusSchema, { currentState: state, currentEncounterIndex: BigInt(encounter), currentTierStages: stages });
  test("a sequential raid's: the environment of the encounter it is at, its last stage's once finished, clamped to the list", () => {
    const def = create(RaidDefinitionSchema, { raidType: RaidType.STANDARD, showcaseEnvironments: envs });
    expect(showcaseEnvironment(def, status(RaidTierStates.UNSTARTED, 0))).toBe("env_a/env_a");
    expect(showcaseEnvironment(def, status(RaidTierStates.IN_PROGRESS, 1))).toBe("env_b/env_b");
    expect(showcaseEnvironment(def, status(RaidTierStates.IN_PROGRESS, 7))).toBe("env_c/env_c");
    expect(showcaseEnvironment(def, status(RaidTierStates.FINISHED, 0, 2))).toBe("env_b/env_b");
    expect(showcaseEnvironment(def, status(RaidTierStates.FINISHED, 0, 0))).toBe("env_a/env_a");
    // no status, or no environments: none
    expect(showcaseEnvironment(def, undefined)).toBeNull();
    expect(showcaseEnvironment(create(RaidDefinitionSchema, { showcaseEnvironment: "env_x/env_x" }), status(RaidTierStates.UNSTARTED, 0))).toBeNull();
  });

  test("a non-sequential raid's: the second once its tier is finished, else the first", () => {
    const def = create(RaidDefinitionSchema, { raidType: RaidType.NON_SEQUENTIAL, showcaseEnvironments: envs });
    expect(showcaseEnvironment(def, status(RaidTierStates.IN_PROGRESS, 2))).toBe("env_a/env_a");
    expect(showcaseEnvironment(def, status(RaidTierStates.FINISHED, 2))).toBe("env_b/env_b");
  });

  test("the phase shown: the encounter once started, else 0; none without a status", () => {
    expect(showcasePhase(status(RaidTierStates.UNSTARTED, 2))).toBe(0);
    expect(showcasePhase(status(RaidTierStates.IN_PROGRESS, 1))).toBe(1);
    expect(showcasePhase(status(RaidTierStates.FINISHED, 2))).toBe(2);
    expect(showcasePhase(undefined)).toBeNull();
  });
});

describe("a non-sequential raid's enemy cards", () => {
  // four titans, sent out of battle index order; one without a card
  const enemies = [
    { definitionId: 30n, battleIndex: 3, healthPercent: 0.5, isAlive: true },
    { definitionId: 10n, battleIndex: 1, healthPercent: 0, isAlive: false },
    { definitionId: 0n, battleIndex: 0, healthPercent: 1, isAlive: true },
    { definitionId: 20n, battleIndex: 2, healthPercent: 0.25, isAlive: true },
    { definitionId: 99n, battleIndex: 4, healthPercent: 1, isAlive: true },
  ].map((e) => ({ ...e, isEnemy: true }));
  const known = (id: bigint) => id !== 99n;
  const frames = (l: ReturnType<typeof enemyList>) => l.cards.map((c) => `${c.battleIndex}:${c.frame}${c.selected ? "*" : ""}${c.flag ? "!" : ""}`);

  test("in battle index order, only those with a card; unstarted nothing is selected and no flag shows", () => {
    const l = enemyList(status({ nonseqRaidEnemies: enemies, playerBattleIndex: 0, clubLeaderBattleIndex: 2 }), true, known);
    expect(l.cards.map((c) => [c.definitionId, c.health])).toEqual([[0n, 1], [10n, 0], [20n, 0.25], [30n, 0.5]]);
    expect(frames(l)).toEqual(["0:deselect", "1:defeated", "2:deselect", "3:deselect"]);
    expect(l.battleIndex).toBe(-1);
  });

  test("the scene stages each card's enemy: the selected one plays its selection, the others their idle; a defeat seen before lies defeated, a new one dies queued", () => {
    const l = enemyList(inProgress({ nonseqRaidEnemies: enemies, playerBattleIndex: 3, clubLeaderBattleIndex: 2 }), false, known);
    const st = initialEnemyStages(l, (id) => id === 10n);
    expect(st.map((x) => [x.definitionId, x.flags, x.queued])).toEqual([
      [0n, ENEMY.alive | ENEMY.deselect | ENEMY.idle, false],
      [10n, ENEMY.dead, false],
      [20n, ENEMY.alive | ENEMY.deselect | ENEMY.idle, false],
      [30n, ENEMY.alive | ENEMY.select, false],
    ]);
    expect(initialEnemyStages(l, () => false)[1]).toEqual({ definitionId: 10n, flags: ENEMY.firstDeath, queued: true });
    // a tap moves the selection: the old one deselects, the new one selects (neither initializing)
    const s = inProgress({ nonseqRaidEnemies: enemies, playerBattleIndex: 3, clubLeaderBattleIndex: 2 });
    const after = selectEnemy(l, 0, s, false).list;
    expect(selectionStages(l, after).map((x) => [x.definitionId, x.flags])).toEqual([
      [0n, ENEMY.alive | ENEMY.select],
      [30n, ENEMY.alive | ENEMY.deselect],
    ]);
  });

  test("in progress the player's battle is selected; a member sees the club leader's target flagged", () => {
    const s = inProgress({ nonseqRaidEnemies: enemies, playerBattleIndex: 3, clubLeaderBattleIndex: 2 });
    const member = enemyList(s, false, known);
    expect(frames(member)).toEqual(["0:deselect", "1:defeated", "2:clubTarget!", "3:select*"]);
    expect(member.battleIndex).toBe(3);
    // the leader's own selection is the club's target
    expect(frames(enemyList(s, true, known))).toEqual(["0:deselect", "1:defeated", "2:deselect", "3:select*!"]);
    // no card at the player's battle: the battle stays the leader's target
    expect(enemyList(inProgress({ nonseqRaidEnemies: enemies, playerBattleIndex: 7, clubLeaderBattleIndex: 2 }), false, known).battleIndex).toBe(2);
  });

  test("a tap selects a living enemy; a defeated one only says so; the selected one does nothing", () => {
    const s = inProgress({ nonseqRaidEnemies: enemies, playerBattleIndex: 3, clubLeaderBattleIndex: 2 });
    const l = enemyList(s, false, known);
    const to0 = selectEnemy(l, 0, s, false);
    expect(frames(to0.list)).toEqual(["0:select*", "1:defeated", "2:clubTarget!", "3:deselect"]);
    expect(to0.list.battleIndex).toBe(0);
    // moving off the leader's target keeps its flag for a member, the frame goes to deselect
    const to2 = selectEnemy(selectEnemy(to0.list, 2, s, false).list, 3, s, false);
    expect(frames(to2.list)).toEqual(["0:deselect", "1:defeated", "2:deselect!", "3:select*"]);
    expect(selectEnemy(l, 1, s, false)).toEqual({ list: l, status: true });
    expect(selectEnemy(l, 3, s, false)).toEqual({ list: l, status: false });
    // unstarted: selected, in the deselect colour, no flag
    const u = status({ nonseqRaidEnemies: enemies, clubLeaderBattleIndex: 2 });
    expect(frames(selectEnemy(enemyList(u, true, known), 2, u, true).list)).toEqual(["0:deselect", "1:defeated", "2:deselect*", "3:deselect"]);
  });
});

test("each raid boss's aura icon, by its definition id", () => {
  expect(bossAuraIcons({ raidInfo: [{ boss: 8985436480000652, iconPath: "raids_titans/titan_buff_snow" }, { boss: 7, iconPath: "" }, { iconPath: "x/y" }] })).toEqual(new Map([[8985436480000652n, "raids_titans/titan_buff_snow"]]));
  expect(bossAuraIcons(undefined).size).toBe(0);
});
