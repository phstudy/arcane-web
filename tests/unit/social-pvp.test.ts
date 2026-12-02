import { create, toBinary } from "@bufbuild/protobuf";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  ChatMessageSchema,
  DynamicMessageSchema,
  DynamicMessageType,
  ModifySocialPvpInviteResponseSchema,
  PlayerProfileSimpleSchema,
  ResponseCode,
  SocialPvpInviteActions,
  SocialPvpInviteStatus,
  SocialPvpInviteStatusDynamicMessageSchema,
  SocialPvpSquadUpdateDynamicMessageSchema,
  SpellSchema,
  UnitSchema,
  type DynamicMessage,
} from "../../src/gen/serverproto_pb";
import type { SquadTapContext } from "../../src/screens/squad-target";
import { applyStatus, BRAWL_LOBBY, brawlOpponent, brawlTarget, calledOff, challengeFromChat, challengeOf, countdownEnd, lobbyOpening, modifyChallenge, posterOf, takeOpponentSquad, watchChallenges } from "../../src/screens/social-pvp";
import { RpcFailed } from "../../src/net/connection";
import { RequestsInFlight } from "../../src/requests-in-flight";
import { bindConnection, type Sender } from "../../src/server-requests";
import { Gamedata, type GamedataSource } from "../../src/content/gamedata";
import { Loc } from "../../src/content/loc";
import { HERO, SPELL, TABLES } from "../support/unit-gamedata";
import { build, label, view } from "../support/ui-tree";

const friend = create(PlayerProfileSimpleSchema, { id: "F", username: "Fay" });

describe("friendly brawl challenges", () => {
  test("the brawl squad is saved as the friendly brawl's own (its game mode, slot 0)", () => {
    const t = brawlTarget({ t: (k: string) => k }, challengeOf(create(ModifySocialPvpInviteResponseSchema, { challengeId: "c" }), friend), () => 0);
    expect(t.save).toEqual({ gameMode: 16, slot: 0n });
  });

  test("an invite answered on the spot is accepted (the challenger's profile, the battle countdown); else it waits", () => {
    const accepted = challengeOf(create(ModifySocialPvpInviteResponseSchema, { challengeId: "c1", status: SocialPvpInviteStatus.CHALLENGE_STATUS_ACCEPTED, challenger: create(PlayerProfileSimpleSchema, { id: "F", username: "Fay!" }), battleStartExpirationTimestamp: 160n, bolsterCost: { itemId: 31n, count: 50n } }), friend);
    expect([accepted.state, accepted.opponent.username, countdownEnd(accepted), accepted.unleashCost?.count]).toEqual(["accepted", "Fay!", 160, 50n]);
    const sent = challengeOf(create(ModifySocialPvpInviteResponseSchema, { challengeId: "c2", status: SocialPvpInviteStatus.CHALLENGE_STATUS_INVITE, inviteExpirationTimestamp: 220n }), friend);
    expect([sent.state, sent.opponent.username, countdownEnd(sent)]).toEqual(["sent", "Fay", 220]);
  });

  test("the friend's answer: accepted or resumed (said in the alert) starts the battle countdown, rejected or cancelled calls it off", () => {
    const c = challengeOf(create(ModifySocialPvpInviteResponseSchema, { challengeId: "c", inviteExpirationTimestamp: 220n }), friend);
    expect(applyStatus(c, SocialPvpInviteActions.CHALLENGE_ACCEPTED, 300)).toBe("SOCIAL_PVP_ALERT_CHALLENGE_ACCEPTED");
    expect([c.state, countdownEnd(c)]).toEqual(["accepted", 300]);
    expect(applyStatus(c, SocialPvpInviteActions.CHALLENGE_RESUME, 400)).toBe("SOCIAL_PVP_ALERT_CHALLENGE_RESUMED");
    expect(countdownEnd(c)).toBe(400);
    expect(applyStatus(c, SocialPvpInviteActions.CHALLENGE_CANCELED, 0)).toBeNull();
    expect([c.state, countdownEnd(c)]).toEqual(["invalid", null]);
  });
});

describe("the brawl lobby's dialogs", () => {
  /** the lobby view's parts and the game data its load reads (the match timeout: 126 s) */
  const lobbySession = async (conn: unknown) => {
    const tables = { ...TABLES, constants: [{ ...TABLES.constants[0], socialPvpMatchRpcTimeout: 126 }] };
    const gd = await Gamedata.load({ tables: async (names) => Object.fromEntries(names.filter((n) => n in tables).map((n) => [n, tables[n as keyof typeof tables]])) }, new Loc(new Map()), ["unit", "constants", "inventoryItem", "spell"]);
    const tree = view("lobby", build("V", Object.fromEntries(Object.values(BRAWL_LOBBY).map((p) => [p, [label()]]))));
    return { conn, assets: { prefab: async () => tree, named: async () => Promise.reject(new Error("none")) }, gamedata: async () => gd } as never;
  };
  /** a lobby attached to a squad select stand-in: the pushes it takes, what it says and where it goes */
  async function loaded(c: ReturnType<typeof challengeOf>, clock: { now: number }) {
    const l = lobby(c, clock, async (t, conn) => void (await t.extras!.load!(await lobbySession(conn))));
    return { ...l, ...(await l.attached) };
  }
  function lobby(c: ReturnType<typeof challengeOf>, clock: { now: number }, before?: (t: ReturnType<typeof brawlTarget>, conn: unknown) => Promise<void>) {
    vi.stubGlobal("window", globalThis);
    vi.stubGlobal("location", { search: "" });
    const listeners: ((m: DynamicMessage) => void)[] = [];
    const said: string[] = [];
    const backTo = vi.fn();
    const battle = vi.fn();
    let close: (() => void) | undefined;
    const t = brawlTarget({ t: (k: string, ...a: string[]) => [k, ...a].join(" ") }, c, () => clock.now);
    const conn = { onPush: (cb: (m: DynamicMessage) => void) => (listeners.push(cb), () => {}) };
    const ctx: SquadTapContext = {
      nav: { session: { conn }, backTo } as never,
      notice: () => {},
      refuse: (text) => void said.push(`refuse ${text}`),
      confirm: () => {},
      alert: (text, then) => {
        said.push(`alert ${text}`);
        close = then;
      },
      play: () => {},
    useCollection: async () => {},
      redraw: () => {},
      rebind: () => {},
      battle,
      onSquad: [],
      pressedExtra: null,
    };
    const push = (status: SocialPvpInviteActions, id = c.id) =>
      listeners.forEach((cb) => cb(create(DynamicMessageSchema, { type: DynamicMessageType.SOCIAL_PVP_INVITE_STATUS_UPDATE_DYNAMIC_MESSAGE, payload: toBinary(SocialPvpInviteStatusDynamicMessageSchema, create(SocialPvpInviteStatusDynamicMessageSchema, { challengeId: id, status })) })));
    const attach = () => t.extras!.attach!(ctx);
    if (before) {
      // loaded first (as the squad select loads the lobby before it attaches it)
      const attached = before(t, conn).then(() => ({ detach: attach() }));
      return { t, said, backTo, battle, push, conn, detach: () => {}, attached, closeDialog: () => close?.() };
    }
    const detach = attach();
    return { t, said, backTo, battle, push, conn, detach, attached: Promise.resolve({ detach }), closeDialog: () => close?.() };
  }
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  test("BATTLE before the friend accepted says the challenge waits for them (before the squad's own checks)", () => {
    const c = challengeOf(create(ModifySocialPvpInviteResponseSchema, { challengeId: "c", inviteExpirationTimestamp: 220n }), friend);
    const { t, detach } = lobby(c, { now: 100 });
    expect(t.extras!.battleRefusal!()).toBe("SOCIAL_PVP_ALERT_CHALLENGE_WAITING_TO_BE_ACCEPTED Fay");
    applyStatus(c, SocialPvpInviteActions.CHALLENGE_ACCEPTED, 300);
    expect(t.extras!.battleRefusal!()).toBeNull();
    detach();
  });

  test("a rejected or cancelled challenge is said in the OK dialog, which goes back to the friendly brawl list", () => {
    for (const status of [SocialPvpInviteActions.CHALLENGE_REJECTED, SocialPvpInviteActions.CHALLENGE_CANCELED]) {
      const c = challengeOf(create(ModifySocialPvpInviteResponseSchema, { challengeId: "c", inviteExpirationTimestamp: 220n }), friend);
      const l = lobby(c, { now: 100 });
      l.push(status, "another");
      expect(l.said).toEqual([]);
      l.push(status);
      l.push(status); // said once
      expect(l.said).toEqual(["alert RPC_ERROR_SOCIAL_PVP_INVITE_REJECTED"]);
      expect(l.backTo).not.toHaveBeenCalled();
      l.closeDialog();
      expect(l.backTo).toHaveBeenCalledWith("social", expect.any(Function));
      l.detach();
    }
  });

  test("a lobby opening on an accepted challenge whose countdown just ended starts the battle at once; long ended, it says the challenge ran out", async () => {
    const at = (battleExpiry: bigint) => challengeOf(create(ModifySocialPvpInviteResponseSchema, { challengeId: "c", status: SocialPvpInviteStatus.CHALLENGE_STATUS_ACCEPTED, battleStartExpirationTimestamp: battleExpiry }), friend);
    const soon = await loaded(at(99n), { now: 100 });
    expect([soon.battle.mock.calls.length, soon.said]).toEqual([1, []]);
    vi.advanceTimersByTime(3000);
    expect(soon.battle).toHaveBeenCalledTimes(1); // not again by the countdown
    soon.detach();
    const late = await loaded(at(1n), { now: 1000 });
    expect([late.battle.mock.calls.length, late.said]).toEqual([0, ["alert RPC_ERROR_SOCIAL_PVP_INVITE_EXPIRED"]]);
    vi.advanceTimersByTime(3000);
    expect(late.battle).not.toHaveBeenCalled();
    late.closeDialog();
    expect(late.backTo).toHaveBeenCalledWith("social", expect.any(Function));
    late.detach();
  });

  test("an invite that runs out unanswered is said in the OK dialog once, which goes back to the brawl list", () => {
    const clock = { now: 100 };
    const c = challengeOf(create(ModifySocialPvpInviteResponseSchema, { challengeId: "c", inviteExpirationTimestamp: 102n }), friend);
    const l = lobby(c, clock);
    vi.advanceTimersByTime(1000);
    expect(l.said).toEqual([]);
    clock.now = 102;
    vi.advanceTimersByTime(3000);
    expect(l.said).toEqual(["alert RPC_ERROR_SOCIAL_PVP_INVITE_EXPIRED"]);
    l.closeDialog();
    expect(l.backTo).toHaveBeenCalledTimes(1);
    expect(l.battle).not.toHaveBeenCalled();
    l.detach();
  });
});

describe("a lobby opening on a stale challenge", () => {
  const sent = (inviteExpiry: bigint) => challengeOf(create(ModifySocialPvpInviteResponseSchema, { challengeId: "c", inviteExpirationTimestamp: inviteExpiry }), friend);
  const accepted = (battleExpiry: bigint) => challengeOf(create(ModifySocialPvpInviteResponseSchema, { challengeId: "c", status: SocialPvpInviteStatus.CHALLENGE_STATUS_ACCEPTED, battleStartExpirationTimestamp: battleExpiry }), friend);

  test("called off → the rejected dialog; an invite with under 2 s left → ran out; a countdown ended → the battle at once, or ran out once longer ago than the match timeout", () => {
    expect(lobbyOpening(sent(500n), true, 100, 126)).toBe("rejected");
    expect(lobbyOpening(sent(102n), false, 100, 126)).toBeNull();
    expect(lobbyOpening(sent(101n), false, 100, 126)).toBe("expired");
    expect(lobbyOpening(accepted(130n), false, 100, 126)).toBeNull();
    expect(lobbyOpening(accepted(101n), false, 100, 126)).toBe("battle");
    expect(lobbyOpening(accepted(0n + 100n - 125n), false, 100, 126)).toBe("battle");
    expect(lobbyOpening(accepted(0n + 100n - 126n), false, 100, 126)).toBe("expired");
  });

  test("a connection keeps the challenges called off since it began watching", () => {
    const listeners: ((m: DynamicMessage) => void)[] = [];
    const conn = { onPush: (cb: (m: DynamicMessage) => void) => (listeners.push(cb), () => {}) } as never;
    watchChallenges(conn);
    watchChallenges(conn); // once
    const push = (id: string, status: SocialPvpInviteActions) =>
      listeners.forEach((cb) => cb(create(DynamicMessageSchema, { type: DynamicMessageType.SOCIAL_PVP_INVITE_STATUS_UPDATE_DYNAMIC_MESSAGE, payload: toBinary(SocialPvpInviteStatusDynamicMessageSchema, create(SocialPvpInviteStatusDynamicMessageSchema, { challengeId: id, status })) })));
    push("a", SocialPvpInviteActions.CHALLENGE_ACCEPTED);
    push("b", SocialPvpInviteActions.CHALLENGE_CANCELED);
    push("c", SocialPvpInviteActions.CHALLENGE_REJECTED);
    expect([listeners.length, calledOff(conn, "a"), calledOff(conn, "b"), calledOff(conn, "c")]).toEqual([1, false, true, true]);
  });
});

describe("the friend's squad in the opponent row", () => {
  const source: GamedataSource = { tables: async (names) => Object.fromEntries(names.filter((n) => n in TABLES).map((n) => [n, TABLES[n as keyof typeof TABLES]])) };
  const squad = (p: Partial<{ challengeId: string; bolster: boolean }> = {}) =>
    create(SocialPvpSquadUpdateDynamicMessageSchema, {
      challengeId: p.challengeId ?? "c",
      username: "Fay's name as sent",
      units: [create(UnitSchema, { definitionId: 424242n, powerRating: 5n }), create(UnitSchema, { definitionId: BigInt(HERO), level: 3n, rarity: 2n, gearTier: 1n, powerRating: 100n })],
      spells: [create(SpellSchema, { definitionId: BigInt(SPELL), level: 4n, powerRating: 20n })],
      leaderUnit: BigInt(HERO),
      isBolsterApplied: p.bolster ?? false,
    });

  test("the challenge's friend's name, the power of everything sent, the units in their order with the leader, the spells, the bolstered label", async () => {
    const gd = await Gamedata.load(source, new Loc(new Map()), ["unit", "constants", "inventoryItem", "spell"]);
    const o = brawlOpponent(squad({ bolster: true }), "Fay", gd);
    expect([o.name, o.rank, o.power, o.bolstered]).toEqual(["Fay", null, 125n, true]);
    expect(o.units.map((u) => [u.definitionId, u.leader])).toEqual([[BigInt(HERO), true]]); // a unit this content set lacks is left out
    expect(o.spells).toEqual([{ icon: "icons_spells/spell", level: 4 }]);
  });

  test("the latest squad sent before the lobby opened is its challenge's, once", async () => {
    const listeners: ((m: DynamicMessage) => void)[] = [];
    const conn = { onPush: (cb: (m: DynamicMessage) => void) => (listeners.push(cb), () => {}) };
    // a challenge sent keeps the friend's squads from then on (the request itself fails on this stand-in session)
    await modifyChallenge({ conn } as never, SocialPvpInviteActions.CHALLENGE_INVITE, "F").catch(() => {});
    const push = (m: ReturnType<typeof squad>) => listeners.forEach((cb) => cb(create(DynamicMessageSchema, { type: DynamicMessageType.SOCIAL_PVP_PLAYER_SQUAD_UPDATE_DYNAMIC_MESSAGE, payload: toBinary(SocialPvpSquadUpdateDynamicMessageSchema, m) })));
    push(squad({ challengeId: "old" }));
    push(squad({ challengeId: "c" }));
    expect(takeOpponentSquad(conn as never, "c")?.challengeId).toBe("c");
    expect(takeOpponentSquad(conn as never, "c")).toBeNull();
    push(squad({ challengeId: "other" }));
    expect(takeOpponentSquad(conn as never, "c")).toBeNull();
  });
});

describe("open challenges in the chat", () => {
  const post = create(ChatMessageSchema, { playerId: "P", playerUsername: "Pia", avatarId: 5n, profileFrameId: 6n, socialChallengePostId: "post-1" });
  const stand = (call: (rpc: string, req: unknown) => Promise<unknown>) => {
    const session = { requests: new RequestsInFlight(), conn: { onPush: () => () => {} }, loc: { t: (k: string) => `t(${k})` } };
    bindConnection(session, { call } as unknown as Sender);
    const push = vi.fn();
    return { nav: { session, push } as never, push };
  };

  test("CHALLENGE invites the poster through the post and opens the lobby", async () => {
    const sent: unknown[] = [];
    const { nav, push } = stand(async (_rpc, req) => (sent.push(req), create(ModifySocialPvpInviteResponseSchema, { challengeId: "c" })));
    await challengeFromChat(nav, post, () => {});
    expect(sent[0]).toMatchObject({ opponentId: "P", chatPostId: "post-1", action: SocialPvpInviteActions.CHALLENGE_INVITE, challengeId: "" });
    expect(push).toHaveBeenCalledTimes(1);
    expect(posterOf(post)).toMatchObject({ id: "P", username: "Pia", avatarId: 5n, frameId: 6n });
  });

  test("a refusal is said in the OK dialog with its response code's text", async () => {
    const { nav, push } = stand(async () => {
      throw new RpcFailed(ResponseCode.POST_EXPIRED_ERROR, "expired");
    });
    const said: string[] = [];
    await challengeFromChat(nav, post, (t) => said.push(t));
    expect(said).toEqual(["t(RPC_ERROR_SOCIAL_PVP_POST_EXPIRED)"]);
    expect(push).not.toHaveBeenCalled();
  });
});
