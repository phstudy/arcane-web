import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { ClubSchema, ResponseCode } from "../../src/gen/serverproto_pb";
import { RpcFailed } from "../../src/net/connection";
import { answerRefusedText, applyJoinRequests, joinRequests, MANAGE, MANAGE_ROW, manageTap, manageTexts } from "../../src/screens/club-invite-manage";
import { build, image, label, raw, view } from "../support/ui-tree";

// A club's join requests popup: which invites are requests, the rows, the taps, a refusal's text.

const club = create(ClubSchema, {
  id: "c",
  invites: [
    { clubId: "c", playerId: "p1", playerUsername: "Ann", playerLevel: 12n, senderId: "p1", showPlayerVipProfileBg: true },
    { clubId: "c", playerId: "p2", playerUsername: "Bo", playerLevel: 3n, senderId: "leader" },
  ],
});

function popup() {
  const row = `${MANAGE.content}/${MANAGE.row}`;
  return view(
    "ui_view_clubinvitemanagementpopupview",
    build("ClubInviteManagementPopupView", {
      [MANAGE.scrim]: [image()],
      [MANAGE.close]: [image()],
      [`${row}/${MANAGE_ROW.avatar}`]: [raw()],
      [`${row}/${MANAGE_ROW.name}`]: [label()],
      [`${row}/${MANAGE_ROW.level}`]: [label()],
      [`${row}/${MANAGE_ROW.vip}`]: [image()],
      [`${row}/${MANAGE_ROW.approve}`]: [image()],
      [`${row}/${MANAGE_ROW.reject}`]: [image()],
      [MANAGE.empty]: [label()],
    }),
  );
}

describe("club join requests", () => {
  test("requests are the invites players sent for themselves; one row each, the empty label without any", () => {
    const v = popup();
    expect(joinRequests(club).map((r) => r.playerId)).toEqual(["p1"]);
    applyJoinRequests(v, joinRequests(club), new Map());
    expect(manageTexts(v)).toEqual({ rows: [{ name: "Ann", level: "12" }], empty: false });
    expect(v.root.find(MANAGE.content).children[0]!.find(MANAGE_ROW.vip).active).toBe(true);
    applyJoinRequests(v, [], new Map());
    expect(manageTexts(v)).toEqual({ rows: [], empty: true });
  });

  test("taps: a row's approve and reject, the close button closes", () => {
    const v = popup();
    applyJoinRequests(v, joinRequests(club), new Map());
    const row = v.root.find(MANAGE.content).children[0]!;
    expect(manageTap(v, [row.find(MANAGE_ROW.approve)])).toEqual({ kind: "approve", row: 0 });
    expect(manageTap(v, [row.find(MANAGE_ROW.reject)])).toEqual({ kind: "reject", row: 0 });
    expect(manageTap(v, [v.root.find(MANAGE.close)])).toEqual({ kind: "close" });
  });

  test("a refused answer's text names the answer and the reason", () => {
    const loc = { t: (k: string, ...a: unknown[]) => (a.length ? `${k}(${a.join(",")})` : k) };
    expect(answerRefusedText(new RpcFailed(ResponseCode.CLUB_IS_FULL, "full"), true, loc)).toMatch(/^CLUB_INVITE_REQUEST_APPROVE_FAILED_ERROR\(/);
    expect(answerRefusedText(new RpcFailed(ResponseCode.CLUB_IS_FULL, "full"), false, loc)).toMatch(/^CLUB_INVITE_REQUEST_REJECT_FAILED_ERROR\(/);
  });
});
