// A question before an action (restart a tower, forfeit a raid, spend a club's tickets): the original's dialog view
// (the app package's DialogViewV2; without the app package the guide's dialog, laid out alike: guide-dialog.ts) over
// the screen with the question, the action's button and CANCEL. The action's button runs it and closes the dialog;
// CANCEL closes it, and so does a tap on the scrim around it once the dialog has shown for half a second; any other
// tap does nothing while it is open. A question with a cost shows the cost button (the count and the cost item's
// icon) in place of the plain button, and what the player holds of that item. An alert has its OK only (the scrim
// closes it too). One question at a time: asking again replaces it.
import type { Assets } from "../content/assets";
import type { Loc } from "../content/loc";
import { realNow } from "../motion/clock";
import { tappedOutside } from "../ui/hit";
import { setActive, setText, textOf, type ImageRef, type UiNode, type UiTree } from "../ui/tree";
import { setTexture } from "./bind";
import { applyDialogBindings, DIALOG, DIALOG_VIEW } from "./guide-dialog";
import { sceneImages, type Scene } from "./view-canvas";

/** the original's confirm and alert dialog, in the app package's Resources */
export const DIALOG_V2_VIEW = "ui_view_dialogviewv2/dialogviewv2";
/** a tap on the scrim cancels only this long (seconds) after the dialog showed */
export const SCRIM_CANCEL_DELAY = 0.5;
const SCRIM = "Overlay Canvas/Scrim";
const BACKGROUND = "Overlay Canvas/Background";

export type DialogAssets = Pick<Assets, "prefab" | "image" | "hasPlayerData" | "playerPrefab">;

/** The confirm dialog's view: the app package's, else the guide's dialog (the same layout) for a session without it. */
export async function dialogTree(assets: Pick<Assets, "prefab" | "hasPlayerData" | "playerPrefab">): Promise<UiTree> {
  return (await assets.hasPlayerData()) ? assets.playerPrefab(DIALOG_V2_VIEW) : assets.prefab(DIALOG_VIEW);
}

const B = "Overlay Canvas/Background";
export const DIALOG_COST = {
  button: `${B}/Button Layout/CostButton`,
  label: `${B}/Button Layout/CostButton/Text`,
  count: `${B}/Button Layout/CostButton/Cost Text`,
  icon: `${B}/Button Layout/CostButton/Cost Text/Cost Image`,
  ownedIcon: `${B}/Owned Cost Item Image`,
  owned: `${B}/Owned Cost Item Text`,
} as const;

export interface Question {
  title?: string;
  text: string;
  /** the action's button (default: OK) */
  button?: string;
  /** an alert: its one button only closes it (no CANCEL) */
  alert?: boolean;
  /** the cancel button's label (default: CANCEL) */
  cancel?: string;
  /** the action on the cancel button's place and look, the cancel on the action button's (the original dialog's
   *  confirm-and-cancel swap: the battle's forfeit question) */
  swap?: boolean;
  /** the action costs this: the count shown, the cost item's icon, what the player holds */
  cost?: { count: string; icon: ImageRef | undefined; owned: string };
}

/** Binds the dialog for a question (labels localised by the caller, OK / CANCEL from `loc`). */
export function bindQuestion(tree: UiTree, q: Question, loc: Loc): void {
  const button = q.button ?? loc.t("DIALOG_OK");
  const cancel = q.alert ? "" : (q.cancel ?? loc.t("DIALOG_CANCEL"));
  applyDialogBindings(tree, { title: q.title ?? "", text: q.text, ...(q.swap ? { confirm: cancel, cancel: button } : { confirm: button, cancel }) });
  const root = tree.root;
  const cost = q.cost;
  setActive(root.find(DIALOG.confirm), !cost);
  for (const p of [DIALOG_COST.button, DIALOG_COST.owned, DIALOG_COST.ownedIcon]) setActive(root.find(p), !!cost);
  if (!cost) return;
  setText(root.find(DIALOG_COST.label), button);
  setText(root.find(DIALOG_COST.count), cost.count);
  setText(root.find(DIALOG_COST.owned), cost.owned);
  setActive(root.find(DIALOG_COST.icon), setTexture(root.find(DIALOG_COST.icon), cost.icon));
  setActive(root.find(DIALOG_COST.ownedIcon), setTexture(root.find(DIALOG_COST.ownedIcon), cost.icon));
}

/**
 * What a tap on the dialog does: its hits → the action, cancel, or nothing. `shownFor`: seconds since it showed (a tap
 * on the scrim cancels from SCRIM_CANCEL_DELAY on); `swap`: the question's buttons swapped (Question.swap).
 */
export function questionTap(tree: UiTree, on: readonly UiNode[], shownFor = Infinity, swap = false): "confirm" | "cancel" | null {
  const root = tree.root;
  const hit = (p: string) => root.find(p).active && on.includes(root.find(p));
  if (hit(swap ? DIALOG.cancel : DIALOG.confirm) || hit(DIALOG_COST.button)) return "confirm";
  if (hit(swap ? DIALOG.confirm : DIALOG.cancel)) return "cancel";
  if (shownFor >= SCRIM_CANCEL_DELAY && tappedOutside(on, root.find(SCRIM), root.find(BACKGROUND))) return "cancel";
  return null;
}

/** what the dialog shows (tests, the end-to-end hooks) */
export function questionTexts(tree: UiTree, swap = false): { title: string; text: string; button: string; cost: string | null } {
  const root = tree.root;
  const cost = root.find(DIALOG_COST.button).active;
  return {
    title: root.find(DIALOG.title).active ? textOf(root.find(DIALOG.title)) : "",
    text: textOf(root.find(DIALOG.text)),
    button: textOf(root.find(cost ? DIALOG_COST.label : swap ? DIALOG.cancelText : DIALOG.confirmText)),
    cost: cost ? textOf(root.find(DIALOG_COST.count)) : null,
  };
}

/** what the dialog needs of the screen it opens over */
export interface ConfirmHost {
  readonly scene: Scene | null | undefined;
  invalidate(): void;
  /** the hits of a tree of the scene */
  hitsIn(index: number, x: number, y: number): UiNode[];
}

export class ConfirmDialog {
  private tree: UiTree | null = null;
  private action: (() => void) | null = null;
  private cancelled: (() => void) | null = null;
  private asking = 0;
  private shownAt = 0;
  private swap = false;

  constructor(
    private readonly assets: DialogAssets,
    private readonly loc: Loc,
    private readonly host: ConfirmHost,
  ) {}

  get open(): boolean {
    return this.tree !== null;
  }

  /** what the open dialog shows (null: none) */
  texts(): ReturnType<typeof questionTexts> | null {
    return this.tree ? questionTexts(this.tree, this.swap) : null;
  }

  /** Shows the question; `then` runs when the player takes the action, `otherwise` when the dialog is closed without it. */
  async ask(q: Question, then: () => void, otherwise?: () => void): Promise<void> {
    const asking = ++this.asking;
    const tree = await dialogTree(this.assets);
    bindQuestion(tree, q, this.loc);
    const images = await sceneImages(this.assets, [tree]);
    const scene = this.host.scene;
    if (!scene || asking !== this.asking) {
      for (const img of images.values()) img.close();
      return;
    }
    this.close();
    for (const [k, v] of images) if (!scene.images.has(k)) scene.images.set(k, v);
    scene.trees.push(tree);
    this.tree = tree;
    this.swap = q.swap === true;
    this.action = then;
    this.cancelled = otherwise ?? null;
    this.shownAt = realNow(); // the scrim guard runs on the real clock: a dialog over a paused game still cancels
    this.host.invalidate();
  }

  /** An alert: the text and OK, which closes it. */
  alert(text: string): Promise<void> {
    return this.ask({ text, alert: true }, () => {});
  }

  /** the dialog's tree while it shows (none otherwise): a screen that builds its tree list again keeps it on top */
  shown(): UiTree[] {
    return this.tree ? [this.tree] : [];
  }

  close(): void {
    const scene = this.host.scene;
    const i = this.tree && scene ? scene.trees.lastIndexOf(this.tree) : -1;
    if (i >= 0) scene!.trees.splice(i, 1);
    const was = this.tree !== null;
    this.tree = null;
    this.action = null;
    this.cancelled = null;
    if (was) this.host.invalidate();
  }

  /** a tap: true when the dialog was open (it took the tap) */
  tap(x: number, y: number): boolean {
    const tree = this.tree;
    const scene = this.host.scene;
    if (!tree || !scene) return false;
    const what = questionTap(tree, this.host.hitsIn(scene.trees.indexOf(tree), x, y), realNow() - this.shownAt, this.swap);
    if (what === "confirm") {
      const action = this.action;
      this.close();
      action?.();
    } else if (what === "cancel") {
      const cancelled = this.cancelled;
      this.close();
      cancelled?.();
    }
    return true;
  }
}
