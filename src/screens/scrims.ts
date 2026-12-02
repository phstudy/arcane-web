// The loading scrims (the app package's player data): a heavy or light scrim with its spinner over everything while a
// screen loads, and the backdrop scrim (the backdrop pattern) under it on a change of screen, as the original shows
// them on every change of game state: shown at once, the loading scrim fading in after its reveal delay, the
// backdrop scrim fading out when the new screen is ready. Server requests show the loading scrim with their own
// options while they are out (server-requests.ts RequestScrim). Without the app package nothing is drawn (each
// screen shows its own loading line).
import { cancelFrame, nextFrame } from "../frame-rate";
import type { Assets } from "../content/assets";
import { drawTree, loadImages, textMeasurer, type Images } from "../ui/draw";
import { drawCanvas } from "../ui/gl/layer";
import { layoutTree } from "../ui/layout";
import { loadTreeFonts } from "../ui/font-store";
import { loadTreeMaterials } from "../ui/materials";
import { refNode, type UiNode, type UiTree } from "../ui/tree";
import { takesPointer } from "../ui/hit";
import { DEFAULT_EASE, Ease, evaluate } from "../motion/ease";
import { motion, motionNow, tickMotion } from "../motion/clock";
import { ViewMotion } from "../motion/view-motion";
import { renderRatio } from "../prefs";
import type { RequestScrims } from "../server-requests";

export const LOADING_SCRIM_VIEW = "ui_view_loadingscrimview/loadingscrimview";
export const BACKDROP_SCRIM_VIEW = "ui_view_backdropscrimview/backdropscrimview";

/** a scrim's options, as a change of screen or a request asks for it */
export interface ScrimOptions {
  /** at full opacity at once (no reveal) */
  immediate?: boolean;
  /** the heavy scrim (else the light one) */
  heavy?: boolean;
  /** the backdrop scrim under it */
  backdrop?: boolean;
}

/** the options a change of game state shows the scrims with */
export const STATE_CHANGE: ScrimOptions = { heavy: true, backdrop: true };

/** A fade's timing as the view's serialized fields give it. */
export interface ScrimTiming {
  revealDelay: number;
  revealDuration: number;
  /** the backdrop scrim's fade out */
  hideDuration: number;
}

/** The loading scrim's opacity `t` seconds after it was shown: after its delay it fades in (in quad). */
export function loadingAlpha(t: number, timing: ScrimTiming, immediate: boolean): number {
  if (immediate) return 1;
  if (t < timing.revealDelay) return 0;
  return evaluate(Ease.InQuad, Math.min(t - timing.revealDelay, timing.revealDuration), timing.revealDuration);
}

/** The backdrop scrim's opacity: revealed like the loading scrim (the default ease); once hiding, from where it was to 0. */
export function backdropAlpha(t: number, timing: ScrimTiming, immediate: boolean, hiding: { at: number; from: number } | null): number {
  if (hiding) {
    const h = t - hiding.at;
    if (h >= timing.hideDuration) return 0;
    return hiding.from * (1 - evaluate(DEFAULT_EASE, h, timing.hideDuration));
  }
  if (immediate) return 1;
  if (t < timing.revealDelay) return 0;
  return evaluate(DEFAULT_EASE, Math.min(t - timing.revealDelay, timing.revealDuration), timing.revealDuration);
}

const num = (n: UiNode, k: string) => n.components.find((c) => c.numberRefs?.[k] !== undefined)?.numberRefs?.[k] ?? 0;

function viewBehaviour(root: UiNode, type: string): UiNode | undefined {
  if (root.components.some((c) => c.type === type)) return root;
  for (const c of root.children) {
    const hit = viewBehaviour(c, type);
    if (hit) return hit;
  }
  return undefined;
}

function groupOf(n: UiNode | undefined): { alpha: number } | undefined {
  return n?.components.find((c): c is Extract<typeof c, { kind: "CanvasGroup" }> => c.kind === "CanvasGroup" && c.enabled);
}

interface ScrimView {
  tree: UiTree;
  images: Images;
  timing: ScrimTiming;
  group: { alpha: number } | undefined;
  motion: ViewMotion;
}

/** The two scrims of the page and the overlay canvas they are drawn on. */
export class Scrims implements RequestScrims {
  private loading: (ScrimView & { light?: UiNode; heavy?: UiNode; label?: UiNode }) | null = null;
  private backdrop: ScrimView | null = null;
  /** the overlay canvas, made on first show */
  private overlay: HTMLCanvasElement | null = null;
  private shownAt = Number.NaN;
  private options: ScrimOptions = {};
  /** the loading scrim is shown */
  private loadingOn = false;
  /** the backdrop scrim is shown; `hiding` once it fades out */
  private backdropOn = false;
  private hiding: { at: number; from: number } | null = null;
  private frame = 0;
  private waiting: MutationObserver | null = null;

  private get canvas(): HTMLCanvasElement {
    if (!this.overlay) {
      this.overlay = document.createElement("canvas");
      this.overlay.className = "scrims";
      this.overlay.setAttribute("aria-hidden", "true");
    }
    return this.overlay;
  }

  /** the scrim views are loaded (the app package is imported): they show a screen's loading, not its own line */
  get loaded(): boolean {
    return this.loading !== null;
  }

  /** Loads the scrim views when the app package is imported. */
  async load(assets: Pick<Assets, "hasPlayerData" | "playerPrefab" | "image">): Promise<void> {
    if (!(await assets.hasPlayerData())) return;
    const view = async (path: string, behaviour: string): Promise<ScrimView & { holder: UiNode }> => {
      const tree = await assets.playerPrefab(path);
      await Promise.all([loadTreeFonts([tree]), loadTreeMaterials([tree])]);
      const images = await loadImages(assets, tree);
      const holder = viewBehaviour(tree.root, behaviour);
      if (!holder) throw new Error(`${path}: no view behaviour`);
      const timing = {
        revealDelay: num(holder, "_serializedFields.ScrimRevealDelay"),
        revealDuration: num(holder, "_serializedFields.RevealDuration"),
        hideDuration: num(holder, "_serializedFields.HideDuration"),
      };
      return { tree, images, timing, holder, group: groupOf(refNode(tree.root, holder, "_serializedFields.CanvasGroup")), motion: new ViewMotion(motion, tree) };
    };
    const l = await view(LOADING_SCRIM_VIEW, "LoadingScrimViewMonoBehaviour");
    const field = (f: string) => refNode(l.tree.root, l.holder, `_serializedFields.${f}`);
    this.loading = { ...l, light: field("LightScrim"), heavy: field("HeavyScrim"), label: field("LabelParent") };
    if (this.loading.label) this.loading.label.active = false; // no label until a request gives one
    this.backdrop = await view(BACKDROP_SCRIM_VIEW, "BackdropScrimViewMonoBehaviour");
  }

  unload(): void {
    this.stop();
    for (const v of [this.loading, this.backdrop]) {
      for (const img of v?.images.values() ?? []) img.close();
      v?.motion.dispose();
    }
    this.loading = this.backdrop = null;
  }

  /**
   * Shows the scrims (a change of screen: STATE_CHANGE): the loading scrim takes the options' weight and, unless it is
   * already shown (its reveal goes on), starts its reveal.
   */
  show(options: ScrimOptions): void {
    if (!this.loading) return;
    this.options = options;
    if (!this.loadingOn) this.shownAt = motionNow();
    this.loadingOn = true;
    if (this.loading.heavy) this.loading.heavy.active = !!options.heavy;
    if (this.loading.light) this.loading.light.active = !options.heavy;
    if (options.backdrop && this.backdrop) {
      this.backdropOn = true;
      this.hiding = null;
    }
    if (!this.canvas.isConnected) document.body.append(this.canvas);
    this.draw();
  }

  /** Hides the scrims: the loading scrim at once, the backdrop scrim fading out (at once when `immediate`). */
  hide(immediate = false): void {
    this.waiting?.disconnect();
    this.waiting = null;
    this.loadingOn = false;
    if (this.backdropOn && !this.hiding && this.backdrop) {
      if (immediate) this.backdropOn = false;
      else this.hiding = { at: motionNow(), from: backdropAlpha(motionNow() - this.shownAt, this.backdrop.timing, true, null) };
    }
    this.draw();
  }

  /**
   * A server request is out (server-requests.ts): the loading scrim shows with its options; when the request is done
   * every scrim hides, as the original's request callbacks hide all scrims: another request still out, or a change of
   * screen still loading, loses its scrim too.
   */
  request(options: ScrimOptions): () => void {
    this.show(options);
    let ended = false;
    return () => {
      if (ended) return;
      ended = true;
      this.hide();
    };
  }

  /**
   * A change of screen: the scrims show until `screen`'s views have loaded (or failed to: the `data-settled` attribute
   * its view canvases set). A screen without view canvases shows none.
   */
  untilReady(screen: HTMLElement): void {
    this.waiting?.disconnect();
    this.waiting = null;
    if (!this.loading || !(screen.matches(".view") || screen.querySelector(".view"))) {
      if (this.loadingOn || this.backdropOn) this.hide();
      return;
    }
    this.show(STATE_CHANGE);
    const settled = () => screen.matches("[data-settled]") || screen.querySelector("[data-settled]") !== null;
    if (settled()) return this.hide();
    this.waiting = new MutationObserver(() => settled() && this.hide());
    this.waiting.observe(screen, { subtree: true, attributes: true, attributeFilter: ["data-settled"] });
  }

  private stop(): void {
    if (this.frame) cancelFrame(this.frame);
    this.frame = 0;
    this.waiting?.disconnect();
    this.waiting = null;
    this.overlay?.remove();
  }

  private draw(): void {
    if (this.frame) cancelFrame(this.frame);
    this.frame = 0;
    const now = motionNow();
    const t = now - this.shownAt;
    if (this.hiding && this.backdrop && now - this.hiding.at >= this.backdrop.timing.hideDuration) {
      this.backdropOn = false;
      this.hiding = null;
    }
    if (!this.loadingOn && !this.backdropOn) return this.stop();
    tickMotion();
    const trees: { view: ScrimView; alpha: number }[] = [];
    if (this.backdropOn && this.backdrop) trees.push({ view: this.backdrop, alpha: backdropAlpha(t, this.backdrop.timing, true, this.hiding) });
    if (this.loadingOn && this.loading) trees.push({ view: this.loading, alpha: loadingAlpha(t, this.loading.timing, !!this.options.immediate) });
    // the scrims block the screen's input only where their views take the pointer (the loading scrim's input blocker;
    // the backdrop scrim has no raycaster: a tap while it fades out reaches the new screen)
    this.canvas.style.pointerEvents = trees.some((t) => takesPointer(t.view.tree.root)) ? "" : "none";
    const ratio = renderRatio(window.devicePixelRatio);
    this.canvas.width = Math.round(window.innerWidth * ratio);
    this.canvas.height = Math.round(window.innerHeight * ratio);
    const screen = { w: this.canvas.width, h: this.canvas.height };
    const measure = textMeasurer();
    drawCanvas(this.canvas, [0, 0, 0, 0], now, (batch) => {
      for (const { view, alpha } of trees) {
        if (view.group) view.group.alpha = alpha;
        view.motion.update();
        drawTree(batch, layoutTree(view.tree, screen, measure), view.images);
      }
    });
    this.frame = nextFrame(() => this.draw());
  }
}

/** the page's scrims */
export const scrims = new Scrims();
