import { create } from "@bufbuild/protobuf";
import { describe, expect, test, vi } from "vitest";
import { GetCurrentLeaderboardChallengesResponseSchema, LeaderboardChallengeIdentifierSchema } from "../../src/gen/serverproto_pb";
import { Motion } from "../../src/motion/tween";
import { contestToasts, ToastQueue, TOAST_ROW, toastTiming } from "../../src/screens/toasts";
import { textOf } from "../../src/ui/tree";
import { build, label, other, view } from "../support/ui-tree";

const GOLD = create(LeaderboardChallengeIdentifierSchema, { definitionId: 4n, startTime: 100n });
const loc = { t: (k: string) => ({ PLAYER_POWER_COLLECTION_TITLE: "COLLECTION SCORE", LC_GOLD: "Gold Rush" })[k] ?? k };
const timing = { _appearDuration: 0.6, _tallyStartDelay: 0.5, _tallyDuration: 0.5, _tallyEndDelay: 0.7, _diffScaleDuration: 0.2, "_diffStartScale.x": 0.5, "_diffEndScale.x": 1 };

const toastView = () => {
  const power = build("PlayerCollectionPowerToast", {
    "Animation Container": [],
    "Animation Container/Title": [label()],
    "Animation Container/Current Power": [label()],
    "Animation Container/Power Diff": [label()],
    "Animation Container/Power Diff/+": [label("+")],
  });
  power.components.push(other("PlayerCollectionPowerToast", { numberRefs: timing, colorRefs: { _filledLabelColor: [0.4, 1, 0.3, 1] } }));
  power.find("Animation Container").rect!.sizeDelta.y = 310;
  const points = build("LeaderboardChallengePointToast", {
    Container: [],
    "Container/Point Up Content/LC Name": [label()],
    "Container/Point Up Content/Current Power": [label()],
    "Container/Point Up Content/Power Diff": [label()],
    "Container/Point Up Content/Power Diff/+": [label("+")],
    "Container/Rank Up Mask/Scale Container/Ranked Up": [label()],
  });
  points.components.push(other("LeaderboardChallengePointOverlayToast", { numberRefs: timing }));
  const root = build("ToastView", { [TOAST_ROW]: [] });
  root.components.push(other("ToastViewMonoBehaviour", { prefabRefs: { "_serializedFields.PlayerCollectionPowerToast": "t:1", "_serializedFields.LeaderboardChallengeToast": "t:2" } }));
  return view(TOAST_VIEW_NAME, root, { "t:1": power, "t:2": points });
};
const TOAST_VIEW_NAME = "ui_view_toastview";

describe("toasts", () => {
  test("the timings come from the toast's fields", () => {
    const v = toastView();
    const t = toastTiming(v.prefabs["t:1"]!);
    expect([t.appear, t.tally, t.tallyEndDelay, t.diffFrom, t.filled]).toEqual([0.6, 0.5, 0.7, 0.5, [0.4, 1, 0.3, 1]]);
  });

  test("a power rise slides down, counts up from the old score while the difference counts down, then slides out", () => {
    const v = toastView();
    const m = new Motion();
    const q = new ToastQueue(v, loc, m);
    q.add({ kind: "power", from: 1000n, to: 1200n });
    const node = v.root.find(TOAST_ROW).children[0]!;
    const root = node.find("Animation Container");
    expect(textOf(node.find("Animation Container/Title"))).toBe("COLLECTION SCORE");
    expect(root.rect!.anchoredPosition.y).toBe(310);
    expect(q.texts()).toEqual([{ kind: "power", value: "1,000" }]);
    m.update(0.3);
    expect(node.find("Animation Container/Power Diff").active).toBe(false);
    m.update(0.3);
    expect(root.rect!.anchoredPosition.y).toBe(0);
    m.update(0.2 + 0.5 + 0.001); // the count starts at 1.3 s
    expect(node.find("Animation Container/Power Diff").active).toBe(true);
    m.update(0.25);
    expect(q.texts()[0]!.value).toBe("1,100");
    expect(textOf(node.find("Animation Container/Power Diff"))).toBe("100");
    m.update(0.25);
    expect(q.texts()[0]!.value).toBe("1,200");
    m.update(0.7 + 0.6);
    expect(q.shown).toHaveLength(0);
    expect(v.root.find(TOAST_ROW).children).toHaveLength(0);
  });

  test("a fall or no change shows nothing; a rise while one shows folds into it", () => {
    const q = new ToastQueue(toastView(), loc, new Motion());
    q.add({ kind: "power", from: 5n, to: 5n });
    expect(q.shown).toHaveLength(0);
    q.add({ kind: "power", from: 5n, to: 9n });
    q.add({ kind: "power", from: 9n, to: 20n });
    expect(q.shown).toHaveLength(1);
    expect(q.shown[0]!.req).toEqual({ kind: "power", from: 5n, to: 20n });
  });

  test("two at once; the third waits until one slides out", () => {
    const m = new Motion();
    const q = new ToastQueue(toastView(), loc, m);
    q.add({ kind: "power", from: 1n, to: 2n });
    q.add({ kind: "points", contest: GOLD, nameKey: "LC_GOLD", points: 50n, earned: 20n, rankedUp: false });
    q.add({ kind: "points", contest: GOLD, nameKey: "LC_GOLD", points: 70n, earned: 20n, rankedUp: false });
    expect(q.texts()).toEqual([
      { kind: "power", value: "1" },
      { kind: "points", value: "30" },
    ]);
    expect(q.waiting).toHaveLength(1);
    m.update(10);
    expect(q.texts()).toEqual([{ kind: "points", value: "50" }]);
  });

  test("a tap on a contest points toast names its contest; a tap on the power toast or beside them names none", () => {
    const q = new ToastQueue(toastView(), loc, new Motion());
    q.add({ kind: "power", from: 1n, to: 2n });
    q.add({ kind: "points", contest: GOLD, nameKey: "LC_GOLD", points: 50n, earned: 20n, rankedUp: false });
    const [power, points] = q.shown.map((t) => t.node);
    expect(q.tapped([points!.children[0]!, points!])).toEqual(GOLD);
    expect(q.tapped([power!])).toBeNull();
    expect(q.tapped([])).toBeNull();
  });

  test("contest points: the difference hides once counted; a rank up fades the points, springs RANKED UP in, then slides out", () => {
    const v = toastView();
    const m = new Motion();
    const q = new ToastQueue(v, loc, m);
    q.add({ kind: "points", contest: GOLD, nameKey: "LC_GOLD", points: 50n, earned: 20n, rankedUp: true });
    const node = v.root.find(TOAST_ROW).children[0]!;
    const content = node.find("Container/Rank Up Mask/Scale Container");
    expect(textOf(node.find("Container/Rank Up Mask/Scale Container/Ranked Up"))).toBe("LC_RANK_UP");
    expect(content.scale.x).toBe(0);
    m.update(0.6 + 0.2 + 0.5 + 0.5 + 0.01); // appear, spring, delay, count
    expect(node.find("Container/Point Up Content/Power Diff").active).toBe(false);
    m.update(0.5);
    expect(content.scale.x).toBeCloseTo(1);
    expect(q.shown).toHaveLength(1);
    m.update(1 + 0.6);
    expect(q.shown).toHaveLength(0);
  });

  test("contest points without a rank up slide out right after counting", () => {
    const m = new Motion();
    const q = new ToastQueue(toastView(), loc, m);
    q.add({ kind: "points", contest: GOLD, nameKey: "LC_GOLD", points: 50n, earned: 20n, rankedUp: false });
    m.update(0.6 + 0.2 + 0.5 + 0.5 + 0.6 + 0.01);
    expect(q.shown).toHaveLength(0);
  });

  test("contest points toast only for a contest still running with a standing", () => {
    const res = create(GetCurrentLeaderboardChallengesResponseSchema, {
      leaderboardChallenges: [
        { definitionId: 4n, nameKey: "LC_GOLD", startTime: 100n, endTime: 900n },
        { definitionId: 5n, nameKey: "LC_OLD", startTime: 100n, endTime: 200n },
      ],
      currentStatuses: [{ challengeId: 4n, clubScoreInfo: { points: 77 } }, { challengeId: 5n, personalScoreInfo: { points: 3 } }],
    });
    const earned = [
      { challengeId: 4n, startTime: 100n, earnedPoints: 7n },
      { challengeId: 4n, startTime: 50n, earnedPoints: 7n },
      { challengeId: 5n, startTime: 100n, earnedPoints: 1n },
    ].map((e) => ({ ...e, $typeName: "serverproto.EarnedLeaderboardChallengePoints" as const }));
    expect(contestToasts(res, earned, 500)).toEqual([{ kind: "points", contest: create(LeaderboardChallengeIdentifierSchema, { definitionId: 4n, startTime: 100n }), nameKey: "LC_GOLD", points: 77n, earned: 7n, rankedUp: false }]);
  });
});

describe("toasts after a change of language", () => {
  test("the view takes its prefabs again in the new language's font; the same font keeps them", async () => {
    vi.doMock("../../src/ui/font-store", async (orig) => ({ ...(await orig<object>()), loadTreeFonts: async () => {} }));
    vi.doMock("../../src/ui/materials", async (orig) => ({ ...(await orig<object>()), loadTreeMaterials: async () => {} }));
    vi.doMock("../../src/ui/draw", async (orig) => ({ ...(await orig<object>()), loadImages: async () => new Map() }));
    vi.resetModules();
    const { Toasts, ToastQueue: Queue } = await import("../../src/screens/toasts");
    let font: string | null = null;
    let loads = 0;
    const assets = {
      prefab: async () => {
        loads++;
        const v = toastView();
        // the view as the assets give it: its prefabs' labels in the language's font
        if (font) Object.assign(v.prefabs["t:1"]!.find("Animation Container/Title").component("Text")!, { fontRef: font });
        return v;
      },
      image: async () => null as never,
      primaryFont: async () => (font ? { language: "Japanese", font, name: "jp", face: null, material: null } : null),
    } as never;
    const toasts = new Toasts(assets, loc);
    const t = toasts as unknown as { load(): Promise<InstanceType<typeof Queue>>; wakeInLanguage(q: InstanceType<typeof Queue>): Promise<void> };
    const q = await t.load();
    const title = () => q.view.prefabs["t:1"]!.find("Animation Container/Title").component("Text") as { fontRef?: string };
    await t.wakeInLanguage(q);
    expect(loads).toBe(1);
    font = "f:jp";
    await t.wakeInLanguage(q);
    expect(loads).toBe(2);
    expect(title().fontRef).toBe("f:jp");
    await t.wakeInLanguage(q);
    expect(loads).toBe(2);
    vi.doUnmock("../../src/ui/font-store");
    vi.doUnmock("../../src/ui/materials");
    vi.doUnmock("../../src/ui/draw");
  });
});
