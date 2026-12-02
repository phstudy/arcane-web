import { describe, expect, it } from "vitest";
import { BUFF_POPUP, bindBuffPopup, buffPopupTexts } from "../../src/screens/buff-popup";
import type { BuffKind } from "../../src/screens/battle-buffs";
import { build, image, label, sprite, view } from "../support/ui-tree";

const loc = { t: (k: string) => ({ BATTLE_EFFECT_STUN: "STUN", BATTLE_EFFECT_STUN_DESC: "Cannot use abilities." })[k] ?? k };
const stun: BuffKind = { iconType: 7, beneficial: false, color: [1, 0.2, 0.2, 1], sprite: sprite(5n), nameKey: "BATTLE_EFFECT_STUN", descKey: "BATTLE_EFFECT_STUN_DESC", sortOrder: 1 };

describe("status effect popup", () => {
  const tree = () => view("ui_view_battlebufficonpressedpopupview", build("V", { [BUFF_POPUP.icon]: [image()], [BUFF_POPUP.name]: [label()], [BUFF_POPUP.description]: [label()] }));

  it("shows the effect a link names: its icon in its colour, its name and description", () => {
    const p = { tree: tree(), table: new Map([[7, stun]]) };
    expect(bindBuffPopup(p, "BATTLE_EFFECT_STUN", loc)).toBe(true);
    expect(buffPopupTexts(p.tree)).toEqual({ name: "STUN", description: "Cannot use abilities." });
    const img = p.tree.root.find(BUFF_POPUP.icon).component("Image")!;
    expect(img.color).toEqual([1, 0.2, 0.2, 1]);
    expect(img.kind === "Image" && img.sprite?.pathId).toBe(5n);
  });

  it("does not show an effect its table does not know", () => {
    expect(bindBuffPopup({ tree: tree(), table: new Map([[7, stun]]) }, "BATTLE_EFFECT_SLOW", loc)).toBe(false);
  });
});
