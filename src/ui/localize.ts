// A view's fixed texts as the view shows them once it initializes: each label its localized-fields list names (the Loc
// key extraction put on the label, `UiText.locKey`) shows that key's text in the player's language. The prefab's own
// text on those labels is an editor placeholder. A screen's bindings run after this and may overwrite any of them with
// dynamic texts (a level, a count).
import type { UiNode, UiTree } from "./tree";

/** what localizing needs from the content set's localization (`Loc`) */
export interface Localizer {
  t(key: string): string;
  /** the language shown (a Loc file's language name), when known: its primary font goes on the views (font-mapping.ts) */
  readonly language?: string;
}

function localizeNode(node: UiNode, loc: Localizer): void {
  for (const c of node.components) if (c.kind === "Text" && c.locKey) c.text = loc.t(c.locKey);
  for (const child of node.children) localizeNode(child, loc);
}

/** Sets every listed label of the view (and of the prefabs it references) to its Loc key's text; returns the tree. */
export function localizeView(tree: UiTree, loc: Localizer): UiTree {
  localizeNode(tree.root, loc);
  for (const p of Object.values(tree.prefabs)) localizeNode(p, loc);
  return tree;
}
