import { expect, test } from "vitest";
import { applyTabLook } from "../../src/screens/tab-look";
import type { Rgba } from "../../src/ui/tree";
import { build, image, other } from "../support/ui-tree";

// A tab's selected look: the graphic its component points at takes the selected / unselected colour, its glow shows.

const SELECTED: Rgba = [0.3, 0.24, 0.44, 1];
const UNSELECTED: Rgba = [0.21, 0.16, 0.32, 1];

function column(field: "_image" | "_bg") {
  const root = build("TabView", { "Tabs/Tab/bg": [image()], "Tabs/Tab/Icon": [image()], "Tabs/Tab/glow": [] });
  const tab = root.find("Tabs/Tab");
  tab.components.push(other("Tab", { colorRefs: { _selectedColor: SELECTED, _unselectedColor: UNSELECTED }, nodeRefs: { [field]: "#bg", _glow: "#glow" } }));
  root.find("Tabs/Tab/bg").refIds = ["#bg"];
  root.find("Tabs/Tab/glow").refIds = ["#glow"];
  return { root, tab };
}

test("the graphic the tab names takes the colour (not the icon), the glow follows the selection", () => {
  for (const field of ["_image", "_bg"] as const) {
    const { root, tab } = column(field);
    applyTabLook(root, tab, false);
    expect(root.find("Tabs/Tab/bg").component("Image")!.color, field).toEqual(UNSELECTED);
    expect(root.find("Tabs/Tab/Icon").component("Image")!.color, field).toEqual([1, 1, 1, 1]);
    expect(root.find("Tabs/Tab/glow").active).toBe(false);
    applyTabLook(root, tab, true);
    expect(root.find("Tabs/Tab/bg").component("Image")!.color, field).toEqual(SELECTED);
    expect(root.find("Tabs/Tab/glow").active).toBe(true);
  }
});
