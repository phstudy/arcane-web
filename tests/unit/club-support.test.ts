import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { ClubSupportRequestSchema, ClubSupportRequestState, ClubSupportRequestType, PlayerSchema, type ClubSupportRequest } from "../../src/gen/serverproto_pb";
import { pressSupport, SUPPORT_BUTTON, supportLook, supportTap, SupportWidget, type SupportHost } from "../../src/screens/club-support";
import { build, image, label } from "../support/ui-tree";
import { textOf } from "../../src/ui/tree";
import { RequestsInFlight } from "../../src/requests-in-flight";
import { bindConnection, type Sender } from "../../src/server-requests";

const T = ClubSupportRequestType;
const S = ClubSupportRequestState;
const req = (state: ClubSupportRequestState): ClubSupportRequest => create(ClubSupportRequestSchema, { state, expiryTimestamp: 5000n, requestType: T.CLUB_SUPPORT_REQUEST_KOTH_ATTEMPT });

describe("club support button", () => {
  test("its look follows the day's request: none, asked, answered, claimed", () => {
    expect(supportLook(T.CLUB_SUPPORT_REQUEST_KOTH_ATTEMPT, null, false)).toEqual({ request: true, text: "CLUB_SUPPORT_REQUEST_BTN_KOTH_ATTEMPT_REQUEST", claimable: false, timer: null });
    expect(supportLook(T.CLUB_SUPPORT_REQUEST_KOTH_ATTEMPT, null, true).text).toBe("CLUB_SUPPORT_REQUEST_ALL");
    expect(supportLook(T.CLUB_SUPPORT_REQUEST_KOTH_ATTEMPT, req(S.UNFULFILLED), false)).toEqual({
      request: true,
      text: "CLUB_SUPPORT_REQUEST_BTN_REQUEST_SENT",
      claimable: false,
      timer: { prefix: "CLUB_SUPPORT_TIMER_PREFIX_EXPIRES_IN", until: 5000 },
    });
    expect(supportLook(T.CLUB_SUPPORT_REQUEST_KOTH_ATTEMPT, req(S.FULFILLED), false)).toMatchObject({ request: false, text: "CLUB_SUPPORT_REQUEST_BTN_KOTH_ATTEMPT_CLAIM", claimable: true });
    expect(supportLook(T.CLUB_SUPPORT_REQUEST_KOTH_ATTEMPT, req(S.CLAIMED_a955), false)).toMatchObject({
      request: false,
      text: "CLUB_SUPPORT_REQUEST_BTN_CLAIMED",
      claimable: false,
      timer: { prefix: "CLUB_SUPPORT_TIMER_PREFIX_AVAILABLE_IN", until: 5000 },
    });
  });

  test("a tap: join a club first, ask, say it is asked or claimed, claim an answered one (energy comes by mail)", () => {
    const inClub = { clubId: "c" };
    expect(supportTap({ clubId: "" }, T.CLUB_SUPPORT_REQUEST_KOTH_ATTEMPT, null)).toEqual({ kind: "join" });
    expect(supportTap(inClub, T.CLUB_SUPPORT_REQUEST_KOTH_ATTEMPT, null)).toEqual({ kind: "request" });
    expect(supportTap(inClub, T.CLUB_SUPPORT_REQUEST_KOTH_ATTEMPT, req(S.UNFULFILLED))).toEqual({ kind: "refuse", key: "CLUB_SUPPORT_BUTTON_ALERT_UNFULFILLED" });
    expect(supportTap(inClub, T.CLUB_SUPPORT_REQUEST_KOTH_ATTEMPT, req(S.CLAIMED_a955))).toEqual({ kind: "refuse", key: "CLUB_SUPPORT_BUTTON_ALERT_CLAIMED" });
    expect(supportTap(inClub, T.CLUB_SUPPORT_REQUEST_KOTH_ATTEMPT, req(S.FULFILLED))).toEqual({ kind: "claim" });
    expect(supportTap(inClub, T.CLUB_SUPPORT_REQUEST_PVE_ENERGY, req(S.FULFILLED))).toEqual({ kind: "none" });
  });

  test("pressing: the request goes out once, a claim runs the screen's refresh and shows the request claimed", async () => {
    const sent: string[] = [];
    const owner = { requests: new RequestsInFlight() };
    const conn = {
      call: async (rpc: string) => {
        sent.push(rpc);
        return { supportRequest: req(S.UNFULFILLED) };
      },
    } as unknown as Sender;
    bindConnection(owner, conn);
    const said: string[] = [];
    const changed: (ClubSupportRequest | null)[] = [];
    let claimed = 0;
    const host = (clubId: string, locked: string | null = null): SupportHost => ({
      owner,
      loc: { t: (k: string) => k },
      player: async () => create(PlayerSchema, { clubId }),
      clubsLocked: async () => locked,
      refuse: (t) => said.push(t),
      offerClubs: (t, b) => said.push(`${t}|${b}`),
      claim: async () => void claimed++,
      changed: (r) => changed.push(r),
      log: () => {},
    });
    await pressSupport(host(""), T.CLUB_SUPPORT_REQUEST_KOTH_ATTEMPT, null);
    await pressSupport(host("", "LOCKED"), T.CLUB_SUPPORT_REQUEST_KOTH_ATTEMPT, null);
    expect(said).toEqual(["CLUB_SUPPORT_JOIN_A_CLUB_PROMPT|CLUB_SUPPORT_JOIN_A_CLUB_PROMPT_BUTTON", "LOCKED"]);
    await pressSupport(host("c"), T.CLUB_SUPPORT_REQUEST_KOTH_ATTEMPT, null);
    expect(sent).toEqual(["request_club_support"]);
    expect(changed.at(-1)?.state).toBe(S.UNFULFILLED);
    await pressSupport(host("c"), T.CLUB_SUPPORT_REQUEST_KOTH_ATTEMPT, req(S.FULFILLED));
    expect(claimed).toBe(1);
    expect(changed.at(-1)?.state).toBe(S.CLAIMED_a955);
    await pressSupport(host("c"), T.CLUB_SUPPORT_REQUEST_KOTH_ATTEMPT, req(S.UNFULFILLED));
    expect(said.at(-1)).toBe("CLUB_SUPPORT_BUTTON_ALERT_UNFULFILLED");
  });

  test("one widget for a list's buttons (item find's battles): each bound alike, a claim names the button tapped", async () => {
    const button = () => build("ClubSupportRequestButton", { [SUPPORT_BUTTON.request]: [image()], [SUPPORT_BUTTON.requestText]: [label()], [SUPPORT_BUTTON.claim]: [image()], [SUPPORT_BUTTON.claimText]: [label()], [SUPPORT_BUTTON.timerPrefix]: [label()], [SUPPORT_BUTTON.timerText]: [label()] });
    const roots = [button(), button()];
    const claims: number[] = [];
    const session = { requests: new RequestsInFlight(), loc: { t: (k: string) => k }, player: async () => create(PlayerSchema, { clubId: "c" }), gamedata: async () => ({}) as never };
    bindConnection(session, { call: async () => ({ supportRequest: req(S.FULFILLED) }) } as unknown as Sender);
    const w = new SupportWidget(session, T.CLUB_SUPPORT_REQUEST_CAMPAIGN_ATTEMPT_LIMIT, () => roots, { invalidate: () => {}, refuse: () => {}, offerClubs: () => {}, claim: async (i) => void claims.push(i), log: () => {} }, () => 1000);
    await w.load();
    w.stop();
    expect(roots.map((r) => textOf(r.find(SUPPORT_BUTTON.claimText)))).toEqual(["CLUB_SUPPORT_REQUEST_BTN_CAMPAIGN_ATTEMPT_LIMIT_CLAIM", "CLUB_SUPPORT_REQUEST_BTN_CAMPAIGN_ATTEMPT_LIMIT_CLAIM"]);
    expect(w.tap([roots[1]!.find(SUPPORT_BUTTON.claim)])).toBe(true);
    await expect.poll(() => claims).toEqual([1]);
    expect(w.tap([])).toBe(false);
  });
});
