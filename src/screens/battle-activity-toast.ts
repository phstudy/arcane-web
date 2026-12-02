// The battle activity toast (ui_view_battleactivitytoastview): as the battle reports the player's progress on one of
// their activities (a quest, a passholder activity), a toast flies in from the right with the activity's name and its
// progress "value / required", holds, and fades out; a passholder activity shows its free or premium pass mark. An
// activity the battle has completed toasts no more in that battle. An activity tied to a contest shows the contest's
// high score instead, when the battle beats the player's standing in it (highScore): the contest mark, the score counting
// up from the best so far to the new one, and "new high score" springing in as the name fades. Paths start below the
// view's root and were read from the v29 prefab.
import type { Loc } from "../content/loc";
import { PlayerActivityType, type GetCurrentLeaderboardChallengesResponse, type PlayerActivity } from "../gen/serverproto_pb";
import { activityToastFlyOut, newHighScore } from "../motion/recipes";
import { LabelTally } from "../motion/label-tally";
import { grouped } from "../ui/number-format";
import type { Motion, Sequence } from "../motion/tween";
import { fraction } from "../ui/number-format";
import { setActive, setText, textOf, type UiNode, type UiTree } from "../ui/tree";

/** a label's alpha (its colour's) */
function setAlpha(n: UiNode, a: number): void {
  const c = n.components.find((x) => x.kind === "Text");
  if (c && "color" in c) c.color[3] = a;
}

export const ACTIVITY_TOAST_VIEW = "ui_view_battleactivitytoastview";
const R = "Overlay Canvas/Screen Anchor/Fly Out Root";
export const ACTIVITY_TOAST = {
  root: R,
  passFree: `${R}/Passport Free`,
  passPremium: `${R}/Passport Premium`,
  leaderboard: `${R}/Leaderboard Challenge`,
  name: `${R}/Text Container/Activity Name`,
  highScore: `${R}/Text Container/High Score`,
  progress: `${R}/Text Container/Progress Tally`,
} as const;


/**
 * What a contest activity's report shows: nothing unless `value` beats the player's standing (`points`); else the
 * score counts from the best shown so far in the battle (else the standing) to `value`.
 */
export function highScoreFrom(value: bigint, points: bigint, shownBest: bigint | undefined): bigint | null {
  if (value <= points) return null;
  return shownBest ?? points;
}

/** The player's points in contest `challengeId` (their own standing, else the board's), or null without a status. */
export function contestPoints(res: Pick<GetCurrentLeaderboardChallengesResponse, "currentStatuses">, challengeId: bigint): bigint | null {
  const st = res.currentStatuses.find((s) => s.challengeId === challengeId);
  const info = st?.personalScoreInfo ?? st?.globalScoreInfo;
  return info ? BigInt(info.points) : null;
}

export class ActivityToast {
  private readonly seq: Sequence;
  private readonly newScore: Sequence;
  private readonly tally: LabelTally;
  /** per contest activity, the best score this battle has shown */
  private readonly best = new Map<bigint, bigint>();
  /** activities completed in this battle: no more toasts for them */
  private readonly done = new Set<bigint>();

  constructor(
    readonly tree: UiTree,
    motion: Motion,
  ) {
    const root = tree.root.find(ACTIVITY_TOAST.root);
    this.seq = motion.add(activityToastFlyOut(root, root), "unscaled");
    this.newScore = motion.add(newHighScore(tree.root.find(ACTIVITY_TOAST.name), tree.root.find(ACTIVITY_TOAST.highScore)), "unscaled");
    const progress = tree.root.find(ACTIVITY_TOAST.progress);
    this.tally = new LabelTally((n) => setText(progress, grouped(n)), motion);
    setActive(root, false);
  }

  /** a toast is on screen */
  get shown(): boolean {
    return this.seq.isPlaying;
  }

  /** The battle reports `value` for activity `id`: its toast (the player's `activities` name it). */
  update(id: bigint, value: bigint, activities: readonly PlayerActivity[], loc: Pick<Loc, "t">): void {
    if (this.done.has(id)) return;
    const a = activities.find((x) => x.definitionId === id);
    if (!a) return;
    const root = this.tree.root;
    this.newScore.pause();
    this.tally.stop();
    setAlpha(root.find(ACTIVITY_TOAST.name), 1);
    setText(root.find(ACTIVITY_TOAST.name), loc.t(a.name));
    setText(root.find(ACTIVITY_TOAST.progress), fraction(value < a.requiredValue ? value : a.requiredValue, a.requiredValue));
    setActive(root.find(ACTIVITY_TOAST.highScore), false);
    setActive(root.find(ACTIVITY_TOAST.passFree), a.type === PlayerActivityType.SEASONAL_FREE_PLAYER_ACTIVITY);
    setActive(root.find(ACTIVITY_TOAST.passPremium), a.type === PlayerActivityType.SEASONAL_PLAYER_ACTIVITY);
    setActive(root.find(ACTIVITY_TOAST.leaderboard), false);
    setActive(root.find(ACTIVITY_TOAST.root), true);
    this.seq.restart();
    if (value >= a.requiredValue) this.done.add(id);
  }

  /**
   * The battle reports `value` for a contest activity whose contest standing is `points`: the high score toast when the
   * value beats it (and the best this battle has shown).
   */
  highScore(activity: PlayerActivity, value: bigint, points: bigint, loc: Pick<Loc, "t">): void {
    const from = highScoreFrom(value, points, this.best.get(activity.definitionId));
    if (from === null) return;
    this.best.set(activity.definitionId, value);
    const root = this.tree.root;
    setText(root.find(ACTIVITY_TOAST.name), loc.t(activity.name));
    setAlpha(root.find(ACTIVITY_TOAST.name), 1);
    this.tally.setValues(Number(from), Number(value));
    this.tally.tally();
    setActive(root.find(ACTIVITY_TOAST.passFree), false);
    setActive(root.find(ACTIVITY_TOAST.passPremium), false);
    setActive(root.find(ACTIVITY_TOAST.leaderboard), true);
    setActive(root.find(ACTIVITY_TOAST.root), true);
    this.seq.restart();
    const label = root.find(ACTIVITY_TOAST.highScore);
    setActive(label, true);
    label.scale.x = label.scale.y = 0;
    this.newScore.restart();
  }

  /** what the toast shows while shown (tests) */
  texts(): { name: string; progress: string; highScore: boolean } | null {
    if (!this.shown) return null;
    const root = this.tree.root;
    return { name: textOf(root.find(ACTIVITY_TOAST.name)), progress: textOf(root.find(ACTIVITY_TOAST.progress)), highScore: root.find(ACTIVITY_TOAST.highScore).active };
  }
}
