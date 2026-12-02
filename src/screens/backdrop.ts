// The global backdrop: the app package's backdrop view (player data: the content set does not have it), drawn under the
// 2D screens whose game state shows it (a screen says `globalBackdrop: false` where the original's state does not),
// with its patterns as screens switch them and its animated stars falling across it. Without the app package the
// screens clear to BACKGROUND as before.
import type { Assets } from "../content/assets";
import type { Images } from "../ui/draw";
import { refNode, type UiNode, type UiTree } from "../ui/tree";
import { motion, frameStep } from "../motion/clock";

/** the backdrop view's Resources path in the app package */
export const BACKDROP_VIEW = "ui_view_backdropview/backdropview";
const VIEW_BEHAVIOUR = "BackdropViewMonoBehaviour";
const STAR = "BackdropStar";

/** the canvas's size in its own units, and the scaler's reference height (the stars' speed scales with it) */
export interface CanvasUnits {
  w: number;
  h: number;
  refH: number;
}

/** One falling star (a BackdropStar): it waits a random delay, then slides along its slope across the canvas. */
export class FallingStar {
  private x = 0;
  private yIntercept = 0;
  private speed = 0;
  private delay = 0;
  private slope = 1;
  private minX = 0;
  private maxX = 0;
  private speedScale = 1;

  constructor(
    readonly node: UiNode,
    private readonly p: { sizeMin: number; sizeMax: number; speedMin: number; speedMax: number; delayMin: number; delayMax: number; angle: number },
    private readonly random: () => number,
  ) {}

  private between = (a: number, b: number) => a + (b - a) * this.random();

  /** placed for a canvas of `c` units: its slope and start range, then a first delay */
  initialize(c: CanvasUnits): void {
    this.speedScale = c.h / c.refH;
    this.slope = Math.tan((this.p.angle * Math.PI) / 180);
    this.minX = -c.h / this.slope;
    this.maxX = c.w;
    this.delay = this.between(this.p.delayMin, this.p.delayMax);
  }

  private reinitialize(): void {
    const s = this.between(this.p.sizeMin, this.p.sizeMax);
    this.speed = this.between(this.p.speedMin, this.p.speedMax) * this.speedScale;
    this.x = this.between(this.minX, this.maxX);
    this.yIntercept = -this.slope * (s + this.x);
    const r = this.node.rect!;
    r.sizeDelta = { x: s, y: s };
    r.anchoredPosition = { x: this.x, y: -s };
  }

  /** advances `dt` seconds on a canvas of `c` units */
  tick(dt: number, c: CanvasUnits): void {
    if (this.delay > 0) {
      this.delay -= dt;
      if (this.delay <= 0) this.reinitialize();
      return;
    }
    this.x += this.speed * dt;
    const y = this.x * this.slope + this.yIntercept;
    this.node.rect!.anchoredPosition = { x: this.x, y };
    if (this.x >= c.w || y >= c.h) this.delay = this.between(this.p.delayMin, this.p.delayMax);
  }
}

const num = (c: UiNode["components"][number] | undefined, k: string) => c?.numberRefs?.[k] ?? 0;

/** The backdrop view as built: its patterns (by index) and its stars (each group's archetype and its clones). */
export class BackdropView {
  readonly patterns: UiNode[];
  readonly stars: FallingStar[] = [];
  private initializedFor = "";

  constructor(
    readonly tree: UiTree,
    readonly images: Images,
    random: () => number = Math.random,
  ) {
    const root = tree.root;
    const holder = findComponent(root, VIEW_BEHAVIOUR);
    if (!holder) throw new Error("the backdrop view has no view behaviour");
    this.patterns = [];
    for (let i = 0; ; i++) {
      const n = refNode(root, holder, `_serializedFields.CustomPatterns.${i}`);
      if (!n) break;
      this.patterns.push(n);
    }
    const behaviour = holder.components.find((c) => c.type === VIEW_BEHAVIOUR)!;
    for (let g = 0; ; g++) {
      const archetype = refNode(root, holder, `_serializedFields.BackdropStarGroups.${g}.AnimatedStarArchetype`);
      if (!archetype) break;
      const count = Math.max(1, num(behaviour, `_serializedFields.BackdropStarGroups.${g}.StarsToCreate`));
      const parent = parentOf(root, archetype)!;
      const nodes = [archetype];
      for (let k = 1; k < count; k++) {
        const copy = archetype.clone();
        parent.children.push(copy);
        nodes.push(copy);
      }
      for (const n of nodes) {
        const s = n.components.find((c) => c.type === STAR);
        this.stars.push(
          new FallingStar(
            n,
            {
              sizeMin: num(s, "_sizeMin"),
              sizeMax: num(s, "_sizeMax"),
              speedMin: num(s, "_speedMin"),
              speedMax: num(s, "_speedMax"),
              delayMin: num(s, "_delayTimeMin"),
              delayMax: num(s, "_delayTimeMax"),
              angle: num(s, "_angle"),
            },
            random,
          ),
        );
      }
    }
  }

  /** Shows or hides pattern `index` (an index past the patterns does nothing). */
  setPattern(index: number, show: boolean): void {
    const p = this.patterns[index];
    if (p) p.active = show;
  }

  /** whether the stars move (they do while the second pattern shows) */
  get ticking(): boolean {
    return this.patterns[1]?.active === true && this.stars.length > 0;
  }

  /** The canvas's units on a screen of `w` × `h` pixels, by the view's canvas scaler. */
  canvasUnits(w: number, h: number): CanvasUnits {
    const scaler = findScaler(this.tree.root);
    const ref = scaler?.ref ?? { x: w, y: h };
    const m = scaler?.match ?? 0;
    const scale = Math.pow(2, (1 - m) * Math.log2(w / ref.x) + m * Math.log2(h / ref.y));
    return { w: w / scale, h: h / scale, refH: ref.y };
  }

  /** Advances the stars `dt` seconds on a screen of `w` × `h` pixels (placed anew when the screen's size changed). */
  advance(dt: number, w: number, h: number): void {
    if (!this.ticking) return;
    const c = this.canvasUnits(w, h);
    const size = `${w}x${h}`;
    if (size !== this.initializedFor) {
      this.initializedFor = size;
      for (const s of this.stars) s.initialize(c);
    }
    for (const s of this.stars) s.tick(dt, c);
  }
}

function findComponent(n: UiNode, type: string): UiNode | undefined {
  if (n.components.some((c) => c.type === type)) return n;
  for (const c of n.children) {
    const hit = findComponent(c, type);
    if (hit) return hit;
  }
  return undefined;
}

function findScaler(n: UiNode): { ref: { x: number; y: number }; match: number } | undefined {
  const s = n.component("Scaler");
  if (s) return { ref: s.ref, match: s.match };
  for (const c of n.children) {
    const hit = findScaler(c);
    if (hit) return hit;
  }
  return undefined;
}

function parentOf(root: UiNode, child: UiNode): UiNode | undefined {
  if (root.children.includes(child)) return root;
  for (const c of root.children) {
    const hit = parentOf(c, child);
    if (hit) return hit;
  }
  return undefined;
}

/**
 * The page's global backdrop: loaded once a session has the app package, shown under the base screen when its state
 * shows it; the stars run on the motion clock.
 */
export class GlobalBackdrop {
  view: BackdropView | null = null;
  /** the base screen's state shows the global backdrop */
  shown = false;
  private at = Number.NaN;
  /** the patterns switched before the view loaded */
  private readonly pending = new Map<number, boolean>();

  /** Loads the backdrop view when the app package is imported (else the screens keep their plain background). */
  async load(assets: Pick<Assets, "hasPlayerData" | "playerPrefab" | "image">, images: (tree: UiTree) => Promise<Images>): Promise<void> {
    if (!(await assets.hasPlayerData())) return;
    const tree = await assets.playerPrefab(BACKDROP_VIEW);
    this.view = new BackdropView(tree, await images(tree));
    for (const [i, on] of this.pending) this.view.setPattern(i, on);
    this.pending.clear();
  }

  /** Frees the view's images (the session ended). */
  unload(): void {
    for (const img of this.view?.images.values() ?? []) img.close();
    this.view = null;
    this.pending.clear();
  }

  /** whether it is drawn under the base screen */
  get visible(): boolean {
    return this.shown && this.view !== null;
  }

  /** A screen switches a pattern (the views that do: unit details, ability upgrade). */
  setPattern(index: number, show: boolean): void {
    if (this.view) this.view.setPattern(index, show);
    else this.pending.set(index, show);
  }

  /** whether it moves (a frame is wanted while it is drawn) */
  get moving(): boolean {
    return this.visible && this.view!.ticking;
  }

  /** Its tree, advanced to the motion clock's time, for a screen of `w` × `h` pixels; null when not drawn. */
  frame(w: number, h: number): BackdropView | null {
    if (!this.visible) return null;
    const t = motion.time;
    const dt = Number.isNaN(this.at) ? 0 : frameStep(t - this.at);
    this.at = t;
    this.view!.advance(dt, w, h);
    return this.view;
  }
}

/** the page's one global backdrop */
export const globalBackdrop = new GlobalBackdrop();
