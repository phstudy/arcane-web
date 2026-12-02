// An item's secondary info (ui_view_storeitemsecondaryinfoview): one text popup over the store, opened by the title
// button of a card that carries a bundle description (the magic leap and Sorcery Surge cards). Its text is the item's
// bundle description, its button says OK; only the button closes it (a tap on the scrim or the text does nothing).
import type { Session } from "../app";
import { setText, textOf, type UiNode, type UiTree } from "../ui/tree";
import { tappedCloseHandler, within } from "../ui/hit";
import { sceneImages, type Scene } from "./view-canvas";

export const SECONDARY_INFO_VIEW = "ui_view_storeitemsecondaryinfoview";

export const SECONDARY_INFO = {
  scrim: "Overlay Canvas/Scrim",
  /** the window (its text and button) */
  window: "Overlay Canvas/Info",
  text: "Overlay Canvas/Info/Scroll/Restriction Text Scroll View/Viewport/Description Area/Description",
  button: "Overlay Canvas/Info/Button Holder/ActionButton",
  buttonLabel: "Overlay Canvas/Info/Button Holder/ActionButton/Text",
} as const;

/** Fills the popup: the description and the OK button's label. */
export function bindSecondaryInfo(tree: UiTree, text: string, ok: string): void {
  setText(tree.root.find(SECONDARY_INFO.text), text);
  setText(tree.root.find(SECONDARY_INFO.buttonLabel), ok);
}

/** Whether a tap on these nodes closes the popup: its button (the prefab's one close handler; the scrim is none). */
export function secondaryInfoCloses(tree: UiTree, on: readonly UiNode[]): boolean {
  return within(tree.root.find(SECONDARY_INFO.button), on as UiNode[]) || tappedCloseHandler(tree, on);
}

export interface SecondaryInfoHost {
  readonly scene: Scene | null | undefined;
  invalidate(): void;
  hitsIn(index: number, x: number, y: number): UiNode[];
}

export class SecondaryInfoPopup {
  private tree: UiTree | null = null;
  private opening = 0;

  constructor(
    private readonly session: Pick<Session, "assets" | "loc">,
    private readonly host: SecondaryInfoHost,
  ) {}

  get open(): boolean {
    return this.tree !== null;
  }

  /** the shown text (tests) */
  text(): string | null {
    return this.tree ? textOf(this.tree.root.find(SECONDARY_INFO.text)) : null;
  }

  /** Opens the popup with this text key's text. */
  async show(textKey: string): Promise<void> {
    const opening = ++this.opening;
    const tree = await this.session.assets.prefab(SECONDARY_INFO_VIEW);
    bindSecondaryInfo(tree, this.session.loc.t(textKey), this.session.loc.t("DIALOG_OK"));
    const images = await sceneImages(this.session.assets, [tree]);
    const scene = this.host.scene;
    if (!scene || opening !== this.opening) {
      for (const img of images.values()) img.close();
      return;
    }
    this.close();
    for (const [k, v] of images) if (!scene.images.has(k)) scene.images.set(k, v);
    else v.close();
    scene.trees.push(tree);
    this.tree = tree;
    this.host.invalidate();
  }

  close(): void {
    const scene = this.host.scene;
    const i = this.tree && scene ? scene.trees.lastIndexOf(this.tree) : -1;
    if (i >= 0) scene!.trees.splice(i, 1);
    const was = this.tree !== null;
    this.tree = null;
    if (was) this.host.invalidate();
  }

  /** a tap while open: true when the popup took it (the screen below takes no tap meanwhile) */
  tap(x: number, y: number): boolean {
    const tree = this.tree;
    const scene = this.host.scene;
    if (!tree || !scene) return false;
    if (secondaryInfoCloses(tree, this.host.hitsIn(scene.trees.indexOf(tree), x, y))) this.close();
    return true;
  }
}
