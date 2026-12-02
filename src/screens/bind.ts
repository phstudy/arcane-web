// What every screen's bindings share: the list item a view's scroll rect names, images by gamedata icon name, and
// placeholders hidden with the reason they are hidden.
import type { Assets } from "../content/assets";
import { setActive, type ImageRef, type UiNode, type UiTree } from "../ui/tree";

/** a placeholder the original fills or hides at run time, hidden until its feature is wired */
export interface Hidden {
  path: string;
  why: string;
}

/** the scroll rects' field naming their list item prefab */
export const LIST_ITEM_FIELD = "_listItem";

/** The list item prefab the scroll rect at `scrollView` (a path under the view's root) names. */
export function listItemOf(view: UiTree, scrollView: string): UiNode {
  const key = view.root.find(scrollView).components.find((c) => c.prefabRefs?.[LIST_ITEM_FIELD])?.prefabRefs?.[LIST_ITEM_FIELD];
  const item = key ? view.prefabs[key] : undefined;
  if (!item) throw new Error(`${view.bundle}: ${scrollView} names no list item prefab (${LIST_ITEM_FIELD})`);
  return item;
}

const inlineItems = new WeakMap<UiTree, Map<string, UiNode>>();

/**
 * The list item of the scroll rect at `scrollView`: the prefab it names, or, when its list item is a node of the view
 * itself (the first child of its `Viewport/Content`, as some views keep it), that node, taken out of the list the
 * first time (later calls give the same node, also once the list was refilled or emptied).
 */
export function listItemIn(view: UiTree, scrollView: string): UiNode {
  const key = view.root.find(scrollView).components.find((c) => c.prefabRefs?.[LIST_ITEM_FIELD])?.prefabRefs?.[LIST_ITEM_FIELD];
  const named = key ? view.prefabs[key] : undefined;
  if (named) return named;
  let kept = inlineItems.get(view);
  if (!kept) inlineItems.set(view, (kept = new Map()));
  let item = kept.get(scrollView);
  if (!item) {
    const content = view.root.find(`${scrollView}/Viewport/Content`);
    item = content.children[0];
    if (!item) throw new Error(`${view.bundle}: ${scrollView} names no list item and its content holds none`);
    content.children = content.children.slice(1);
    kept.set(scrollView, item);
  }
  return item;
}

/** The prefab a component of `node` references by `field` (e.g. a world's tile archetype). */
export function prefabOf(view: UiTree, node: UiNode, field: string): UiNode {
  const key = node.components.find((c) => c.prefabRefs?.[field])?.prefabRefs?.[field];
  const item = key ? view.prefabs[key] : undefined;
  if (!item) throw new Error(`${view.bundle}: ${node.name} references no prefab as ${field}`);
  return item;
}

/** Puts a located image into a RawImage; false when the node has none or the image was not located. */
export function setTexture(node: UiNode, ref: ImageRef | undefined): boolean {
  const raw = node.component("RawImage");
  if (!raw || !ref) return false;
  raw.texture = { bundle: ref.bundle, pathId: ref.pathId };
  return true;
}

/** Shows a RawImage with the image, or hides it when the image was not located (an empty RawImage draws white). */
export function showTexture(node: UiNode, ref: ImageRef | undefined): void {
  setActive(node, setTexture(node, ref));
}

export function hide(root: UiNode, hidden: readonly Hidden[]): void {
  for (const h of hidden) setActive(root.find(h.path), false);
}

/** Locates gamedata icons ("<bundle>/<asset>") in the worker; one that cannot be found is left out. */
export async function locateIcons(assets: Pick<Assets, "named">, names: Iterable<string>): Promise<Map<string, ImageRef>> {
  const out = new Map<string, ImageRef>();
  await Promise.all(
    [...new Set(names)].map(async (icon) => {
      const at = icon.indexOf("/");
      if (at < 0) return;
      try {
        out.set(icon, await assets.named(icon.slice(0, at), icon.slice(at + 1)));
      } catch (e) {
        console.warn(`icon ${icon}:`, e);
      }
    }),
  );
  return out;
}

