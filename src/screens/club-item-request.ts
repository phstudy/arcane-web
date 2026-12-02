// Asking the club for an item (request_club_item), from a gear crafting ingredient's REQUEST button. The button shows
// on the picked ingredient while the clubs feature is unlocked and the item can be donated; while the player's next
// request is not due its timer shows the time left, else its icon. A tap: not in a club, the dialog warning that
// requests need a club (its button opens the club list); a request not due yet opens the club's requests (where the
// last one waits); else the request goes out (one at a time), the player keeps its new due time (the club's requests
// are asked for again when they next show), the button shows its timer, and a refused request says why in the OK
// dialog.
import { create } from "@bufbuild/protobuf";
import type { Loc } from "../content/loc";
import { RequestClubItemRequestSchema, RequestClubItemResponseSchema, ResponseCode, type Player, type RequestClubItemResponse } from "../gen/serverproto_pb";
import { RpcFailed } from "../net/connection";
import { rpcErrorKey } from "../net/rpc-error-keys";
import { LIGHT_SCRIM, sendOnce, type RequestOwner } from "../server-requests";
import { formatTimeLeft } from "../ui/time-format";
import { setActive, setText, type UiNode } from "../ui/tree";

/** below a crafting ingredient */
export const ITEM_REQUEST = {
  button: "Request Button",
  icon: "Request Button/Image",
  timer: "Request Button/Timer Label",
  find: "Find Button",
} as const;

/** the dialog of a request without a club */
export const NO_CLUB = { text: "UNIT_GEAR_VIEW_DONATION_WARNING", button: "UNIT_GEAR_VIEW_DONATION_WARNING_BUTTON" } as const;

/** What the picked ingredient's REQUEST shows. */
export interface RequestLook {
  shown: boolean;
  /** seconds until the next request is due (0: due now: the icon shows instead) */
  wait: number;
}

/** The REQUEST button of a picked ingredient: requests unlocked (the clubs feature) and a donatable item. */
export function requestLook(clubsUnlocked: boolean, canBeDonated: boolean, player: Pick<Player, "nextClubItemRequestTimestamp">, now: number): RequestLook {
  return { shown: clubsUnlocked && canBeDonated, wait: Math.max(0, Number(player.nextClubItemRequestTimestamp) - now) };
}

/** Binds an ingredient's FIND and REQUEST (both only on the picked ingredient). */
export function bindRequest(item: UiNode, picked: boolean, look: RequestLook, loc: Pick<Loc, "t">): void {
  setActive(item.find(ITEM_REQUEST.find), picked);
  const shown = picked && look.shown;
  setActive(item.find(ITEM_REQUEST.button), shown);
  if (!shown) return;
  setActive(item.find(ITEM_REQUEST.timer), look.wait > 0);
  setActive(item.find(ITEM_REQUEST.icon), look.wait <= 0);
  if (look.wait > 0) setText(item.find(ITEM_REQUEST.timer), formatTimeLeft(look.wait, loc));
}

/** What a REQUEST tap does. */
export type RequestTap = "noClub" | "requests" | "request";

export function requestTap(player: Pick<Player, "clubId" | "nextClubItemRequestTimestamp">, now: number): RequestTap {
  if (!player.clubId) return "noClub";
  return Number(player.nextClubItemRequestTimestamp) >= now ? "requests" : "request";
}

/** The player after a request: its new due time. */
export function afterRequest(player: Player, res: RequestClubItemResponse): Player {
  return { ...player, nextClubItemRequestTimestamp: res.nextClubItemRequestTimestamp };
}

/** the refusal's text: the response code's own, else its number */
export function refusedText(e: RpcFailed, loc: Pick<Loc, "t">): string {
  const key = e.code in ResponseCode ? rpcErrorKey(e.code) : "";
  const why = key ? loc.t(key) : loc.t("RPC_ERROR_CODE_FORMAT", e.code);
  return loc.t("CLUB_REQUEST_ITEM_FAILED_ERROR", why);
}

/** what the request flow needs of its screen */
export interface RequestHost {
  readonly owner: RequestOwner;
  readonly loc: Pick<Loc, "t">;
  player(): Promise<Player>;
  now(): number;
  /** the dialog: its text and button; `then` on the button */
  ask(text: string, button: string, then: () => void): void;
  /** the OK dialog */
  alert(text: string): void;
  openClubs(): void;
  openRequests(): void;
  /** the player changed (the screen binds again) */
  changed(player: Player): Promise<void>;
}

/** A REQUEST tap for `itemId`. */
export async function pressRequest(host: RequestHost, itemId: number): Promise<void> {
  const player = await host.player();
  const did = requestTap(player, host.now());
  if (did === "noClub") return host.ask(host.loc.t(NO_CLUB.text), host.loc.t(NO_CLUB.button), () => host.openClubs());
  if (did === "requests") return host.openRequests();
  try {
    const res = await sendOnce(host.owner, "request club item", LIGHT_SCRIM, (send) => send.call("request_club_item", create(RequestClubItemRequestSchema, { itemId: BigInt(itemId) }), RequestClubItemResponseSchema));
    if (res === "busy") return;
    await host.changed(afterRequest(await host.player(), res));
  } catch (e) {
    if (e instanceof RpcFailed) return host.alert(refusedText(e, host.loc));
    throw e;
  }
}
