import { describe, expect, test } from "vitest";
import { listItemIn } from "../../src/screens/bind";
import { build, label, other, view } from "../support/ui-tree";

describe("listItemIn", () => {
  test("the prefab the scroll rect names", () => {
    const item = build("Item", {});
    const v = view("v", build("V", { "List": [other("WrappedScrollRect", { prefabRefs: { _listItem: "p:1" } })], "List/Viewport/Content": [] }), { "p:1": item });
    expect(listItemIn(v, "List")).toBe(item);
  });

  test("a list item kept in the view itself: taken out of the content once, the same node after the list was emptied", () => {
    const v = view("v", build("V", { "List": [other("WrappedScrollRect")], "List/Viewport/Content/Row": [label("x")] }));
    const row = listItemIn(v, "List");
    expect(row.name).toBe("Row");
    expect(v.root.find("List/Viewport/Content").children).toEqual([]);
    expect(listItemIn(v, "List")).toBe(row);
    expect(() => listItemIn(view("w", build("W", { "List/Viewport/Content": [] })), "List")).toThrow("holds none");
  });
});
