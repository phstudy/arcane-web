import { describe, expect, test } from "vitest";
import { Loc, parseLoc } from "../../src/content/loc";
import { localizeView } from "../../src/ui/localize";
import { setText, textOf, UiNode, type UiComponent, type UiTree } from "../../src/ui/tree";

const label = (text: string, locKey?: string): UiComponent => ({
  type: "Label",
  enabled: true,
  kind: "Text",
  text,
  ...(locKey === undefined ? {} : { locKey }),
  font: null,
  material: null,
  size: 10,
  autoSize: false,
  sizeMin: 10,
  sizeMax: 10,
  color: [1, 1, 1, 1],
  halign: 1,
  valign: 256,
  style: 0,
  spacing: 0,
  lineSpacing: 0,
  wrap: false,
  margin: [0, 0, 0, 0],
});
const node = (name: string, components: UiComponent[], children: UiNode[] = []) => new UiNode({ name, active: true, rect: null, components, children });

function view(): UiTree {
  const root = node("View", [], [
    node("Inbox", [], [node("Inbox Label", [label("INBOX MORE TEXT", "HOME_INBOX")])]),
    node("Level", [label("PLAYER LEVEL 99")]),
    node("Hidden", [label("placeholder", "HOME_STORE")]),
  ]);
  root.find("Hidden").active = false;
  return { bundle: "ui_view_test", path: "p", root, prefabs: { "x:1": node("Item", [label("item text", "ITEM_KEY")]) } };
}

describe("localizeView", () => {
  test("every label the view's list names shows its key's text, inactive ones too; others keep the prefab text", () => {
    const tree = localizeView(view(), new Loc(parseLoc("HOME_INBOX|INBOX\nHOME_STORE|STORE\nITEM_KEY|ITEM")));
    expect(textOf(tree.root.find("Inbox/Inbox Label"))).toBe("INBOX");
    expect(textOf(tree.root.find("Hidden"))).toBe("STORE");
    expect(textOf(tree.root.find("Level"))).toBe("PLAYER LEVEL 99");
    expect(textOf(tree.prefabs["x:1"]!)).toBe("ITEM");
  });

  test("the language's text, English behind it; a key neither has shows as itself", () => {
    const loc = new Loc(parseLoc("HOME_INBOX|BOÎTE"), parseLoc("HOME_INBOX|INBOX\nHOME_STORE|STORE"));
    const tree = localizeView(view(), loc);
    expect(textOf(tree.root.find("Inbox/Inbox Label"))).toBe("BOÎTE");
    expect(textOf(tree.root.find("Hidden"))).toBe("STORE");
    expect(textOf(tree.prefabs["x:1"]!)).toBe("ITEM_KEY");
  });

  test("a screen's own binding after it wins (the view's code sets dynamic texts after the list)", () => {
    const tree = localizeView(view(), new Loc(parseLoc("HOME_INBOX|INBOX")));
    setText(tree.root.find("Inbox/Inbox Label"), "INBOX (3)");
    expect(textOf(tree.root.find("Inbox/Inbox Label"))).toBe("INBOX (3)");
  });
});
