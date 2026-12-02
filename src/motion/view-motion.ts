// A view's motion as the original runs it: its prefab's own tweens (prefab-tweens.ts) and, for the popups that pop
// in, the pop-in of their window each time it shows: the window's canvas group starts transparent at 0.8 of its size
// and over half a second fades in (out expo) and grows to its size with an elastic overshoot (out elastic).
import { fieldNode, type UiNode, type UiTree } from "../ui/tree";
import { Ease } from "./ease";
import { PrefabTweens } from "./prefab-tweens";
import { Sequence, tween, type Motion } from "./tween";
import { groupAlpha, scale } from "./ui";

/**
 * The popups that pop their window in when shown: the view's behaviour on its root (its component type, as the prefab
 * names it: not always the view's name, e.g. the campaign entry requirements popup's) → the view field naming the
 * window's canvas group (or the fields of the windows it chooses between: each pops in when it shows). The long-press
 * info popups all use their "TweenRoot".
 */
export const POP_IN_VIEWS: Readonly<Record<string, string | readonly string[]>> = {
  BattleUnitDetailPopupViewMonoBehaviour: "TweenRoot",
  BattleAbilityTooltipViewMonoBehaviour: "TweenRoot",
  CampaignEntryRequirementsViewMonoBehaviour: "AnimationRoot",
  CampaignInfoPopupViewMonoBehaviour: "AnimationRoot",
  StoreItemDetailsViewMonoBehaviour: "TweenRoot",
  ItemCountInfoPopupViewMonoBehaviour: "AnimationRoot",
  SavedSquadsPopupViewMonoBehaviour: "WindowRoot",
  ClubWarSquadRosterPopupViewMonoBehaviour: "WindowRoot",
  LootTableInfoPopupViewMonoBehaviour: "TweenRoot",
  LeaderboardChallengeClubContributionViewMonoBehaviour: "AnimationRoot",
  ItemRewardsPreviewViewMonoBehaviour: "WindowRoot",
  ExpeditionInfoPopupViewMonoBehaviour: "AnimationRoot",
  ClubWarMemberRegisterPopupViewMonoBehaviour: "WindowRoot",
  ClubWarMembersPopupViewMonoBehaviour: "WindowRoot",
  ClubWarNodePopupViewMonoBehaviour: "WindowRoot",
  ClubWarRewardChestPopupViewMonoBehaviour: "WindowRoot",
  ClubWarRewardsPopupViewMonoBehaviour: "WindowRoot",
  // the special offer popup shows its offer in the window of the offer's popup size (the large or the medium one)
  SpecialOfferPopupViewMonoBehaviour: ["SpecialOfferRoot", "MediumRoot"],
  // the long-press info popups
  BattleBuffIconPressedPopupViewMonoBehaviour: "TweenRoot",
  MiniUnitDetailsViewMonoBehaviour: "TweenRoot",
  UnitAffinityPressedPopupViewMonoBehaviour: "TweenRoot",
  UnitRoleDetailViewMonoBehaviour: "TweenRoot",
  UnitStatsDescriptionViewMonoBehaviour: "TweenRoot",
};

/** the fields naming the windows a view pops in (none: the view does not pop in), found by the view's behaviour */
export function popInFields(root: UiNode): readonly string[] {
  for (const c of root.components) {
    const field = Object.hasOwn(POP_IN_VIEWS, c.type) ? POP_IN_VIEWS[c.type] : undefined;
    if (field) return typeof field === "string" ? [field] : field;
  }
  return [];
}

/** the pop-in's start scale and its length in seconds */
const POP_FROM = 0.8;
const POP_S = 0.5;

/** The pop-in sequence of a window (its canvas group's node), not yet on a clock. */
export function popInSequence(window: UiNode): Sequence {
  return new Sequence()
    .setAutoKill(false)
    .insert(0, tween(window, groupAlpha, [0], 0))
    .insert(0, tween(window, scale, [POP_FROM, POP_FROM], 0))
    .insert(0, tween(window, groupAlpha, [1], POP_S).setEase(Ease.OutExpo))
    .insert(0, tween(window, scale, [1, 1], POP_S).setEase(Ease.OutElastic));
}

/** the nodes from `root` down to `node` (empty when `node` is not below it) */
function pathTo(root: UiNode, node: UiNode): UiNode[] {
  if (root === node) return [root];
  for (const c of root.children) {
    const p = pathTo(c, node);
    if (p.length) return [root, ...p];
  }
  return [];
}

/** A window that pops in each time it shows: the nodes from the view's root to it (it shows when all are active). */
interface PopWindow {
  node: UiNode;
  path: UiNode[];
  shown: boolean;
  seq: Sequence | null;
}

/** A view tree's motion: its prefab tweens, and the pop-in of each of its windows each time it shows (`update` once a
 *  frame). */
export class ViewMotion {
  private readonly tweens: PrefabTweens;
  private readonly windows: PopWindow[];

  constructor(
    private readonly motion: Motion,
    private readonly tree: UiTree,
  ) {
    this.tweens = new PrefabTweens(motion, tree);
    this.windows = popInFields(tree.root).flatMap((field) => {
      const node = fieldNode(tree.root, field);
      return node ? [{ node, path: pathTo(tree.root, node), shown: false, seq: null }] : [];
    });
  }

  /** Puts the view's motion in place for this frame; true while something moves. */
  update(): boolean {
    let moving = this.tweens.update();
    for (const w of this.windows) {
      let now = w.path.length > 0;
      for (const n of w.path) if (!n.active) now = false;
      if (now && !w.shown) {
        w.seq?.kill();
        w.seq = this.motion.add(popInSequence(w.node), "unscaled");
        w.seq.goto(0, true); // at its start before the frame draws
      }
      w.shown = now;
      if (w.seq && w.seq.isPlaying && !w.seq.killed) moving = true;
    }
    return moving;
  }

  /** see PrefabTweens.restart */
  restartTweens(node: UiNode): void {
    this.tweens.restart(node);
  }

  dispose(): void {
    this.tweens.dispose();
    for (const w of this.windows) w.seq?.kill();
  }
}
