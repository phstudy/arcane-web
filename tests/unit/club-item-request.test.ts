import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { ClubItemRequestSchema, PlayerSchema, RequestClubItemResponseSchema, ResponseCode, type Player } from "../../src/gen/serverproto_pb";
import { RpcFailed } from "../../src/net/connection";
import { afterRequest, bindRequest, ITEM_REQUEST, pressRequest, refusedText, requestLook, requestTap, type RequestHost } from "../../src/screens/club-item-request";
import { build, image, label } from "../support/ui-tree";
import { textOf } from "../../src/ui/tree";
import { RequestsInFlight } from "../../src/requests-in-flight";
import { bindConnection, type Sender } from "../../src/server-requests";

// Asking the club for an item: when REQUEST shows, what its tap does, the player after a request, a refusal's text.

const loc = { t: (k: string, ...a: unknown[]) => (a.length ? `${k}(${a.join(",")})` : k) };
const player = (p: { clubId?: string } = {}): Player => create(PlayerSchema, { clubId: p.clubId ?? "c1", nextClubItemRequestTimestamp: 100n });

describe("club item request", () => {
  test("REQUEST shows with the clubs feature for a donatable item; it waits until the next request is due", () => {
    expect(requestLook(true, true, player(), 40)).toEqual({ shown: true, wait: 60 });
    expect(requestLook(true, true, player(), 140)).toEqual({ shown: true, wait: 0 });
    expect(requestLook(false, true, player(), 40).shown).toBe(false);
    expect(requestLook(true, false, player(), 40).shown).toBe(false);
  });

  test("on the picked ingredient: FIND, and REQUEST with its timer while it waits, its icon once due", () => {
    const item = build("Gear Ingredient List Item", { [ITEM_REQUEST.find]: [image()], [ITEM_REQUEST.icon]: [image()], [ITEM_REQUEST.timer]: [label()] });
    bindRequest(item, true, { shown: true, wait: 65 }, { t: (k: string) => k });
    expect([item.find(ITEM_REQUEST.find).active, item.find(ITEM_REQUEST.button).active, item.find(ITEM_REQUEST.timer).active, item.find(ITEM_REQUEST.icon).active]).toEqual([true, true, true, false]);
    expect(textOf(item.find(ITEM_REQUEST.timer))).not.toBe("");
    bindRequest(item, true, { shown: true, wait: 0 }, { t: (k: string) => k });
    expect([item.find(ITEM_REQUEST.timer).active, item.find(ITEM_REQUEST.icon).active]).toEqual([false, true]);
    bindRequest(item, false, { shown: true, wait: 0 }, { t: (k: string) => k });
    expect([item.find(ITEM_REQUEST.find).active, item.find(ITEM_REQUEST.button).active]).toEqual([false, false]);
  });

  test("a tap: without a club the warning, before the due time the club's requests, else the request", () => {
    expect(requestTap(player({ clubId: "" }), 200)).toBe("noClub");
    expect(requestTap(player(), 100)).toBe("requests");
    expect(requestTap(player(), 101)).toBe("request");
  });

  test("the player keeps the new due time (the request itself stays the club's, read when its requests show); a refusal names the response code's text", () => {
    const res = create(RequestClubItemResponseSchema, { request: create(ClubItemRequestSchema, { itemId: 5n }), nextClubItemRequestTimestamp: 900n });
    const p = afterRequest(player(), res);
    expect([p.nextClubItemRequestTimestamp, p.clubItemRequests.map((r) => r.itemId)]).toEqual([900n, []]);
    expect(refusedText(new RpcFailed(ResponseCode.ERROR, "refused"), loc)).toMatch(/^CLUB_REQUEST_ITEM_FAILED_ERROR\(/);
  });

  test("the flow: the warning's button opens the clubs; a due request is sent and applied", async () => {
    const asked: string[] = [];
    const calls: string[] = [];
    let changed: Player | null = null;
    let current = player({ clubId: "" });
    const owner = { requests: new RequestsInFlight() };
    bindConnection(owner, { call: async (rpc: string) => (calls.push(rpc), create(RequestClubItemResponseSchema, { nextClubItemRequestTimestamp: 999n })) } as unknown as Sender);
    const host: RequestHost = {
      owner,
      loc,
      player: async () => current,
      now: () => 500,
      ask: (text, _b, then) => {
        asked.push(text);
        then();
      },
      alert: (t) => asked.push(t),
      openClubs: () => asked.push("clubs"),
      openRequests: () => asked.push("requests"),
      changed: async (p) => {
        changed = p;
      },
    };
    await pressRequest(host, 5);
    expect(asked).toEqual(["UNIT_GEAR_VIEW_DONATION_WARNING", "clubs"]);
    current = player();
    await pressRequest(host, 5);
    expect(calls).toEqual(["request_club_item"]);
    expect(changed!.nextClubItemRequestTimestamp).toBe(999n);
  });
});
