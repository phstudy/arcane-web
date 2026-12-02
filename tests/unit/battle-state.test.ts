import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import {
  BattleLib_BootstrapSchema,
  BattleLib_UpdateResult_Reason_ac53,
  BattleLib_UpdateResultSchema,
  type BattleLib_UpdateResult,
} from "../../src/gen/serverproto_pb";
import { catchUp, createBattleState, reduce, reduceAll, takeEvents, type BattleState } from "../../src/battle/state";
import { parseRecording } from "../support/battle-recording";

const r = (init: MessageInitShape<typeof BattleLib_UpdateResultSchema>): BattleLib_UpdateResult => create(BattleLib_UpdateResultSchema, init);

/** player 1 on team 0 with two characters (bootstrap ids 1, 2); the AI (player 0) on team 1 with one (bootstrap id 3) */
const bootstrap = create(BattleLib_BootstrapSchema, {
  players: [
    {
      playerId: 1,
      teamId: 0,
      isHuman: true,
      squads: [
        {
          units: [
            { bootstrapUniqueId: 1, definitionId: 10n, abilities: [{ id: 0, abilityType: 1 }, { id: 2, manaCost: 3, initialMana: 3, abilityType: 3 }] },
            { bootstrapUniqueId: 2, definitionId: 39n, abilities: [{ id: 0, abilityType: 1 }] },
          ],
        },
      ],
    },
    { playerId: 0, teamId: 1, squads: [{ units: [{ bootstrapUniqueId: 3, definitionId: 135n }] }] },
  ],
});

const spawns = r({
  spawns: [
    { unitId: 0, unitContentId: 135n, maxHp: 108, x: 3, y: 0.5, teamId: 1, playerId: 0, bootstrapUniqueId: 3, spawnIndex: 5 },
    { unitId: 3, unitContentId: 10n, maxHp: 552, x: -2.5, y: -0.75, teamId: 0, playerId: 1, bootstrapUniqueId: 1, spawnIndex: 5 },
    { unitId: 4, unitContentId: 39n, maxHp: 233, x: -2.3, y: -4, teamId: 0, playerId: 1, bootstrapUniqueId: 2, spawnIndex: 9 },
  ],
  encountersStarted: [0],
  spellCharge: [{ playerId: 1, currentCharge: 0, chargeMax: 4 }],
  spellHands: [{ playerId: 1, spells: [{ sourceType: 2, sourceId: 1, manaCost: 4 }] }],
});

const turnOfUnit3 = [
  r({
    health: [
      { unitId: 0, healthPercent: 1, speedBarPercent: 0.2 },
      { unitId: 3, healthPercent: 1, speedBarPercent: 1 },
      { unitId: 4, healthPercent: 1, speedBarPercent: 0.6 },
    ],
    unitTurnInfo: [
      { unitId: 4, turnOrder: 1 },
      { unitId: 3, turnOrder: 0 },
      { unitId: 0, turnOrder: 2 },
    ],
  }),
  r({
    clockS: 0.1,
    unitTurnStarted: { unitId: 3, playerId: 1, turnExpireDurationS: 30 },
    hands: [
      {
        playerId: 1,
        hand: [
          { sourceType: 1, sourceId: 3, abilityId: 0, abilityType: 1 },
          // a unit card's mana_cost is the ability's charge: 1 of the 3 it needs (bootstrap mana_cost)
          { sourceType: 1, sourceId: 3, abilityId: 2, manaCost: 1, abilityType: 3 },
        ],
      },
    ],
  }),
];

const attack = [
  r({ clockS: 0.2, castStarts: [{ sourceType: 1, sourceId: 3, abilityId: 0, castId: 7 }], hands: [{ playerId: 1 }], battleBusy: true }),
  r({ clockS: 0.9, damage: [{ unitId: 0, amount: 81, isCrit: true }], health: [{ unitId: 0, healthPercent: 0.25 }], battleBusy: true }),
  r({ clockS: 1.2, damage: [{ unitId: 0, amount: 27 }], health: [{ unitId: 0, healthPercent: 0 }], deaths: [0], killingBlow: { killedUnitId: 0, sourceUnitId: 3 } }),
  r({ clockS: 1.3, castEnds: [{ sourceType: 1, sourceId: 3, castId: 7, reason: 1 }] }),
];

const end = r({
  clockS: 2,
  encountersEnded: [0],
  battleEnded: {
    winningTeam: 0,
    reason: BattleLib_UpdateResult_Reason_ac53.DEFAULT,
    teamResults: [
      { teamId: 0, starCount: 3n },
      { teamId: 1, starCount: 1n },
    ],
  },
});

const start = () => createBattleState({ playerId: 1, bootstrap });

describe("reduce", () => {
  test("a full battle: units, turns, an attack that kills, the end", () => {
    let s = reduce(start(), spawns);
    expect(s.team).toBe(0);
    expect(s.units.size).toBe(3);
    expect(s.units.get(3)).toMatchObject({ id: 3, team: 0, player: 1, definitionId: 10n, bootstrapId: 1, x: -2.5, y: -0.75, maxHp: 552, hp: 552, alive: true, effects: [] });
    expect(s.encounter).toEqual({ current: 0, started: [0], ended: [] });

    s = reduceAll(s, turnOfUnit3);
    expect(s.turnOrder).toEqual([3, 4, 0]);
    expect(s.units.get(4)!.speedBar).toBeCloseTo(0.6);
    expect(s.activeUnit).toBe(3);
    expect(s.hand).toEqual([
      { sourceType: 1, sourceId: 3, abilityId: 0, abilityType: 1, charge: 0, cost: 0, ready: true, cooldownTurns: 0, impairment: 0, passive: false, granted: false },
      { sourceType: 1, sourceId: 3, abilityId: 2, abilityType: 3, charge: 1, cost: 3, ready: false, cooldownTurns: 2, impairment: 0, passive: false, granted: false },
    ]);
    expect(s.spells).toEqual([{ sourceType: 2, sourceId: 1, abilityId: 0, abilityType: 0, charge: 0, cost: 4, ready: false, cooldownTurns: 0, impairment: 0, passive: false, granted: false }]);

    s = reduceAll(s, attack);
    expect(s.hand).toEqual([]); // the card was played: the hand is empty until the next turn of the player
    const enemy = s.units.get(0)!;
    expect(enemy).toMatchObject({ hp: 0, alive: false });
    expect(s.clock).toBeCloseTo(1.3);

    s = reduce(s, end);
    expect(s.ended).toEqual({ winningTeam: 0, reason: BattleLib_UpdateResult_Reason_ac53.DEFAULT, stars: new Map([[0, 3], [1, 1]]), won: true });
    expect(s.encounter.ended).toEqual([0]);
    expect(s.activeUnit).toBeNull();

    const [events] = takeEvents(s);
    expect(events.map((e) => e.kind)).toEqual(["encounterStarted", "spawn", "spawn", "spawn", "turn", "handDealt", "cast", "handDealt", "damage", "damage", "death", "castEnd", "encounterEnded", "ended"]);
    expect(events.find((e) => e.kind === "damage")).toEqual({ kind: "damage", clock: expect.closeTo(0.9) as number, unit: 0, amount: 81, crit: true, strength: 0 });
    expect(events.find((e) => e.kind === "cast")).toMatchObject({ kind: "cast", castId: 7, sourceType: 1, sourceId: 3, abilityId: 0 });
    expect(events.find((e) => e.kind === "castEnd")).toMatchObject({ castId: 7, interrupted: false });
    expect(events.find((e) => e.kind === "turn")).toMatchObject({ unit: 3, player: 1, expires: 30 });
  });

  test("is pure: the previous state is untouched", () => {
    const a = reduce(start(), spawns);
    const before = structuredClone({ units: [...a.units.values()], events: a.events });
    reduceAll(a, [...turnOfUnit3, ...attack]);
    expect({ units: [...a.units.values()], events: a.events }).toEqual(before);
  });

  test("takeEvents drains the queue", () => {
    const [events, s] = takeEvents(reduce(start(), spawns));
    expect(events.length).toBe(4);
    expect(s.events).toEqual([]);
  });

  test("negative damage is a heal; effects, positions and visibility follow the stream", () => {
    let s = reduce(start(), spawns);
    s = reduce(
      s,
      r({
        damage: [{ unitId: 4, amount: -40 }],
        unitEffects: [{ unitId: 4, effects: [{ iconType: 7, iconStackId: 2, durationTurns: 2, stackCount: 1 }] }],
        positions: [{ unitId: 4, x: 1, y: 2 }],
        health: [{ unitId: 4, healthPercent: 0.5, shieldPercent: 0.25 }],
        unitVisibilities: [{ unitId: 4, visible: false }],
      }),
    );
    expect(s.units.get(4)).toMatchObject({ x: 1, y: 2, hp: 117, healthPercent: 0.5, shieldPercent: 0.25, visible: false, effects: [{ iconType: 7, stackId: 2, permanent: false, turns: 2, stacks: 1 }] });
    expect(takeEvents(s)[0].at(-1)).toEqual({ kind: "heal", clock: 0, unit: 4, amount: 40 });
  });

  test("a spawn reuses a dead unit's id (the next encounter) and replaces it", () => {
    let s = reduceAll(start(), [spawns, ...attack]);
    s = reduce(s, r({ encountersStarted: [1], spawns: [{ unitId: 0, unitContentId: 50n, maxHp: 216, teamId: 1, bootstrapUniqueId: 9 }] }));
    expect(s.units.get(0)).toMatchObject({ definitionId: 50n, maxHp: 216, hp: 216, alive: true, bootstrapId: 9 });
    expect(s.encounter.current).toBe(1);
  });

  test("a spell is ready once the player's spell charge reaches its cost", () => {
    let s = reduce(start(), spawns);
    s = reduce(s, r({ spellCharge: [{ playerId: 1, currentCharge: 4, chargeMax: 4 }, { playerId: 0, currentCharge: 0, chargeMax: 4 }] }));
    expect(s.spellCharge).toEqual({ current: 4, max: 4 });
    expect(s.spells[0]).toMatchObject({ charge: 4, cost: 4, ready: true });
  });

  test("the other player's hand, failures of others and fields the state does not keep change nothing", () => {
    const s = reduceAll(start(), [spawns, ...turnOfUnit3]);
    const t = reduce(s, r({ hands: [{ playerId: 0, hand: [{ sourceType: 1, sourceId: 0 }] }], debugLogs: ["x"], auras: [{ playerId: 1 }], hudElementChanges: [{ id: 1n }] }));
    expect(t.hand).toEqual(s.hand);
    expect(t.units).toEqual(s.units);
    expect(t.events).toEqual(s.events);
  });

  test("another side's turn takes the player's cards away", () => {
    const s = reduceAll(start(), [spawns, ...turnOfUnit3]);
    expect(s.hand.length).toBe(2);
    const t = reduce(s, r({ unitTurnStarted: { unitId: 0 } }));
    expect(t.hand).toEqual([]);
    expect(t.activeUnit).toBe(0);
  });

  test("a refused cast of the player is an event", () => {
    const s = reduce(start(), r({ useAbilityResponses: [{ playerId: 1, sourceType: 1, sourceId: 3, abilityId: 2, success: false, failureCode: 1 }, { playerId: 0, sourceId: 0, success: false }] }));
    expect(takeEvents(s)[0]).toEqual([{ kind: "castRefused", clock: 0, sourceType: 1, sourceId: 3, abilityId: 2, code: 1 }]);
  });

  test("the stream says when the player may not forfeit (with why) and when they may again; nothing said at first", () => {
    expect(start().forfeit).toBeNull();
    const off = reduce(start(), r({ forfeitEnabled: [{ playerId: 0, enabled: true }, { playerId: 1, enabled: false, disabledReasonKey: "BATTLE_QUIT_DISABLED_X" }] }));
    expect(off.forfeit).toEqual({ enabled: false, reasonKey: "BATTLE_QUIT_DISABLED_X" });
    expect(reduce(off, r({ forfeitEnabled: [{ playerId: 1, enabled: true }] })).forfeit).toEqual({ enabled: true, reasonKey: "" });
    expect(reduce(off, r({ clockS: 2 })).forfeit).toEqual(off.forfeit);
  });

  test("an emote of a player is an event", () => {
    const s = reduce(start(), r({ emotes: [{ playerId: 0, emoteId: 77n }] }));
    expect(takeEvents(s)[0]).toEqual([{ kind: "emote", clock: 0, player: 0, emote: 77n }]);
  });

  test("a draw (the winning team is no team of the battle) is not a win: every mode but the summoner showdown shows its defeat", () => {
    const s = reduce(start(), r({ battleEnded: { winningTeam: -1, reason: 2, teamResults: [{ teamId: 0, starCount: 0n }, { teamId: 1, starCount: 0n }] } }));
    expect(s.ended).toMatchObject({ winningTeam: -1, won: false });
    expect(s.ended!.stars.has(s.ended!.winningTeam)).toBe(false);
  });

  test("a lost battle", () => {
    const s = reduce(start(), r({ battleEnded: { winningTeam: 1, reason: 1, teamResults: [{ teamId: 1, starCount: 2n }] } }));
    expect(s.ended).toMatchObject({ winningTeam: 1, won: false, stars: new Map([[1, 2]]) });
  });
});

describe("catchUp", () => {
  test("a catch-up frame replaces the state; only a reset event is queued", () => {
    let s = reduceAll(start(), [spawns, ...turnOfUnit3, ...attack]);
    s = catchUp(s, [
      r({
        clockS: 10.7,
        spawns: [{ unitId: 4, unitContentId: 39n, maxHp: 233, x: -2.3, y: -4, teamId: 0, playerId: 1, bootstrapUniqueId: 2 }],
        health: [{ unitId: 4, healthPercent: 0.5, speedBarPercent: 1 }],
        encountersStarted: [0],
        unitTurnInfo: [{ unitId: 4, turnOrder: 0 }],
        unitTurnStarted: { unitId: 4, playerId: 1 },
        hands: [{ playerId: 1 }],
      }),
    ]);
    expect([...s.units.keys()]).toEqual([4]);
    expect(s.units.get(4)).toMatchObject({ hp: 117, alive: true });
    expect(s.turnOrder).toEqual([4]);
    expect(s.activeUnit).toBe(4);
    expect(s.hand).toEqual([]);
    expect(s.clock).toBeCloseTo(10.7);
    expect(s.encounter).toEqual({ current: 0, started: [0], ended: [] });
    expect(s.events).toEqual([{ kind: "reset", clock: expect.closeTo(10.7) as number }]);
  });
});

const recording = process.env.ARCANE_BATTLE_RECORDING;
describe.skipIf(!recording)("a recorded battle (ARCANE_BATTLE_RECORDING)", () => {
  test("replays to the end", () => {
    const rec = parseRecording(new Uint8Array(readFileSync(recording!)));
    let s: BattleState = createBattleState({ playerId: rec.playerId, bootstrap: rec.bootstrap });
    let damage = 0;
    for (const f of rec.frames) {
      s = f.catchUp ? catchUp(s, f.results) : reduceAll(s, f.results);
      const [events, rest] = takeEvents(s);
      damage += events.filter((e) => e.kind === "damage").length;
      s = rest;
      for (const u of s.units.values()) {
        expect(u.hp).toBeGreaterThanOrEqual(0);
        expect(u.hp).toBeLessThanOrEqual(u.maxHp);
      }
    }
    expect(s.ended).not.toBeNull();
    expect(s.units.size).toBeGreaterThan(0);
    expect(damage).toBeGreaterThan(0);
    console.log(`${rec.frames.length} frames; team ${s.ended!.winningTeam} won (player's team ${s.team}), stars`, s.ended!.stars);
  });
});

describe("positions and auto-attack targets", () => {
  test("a position update moves the unit and tells the scene; an auto-attack target is kept per unit", () => {
    let s = reduce(createBattleState({ playerId: 1, bootstrap }), spawns);
    [, s] = takeEvents(s);
    s = reduce(s, r({ positions: [{ unitId: 3, x: 1, y: 2 }], autoAttackTargetChanges: [{ unitId: 3, targetUnitId: 0 }] }));
    expect(s.units.get(3)).toMatchObject({ x: 1, y: 2, autoTarget: 0 });
    expect(s.units.get(4)!.autoTarget).toBeNull();
    const [events] = takeEvents(s);
    expect(events.filter((e) => e.kind === "moved")).toEqual([{ kind: "moved", clock: 0, unit: 3 }]);
    // a target that is not a unit of the battle clears it
    s = reduce(s, r({ autoAttackTargetChanges: [{ unitId: 3, targetUnitId: 200 }] }));
    expect(s.units.get(3)!.autoTarget).toBeNull();
  });
});

describe("hand dealt", () => {
  const dealt = (s: BattleState, manaCost: number) => {
    const next = reduce(s, r({ hands: [{ playerId: 1, hand: [{ sourceType: 1, sourceId: 3, abilityId: 0 }, { sourceType: 1, sourceId: 3, abilityId: 2, manaCost }] }] }));
    return takeEvents(next)[0].filter((e) => e.kind === "handDealt");
  };
  const withAbility = (ability: { activated: boolean; abilityType: number; manaCost: number }) =>
    takeEvents(reduce(createBattleState({ playerId: 1, bootstrap: create(BattleLib_BootstrapSchema, { players: [{ playerId: 1, squads: [{ units: [{ bootstrapUniqueId: 1, abilities: [{ id: 0 }, { id: 2, ...ability }] }] }] }] }) }), spawns))[1];

  test("each hand message of the player is dealt; a card is ready when an activated ability with a cost is charged to it", () => {
    const s = withAbility({ activated: true, abilityType: 3, manaCost: 3 });
    expect(dealt(s, 1)).toEqual([{ kind: "handDealt", clock: expect.any(Number), abilityReady: false }]);
    expect(dealt(s, 3)).toEqual([{ kind: "handDealt", clock: expect.any(Number), abilityReady: true }]);
    expect(takeEvents(reduce(s, r({ hands: [{ playerId: 0, hand: [] }] })))[0]).toEqual([]);
  });

  test("a passive card, an ability not cast from a card or one without a cost is never ready", () => {
    expect(dealt(withAbility({ activated: true, abilityType: 4, manaCost: 3 }), 3)[0]).toMatchObject({ abilityReady: false });
    expect(dealt(withAbility({ activated: true, abilityType: 2, manaCost: 3 }), 3)[0]).toMatchObject({ abilityReady: false });
    expect(dealt(withAbility({ activated: false, abilityType: 3, manaCost: 3 }), 3)[0]).toMatchObject({ abilityReady: false });
    expect(dealt(withAbility({ activated: true, abilityType: 3, manaCost: 0 }), 3)[0]).toMatchObject({ abilityReady: false });
  });
});

describe("activity updates", () => {
  test("the battle's progress on the player's activities is reported; another player's is not", () => {
    const s = reduce(start(), r({ battleActivityUpdates: [{ playerId: 1, activityId: 5n, value: 2n }, { playerId: 0, activityId: 6n, value: 1n }] }));
    expect(takeEvents(s)[0].filter((e) => e.kind === "activity")).toEqual([{ kind: "activity", clock: expect.any(Number), activity: 5n, value: 2n }]);
  });
});

describe("HUD extras: crowd-control immunity, auras, choices, the other side's hand, passive and granted cards", () => {
  const withKinds = () =>
    takeEvents(
      reduce(
        createBattleState({
          playerId: 1,
          bootstrap: create(BattleLib_BootstrapSchema, {
            players: [
              { playerId: 1, squads: [{ units: [{ bootstrapUniqueId: 1, abilities: [{ id: 0, abilityType: 1 }, { id: 1, abilityType: 4 }, { id: 2, abilityType: 3, battleGrantedId: 7n }] }] }] },
              { playerId: 0, squads: [{ units: [{ bootstrapUniqueId: 3, abilities: [{ id: 5, abilityType: 3, manaCost: 2 }] }] }] },
            ],
          }),
        }),
        spawns,
      ),
    )[1];

  test("a unit's last health update says whether it is immune to crowd control", () => {
    let s = reduce(reduce(start(), spawns), r({ health: [{ unitId: 0, healthPercent: 1, isCcImmune: true }] }));
    expect(s.units.get(0)?.ccImmune).toBe(true);
    s = reduce(s, r({ health: [{ unitId: 0, healthPercent: 0.5 }] }));
    expect(s.units.get(0)?.ccImmune).toBe(false);
  });

  test("auras add up in the order announced; accepted choices show until they end", () => {
    let s = reduce(start(), r({ auras: [{ playerId: 0, auraContentId: 9n }, { playerId: 1, auraContentId: 8n, unitContentId: 10n, unitBootstrapUniqueId: 1, abilityId: 2 }] }));
    expect(s.auras).toEqual([
      { player: 0, auraId: 9n, unitBootstrapId: 0, unitContentId: 0n, abilityId: 0 },
      { player: 1, auraId: 8n, unitBootstrapId: 1, unitContentId: 10n, abilityId: 2 },
    ]);
    s = reduce(s, r({ battleChoiceAccepted: { id: 4n, icon: "a/b", name: "N", description: "D", progressDescription: "P", expireDurationRemainingDescription: "E" } }));
    expect(s.choices).toEqual([{ id: 4n, icon: "a/b", name: "N", description: "D", progressDescription: "P", expireDescription: "E", progressCurrent: 0, progressGoal: 0, expireRemaining: 0 }]);
    // its status updates its progress and time left
    s = reduce(s, r({ battleChoiceStatusUpdated: { id: 4n, progressCurrent: 2, progressGoal: 5, expireDurationRemaining: 3 } }));
    expect(s.choices[0]).toMatchObject({ progressCurrent: 2, progressGoal: 5, expireRemaining: 3 });
    s = reduce(s, r({ battleChoiceEnded: { id: 4n, success: true } }));
    expect(s.choices).toEqual([]);
  });

  test("passive and battle-granted cards are marked; another player's hand is kept apart from the player's", () => {
    const s = reduce(withKinds(), r({
      hands: [
        { playerId: 1, hand: [{ sourceType: 1, sourceId: 3, abilityId: 0 }, { sourceType: 1, sourceId: 3, abilityId: 1 }, { sourceType: 1, sourceId: 3, abilityId: 2 }] },
        { playerId: 0, hand: [{ sourceType: 1, sourceId: 0, abilityId: 5, manaCost: 1 }] },
      ],
    }));
    expect(s.hand.map((c) => [c.abilityId, c.passive, c.granted])).toEqual([[0, false, false], [1, true, false], [2, false, true]]);
    expect(s.otherHands.get(0)?.map((c) => [c.sourceId, c.abilityId, c.charge, c.cost])).toEqual([[0, 5, 1, 2]]);
    // the other side's unit casts it: its card is empty until that player's next hand
    const cast = reduce(s, r({ castStarts: [{ castId: 1, sourceType: 1, sourceId: 0, abilityId: 5 }] }));
    expect(cast.otherHands.get(0)?.map((c) => c.charge)).toEqual([0]);
    const dealt = reduce(cast, r({ hands: [{ playerId: 0, hand: [{ sourceType: 1, sourceId: 0, abilityId: 5, manaCost: 2 }] }] }));
    expect(dealt.otherHands.get(0)?.map((c) => c.charge)).toEqual([2]);
  });
});
