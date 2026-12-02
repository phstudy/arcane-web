// An item icon widget (an inventory item's picture with its category overlays): the item's icon in the RawImage. The
// original turns overlay i on for the item's i-th category (an origin's badge) with that category's sprite from the
// widget's lookup; the lookup's categories are not extracted yet, so the overlays stay off (an overlay left on without
// its sprite draws as a white box).
import { setActive, type ImageRef, type UiNode } from "../ui/tree";
import { setTexture } from "./bind";

export const ITEM_ICON = { icon: "Icon", overlays: ["Overlay 1", "Overlay 2"] } as const;

/** `icon`: the item's gamedata icon name, located in `icons` */
export function bindItemIcon(widget: UiNode, icon: string, icons: ReadonlyMap<string, ImageRef>): void {
  const raw = widget.find(ITEM_ICON.icon);
  setActive(raw, setTexture(raw, icons.get(icon)));
  // the original shows overlay i for the item's i-th category; its sprite (by category) is not extracted yet
  for (const name of ITEM_ICON.overlays) {
    const overlay = widget.children.find((c) => c.name === name);
    if (overlay) setActive(overlay, false);
  }
}
