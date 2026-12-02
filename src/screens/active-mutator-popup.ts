// The active mutators' details (ui_view_activemutatorpopupview): a header (hidden without one), the first mutator's
// icon, and every mutator's description, one after another with a blank line between. Opened by the arena lobby's
// mutator icon and an expedition boss room's mutator rows. The scrim and the close button close it. Paths start below
// the view's root and were read from the v29 prefab.
import type { Screen } from "../app";
import type { Loc } from "../content/loc";
import { tappedOutside } from "../ui/hit";
import { VerticalScroll } from "../ui/scroll";
import { setActive, setText, textOf, type UiTree } from "../ui/tree";
import { popupView, type Nav } from "./nav";
import { plainText } from "./squad-bindings";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";

declare global {
  interface Window {
    /** the active mutators popup, on pages opened with ?e2e */
    __arcaneMutators?: { header: string | null; text: string };
  }
}

export const MUTATOR_VIEW = "ui_view_activemutatorpopupview";
const W = "Overlay Canvas/Window";
export const MUTATOR_POPUP = {
  scrim: "Overlay Canvas/Scrim",
  window: W,
  header: `${W}/Header/Title`,
  icon: `${W}/Header/LtaBattleMutatorIcon`,
  iconData: `${W}/Header/LtaBattleMutatorIcon/DataImage`,
  iconDefault: `${W}/Header/LtaBattleMutatorIcon/DefaultImage`,
  close: `${W}/Close Button`,
  viewport: `${W}/Scroll Rect/Viewport`,
  text: `${W}/Scroll Rect/Viewport/TXT_BODY`,
} as const;

/** a mutator as the popup shows it: its description key */
export interface MutatorText {
  descKey: string;
}

/** the mutators' descriptions: each one's text, a blank line before the next (a mutator without one adds nothing) */
export function mutatorsText(mutators: readonly MutatorText[], loc: Pick<Loc, "t">): string {
  let out = "";
  mutators.forEach((m, i) => {
    if (!m.descKey) return;
    out += loc.t(m.descKey);
    if (i < mutators.length - 1) out += "\n\n";
  });
  return out;
}

export function applyMutatorBindings(view: UiTree, mutators: readonly MutatorText[], headerKey: string, loc: Pick<Loc, "t">): void {
  const root = view.root;
  const header = root.find(MUTATOR_POPUP.header);
  setActive(header, headerKey !== "");
  if (headerKey) setText(header, plainText(loc.t(headerKey)));
  // the mutator's own icon is not located yet: the icon's default picture shows
  setActive(root.find(MUTATOR_POPUP.iconData), false);
  setActive(root.find(MUTATOR_POPUP.iconDefault), true);
  setText(root.find(MUTATOR_POPUP.text), plainText(mutatorsText(mutators, loc)));
}

export const mutatorTexts = (view: UiTree) => {
  const header = view.root.find(MUTATOR_POPUP.header);
  return { header: header.active ? textOf(header) : null, text: textOf(view.root.find(MUTATOR_POPUP.text)) };
};

export const activeMutatorPopup = (mutators: readonly MutatorText[], headerKey: string) =>
  popupView((nav: Nav): Screen => {
    const session = nav.session;
    const view = new ViewCanvas<Scene & { trees: [UiTree] }>("active-mutators", "active mutators", true);
    let scroll: VerticalScroll | null = null;
    view.run(
      async () => {
        const tree = await session.assets.prefab(MUTATOR_VIEW);
        applyMutatorBindings(tree, mutators, headerKey, session.loc);
        scroll = new VerticalScroll(tree.root.find(MUTATOR_POPUP.viewport), tree.root.find(MUTATOR_POPUP.text));
        if (exposeForTests()) window.__arcaneMutators = mutatorTexts(tree);
        return { trees: [tree] as [UiTree], images: await sceneImages(session.assets, [tree]) };
      },
      "the active mutators",
      (e) => nav.log(e),
    );
    view.afterDraw = (laid) => scroll?.measure(laid[0]!);
    view.onPointer({
      drag: (dy) => scroll?.byPixels(-dy) && view.invalidate(),
      wheel: (dy) => scroll?.byPixels(dy) && view.invalidate(),
      tap(x, y) {
        const scene = view.scene;
        if (!scene) return;
        const root = scene.trees[0].root;
        const on = view.hitsIn(0, x, y);
        if (tappedOutside(on, root.find(MUTATOR_POPUP.scrim), root.find(MUTATOR_POPUP.window)) || on.includes(root.find(MUTATOR_POPUP.close))) nav.back();
      },
    });
    return {
      el: view.el,
      dispose() {
        view.dispose();
        delete window.__arcaneMutators;
      },
    };
  });
