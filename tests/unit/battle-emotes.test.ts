import { describe, expect, test } from "vitest";
import { DUPLICATE_WINDOW, EMOTE, EmoteBoard, emoteFrame, emotePrefabs, emoteViews, loadEmoteClip, type EmoteClip } from "../../src/screens/battle-emotes";
import { build, image, raw, view } from "../support/ui-tree";

// The battle emotes: the keyboard, mute, sending, and the clips playing in each player's bubble.

function emoteView() {
  return view(
    "ui_view_battleemoteview",
    build("BattleEmoteView", {
      [EMOTE.localImage]: [raw()],
      [EMOTE.otherImage]: [raw()],
      [EMOTE.openIcon]: [image()],
      [EMOTE.closeIcon]: [image()],
      [EMOTE.muteIcon]: [image()],
      [EMOTE.muteOnIcon]: [image()],
      [`${EMOTE.list}/${EMOTE.item}/${EMOTE.itemIcon}`]: [raw()],
    }),
  );
}
const clip = (n = 4, fps = 2, duration = 3): EmoteClip => ({ fps, duration, frames: Array.from({ length: n }, (_, i) => ({ bundle: "emote_x", pathId: BigInt(i + 1) })) });

describe("battle emotes", () => {
  test("a clip's frame: fps × time, held on the last frame", () => {
    const c = clip(4, 2, 3);
    expect([0, 0.49, 0.5, 1.2, 2.9].map((t) => emoteFrame(c, t))).toEqual([0, 0, 1, 2, 3]);
  });

  test("the clip of an emote item: its frames, rate and duration from the item's prefab", async () => {
    const assets = {
      named: async (b: string, n: string) => (b === "emote_pascal_emote" && n === "pascal_emote" ? { bundle: b, pathId: 9n } : Promise.reject(new Error("no"))),
      read: async () => ({ _fps: 30, _durationS: 2, _sprites: [{ fileId: 0, pathId: 5n }, { fileId: 0, pathId: 5n }, { fileId: 0, pathId: 6n }] }),
    };
    expect(await loadEmoteClip(assets, "emote_pascal_emote/pascal_emote")).toEqual({ fps: 30, duration: 2, frames: [5n, 5n, 6n].map((pathId) => ({ bundle: "emote_pascal_emote", pathId })) });
  });

  test("the keyboard: the player's emotes by icon; an emote tapped is sent and closes it; muted only says so", () => {
    const t = emoteView();
    const b = new EmoteBoard(t, 1, [{ id: 11n, icon: { bundle: "icons", pathId: 3n } }, { id: 12n, icon: undefined }], false);
    const r = t.root;
    const items = r.find(EMOTE.list).children;
    expect(items).toHaveLength(2);
    expect(items[0]!.find(EMOTE.itemIcon).component("RawImage")!.texture).toEqual({ bundle: "icons", pathId: 3n });
    b.apply();
    expect([r.find(EMOTE.keyboard).active, r.find(EMOTE.openIcon).active, r.find(EMOTE.closeIcon).active]).toEqual([false, true, false]);
    expect(b.tap([items[1]!])).toBeNull(); // closed: the list is not there
    expect(b.tap([r.find(EMOTE.toggle)])).toEqual({ kind: "handled" });
    b.apply();
    expect([r.find(EMOTE.keyboard).active, r.find(EMOTE.closeIcon).active]).toEqual([true, true]);
    expect(b.tap([items[1]!])).toEqual({ kind: "send", emote: 12n });
    expect(b.open).toBe(false);
    b.tap([r.find(EMOTE.toggle)]);
    expect(b.tap([r.find(EMOTE.mute)])).toEqual({ kind: "handled" });
    b.apply();
    expect([r.find(EMOTE.muteIcon).active, r.find(EMOTE.muteOnIcon).active]).toEqual([false, true]);
    expect(b.tap([items[0]!])).toEqual({ kind: "muted" });
    expect(b.open).toBe(true);
  });

  test("an emote plays in its player's bubble for the clip's duration; muted, none plays", () => {
    const t = emoteView();
    const r = t.root;
    const b = new EmoteBoard(t, 1, [], false);
    b.play(2, clip());
    b.apply();
    expect([r.find(EMOTE.localRoot).active, r.find(EMOTE.otherRoot).active]).toEqual([false, true]);
    expect(r.find(EMOTE.otherImage).component("RawImage")!.texture!.pathId).toBe(1n);
    b.advance(1.1);
    b.play(1, clip());
    b.apply();
    expect(r.find(EMOTE.otherImage).component("RawImage")!.texture!.pathId).toBe(3n);
    expect(r.find(EMOTE.localRoot).active).toBe(true);
    b.advance(2);
    b.apply();
    expect([r.find(EMOTE.localRoot).active, r.find(EMOTE.otherRoot).active]).toEqual([true, false]);
    const muted = new EmoteBoard(emoteView(), 1, [], true);
    muted.play(2, clip());
    muted.apply();
    expect(muted.tree.root.find(EMOTE.otherRoot).active).toBe(false);
  });

  test("every player's emote items can play, the keyboard lists only the local player's", () => {
    const players = [{ emotes: [11n, 12n] }, { emotes: [12n, 30n] }];
    expect(emoteViews(players, players[0]!)).toEqual({ choices: [11n, 12n], played: [11n, 12n, 30n] });
    const items = new Map([
      [11, { subData: { prefab: "emote_a/a" } }],
      [30, { subData: { prefab: "emote_other/other" } }],
      [12, { subData: {} }],
    ]);
    // an emote only the other player owns still has its prefab
    expect(emotePrefabs(items, [11n, 12n, 30n])).toEqual(new Map([[11n, "emote_a/a"], [30n, "emote_other/other"]]));
  });

  test("an emote delivered twice (the server's echo and the result list) counts once, until the window passes", () => {
    const b = new EmoteBoard(emoteView(), 1, [], false);
    expect(b.arrive(2, 30n)).toBe(true);
    expect(b.arrive(2, 30n)).toBe(false);
    expect(b.arrive(1, 30n)).toBe(true); // another player's
    expect(b.arrive(2, 31n)).toBe(true); // another emote
    b.advance(DUPLICATE_WINDOW / 2);
    expect(b.arrive(2, 30n)).toBe(false);
    b.advance(DUPLICATE_WINDOW);
    expect(b.arrive(2, 30n)).toBe(true); // a real resend
  });
});
