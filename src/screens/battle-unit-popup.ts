// The unit detail popup (ui_view_battleunitdetailpopupview): holding a finger on the battlefield near a living unit
// opens a window with the unit's name and one row per effect the buff icon table knows (in the unit's order): the
// effect's icon in its colour, "name: description", its turns left in its colour (none for a permanent one) and its
// stack count from two. A unit none of whose effects the table knows (or with none) opens nothing. The window stands
// on the right for the player's own units, on the left for the others; any tap closes it.
import type { BattleUnit, UnitEffect } from "../battle/state";
import type { Loc } from "../content/loc";
import { setActive, setText, textOf, type UiNode, type UiTree } from "../ui/tree";
import { durationText, stackText, type BuffTable } from "./battle-buffs";

export const UNIT_POPUP_VIEW = "ui_view_battleunitdetailpopupview";

const O = "Overlay Canvas";
export const UNIT_POPUP = {
  right: `${O}/Right Side Placement`,
  left: `${O}/Left Side Placement`,
  window: `${O}/Background`,
  name: `${O}/Background/Unit Name`,
  list: `${O}/Background/Effects Scroll View/Viewport/Content`,
  item: "Effect List Item",
} as const;
/** below each row */
export const UNIT_POPUP_ITEM = { icon: "Image", label: "Label", stack: "Stack Label", duration: "Duration Label" } as const;

/** how long the battlefield is held before the popup opens (the hand view's full-screen input handler) */
export const UNIT_HOLD_S = 0.2;
/** the rows the popup lists: the unit's effects the table knows, in the unit's order */
export const popupEffects = (effects: readonly UnitEffect[], table: BuffTable): UnitEffect[] => effects.filter((e) => table.has(e.iconType));

export class UnitPopup {
  /** the unit shown, null while closed */
  unit: number | null = null;
  private readonly item: UiNode;

  constructor(
    readonly tree: UiTree,
    private readonly table: BuffTable,
    private readonly loc: Pick<Loc, "t">,
  ) {
    const list = tree.root.find(UNIT_POPUP.list);
    this.item = list.find(UNIT_POPUP.item);
    list.children = [];
  }

  /** Opens the popup for a unit; false (nothing opens) when none of its effects has a row. */
  open(unit: BattleUnit, name: string, mine: boolean): boolean {
    const rows = popupEffects(unit.effects, this.table);
    if (!rows.length) return false;
    const r = this.tree.root;
    const at = r.find(mine ? UNIT_POPUP.right : UNIT_POPUP.left).rect;
    const win = r.find(UNIT_POPUP.window).rect;
    if (at && win) {
      win.anchorMin = { ...at.anchorMin };
      win.anchorMax = { ...at.anchorMax };
      win.pivot = { ...at.pivot };
      win.anchoredPosition = { ...at.anchoredPosition };
    }
    setText(r.find(UNIT_POPUP.name), name);
    r.find(UNIT_POPUP.list).children = rows.map((e) => this.row(e));
    this.unit = unit.id;
    return true;
  }

  close(): void {
    this.unit = null;
  }

  private row(e: UnitEffect): UiNode {
    const kind = this.table.get(e.iconType)!;
    const n = this.item.clone();
    setActive(n, true);
    const img = n.find(UNIT_POPUP_ITEM.icon).component("Image");
    if (img) {
      if (kind.sprite) img.sprite = kind.sprite;
      img.color = kind.color;
    }
    setText(n.find(UNIT_POPUP_ITEM.label), this.loc.t("BATTLE_UNIT_DETAILS_EFFECT_NAME_DESC_FORMAT", this.loc.t(kind.nameKey), this.loc.t(kind.descKey)));
    const dur = n.find(UNIT_POPUP_ITEM.duration);
    setText(dur, durationText(e));
    const t = dur.component("Text");
    if (t) t.color = kind.color;
    setText(n.find(UNIT_POPUP_ITEM.stack), stackText(e, this.loc));
    return n;
  }
}

/** What the popup shows (tests and the end-to-end hook). */
export function unitPopupTexts(p: UnitPopup): { unit: number; name: string; rows: string[] } {
  const r = p.tree.root;
  return { unit: p.unit ?? -1, name: textOf(r.find(UNIT_POPUP.name)), rows: r.find(UNIT_POPUP.list).children.map((n) => textOf(n.find(UNIT_POPUP_ITEM.label))) };
}
