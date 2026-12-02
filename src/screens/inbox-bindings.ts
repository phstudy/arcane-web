// What the inbox shows, bound onto ui_view_inboxview (the mail list) and ui_view_inboxmessagepopupview (one mail):
// the server's mail as the list holds it (deleted and invalid mail left out, texts localized, the body filled with the
// mail's parameters, attachments the game data knows), each list row with its subject, the day it was sent and an
// unread badge, and the popup with sender, subject, body, attachments, the time left and the CLAIM / DELETE / GO
// buttons that apply to the mail. Paths start below each prefab's root and were read from the v29 prefabs (the opt-in
// real render applies them).
import type { Gamedata } from "../content/gamedata";
import type { Loc } from "../content/loc";
import { InboxMessageStatus, type InboxMessage } from "../gen/serverproto_pb";
import { formatTimeLeft } from "../ui/time-format";
import { setActive, setText, textOf, type ImageRef, type UiTree } from "../ui/tree";
import { badgeLit } from "./badge";
import { hide, listItemIn, type Hidden } from "./bind";
import { bindRewardList, rewardsOf, rewardTexts, type Reward } from "./reward-items";

export const INBOX_VIEW = "ui_view_inboxview";
export const INBOX_POPUP_VIEW = "ui_view_inboxmessagepopupview";

const LIST = "Overlay Canvas/Message Scroll View Canvas";
const TABS = "Overlay Canvas/Tab Group";
export const INBOX = {
  /** the mail list's scroll rect (list item: Inbox Message List Item) */
  list: `${LIST}/Scroll Rect`,
  content: `${LIST}/Scroll Rect/Viewport/Content`,
  viewport: `${LIST}/Scroll Rect/Viewport`,
  empty: `${LIST}/Empty Label`,
  /** the mail tab's badge: unread mail */
  mailBadge: `${TABS}/Inbox/Badge`,
  /** the daily login tab (the calendar) */
  dailyLoginTab: `${TABS}/Tab 2`,
  newsletter: "Overlay Canvas/Newsletter",
} as const;
/** below each list row */
export const ROW = { subject: "HEADER", sent: "Timestamp label", status: "Status label", badge: "Badge" } as const;

export const INBOX_HIDDEN: readonly Hidden[] = [
];

const P = "Overlay Canvas/Popup";
const BUTTONS = `${P}/Button Layout Group`;
const ATT = `${BUTTONS}/Attachments Layout/Attachments`;
export const POPUP = {
  /** a tap here (outside the popup) closes it */
  scrim: "Overlay Canvas/Scrim",
  /** the popup's background: a tap on it is inside the popup */
  panel: `${P}/BG`,
  sender: `${P}/Sender label`,
  subject: `${P}/Subject label`,
  body: `${P}/Message Body Scroll View/Scroll Rect/Viewport/Message body label`,
  expires: `${P}/Expire Timer`,
  zero: `${ATT}/Zero attachments label`,
  nonzero: `${ATT}/Nonzero attachments label`,
  /** the attachments' scroll view (list item: InventoryItemListItem) */
  attachments: `${ATT}/Attachments Scroll View Canvas/Scroll View`,
  claim: `${BUTTONS}/Claim Button`,
  delete: `${BUTTONS}/Delete Button`,
  go: `${BUTTONS}/Go Button`,
  ok: `${BUTTONS}/OK Button`,
} as const;

/** A mail as the inbox holds it. Times are the server's epoch seconds. */
export interface Mail {
  id: string;
  sent: number;
  /** 0: never expires */
  expiry: number;
  sender: string;
  subject: string;
  body: string;
  attachments: Reward[];
  deepLink: number;
  /** its parameter */
  deepLinkSub: string;
  status: InboxMessageStatus;
}

/** the item-request mail of a club lists one line per donor (name, count) after its body */
const LIST_BODIES: Record<string, string> = { CLUB_INBOX_MESSAGE_BODY_ITEM_REQUEST_FULFILLED: "CLUB_INBOX_MESSAGE_BODY2_ITEM_REQUEST_FULFILLED" };

function bodyOf(m: InboxMessage, loc: Loc): string {
  const p = m.additionalParameters;
  if (!p.length) return loc.t(m.bodyKey);
  const line = LIST_BODIES[m.bodyKey];
  if (!line) return loc.t(m.bodyKey, ...p);
  let body = loc.t(m.bodyKey);
  for (let i = 0; i + 1 < p.length; i += 2) body += loc.t(line, p[i]!, p[i + 1]!);
  return body;
}

/** The server's mail as the inbox lists it, in the server's order. */
export function inboxMails(messages: readonly InboxMessage[], loc: Loc, gd: Gamedata): Mail[] {
  return messages
    .filter((m) => m.status !== InboxMessageStatus.INVALID_af10 && m.status !== InboxMessageStatus.DELETED)
    .map((m) => ({
      id: m.id,
      sent: Number(m.sentTimestamp),
      expiry: Number(m.expiryTimestamp),
      sender: loc.t(m.senderKey),
      subject: loc.t(m.subjectKey),
      body: bodyOf(m, loc),
      attachments: rewardsOf(m.attachments, gd),
      deepLink: Number(m.deepLinkLocation),
      deepLinkSub: m.deepLinkSublocation,
      status: m.status,
    }));
}

/** The day a mail was sent as the list shows it: the local date, month/day/year ("11/19/2026"). */
export function sentDay(epochSeconds: number): string {
  const d = new Date(epochSeconds * 1000);
  return `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`;
}

export const isExpired = (mail: Mail, now: number): boolean => mail.expiry > 0 && mail.expiry <= now;

/** the mails not read yet (the inbox badges count them) */
export const unreadMails = (mails: readonly Mail[]): number => mails.filter((m) => m.status === InboxMessageStatus.UNREAD).length;

/** Fills the mail list (one row per mail) and the empty label. */
export function applyInboxBindings(view: UiTree, mails: readonly Mail[], loc: Loc): void {
  const root = view.root;
  hide(root, INBOX_HIDDEN);
  const proto = listItemIn(view, INBOX.list);
  root.find(INBOX.content).children = mails.map((m) => {
    const row = proto.clone();
    setActive(row, true);
    setText(row.find(ROW.subject), m.subject);
    setText(row.find(ROW.sent), sentDay(m.sent));
    setText(row.find(ROW.status), loc.t(m.status === InboxMessageStatus.UNREAD ? "INBOX_STATUS_UNREAD" : "INBOX_STATUS_READ"));
    setActive(row.find(ROW.badge), m.status === InboxMessageStatus.UNREAD); // a mail row's dot (no Badge component)
    return row;
  });
  setActive(root.find(INBOX.empty), mails.length === 0);
}

/**
 * Fills the popup for a mail at `now` (epoch seconds): texts, attachments, which buttons apply (CLAIM with attachments
 * not claimed yet, DELETE without, GO for a mail without attachments that links somewhere), the time left.
 */
export function applyMailPopupBindings(view: UiTree, mail: Mail, now: number, loc: Loc, icons: ReadonlyMap<string, ImageRef>): void {
  const root = view.root;
  setText(root.find(POPUP.sender), loc.t("INBOX_POPUP_SENDER", mail.sender));
  setText(root.find(POPUP.subject), loc.t("INBOX_POPUP_SUBJECT", mail.subject));
  setText(root.find(POPUP.body), mail.body);
  // a claimed mail shows no attachments (nothing left to claim: DELETE, "no attachments"); GO is for mail that has none
  const shown = mail.status === InboxMessageStatus.CLAIMED_af10 ? [] : mail.attachments;
  const n = shown.length;
  bindRewardList(view, POPUP.attachments, shown, icons);
  setActive(root.find(POPUP.attachments), n > 0);
  setActive(root.find(POPUP.nonzero), n > 0);
  setActive(root.find(POPUP.claim), n > 0);
  setActive(root.find(POPUP.zero), n < 1);
  setActive(root.find(POPUP.delete), n < 1);
  setActive(root.find(POPUP.go), mail.attachments.length === 0 && mail.deepLink !== 0);
  setActive(root.find(POPUP.ok), false);
  setText(root.find(POPUP.expires), expiresText(mail, now, loc));
}

/** The popup's timer: the time left, EXPIRED once it is up; a mail that never expires shows none. */
export function expiresText(mail: Mail, now: number, loc: Loc): string {
  if (mail.expiry === 0) return "";
  return isExpired(mail, now) ? loc.t("INBOX_MESSAGE_EXPIRED_TIMER") : formatTimeLeft(mail.expiry - now, loc);
}

/** What the inbox shows: read back for tests and the end-to-end hook. */
export function inboxTexts(view: UiTree): { rows: { subject: string; sent: string; unread: boolean }[]; empty: boolean } {
  const root = view.root;
  return {
    rows: root.find(INBOX.content).children.map((r) => ({ subject: textOf(r.find(ROW.subject)), sent: textOf(r.find(ROW.sent)), unread: badgeLit(r.find(ROW.badge)) })),
    empty: root.find(INBOX.empty).active,
  };
}

export function mailPopupTexts(view: UiTree): { sender: string; subject: string; body: string; expires: string; attachments: string[]; buttons: string[] } {
  const root = view.root;
  return {
    sender: textOf(root.find(POPUP.sender)),
    subject: textOf(root.find(POPUP.subject)),
    body: textOf(root.find(POPUP.body)),
    expires: textOf(root.find(POPUP.expires)),
    attachments: root.find(POPUP.attachments).active ? rewardTexts(view, POPUP.attachments) : [],
    buttons: (["claim", "delete", "go", "ok"] as const).filter((b) => root.find(POPUP[b]).active),
  };
}
