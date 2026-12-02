// Friendly brawls: a live battle between two friends. From the friend list's brawl tab, CHALLENGE invites a friend
// (modify_social_pvp_invite, the light scrim at once); ACCEPT takes a friend's invite, RESUME goes back to an open one
// and CANCEL / REJECT call it off. An invite sent or taken opens the squad select under the brawl lobby view
// (ui_view_socialpvplobbyview): the opponent's avatar and name, and a countdown — to the invite's end while the friend
// has not answered, then to the battle's start once the challenge is accepted (the friend's answer arrives as a push).
// At the countdown's end the battle starts by itself, as BATTLE does earlier (social_pvp_match through the remote
// battle route); BATTLE before the friend accepted says the challenge waits for them. A rejected or cancelled
// challenge, or an invite that ran out, is said in the OK dialog, which goes back to the friendly brawl list. UNLEASH (once accepted) asks first and then
// fights with the squad raised to its best for that battle (its price is charged when the battle starts): the squad
// select then shows the player's collection raised to its best (the slots, the unit picker, the spell list). The squad
// goes to the other side when the friend accepts or resumes (said in the alert with the friend's name) and after each
// unit or spell picked from the lists; it is saved as the friendly brawl's own squad. The friend's squad, as they pick
// it, shows in the squad view's opponent row (their name, squad power, units with their leader, spells, and the
// bolstered label once they unleashed), which slides open with each update; the latest one sent before the lobby
// opened (a friend who answers on the spot sends theirs with the answer) shows as it opens. A lobby that opens on a
// challenge already called off (a rejection or a cancel heard since the session began) says so in the OK dialog; one
// whose invite runs out within 2 s says it ran out; an accepted one whose countdown ended starts the battle at once, or,
// when it ended longer ago than the match request may take (constants.socialPvpMatchRpcTimeout), says it ran out.
// The battle ends through the arena's end request; it grants nothing; the brawl's own result views follow
// (brawl-result.ts).
// Paths start below the lobby view's root and were read from the v29 prefab.
import { create, fromBinary } from "@bufbuild/protobuf";
import type { Session, SessionConnection } from "../app";
import { RpcFailed } from "../net/connection";
import { rpcErrorKey } from "../net/rpc-error-keys";
import {
  DynamicMessageType,
  GetMaxedUnitsAndSpellsRequestSchema,
  GetMaxedUnitsAndSpellsResponseSchema,
  ModifySocialPvpInviteRequestSchema,
  ModifySocialPvpInviteResponseSchema,
  SocialPvpInviteActions,
  SocialPvpInviteStatus,
  SocialPvpInviteStatusDynamicMessageSchema,
  SocialPvpMatchRequestSchema,
  SocialPvpMatchResponseSchema,
  SocialPvpSquadUpdateRequestSchema,
  SocialPvpSquadUpdateDynamicMessageSchema,
  SocialPvpSquadUpdateResponseSchema,
  type SocialPvpSquadUpdateDynamicMessage,
  type ItemCount,
  PlayerProfileSimpleSchema,
  ResponseCode,
  type ChatMessage,
  type ModifySocialPvpInviteResponse,
  type PlayerProfileSimple,
} from "../gen/serverproto_pb";
import type { Loc } from "../content/loc";
import { LIGHT_SCRIM_AT_ONCE, NO_SCRIM, read, sendOnce } from "../server-requests";
import { formatTimeLeft } from "../ui/time-format";
import { setActive, setText, textOf, type ImageRef, type UiTree } from "../ui/tree";
import { showTexture } from "./bind";
import { setInteractable } from "./button-state";
import { avatarIcon, locateAvatars } from "./avatar";
import { plainText } from "./squad-bindings";
import { keepingContent, type Nav } from "./nav";
import { GM_SOCIAL_PVP, matchOutcome, pvpMode } from "./pvp-data";
import { squadScreen } from "./squad-select";
import type { Squad, SquadExtras, SquadTapContext, SquadTarget } from "./squad-target";
import { exposeForTests } from "./view-canvas";
import { socialTabScreen } from "./social";
import { brawlResult } from "./brawl-result";
import { abbreviated } from "../ui/number-format";
import type { Gamedata } from "../content/gamedata";
import { opponentSlideIn } from "../motion/opponent-slide";
import { locateIcons } from "./bind";
import { applySquadOpponent, opponentTexts, SQUAD_OPPONENT, type SquadOpponent } from "./koth-bindings";
import { rosterCards, rosterLook, type RosterLook } from "./roster-bindings";
import { serverNow } from "../net/server-clock";

declare global {
  interface Window {
    /** the brawl lobby, on pages opened with ?e2e */
    __arcaneBrawlLobby?: ReturnType<typeof lobbyTexts> & { state: LobbyState; opponent: ReturnType<typeof opponentTexts> };
  }
}

export const LOBBY_VIEW = "ui_view_socialpvplobbyview";
const R = "Overlay Canvas/Timer/Sticker Root";
export const BRAWL_LOBBY = {
  avatar: `${R}/PlayerAvatar/Avatar`,
  frame: `${R}/PlayerAvatar/Frame`,
  name: `${R}/UsernameN/Sticker Label`,
  timer: `${R}/Timer`,
  timerLabel: `${R}/Timer/Timer Label`,
  unleash: "Overlay Canvas/Battle Button",
  unleashCost: "Overlay Canvas/Battle Button/Cost Text",
  unleashIcon: "Overlay Canvas/Battle Button/Cost Text/Cost Image",
  unleashVfx: "Overlay Canvas/Battle Button/vfx_ui_bloster_01",
} as const;

/** the lobby's state: the invite out (waiting for the friend), the challenge accepted (counting down to the battle), or called off */
export type LobbyState = "sent" | "accepted" | "invalid";

/** A challenge as the lobby needs it. */
export interface Challenge {
  id: string;
  opponent: PlayerProfileSimple;
  state: LobbyState;
  /** epoch seconds: when the invite ends (sent) */
  inviteExpiry: number;
  /** epoch seconds: when the battle starts by itself (accepted) */
  battleExpiry: number;
  unleashCost: ItemCount | null;
  unleashed: boolean;
}

/** The challenge an invite answer opens: accepted at once (a friend who answers on the spot, or an invite taken), else sent. */
export function challengeOf(res: ModifySocialPvpInviteResponse, opponent: PlayerProfileSimple): Challenge {
  const accepted = res.status === SocialPvpInviteStatus.CHALLENGE_STATUS_ACCEPTED;
  return {
    id: res.challengeId,
    opponent: accepted && res.challenger ? res.challenger : opponent,
    state: accepted ? "accepted" : "sent",
    inviteExpiry: Number(res.inviteExpirationTimestamp),
    battleExpiry: Number(res.battleStartExpirationTimestamp),
    unleashCost: res.bolsterCost ?? null,
    unleashed: false,
  };
}

/**
 * A status push for this challenge: accepted or resumed (the countdown to the battle), rejected or cancelled (called
 * off). Returns the alert key the squad select says (accepted, resumed), else null.
 */
export function applyStatus(c: Challenge, status: SocialPvpInviteActions, battleStartExpiry: number): string | null {
  if (status === SocialPvpInviteActions.CHALLENGE_ACCEPTED || status === SocialPvpInviteActions.CHALLENGE_RESUME) {
    c.state = "accepted";
    if (battleStartExpiry) c.battleExpiry = battleStartExpiry;
    return status === SocialPvpInviteActions.CHALLENGE_ACCEPTED ? "SOCIAL_PVP_ALERT_CHALLENGE_ACCEPTED" : "SOCIAL_PVP_ALERT_CHALLENGE_RESUMED";
  }
  if (status === SocialPvpInviteActions.CHALLENGE_REJECTED || status === SocialPvpInviteActions.CHALLENGE_CANCELED) c.state = "invalid";
  return null;
}

/** the countdown's end now (null: none runs) */
export const countdownEnd = (c: Challenge): number | null => (c.state === "sent" ? c.inviteExpiry : c.state === "accepted" ? c.battleExpiry : null);

export function applyLobbyBindings(view: UiTree, c: Challenge, now: number, loc: Pick<Loc, "t">, images: { avatar?: ImageRef; costIcon?: ImageRef }): void {
  const root = view.root;
  showTexture(root.find(BRAWL_LOBBY.avatar), images.avatar);
  setActive(root.find(BRAWL_LOBBY.frame), false);
  setText(root.find(BRAWL_LOBBY.name), c.opponent.username);
  const end = countdownEnd(c);
  const counting = end !== null && end > now;
  setActive(root.find(BRAWL_LOBBY.timer), counting);
  if (counting) setText(root.find(BRAWL_LOBBY.timerLabel), formatTimeLeft(end - now, loc));
  const unleash = root.find(BRAWL_LOBBY.unleash);
  setActive(unleash, c.state === "accepted" || c.unleashed);
  setInteractable(unleash, c.state === "accepted" && !c.unleashed);
  setActive(root.find(BRAWL_LOBBY.unleashVfx), c.state === "accepted" && !c.unleashed);
  setText(root.find(BRAWL_LOBBY.unleashCost), c.unleashCost ? abbreviated(c.unleashCost.count) : "");
  if (images.costIcon) showTexture(root.find(BRAWL_LOBBY.unleashIcon), images.costIcon);
}

export function lobbyTexts(view: UiTree): { name: string; timer: string | null; unleash: boolean } {
  const root = view.root;
  return {
    name: textOf(root.find(BRAWL_LOBBY.name)),
    timer: root.find(BRAWL_LOBBY.timer).active ? textOf(root.find(BRAWL_LOBBY.timerLabel)) : null,
    unleash: root.find(BRAWL_LOBBY.unleash).active,
  };
}

/** what a connection heard of challenges before their lobby opens */
interface ChallengeNews {
  /** the latest squad a friend sent (the game keeps the last one) */
  squad: SocialPvpSquadUpdateDynamicMessage | null;
  /** challenges called off (rejected or cancelled) */
  calledOff: Set<string>;
}
const heard = new WeakMap<SessionConnection, ChallengeNews>();

/**
 * Listens to a connection's challenge pushes from now on (once per connection): the session's invite banners start it,
 * and so does the first challenge sent.
 */
export function watchChallenges(conn: SessionConnection): void {
  if (heard.has(conn)) return;
  const kept: ChallengeNews = { squad: null, calledOff: new Set() };
  heard.set(conn, kept);
  conn.onPush((m) => {
    if (m.type === DynamicMessageType.SOCIAL_PVP_PLAYER_SQUAD_UPDATE_DYNAMIC_MESSAGE) kept.squad = fromBinary(SocialPvpSquadUpdateDynamicMessageSchema, m.payload);
    else if (m.type === DynamicMessageType.SOCIAL_PVP_INVITE_STATUS_UPDATE_DYNAMIC_MESSAGE) {
      const st = fromBinary(SocialPvpInviteStatusDynamicMessageSchema, m.payload);
      if (st.status === SocialPvpInviteActions.CHALLENGE_REJECTED || st.status === SocialPvpInviteActions.CHALLENGE_CANCELED) kept.calledOff.add(st.challengeId);
    }
  });
}

/** whether challenge `id` was called off (rejected or cancelled) as far as the connection heard */
export const calledOff = (conn: SessionConnection, id: string): boolean => heard.get(conn)?.calledOff.has(id) ?? false;

/** what a lobby does as it opens: the called-off dialog, the ran-out dialog, the battle at once, or nothing */
export type LobbyOpening = "rejected" | "expired" | "battle" | null;

/**
 * The lobby opening on `c` (`now`: seconds; `matchTimeout`: constants.socialPvpMatchRpcTimeout, seconds): a challenge
 * called off → "rejected"; an invite with less than 2 s left → "expired"; an accepted challenge whose countdown has
 * less than 2 s left → "battle" while it ended less than the match timeout ago, else "expired".
 */
export function lobbyOpening(c: Challenge, wasCalledOff: boolean, now: number, matchTimeout: number): LobbyOpening {
  if (wasCalledOff || c.state === "invalid") return "rejected";
  // the original's margin: under 2 s left, the lobby does not wait
  if (c.state === "sent") return c.inviteExpiry - now < 2 ? "expired" : null;
  const left = c.battleExpiry - now;
  if (left >= 2) return null;
  return Math.abs(left) < matchTimeout ? "battle" : "expired";
}

/** The friend's squad sent for challenge `id` before its lobby opened (taken: a later lobby does not show it again). */
export function takeOpponentSquad(conn: SessionConnection, id: string): SocialPvpSquadUpdateDynamicMessage | null {
  const kept = heard.get(conn);
  const squad = kept?.squad ?? null;
  if (kept) kept.squad = null;
  return squad && squad.challengeId === id ? squad : null;
}

/** The opponent row of a friend's squad (`name`: the challenge's friend), in the order they picked it. */
export function brawlOpponent(m: SocialPvpSquadUpdateDynamicMessage, name: string, gd: Gamedata): SquadOpponent {
  const spells = gd.byId("spell");
  return {
    name,
    rank: null,
    bolstered: m.isBolsterApplied,
    power: m.units.reduce((p, u) => p + u.powerRating, 0n) + m.spells.reduce((p, s) => p + s.powerRating, 0n),
    units: m.units.flatMap((u) => rosterCards([u], gd).map((c) => ({ ...c, leader: u.definitionId === m.leaderUnit }))),
    spells: m.spells.flatMap((s) => {
      const row = spells.get(Number(s.definitionId));
      return row ? [{ icon: String(row.icon ?? ""), level: Number(s.level) }] : [];
    }),
  };
}

/**
 * What a brawl list button sends: invite, accept, resume, cancel or reject a challenge with `opponentId`; an invite
 * from a chat post names the post (`chatPostId`).
 */
export async function modifyChallenge(session: Session, action: SocialPvpInviteActions, opponentId: string, challengeId = "", chatPostId = ""): Promise<ModifySocialPvpInviteResponse | "busy"> {
  watchChallenges(session.conn);
  return sendOnce(session, `brawl ${opponentId || challengeId}`, LIGHT_SCRIM_AT_ONCE, (send) =>
    send.call("modify_social_pvp_invite", create(ModifySocialPvpInviteRequestSchema, { opponentId, challengeId, action, chatPostId }), ModifySocialPvpInviteResponseSchema),
  );
}

/** the poster of an open challenge in the chat, as the challenge names them */
export const posterOf = (m: Pick<ChatMessage, "playerId" | "playerUsername" | "avatarId" | "profileFrameId">): PlayerProfileSimple =>
  create(PlayerProfileSimpleSchema, { id: m.playerId, username: m.playerUsername, avatarId: m.avatarId, frameId: m.profileFrameId });

/**
 * CHALLENGE on another player's open challenge in the chat: the invite names the post; its answer opens the lobby. A
 * refusal is said in the OK dialog with the response code's text (`alert`).
 */
export async function challengeFromChat(nav: Nav, m: ChatMessage, alert: (text: string) => void): Promise<void> {
  const session = nav.session;
  const poster = posterOf(m);
  try {
    const res = await modifyChallenge(session, SocialPvpInviteActions.CHALLENGE_INVITE, poster.id, "", m.socialChallengePostId);
    if (res === "busy") return;
    nav.push(keepingContent((n) => brawlLobbyScreen(n, challengeOf(res, poster))));
  } catch (e) {
    if (e instanceof RpcFailed && e.code in ResponseCode) return alert(session.loc.t(rpcErrorKey(e.code)));
    throw e;
  }
}

/** Back to the social section's friendly brawl list (the section's screen in the stack, else a new one). */
export function backToBrawls(nav: Nav): void {
  nav.backTo("social", socialTabScreen("socialPvp")!);
}

/** The squad select of a challenge, under the brawl lobby. */
export function brawlLobbyScreen(nav: Nav, challenge: Challenge, now: () => number = serverNow) {
  return squadScreen(nav, () => brawlTarget(nav.session.loc, challenge, now));
}

export function brawlTarget(loc: Pick<Loc, "t">, c: Challenge, now: () => number): SquadTarget {
  const save = { gameMode: GM_SOCIAL_PVP, slot: 0n };
  let battleId = "";
  /** the friend the battle is against, as the match names them */
  let matched: PlayerProfileSimple = c.opponent;
  let tree: UiTree | undefined;
  let images: { avatar?: ImageRef; costIcon?: ImageRef } = {};
  let gamedata: Gamedata | undefined;
  let look: RosterLook | undefined;
  /** the friend's squad as the opponent row shows it (null: none sent yet), and its icons */
  let opponent: SquadOpponent | null = null;
  let opponentIcons: ReadonlyMap<string, ImageRef> = new Map();
  let sliding = false;
  /** shows the friend's squad `m` in the opponent row (and slides it open) */
  const showOpponent = async (s: Session, m: SocialPvpSquadUpdateDynamicMessage, ctx?: SquadTapContext): Promise<void> => {
    if (!gamedata) return;
    const o = brawlOpponent(m, c.opponent.username, gamedata);
    const icons = await locateIcons(s.assets, [...o.units.flatMap((u) => (u.stone ? [u.portrait, u.stone] : [u.portrait])), ...o.spells.map((sp) => sp.icon)]);
    opponent = o;
    opponentIcons = icons;
    if (ctx) {
      ctx.rebind();
      slideIn(ctx);
    }
  };
  let squadTree: UiTree | undefined;
  const slideIn = (ctx: SquadTapContext) => {
    if (sliding || !squadTree || !opponent?.units.length) return;
    const slide = opponentSlideIn(squadTree.root, squadTree.root.find(SQUAD_OPPONENT.row));
    if (!slide) return;
    sliding = true;
    ctx.play(slide.onCompleted(() => (sliding = false)));
  };
  let session: Session | undefined;
  let squad: Squad | undefined;
  let started = false;
  /** UNLEASH was tapped and is not settled (asked, or its squad not yet sent): the countdown does not start the battle */
  let unleashing = false;
  /** the invite ran out (said once) */
  let expired = false;
  /** a squad update is out; another change meanwhile sends again when it is done */
  let sending = false;
  let dirty = false;
  const bind = () => {
    if (!tree) return;
    applyLobbyBindings(tree, c, now(), loc, images);
    if (exposeForTests()) window.__arcaneBrawlLobby = { ...lobbyTexts(tree), state: c.state, opponent: opponentTexts(squadTree) };
  };
  const sendSquad = (): void => {
    if (!session || !squad || c.state === "invalid") return;
    if (sending) {
      dirty = true;
      return;
    }
    const s = squad;
    sending = true;
    dirty = false;
    void sendOnce(session, `brawl squad ${c.id}`, NO_SCRIM, (send) =>
      send.call("social_pvp_squad_update", create(SocialPvpSquadUpdateRequestSchema, { units: s.units, spells: s.spells, leaderUnit: s.leader, challengeId: c.id, isBolsterApplied: c.unleashed }), SocialPvpSquadUpdateResponseSchema),
    )
      .catch((e: unknown) => console.warn("brawl squad update:", e))
      .finally(() => {
        sending = false;
        if (dirty) sendSquad();
      });
  };
  /** the squad select switched to the player's collection raised to its best (UNLEASH's preview) */
  const unleashedCollection = async (ctx: SquadTapContext) => {
    const s = ctx.nav.session;
    const maxed = await read(s, "maxed_units_and_spells", create(GetMaxedUnitsAndSpellsRequestSchema, {}), GetMaxedUnitsAndSpellsResponseSchema, LIGHT_SCRIM_AT_ONCE);
    await ctx.useCollection(maxed.unitInventory, maxed.spellInventory, true);
  };
  const extras: SquadExtras = {
    async load(s) {
      session = s;
      const [view, gd] = await Promise.all([s.assets.prefab(LOBBY_VIEW), s.gamedata("inventoryItem", "unit", "spell", "constants")]);
      gamedata = gd;
      look = rosterLook(gd);
      const sent = takeOpponentSquad(s.conn, c.id);
      if (sent) await showOpponent(s, sent);
      const avatars = await locateAvatars(s.assets, gd, [c.opponent.avatarId], avatarIcon);
      const costIcon = c.unleashCost ? String(gd.byId("inventoryItem").get(Number(c.unleashCost.itemId))?.icon ?? "") : "";
      const icons = costIcon ? await locateAvatars(s.assets, gd, [c.unleashCost!.itemId], avatarIcon) : new Map<bigint, ImageRef>();
      images = { ...(avatars.get(c.opponent.avatarId) ? { avatar: avatars.get(c.opponent.avatarId)! } : {}), ...(c.unleashCost && icons.get(c.unleashCost.itemId) ? { costIcon: icons.get(c.unleashCost.itemId)! } : {}) };
      tree = view;
      bind();
      return [view];
    },
    bindSquad(view, picked) {
      squad = { units: [...picked.units], spells: [...picked.spells], leader: picked.leader };
      squadTree = view;
      // the friend's squad: the row shows while it has units
      if (opponent?.units.length && look) applySquadOpponent(view, opponent, loc, look, opponentIcons);
      else setActive(view.root.find(SQUAD_OPPONENT.row), false);
      bind();
    },
    listPicked(picked) {
      // the other side sees the squad after each pick from the lists (picks while one is out go in the next)
      squad = { units: [...picked.units], spells: [...picked.spells], leader: picked.leader };
      sendSquad();
    },
    tap(on, ctx) {
      const hits = on[0] ?? [];
      if (!tree || !hits.includes(tree.root.find(BRAWL_LOBBY.unleash))) return false;
      if (c.state !== "accepted" || c.unleashed) return true;
      // UNLEASH asks first; the squad then fights at its best (charged when the battle starts)
      unleashing = true;
      ctx.confirm(
        plainText(loc.t("CM_TUTORIAL_SOCIAL_PVP_STEP02_BODY")),
        loc.t("SOCIAL_PVP_BOLSTER"),
        () => {
          c.unleashed = true;
          bind();
          ctx.redraw();
          // the squad select shows the collection raised to its best, then the friend gets the squad
          void unleashedCollection(ctx)
            .catch((e: unknown) => console.warn("brawl unleash preview:", e))
            .finally(() => {
              unleashing = false;
              sendSquad();
            });
        },
        () => {
          unleashing = false;
        },
      );
      return true;
    },
    // the friend has not accepted yet: the battle waits for them
    battleRefusal: () => (c.state === "sent" ? loc.t("SOCIAL_PVP_ALERT_CHALLENGE_WAITING_TO_BE_ACCEPTED", c.opponent.username) : null),
    beforeStart: async () => c.state === "accepted",
    attach(ctx) {
      const s = (session = ctx.nav.session);
      slideIn(ctx); // a squad sent before the lobby opened
      // a challenge gone stale before its lobby opened: said, or its battle started at once
      const opening = lobbyOpening(c, calledOff(s.conn, c.id), now(), Number(gamedata?.single("constants").socialPvpMatchRpcTimeout ?? 0));
      if (opening === "rejected") {
        c.state = "invalid";
        bind();
        ctx.alert(loc.t("RPC_ERROR_SOCIAL_PVP_INVITE_REJECTED"), () => backToBrawls(ctx.nav));
      } else if (opening === "expired") {
        expired = started = true;
        ctx.alert(loc.t("RPC_ERROR_SOCIAL_PVP_INVITE_EXPIRED"), () => backToBrawls(ctx.nav));
      } else if (opening === "battle") {
        started = true;
        ctx.battle();
      }
      const stopPushes = s.conn.onPush((m) => {
        if (m.type === DynamicMessageType.SOCIAL_PVP_PLAYER_SQUAD_UPDATE_DYNAMIC_MESSAGE) {
          const update = fromBinary(SocialPvpSquadUpdateDynamicMessageSchema, m.payload);
          if (update.challengeId === c.id) showOpponent(s, update, ctx).catch((e: unknown) => console.warn("brawl opponent squad:", e));
          return;
        }
        if (m.type !== DynamicMessageType.SOCIAL_PVP_INVITE_STATUS_UPDATE_DYNAMIC_MESSAGE) return;
        const st = fromBinary(SocialPvpInviteStatusDynamicMessageSchema, m.payload);
        if (st.challengeId !== c.id) return;
        const was = c.state;
        const said = applyStatus(c, st.status, Number(st.battleStartExpiry));
        if (said) {
          ctx.refuse(loc.t(said, c.opponent.username));
          sendSquad(); // the friend's side gets the squad as it stands
        }
        bind();
        ctx.redraw();
        // rejected or cancelled: said in the OK dialog, which goes back to the brawl list
        if (c.state === "invalid" && was !== "invalid") ctx.alert(loc.t("RPC_ERROR_SOCIAL_PVP_INVITE_REJECTED"), () => backToBrawls(ctx.nav));
      });
      const ticker = window.setInterval(() => {
        bind();
        ctx.redraw();
        // the invite ran out before the friend answered: said in the OK dialog, which goes back to the brawl list
        if (c.state === "sent" && !expired && now() >= c.inviteExpiry) {
          expired = true;
          ctx.alert(loc.t("RPC_ERROR_SOCIAL_PVP_INVITE_EXPIRED"), () => backToBrawls(ctx.nav));
        }
        // the countdown to the battle ran out: it starts by itself (once), unless UNLEASH is being settled
        if (c.state === "accepted" && !started && !unleashing && now() >= c.battleExpiry) {
          started = true;
          ctx.battle();
        }
      }, 1000);
      return () => {
        stopPushes();
        clearInterval(ticker);
        delete window.__arcaneBrawlLobby;
      };
    },
  };
  return {
    restriction: 0,
    entryCost: null,
    save,
    request: (s) => create(SocialPvpMatchRequestSchema, { units: s.units, spells: s.spells, leaderUnit: s.leader, squadSave: save, challengeId: c.id, isBolsterApplied: c.unleashed }),
    send: async (_session, req, send) => {
      started = true;
      const got = await send.remoteBattleStart(req, "social_pvp_match", SocialPvpMatchResponseSchema);
      const outcome = matchOutcome(got.response.result, loc);
      if (outcome !== "found") throw outcome;
      battleId = got.response.battleId;
      const o = got.response.opponent;
      // the result views show the friend as the match names them
      matched = o ? create(PlayerProfileSimpleSchema, { id: o.id, username: o.username, level: o.level, avatarId: o.avatarId }) : c.opponent;
      return {
        response: {
          bootstrapBytes: got.response.bootstrapBytes,
          playerId: got.response.playerBattleId,
          ...(got.response.inventoryDelta ? { inventoryDelta: got.response.inventoryDelta } : {}),
          ...(got.response.opponent ? { opponent: got.response.opponent } : {}),
          versus: { match: "pvp" },
        },
        ticket: got.ticket,
      };
    },
    back: 2,
    mode: pvpMode(
      () => battleId,
      (session, end) => brawlResult(session, end, matched),
    ),
    extras,
  };
}
