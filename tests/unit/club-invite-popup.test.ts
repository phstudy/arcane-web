import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { ClubInviteSchema } from "../../src/gen/serverproto_pb";
import { applyInvitePopup, INVITE_POPUP, invitePopupTap } from "../../src/screens/club-invites";
import { textOf } from "../../src/ui/tree";
import { build, image, label, view } from "../support/ui-tree";

// The club invite popup: who invited the player where and when, and its buttons.

function popup() {
  return view(
    "ui_view_clubinvitepopupview",
    build("ClubInvitePopupView", {
      [INVITE_POPUP.scrim]: [image()],
      [INVITE_POPUP.close]: [image()],
      [INVITE_POPUP.body]: [label()],
      [INVITE_POPUP.received]: [label()],
      [INVITE_POPUP.expiry]: [label()],
      [INVITE_POPUP.accept]: [image()],
      [INVITE_POPUP.decline]: [image()],
      [INVITE_POPUP.viewClub]: [image()],
      [INVITE_POPUP.viewPlayer]: [image()],
    }),
  );
}

describe("club invite popup", () => {
  test("the text names the club and the inviter; the date the invite came", () => {
    const v = popup();
    const inv = create(ClubInviteSchema, { clubName: "Owls", senderUsername: "Bo", timestamp: 86400n });
    applyInvitePopup(v, inv, { t: (k: string, ...a: unknown[]) => `${k}(${a.join(",")})` }, (s) => `day ${s / 86400}`);
    expect(textOf(v.root.find(INVITE_POPUP.body))).toBe("CLUB_INVITE_POPUP_TEXT(Owls,Bo)");
    expect(textOf(v.root.find(INVITE_POPUP.received))).toBe("day 1");
    expect(v.root.find(INVITE_POPUP.expiry).active).toBe(false);
  });

  test("its buttons, and the scrim closes", () => {
    const v = popup();
    const r = v.root;
    expect([INVITE_POPUP.accept, INVITE_POPUP.decline, INVITE_POPUP.viewClub, INVITE_POPUP.viewPlayer, INVITE_POPUP.close].map((p) => invitePopupTap(v, [r.find(p)]))).toEqual(["accept", "decline", "club", "player", "close"]);
    expect(invitePopupTap(v, [r.find(INVITE_POPUP.scrim)])).toBe("close");
  });
});
