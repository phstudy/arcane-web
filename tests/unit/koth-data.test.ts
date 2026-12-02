import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import type { Session } from "../../src/app";
import { Gamedata } from "../../src/content/gamedata";
import { Loc } from "../../src/content/loc";
import {
  KothBattleResultResponseSchema,
  KothBattleStartRequestSchema,
  KothBattleStartResponseSchema,
  KothLobbyOpponentSchema,
  KothLobbyResponseSchema,
  PlayerSchema,
  SetPlayerSquadSelectionResponseSchema,
} from "../../src/gen/serverproto_pb";
import { applyChange, type PlayerChange } from "../../src/player-change";
import { RefreshThrottle, attackOf, battlesDone, cooldownCost, cooldownLeft, defensePower, defenseTarget, kothTarget, ladderRows, opponentPower } from "../../src/screens/koth-data";
import { GM_KOTH, GM_KOTH_DEFENSE } from "../../src/screens/pvp-data";
import { applyHomeKoth, HOME_KOTH, homeKothTexts, sendKothPayout } from "../../src/screens/home-koth";
import { build, label, view } from "../support/ui-tree";
import { RequestsInFlight } from "../../src/requests-in-flight";
import { fakeSession, senderOf } from "../support/fake-session";

// The tournament's rules.

const gamedata = () =>
  Gamedata.load({ tables: async () => ({ constants: { kothNumDailyAttacks: 5, kothAttackCooldownResetCost: { itemId: 31, count: 50 } } }) }, new Loc(new Map()), ["constants"]);

const opponent = (rank: bigint) =>
  create(KothLobbyOpponentSchema, {
    profile: { id: `p${rank}`, username: `Opp ${rank}` },
    rank,
    leaderUnitId: 2n,
    units: [
      { definitionId: 1n, powerRating: 40n },
      { definitionId: 2n, powerRating: 60n },
    ],
    spells: [{ definitionId: 9n, powerRating: 5n }],
  });

describe("the lobby", () => {
  test("the defense power is the saved defense's units and spells; none saved: 0", () => {
    const p = create(PlayerSchema, {
      unitInventory: [
        { definitionId: 1n, powerRating: 30n },
        { definitionId: 2n, powerRating: 50n },
        { definitionId: 3n, powerRating: 99n },
      ],
      spellInventory: [{ definitionId: 9n, powerRating: 7n }],
      squadSelections: [{ gameMode: GM_KOTH_DEFENSE, slot: 0n, unitIds: [1n, 2n], spellIds: [9n] }],
    });
    expect(defensePower(p)).toBe(87n);
    expect(defensePower(create(PlayerSchema, {}))).toBe(0n);
  });

  test("the day's battles used of all, the cooldown left (to a second before its end), the refresh's cost", async () => {
    const gd = await gamedata();
    expect(battlesDone(gd, { attemptsRemaining: 4n })).toEqual([1, 5]);
    expect(cooldownLeft({ cooldownEndTime: 1600n }, 1000)).toBe(599);
    expect(cooldownLeft({ cooldownEndTime: 0n }, 1000)).toBe(0);
    expect(cooldownCost(gd)).toEqual({ itemId: 31, count: 50 });
  });

  test("an opponent's power is its defense's; BATTLE waits out the cooldown, else attacks the opponent of that rank", () => {
    expect(opponentPower(opponent(5n))).toBe(105n);
    const lobby = create(KothLobbyResponseSchema, { cooldownEndTime: 2000n, opponents: [opponent(5n), opponent(9n)] });
    expect(attackOf(lobby, 9n, 1999)).toEqual({ alert: "KOTH_LOBBY_ATTACK_COOLDOWN_ACTIVE" });
    expect(attackOf(lobby, 9n, 2000)).toMatchObject({ opponent: { rank: 9n } });
    expect(attackOf(lobby, 7n, 2000)).toBeNull();
  });
});

describe("the attack and the defense", () => {
  test("BATTLE attacks with the squad (saved as the attack's) naming the opponent and its defense; the end asks for the battle the start answered", async () => {
    const calls: { rpc: string; req: unknown }[] = [];
    const s = fakeSession({
      conn: {
        remoteBattleStart: async (req: unknown, rpc: string) => {
          calls.push({ rpc, req });
          return { response: create(KothBattleStartResponseSchema, { battleId: "k-1", bootstrapBytes: new Uint8Array([1]), playerId: 0n }), ticket: { battleServer: "bs", battleId: "k-1", playerToken: "t" } };
        },
        call: async (rpc: string, req: unknown) => {
          calls.push({ rpc, req });
          return create(KothBattleResultResponseSchema, { newRank: 5n, rankDelta: 4n });
        },
      },
    }) as unknown as Session;
    const t = kothTarget(opponent(5n), 9n, {}, async () => {
      throw new Error("unused");
    });
    const req = t.request({ units: [7n], spells: [8n], leader: 7n });
    expect(create(KothBattleStartRequestSchema, req as never)).toMatchObject({
      opponentId: "p5",
      opponentRank: 5n,
      units: [7n],
      spells: [8n],
      leaderUnit: 7n,
      squadSave: { gameMode: GM_KOTH, slot: 0n },
      opponentSquadUnits: [1n, 2n],
      opponentSquadSpells: [9n],
    });
    const started = await t.send(s, req, senderOf(s));
    expect(calls[0]?.rpc).toBe("koth_battle_start");
    // the VS view shows both tournament ranks
    expect(started.response.versus).toEqual({ match: "koth", kothRanks: { player: 9n, opponent: 5n } });
    const res = await t.mode!.end(s, true, 3, undefined, senderOf(s));
    expect(calls[1]).toMatchObject({ rpc: "koth_battle_result", req: { battleId: "k-1" } });
    expect(t.mode!.change(res, true, 3)).toMatchObject({ kothRank: 5n });
    expect(t.back).toBe(2); // the battle and the squad select: back on the lobby
    expect(t.mode!.reversedPositions).toBeFalsy();
  });

  test("SET saves the squad as the defense, keeps it on the player, then goes back", async () => {
    const calls: { rpc: string; req: unknown }[] = [];
    const player = create(PlayerSchema, {});
    const s = fakeSession({
      conn: {
        call: async (rpc: string, req: unknown) => {
          calls.push({ rpc, req });
          return create(SetPlayerSquadSelectionResponseSchema, {});
        },
      },
      applyPlayer: async (c: PlayerChange) => applyChange(player, c),
      requests: new RequestsInFlight(),
    }) as unknown as Session;
    let back = 0;
    const t = defenseTarget({}, () => back++);
    await t.extras!.set!(s, { units: [1n, 2n], spells: [9n], leader: 2n });
    expect(calls[0]).toMatchObject({ rpc: "set_squad_selection", req: { squadSelection: { gameMode: GM_KOTH_DEFENSE, slot: 0n, unitIds: [1n, 2n], spellIds: [9n], leaderUnitId: 2n } } });
    expect(player.squadSelections[0]).toMatchObject({ gameMode: GM_KOTH_DEFENSE, unitIds: [1n, 2n], leaderUnitId: 2n });
    expect(back).toBe(1);
  });
});

describe("refresh opponents", () => {
  test("a tap refreshes, then the button rests for 2 s", () => {
    const t = new RefreshThrottle();
    expect(t.tap(100)).toBe(true);
    expect(t.tap(101.9)).toBe(false);
    expect(t.tap(102)).toBe(true);
  });
});

describe("the victory ladder", () => {
  test("from two above the new rank (at least 1) to two below the old one; the player's row at the new rank", () => {
    expect(ladderRows(545, 1)).toEqual([543, 544, 545, 546, 547, 548].map((rank) => ({ rank, own: rank === 545 })));
    expect(ladderRows(1, 3).map((r) => r.rank)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(ladderRows(2, 0).map((r) => r.rank)).toEqual([1, 2, 3, 4]);
  });
});

describe("the home tile", () => {
  const home = () =>
    view(
      "ui_view_homeview",
      build("HomeView", {
        [`-${HOME_KOTH.unlocked}`]: [],
        [HOME_KOTH.rank]: [label("XX")],
        [HOME_KOTH.cooldown]: [label("00H")],
        [HOME_KOTH.attempts]: [label("0 / 10")],
        [HOME_KOTH.badge]: [],
      }),
    );
  const loc = new Loc(new Map([["TIME_SUFFIX_MINUTE", "m"], ["TIME_SUFFIX_SECOND", "s"]]));

  test("the battles used of the day's while no cooldown runs, else the cooldown left", () => {
    const v = home();
    applyHomeKoth(v, { currentRank: 546, attemptsRemaining: 5, attackCooldownEndTime: 0n }, 5, 1000, loc);
    expect(homeKothTexts(v)).toEqual({ attempts: "0 / 5", cooldown: null });
    applyHomeKoth(v, { currentRank: 545, attemptsRemaining: 4, attackCooldownEndTime: 1601n }, 5, 1000, loc);
    expect(homeKothTexts(v)).toEqual({ attempts: null, cooldown: "10m 0s" });
  });

  test("the prizes due: asked for once at a time; the player takes the next payout time", async () => {
    const player = create(PlayerSchema, { kothPayoutTimestamp: 900n });
    const sent: string[] = [];
    const s = fakeSession({
      player: async () => player,
      conn: { call: async (rpc: string) => (sent.push(rpc), { kothPayoutTimestamp: 5000n }) },
      requests: new RequestsInFlight(),
      applyPlayer: async (c: PlayerChange) => applyChange(player, c),
    }) as unknown as Session;
    await Promise.all([sendKothPayout(s), sendKothPayout(s)]);
    expect(sent).toEqual(["koth_send_payout"]);
    expect(player.kothPayoutTimestamp).toBe(5000n);
  });
});
