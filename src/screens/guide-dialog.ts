// The guide's dialog (ui_view_tutorialdialogview): a title, a text, and a confirm button with an optional cancel
// button beside it. The guide's dialog steps use it; the confirm dialogs (confirm-dialog.ts) use the app package's
// dialog view, laid out alike, and this one only in a session without the app package.
import { setActive, setText, type UiTree } from "../ui/tree";
import { hide, type Hidden } from "./bind";

export const DIALOG_VIEW = "ui_view_tutorialdialogview";

const B = "Overlay Canvas/Background";
export const DIALOG = {
  title: `${B}/Title`,
  text: `${B}/Text`,
  cancel: `${B}/Button Layout/Cancel`,
  cancelText: `${B}/Button Layout/Cancel/Text`,
  confirm: `${B}/Button Layout/Button One`,
  confirmText: `${B}/Button Layout/Button One/Text`,
} as const;
export const DIALOG_HIDDEN: readonly Hidden[] = [
  { path: `${B}/Button Layout/CostButton`, why: "the guide's dialogs cost nothing" },
  { path: `${B}/Owned Cost Item Text`, why: "the guide's dialogs cost nothing" },
  { path: `${B}/Owned Cost Item Image`, why: "the guide's dialogs cost nothing" },
];

export interface DialogTexts {
  title: string;
  text: string;
  confirm: string;
  /** "": no cancel button */
  cancel: string;
}

export function applyDialogBindings(tree: UiTree, d: DialogTexts): void {
  const root = tree.root;
  hide(root, DIALOG_HIDDEN);
  setActive(root.find(DIALOG.title), !!d.title);
  setText(root.find(DIALOG.title), d.title);
  setText(root.find(DIALOG.text), d.text);
  setActive(root.find(DIALOG.confirm), true);
  setText(root.find(DIALOG.confirmText), d.confirm);
  setActive(root.find(DIALOG.cancel), !!d.cancel);
  setText(root.find(DIALOG.cancelText), d.cancel);
}
