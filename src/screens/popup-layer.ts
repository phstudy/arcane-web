// A popup drawn over a screen's own views (an information popup a tap opens): its tree goes on top of the scene's
// trees with its images; a tap on one of the buttons its view lists as closing it (its scrim, its close button) closes
// it, and a popup whose view lists none closes on any tap (the screen's own views take no tap meanwhile). One popup at
// a time; opening another replaces it.
import { closeHandlers, tappedCloseHandler } from "../ui/hit";
import type { UiNode, UiTree } from "../ui/tree";
import type { Scene } from "./view-canvas";

/** what the layer needs of the screen's canvas */
export interface PopupHost {
  readonly scene: Scene | null | undefined;
  invalidate(): void;
}

export class PopupLayer {
  private shown: UiTree | null = null;

  constructor(private readonly host: PopupHost) {}

  /** the open popup */
  get tree(): UiTree | null {
    return this.shown;
  }

  open(tree: UiTree, images: Scene["images"]): void {
    const scene = this.host.scene;
    if (!scene) {
      for (const img of images.values()) img.close();
      return;
    }
    this.close();
    for (const [k, v] of images) if (!scene.images.has(k)) scene.images.set(k, v);
    scene.trees.push(tree);
    this.shown = tree;
    this.host.invalidate();
  }

  close(): void {
    const scene = this.host.scene;
    if (!this.shown || !scene) return;
    const i = scene.trees.lastIndexOf(this.shown);
    if (i >= 0) scene.trees.splice(i, 1);
    this.shown = null;
    this.host.invalidate();
  }

  /** a tap (`hits`: what it lands on in the popup's tree): true when a popup was open (the tap goes no further) */
  tap(hits: readonly UiNode[]): boolean {
    const shown = this.shown;
    if (!shown) return false;
    if (!closeHandlers(shown).length || tappedCloseHandler(shown, hits)) this.close();
    return true;
  }
}
