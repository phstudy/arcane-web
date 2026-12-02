// The wipe between a battle and the screens around it (ui_view_battlestatetransitionview), bound onto its view: the
// band (the view's tween rect) at its offset times its travel, its images (the view's tween images) in the show or
// hide gradient's colour, the loading spinner (shown while something loads under the band) at its opacity. The
// motion itself is the original's (src/motion/battle-wipe.ts), on the battle screen's motion clock.
import { WIPE_TRAVEL_EXTRA, WipeMotion, type WipePhase } from "../motion/battle-wipe";
import { evalGradient, gradientField, type Gradient } from "../motion/gradient";
import type { Motion } from "../motion/tween";
import { graphicOf } from "../motion/ui";
import { refNode, setActive, type UiNode, type UiTree } from "../ui/tree";

export const TRANSITION_VIEW = "ui_view_battlestatetransitionview";

const O = "Overlay Canvas";
/** fallbacks by path, for a view whose behaviour does not name them */
export const WIPE = {
  scrim: `${O}/Scrim`,
  spinner: `${O}/Loading Spinner Root`,
} as const;
const FIELDS = "_serializedFields";

export type { WipePhase };

/** the view's parts its behaviour names */
interface Parts {
  band: UiNode;
  images: UiNode[];
  spinner: UiNode;
  show: Gradient | null;
  hide: Gradient | null;
}

function partsOf(view: UiTree): Parts {
  const root = view.root;
  const behaviour = root.components.find((c) => c.nodeRefs?.[`${FIELDS}.TweenRect`]);
  const images: UiNode[] = [];
  for (let i = 0; behaviour?.nodeRefs?.[`${FIELDS}.TweenImages.${i}`]; i++) {
    const n = refNode(root, root, `${FIELDS}.TweenImages.${i}`);
    if (n) images.push(n);
  }
  const band = refNode(root, root, `${FIELDS}.TweenRect`) ?? root.find(WIPE.scrim);
  return {
    band,
    images: images.length ? images : [band, ...band.children],
    spinner: root.find(WIPE.spinner),
    show: behaviour ? gradientField(behaviour, `${FIELDS}.ShowGradient`) : null,
    hide: behaviour ? gradientField(behaviour, `${FIELDS}.HideGradient`) : null,
  };
}

export class Wipe {
  private readonly motion: WipeMotion;
  private parts: { view: UiTree; parts: Parts } | null = null;
  /** something loads under the band (the spinner shows) */
  loading = false;

  constructor(clock: Motion) {
    this.motion = new WipeMotion(clock);
  }

  get state(): WipePhase {
    return this.motion.state;
  }
  /** the band covers the whole screen */
  get covers(): boolean {
    return this.motion.covers;
  }
  /** the band's offset in units of its travel: -1 left of the screen, 0 covering it, 1 right of it */
  get offset(): number {
    return this.motion.band.v;
  }
  /** the spinner's opacity */
  get spinner(): number {
    return this.motion.spinner.v;
  }

  show(): void {
    this.motion.show();
  }
  /** covers at once */
  cover(): void {
    this.motion.cover();
  }
  hide(): void {
    this.motion.hide();
  }

  /** Binds the frame onto the view (`bandWidth`: the band's width in canvas units); false when the wipe is gone. */
  apply(view: UiTree, bandWidth: number): boolean {
    if (this.motion.state === "gone") return false;
    if (this.parts?.view !== view) this.parts = { view, parts: partsOf(view) };
    const p = this.parts.parts;
    if (p.band.rect) p.band.rect.anchoredPosition.x = this.offset * (bandWidth + WIPE_TRAVEL_EXTRA);
    const g = this.motion.hiding ? p.hide : p.show;
    if (g)
      for (const n of p.images) {
        const c = graphicOf(n)?.color;
        if (c) evalGradient(g, this.motion.colors.v, c);
      }
    setActive(p.spinner, this.loading);
    const group = p.spinner.component("CanvasGroup");
    if (group) group.alpha = this.spinner;
    return true;
  }
}
