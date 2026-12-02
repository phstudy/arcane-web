// A tab's selected look, as the tab components of the views keep it: the graphic the tab names (its image, or its
// background) takes the tab's selected or unselected colour, and its glow shows while selected. The graphic is the
// one the component points at, not a node found by name: the tab families name it differently (the social column's
// "bg" plate, the collection's icon, a campaign group's background, else the button's own image). Its press feedback
// takes the selection too.
import { selectTabSquish } from "../motion/squish";
import { refNode, setActive, type UiNode } from "../ui/tree";

/** the fields naming the tinted graphic, in the order a tab component may have them; without one, the image of the
 *  tab's button (its own node, in the settings' graphics tabs) */
const GRAPHIC_FIELDS = ["_image", "_bg", "_button"];

/** Shows `tab` (a node of `root`'s tree, or a list item's root) selected or not. */
export function applyTabLook(root: UiNode, tab: UiNode, selected: boolean): void {
  const colors = tab.components.find((c) => c.colorRefs?._selectedColor && c.colorRefs._unselectedColor)?.colorRefs;
  const color = selected ? colors?._selectedColor : colors?._unselectedColor;
  const graphic = GRAPHIC_FIELDS.map((f) => refNode(root, tab, f)).find(Boolean)?.component("Image");
  if (graphic && color) graphic.color = color;
  const glow = refNode(root, tab, "_glow");
  if (glow) setActive(glow, selected);
  const squish = refNode(root, tab, "_inputSquish");
  if (squish) selectTabSquish(squish, selected, root);
}
