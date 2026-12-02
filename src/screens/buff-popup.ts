// The status effect popup (ui_view_battlebufficonpressedpopupview): a status effect named by its name key (a link in an
// ability's description) shown with its icon in its colour, its name and its description from the view's own buff
// icon table. It shows while the press that opened it is held (its pop-in is the view's own motion). Paths start
// below the view's root and were read from the v29 prefab.
import type { Assets } from "../content/assets";
import type { Loc } from "../content/loc";
import { setText, type UiTree } from "../ui/tree";
import { BUFF_TABLE_FIELD, buffTable, type BuffKind, type BuffTable } from "./battle-buffs";

export const BUFF_POPUP_VIEW = "ui_view_battlebufficonpressedpopupview";
const C = "Overlay Canvas/Container";
export const BUFF_POPUP = { icon: `${C}/Image`, name: `${C}/Name`, description: `${C}/Description` } as const;

/** the popup's view and its buff icon table */
export interface BuffPopup {
  tree: UiTree;
  table: BuffTable;
}

export async function loadBuffPopup(assets: Pick<Assets, "prefab" | "viewData">): Promise<BuffPopup> {
  const tree = await assets.prefab(BUFF_POPUP_VIEW);
  return { tree, table: buffTable(await assets.viewData(BUFF_POPUP_VIEW, BUFF_TABLE_FIELD), tree) };
}

/** the table's row whose name key is `nameKey` (a link's id) */
export const buffByName = (table: BuffTable, nameKey: string): BuffKind | undefined => [...table.values()].find((k) => k.nameKey === nameKey);

/** Binds the effect named `nameKey`; false when the table has no such effect (the popup does not show). */
export function bindBuffPopup(p: BuffPopup, nameKey: string, loc: Pick<Loc, "t">): boolean {
  const kind = buffByName(p.table, nameKey);
  if (!kind) return false;
  const root = p.tree.root;
  const img = root.find(BUFF_POPUP.icon).component("Image");
  if (img) {
    if (kind.sprite) img.sprite = kind.sprite;
    img.color = kind.color;
  }
  setText(root.find(BUFF_POPUP.name), loc.t(kind.nameKey));
  setText(root.find(BUFF_POPUP.description), loc.t(kind.descKey));
  return true;
}

/** what the popup shows (tests) */
export function buffPopupTexts(tree: UiTree): { name: string; description: string } {
  const text = (p: string) => tree.root.find(p).component("Text")?.text ?? "";
  return { name: text(BUFF_POPUP.name), description: text(BUFF_POPUP.description) };
}
