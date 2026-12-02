import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { PlayerProfileSimpleSchema, SocialPvpInviteActions } from "../../src/gen/serverproto_pb";
import { inviteBannerSequence, inviteBannerTiming } from "../../src/motion/recipes";
import { Motion } from "../../src/motion/tween";
import { bannerGate, bindBanner, BannerQueue, INVITE_BANNER } from "../../src/screens/brawl-invites";
import { textOf, type RectData } from "../../src/ui/tree";
import { build, label, other, view } from "../support/ui-tree";

const fay = create(PlayerProfileSimpleSchema, { id: "F", username: "Fay" });
const screen = (name: string, battling?: string) => ({ el: { classList: { contains: (c: string) => c === name }, dataset: battling ? { battling } : {} } as unknown as HTMLElement });
const loc = { t: (k: string, ...a: unknown[]) => `${k}${a.length ? `(${a.join(",")})` : ""}` };

describe("friendly brawl invite banners", () => {
  const open = { blocked: false, canShow: true, inBattle: false };
  const battling = { blocked: false, canShow: false, inBattle: true };

  test("invites wait in turn, one shows at a time; other statuses are not invites", () => {
    const q = new BannerQueue();
    q.heard("c1", SocialPvpInviteActions.CHALLENGE_INVITE, fay);
    q.heard("c0", SocialPvpInviteActions.CHALLENGE_REJECTED, fay);
    q.heard("c2", SocialPvpInviteActions.CHALLENGE_INVITE, fay);
    expect(q.next({ ...open, canShow: false })).toBeNull();
    expect(q.next({ ...open, blocked: true })).toBeNull();
    expect(q.next(open)).toMatchObject({ kind: "invite", invite: { challengeId: "c1" } });
    expect(q.next(open)).toBeNull(); // one at a time
    q.ended();
    expect(q.next(open)).toMatchObject({ kind: "invite", invite: { challengeId: "c2" } });
    q.ended();
    expect(q.next(open)).toBeNull();
  });

  test("in a battle a challenge shows the in-battle indicator and is used up; friends online wait for every challenge and the battle's end", () => {
    const q = new BannerQueue();
    q.heardOnline(create(PlayerProfileSimpleSchema, { username: "Gus" }));
    q.heard("c1", SocialPvpInviteActions.CHALLENGE_INVITE, fay);
    expect(q.next(battling)).toMatchObject({ kind: "inBattle", invite: { challengeId: "c1" } });
    q.ended();
    expect(q.invites).toEqual([]);
    expect(q.next(battling)).toBeNull(); // a friend online is not told in a battle
    expect(q.next(open)).toMatchObject({ kind: "online", player: { username: "Gus" } });
    q.ended();
    expect([q.online.length, q.next(open)]).toEqual([0, null]);
  });

  test("the gate: a guide message or a popup view blocks; a battle, the store, a pack opening keep the banners out; a battle past its wipe takes the indicator", () => {
    expect(bannerGate([screen("home")], false)).toEqual(open);
    for (const s of ["battle", "store", "pack-opening"]) expect(bannerGate([screen(s)], false).canShow).toBe(false);
    expect(bannerGate([screen("home")], true).blocked).toBe(true);
    expect(bannerGate([screen("home"), screen("settings")], false).blocked).toBe(true);
    expect(bannerGate([screen("battle")], false).inBattle).toBe(false); // still behind its wipe
    expect(bannerGate([screen("battle", "true")], false)).toEqual(battling);
  });

  test("a challenge shows the friend's name in its box, the friend-online box off; a friend online the other way round", () => {
    const tree = view("v", build("V", { [INVITE_BANNER.name]: [label()], [INVITE_BANNER.onlineText]: [label()], [INVITE_BANNER.inBattle]: [], [INVITE_BANNER.box]: [] }));
    bindBanner(tree, { kind: "invite", invite: { challengeId: "c", challenger: fay } }, loc);
    expect(textOf(tree.root.find(INVITE_BANNER.name))).toBe("Fay");
    expect([tree.root.find(INVITE_BANNER.playerOnline).active, tree.root.find(INVITE_BANNER.box).active]).toEqual([false, true]);
    bindBanner(tree, { kind: "online", player: fay }, loc);
    expect(textOf(tree.root.find(INVITE_BANNER.onlineText))).toBe("SOCIAL_PVP_PLAYER_ONLINE(Fay)");
    expect([tree.root.find(INVITE_BANNER.playerOnline).active, tree.root.find(INVITE_BANNER.box).active]).toEqual([true, false]);
  });

  test("its box opens over the slide time, holds, closes after the hold, and the banner ends a hold and a slide later", () => {
    const fields = { MessageDisplayDuration: 3, duration: 0.3, "MessageBoxHeight.min": 0, "MessageBoxHeight.max": 300 };
    const root = build("V", { [INVITE_BANNER.box]: [] });
    root.components.push(other("ViewBehaviour", { numberRefs: Object.fromEntries(Object.entries(fields).map(([k, v]) => [`_serializedFields.${k}`, v])) } as never));
    const t = inviteBannerTiming(root)!;
    expect(t).toEqual({ closed: 0, open: 300, slide: 0.3, hold: 3 });
    const box = root.find(INVITE_BANNER.box);
    box.rect = { anchorMin: { x: 0, y: 0 }, anchorMax: { x: 1, y: 1 }, pivot: { x: 0.5, y: 1 }, anchoredPosition: { x: 0, y: 0 }, sizeDelta: { x: 0, y: 0 } } as RectData;
    const m = new Motion();
    let ended = false;
    m.add(inviteBannerSequence(box, t).onCompleted(() => (ended = true)), "scaled");
    m.update(0.3);
    expect(box.rect.sizeDelta.y).toBeCloseTo(300, 5);
    m.update(3);
    expect(box.rect.sizeDelta.y).toBeCloseTo(0, 5);
    m.update(2.9);
    expect(ended).toBe(false);
    m.update(0.11);
    expect(ended).toBe(true);
  });

  test("the in-battle indicator opens by its width, the friend-online box by its height, each with its own sizes", () => {
    const fields = { MessageDisplayDuration: 3, duration: 0.3, "PlayerOnlineHeight.min": 0, "PlayerOnlineHeight.max": 357.8, "InGameMessageWidth.min": 0, "InGameMessageWidth.max": 150 };
    const root = build("V", { [INVITE_BANNER.inBattle]: [] });
    root.components.push(other("ViewBehaviour", { numberRefs: Object.fromEntries(Object.entries(fields).map(([k, v]) => [`_serializedFields.${k}`, v])) } as never));
    expect(inviteBannerTiming(root, "online")).toEqual({ closed: 0, open: 357.8, slide: 0.3, hold: 3 });
    const t = inviteBannerTiming(root, "inBattle")!;
    expect(t.open).toBe(150);
    const bar = root.find(INVITE_BANNER.inBattle);
    bar.rect = { anchorMin: { x: 1, y: 1 }, anchorMax: { x: 1, y: 1 }, pivot: { x: 1, y: 1 }, anchoredPosition: { x: 0, y: 0 }, sizeDelta: { x: 0, y: 1371 } } as RectData;
    const m = new Motion();
    m.add(inviteBannerSequence(bar, t, "inBattle"), "scaled");
    m.update(0.3);
    expect([bar.rect.sizeDelta.x, bar.rect.sizeDelta.y]).toEqual([expect.closeTo(150, 5), 1371]);
  });
});
