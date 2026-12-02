// The squad view's opponent row sliding open, as the view does when an opponent's squad arrives: the row's height grows
// from 0 to its own over the view's slide-in duration (its field), with the default ease.
import type { UiNode } from "../ui/tree";
import { tween, type Tweener } from "./tween";
import { height } from "./ui";

const FIELD = "_serializedFields.OpponentContainerSlideInDuration";

/** The slide-in of `row` (the opponent row) of the squad view whose root is `view`; null when the view has no such field. */
export function opponentSlideIn(view: UiNode, row: UiNode): Tweener<UiNode> | null {
  const duration = view.components.find((c) => c.numberRefs?.[FIELD] !== undefined)?.numberRefs?.[FIELD];
  return duration === undefined ? null : tween(row, height, [0], duration).from();
}
