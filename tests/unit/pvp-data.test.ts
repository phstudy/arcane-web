import { create, fromBinary, toBinary } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import type { Session } from "../../src/app";
import { Gamedata } from "../../src/content/gamedata";
import { Loc } from "../../src/content/loc";
import {
  MatchMakerResult,
  MultiplayerBattleResultRequestSchema,
  MultiplayerBattleResultResponseSchema,
  PlayerSchema,
  PvpFindMatchRequestSchema,
  PvpFindMatchResponseSchema,
  type Player,
} from "../../src/gen/serverproto_pb";
import { dailyIds, dailyPack, dailyPackTap, GM_PVP, leagueOf, matchOutcome, pvpMode, pvpResultSteps, pvpTarget, seasonActive, seasonLine } from "../../src/screens/pvp-data";
import { StartCancelled } from "../../src/screens/squad-target";
import { RequestsInFlight } from "../../src/requests-in-flight";
import { fakeSession, senderOf } from "../support/fake-session";

// The arena's rules.

const DAILY = 8030963971435510n;
const PACK_ITEM = 6427102085593952n;
const gamedata = () =>
  Gamedata.load(
    {
      tables: async () => ({
        pvpRank: [
          { id: 2, minScore: 150, rankNameKey: "BRONZE_1", icon: "icons_pvp/b1" },
          { id: 1, minScore: 0, rankNameKey: "BRONZE_3", icon: "icons_pvp/b3" },
          { id: 3, minScore: 300, rankNameKey: "SILVER_3", icon: "icons_pvp/s3" },
        ],
        constants: { playerActivities: { dailyPvp: Number(DAILY) }, currencyIds: { dailyPvpReward: Number(PACK_ITEM) } },
      }),
    },
    new Loc(new Map()),
    ["pvpRank", "constants"],
  );
const loc = new Loc(
  new Map([
    ["PVP_CANCELED_FIND_MATCH", "<color=#FF596B>Find match canceled!</color>"],
    ["PVP_FAILED_TO_FIND_MATCH", "<color=#FF596B>Failed to find opponent!</color>"],
  ]),
);

describe("leagues", () => {
  test("a score is in the league with the highest minimum at or below it", async () => {
    const gd = await gamedata();
    expect(leagueOf(gd, 0n)?.nameKey).toBe("BRONZE_3");
    expect(leagueOf(gd, 149n)?.id).toBe(1);
    expect(leagueOf(gd, 150n)?.icon).toBe("icons_pvp/b1");
    expect(leagueOf(gd, 9999n)?.id).toBe(3);
  });

  test("the league view comes first only when the battle changed the league", async () => {
    const gd = await gamedata();
    expect(pvpResultSteps(gd, 0n, 20n)).toEqual(["result"]);
    expect(pvpResultSteps(gd, 140n, 154n)).toEqual(["rank", "result"]);
    expect(pvpResultSteps(gd, 152n, 148n)).toEqual(["rank", "result"]);
  });
});

describe("the season", () => {
  test("SEASON ENDS IN while it runs, NEXT SEASON BEGINS IN between seasons, nothing after both", () => {
    expect(seasonLine(2000n, 2000n, 1000)).toEqual({ prefixKey: "PVP_LOBBY_SEASON_ENDS", until: 2000, rewards: true });
    expect(seasonLine(900n, 3000n, 1000)).toEqual({ prefixKey: "PVP_LOBBY_SEASON_BEGINS", until: 3000, rewards: false });
    expect(seasonLine(900n, 950n, 1000)).toBeNull();
  });

  test("a season runs from its start up to its end", () => {
    expect(seasonActive(100n, 200n, 150)).toBe(true);
    expect(seasonActive(100n, 200n, 200)).toBe(false);
    expect(seasonActive(160n, 200n, 150)).toBe(false);
  });
});

describe("the daily arena pack", () => {
  const player = (activity?: [bigint, bigint], packs = 0n, dayEnd = 5000n): Player =>
    create(PlayerSchema, {
      dayEndTimestamp: dayEnd,
      activities: activity ? [{ definitionId: DAILY, currentValue: activity[0], requiredValue: activity[1] }] : [],
      itemInventory: packs ? [{ id: PACK_ITEM, count: packs }] : [],
    });

  test("no pack today: locked, counting down to the day's end", async () => {
    const gd = await gamedata();
    expect(dailyPack(player(), gd, 1000)).toEqual({ locked: true, countdown: 4000, stars: null, claim: false });
    expect(dailyPackTap(player(), gd)).toEqual({ alert: "DAILY_PVP_REWARD_NOT_READY_ALERT", args: [] });
  });

  test("being earned: the trophies so far; a tap says how many are missing", async () => {
    const gd = await gamedata();
    expect(dailyPack(player([3n, 10n]), gd, 1000)).toEqual({ locked: false, countdown: null, stars: "3 / 10", claim: false });
    expect(dailyPackTap(player([3n, 10n]), gd)).toEqual({ alert: "DAILY_PVP_REWARD_NEED_MORE_STARS_ALERT", args: [7] });
  });

  test("earned, or a pack item held: OPEN NOW; a tap claims the activity", async () => {
    const gd = await gamedata();
    expect(dailyPack(player([12n, 10n]), gd, 1000)).toEqual({ locked: false, countdown: null, stars: null, claim: true });
    expect(dailyPack(player(undefined, 1n), gd, 1000)).toEqual({ locked: false, countdown: null, stars: null, claim: true });
    expect(dailyPack(player([3n, 10n], 1n), gd, 1000).claim).toBe(true);
    expect(dailyPackTap(player([10n, 10n]), gd)).toEqual({ claim: DAILY });
  });

  test("the token held: a tap buys the pack at once (the store's daily pack tab), before any claim", async () => {
    const gd = await gamedata();
    expect(dailyPackTap(player([3n, 10n], 1n), gd)).toEqual({ buy: true });
    expect(dailyPackTap(player(undefined, 1n), gd)).toEqual({ buy: true });
  });

  test("the friendly brawl's widget is the social pack: its own activity, token and store tab", () => {
    const constants = {
      playerActivities: { dailyPvp: 1, socialDailyPvp: 2 },
      currencyIds: { dailyPvpReward: 3, dailySocialPvpReward: 4 },
      storeTabs: { dailyPvpRewardTab: 5, socialDailyPvpRewardTab: 6 },
    };
    const gd = { single: () => constants };
    expect(dailyIds(gd)).toEqual({ activity: 1n, item: 3n, tab: 5n });
    expect(dailyIds(gd, "social")).toEqual({ activity: 2n, item: 4n, tab: 6n });
  });
});

describe("matchmaking and the arena battle", () => {
  test("a found match starts; a cancelled search says so in the notice, a failed one in the OK dialog (plain text)", () => {
    expect(matchOutcome(MatchMakerResult.SUCCESS_ae72, loc)).toBe("found");
    const cancelled = matchOutcome(MatchMakerResult.CANCELED, loc);
    expect(cancelled).toBeInstanceOf(StartCancelled);
    expect((cancelled as StartCancelled).message).toBe("Find match canceled!");
    expect((cancelled as StartCancelled).afterDialog).toBeUndefined(); // the squad select's notice
    // no opponent found: the OK dialog says so
    const failed = matchOutcome(MatchMakerResult.FAILED_ae72, loc) as StartCancelled;
    expect(failed.message).toBe("Failed to find opponent!");
    expect(failed.afterDialog).toBeTypeOf("function");
  });

  const session = (result: MatchMakerResult, calls: { rpc: string; req: unknown }[], seat = 0n) =>
    (fakeSession({
      player: async () => create(PlayerSchema, { pvpScore: { currentSeasonScore: 40n } }),
      requests: new RequestsInFlight(),
      conn: {
        remoteBattleStart: async (req: unknown, rpc: string) => {
          calls.push({ rpc, req });
          return {
            response: create(PvpFindMatchResponseSchema, { result, battleId: "b-1", matchId: "b-1:lose", bootstrapBytes: new Uint8Array([1, 2]), playerBattleId: seat }),
            ticket: { battleServer: "bs", battleId: "b-1", playerToken: "t" },
          };
        },
        call: async (rpc: string, req: unknown) => {
          calls.push({ rpc, req });
          return create(MultiplayerBattleResultResponseSchema, { isWinner: true, pvpScore: { currentSeasonScore: 60n } });
        },
      },
    })) as unknown as Session;

  test("BATTLE finds a match with the squad (saved as the arena's); the end asks for the battle the start answered", async () => {
    const calls: { rpc: string; req: unknown }[] = [];
    let seenBefore = -1n;
    const target = pvpTarget(loc, {}, (before) => async () => {
      seenBefore = before;
      throw new Error("not drawn here");
    }, () => {});
    const req = target.request({ units: [1n, 2n], spells: [9n], leader: 2n });
    expect(fromBinary(PvpFindMatchRequestSchema, toBinary(PvpFindMatchRequestSchema, req as never))).toMatchObject({ units: [1n, 2n], spells: [9n], leaderUnit: 2n, squadSave: { gameMode: GM_PVP, slot: 0n } });
    const s = session(MatchMakerResult.SUCCESS_ae72, calls);
    const got = await target.send(s, req, senderOf(s));
    expect(calls[0]?.rpc).toBe("pvp_find_match");
    expect(got.response.playerId).toBe(0n); // the seat the server answers (the attacker: player 0)
    const seatedSession = session(MatchMakerResult.SUCCESS_ae72, [], 1n);
    const seated = await pvpTarget(loc, {}, () => async () => ({}) as never, () => {}).send(seatedSession, req, senderOf(seatedSession));
    expect(seated.response.playerId).toBe(1n); // seated on team 1: the battle plays (and mirrors) from that seat
    expect(got.ticket.battleId).toBe("b-1");
    const answer = await target.mode!.end(s, true, 2, undefined, senderOf(s));
    expect(calls[1]?.rpc).toBe("multiplayer_battle_result");
    expect((calls[1]?.req as { battleId: string }).battleId).toBe("b-1");
    expect(target.mode!.change(answer, true, 2)).toMatchObject({ pvpScore: { currentSeasonScore: 60n } });
    expect(target.mode!.reversedPositions).toBe(true);
    await expect(target.mode!.result!(s, { won: true, stars: 2, reason: 0, response: null })).rejects.toThrow("not drawn here");
    expect(seenBefore).toBe(40n); // the score before the battle, for the league view
    expect(target.extras?.waiting?.view).toBe("ui_view_matchmakingpopupview");
  });

  test("a cancelled search answers StartCancelled; CANCEL asks the server once per tap it is given", async () => {
    const calls: { rpc: string; req: unknown }[] = [];
    const target = pvpTarget(loc, {}, () => async () => ({}) as never, () => {});
    const s = session(MatchMakerResult.CANCELED, calls);
    await expect(target.send(s, target.request({ units: [1n], spells: [], leader: 1n }), senderOf(s))).rejects.toBeInstanceOf(StartCancelled);
    await target.extras!.waiting!.onCancel(s);
    expect(calls.map((c) => c.rpc)).toEqual(["pvp_find_match", "cancel_matchmaking"]);
  });

  test("a find-match request that fails says what a failed search says", async () => {
    const target = pvpTarget(loc, {}, () => async () => ({}) as never, () => {});
    const s = fakeSession({ player: async () => create(PlayerSchema, {}), conn: { remoteBattleStart: async () => Promise.reject(new Error("HTTP 502")) } }) as unknown as Session;
    const e = await target.send(s, target.request({ units: [1n], spells: [], leader: 1n }), senderOf(s)).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(StartCancelled);
    expect((e as StartCancelled).message).toBe("Failed to find opponent!");
  });

  test("the arena mode alone: its end request carries the battle id", () => {
    const m = pvpMode(() => "x");
    expect(m.shownStars(2, null)).toBe(2);
    expect(create(MultiplayerBattleResultRequestSchema, { battleId: "x" }).battleId).toBe("x");
  });
});
