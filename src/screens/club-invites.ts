// The social section's INVITES tab (without a club), on ui_view_clubinviteslistview: the club invites the server holds
// for the player (get_club_invites): one row per invite, the club's name and avatar; the player's own join requests
// offer the club's lobby and CANCEL, an invite from a club its popup (VIEW INVITE: ui_view_clubinvitepopupview, who
// invited the player to which club and when; ACCEPT joins the club and opens its lobby, DECLINE turns it down and the
// row goes, VIEW CLUB the club's lobby, VIEW PLAYER the inviter's profile; the close button or the scrim closes it).
// No invite: the empty label.
import { refuse } from "./refusal";
import { create } from "@bufbuild/protobuf";
import { followHeader } from "./header-energy";
import type { Screen, Session } from "../app";
import { GetClubInvitesRequestSchema, GetClubInvitesResponseSchema, type ClubInvite, type Player } from "../gen/serverproto_pb";
import { VerticalScroll } from "../ui/scroll";
import { setActive, setText, textOf, type ImageRef, type UiTree } from "../ui/tree";
import { locateAvatars } from "./avatar";
import { hide, listItemIn, showTexture, type Hidden } from "./bind";
import { cancelJoinRequest } from "./club-actions";
import { CLUB_TABLES } from "./club-list";
import { clubConstants, joinLockedFor, type ClubConstants } from "./clubs-data";
import { formatTimeLeft } from "../ui/time-format";
import { clubHubScreen } from "./club-hub";
import type { Nav } from "./nav";
import { loadSocialFrame, tapSocialFrame } from "./social";
import { fetchMissingImages } from "./view-parts";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";
import { LIGHT_SCRIM_AT_ONCE, NO_SCRIM, read, sendOnce } from "../server-requests";
import { tappedOutside } from "../ui/hit";
import type { Loc } from "../content/loc";
import type { UiNode } from "../ui/tree";
import { profileScreen } from "./profile";
import { ApproveClubInviteRequestSchema, ApproveClubInviteResponseSchema, RejectClubInviteRequestSchema, RejectClubInviteResponseSchema } from "../gen/serverproto_pb";
import { serverNow } from "../net/server-clock";

declare global {
  interface Window {
    /** what the club invites show, on pages opened with ?e2e (read by the end-to-end test) */
    __arcaneClubInvites?: { clubs: string[]; empty: boolean; popup: string | null };
  }
}

export const INVITES_VIEW = "ui_view_clubinviteslistview";
const O = "Overlay Canvas";
export const INVITES = {
  list: `${O}/Scroll View Canvas/Scroll View`,
  viewport: `${O}/Scroll View Canvas/Scroll View/Viewport`,
  content: `${O}/Scroll View Canvas/Scroll View/Viewport/Content`,
  empty: `${O}/Nothing found label`,
} as const;
export const INVITE_ROW = {
  name: "Name",
  avatar: "Icon/Image",
  outgoing: "Outgoing buttons",
  view: "Outgoing buttons/View club button",
  cancel: "Outgoing buttons/Cancel button",
  incoming: "Incoming buttons",
  viewInvite: "Incoming buttons/View invite button",
} as const;
const ROW_HIDDEN: readonly Hidden[] = [
  { path: "Image", why: "inactive in the prefab" },
  { path: "Level", why: "inactive in the prefab" },
];

/** Fills the invites list: the player's own requests (sent by the player) with lobby / cancel, others with view. */
export function applyInvitesBindings(view: UiTree, invites: readonly ClubInvite[], playerId: string, avatars: ReadonlyMap<bigint, ImageRef>): void {
  const root = view.root;
  const proto = listItemIn(view, INVITES.list);
  root.find(INVITES.content).children = invites.map((inv) => {
    const row = proto.clone();
    setActive(row, true);
    hide(row, ROW_HIDDEN);
    setText(row.find(INVITE_ROW.name), inv.clubName);
    showTexture(row.find(INVITE_ROW.avatar), avatars.get(inv.clubAvatarId));
    const mine = inv.senderId === playerId || inv.senderId === "";
    setActive(row.find(INVITE_ROW.outgoing), mine);
    setActive(row.find(INVITE_ROW.incoming), !mine);
    return row;
  });
  setActive(root.find(INVITES.empty), invites.length === 0);
}

export const INVITE_POPUP_VIEW = "ui_view_clubinvitepopupview";
const IP = `${O}/Popup`;
export const INVITE_POPUP = {
  scrim: `${O}/Scrim`,
  close: `${O}/other bg/Close Button`,
  window: IP,
  body: `${IP}/Body Label`,
  received: `${IP}/Received Label/Received Date Label`,
  expiry: `${IP}/Expiry Countdown Label`,
  accept: `${IP}/Accept button`,
  decline: `${IP}/Decline button`,
  viewClub: `${IP}/View club button`,
  viewPlayer: `${IP}/View player button`,
} as const;

/** Fills the invite popup: who invited the player to which club, the day it came (the device's date format). */
export function applyInvitePopup(view: UiTree, inv: ClubInvite, loc: Pick<Loc, "t">, dateOf: (seconds: number) => string): void {
  const root = view.root;
  setText(root.find(INVITE_POPUP.body), loc.t("CLUB_INVITE_POPUP_TEXT", inv.clubName, inv.senderUsername));
  setText(root.find(INVITE_POPUP.received), dateOf(Number(inv.timestamp)));
  // its expiry countdown is not bound by the popup (no invite has an expiry in this version)
  setActive(root.find(INVITE_POPUP.expiry), false);
}

/** What a tap on the popup does. */
export function invitePopupTap(view: UiTree, on: readonly UiNode[]): "close" | "accept" | "decline" | "club" | "player" | null {
  const root = view.root;
  const hit = (p: string) => on.includes(root.find(p));
  if (hit(INVITE_POPUP.accept)) return "accept";
  if (hit(INVITE_POPUP.decline)) return "decline";
  if (hit(INVITE_POPUP.viewClub)) return "club";
  if (hit(INVITE_POPUP.viewPlayer)) return "player";
  if (hit(INVITE_POPUP.close) || tappedOutside(on, root.find(INVITE_POPUP.scrim), root.find(INVITE_POPUP.window), root.find(`${O}/other bg`))) return "close";
  return null;
}

export interface ClubInvitesScene extends Scene {
  trees: [social: UiTree, invites: UiTree, hud: UiTree, popup: UiTree];
  player: Player;
  invites: ClubInvite[];
  avatars: Map<bigint, ImageRef>;
  k: ClubConstants;
}

async function loadForSession(session: Session): Promise<ClubInvitesScene> {
  const [frame, gd, invitesTree, res, popup] = await Promise.all([
    loadSocialFrame(session, "invites", "social"),
    session.gamedata(...CLUB_TABLES),
    session.assets.prefab(INVITES_VIEW),
    read(session, "get_club_invites", create(GetClubInvitesRequestSchema, {}), GetClubInvitesResponseSchema, NO_SCRIM),
    session.assets.prefab(INVITE_POPUP_VIEW),
  ]);
  setActive(popup.root, false);
  const avatars = await locateAvatars(session.assets, gd, res.invites.map((i) => i.clubAvatarId));
  applyInvitesBindings(invitesTree, res.invites, frame.player.id, avatars);
  const trees: ClubInvitesScene["trees"] = [frame.social, invitesTree, frame.hud, popup];
  return { trees, images: await sceneImages(session.assets, trees), player: frame.player, invites: res.invites, avatars, k: clubConstants(gd) };
}

export function clubInvitesScreen(nav: Nav, options: { load?: (session: Session) => Promise<ClubInvitesScene>; now?: () => number } = {}): Screen {
  const session = nav.session;
  const now = options.now ?? serverNow;
  const view = new ViewCanvas<ClubInvitesScene>("club-invites", "club invites");
  const stopHud = followHeader(nav, view);
  let scroll: VerticalScroll | undefined;
  let disposed = false;
  /** the invite whose popup is open */
  let shownInvite: ClubInvite | null = null;
  /** ACCEPT (the club joined) or DECLINE (null), once */
  const answerInvite = (inv: ClubInvite, accept: boolean) =>
    sendOnce(session, "club invite", LIGHT_SCRIM_AT_ONCE, async (send) => {
      const ids = { clubId: inv.clubId, playerId: inv.playerId };
      if (!accept) {
        await send.call("reject_invite_to_club", create(RejectClubInviteRequestSchema, ids), RejectClubInviteResponseSchema);
        return null;
      }
      const res = await send.call("approve_invite_to_club", create(ApproveClubInviteRequestSchema, ids), ApproveClubInviteResponseSchema);
      await session.applyPlayer({ whole: { ...(await session.player()), clubId: res.club?.id ?? inv.clubId } });
      return res.club ?? null;
    });
  const say = (text: string) => {
    if (text) refuse(nav.session.assets, view, text, "default");
  };
  const redraw = () => {
    view.draw();
    const scene = view.scene;
    if (scene && exposeForTests()) {
      const root = scene.trees[1].root;
      const p = scene.trees[3].root;
      window.__arcaneClubInvites = {
        clubs: root.find(INVITES.content).children.map((r) => textOf(r.find(INVITE_ROW.name))),
        empty: root.find(INVITES.empty).active,
        popup: p.active ? textOf(p.find(INVITE_POPUP.body)) : null,
      };
    }
  };
  view.afterDraw = (laid) => scroll?.measure(laid[1]!);
  view.run(() => (options.load ?? loadForSession)(session), "the club invites", (e) => nav.log(e), (scene) => {
    const r = scene.trees[1].root;
    scroll = new VerticalScroll(r.find(INVITES.viewport), r.find(INVITES.content));
    redraw();
  });
  view.onPointer({
    drag: (dy) => scroll?.byPixels(-dy) && view.invalidate(),
    wheel: (dy) => scroll?.byPixels(dy) && view.invalidate(),
    tap(x, y) {
      const scene = view.scene;
      if (!scene) return;
      const [social, invites, hud, popup] = scene.trees;
      if (popup.root.active && shownInvite) {
        const inv = shownInvite;
        const what = invitePopupTap(popup, view.hitsIn(3, x, y));
        if (what === null) return;
        const close = () => {
          setActive(popup.root, false);
          shownInvite = null;
          redraw();
        };
        if (what === "close") return close();
        if (what === "club") return nav.push((n) => clubHubScreen(n, inv.clubId));
        if (what === "player") return nav.push((n) => profileScreen(n, { id: inv.senderId }));
        // accepting an invite of the player's own: not while a join lock holds (the server is not asked)
        const lock = what === "accept" && inv.playerId === scene.player.id ? joinLockedFor(scene.player, scene.k, now()) : 0;
        if (lock > 0) return say(session.loc.t("CLUB_JOIN_FAILED_JOINING_LOCKED", formatTimeLeft(lock, session.loc)));
        void answerInvite(inv, what === "accept")
          .then((club) => {
            if (club === "busy" || disposed) return;
            close();
            if (club) return nav.replace((n) => clubHubScreen(n, club.id));
            scene.invites = scene.invites.filter((x) => x !== inv);
            applyInvitesBindings(invites, scene.invites, scene.player.id, scene.avatars);
            return fetchMissingImages(session.assets, scene, [invites]).then(redraw);
          })
          .catch((e: unknown) => {
            nav.log(e);
          });
        return;
      }
      if (tapSocialFrame(nav, { social, hud, player: scene.player }, "invites", view.hitsIn(0, x, y), view.hitsIn(2, x, y))) return;
      const on = view.hitsIn(1, x, y);
      const rows = invites.root.find(INVITES.content).children;
      const i = rows.findIndex((r) => on.includes(r));
      const inv = scene.invites[i];
      const row = rows[i];
      if (!inv || !row) return;
      if (on.includes(row.find(INVITE_ROW.cancel))) {
        void cancelJoinRequest(session, inv.clubId)
          .then((got) => {
            if (got === "busy" || disposed) return;
            scene.invites = scene.invites.filter((x) => x !== inv);
            applyInvitesBindings(invites, scene.invites, scene.player.id, scene.avatars);
            return fetchMissingImages(session.assets, scene, [invites]).then(redraw);
          })
          .catch((e: unknown) => {
            nav.log(e);
          });
        return;
      }
      if (on.includes(row.find(INVITE_ROW.viewInvite)) && row.find(INVITE_ROW.incoming).active) {
        shownInvite = inv;
        applyInvitePopup(popup, inv, session.loc, (s) => new Date(s * 1000).toLocaleDateString("en-US"));
        setActive(popup.root, true);
        void fetchMissingImages(session.assets, scene, [popup]).then(redraw);
        return redraw();
      }
      nav.push((n) => clubHubScreen(n, inv.clubId));
    },
  });
  return {
    el: view.el,
    dispose() {
      disposed = true;
      stopHud();
      view.dispose();
      delete window.__arcaneClubInvites;
    },
  };
}
