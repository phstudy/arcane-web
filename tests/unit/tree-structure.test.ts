import { describe, expect, test } from "vitest";
import { treeStructure } from "../../src/screens/view-canvas";
import { setBadge } from "../../src/screens/badge";
import { layoutTree } from "../../src/ui/layout";
import { build, image, sprite, view } from "../support/ui-tree";

// The export of a view's tree for end-to-end checks (window.__arcaneStructure).

describe("tree structure export", () => {
  test("a node's image is read whether it is on or off: a badge at 0 keeps its node and its sprite", () => {
    const badge = { ...sprite(901n), name: "badge_1" };
    const t = view("ui_view_test", build("TestView", { "Button/Badge": [image(badge)] }));
    const node = t.root.find("Button/Badge");
    setBadge(node, 0);
    const out = treeStructure(t, layoutTree({ root: t.root }, { w: 100, h: 100 }));
    expect(out.nodes.find((n) => n.path === "Button/Badge")).toMatchObject({ active: true, sprite: "badge_1" });
  });
});
