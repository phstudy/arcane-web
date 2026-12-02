// The inbox: the mail list (ui_view_inboxview, bound by inbox-bindings.ts) under the currency header, and one mail at a
// time in its popup over both, drawn on one canvas. The list comes from the server when the screen opens; a tap on a
// row opens the mail (an unread one is marked read on the server, its badge goes); in the popup CLAIM takes the
// attachments (once, however often tapped: reward-claims.ts; the header shows the new counts and the mail leaves the
// list), DELETE removes a mail without attachments, GO follows the mail's deep link, and a tap outside closes it. An
// expired mail claims nothing: the popup says so. The header's back button goes back, its home button goes home.
// Leaving the inbox (back, home, the news, a mail's link; not a popup over it) marks every mail read on the server, as
// the game does whenever its inbox closes: the mail badge then goes.
import { refuse } from "./refusal";
import { bindLockableFeatures } from "./lockable-features";
import { create } from "@bufbuild/protobuf";
import type { Screen, Session } from "../app";
import {
  InboxMarkAsClaimedRequestSchema,
  InboxMarkAsClaimedResponseSchema,
  InboxMarkAsDeletedRequestSchema,
  InboxMarkAsDeletedResponseSchema,
  InboxMarkAsReadRequestSchema,
  InboxMarkAsReadResponseSchema,
  InboxMarkAllAsReadRequestSchema,
  InboxMarkAllAsReadResponseSchema,
  InboxMessagesRequestSchema,
  InboxMessagesResponseSchema,
  InboxMessageStatus,
  type Player,
} from "../gen/serverproto_pb";
import { VerticalScroll } from "../ui/scroll";
import { setActive, setText, type ImageRef, type UiTree } from "../ui/tree";
import { tappedOutside, within } from "../ui/hit";
import { locateIcons } from "./bind";
import { followDeepLink } from "./deep-link";
import { applyHudBindings, HUD_BACK, HUD_HOME, HUD_VIEW, refreshHudCounts } from "./home-bindings";
import { followHeader } from "./header-energy";
import { hudFor } from "./hud-config";
import {
  applyInboxBindings,
  unreadMails,
  applyMailPopupBindings,
  expiresText,
  INBOX,
  INBOX_POPUP_VIEW,
  INBOX_VIEW,
  inboxMails,
  inboxTexts,
  isExpired,
  mailPopupTexts,
  POPUP,
  type Mail,
} from "./inbox-bindings";
import type { Nav } from "./nav";
import { dailyLoginPopup } from "./daily-login";
import { newsScreen } from "./news";
import { claimOnce } from "./reward-claims";
import { centreOf, hudFlyTo } from "./hud-flyup";
import { rewardIcons } from "./reward-items";
import { fetchMissingImages } from "./view-parts";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";
import { LIGHT_SCRIM_AT_ONCE, NO_SCRIM, read, sendOnce } from "../server-requests";
import { serverNow } from "../net/server-clock";

declare global {
  interface Window {
    /** what the inbox shows, on pages opened with ?e2e (read by the end-to-end test) */
    __arcaneInbox?: { list: ReturnType<typeof inboxTexts>; popup: ReturnType<typeof mailPopupTexts> | null };
  }
}

export const INBOX_TABLES = ["inventoryItem"];

export interface InboxScene extends Scene {
  /** drawn in order: the mail list, the header, the mail popup over both (hidden while closed) */
  trees: [list: UiTree, hud: UiTree, popup: UiTree];
  mails: Mail[];
  player: Player;
  icons: Map<string, ImageRef>;
}

export interface InboxOptions {
  load?: (session: Session) => Promise<InboxScene>;
  /** the time in epoch seconds (the server's mail times are epoch seconds) */
  now?: () => number;
  /** the popup's timer ticks this often (ms) */
  tickMs?: number;
  /** open the daily login over the inbox once it is up (the daily login link leads here) */
  dailyLogin?: boolean;
}

async function loadForSession(session: Session): Promise<InboxScene> {
  const [gd, player, res, list, hud, popup] = await Promise.all([
    session.gamedata(...INBOX_TABLES),
    session.player(),
    read(session, "get_inbox_messages", create(InboxMessagesRequestSchema, {}), InboxMessagesResponseSchema, LIGHT_SCRIM_AT_ONCE),
    session.assets.prefab(INBOX_VIEW),
    session.assets.prefab(HUD_VIEW),
    session.assets.prefab(INBOX_POPUP_VIEW),
  ]);
  const mails = inboxMails(res.messages, session.loc, gd);
  const icons = await locateIcons(session.assets, mails.flatMap((m) => rewardIcons(m.attachments)));
  applyInboxBindings(list, mails, session.loc);
  bindLockableFeatures(list, player);
  session.badges.set("inboxUnread", unreadMails(mails)); // the inbox badges
  applyHudBindings(hud, player, await hudFor(session.assets, gd, player, "inbox"));
  setActive(popup.root, false);
  return { trees: [list, hud, popup], images: await sceneImages(session.assets, [list, hud, popup]), mails, player, icons };
}

export function inboxScreen(nav: Nav, options: InboxOptions = {}): Screen {
  const session = nav.session;
  const load = options.load ?? loadForSession;
  const now = options.now ?? serverNow;
  const view = new ViewCanvas<InboxScene>("inbox", "inbox");
  const stopHud = followHeader(nav, view);
  let scroll: VerticalScroll | undefined;
  /** the mail the popup shows */
  let open: Mail | null = null;
  let timer = 0;
  let disposed = false;

  const publish = () => {
    const scene = view.scene;
    if (!scene) return;
    view.el.dataset.popup = String(open !== null);
    if (exposeForTests()) window.__arcaneInbox = { list: inboxTexts(scene.trees[0]), popup: open ? mailPopupTexts(scene.trees[2]) : null };
  };
  const redraw = () => {
    view.draw(); // now: the next tap hits what this one changed
    publish();
  };
  const relist = (scene: InboxScene) => {
    applyInboxBindings(scene.trees[0], scene.mails, session.loc);
    session.badges.set("inboxUnread", unreadMails(scene.mails));
    refreshHudCounts(scene.trees[1], scene.player, view);
  };
  const close = () => {
    const scene = view.scene;
    open = null;
    clearInterval(timer);
    if (scene) setActive(scene.trees[2].root, false);
  };
  const failed = (e: unknown) => {
    nav.log(e);
  };

  const show = async (scene: InboxScene, mail: Mail) => {
    open = mail;
    const popup = scene.trees[2];
    applyMailPopupBindings(popup, mail, now(), session.loc, scene.icons);
    setActive(popup.root, true);
    await fetchMissingImages(session.assets, scene, [popup]);
    if (disposed || open !== mail) return;
    clearInterval(timer);
    timer = window.setInterval(() => {
      if (!view.scene || open !== mail) return;
      if (mail.expiry) {
        setText(popup.root.find(POPUP.expires), expiresText(mail, now(), session.loc)); // the timer alone
        view.invalidate();
        publish();
      }
    }, options.tickMs ?? 1000);
    redraw();
    if (mail.status === InboxMessageStatus.UNREAD) markRead(scene, mail);
  };

  const markRead = (scene: InboxScene, mail: Mail) => {
    const key = `mail read ${mail.id}`;
    sendOnce(session, key, NO_SCRIM, async (send) => {
      await send.call("mark_inbox_message_as_read", create(InboxMarkAsReadRequestSchema, { messageId: mail.id }), InboxMarkAsReadResponseSchema);
      mail.status = InboxMessageStatus.READ;
      session.badges.set("inboxUnread", unreadMails(scene.mails)); // also when the inbox was left meanwhile
      if (disposed) return;
      relist(scene);
      redraw();
    }).catch(nav.log.bind(nav));
  };

  /** the mail leaves the list once the server claimed or deleted it; the popup closes */
  const removed = (scene: InboxScene, mail: Mail) => {
    scene.mails = scene.mails.filter((m) => m !== mail);
    if (disposed) return;
    if (open === mail) close();
    relist(scene);
    redraw();
  };

  /** the claimed attachments fly from their list items to their counters in the header, as the claim goes out */
  const celebrate = (scene: InboxScene, mail: Mail) => {
    const [, hud, popup] = scene.trees;
    const items = popup.root.find(`${POPUP.attachments}/Viewport/Content`).children;
    const laid = new Map((view.laid[2] ?? []).map((l) => [l.node, l] as const));
    mail.attachments.forEach((a, i) => {
      const at = items[i] && laid.get(items[i]);
      const count = Number(a.count.replace(/\D/g, "")) || 1;
      if (at) hudFlyTo(view, hud, 1, Number(a.itemId), count, centreOf(at));
    });
  };

  const claim = async (scene: InboxScene, mail: Mail) => {
    if (isExpired(mail, now())) return refuse(session.assets, view, session.loc.t("INBOX_MESSAGE_EXPIRED_ALERT"), "default");
    celebrate(scene, mail);
    try {
      const got = await claimOnce(session, `mail ${mail.id}`, NO_SCRIM, (send) =>
        send.call("mark_inbox_message_as_claimed", create(InboxMarkAsClaimedRequestSchema, { messageId: mail.id }), InboxMarkAsClaimedResponseSchema),
      );
      if (got !== "busy") removed(scene, mail);
    } catch (e) {
      if (!disposed) failed(e);
    }
  };

  const remove = async (scene: InboxScene, mail: Mail) => {
    if (isExpired(mail, now())) return refuse(session.assets, view, session.loc.t("INBOX_MESSAGE_EXPIRED_ALERT"), "default");
    try {
      const done = await claimOnce(session, `mail ${mail.id}`, NO_SCRIM, (send) =>
        send.call("mark_inbox_message_as_deleted", create(InboxMarkAsDeletedRequestSchema, { messageId: mail.id }), InboxMarkAsDeletedResponseSchema),
      );
      if (done !== "busy") removed(scene, mail);
    } catch (e) {
      if (!disposed) failed(e);
    }
  };

  const scrollBy = (pixels: number) => {
    if (open === null && scroll?.byPixels(pixels)) {
      publish();
      view.invalidate();
    }
  };
  view.afterDraw = (laid) => scroll?.measure(laid[0]!);
  view.run(() => load(session), "the inbox", (e) => nav.log(e), (scene) => {
    const list = scene.trees[0].root;
    scroll = new VerticalScroll(list.find(INBOX.viewport), list.find(INBOX.content));
    redraw();
    if (options.dailyLogin && !disposed) nav.push(dailyLoginPopup());
  });
  view.onPointer({
    drag: (dy) => scrollBy(-dy),
    wheel: (dy) => scrollBy(dy),
    tap(x, y) {
      const scene = view.scene;
      if (!scene) return;
      const [list, hud, popup] = scene.trees;
      if (open) {
        const mail = open;
        const on = view.hitsIn(2, x, y);
        const at = (p: string) => on.includes(popup.root.find(p));
        if (at(POPUP.claim)) void claim(scene, mail);
        else if (at(POPUP.delete)) void remove(scene, mail);
        else if (at(POPUP.go)) {
          if (isExpired(mail, now())) refuse(session.assets, view, session.loc.t("INBOX_MESSAGE_EXPIRED_ALERT"), "default");
          else if (!followDeepLink(nav, mail.deepLink, mail.deepLinkSub)) nav.log(new Error("That place is not in this client yet."));
        } else if (tappedOutside(on, popup.root.find(POPUP.scrim), popup.root.find(POPUP.panel))) {
          close();
          redraw();
        }
        return;
      }
      const onHud = view.hitsIn(1, x, y);
      if (onHud.includes(hud.root.find(HUD_BACK))) return nav.back();
      if (onHud.includes(hud.root.find(HUD_HOME))) return nav.home();
      const onList = view.hitsIn(0, x, y);
      if (onList.includes(list.root.find(INBOX.dailyLoginTab))) return nav.push(dailyLoginPopup());
      if (within(list.root.find(INBOX.newsletter), onList)) return nav.push((n) => newsScreen(n));
      const i = list.root.find(INBOX.content).children.findIndex((row) => onList.includes(row));
      const mail = scene.mails[i];
      if (mail) void show(scene, mail).catch(failed);
    },
  });
  return {
    el: view.el,
    dispose() {
      disposed = true;
      markAllRead(session, nav.log.bind(nav));
      clearInterval(timer);
      stopHud();
      view.dispose();
      delete window.__arcaneInbox;
    },
  };
}

/** Every mail read on the server (no scrim, as the inbox closes); the mail badge goes once the server took it. */
export function markAllRead(session: Pick<Session, "requests" | "badges">, log: (e: unknown) => void): void {
  sendOnce(session, "mail read all", NO_SCRIM, async (send) => {
    await send.call("mark_all_inbox_messages_as_read", create(InboxMarkAllAsReadRequestSchema, {}), InboxMarkAllAsReadResponseSchema);
    session.badges.set("inboxUnread", 0);
  }).catch(log);
}
