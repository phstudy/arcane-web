// Drawing parts of one view on their own (a view's background canvas behind a 3D stage, its overlay in front), and
// fetching only the images a rebound view newly draws.
import { answerAsView } from "./guide-targets";
import type { Assets } from "../content/assets";
import { imageKey, imageRefs, UiNode, type UiTree } from "../ui/tree";
import type { Scene } from "./view-canvas";

/** The part of a view at `path` as a tree of its own (the root keeps only that descendant). */
export function treeOf(view: UiTree, path: string): UiTree {
  const part = { ...view, root: new UiNode({ name: view.root.name, active: true, rect: null, components: [], children: [view.root.find(path)] }) };
  answerAsView(part, view);
  return part;
}

/** Fetches the images the trees draw that the scene does not hold yet; one that fails is left out. */
export async function fetchMissingImages(assets: Pick<Assets, "image">, scene: Scene, trees: UiTree[]): Promise<void> {
  const missing = new Map(trees.flatMap(imageRefs).filter((r) => !scene.images.has(imageKey(r))).map((r) => [imageKey(r), r] as const));
  await Promise.all(
    [...missing].map(async ([key, r]) => {
      try {
        scene.images.set(key, await assets.image(r.bundle, r.pathId));
      } catch (e) {
        console.warn(`image ${key}:`, e);
      }
    }),
  );
}
