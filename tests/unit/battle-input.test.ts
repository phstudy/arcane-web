import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { BattleLib_BootstrapSchema, BattleLib_UpdateResultSchema } from "../../src/gen/serverproto_pb";
import { autoBattleMessage, castMessage, isStealthed, isTaunting, targetCheck, Targeting, targetsOf } from "../../src/battle/input";
import type { PlayerMessage } from "../../src/battle/socket";
import { createBattleState, reduceAll, type BattleState } from "../../src/battle/state";

const r = (init: MessageInitShape<typeof BattleLib_UpdateResultSchema>) => create(BattleLib_UpdateResultSchema, init);

/** player 1 (team 0): unit 3 with a basic (enemy), a special on an ally, a self buff; enemies 0 and 1, unit 1 dead */
const bootstrap = create(BattleLib_BootstrapSchema, {
  players: [
    {
      playerId: 1,
      teamId: 0,
      isHuman: true,
      squads: [
        {
          units: [
            {
              bootstrapUniqueId: 1,
              abilities: [
                { id: 0, abilityType: 1, targetEnemy: true },
                { id: 2, abilityType: 3, manaCost: 0, targetAlly: true },
                { id: 3, abilityType: 3, manaCost: 0, targetSelf: true },
                { id: 4, abilityType: 3, manaCost: 0 },
                { id: 5, abilityType: 3, manaCost: 0, addUnit: { definitionId: 900n } },
              ],
            },
            { bootstrapUniqueId: 2, abilities: [{ id: 0, abilityType: 1, targetEnemy: true }] },
          ],
        },
      ],
      spells: [{ definitionId: 77n, ability: { id: 9, targetEnemy: true } }],
    },
    { playerId: 0, teamId: 1, squads: [{ units: [{ bootstrapUniqueId: 3 }, { bootstrapUniqueId: 4 }] }] },
  ],
});

function turnOf3(): BattleState {
  return reduceAll(createBattleState({ playerId: 1, bootstrap }), [
    r({
      spawns: [
        { unitId: 0, teamId: 1, playerId: 0, bootstrapUniqueId: 3, maxHp: 10 },
        { unitId: 1, teamId: 1, playerId: 0, bootstrapUniqueId: 4, maxHp: 10 },
        { unitId: 2, teamId: 1, playerId: 0, bootstrapUniqueId: 4, maxHp: 10 },
        { unitId: 3, teamId: 0, playerId: 1, bootstrapUniqueId: 1, maxHp: 10 },
        { unitId: 4, teamId: 0, playerId: 1, bootstrapUniqueId: 2, maxHp: 10 },
      ],
    }),
    r({ deaths: [1] }),
    r({
      unitTurnStarted: { unitId: 3, playerId: 1 },
      hands: [
        {
          playerId: 1,
          hand: [
            { sourceType: 1, sourceId: 3, abilityId: 0, abilityType: 1 },
            { sourceType: 1, sourceId: 3, abilityId: 2, abilityType: 3 },
            { sourceType: 1, sourceId: 3, abilityId: 3, abilityType: 3 },
            { sourceType: 1, sourceId: 3, abilityId: 4, abilityType: 3 },
          ],
        },
      ],
    }),
  ]);
}

describe("targets", () => {
  test("by the ability's flags, living units only", () => {
    const s = turnOf3();
    const [basic, ally, self, none] = s.hand;
    expect(targetsOf(s, basic!)).toEqual([0, 2]);
    expect(targetsOf(s, ally!)).toEqual([3, 4]);
    expect(targetsOf(s, self!)).toEqual([3]);
    expect(targetsOf(s, none!)).toEqual([]);
  });

  test("a spell's ability comes from the player's spells", () => {
    const s = turnOf3();
    expect(targetsOf(s, { sourceType: 2, sourceId: 0, abilityId: 9, abilityType: 3, charge: 4, cost: 4, ready: true, cooldownTurns: 0, impairment: 0, passive: false, granted: false })).toEqual([0, 2]);
  });
});

describe("input to player messages", () => {
  function setup() {
    const sent: PlayerMessage[] = [];
    const t = new Targeting((m) => (sent.push(m), true));
    const s = turnOf3();
    t.refresh(s);
    return { sent, t, s };
  }
  const [BASIC, ALLY, SELF, NONE] = [0, 1, 2, 3];

  test("the hand is usable only on the player's own turn, without auto battle, while nothing plays out", () => {
    const s = turnOf3();
    expect(Targeting.handUsable(s, false)).toBe(true);
    expect(Targeting.handUsable(s, true)).toBe(false);
    expect(Targeting.handUsable({ ...s, busy: true }, false)).toBe(false);
    expect(Targeting.handUsable({ ...s, activeUnit: 0 }, false)).toBe(false);
    const { sent, t } = setup();
    expect(t.tapCard({ ...s, activeUnit: 0 }, s.spells[0] ?? { ...s.hand[NONE]!, sourceType: 2 }, false)).toBe("hidden");
    expect(sent).toEqual([]);
  });

  test("the reticle starts on the first valid enemy; a tap on another enemy moves it; it skips the dead", () => {
    const { t, s } = setup();
    expect(t.target).toBe(0);
    expect(t.tapUnit(s, 2, false)).toBe("target");
    expect(t.target).toBe(2);
    expect(t.tapUnit(s, 1, false)).toBe("target"); // dead: the reticle stays where it was
    expect(t.target).toBe(2);
    const later = reduceAll(s, [r({ deaths: [2] })]);
    t.refresh(later);
    expect(t.target).toBe(0);
  });

  test("an enemy or self ability casts at once at the reticle's enemy", () => {
    const { sent, t, s } = setup();
    t.tapUnit(s, 2, false);
    expect(t.tapCard(s, s.hand[BASIC]!, false)).toBe("cast");
    expect(t.tapCard(s, s.hand[SELF]!, false)).toBe("cast");
    expect(t.tapCard(s, s.hand[NONE]!, false)).toBe("cast");
    expect(sent).toEqual([castMessage(s.hand[BASIC]!, 2), castMessage(s.hand[SELF]!, 2), castMessage(s.hand[NONE]!, 2)]);
    expect(sent[0]).toEqual({ casts: [{ sourceType: 1, sourceId: 3, abilityId: 0, targetUnit: 2, spawnIndex: 0 }] });
  });

  test("an ally ability waits for a tap on an ally; tapping its card again cancels", () => {
    const { sent, t, s } = setup();
    expect(t.tapCard(s, s.hand[ALLY]!, false)).toBe("aim");
    expect(t.aiming).toEqual([3, 4]);
    expect(t.tapUnit(s, 0, false)).toBe("ignored");
    expect(t.tapUnit(s, 4, false)).toBe("cast");
    expect(sent).toEqual([castMessage(s.hand[ALLY]!, 4)]);
    expect(t.tapCard(s, s.hand[ALLY]!, false)).toBe("aim");
    expect(t.tapCard(s, s.hand[ALLY]!, false)).toBe("cancel");
    expect(t.tapCard(s, s.hand[BASIC]!, false)).toBe("cast");
  });

  test("a summon waits for a spawn point", () => {
    const { sent, t, s } = setup();
    const summon = { ...s.hand[NONE]!, abilityId: 5 };
    expect(t.tapCard(s, summon, false)).toBe("spawn");
    expect(t.pickingSpawn).toBe(true);
    expect(t.tapSpawn(s, 3)).toBe("cast");
    expect(sent).toEqual([{ casts: [{ sourceType: 1, sourceId: 3, abilityId: 5, targetUnit: 0, spawnIndex: 3 }] }]);
  });

  test("a cast the socket could not send (reconnecting) drops its card and says so, whatever waited for it", () => {
    let open = false;
    const sent: PlayerMessage[] = [];
    const t = new Targeting((m) => open && (sent.push(m), true));
    const s = turnOf3();
    t.refresh(s);
    expect(t.tapCard(s, s.hand[BASIC]!, false)).toBe("notSent");
    expect(t.selected).toBe(null);
    expect(t.tapCard(s, s.hand[ALLY]!, false)).toBe("aim");
    expect(t.tapUnit(s, 4, false)).toBe("notSent");
    expect(t.selected).toBe(null);
    const summon = { ...s.hand[NONE]!, abilityId: 5 };
    expect(t.tapCard(s, summon, false)).toBe("spawn");
    expect(t.tapSpawn(s, 3)).toBe("notSent");
    expect(t.pickingSpawn).toBe(false);
    expect(sent).toEqual([]);
    open = true;
    expect(t.tapCard(s, s.hand[BASIC]!, false)).toBe("cast");
    expect(sent).toHaveLength(1);
  });

  test("a passive card's tap asks for a cast as any card's does (its cost and the ability's targets decide)", () => {
    const { sent, t, s } = setup();
    expect(t.tapCard(s, { ...s.hand[BASIC]!, passive: true, charge: 0, cost: 1 }, false)).toBe("onCooldown");
    expect(t.tapCard(s, { ...s.hand[BASIC]!, passive: true }, false)).toBe("cast");
    expect(sent).toHaveLength(1);
  });

  test("a card that cannot be cast says why and sends nothing", () => {
    const { sent, t, s } = setup();
    expect(t.tapCard(s, { ...s.hand[ALLY]!, charge: 1, cost: 2 }, false)).toBe("onCooldown");
    expect(t.tapCard(s, { ...s.hand[ALLY]!, impairment: 1, passive: false, granted: false }, false)).toBe("silenced");
    expect(t.tapCard(s, { sourceType: 2, sourceId: 0, abilityId: 9, abilityType: 3, charge: 3, cost: 4, ready: false, cooldownTurns: 0, impairment: 0, passive: false, granted: false }, false)).toBe("notEnoughMana");
    expect(sent).toEqual([]);
  });

  test("taps on units: picking a target is allowed on the player's turn or with auto battle, not on the enemy's turn", () => {
    const { t, s } = setup();
    const enemyTurn = { ...s, activeUnit: 0 };
    expect(t.tapUnit(enemyTurn, 2, false)).toBe("opponentTurn");
    expect(t.tapUnit(enemyTurn, 2, true)).toBe("target");
  });

  test("auto battle", () => {
    expect(autoBattleMessage(true)).toEqual({ autoBattle: { enabled: true } });
  });
});

describe("target rules (taunt, stealth, untargetable)", () => {
  const withEffects = (effects: { unitId: number; iconType: number }[]) =>
    reduceAll(turnOf3(), [r({ unitEffects: [...new Set(effects.map((e) => e.unitId))].map((unitId) => ({ unitId, effects: effects.filter((e) => e.unitId === unitId).map((e) => ({ iconType: e.iconType })) })) })]);

  test("while an enemy taunts only the taunting ones are valid; a tap elsewhere names them", () => {
    const s = withEffects([{ unitId: 2, iconType: 31 }]);
    expect(targetCheck(s, 0)).toEqual({ ok: false, problem: { kind: "taunt", taunters: [2] } });
    expect(targetCheck(s, 2)).toEqual({ ok: true });
    const t = new Targeting(() => true);
    t.refresh(s);
    expect(t.target).toBe(2);
    t.tapUnit(s, 0, false);
    expect(t.target).toBe(2);
    expect(t.problem).toEqual({ kind: "taunt", taunters: [2] });
    t.tapUnit(s, 2, false);
    expect(t.problem).toBeNull();
  });

  test("a stealthed or stasis enemy is not valid unless every enemy is hidden", () => {
    expect(targetCheck(withEffects([{ unitId: 0, iconType: 29 }]), 0)).toEqual({ ok: false, problem: { kind: "stealthed", unit: 0 } });
    expect(targetCheck(withEffects([{ unitId: 0, iconType: 40 }]), 0)).toEqual({ ok: false, problem: { kind: "stasis", unit: 0 } });
    expect(targetCheck(withEffects([{ unitId: 0, iconType: 29 }, { unitId: 2, iconType: 29 }]), 0)).toEqual({ ok: true });
    // a stealthed unit does not taunt
    const hidden = withEffects([{ unitId: 2, iconType: 29 }, { unitId: 2, iconType: 70 }]);
    expect(isStealthed(hidden.units.get(2)!)).toBe(true);
    expect(isTaunting(hidden.units.get(2)!)).toBe(false);
    expect(targetCheck(hidden, 0)).toEqual({ ok: true });
  });

  test("an own unit or an untargetable enemy is never the target, silently", () => {
    expect(targetCheck(turnOf3(), 3)).toEqual({ ok: false, problem: null });
    const b = create(BattleLib_BootstrapSchema, bootstrap);
    b.players[1]!.squads[0]!.units[1]!.notTargetable = true;
    const s = reduceAll(createBattleState({ playerId: 1, bootstrap: b }), [r({ spawns: [{ unitId: 0, teamId: 1, playerId: 0, bootstrapUniqueId: 3, maxHp: 10 }, { unitId: 2, teamId: 1, playerId: 0, bootstrapUniqueId: 4, maxHp: 10 }] })]);
    expect(targetCheck(s, 2)).toEqual({ ok: false, problem: null });
    expect(targetCheck(s, 0)).toEqual({ ok: true });
  });
});
