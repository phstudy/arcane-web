// What every 2D screen shares: its views (prefab trees) drawn on one canvas that fills the screen, redrawn at most once
// per frame when asked, a status line while it loads, pointer input in canvas pixels (tap, drag, wheel) and
// hit testing on the last drawn layout. The scene loads once; a screen left before it lands frees it unseen.
import { cancelFrame, nextFrame } from "../frame-rate";
import type { Assets } from "../content/assets";
import { countDraw, drawTree, labelLinks, loadImages, textMeasurer, type Images } from "../ui/draw";
import { drawCanvas, drawnMoving } from "../ui/gl/layer";
import { loadTreeMaterials, materials } from "../ui/materials";
import { fonts, loadTreeFonts } from "../ui/font-store";
import { hits, raycast } from "../ui/hit";
import { layoutTree, type CanvasDepth, type LaidOut, type Matrix, type MeasureText } from "../ui/layout";
import type { SoundHook, UiNode, UiOf, UiTree } from "../ui/tree";
import { renderRatio } from "../prefs";
import { activeBadges, applyBadges, onBadges, type ShownBadge } from "../badges/apply";
import { canvasGuide } from "./guide-hooks";
import { sound } from "../audio/sound";
import { clickSounds, ViewSounds } from "../audio/ui-sounds";
import { isInteractable } from "./button-state";
import { frameStep, motion, motionNow, realNow, tickMotion } from "../motion/clock";
import { DragInertia } from "../ui/scroll-inertia";
import { ViewMotion } from "../motion/view-motion";
import { ViewSequences, type ViewSequenceHost, type ViewStageBinding } from "./view-sequencer";
import { Squishes } from "../motion/squish";
import type { Tween } from "../motion/tween";
import { globalBackdrop } from "./backdrop";
import { scrims } from "./scrims";
import type { StageBackdrop } from "../three/stage-backdrop";

/** the screens' colour where the app package's backdrop view is not drawn: that view's default pattern background */
export const BACKGROUND = "#1a1628";
/** BACKGROUND as the UI layer clears to (rgba 0..1) */
const CLEAR = [0x1a / 255, 0x16 / 255, 0x28 / 255, 1];
/** BACKGROUND as a camera's clear colour under a view's part drawn behind its stage (rgb 0..1) */
export const BACKGROUND_RGB: readonly [number, number, number] = [CLEAR[0]!, CLEAR[1]!, CLEAR[2]!];
const TRANSPARENT = [0, 0, 0, 0];
/** the game's drag threshold: 10 density-independent pixels (a 160 dpi pixel), never under 10 device pixels */
const DRAG_THRESHOLD_DP = 10;

/** how far (CSS px, a page's density-independent pixel) a press travels before it is a drag, not a tap, on a screen of
 *  `dpr` device pixels per CSS pixel */
export function dragThreshold(dpr: number): number {
  const ratio = dpr > 0 ? dpr : 1;
  return Math.max(DRAG_THRESHOLD_DP, DRAG_THRESHOLD_DP * ratio) / ratio;
}

/** a press that travelled `dx`, `dy` CSS px from where it started is a drag (the distance, as the game's input module measures it) */
export const isDrag = (dx: number, dy: number, dpr: number): boolean => Math.hypot(dx, dy) >= dragThreshold(dpr);
/** a wheel "line" in CSS px (Firefox reports lines) */
const WHEEL_LINE = 16;

/** the end-to-end test opens the page with ?e2e to read what the canvases show */
export const exposeForTests = () => new URLSearchParams(location.search).has("e2e");

/** Where a node of the shown 2D screen was last drawn: its centre in page CSS pixels, and whether that centre lies on
 *  the canvas and on the page (a node scrolled out of view, or a canvas pushed out of the page, is not). */
export interface Located {
  x: number;
  y: number;
  onScreen: boolean;
  /** its rect's drawn width and height in page CSS pixels (its scale and its ancestors' included) */
  w: number;
  h: number;
  /** its opacity from the canvas groups above and on it */
  alpha: number;
}

declare global {
  interface Window {
    /** on pages opened with ?e2e: where node `path` of tree `tree` (negative: from the top, -1 the topmost, e.g. a popup)
     *  of the shown 2D screen is drawn (null: not drawn, or
     *  no such node), so the end-to-end test taps what a player would tap. A path segment "#n" is the n-th child
     *  (copies of one archetype share their name). */
    __arcaneLocate?: (tree: number, path: string) => Located | null;
    /** on pages opened with ?e2e: the links in the top screen's labels of tree `tree`, their middles on the page */
    __arcaneLinks?: (tree: number) => { id: string; x: number; y: number }[];
    /** on pages opened with ?e2e: what the shown 2D screen draws (its views' bundles, bottom first, and the labels
     *  drawn with text), for the verification CLI (tools/web) and the tests */
    __arcaneShown?: () => ShownView;
    /** on pages opened with ?e2e: every live 2D screen's node trees as they stand (structure check: what is active,
     *  where it is laid out, the text and sprite it shows) */
    __arcaneStructure?: () => TreeStructure[];
    /** on pages opened with ?e2e: the red badges the last draw of the shown 2D screen showed (badges/apply.ts) */
    __arcaneBadges?: ShownBadge[];
    /** on pages opened with ?e2e: whether the last opaque screen drawn drew the global backdrop under its views, and why not */
    __arcaneBackdrop?: { drawn: boolean; shown: boolean; loaded: boolean };
  }
}

/** one view's node tree as it stands: every node by its path (names below the view's root; the k-th sibling of the same
 *  name gets "[k]", k from 1), whether it is active itself, where it is laid out (fractions of its root canvas's rect:
 *  x0, y0, x1, y1, y down; none: not laid out), its canvas groups' opacity, its label's text, its image's sprite name ("?": a sprite whose name the
 *  content does not keep) and colour (0-255) */
export interface TreeStructure {
  bundle: string;
  nodes: { path: string; active: boolean; rect?: [number, number, number, number]; alpha?: number; text?: string; sprite?: string | null; color?: [number, number, number, number] }[];
}

/**
 * One view's tree as TreeStructure, from its layout `laid`. A node's label and image are read whether their components
 * are enabled or not (a badge at 0 keeps its node and its sprite, only
 * its image is off).
 */
export function treeStructure(t: UiTree, laid: readonly LaidOut[]): TreeStructure {
  const at = new Map(laid.map((l) => [l.node, l]));
  const nodes: TreeStructure["nodes"] = [];
  let frame: { x: number; y: number; w: number; h: number } | null = null;
  const visit = (n: UiNode, path: string): void => {
    const l = at.get(n);
    if (!frame && l && n.component("Canvas")) frame = l.rect;
    const entry: TreeStructure["nodes"][number] = { path, active: n.active };
    if (l) entry.alpha = Math.round(l.alpha * 1000) / 1000; // the canvas groups' opacity on and above it
    if (l && frame) {
      const f: { x: number; y: number; w: number; h: number } = frame;
      const r4 = (v: number) => Math.round(v * 10000) / 10000;
      entry.rect = [r4((l.rect.x - f.x) / f.w), r4((l.rect.y - f.y) / f.h), r4((l.rect.x + l.rect.w - f.x) / f.w), r4((l.rect.y + l.rect.h - f.y) / f.h)];
    }
    const text = n.components.find((c): c is UiOf<"Text"> => c.kind === "Text");
    if (text) entry.text = text.text;
    const image = n.components.find((c): c is UiOf<"Image"> => c.kind === "Image");
    // "?": a sprite whose name the content does not keep (only sheet sprites carry theirs)
    if (image) entry.sprite = image.sprite ? (image.sprite.name ?? "?") : null;
    const color = (image ?? text)?.color;
    if (color) entry.color = color.map((c) => Math.round(c * 255)) as [number, number, number, number];
    nodes.push(entry);
    const seen = new Map<string, number>();
    for (const c of n.children) {
      const k = seen.get(c.name) ?? 0;
      seen.set(c.name, k + 1);
      const name = k ? `${c.name}[${k}]` : c.name;
      visit(c, path ? `${path}/${name}` : name);
    }
  };
  visit(t.root, "");
  return { bundle: t.bundle, nodes };
}

/** what the topmost 2D screen draws: its views' bundles (bottom first) and each label drawn with text, with the node path
 *  __arcaneLocate takes and where its middle is on the page */
export interface ShownView {
  trees: string[];
  labels: { tree: number; path: string; text: string; x: number; y: number; onScreen: boolean }[];
}

/** node `node`'s path below its tree's root `root`, as __arcaneLocate reads it ("#n" where a sibling before it has its name) */
function pathBelow(root: UiNode, node: UiNode): string {
  const names: string[] = [];
  for (let at: UiNode | null = node; at && at !== root; at = at.parent) {
    const parent = at.parent;
    const index = parent ? parent.children.indexOf(at) : -1;
    const shared = parent ? parent.children.slice(0, index).some((c) => c.name === at!.name) : false;
    names.unshift(shared ? `#${index}` : at.name);
  }
  return names.join("/");
}

/** the canvases of the screens shown, bottom first (a popup view's over the screen under it): the top one is the one the
 *  player sees and taps, so the test hooks follow it */
const live: ViewCanvas<Scene>[] = [];

/** the test hooks follow the topmost canvas shown */
function exposeTop(): void {
  const top = live.at(-1);
  if (top) {
    window.__arcaneLocate = top.locate;
    window.__arcaneLinks = top.links;
    window.__arcaneShown = top.shown;
    window.__arcaneStructure = () => live.flatMap((c) => c.structure());
  } else {
    delete window.__arcaneStructure;
    delete window.__arcaneLocate;
    delete window.__arcaneLinks;
    delete window.__arcaneShown;
  }
}

export interface Scene {
  /** drawn in order */
  trees: UiTree[];
  images: Images;
}

/**
 * A part of a view drawn on a canvas of its own under the view's 3D stage: a canvas the view's world camera films
 * behind everything its scene shows, so it shows over the camera's clear colour and under the 3D objects. `node` and
 * everything below it go there instead of the view's canvas. A screen space camera canvas is laid out with its tree,
 * over the screen (`filmed` undefined: flat; `filmed.depth`: its parts off its plane as its camera sees them); a world
 * space canvas is laid out where the camera sees it (`filmed`; null: not placed yet, nothing drawn).
 */
export interface BehindStage {
  node: UiNode;
  canvas: HTMLCanvasElement | OffscreenCanvas;
  /** the colour under it (the filming camera's clear colour; until known, transparent) */
  clear: readonly number[];
  filmed?: FilmedCanvas | null;
  /** goes up each time it is drawn (the stage uploads it again) */
  version: number;
}

/** where a camera sees a world space canvas: its rect space to screen pixels, and its depth (layout.ts layoutTree); a
 *  screen space camera canvas: its depth only (it covers the screen) */
export interface FilmedCanvas {
  toScreen?: Matrix;
  depth?: CanvasDepth;
}

/** a view's part drawn behind its stage: what the stage draws as its background (three/stage-backdrop.ts) */
export interface BehindStageHandle extends StageBackdrop {
  /** a world space canvas: where the camera sees it now (null: not on the stage) */
  film(filmed: FilmedCanvas | null): void;
}

const sameFilm = (a: FilmedCanvas | null, b: FilmedCanvas | null): boolean =>
  a === b || (!!a && !!b && (a.toScreen ?? []).every((v, i) => v === b.toScreen?.[i]) && !a.toScreen === !b.toScreen && a.depth?.depth === b.depth?.depth && a.depth?.unit === b.depth?.unit && a.depth?.centre.x === b.depth?.centre.x && a.depth?.centre.y === b.depth?.centre.y);

/** `n` is `node` or below it */
function within(n: UiNode, node: UiNode): boolean {
  for (let at: UiNode | null = n; at; at = at.parent) if (at === node) return true;
  return false;
}

/** the layouts the view's canvas draws, and the ones the canvas behind the stage draws */
function splitLaid(laid: readonly LaidOut[][], behind: BehindStage | null, measure: MeasureText): { front: readonly LaidOut[][]; back: LaidOut[] } {
  if (!behind) return { front: laid, back: [] };
  // the part is not drawn with the view (when one of its trees holds it)
  return { front: laid.map((l) => l.filter((o) => !within(o.node, behind.node))), back: behindLaid(behind, measure) };
}

/** the part behind the stage laid out: a screen space camera canvas over the screen, a world space canvas where its
 *  camera sees it (nothing while it is not placed) */
function behindLaid(behind: BehindStage, measure: MeasureText): LaidOut[] {
  const screen = { w: behind.canvas.width, h: behind.canvas.height };
  if (behind.filmed === undefined) return layoutTree({ root: behind.node }, screen, measure);
  if (!behind.filmed) return [];
  return layoutTree({ root: behind.node, ...behind.filmed }, screen, measure);
}

function drawBehind(behind: BehindStage | null, back: readonly LaidOut[], images: Scene["images"]): void {
  if (!behind) return;
  if (!behind.canvas.width) return;
  drawCanvas(behind.canvas, behind.clear, motionNow(), (batch) => drawTree(batch, back, images));
  behind.version++;
}

/** Draws the scene over the whole canvas (its pixel size) on the UI layer; the layouts, one per tree. `transparent`: over a
 *  clear canvas (a 3D world shows through), else over BACKGROUND. `behind`: a part drawn on the canvas under the stage. */
export function drawScene(canvas: HTMLCanvasElement | OffscreenCanvas, scene: Scene, transparent = false, behind: BehindStage | null = null): LaidOut[][] {
  const screen = { w: canvas.width, h: canvas.height };
  const measure = textMeasurer();
  const started = performance.now();
  const out = scene.trees.map((tree) => layoutTree(tree, screen, measure));
  const { front, back } = splitLaid(out, behind, measure);
  drawCanvas(canvas, transparent ? TRANSPARENT : CLEAR, motionNow(), (batch) => {
    if (!transparent) drawBackdrop(batch, screen, measure);
    for (const l of front) drawTree(batch, l, scene.images);
  });
  drawBehind(behind, back, scene.images);
  countDraw(performance.now() - started);
  return out;
}

/** Draws the scene again with its last layouts (nothing was bound, moved or resized since: only self-moving content
 *  such as particles and animated shaders changes), skipping the layout. */
export function redrawScene(canvas: HTMLCanvasElement | OffscreenCanvas, scene: Scene, laid: readonly LaidOut[][], transparent = false, behind: BehindStage | null = null): void {
  const started = performance.now();
  const { front, back } = splitLaid(laid, behind, textMeasurer());
  drawCanvas(canvas, transparent ? TRANSPARENT : CLEAR, motionNow(), (batch) => {
    if (!transparent) drawBackdrop(batch, { w: canvas.width, h: canvas.height }, textMeasurer());
    for (const l of front) drawTree(batch, l, scene.images);
  });
  drawBehind(behind, back, scene.images);
  countDraw(performance.now() - started);
}

/** The global backdrop (backdrop.ts) under an opaque screen's views, when the screen's state shows it. */
function drawBackdrop(batch: Parameters<typeof drawTree>[0], screen: { w: number; h: number }, measure: ReturnType<typeof textMeasurer>): void {
  const view = globalBackdrop.frame(screen.w, screen.h);
  if (exposeForTests()) window.__arcaneBackdrop = { drawn: view !== null, shown: globalBackdrop.shown, loaded: globalBackdrop.view !== null };
  if (view) drawTree(batch, layoutTree(view.tree, screen, measure), view.images);
}

/** Fetches every image the trees draw, and loads the fonts their labels draw with. */
export async function sceneImages(assets: Pick<Assets, "image">, trees: UiTree[]): Promise<Images> {
  await Promise.all([loadTreeFonts(trees), loadTreeMaterials(trees)]);
  const images: Images = new Map();
  for (const tree of trees) for (const [k, v] of await loadImages(assets, tree)) images.set(k, v);
  return images;
}

export function freeScene(scene: Scene): void {
  for (const img of scene.images.values()) img.close();
}

export interface PointerHandlers {
  /** a press released without dragging, at canvas pixel (x, y) */
  tap?(x: number, y: number): void;
  /** the pointer moved `dy` canvas pixels down and `dx` right while pressed (negative: up / left) */
  drag?(dy: number, dx: number): void;
  /** the wheel turned `dy` canvas pixels (positive: towards the content below) */
  wheel?(dy: number): void;
  /** a press began at canvas pixel (x, y) (before it is known to be a tap or a drag) */
  press?(x: number, y: number): void;
  /** the press ended (released or cancelled), after any drag and before its tap */
  release?(): void;
}

export class ViewCanvas<S extends Scene> {
  readonly el = document.createElement("div");
  readonly canvas = document.createElement("canvas");
  private readonly status = document.createElement("p");
  private readonly message = document.createElement("p");
  scene: S | undefined;
  /** the layouts of the last draw, one per tree */
  laid: LaidOut[][] = [];
  private disposed = false;
  private frame = 0;
  /** something changed since the last draw (bound, moved, resized): the next draw lays the views out again */
  private changed = true;
  /** the views' enable / start / disable sounds as they are drawn */
  private readonly sounds = new ViewSounds((hooks, event) => this.playSounds(hooks, event));
  /** how the views' event sounds play (a view whose code plays its music itself replaces it) */
  playSounds: (hooks: readonly SoundHook[], event: string) => void = (hooks, event) => sound.hooks(hooks, event);
  private readonly observer: ResizeObserver;
  private readonly stopBadges: () => void;
  private readonly stopFonts: () => void;
  private readonly stopMaterials: () => void;
  /** the views' own motion (their prefabs' tweens, popups' pop-in), per tree */
  private readonly viewMotion = new Map<UiTree, ViewMotion>();
  /** each drawn tree's sequencers (made when a screen first plays one) */
  private readonly viewSequences = new Map<UiTree, ViewSequences>();
  /** the screen's own tweens of its views (play) */
  private readonly tweens: Tween[] = [];
  /** the buttons' press feedback */
  private readonly squishes = new Squishes();
  /** the motion clock's time at the last draw */
  private motionAt = Number.NaN;
  /** the motion clock's real time at the last animation step */
  private realAt = 0;
  /** called after each draw with its layouts (e.g. to measure a scroll range) */
  afterDraw: (laid: LaidOut[][]) => void = () => {};

  constructor(
    className: string,
    label: string,
    /** the views are drawn over whatever is behind the canvas (the battle's 3D world); underlay() sets it too */
    private transparent = false,
  ) {
    this.el.className = `screen view ${className}`;
    this.canvas.setAttribute("aria-label", label);
    this.status.className = "status";
    this.status.textContent = "Loading…";
    // the loading scrim shows a screen's loading; without the app package (no scrims) the screen says it itself
    this.el.append(this.canvas);
    if (!scrims.loaded) this.el.append(this.status);
    this.observer = new ResizeObserver(() => this.fit());
    this.observer.observe(this.el);
    this.stopBadges = onBadges(() => this.invalidate()); // the badges follow the session's model (badges/apply.ts)
    this.stopFonts = fonts.onLoaded(() => this.invalidate()); // a label whose font loaded after the scene did
    this.stopMaterials = materials.onLoaded(() => this.invalidate()); // a graphic whose material loaded after the scene did
    if (exposeForTests()) {
      live.push(this);
      exposeTop();
    }
  }

  /**
   * Puts canvases (a 3D world, a stage, a background) under the view's own canvas, first given lowest; each fills the
   * screen as the view's does (CSS `.view.layered`), and the views are drawn transparent over them.
   */
  underlay(...canvases: HTMLCanvasElement[]): void {
    this.el.classList.add("layered");
    this.el.prepend(...canvases);
    // the views are drawn over them: what they do not cover shows the canvases below
    this.transparent = true;
    this.invalidate();
  }

  /** the part of a view drawn under the stage (drawBehind) */
  private behindStage: BehindStage | null = null;

  /**
   * Draws `node` (and everything below it) on a canvas of its own, which the view's 3D stage draws as its scene's
   * background: a canvas the view's camera films behind its scene, under the 3D objects and through the camera's
   * post-processing (three/stage-backdrop.ts). A screen space camera canvas is laid out with its tree; `worldSpace`: a
   * world space canvas, drawn where the stage says its camera sees it (film). The stage hands over its camera's
   * clear colour (clear), drawn under it.
   */
  drawBehindStage(node: UiNode, worldSpace = false): BehindStageHandle {
    const canvas = document.createElement("canvas");
    canvas.width = this.canvas.width;
    canvas.height = this.canvas.height;
    const behind: BehindStage = { node, canvas, clear: TRANSPARENT, version: 0, ...(worldSpace ? { filmed: null } : {}) };
    this.behindStage = behind;
    // the views are drawn over the stage: what they do not cover shows it
    this.transparent = true;
    this.invalidate();
    return {
      canvas,
      get version() {
        return behind.version;
      },
      clear: (clear) => {
        if (this.behindStage !== behind) return;
        behind.clear = clear ? [clear[0], clear[1], clear[2], 1] : TRANSPARENT;
        // drawn next frame (a stage or a draw's own handler may hand it over while the view draws)
        this.invalidate();
      },
      film: (filmed) => {
        if (this.behindStage !== behind || sameFilm(behind.filmed ?? null, filmed)) return;
        behind.filmed = filmed;
        // only the part behind the stage moved: drawn again alone
        if (this.scene) drawBehind(behind, behindLaid(behind, textMeasurer()), this.scene.images);
      },
    };
  }

  /** see Window.__arcaneLinks */
  readonly links = (tree: number): { id: string; x: number; y: number }[] => {
    const box = this.canvas.getBoundingClientRect();
    const px = this.canvas.width / (box.width || 1);
    return (this.laid[tree] ?? []).flatMap((l) => {
      const t = l.node.component("Text");
      if (!t?.text.includes("<link")) return [];
      const [a, b, c, d, e, f] = l.matrix;
      return (labelLinks(t, l.size.w, l.size.h) ?? []).map((k) => {
        const u = (k.x0 + k.x1) / 2;
        const v = (k.y0 + k.y1) / 2;
        return { id: k.id, x: box.left + (a * u + c * v + e) / px, y: box.top + (b * u + d * v + f) / px };
      });
    });
  };

  /** see Window.__arcaneShown */
  readonly shown = (): ShownView => {
    const trees = this.scene?.trees ?? [];
    const labels = this.laid.flatMap((laid, tree) => {
      const root = trees[tree]?.root;
      if (!root) return [];
      return laid.flatMap((l) => {
        const text = l.node.component("Text")?.text.trim();
        if (!text || l.alpha <= 0) return [];
        const path = pathBelow(root, l.node);
        const at = this.locate(tree, path);
        return at ? [{ tree, path, text, x: at.x, y: at.y, onScreen: at.onScreen }] : [];
      });
    });
    return { trees: trees.map((t) => t.bundle), labels };
  };

  /** see Window.__arcaneStructure */
  readonly structure = (): TreeStructure[] => (this.scene?.trees ?? []).map((t, i) => treeStructure(t, this.laid[i] ?? []));

  /** see Window.__arcaneLocate */
  readonly locate = (tree: number, path: string): Located | null => {
    const trees = this.scene?.trees ?? [];
    const at = tree < 0 ? trees.length + tree : tree;
    const root = trees[at]?.root;
    if (!root) return null;
    let node: UiNode | undefined = root;
    let names: string[] = [];
    const take = () => {
      if (node && names.length) {
        try {
          node = node.find(names.join("/")); // names may hold "/" themselves: find() matches them
        } catch {
          node = undefined;
        }
      }
      names = [];
    };
    for (const name of path.split("/")) {
      const index = /^#(\d+)$/.exec(name);
      if (!index) {
        names.push(name);
        continue;
      }
      take();
      node = node?.children[Number(index[1])];
    }
    take();
    if (!node) return null;
    const l = this.laid[at]?.find((l) => l.node === node);
    if (!l) return null;
    const [a, b, c, d, e, f] = l.matrix;
    const cx = a * (l.size.w / 2) + c * (l.size.h / 2) + e;
    const cy = b * (l.size.w / 2) + d * (l.size.h / 2) + f;
    const box = this.canvas.getBoundingClientRect();
    const px = this.canvas.width / (box.width || 1);
    const x = box.left + cx / px;
    const y = box.top + cy / px;
    // on the canvas, and the canvas there on the page (a canvas pushed out of its screen is not tapped)
    const onScreen = cx >= 0 && cy >= 0 && cx <= this.canvas.width && cy <= this.canvas.height && x >= 0 && y >= 0 && x <= window.innerWidth && y <= window.innerHeight;
    return { x, y, onScreen, w: (Math.hypot(a, b) * l.size.w) / px, h: (Math.hypot(c, d) * l.size.h) / px, alpha: l.alpha };
  };

  /**
   * Loads the scene, then shows it and calls `ready`; a failure is shown as `Could not load <what>: …`. The screen
   * counts as ready (`data-ready`) once `ready` is done: when it returns a promise (a screen that binds its content
   * after loading), once that has settled.
   */
  run(load: () => Promise<S>, what: string, log: (e: unknown) => void, ready: (scene: S) => void | Promise<unknown> = () => {}): void {
    void (async () => {
      try {
        const loaded = await load();
        if (this.disposed) {
          freeScene(loaded); // the screen is gone: nothing to show it on
          return;
        }
        this.scene = loaded;
        this.status.remove();
        this.fit();
        await Promise.resolve(ready(loaded)).catch(log);
        if (this.disposed) return;
        // laid out again with what `ready` set (a list given its data starts at its first item, a scroll view's place):
        // the frame shown and the taps it takes follow the ready screen, not the one drawn before it
        this.draw();
        this.el.dataset.ready = "true";
        this.el.dataset.settled = "true";
      } catch (e) {
        if (this.disposed) return;
        // logged (a lost connection shows its dialog); without the app package the screen's line says it too
        if (!scrims.loaded) this.status.textContent = `Could not load ${what}: ${e instanceof Error ? e.message : String(e)}`;
        this.el.dataset.settled = "true"; // loaded or not: the loading scrims go (screens/scrims.ts)
        log(e);
      }
    })();
  }

  /**
   * Shows `scene` while the one run() loads is not there yet (e.g. a view that covers the loading); run() replaces
   * it. Its images must be in the loaded scene's too: that one frees them.
   */
  interim(scene: Scene): void {
    if (this.disposed) return;
    this.scene = scene as S;
    this.status.remove();
    this.draw();
  }

  private fit(): void {
    this.changed = true;
    const ratio = renderRatio(window.devicePixelRatio); // the graphics setting scales the resolution
    this.canvas.width = Math.round(this.el.clientWidth * ratio);
    this.canvas.height = Math.round(this.el.clientHeight * ratio);
    if (this.behindStage) {
      this.behindStage.canvas.width = this.canvas.width;
      this.behindStage.canvas.height = this.canvas.height;
    }
    this.draw();
  }

  /** Shows a line over the screen (e.g. why BATTLE did not start); empty: none. */
  notice(text: string): void {
    this.message.className = "notice";
    this.message.textContent = text;
    if (text) this.el.append(this.message);
    else this.message.remove();
  }

  /** Draws now (the scene, if loaded), laid out again. */
  draw(): void {
    this.changed = true;
    this.render();
  }

  /** Draws now: laid out again when something changed, else the last layout at the new time. */
  private render(): void {
    cancelFrame(this.frame);
    this.frame = 0;
    if (!this.scene || this.disposed) return;
    const moving = this.animate(this.scene.trees);
    if (!this.changed && !moving && this.laid.length) {
      // only particles or animated shaders move: the same layout drawn at the new time
      redrawScene(this.canvas, this.scene, this.laid, this.transparent, this.behindStage);
      if (drawnMoving()) this.again();
      return;
    }
    this.changed = false;
    const badges: ShownBadge[] | undefined = exposeForTests() && live.at(-1) === this ? [] : undefined;
    applyBadges(this.scene.trees, activeBadges(), badges);
    if (badges) window.__arcaneBadges = badges;
    this.laid = drawScene(this.canvas, this.scene, this.transparent, this.behindStage);
    this.sounds.update(this.scene.trees);
    if (moving) this.invalidate(); // tweens move: laid out and drawn again next frame
    else if (drawnMoving()) this.again(); // particles and animated shaders move: drawn again next frame
    this.afterDraw(this.laid);
    canvasGuide()?.drawn(this);
  }

  /** Lets the motion clock run to now and puts the views' tweens and squishes in place; true while any moves. */
  private animate(trees: readonly UiTree[]): boolean {
    tickMotion();
    let moving = false;
    for (const tree of trees) {
      let tweens = this.viewMotion.get(tree);
      if (!tweens) this.viewMotion.set(tree, (tweens = new ViewMotion(motion, tree)));
      if (tweens.update()) moving = true;
    }
    if (this.viewMotion.size > trees.length)
      for (const [tree, tweens] of this.viewMotion)
        if (!trees.includes(tree)) {
          tweens.dispose();
          this.viewMotion.delete(tree);
        }
    const dt = Number.isNaN(this.motionAt) ? 0 : motion.time - this.motionAt;
    const realDt = Number.isNaN(this.motionAt) ? 0 : motion.realTime - this.realAt;
    this.motionAt = motion.time;
    this.realAt = motion.realTime;
    if (this.squishes.update()) moving = true;
    if (!this.transparent && globalBackdrop.moving) moving = true; // its stars fall
    // every drawn tree's sequences and animation components (made when it is first drawn, or by a screen playing one)
    for (const tree of trees) if (!this.viewSequences.has(tree)) this.viewSequences.set(tree, this.withStage(tree, new ViewSequences(tree.root)));
    for (const [tree, seqs] of this.viewSequences) {
      if (!trees.includes(tree)) {
        seqs.stop();
        this.viewSequences.delete(tree);
        continue;
      }
      seqs.update(dt, this.laid, realDt);
      if (seqs.busy) moving = true;
    }
    for (let i = this.tweens.length - 1; i >= 0; i--) {
      const t = this.tweens[i]!;
      if (t.killed || t.isComplete) this.tweens.splice(i, 1);
      else if (t.isPlaying) moving = true;
    }
    return moving;
  }

  /**
   * The sequencers of a tree this canvas draws (screens/view-sequencer.ts): a screen plays one or sets its tallies; the
   * sequences step on the motion clock while the tree is drawn and stop when it leaves. `root`: the whole prefab when the
   * tree draws a part of it (its sequencers sit on the prefab's own nodes).
   */
  /** each tree's 3D stage (its world space drawn by a screen: three/view-stage.ts), handed to its sequences */
  private readonly stages = new Map<UiTree, ViewStageBinding>();

  /** The tree's 3D stage: its sequences (now and later) move, switch and trigger the stage's objects. */
  /** Plays `node`'s own prefab tweens of tree `tree` from their start (tweens the view holds until it plays them),
   *  from the next frame on. */
  restartTweens(tree: UiTree, node: UiNode): void {
    let tweens = this.viewMotion.get(tree);
    if (!tweens) this.viewMotion.set(tree, (tweens = new ViewMotion(motion, tree)));
    tweens.restartTweens(node);
    this.invalidate();
  }

  attachStage(tree: UiTree, stage: ViewStageBinding | null): void {
    if (stage) this.stages.set(tree, stage);
    else this.stages.delete(tree);
    this.viewSequences.get(tree)?.attachStage(stage);
  }

  private withStage(tree: UiTree, seqs: ViewSequences): ViewSequences {
    seqs.attachStage(this.stages.get(tree) ?? null);
    return seqs;
  }

  sequencesOf(tree: UiTree, host?: ViewSequenceHost, root: UiNode = tree.root): ViewSequences {
    let seqs = this.viewSequences.get(tree);
    if (!seqs || seqs.root !== root || host) {
      seqs?.stop();
      this.viewSequences.set(tree, (seqs = this.withStage(tree, new ViewSequences(root, host))));
    }
    this.invalidate();
    return seqs;
  }

  /** Keeps drawing every frame while `t` (a screen's tween of its views, on the motion clock) plays; returns it. */
  play<T extends Tween>(t: T): T {
    this.tweens.push(t);
    this.invalidate();
    return t;
  }

  /** A press at canvas pixel (x, y) presses the squish of the node the press is given to, if it has one. */
  private squishDown(x: number, y: number): void {
    const at = this.raycastAt(x, y);
    const hit = at && Squishes.find(at.path);
    if (!hit) return;
    this.squishes.down(hit.node, hit.squish, this.scene!.trees[at.tree]!.root);
    this.invalidate();
  }

  /**
   * What a press at canvas pixel (x, y) lands on (ui/hit.ts raycast) in the topmost view a graphic of takes it: its tree
   * and the graphic with its ancestors. Unlike hits(), bare rects and roots of views drawn on top take nothing.
   */
  raycastAt(x: number, y: number): { tree: number; path: UiNode[] } | null {
    this.drawPending();
    for (let i = this.laid.length - 1; i >= 0; i--) {
      const path = raycast(this.laid[i]!, x, y);
      if (path.length) return { tree: i, path };
    }
    return null;
  }

  /**
   * What a press at canvas pixel (x, y) lands on among world-space canvases filmed by one camera (trees `canvases`,
   * each with its distance from the camera), as the event system orders them: each canvas's topmost raycast target
   * under the point (ui/hit.ts raycast), the nearest canvas first, equals in tree order. Null: none takes it.
   */
  worldRaycastAt(canvases: readonly { tree: number; distance: number }[], x: number, y: number): { tree: number; path: UiNode[] } | null {
    this.drawPending();
    let best: { tree: number; path: UiNode[]; distance: number } | null = null;
    for (const c of canvases) {
      if (c.tree < 0 || (best && c.distance >= best.distance)) continue;
      const path = raycast(this.laid[c.tree] ?? [], x, y);
      if (path.length) best = { tree: c.tree, path, distance: c.distance };
    }
    return best && { tree: best.tree, path: best.path };
  }

  /** Draws on the next frame (several changes in one frame draw once). */
  invalidate(): void {
    this.changed = true;
    this.again();
  }

  /** Draws on the next frame without laying out again (only self-moving content changed). */
  private again(): void {
    if (!this.frame) this.frame = nextFrame(() => this.render());
  }

  /** The nodes under canvas pixel (x, y) as the views are bound now (a pending draw happens first), topmost first (later trees are on top). */
  hits(x: number, y: number): UiNode[] {
    this.drawPending();
    return [...this.laid].reverse().flatMap((laid) => hits(laid, x, y));
  }

  /** The nodes of tree `i` under canvas pixel (x, y) as bound now (a pending draw happens first), topmost first. */
  hitsIn(i: number, x: number, y: number): UiNode[] {
    this.drawPending();
    return hits(this.laid[i] ?? [], x, y);
  }

  /** a draw asked for (invalidate) and not done yet happens now: a tap is hit-tested against the views as bound, not as last drawn */
  private drawPending(): void {
    if (this.frame && this.changed) this.render();
  }

  /** taps taken before the screen's own handler (in the order added): one that answers true takes the tap */
  private readonly interceptors: ((x: number, y: number) => boolean)[] = [];

  /**
   * Takes taps before the screen's handler (a popup every screen of a kind shows over itself, e.g. the header's
   * energy refresh): `fn` answers true for a tap it took. Returns the function that stops it.
   */
  interceptTaps(fn: (x: number, y: number) => boolean): () => void {
    this.interceptors.push(fn);
    return () => {
      const i = this.interceptors.indexOf(fn);
      if (i >= 0) this.interceptors.splice(i, 1);
    };
  }

  /** Mouse, pen and touch input on the canvas, in canvas pixels. */
  onPointer(h: PointerHandlers): void {
    const c = this.canvas;
    const px = () => c.width / (c.clientWidth || 1);
    let press: { id: number; startX: number; startY: number; lastX: number; lastY: number; dragging: boolean } | undefined;
    // a drag that moved a scroll rect keeps it moving after the release (its inertia, or back to its end when dragged
    // past it): frames sample its velocity, then the list moves on by the same drag handler, frame after frame, until it rests
    const inertia = new DragInertia();
    let sampleFrame = 0;
    let glideFrame = 0;
    let sampledAt = Number.NaN;
    const sample = () => {
      const t = realNow();
      inertia.frame(frameStep(t - sampledAt));
      sampledAt = t;
      sampleFrame = nextFrame(sample);
    };
    const stopFrames = () => {
      cancelFrame(sampleFrame);
      cancelFrame(glideFrame);
      sampleFrame = glideFrame = 0;
    };
    const glide = () => {
      let at = realNow();
      const step = () => {
        const t = realNow();
        const going = !this.disposed && inertia.step(frameStep(t - at), (dx, dy) => h.drag?.(dy, dx));
        at = t;
        this.invalidate();
        if (!going) return void (glideFrame = 0);
        glideFrame = nextFrame(step);
      };
      glideFrame = nextFrame(step);
    };
    this.onDispose(stopFrames);
    c.addEventListener("pointerdown", (ev) => {
      if (ev.button !== 0) return;
      stopFrames(); // a press stops a list still moving
      inertia.reset();
      press = { id: ev.pointerId, startX: ev.clientX, startY: ev.clientY, lastX: ev.clientX, lastY: ev.clientY, dragging: false };
      c.setPointerCapture?.(ev.pointerId);
      const r = c.getBoundingClientRect();
      this.squishDown((ev.clientX - r.left) * px(), (ev.clientY - r.top) * px());
      h.press?.((ev.clientX - r.left) * px(), (ev.clientY - r.top) * px());
    });
    c.addEventListener("pointermove", (ev) => {
      if (!press || ev.pointerId !== press.id) return;
      const pressed = this.squishes.pressedNode;
      if (pressed) {
        // the pointer left the pressed button: it lets go
        const r = c.getBoundingClientRect();
        if (!this.raycastAt((ev.clientX - r.left) * px(), (ev.clientY - r.top) * px())?.path.includes(pressed)) {
          this.squishes.exit();
          this.invalidate();
        }
      }
      if (!press.dragging && !isDrag(ev.clientX - press.startX, ev.clientY - press.startY, window.devicePixelRatio)) return;
      if (!press.dragging) {
        sampledAt = realNow();
        sampleFrame = nextFrame(sample);
      }
      press.dragging = true;
      const dy = (ev.clientY - press.lastY) * px();
      const dx = (ev.clientX - press.lastX) * px();
      inertia.drag(dx, dy, () => h.drag?.(dy, dx));
      press.lastX = ev.clientX;
      press.lastY = ev.clientY;
    });
    const end = (ev: PointerEvent, cancelled: boolean) => {
      if (!press || ev.pointerId !== press.id) return;
      const tap = !press.dragging && !cancelled;
      press = undefined;
      stopFrames();
      this.squishes.up();
      this.invalidate();
      h.release?.();
      // let go (or a press that did not drag): the list moved, or one a press stopped past its end, moves on
      inertia.release();
      if (inertia.gliding) glide();
      if (tap) {
        const r = c.getBoundingClientRect();
        const x = (ev.clientX - r.left) * px();
        const y = (ev.clientY - r.top) * px();
        if (!canvasGuide()?.tap(this, x, y)) {
          sound.hooks(clickSounds(this.hits(x, y), isInteractable)); // the tapped control's click sound
          // a guide step on screen takes the taps it does not let through
          if (!this.interceptors.some((fn) => fn(x, y))) h.tap?.(x, y);
        }
      }
    };
    c.addEventListener("pointerup", (ev) => end(ev, false));
    c.addEventListener("pointercancel", (ev) => end(ev, true));
    c.addEventListener(
      "wheel",
      (ev) => {
        if (!h.wheel) return;
        ev.preventDefault();
        const unit = ev.deltaMode === 1 ? WHEEL_LINE : ev.deltaMode === 2 ? c.clientHeight : 1;
        h.wheel(ev.deltaY * unit * px());
      },
      { passive: false },
    );
  }

  /** what goes with the view (a popup every screen of a kind keeps over itself): run once as it is disposed */
  private readonly disposers: (() => void)[] = [];

  /** Runs `fn` when the view is disposed. */
  onDispose(fn: () => void): void {
    this.disposers.push(fn);
  }

  dispose(): void {
    this.disposed = true;
    for (const fn of this.disposers.splice(0)) fn();
    canvasGuide()?.left(this);
    this.sounds.leave();
    this.stopBadges();
    this.stopFonts();
    this.stopMaterials();
    const at = live.indexOf(this);
    if (at >= 0) {
      live.splice(at, 1);
      exposeTop();
    }
    cancelFrame(this.frame);
    for (const tweens of this.viewMotion.values()) tweens.dispose();
    this.viewMotion.clear();
    this.observer.disconnect();
    if (this.scene) freeScene(this.scene);
    this.scene = undefined;
    this.laid = [];
  }
}
