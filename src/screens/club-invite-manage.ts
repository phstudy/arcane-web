// A club's join requests (ui_view_clubinvitemanagementpopupview), opened by the lobby's INVITES button for the club's
// officers: one row per player who asked to join (their avatar, name, level and VIP background), APPROVE
// (approve_invite_to_club: they join) and REJECT (reject_invite_to_club); the empty label when nobody asked. After an
// answer the club is read again and the rows follow it; a refused answer says why in the OK dialog. The close button
// and the scrim close it. Paths start below the view's root and were read from the v29 prefab.
import { create } from "@bufbuild/protobuf";
import type { Loc } from "../content/loc";
import { ApproveClubInviteRequestSchema, ApproveClubInviteResponseSchema, RejectClubInviteRequestSchema, RejectClubInviteResponseSchema, ResponseCode, type Club, type ClubInvite } from "../gen/serverproto_pb";
import type { RpcFailed } from "../net/connection";
import { rpcErrorKey } from "../net/rpc-error-keys";
import { LIGHT_SCRIM_AT_ONCE, sendOnce, type RequestOwner } from "../server-requests";
import { tappedOutside } from "../ui/hit";
import { setActive, setText, textOf, type ImageRef, type UiNode, type UiTree } from "../ui/tree";
import { showTexture } from "./bind";

export const INVITE_MANAGE_VIEW = "ui_view_clubinvitemanagementpopupview";
const P = "Overlay Canvas/Popup";
export const MANAGE = {
  scrim: "Overlay Canvas/Scrim",
  window: P,
  close: `${P}/Close Button`,
  content: `${P}/Invites Scroll View Canvas/Scroll View/Viewport/Content`,
  row: "Invite list item",
  empty: `${P}/Invites Scroll View Canvas/Empty label`,
} as const;
/** below each row */
export const MANAGE_ROW = {
  avatar: "PlayerAvatar (1)/Avatar",
  name: "Player name",
  level: "Level Label",
  vip: "BG (1)",
  approve: "Approve button",
  reject: "Reject button",
} as const;

/** The club's join requests: the invites a player sent for themself (an officer's invitation is not one). */
export const joinRequests = (club: Club): ClubInvite[] => club.invites.filter((i) => i.playerId !== "" && i.senderId === i.playerId);

/** the row template, kept aside on first use */
const templates = new WeakMap<UiTree, UiNode>();
function templateOf(view: UiTree): UiNode {
  let t = templates.get(view);
  if (!t) {
    t = view.root.find(MANAGE.content).find(MANAGE.row).clone();
    templates.set(view, t);
  }
  return t;
}

/** Fills the popup with the join requests (avatars by avatar item id). */
export function applyJoinRequests(view: UiTree, requests: readonly ClubInvite[], avatars: ReadonlyMap<bigint, ImageRef>): void {
  const template = templateOf(view);
  view.root.find(MANAGE.content).children = requests.map((r) => {
    const row = template.clone();
    setActive(row, true);
    setText(row.find(MANAGE_ROW.name), r.playerUsername);
    setText(row.find(MANAGE_ROW.level), String(r.playerLevel));
    setActive(row.find(MANAGE_ROW.vip), r.showPlayerVipProfileBg);
    showTexture(row.find(MANAGE_ROW.avatar), avatars.get(r.playerAvatarId));
    return row;
  });
  setActive(view.root.find(MANAGE.empty), requests.length === 0);
}

/** What a tap on the popup does. */
export type ManageTap = { kind: "close" } | { kind: "approve" | "reject"; row: number } | null;

export function manageTap(view: UiTree, on: readonly UiNode[]): ManageTap {
  const root = view.root;
  if (on.includes(root.find(MANAGE.close)) || tappedOutside(on, root.find(MANAGE.scrim), root.find(MANAGE.window))) return { kind: "close" };
  const rows = root.find(MANAGE.content).children;
  for (let i = 0; i < rows.length; i++) {
    if (on.includes(rows[i]!.find(MANAGE_ROW.approve))) return { kind: "approve", row: i };
    if (on.includes(rows[i]!.find(MANAGE_ROW.reject))) return { kind: "reject", row: i };
  }
  return null;
}

/** Approves or rejects a join request (one answer at a time): "busy" while one is out. */
export async function answerJoinRequest(owner: RequestOwner, request: ClubInvite, approve: boolean): Promise<"done" | "busy"> {
  const got = await sendOnce(owner, "club join request", LIGHT_SCRIM_AT_ONCE, async (send) => {
    const ids = { clubId: request.clubId, playerId: request.playerId };
    if (approve) await send.call("approve_invite_to_club", create(ApproveClubInviteRequestSchema, ids), ApproveClubInviteResponseSchema);
    else await send.call("reject_invite_to_club", create(RejectClubInviteRequestSchema, ids), RejectClubInviteResponseSchema);
    return "done" as const;
  });
  return got;
}

/** the OK dialog's text of a refused answer: the answer's failure text with the response code's own */
export function answerRefusedText(e: RpcFailed, approve: boolean, loc: Pick<Loc, "t">): string {
  const key = e.code in ResponseCode ? rpcErrorKey(e.code) : "";
  const why = key ? loc.t(key) : loc.t("RPC_ERROR_CODE_FORMAT", e.code);
  return loc.t(approve ? "CLUB_INVITE_REQUEST_APPROVE_FAILED_ERROR" : "CLUB_INVITE_REQUEST_REJECT_FAILED_ERROR", why);
}

/** what the popup shows (tests and the end-to-end hook) */
export const manageTexts = (view: UiTree) => ({
  rows: view.root.find(MANAGE.content).children.map((r) => ({ name: textOf(r.find(MANAGE_ROW.name)), level: textOf(r.find(MANAGE_ROW.level)) })),
  empty: view.root.find(MANAGE.empty).active,
});
