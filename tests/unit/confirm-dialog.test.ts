// The confirm dialog: the app package's dialog view when there is one (the guide's dialog, laid out alike, without
// it); its buttons, and a tap on the scrim around it cancelling once it has shown for half a second.
import { describe, expect, test } from "vitest";
import { bindQuestion, DIALOG_COST, DIALOG_V2_VIEW, dialogTree, questionTap, questionTexts, SCRIM_CANCEL_DELAY } from "../../src/screens/confirm-dialog";
import { DIALOG, DIALOG_VIEW } from "../../src/screens/guide-dialog";
import { textOf, type UiTree } from "../../src/ui/tree";
import type { Loc } from "../../src/content/loc";
import { build, label, view } from "../support/ui-tree";

const dialog = () =>
  view(
    "dialog",
    build("DialogViewV2", {
      "Overlay Canvas/Scrim": [],
      "Overlay Canvas/Background": [],
      [DIALOG.text]: [label()],
      [DIALOG.title]: [label()],
      [DIALOG.cancelText]: [label()],
      [DIALOG.confirmText]: [label()],
      [DIALOG_COST.button]: [],
      [DIALOG_COST.owned]: [label()],
      [DIALOG_COST.ownedIcon]: [],
    }),
  );

describe("confirm dialog", () => {
  test("the app package's dialog view, else the guide's dialog", async () => {
    const asked: string[] = [];
    const tree = { root: build("x", {}) } as unknown as UiTree;
    const assets = (has: boolean) => ({
      hasPlayerData: async () => has,
      playerPrefab: async (p: string) => (asked.push(`player ${p}`), tree),
      prefab: async (p: string) => (asked.push(`set ${p}`), tree),
    });
    await dialogTree(assets(true));
    await dialogTree(assets(false));
    expect(asked).toEqual([`player ${DIALOG_V2_VIEW}`, `set ${DIALOG_VIEW}`]);
  });

  test("its buttons; the scrim around it cancels from half a second on; a tap on its window does nothing", () => {
    const tree = dialog();
    const at = (p: string) => tree.root.find(p);
    expect(questionTap(tree, [at(DIALOG.confirm), at("Overlay Canvas/Background")], 0)).toBe("confirm");
    expect(questionTap(tree, [at(DIALOG.cancel)], 0)).toBe("cancel");
    const scrim = [at("Overlay Canvas/Scrim")];
    expect(questionTap(tree, scrim, SCRIM_CANCEL_DELAY - 0.01)).toBe(null);
    expect(questionTap(tree, scrim, SCRIM_CANCEL_DELAY)).toBe("cancel");
    expect(questionTap(tree, [at(DIALOG.text), at("Overlay Canvas/Background"), at("Overlay Canvas/Scrim")], 5)).toBe(null);
  });

  test("a swapped question: the action on the cancel button (its place and look), its own cancel label on the other", () => {
    const tree = dialog();
    const at = (p: string) => tree.root.find(p);
    const loc = { t: (k: string) => k } as unknown as Loc;
    bindQuestion(tree, { text: "SURE?", button: "YES FORFEIT", cancel: "DON'T FORFEIT", swap: true }, loc);
    expect([textOf(at(DIALOG.cancelText)), textOf(at(DIALOG.confirmText))]).toEqual(["YES FORFEIT", "DON'T FORFEIT"]);
    expect(questionTexts(tree, true).button).toBe("YES FORFEIT");
    expect(questionTap(tree, [at(DIALOG.cancel)], 0, true)).toBe("confirm");
    expect(questionTap(tree, [at(DIALOG.confirm)], 0, true)).toBe("cancel");
    bindQuestion(tree, { text: "SURE?" }, loc);
    expect([textOf(at(DIALOG.cancelText)), textOf(at(DIALOG.confirmText))]).toEqual(["DIALOG_CANCEL", "DIALOG_OK"]);
  });
});
