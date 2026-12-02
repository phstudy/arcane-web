// The club support button (a ClubSupportRequestButton prefab: Request and Claim buttons, a timer) of the screens that
// let the player ask the club for something once a day: energy on a campaign map, a campaign battle's attempts, an
// event's attempt, a shipment refresh, an attempt of the king of the hill. What it shows follows the player's support
// request of its type today: none (REQUEST, or REQUEST ALL with VIP), asked (REQUEST SENT, the time it expires in),
// answered (CLAIM, pressable), claimed (CLAIMED, greyed, the time until a new one). A tap asks the club, or claims the
// answered request through the screen's own refresh (the screen's claim), or says why it does neither; without a club
// it offers to join one.
import { create } from "@bufbuild/protobuf";
import type { Gamedata } from "../content/gamedata";
import { featureId, featureUnlocked, lockedMessageKey } from "../content/lockable-features";
import type { Loc } from "../content/loc";
import {
  ClubSupportRequestState,
  ClubSupportRequestType,
  GetPlayerClubSupportStatusRequestSchema,
  GetPlayerClubSupportStatusResponseSchema,
  RequestClubSupportRequestSchema,
  RequestClubSupportResponseSchema,
  type ClubSupportRequest,
  type Player,
} from "../gen/serverproto_pb";
import { LIGHT_SCRIM, read, sendOnce, type RequestOwner, type RequestScrim } from "../server-requests";
import { formatTimeLeft } from "../ui/time-format";
import { setActive, setText, type UiNode } from "../ui/tree";
import { setInteractable } from "./button-state";
import { serverNow } from "../net/server-clock";

/** below a ClubSupportRequestButton */
export const SUPPORT_BUTTON = {
  request: "Request Button",
  requestText: "Request Button/Text",
  claim: "Claim Button",
  claimText: "Claim Button/Text",
  timer: "Timer Container",
  timerPrefix: "Timer Container/Timer Prefix",
  timerText: "Timer Container/Timer",
} as const;

/** the type's REQUEST and CLAIM text keys (the energy types are claimed by mail: no claim text) */
const TYPE_KEYS: Partial<Record<ClubSupportRequestType, { request: string; claim?: string }>> = {
  [ClubSupportRequestType.CLUB_SUPPORT_REQUEST_PVE_ENERGY]: { request: "CLUB_SUPPORT_REQUEST_BTN_PVE_ENERGY_REQUEST" },
  [ClubSupportRequestType.CLUB_SUPPORT_REQUEST_GRAND_ENERGY]: { request: "CLUB_SUPPORT_REQUEST_BTN_GRAND_ENERGY_REQUEST" },
  [ClubSupportRequestType.CLUB_SUPPORT_REQUEST_CAMPAIGN_ATTEMPT_LIMIT]: { request: "CLUB_SUPPORT_REQUEST_BTN_CAMPAIGN_ATTEMPT_LIMIT_REQUEST", claim: "CLUB_SUPPORT_REQUEST_BTN_CAMPAIGN_ATTEMPT_LIMIT_CLAIM" },
  [ClubSupportRequestType.CLUB_SUPPORT_REQUEST_SCHEDULED_EVENT_ATTEMPT]: { request: "CLUB_SUPPORT_REQUEST_BTN_SCHEDULED_EVENT_ATTEMPT_REQUEST", claim: "CLUB_SUPPORT_REQUEST_BTN_SCHEDULED_EVENT_ATTEMPT_CLAIM" },
  [ClubSupportRequestType.CLUB_SUPPORT_REQUEST_SHIPMENT_REFRESH]: { request: "CLUB_SUPPORT_REQUEST_BTN_SHIPMENT_REFRESH_REQUEST", claim: "CLUB_SUPPORT_REQUEST_BTN_SHIPMENT_REFRESH_CLAIM" },
  [ClubSupportRequestType.CLUB_SUPPORT_REQUEST_KOTH_ATTEMPT]: { request: "CLUB_SUPPORT_REQUEST_BTN_KOTH_ATTEMPT_REQUEST", claim: "CLUB_SUPPORT_REQUEST_BTN_KOTH_ATTEMPT_CLAIM" },
};

/** The energy type a campaign's club support text key names (campaign-data's campaignSupportRequest), if any. */
export function energySupportType(requestKey: string): ClubSupportRequestType {
  if (requestKey === TYPE_KEYS[ClubSupportRequestType.CLUB_SUPPORT_REQUEST_GRAND_ENERGY]!.request) return ClubSupportRequestType.CLUB_SUPPORT_REQUEST_GRAND_ENERGY;
  return ClubSupportRequestType.CLUB_SUPPORT_REQUEST_PVE_ENERGY;
}

/** What the button shows. */
export interface SupportLook {
  /** the REQUEST button is shown (else the CLAIM button) */
  request: boolean;
  /** the text key both buttons carry */
  text: string;
  /** the CLAIM button can be pressed (an answered request) */
  claimable: boolean;
  /** the timer: its prefix key and the server time it counts down to; null: hidden */
  timer: { prefix: string; until: number } | null;
}

/** The button's look for the player's request of `type` today (null: none asked). */
export function supportLook(type: ClubSupportRequestType, request: ClubSupportRequest | null, vip: boolean): SupportLook {
  const keys = TYPE_KEYS[type] ?? { request: "" };
  if (!request) return { request: true, text: vip ? "CLUB_SUPPORT_REQUEST_ALL" : keys.request, claimable: false, timer: null };
  const state = request.state;
  const text =
    state === ClubSupportRequestState.UNFULFILLED ? "CLUB_SUPPORT_REQUEST_BTN_REQUEST_SENT" : state === ClubSupportRequestState.CLAIMED_a955 ? "CLUB_SUPPORT_REQUEST_BTN_CLAIMED" : (keys.claim ?? "");
  return {
    request: state === ClubSupportRequestState.UNFULFILLED,
    text,
    claimable: state === ClubSupportRequestState.FULFILLED,
    timer: { prefix: state === ClubSupportRequestState.CLAIMED_a955 ? "CLUB_SUPPORT_TIMER_PREFIX_AVAILABLE_IN" : "CLUB_SUPPORT_TIMER_PREFIX_EXPIRES_IN", until: Number(request.expiryTimestamp) },
  };
}

/** Binds a ClubSupportRequestButton (`root`) to a look at server time `now`. */
export function applySupportButton(root: UiNode, look: SupportLook, loc: Pick<Loc, "t">, now: number): void {
  const text = loc.t(look.text);
  setText(root.find(SUPPORT_BUTTON.requestText), text);
  setText(root.find(SUPPORT_BUTTON.claimText), text);
  setActive(root.find(SUPPORT_BUTTON.request), look.request);
  setActive(root.find(SUPPORT_BUTTON.claim), !look.request);
  setInteractable(root.find(SUPPORT_BUTTON.claim), look.claimable);
  const shown = !!look.timer && look.timer.until > now;
  setActive(root.find(SUPPORT_BUTTON.timerPrefix), shown);
  setActive(root.find(SUPPORT_BUTTON.timerText), shown);
  if (shown) {
    setText(root.find(SUPPORT_BUTTON.timerPrefix), loc.t(look.timer!.prefix));
    setText(root.find(SUPPORT_BUTTON.timerText), formatTimeLeft(look.timer!.until - now, loc));
  }
}

/** Whether a tap at `on` (hits) lands on the button's Request or Claim button. */
export function supportButtonHit(root: UiNode, on: readonly UiNode[]): boolean {
  return [SUPPORT_BUTTON.request, SUPPORT_BUTTON.claim].some((p) => {
    const b = root.find(p);
    return b.active && on.includes(b);
  });
}

/** what a tap on the button does */
export type SupportTap =
  /** the player is in no club: the dialog offering to join one (or the clubs feature's locked message) */
  | { kind: "join" }
  /** nothing asked today: ask the club */
  | { kind: "request" }
  /** the alert (default look) says why nothing happens */
  | { kind: "refuse"; key: "CLUB_SUPPORT_BUTTON_ALERT_UNFULFILLED" | "CLUB_SUPPORT_BUTTON_ALERT_CLAIMED" }
  /** an answered request: the screen claims it (its free refresh) */
  | { kind: "claim" }
  /** an answered energy request (delivered by mail): nothing */
  | { kind: "none" };

export function supportTap(player: Pick<Player, "clubId">, type: ClubSupportRequestType, request: ClubSupportRequest | null): SupportTap {
  if (!player.clubId) return { kind: "join" };
  if (!request) return { kind: "request" };
  if (request.state === ClubSupportRequestState.UNFULFILLED) return { kind: "refuse", key: "CLUB_SUPPORT_BUTTON_ALERT_UNFULFILLED" };
  if (request.state === ClubSupportRequestState.CLAIMED_a955) return { kind: "refuse", key: "CLUB_SUPPORT_BUTTON_ALERT_CLAIMED" };
  return TYPE_KEYS[type]?.claim ? { kind: "claim" } : { kind: "none" };
}

/** The player's support request of `type` today (null: none, or not in a club). */
export async function supportStatus(owner: object, player: Pick<Player, "clubId">, type: ClubSupportRequestType, scrim: RequestScrim): Promise<ClubSupportRequest | null> {
  if (!player.clubId) return null;
  const res = await read(owner, "get_player_club_support_status", create(GetPlayerClubSupportStatusRequestSchema, { supportRequestType: type }), GetPlayerClubSupportStatusResponseSchema, scrim);
  return res.supportRequest ?? null;
}

/** Asks the club (once however often tapped): the request made, or "busy" while one is out. */
export async function requestSupport(owner: RequestOwner, type: ClubSupportRequestType, scrim: RequestScrim): Promise<ClubSupportRequest | null | "busy"> {
  return sendOnce(owner, `club support ${type}`, scrim, async (send) => {
    const res = await send.call("request_club_support", create(RequestClubSupportRequestSchema, { supportRequestType: type }), RequestClubSupportResponseSchema);
    return res.supportRequest ?? null;
  });
}

/** the join-a-club dialog's texts */
export const JOIN_A_CLUB = { text: "CLUB_SUPPORT_JOIN_A_CLUB_PROMPT", button: "CLUB_SUPPORT_JOIN_A_CLUB_PROMPT_BUTTON" } as const;

/** what pressing the button needs of its screen */
export interface SupportHost {
  readonly owner: RequestOwner;
  readonly loc: Pick<Loc, "t">;
  player(): Promise<Player>;
  /** the clubs feature's locked message, when it is locked (null: open) */
  clubsLocked(): Promise<string | null>;
  /** the alert with the default look */
  refuse(text: string): void;
  /** the dialog offering to join a club: its text and button, then the clubs screen on the button */
  offerClubs(text: string, button: string): void;
  /** the screen's own free refresh (its RPC with use_free_club_support), applied to the screen */
  claim(): Promise<void>;
  /** the request is now this: bind the button again */
  changed(request: ClubSupportRequest | null): void;
  log(e: unknown): void;
}

/** A tap on the button of `type` while the player's request is `request`. */
export async function pressSupport(host: SupportHost, type: ClubSupportRequestType, request: ClubSupportRequest | null): Promise<void> {
  const did = supportTap(await host.player(), type, request);
  if (did.kind === "join") {
    const locked = await host.clubsLocked();
    if (locked) return host.refuse(locked);
    return host.offerClubs(host.loc.t(JOIN_A_CLUB.text), host.loc.t(JOIN_A_CLUB.button));
  }
  if (did.kind === "refuse") return host.refuse(host.loc.t(did.key));
  if (did.kind === "request") {
    const made = await requestSupport(host.owner, type, LIGHT_SCRIM);
    if (made !== "busy") host.changed(made);
    return;
  }
  if (did.kind === "claim" && request) {
    await host.claim();
    host.changed({ ...request, state: ClubSupportRequestState.CLAIMED_a955 });
  }
}

/** the session parts the widget uses */
export type SupportSession = RequestOwner & {
  readonly loc: Pick<Loc, "t">;
  player(): Promise<Player>;
  gamedata(...tables: string[]): Promise<Gamedata>;
};

/** what the widget needs of its screen */
export interface SupportScreen {
  invalidate(): void;
  refuse(text: string): void;
  offerClubs(text: string, button: string): void;
  /** the screen's free refresh for an answered request, through the button at `index` of the widget's buttons (none: the type is claimed by mail) */
  claim?: (index: number) => Promise<void>;
  log(e: unknown): void;
}

/**
 * The club support button(s) of one type on a screen (several when a list shows one per row, as item find's battles
 * do: one request of the type for all of them): loads the player's request of its type, binds the buttons (again each
 * second while the timer shows) and takes the taps on them.
 */
export class SupportWidget {
  request: ClubSupportRequest | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly session: SupportSession,
    readonly type: ClubSupportRequestType,
    /** the ClubSupportRequestButton node(s) now (null or none: not shown) */
    private readonly root: () => UiNode | readonly UiNode[] | null,
    private readonly screen: SupportScreen,
    private readonly now: () => number = serverNow,
  ) {}

  /** asks the server for the player's request today, then binds */
  async load(): Promise<void> {
    this.request = await supportStatus(this.session, await this.session.player(), this.type, null);
    await this.bind();
  }

  /** the buttons now */
  private roots(): readonly UiNode[] {
    const r = this.root();
    return r === null ? [] : Array.isArray(r) ? (r as readonly UiNode[]) : [r as UiNode];
  }
  async bind(): Promise<void> {
    const roots = this.roots();
    if (!roots.length) return;
    const look = supportLook(this.type, this.request, Number((await this.session.player()).vipExpireTimestamp) > this.now());
    for (const root of roots) applySupportButton(root, look, this.session.loc, this.now());
    this.screen.invalidate();
    const ticking = !!look.timer && look.timer.until > this.now();
    if (ticking && !this.timer) this.timer = setInterval(() => void this.bind(), 1000);
    if (!ticking) this.stop();
  }

  /** a tap on the screen: true when it was on the button (the press goes on) */
  tap(on: readonly UiNode[]): boolean {
    const index = this.roots().findIndex((root) => root.active && supportButtonHit(root, on));
    if (index < 0) return false;
    const s = this.session;
    void pressSupport(
      {
        owner: s,
        loc: s.loc,
        player: () => s.player(),
        clubsLocked: async () => {
          const [player, gd] = await Promise.all([s.player(), s.gamedata("lockableFeatures")]);
          return featureUnlocked(player, featureId("CLUBS")) ? null : s.loc.t(lockedMessageKey(gd, player, "CLUBS"));
        },
        refuse: (t) => this.screen.refuse(t),
        offerClubs: (t, b) => this.screen.offerClubs(t, b),
        claim: () => this.screen.claim?.(index) ?? Promise.resolve(),
        changed: (r) => {
          this.request = r;
          void this.bind();
        },
        log: (e) => this.screen.log(e),
      },
      this.type,
      this.request,
    ).catch((e: unknown) => this.screen.log(e));
    return true;
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
