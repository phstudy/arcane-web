// What the quest screen's LIFETIME tab shows, bound onto ui_view_achievementsview (under the quest tabs): one row per
// lifetime quest (title, description, progress while short of it, a checkmark once done), the selected quest's
// rewards with CLAIM when it is done or GO when it is not (GO pressable only with a place to go), and, with no quest
// left, the view's "all achievements complete" label in place of the list's buttons and rewards.
// Paths start below the prefab's root and were read from the v29 prefab (the opt-in real render applies them).
import type { Loc } from "../content/loc";
import type { PlayerActivity } from "../gen/serverproto_pb";
import { fraction } from "../ui/number-format";
import { setActive, setText, textOf, type ImageRef, type UiNode, type UiTree } from "../ui/tree";
import { setBadgeContext } from "../badges/apply";
import { listItemIn } from "./bind";
import { setInteractable } from "./button-state";
import { isComplete } from "./quests-data";
import { bindRewardList, rewardTexts, type Reward } from "./reward-items";

export const ACHIEVEMENTS_VIEW = "ui_view_achievementsview";

const LIST = "Overlay Canvas/Scroll View Canvas/Scroll View";
const RIGHT = "Overlay Canvas/Right Container";
export const ACHIEVEMENTS = {
  list: LIST,
  viewport: `${LIST}/Viewport`,
  content: `${LIST}/Viewport/Content`,
  rewardsLabel: `${RIGHT}/Rewards Label`,
  claim: `${RIGHT}/Claim Button`,
  go: `${RIGHT}/Go Button`,
  /** the selected quest's rewards (list item: InventoryItemListItem) */
  rewards: `${RIGHT}/Scroll View Canvas/Scroll View`,
  /** shown while no lifetime quest is left */
  allComplete: "Overlay Canvas/Complete Label",
} as const;
/** below each quest row */
export const ACHIEVEMENT_ROW = {
  title: "Title",
  description: "Description",
  progress: "Progress Label",
  check: "CheckmarkCircle",
  energyTimer: "Energy Timer Prefix",
  badge: "Badge",
  /** the graphic tinted while the row is selected */
  selected: "BG",
} as const;

/** One lifetime quest as its row and the rewards panel show it. */
export interface AchievementRow {
  quest: PlayerActivity;
  rewards: Reward[];
}

function bindRow(row: UiNode, q: PlayerActivity, selected: boolean, loc: Loc): void {
  setActive(row, true);
  setText(row.find(ACHIEVEMENT_ROW.title), loc.t(q.name));
  setText(row.find(ACHIEVEMENT_ROW.description), loc.t(q.description));
  const progress = row.find(ACHIEVEMENT_ROW.progress);
  setActive(progress, !isComplete(q));
  setText(progress, fraction(q.currentValue < q.requiredValue ? q.currentValue : q.requiredValue, q.requiredValue));
  setActive(row.find(ACHIEVEMENT_ROW.check), isComplete(q));
  setActive(row.find(ACHIEVEMENT_ROW.energyTimer), false);
  setBadgeContext(row.find(ACHIEVEMENT_ROW.badge), { id: q.definitionId }); // counted by the badge model: the quest is finished
  const colors = row.components.find((c) => c.colorRefs)?.colorRefs ?? {};
  const color = selected ? colors._selectedColor : colors._unselectedColor;
  const bg = row.find(ACHIEVEMENT_ROW.selected).component("Image");
  if (bg && color) bg.color = color;
}

/** Fills the view: the rows with `selected` (an index into the rows) marked and the rewards panel for it. */
export function applyAchievementBindings(view: UiTree, rows: readonly AchievementRow[], selected: number, loc: Loc, icons: ReadonlyMap<string, ImageRef>): void {
  const root = view.root;
  const proto = listItemIn(view, ACHIEVEMENTS.list);
  root.find(ACHIEVEMENTS.content).children = rows.map((r, i) => {
    const row = proto.clone();
    bindRow(row, r.quest, i === selected, loc);
    return row;
  });
  setActive(root.find(ACHIEVEMENTS.allComplete), rows.length === 0);
  const sel = rows[selected];
  const done = !!sel && isComplete(sel.quest);
  setActive(root.find(ACHIEVEMENTS.rewardsLabel), !!sel);
  setActive(root.find(ACHIEVEMENTS.claim), done);
  setActive(root.find(ACHIEVEMENTS.go), !!sel && !done);
  setInteractable(root.find(ACHIEVEMENTS.go), !!sel && sel.quest.deepLinkLocation !== 0n);
  bindRewardList(view, ACHIEVEMENTS.rewards, sel?.rewards ?? [], icons);
}

/** What the view shows: read back for tests and the end-to-end hook. */
export function achievementTexts(view: UiTree): {
  rows: { title: string; progress: string | null; done: boolean }[];
  rewards: string[];
  buttons: string[];
  allComplete: boolean;
} {
  const root = view.root;
  return {
    rows: root.find(ACHIEVEMENTS.content).children.map((r) => ({
      title: textOf(r.find(ACHIEVEMENT_ROW.title)),
      progress: r.find(ACHIEVEMENT_ROW.progress).active ? textOf(r.find(ACHIEVEMENT_ROW.progress)) : null,
      done: r.find(ACHIEVEMENT_ROW.check).active,
    })),
    rewards: rewardTexts(view, ACHIEVEMENTS.rewards),
    buttons: (["claim", "go"] as const).filter((b) => root.find(ACHIEVEMENTS[b]).active),
    allComplete: root.find(ACHIEVEMENTS.allComplete).active,
  };
}
