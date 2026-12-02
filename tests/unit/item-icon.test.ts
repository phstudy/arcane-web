import { expect, test } from "vitest";
import { bindItemIcon } from "../../src/screens/item-icon";
import { build, image, raw } from "../support/ui-tree";

// An item icon: the item's picture; the category overlays stay off (their sprites are not known: an overlay left on
// would draw a white box).

test("the icon shows the located item picture; overlays are off; an icon not located is hidden", () => {
  const widget = build("InventoryItemIconWidget", { Icon: [raw()], "Overlay 1": [image()], "Overlay 2": [image()] });
  bindItemIcon(widget, "icons_gear/a", new Map([["icons_gear/a", { bundle: "icons_gear", pathId: 5n }]]));
  expect(widget.find("Icon").component("RawImage")!.texture).toEqual({ bundle: "icons_gear", pathId: 5n });
  expect(widget.find("Icon").active).toBe(true);
  expect([widget.find("Overlay 1").active, widget.find("Overlay 2").active]).toEqual([false, false]);
  bindItemIcon(widget, "icons_gear/missing", new Map());
  expect(widget.find("Icon").active).toBe(false);
});
