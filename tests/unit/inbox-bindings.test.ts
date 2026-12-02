import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { Gamedata } from "../../src/content/gamedata";
import { Loc } from "../../src/content/loc";
import { InboxMessageSchema, InboxMessageStatus, type InboxMessage } from "../../src/gen/serverproto_pb";
import type { MessageInitShape } from "@bufbuild/protobuf";
import {
  applyInboxBindings,
  applyMailPopupBindings,
  INBOX,
  INBOX_HIDDEN,
  inboxMails,
  inboxTexts,
  isExpired,
  mailPopupTexts,
  POPUP,
  ROW,
  sentDay,
  unreadMails,
} from "../../src/screens/inbox-bindings";
import { build, image, label } from "../support/ui-tree";
import { rewardItem, scrollOf } from "../support/reward-item";
import { view } from "../support/ui-tree";
import { REWARD } from "../../src/screens/reward-items";

const loc = new Loc(
  new Map([
    ["INBOX_MESSAGE_SENDER_ADMIN", "Arena Team"],
    ["S1", "Welcome"],
    ["B1", "Hello {0}, you are level {1}."],
    ["CLUB_INBOX_MESSAGE_BODY_ITEM_REQUEST_FULFILLED", "Your request was filled:"],
    ["CLUB_INBOX_MESSAGE_BODY2_ITEM_REQUEST_FULFILLED", "\n{0} gave {1}"],
    ["INBOX_POPUP_SENDER", "From: {0}"],
    ["INBOX_POPUP_SUBJECT", "Subject: {0}"],
    ["INBOX_STATUS_UNREAD", "Unread"],
    ["INBOX_STATUS_READ", "Read"],
    ["INBOX_MESSAGE_EXPIRED_TIMER", "EXPIRED"],
    ["TIME_SUFFIX_DAY", "d"],
    ["TIME_SUFFIX_HOUR", "h"],
  ]),
);
const gamedata = () => Gamedata.load({ tables: async () => ({ inventoryItem: [{ id: 31, icon: "icons/gems" }, { id: 13, icon: "icons/gold" }] }) }, loc, ["inventoryItem"]);

const msg = (id: string, status: InboxMessageStatus, extra: MessageInitShape<typeof InboxMessageSchema> = {}): InboxMessage =>
  create(InboxMessageSchema, { id, status, senderKey: "INBOX_MESSAGE_SENDER_ADMIN", subjectKey: "S1", bodyKey: "B1", sentTimestamp: 1_800_000_000n, ...(extra as object) });

describe("inboxMails", () => {
  test("deleted and invalid mail is left out; texts localized; the body filled with the parameters; unknown attachments dropped", async () => {
    const mails = inboxMails(
      [
        msg("a", InboxMessageStatus.UNREAD, { additionalParameters: ["Ann", "5"], attachments: [{ id: 31n, count: 1000n }, { id: 99n, count: 1n }, { id: 13n, count: 50000n, vipExclusive: true }] }),
        msg("b", InboxMessageStatus.DELETED),
        msg("c", InboxMessageStatus.INVALID_af10),
        msg("d", InboxMessageStatus.READ, { bodyKey: "CLUB_INBOX_MESSAGE_BODY_ITEM_REQUEST_FULFILLED", additionalParameters: ["Bo", "3", "Cy", "1"], expiryTimestamp: 1_800_100_000n }),
      ],
      loc,
      await gamedata(),
    );
    expect(mails.map((m) => m.id)).toEqual(["a", "d"]);
    expect(mails[0]).toMatchObject({ sender: "Arena Team", subject: "Welcome", body: "Hello Ann, you are level 5.", deepLink: 0 });
    expect(mails[0]!.attachments).toEqual([
      { itemId: 31n, icon: "icons/gems", count: "1,000", vip: false },
      { itemId: 13n, icon: "icons/gold", count: "50,000", vip: true },
    ]);
    expect(mails[1]!.body).toBe("Your request was filled:\nBo gave 3\nCy gave 1");
    expect(isExpired(mails[1]!, 1_800_100_000)).toBe(true);
    expect(isExpired(mails[1]!, 1_800_099_999)).toBe(false);
    expect(isExpired(mails[0]!, 9e12)).toBe(false); // no expiry
  });

  test("the day sent is the local month/day/year", () => {
    const t = new Date(2026, 10, 19, 15, 0).getTime() / 1000;
    expect(sentDay(t)).toBe("11/19/2026");
  });
});

function inboxView() {
  const row = build("Inbox Message List Item", { [ROW.subject]: [label("THIS TEXT")], [ROW.sent]: [label("1 DAY AGO")], [`-${ROW.status}`]: [label("Unread")], [ROW.badge]: [image()] });
  const root = build("InboxView", {
    [INBOX.list]: scrollOf("inbox:row"),
    [INBOX.content]: [],
    [INBOX.empty]: [label("INBOX EMPTY")],
    [INBOX.mailBadge]: [image()],
    ...Object.fromEntries(INBOX_HIDDEN.map((h) => [h.path, [image()]])),
  });
  return view("ui_view_inboxview", root, { "inbox:row": row });
}

function popupView() {
  const root = build("InboxMessagePopupView", {
    [POPUP.scrim]: [image()],
    [POPUP.sender]: [label()],
    [POPUP.subject]: [label()],
    [POPUP.body]: [label()],
    [POPUP.expires]: [label()],
    [`-${POPUP.zero}`]: [label()],
    [POPUP.nonzero]: [label()],
    [POPUP.attachments]: scrollOf("shared:item"),
    [`${POPUP.attachments}/Viewport/Content`]: [],
    [POPUP.claim]: [image()],
    [POPUP.delete]: [image()],
    [`-${POPUP.go}`]: [image()],
    [`-${POPUP.ok}`]: [image()],
  });
  return view("ui_view_inboxmessagepopupview", root, { "shared:item": rewardItem() });
}

describe("inbox views", () => {
  test("one row per mail: subject, the day sent, a badge on unread mail; the empty label only without mail", async () => {
    const v = inboxView();
    const mails = inboxMails([msg("a", InboxMessageStatus.UNREAD), msg("b", InboxMessageStatus.READ)], loc, await gamedata());
    applyInboxBindings(v, mails, loc);
    expect(unreadMails(mails)).toBe(1); // what the inbox badges count (the badge model)
    expect(inboxTexts(v)).toEqual({
      rows: [
        { subject: "Welcome", sent: sentDay(1_800_000_000), unread: true },
        { subject: "Welcome", sent: sentDay(1_800_000_000), unread: false },
      ],
      empty: false,
    });
    for (const h of INBOX_HIDDEN) expect(v.root.find(h.path).active).toBe(false);
    applyInboxBindings(v, [], loc);
    expect(inboxTexts(v)).toEqual({ rows: [], empty: true });
  });

  test("a mail with attachments: CLAIM and the attachment list; without: DELETE and \"no attachments\"; GO only with a deep link", async () => {
    const gd = await gamedata();
    const [withItems, plain] = inboxMails(
      [
        msg("a", InboxMessageStatus.UNREAD, { attachments: [{ id: 31n, count: 1000n }], expiryTimestamp: 1_800_000_000n + 6n * 86400n + 21n * 3600n }),
        msg("b", InboxMessageStatus.READ, { deepLinkLocation: 3n, expiryTimestamp: 1_800_000_000n }),
      ],
      loc,
      gd,
    );
    const v = popupView();
    applyMailPopupBindings(v, withItems!, 1_800_000_000, loc, new Map());
    expect(mailPopupTexts(v)).toEqual({
      sender: "From: Arena Team",
      subject: "Subject: Welcome",
      body: "Hello {0}, you are level {1}.",
      expires: "6d 21h",
      attachments: ["1,000"],
      buttons: ["claim"],
    });
    expect(v.root.find(POPUP.zero).active).toBe(false);
    expect(v.root.find(`${POPUP.attachments}/Viewport/Content`).children[0]!.find(REWARD.vip).active).toBe(false);
    applyMailPopupBindings(v, plain!, 1_800_000_000, loc, new Map());
    expect(mailPopupTexts(v)).toMatchObject({ expires: "EXPIRED", attachments: [], buttons: ["delete", "go"] });
    expect(v.root.find(POPUP.zero).active).toBe(true);
    expect(v.root.find(POPUP.nonzero).active).toBe(false);
  });

  test("a claimed mail (the server lists it again when the inbox reopens): no attachments, no CLAIM, DELETE; GO only on mail without attachments", async () => {
    const gd = await gamedata();
    const [claimed, linked] = inboxMails(
      [
        msg("a", InboxMessageStatus.CLAIMED_af10, { attachments: [{ id: 31n, count: 1000n }], deepLinkLocation: 3n }),
        msg("b", InboxMessageStatus.READ, { attachments: [{ id: 31n, count: 5n }], deepLinkLocation: 3n }),
      ],
      loc,
      gd,
    );
    const v = popupView();
    applyMailPopupBindings(v, claimed!, 1_800_000_000, loc, new Map());
    expect(mailPopupTexts(v)).toMatchObject({ attachments: [], buttons: ["delete"] });
    expect(v.root.find(POPUP.zero).active).toBe(true);
    expect(v.root.find(POPUP.nonzero).active).toBe(false);
    applyMailPopupBindings(v, linked!, 1_800_000_000, loc, new Map());
    expect(mailPopupTexts(v).buttons).toEqual(["claim"]);
    const iv = inboxView();
    applyInboxBindings(iv, [claimed!], loc);
    expect(inboxTexts(iv).rows[0]!.unread).toBe(false);
  });
});
