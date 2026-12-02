import { create } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { GetCurrentLeaderboardChallengesResponseSchema, PlayerActivitySchema, PlayerActivityScoreType, PlayerActivityType } from "../../src/gen/serverproto_pb";
import { activityToastFlyOut } from "../../src/motion/recipes";
import { Motion } from "../../src/motion/tween";
import { ACTIVITY_TOAST, ActivityToast, contestPoints, highScoreFrom } from "../../src/screens/battle-activity-toast";
import { build, label, other, view } from "../support/ui-tree";

const group = () => other("CanvasGroup", { kind: "CanvasGroup", alpha: 1, ignoreParentGroups: false } as never);
const loc = { t: (k: string) => ({ QUEST_WIN: "Win battles" })[k] ?? k };
const quest = create(PlayerActivitySchema, { definitionId: 5n, name: "QUEST_WIN", type: PlayerActivityType.DAILY_PLAYER_ACTIVITY, requiredValue: 3n });

describe("the activity toast's fly-out", () => {
  test("jumps to x 650, slides to 42 and fades in over 0.5 s (out cubic), holds, fades out over 1 s from 3.5 s", () => {
    const n = build("T", { Root: [group()] }).find("Root");
    n.rect!.anchoredPosition.y = 7;
    const m = new Motion();
    const seq = m.add(activityToastFlyOut(n, n), "unscaled").restart();
    const alpha = () => n.component("CanvasGroup")!.alpha;
    expect(n.rect!.anchoredPosition).toEqual({ x: 650, y: 7 });
    expect(alpha()).toBe(0);
    m.update(0.25);
    expect(n.rect!.anchoredPosition.x).toBeCloseTo(650 + (42 - 650) * (1 - 0.5 ** 3), 6);
    m.update(0.25);
    expect(n.rect!.anchoredPosition).toEqual({ x: 42, y: 7 });
    expect(alpha()).toBe(1);
    m.update(3.5);
    expect(alpha()).toBeCloseTo(0.5, 6);
    m.update(0.5);
    expect(alpha()).toBe(0);
    expect(seq.isPlaying).toBe(false);
  });
});

describe("the activity toast", () => {
  const make = () => {
    const tree = view("ui_view_battleactivitytoastview", build("V", { [ACTIVITY_TOAST.root]: [group()], [ACTIVITY_TOAST.passFree]: [], [ACTIVITY_TOAST.passPremium]: [], [ACTIVITY_TOAST.leaderboard]: [], [ACTIVITY_TOAST.name]: [label()], [ACTIVITY_TOAST.highScore]: [label()], [ACTIVITY_TOAST.progress]: [label()] }));
    const m = new Motion();
    return { toast: new ActivityToast(tree, m), m, tree };
  };

  test("shows an activity's name and its progress (capped at what it needs); a completed one toasts no more", () => {
    const { toast, m } = make();
    toast.update(5n, 1n, [quest], loc);
    expect(toast.texts()).toEqual({ name: "Win battles", progress: "1 / 3", highScore: false });
    m.update(5);
    expect(toast.texts()).toBeNull();
    toast.update(5n, 4n, [quest], loc);
    expect(toast.texts()?.progress).toBe("3 / 3");
    m.update(5);
    toast.update(5n, 5n, [quest], loc);
    expect(toast.shown).toBe(false);
  });

  test("a passholder activity shows its pass mark; an unknown activity shows nothing", () => {
    const { toast, tree } = make();
    toast.update(6n, 1n, [create(PlayerActivitySchema, { definitionId: 6n, name: "P", type: PlayerActivityType.SEASONAL_FREE_PLAYER_ACTIVITY, requiredValue: 9n })], loc);
    expect(tree.root.find(ACTIVITY_TOAST.passFree).active).toBe(true);
    expect(tree.root.find(ACTIVITY_TOAST.passPremium).active).toBe(false);
    const { toast: t2 } = make();
    t2.update(9n, 1n, [quest], loc);
    expect(t2.shown).toBe(false);
  });

  test("a contest activity: the high score only when it beats the standing, counting up from the best shown in the battle", () => {
    const { toast, m, tree } = make();
    const contest = create(PlayerActivitySchema, { definitionId: 7n, name: "QUEST_WIN", scoreType: PlayerActivityScoreType.HIGH_SCORE, relatedLeaderboardChallengeId: 40n });
    toast.highScore(contest, 900n, 1000n, loc);
    expect(toast.shown).toBe(false);
    toast.highScore(contest, 1500n, 1000n, loc);
    expect(toast.texts()).toEqual({ name: "Win battles", progress: "1,000", highScore: true });
    expect(tree.root.find(ACTIVITY_TOAST.leaderboard).active).toBe(true);
    expect(tree.root.find(ACTIVITY_TOAST.highScore).scale.x).toBe(0);
    m.update(0.5);
    expect(toast.texts()?.progress).toBe("1,250");
    m.update(0.5);
    expect(toast.texts()?.progress).toBe("1,500");
    m.update(0.6);
    expect(tree.root.find(ACTIVITY_TOAST.highScore).scale.x).toBeCloseTo(1, 1);
    m.update(5);
    // the next beats the battle's best (1,500), not the standing
    toast.highScore(contest, 1600n, 1000n, loc);
    expect(toast.texts()?.progress).toBe("1,500");
    toast.highScore(contest, 1550n, 1000n, loc);
    expect(highScoreFrom(1550n, 1000n, 1600n)).toBe(1600n);
  });

  test("the contest standing: the player's own points, else the board's", () => {
    const res = create(GetCurrentLeaderboardChallengesResponseSchema, { currentStatuses: [{ challengeId: 40n, personalScoreInfo: { points: 12 } }, { challengeId: 41n, globalScoreInfo: { points: 5 } }] });
    expect([contestPoints(res, 40n), contestPoints(res, 41n), contestPoints(res, 42n)]).toEqual([12n, 5n, null]);
  });
});
