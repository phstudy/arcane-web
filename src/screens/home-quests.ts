// The home screen's quest and inbox widgets: the DAILY QUESTS tile with how many quests are left, the row under it
// with one quest (its progress, GO while it is not done, CLAIM once it is) and the inbox button's unread badge. Paths
// start below the home view's root and were read from the v29 prefab.
import type { Loc } from "../content/loc";
import type { Player } from "../gen/serverproto_pb";
import { fraction } from "../ui/number-format";
import { setActive, setText, textOf, type UiTree } from "../ui/tree";
import { homeQuest, homeQuestCount, isComplete } from "./quests-data";

const ROW = "Overlay Canvas/Daily Activity Buttons/Home Daily Activity Button";
export const HOME_QUESTS = {
  /** the DAILY QUESTS tile: opens the quests */
  tile: "Overlay Canvas/Daily Activity Button",
  count: "Overlay Canvas/Daily Activity Button/Labels Layout/dailies count label",
  /** the quest row: a tap opens the quests */
  row: ROW,
  rows: "Overlay Canvas/Daily Activity Buttons",
  name: `${ROW}/Left side/Mask/Activity name`,
  progress: `${ROW}/Left side/Mask/Activity progress`,
  fill: `${ROW}/Fill`,
  go: `${ROW}/Right side/Go Button`,
  claim: `${ROW}/Right side/Claim Button`,
} as const;
/** the INBOX button: opens the inbox */
export const HOME_INBOX = "Overlay Canvas/Inbox";
export const HOME_INBOX_BADGE = "Overlay Canvas/Inbox/Badge";

/** Binds the tile's count and the quest row for the player (the row hidden without a quest). */
export function applyHomeQuestBindings(view: UiTree, player: Player, loc: Loc): void {
  const root = view.root;
  const count = homeQuestCount(player, loc);
  setActive(root.find(HOME_QUESTS.count), count !== null);
  if (count !== null) setText(root.find(HOME_QUESTS.count), count);
  const q = homeQuest(player);
  setActive(root.find(HOME_QUESTS.rows), !!q);
  if (!q) return;
  const done = isComplete(q);
  setActive(root.find(HOME_QUESTS.claim), done);
  setActive(root.find(HOME_QUESTS.go), !done);
  setText(root.find(HOME_QUESTS.name), loc.t(q.description));
  const progress = root.find(HOME_QUESTS.progress);
  setActive(progress, q.requiredValue !== 0n);
  setText(progress, fraction(done ? q.requiredValue : q.currentValue, q.requiredValue));
  const fill = root.find(HOME_QUESTS.fill).component("Image");
  if (fill) fill.fillAmount = done || q.requiredValue === 0n ? 1 : Number(q.currentValue) / Number(q.requiredValue);
}

export function homeQuestTexts(view: UiTree): { count: string | null; row: { name: string; progress: string; button: "go" | "claim" } | null } {
  const root = view.root;
  const count = root.find(HOME_QUESTS.count);
  return {
    count: count.active ? textOf(count) : null,
    row: root.find(HOME_QUESTS.rows).active
      ? { name: textOf(root.find(HOME_QUESTS.name)), progress: textOf(root.find(HOME_QUESTS.progress)), button: root.find(HOME_QUESTS.claim).active ? "claim" : "go" }
      : null,
  };
}
