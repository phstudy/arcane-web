// uGUI layout: RectTransform anchors / pivot / sizeDelta, the root canvas's CanvasScaler, horizontal / vertical / grid
// layout groups, ContentSizeFitter and LayoutElement, following uGUI's own rules (LayoutUtility, the groups'
// CalcAlongAxis / SetChildrenAlongAxis, GridLayoutGroup.SetCellsAlongAxis), and the game's own layout components
// (custom-layouts.ts). The tree is not changed: what the layout
// groups and fitters drive is kept as effective RectTransform values on the side.

import { CUSTOM_LAYOUTS, type CustomLayout, type LayoutContext } from "./custom-layouts";
import { linkChildren, type RectData, type ScrollMotion, type UiNode, type UiOf, type UiText, type V2 } from "./tree";
import { tmpPreferred } from "./text-layout";

/** 2D affine, as canvas2d's setTransform: x' = a x + c y + e, y' = b x + d y + f */
export type Matrix = [number, number, number, number, number, number];
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface Size {
  w: number;
  h: number;
}
export interface Clip {
  /** the masking node's rect space to screen pixels */
  matrix: Matrix;
  size: Size;
  /** the masking node (its Mask: a stencil mask, or a RectMask2D's clip rect) */
  node: UiNode;
}
export interface LaidOut {
  node: UiNode;
  /** rect size in canvas units */
  size: Size;
  /** maps the node's rect space (origin top-left, y down, canvas units) to screen pixels */
  matrix: Matrix;
  /** the rect's bounding box on screen, in pixels (y down) */
  rect: Rect;
  /** opacity from the CanvasGroups above and on the node */
  alpha: number;
  /** the masks (Mask, RectMask2D) of the node's ancestors, outermost first */
  clips: Clip[];
  /** the root canvas's scale factor: screen pixels per canvas unit */
  scale: number;
  /** the root canvas's reference pixels per unit: a sprite of this many pixels per unit draws 1 pixel per canvas unit */
  refPpu: number;
}
/** Size of a text in canvas units laid out at most `maxWidth` wide (Infinity: one line per paragraph). */
export type MeasureText = (text: UiText, maxWidth: number) => Size;

const mul = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];
/** translate, then rotate (degrees counter-clockwise, y up), then scale */
function trs(pos: V2, rotZ: number, scale: V2): Matrix {
  const r = (rotZ * Math.PI) / 180;
  const cos = Math.cos(r);
  const sin = Math.sin(r);
  return [cos * scale.x, sin * scale.x, -sin * scale.y, cos * scale.y, pos.x, pos.y];
}
function bounds(m: Matrix, s: Size): Rect {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const [u, v] of [
    [0, 0],
    [s.w, 0],
    [0, s.h],
    [s.w, s.h],
  ] as const) {
    xs.push(m[0] * u + m[2] * v + m[4]);
    ys.push(m[1] * u + m[3] * v + m[5]);
  }
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}
/** the game's own grid of a pooled scroll list (its component's class name) */
const WRAPPED_GRID = "WrappedGridLayoutGroup";
/** the game's pooled list groups (class names): their list's own scroll rect sizes the node they are on */
const POOLED_GROUPS = new Set(["WrappedVerticalLayoutGroup", "WrappedHorizontalLayoutGroup", WRAPPED_GRID]);
/** the game's pooled list scroll rect (class name) */
const POOLED_SCROLL_RECT = "WrappedScrollRect";
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const copyRt = (r: RectData): RectData => ({
  anchorMin: { ...r.anchorMin },
  anchorMax: { ...r.anchorMax },
  pivot: { ...r.pivot },
  anchoredPosition: { ...r.anchoredPosition },
  sizeDelta: { ...r.sizeDelta },
});
const ax = (v: V2, axis: Axis) => (axis === 0 ? v.x : v.y);
function setAx(v: V2, axis: Axis, value: number) {
  if (axis === 0) v.x = value;
  else v.y = value;
}

type Axis = 0 | 1;
interface LayoutProps {
  min: number;
  pref: number;
  flex: number;
}
/** a node's rect in its local space: y up, origin at its pivot */
interface Local {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** CanvasScaler's scale factor for a screen. */
export function canvasScaleFactor(scaler: UiOf<"Scaler"> | undefined, screen: Size): number {
  if (!scaler) return 1;
  if (scaler.mode === 0) return scaler.scaleFactor || 1;
  if (scaler.mode !== 1) return 1;
  const sw = screen.w / scaler.ref.x;
  const sh = screen.h / scaler.ref.y;
  if (scaler.screenMatchMode === 1) return Math.min(sw, sh);
  if (scaler.screenMatchMode === 2) return Math.max(sw, sh);
  return 2 ** lerp(Math.log2(sw), Math.log2(sh), scaler.match);
}

/** the root canvas a node is drawn on */
interface CanvasInfo {
  scale: number;
  refPpu: number;
}

class Layout {
  readonly out: LaidOut[] = [];
  private readonly rts = new Map<UiNode, RectData>();
  /** reference pixels per unit of the root canvas being laid out */
  private refPpu = 100;

  constructor(
    private readonly screen: Size,
    private readonly measure: MeasureText | undefined,
  ) {}

  /** the node's RectTransform as the layout drives it (a copy, made on first change) */
  private rt(node: UiNode): RectData {
    let r = this.rts.get(node);
    if (!r) this.rts.set(node, (r = copyRt(node.rect!)));
    return r;
  }

  /** what the game's own layout components see of this layout (custom-layouts.ts) */
  private readonly ctx: LayoutContext = {
    rt: (n) => this.rt(n),
    textSize: (t, maxWidth) => (this.measure ? this.measure(t, maxWidth) : { w: 0, h: 0 }),
    preferredWidth: (t) => this.textPreferred(t, 0, Infinity),
    preferredSize: (t, wrapWidth) => {
      if (!this.measure) return { w: 0, h: 0 };
      const s = this.measure(t, t.wrap ? wrapWidth : Infinity);
      if (t.legacy) return s;
      const [l, top, r, b] = t.margin;
      return { w: tmpPreferred(s.w, l, r), h: tmpPreferred(s.h, top, b) };
    },
  };

  /** the rules of the game's own layout components on the node (enabled ones) */
  private customRules(n: UiNode): CustomLayout[] {
    const out: CustomLayout[] = [];
    for (const c of n.components) {
      const rule = c.enabled && c.kind === "Other" ? CUSTOM_LAYOUTS.get(c.type) : undefined;
      if (rule) out.push(rule);
    }
    return out;
  }

  /** a node's own size from its content, by its custom rules (see CustomLayout.measure) */
  private measureRules(n: UiNode): void {
    for (const rule of this.customRules(n)) rule.measure?.(n, this.ctx);
  }

  private static ignored(n: UiNode): boolean {
    return n.component("LayoutElement")?.ignore ?? false;
  }
  private static rectChildren(n: UiNode): UiNode[] {
    return n.children.filter((c) => c.active && c.rect && !Layout.ignored(c));
  }

  // ---- layout input: min / preferred / flexible sizes (LayoutUtility) -------------------------------------------

  /** width of a node as far as known before it is placed: its sizeDelta when anchored at a point */
  private width(n: UiNode): number {
    return n.rect ? this.rt(n).sizeDelta.x : 0;
  }

  props(n: UiNode, axis: Axis, width = this.width(n)): LayoutProps {
    // every ILayoutElement on the node: priority 0 for the built-in ones, a LayoutElement (priority 1) overrides
    const sources: { priority: number; min: number; pref: number; flex: number }[] = [];
    for (const c of n.components) {
      if (!c.enabled) continue;
      if (c.kind === "LinearLayout") sources.push({ priority: 0, ...this.linearTotals(n, c, axis, width) });
      else if (c.kind === "GridLayout") sources.push({ priority: 0, ...this.gridInput(n, c, axis, width) });
      else if (c.kind === "Image") sources.push({ priority: 0, min: 0, pref: this.imagePreferred(c, axis), flex: -1 });
      else if (c.kind === "Text") sources.push({ priority: 0, min: 0, pref: this.textPreferred(c, axis, width), flex: -1 });
      else if (c.kind === "LayoutElement")
        sources.push(axis === 0 ? { priority: 1, min: c.minW, pref: c.prefW, flex: c.flexW } : { priority: 1, min: c.minH, pref: c.prefH, flex: c.flexH });
    }
    const pick = (prop: "min" | "pref" | "flex") => {
      let value = 0;
      let best = -Infinity;
      for (const s of sources) {
        const v = s[prop];
        if (v < 0) continue;
        if (s.priority > best) {
          best = s.priority;
          value = v;
        } else if (s.priority === best && v > value) value = v;
      }
      return value;
    };
    const min = pick("min");
    return { min, pref: Math.max(min, pick("pref")), flex: pick("flex") };
  }

  private imagePreferred(img: UiOf<"Image">, axis: Axis): number {
    const s = img.sprite;
    if (!s) return 0;
    const ppu = (s.ppu / this.refPpu) * img.ppuMul;
    if (img.imageType === 1 || img.imageType === 2) return (axis === 0 ? s.border[0] + s.border[2] : s.border[1] + s.border[3]) / ppu;
    return (axis === 0 ? s.w : s.h) / ppu;
  }

  private textPreferred(t: UiText, axis: Axis, width: number): number {
    if (!this.measure) return 0;
    const [l, top, r, b] = t.margin;
    // a legacy text has no margins and asks for its measured size; a TextMesh Pro label rounds it up (tmpPreferred)
    if (t.legacy) return axis === 0 ? this.measure(t, Infinity).w : this.measure(t, t.wrap ? width : Infinity).h;
    if (axis === 0) return tmpPreferred(this.measure(t, Infinity).w, l, r);
    return tmpPreferred(this.measure(t, t.wrap ? Math.max(0, width - l - r) : Infinity).h, top, b);
  }

  private childSizes(child: UiNode, axis: Axis, control: boolean, expand: boolean, width?: number): LayoutProps {
    let p: LayoutProps;
    if (!control) {
      this.measureRules(child);
      const s = ax(this.rt(child).sizeDelta, axis);
      p = { min: s, pref: s, flex: 0 };
    } else p = this.props(child, axis, width);
    if (expand) p.flex = Math.max(p.flex, 1);
    return p;
  }

  /**
   * The width a vertical group gives a child, as its horizontal pass (run before the vertical input is asked for)
   * sets it: the group's inner width within the child's limits when it controls the width, else the child's own.
   */
  private childWidth(k: UiNode, g: UiOf<"LinearLayout">, width: number): number {
    if (!g.controlW) return this.width(k);
    const s = this.childSizes(k, 0, true, g.expandW);
    return clamp(width - g.padding.left - g.padding.right, s.min, s.flex > 0 ? width : s.pref);
  }

  /** HorizontalOrVerticalLayoutGroup.CalcAlongAxis (`width`: the group's own width, for a vertical group's heights) */
  private linearTotals(n: UiNode, g: UiOf<"LinearLayout">, axis: Axis, width?: number): LayoutProps {
    const pad = axis === 0 ? g.padding.left + g.padding.right : g.padding.top + g.padding.bottom;
    const control = axis === 0 ? g.controlW : g.controlH;
    const expand = axis === 0 ? g.expandW : g.expandH;
    const alongOther = g.vertical !== (axis === 1);
    const kids = Layout.rectChildren(n);
    let min = pad;
    let pref = pad;
    let flex = 0;
    // a child's height at the width the group's horizontal pass gives it (that pass runs first: a wrapping label in a
    // row is as high as its lines at its own width in the row, not at the width it had before)
    const rowWidths = axis === 1 && !g.vertical && g.controlW ? this.alongSizes(n, g, 0, width ?? this.width(n), kids) : null;
    for (const [i, k] of kids.entries()) {
      const childWidth = axis === 1 && g.vertical && width !== undefined ? this.childWidth(k, g, width) : rowWidths?.[i]?.size;
      const s = this.childSizes(k, axis, control, expand, childWidth);
      if (alongOther) {
        min = Math.max(s.min + pad, min);
        pref = Math.max(s.pref + pad, pref);
        flex = Math.max(s.flex, flex);
      } else {
        min += s.min + g.spacing;
        pref += s.pref + g.spacing;
        flex += s.flex;
      }
    }
    if (!alongOther && kids.length > 0) {
      min -= g.spacing;
      pref -= g.spacing;
    }
    return { min, pref: Math.max(min, pref), flex };
  }

  /** a grid's cell: its cell size, or for a list grid whose cells take the item's size, its first item's rect size */
  private static cellOf(n: UiNode, g: UiOf<"GridLayout">): V2 {
    if (!g.cellIsItemSize) return g.cellSize;
    const r = Layout.rectChildren(n)[0]?.rect;
    if (!r || r.anchorMin.x !== r.anchorMax.x || r.anchorMin.y !== r.anchorMax.y) return g.cellSize;
    return r.sizeDelta;
  }

  /** GridLayoutGroup.CalculateLayoutInputHorizontal / Vertical */
  private gridInput(n: UiNode, grid: UiOf<"GridLayout">, axis: Axis, width: number): LayoutProps {
    const g = { ...grid, cellSize: Layout.cellOf(n, grid) };
    const count = Layout.rectChildren(n).length;
    if (axis === 0) {
      let minCols: number;
      let prefCols: number;
      if (g.constraint === 1) minCols = prefCols = g.constraintCount;
      else if (g.constraint === 2) minCols = prefCols = Math.ceil(count / g.constraintCount - 0.001);
      else {
        minCols = 1;
        prefCols = Math.ceil(Math.sqrt(count));
      }
      const pad = g.padding.left + g.padding.right;
      return { min: pad + (g.cellSize.x + g.spacing.x) * minCols - g.spacing.x, pref: pad + (g.cellSize.x + g.spacing.x) * prefCols - g.spacing.x, flex: -1 };
    }
    let rows: number;
    if (g.constraint === 1) rows = Math.ceil(count / g.constraintCount - 0.001);
    else if (g.constraint === 2) rows = g.constraintCount;
    else {
      const cols = Math.max(1, Math.floor((width - g.padding.left - g.padding.right + g.spacing.x + 0.001) / (g.cellSize.x + g.spacing.x)));
      rows = Math.ceil(count / cols);
    }
    const h = g.padding.top + g.padding.bottom + (g.cellSize.y + g.spacing.y) * rows - g.spacing.y;
    return { min: h, pref: h, flex: -1 };
  }

  // ---- layout controllers: groups set their children, fitters their own node ---------------------------------------

  /** LayoutGroup.SetChildAlongAxis: anchored at the parent's top-left, `pos` in from its edge */
  private setChild(child: UiNode, axis: Axis, pos: number, size?: number) {
    const r = this.rt(child);
    r.anchorMin = { x: 0, y: 1 };
    r.anchorMax = { x: 0, y: 1 };
    if (size === undefined) size = ax(r.sizeDelta, axis);
    else setAx(r.sizeDelta, axis, size);
    setAx(r.anchoredPosition, axis, axis === 0 ? pos + size * r.pivot.x : -pos - size * (1 - r.pivot.y));
  }

  /** HorizontalOrVerticalLayoutGroup.SetChildrenAlongAxis, both axes */
  private linear(n: UiNode, g: UiOf<"LinearLayout">, size: Size) {
    const kids = Layout.rectChildren(n);
    if (g.reverse) kids.reverse();
    // a child that fits its own size (ContentSizeFitter) takes that size before the group places it: uGUI's fitter
    // resizes the child after the group's pass and the group lays out again with the new size (a row whose column
    // grew pushes the next one along)
    for (const k of kids) {
      const fitter = k.component("Fitter");
      if (fitter) this.fitInGroup(k, fitter, g, size);
    }
    for (const axis of [0, 1] as const) {
      const control = axis === 0 ? g.controlW : g.controlH;
      const expand = axis === 0 ? g.expandW : g.expandH;
      const pad = axis === 0 ? g.padding.left + g.padding.right : g.padding.top + g.padding.bottom;
      const padStart = axis === 0 ? g.padding.left : g.padding.top;
      const avail = axis === 0 ? size.w : size.h;
      const align = axis === 0 ? (g.childAlignment % 3) * 0.5 : Math.floor(g.childAlignment / 3) * 0.5;
      const startOffset = (required: number) => padStart + (avail - (required + pad)) * align;
      if (g.vertical !== (axis === 1)) {
        const inner = avail - pad;
        for (const k of kids) {
          const s = this.childSizes(k, axis, control, expand);
          const required = clamp(inner, s.min, s.flex > 0 ? avail : s.pref);
          const start = startOffset(required);
          if (control) this.setChild(k, axis, start, required);
          else this.setChild(k, axis, start + (required - ax(this.rt(k).sizeDelta, axis)) * align);
        }
        continue;
      }
      for (const { k, pos, size: childSize } of this.alongSizes(n, g, axis, avail, kids)) {
        if (control) this.setChild(k, axis, pos, childSize);
        else this.setChild(k, axis, pos + (childSize - ax(this.rt(k).sizeDelta, axis)) * align);
      }
    }
  }

  /**
   * Where a group's children go along its own axis and how long each is, `avail` long (SetChildrenAlongAxis): their
   * minimum to preferred sizes as the room allows, the room left shared by flexibility, or the block aligned when none
   * is flexible. `kids`: in the order placed (default: the group's own order, reversed when it says so).
   */
  private alongSizes(n: UiNode, g: UiOf<"LinearLayout">, axis: Axis, avail: number, kids?: UiNode[]): { k: UiNode; pos: number; size: number }[] {
    if (!kids) {
      kids = Layout.rectChildren(n);
      if (g.reverse) kids.reverse();
    }
    const control = axis === 0 ? g.controlW : g.controlH;
    const expand = axis === 0 ? g.expandW : g.expandH;
    const padStart = axis === 0 ? g.padding.left : g.padding.top;
    const align = axis === 0 ? (g.childAlignment % 3) * 0.5 : Math.floor(g.childAlignment / 3) * 0.5;
    const totals = this.linearTotals(n, g, axis);
    let pos = padStart;
    let perFlex = 0;
    const surplus = avail - totals.pref;
    if (surplus > 0) {
      if (totals.flex === 0) pos = padStart + (avail - totals.pref) * align;
      else if (totals.flex > 0) perFlex = surplus / totals.flex;
    }
    const t = totals.min !== totals.pref ? clamp((avail - totals.min) / (totals.pref - totals.min), 0, 1) : 0;
    const out: { k: UiNode; pos: number; size: number }[] = [];
    for (const k of kids) {
      const s = this.childSizes(k, axis, control, expand);
      const size = lerp(s.min, s.pref, t) + s.flex * perFlex;
      out.push({ k, pos, size });
      pos += size + g.spacing;
    }
    return out;
  }

  /** GridLayoutGroup.SetCellsAlongAxis (and the game's wrapped list grid) */
  private grid(n: UiNode, grid: UiOf<"GridLayout">, size: Size) {
    const g = { ...grid, cellSize: Layout.cellOf(n, grid) };
    const kids = Layout.rectChildren(n);
    const count = kids.length;
    const { cellSize: cell, spacing: sp, padding: pad } = g;
    let cellsX = 1;
    let cellsY = 1;
    if (g.constraint === 1) {
      cellsX = g.constraintCount;
      if (count > cellsX) cellsY = Math.ceil(count / cellsX);
    } else if (g.constraint === 2) {
      cellsY = g.constraintCount;
      if (count > cellsY) cellsX = Math.ceil(count / cellsY);
    } else {
      cellsX = cell.x + sp.x <= 0 ? Infinity : Math.max(1, Math.floor((size.w - pad.left - pad.right + sp.x + 0.001) / (cell.x + sp.x)));
      cellsY = cell.y + sp.y <= 0 ? Infinity : Math.max(1, Math.floor((size.h - pad.top - pad.bottom + sp.y + 0.001) / (cell.y + sp.y)));
    }
    const cornerX = g.startCorner % 2;
    const cornerY = Math.floor(g.startCorner / 2);
    let perMain: number;
    let usedX: number;
    let usedY: number;
    if (g.startAxis === 0) {
      perMain = cellsX;
      usedX = clamp(cellsX, 1, count);
      usedY = clamp(cellsY, 1, Math.ceil(count / perMain));
    } else {
      perMain = cellsY;
      usedY = clamp(cellsY, 1, count);
      usedX = clamp(cellsX, 1, Math.ceil(count / perMain));
    }
    // the game's wrapped (pooled) list grid lays out a pool that fills its rows: a short list starts where a full row
    // would, not centred on its own items (unless the grid centres its incomplete row)
    if (grid.type === WRAPPED_GRID && !grid.centerIncomplete) {
      if (g.startAxis === 0 && Number.isFinite(cellsX)) usedX = Math.max(usedX, cellsX);
      if (g.startAxis === 1 && Number.isFinite(cellsY)) usedY = Math.max(usedY, cellsY);
    }
    const reqX = usedX * cell.x + (usedX - 1) * sp.x;
    const reqY = usedY * cell.y + (usedY - 1) * sp.y;
    const alignX = (g.childAlignment % 3) * 0.5;
    const alignY = Math.floor(g.childAlignment / 3) * 0.5;
    const startX = pad.left + (size.w - (reqX + pad.left + pad.right)) * alignX;
    const startY = pad.top + (size.h - (reqY + pad.top + pad.bottom)) * alignY;
    kids.forEach((k, i) => {
      let x = g.startAxis === 0 ? i % perMain : Math.floor(i / perMain);
      let y = g.startAxis === 0 ? Math.floor(i / perMain) : i % perMain;
      if (cornerX === 1) x = usedX - 1 - x;
      if (cornerY === 1) y = usedY - 1 - y;
      this.setChild(k, 0, startX + (cell.x + sp.x) * x, cell.x);
      this.setChild(k, 1, startY + (cell.y + sp.y) * y, cell.y);
    });
  }

  /** ContentSizeFitter: the node's own size along each fitted axis, keeping its anchors */
  private fit(n: UiNode, f: UiOf<"Fitter">, parent: Size, width?: number) {
    const r = this.rt(n);
    const spanX = parent.w * (r.anchorMax.x - r.anchorMin.x);
    const spanY = parent.h * (r.anchorMax.y - r.anchorMin.y);
    if (f.h) {
      const p = this.props(n, 0);
      r.sizeDelta.x = (f.h === 1 ? p.min : p.pref) - spanX;
    }
    if (f.v) {
      const p = this.props(n, 1, width ?? spanX + r.sizeDelta.x);
      r.sizeDelta.y = (f.v === 1 ? p.min : p.pref) - spanY;
    }
  }

  /**
   * ContentSizeFitter on a child of a layout group, as the group has set it: anchored at the group's corner (a point,
   * so its size is its content's), and at the width the group gives it when the group controls the width (a wrapping
   * text's height depends on it).
   */
  private fitInGroup(k: UiNode, f: UiOf<"Fitter">, g: UiOf<"LinearLayout">, parent: Size) {
    const r = this.rt(k);
    r.anchorMin = { x: 0, y: 1 };
    r.anchorMax = { x: 0, y: 1 };
    const width = g.vertical && g.controlW ? this.childWidth(k, g, parent.w) : undefined;
    this.fit(k, f, { w: 0, h: 0 }, width);
    if (width !== undefined) r.sizeDelta.x = width;
  }

  /**
   * The content of the game's pooled list, as its scroll rect sizes it when the list is given its data: along the
   * scroll axis (its scroll rect's), its padding + rows × (item + spacing) − spacing, keeping its anchors; rows: its
   * shown items over the items a row holds across (a linear list 1; a grid its fixed count, else as many cells as fit
   * across the viewport `viewport`, at least 1). Its items: a linear list's at their own size, a grid's cells.
   */
  private fitPooledList(n: UiNode, viewport: Size) {
    const g = pooledGroupOf(n);
    const scroll = g && pooledScrollOf(n);
    if (!g || !scroll) return;
    const axis: Axis = scroll.horizontal ? 0 : 1;
    const kids = Layout.rectChildren(n);
    let item: number;
    let spacing: number;
    let across = 1;
    if (g.kind === "LinearLayout") {
      item = kids[0] ? ax(this.rt(kids[0]).sizeDelta, axis) : 0;
      spacing = g.spacing;
    } else {
      const cell = Layout.cellOf(n, g);
      const other: Axis = axis === 0 ? 1 : 0;
      item = ax(cell, axis);
      spacing = ax(g.spacing, axis);
      const pitch = ax(cell, other) + ax(g.spacing, other);
      const room = (other === 0 ? viewport.w : viewport.h) + ax(g.spacing, other);
      across = g.constraint !== 0 ? g.constraintCount : pitch <= 0 ? 1 : Math.max(1, Math.floor((room + 0.001) / pitch));
    }
    const rows = Math.ceil(kids.length / Math.max(1, across));
    const pad = axis === 0 ? g.padding.left + g.padding.right : g.padding.top + g.padding.bottom;
    const r = this.rt(n);
    const span = (axis === 0 ? viewport.w : viewport.h) * (ax(r.anchorMax, axis) - ax(r.anchorMin, axis));
    setAx(r.sizeDelta, axis, pad + (item + spacing) * rows - spacing - span);
  }

  // ---- placing -----------------------------------------------------------------------------------------------------

  /**
   * A world-space canvas (a canvas in a view's 3D world, e.g. on a pack's card): its own rect (size, pivot) stands
   * where its transform is, `toScreen` mapping its rect space (canvas units, y up, origin at its pivot) to screen pixels
   * as the 3D camera sees its plane.
   */
  /** the world-space canvas being placed (placeWorldCanvas): its transform is in its toScreen */
  private worldRoot: UiNode | null = null;
  /** the canvas's depth as its camera sees it (placeWorldCanvas), and each placed node's: its depth and the world
   *  units one of its own units spans */
  private depth: CanvasDepth | null = null;
  private readonly depths = new Map<UiNode, { depth: number; unit: number }>();
  /** a screen space camera canvas's depth (layoutTree without toScreen): its unit is one screen pixel's */
  screenDepth: CanvasDepth | null = null;

  placeWorldCanvas(n: UiNode, toScreen: Matrix, depth?: CanvasDepth): void {
    if (!n.rect) return;
    const scaler = n.component("Scaler");
    this.rts.set(n, { anchorMin: { x: 0, y: 0 }, anchorMax: { x: 0, y: 0 }, pivot: { ...n.rect.pivot }, anchoredPosition: { x: 0, y: 0 }, sizeDelta: { ...n.rect.sizeDelta } });
    const scale = Math.sqrt(Math.abs(toScreen[0] * toScreen[3] - toScreen[1] * toScreen[2]));
    // toScreen already holds the canvas's own transform (its scale, its turn): it is not applied again
    this.worldRoot = n;
    this.depth = depth ?? null;
    if (depth) this.depths.set(n, { depth: depth.depth, unit: depth.unit });
    this.place(n, { x: 0, y: 0, w: 0, h: 0 }, toScreen, 1, [], { scale, refPpu: scaler?.refPpu ?? 100 });
    this.worldRoot = null;
    this.depth = null;
  }

  /**
   * A node of a canvas filmed in perspective standing off its parent's plane (its local z): the camera sees it nearer
   * or farther, so its screen placement scales about the camera's centre of view by its parent's depth over its own.
   * `world`: its placement as if on its parent's plane; returns it as the camera sees it (its children follow it).
   */
  private offPlane(n: UiNode, world: Matrix): Matrix {
    const at = this.depth && n.parent ? this.depths.get(n.parent) : undefined;
    if (!at || !this.depth) return world;
    const depth = at.depth + at.unit * n.localZ;
    this.depths.set(n, { depth, unit: at.unit * Math.abs(n.scale.x) });
    if (depth === at.depth || depth <= 0) return world;
    const k = at.depth / depth;
    const c = this.depth.centre;
    return mul([k, 0, 0, k, c.x * (1 - k), c.y * (1 - k)], world);
  }

  /**
   * Places a node in its parent's rect (local space, y up) and its children after it. A Canvas outside any canvas is a
   * root canvas: it covers the screen, scaled by its CanvasScaler, wherever its transform is.
   */
  place(n: UiNode, parent: Local, parentWorld: Matrix, alpha: number, clips: Clip[], canvas: CanvasInfo | null) {
    if (!n.active) return;
    let root: RectData | undefined;
    if (!canvas && n.rect && n.components.some((c) => c.kind === "Canvas")) {
      const scaler = n.component("Scaler");
      canvas = { scale: canvasScaleFactor(scaler, this.screen), refPpu: scaler?.refPpu ?? 100 };
      parent = { x: 0, y: 0, w: this.screen.w / canvas.scale, h: this.screen.h / canvas.scale };
      parentWorld = mul([1, 0, 0, -1, 0, this.screen.h], [canvas.scale, 0, 0, canvas.scale, 0, 0]);
      root = { anchorMin: { x: 0, y: 0 }, anchorMax: { x: 1, y: 1 }, pivot: { ...n.rect.pivot }, anchoredPosition: { x: 0, y: 0 }, sizeDelta: { x: 0, y: 0 } };
      if (this.screenDepth) {
        // the canvas's plane at its camera's depth: one canvas unit spans its scale in screen pixels
        this.depth = this.screenDepth;
        this.depths.set(n, { depth: this.screenDepth.depth, unit: this.screenDepth.unit * canvas.scale });
      }
    }
    const info = canvas ?? { scale: 1, refPpu: 100 };
    this.refPpu = info.refPpu;
    let local: Local;
    let world: Matrix;
    if (n.rect) {
      if (root) this.rts.set(n, root);
      const fitter = n.component("Fitter");
      if (fitter && !root) this.fit(n, fitter, parent);
      if (!root) this.fitPooledList(n, parent);
      this.measureRules(n);
      for (const rule of this.customRules(n)) rule.size?.(n, parent, this.ctx);
      const r = this.rt(n);
      const x0 = parent.x + parent.w * r.anchorMin.x;
      const x1 = parent.x + parent.w * r.anchorMax.x;
      const y0 = parent.y + parent.h * r.anchorMin.y;
      const y1 = parent.y + parent.h * r.anchorMax.y;
      let w = x1 - x0 + r.sizeDelta.x;
      let h = y1 - y0 + r.sizeDelta.y;
      // an aspect ratio fitter drives one side from the other (its driven size is stored as 0)
      const aspect = n.component("Aspect");
      if (aspect && aspect.ratio > 0) {
        if (aspect.mode === 1) h = w / aspect.ratio;
        else if (aspect.mode === 2) w = h * aspect.ratio;
      }
      const pivot = { x: x0 + (x1 - x0) * r.pivot.x + r.anchoredPosition.x, y: y0 + (y1 - y0) * r.pivot.y + r.anchoredPosition.y };
      const pull = pulls.get(n);
      if (pull) pivot.y += (pull.y - pivot.y) * pull.share;
      local = { x: -r.pivot.x * w, y: -r.pivot.y * h, w, h };
      world = mul(parentWorld, root || n === this.worldRoot ? trs(pivot, 0, { x: 1, y: 1 }) : trs(pivot, n.rotZ, n.scale));
    } else {
      const p = n.localPosition;
      local = { x: parent.x - p.x, y: parent.y - p.y, w: parent.w, h: parent.h };
      world = mul(parentWorld, trs(p, n.rotZ, n.scale));
    }
    if (this.depth && n !== this.worldRoot) world = this.offPlane(n, world);
    const size = { w: local.w, h: local.h };
    const group = n.component("CanvasGroup");
    const a = group ? (group.ignoreParentGroups ? group.alpha : alpha * group.alpha) : alpha;
    const matrix = mul(world, [1, 0, 0, -1, local.x, local.y + local.h]);
    this.out.push({ node: n, size, matrix, rect: bounds(matrix, size), alpha: a, clips, scale: info.scale, refPpu: info.refPpu });

    const linear = n.component("LinearLayout");
    const grid = n.component("GridLayout");
    if (linear) this.linear(n, linear, size);
    else if (grid) this.grid(n, grid, size);
    for (const rule of this.customRules(n)) rule.arrange?.(n, size, this.ctx);
    const childClips = n.component("Mask") ? [...clips, { matrix, size, node: n }] : clips;
    linkChildren(n, false);
    for (const c of n.children) this.place(c, local, world, a, childClips, canvas);
  }
}

/**
 * Lays out a prefab's node tree on a screen of `screen` pixels: every active node in drawing order (the tree's order)
 * with where it lands. A Canvas outside any other canvas covers the screen, scaled by its CanvasScaler; nodes outside
 * any canvas are placed on the screen-sized rect. Text sizes come from `measure` (none: texts have no preferred size).
 */
/** the game's pooled list group on a node (enabled), if any */
function pooledGroupOf(n: UiNode): UiOf<"LinearLayout"> | UiOf<"GridLayout"> | undefined {
  for (const c of n.components) if (c.enabled && (c.kind === "LinearLayout" || c.kind === "GridLayout") && POOLED_GROUPS.has(c.type)) return c;
  return undefined;
}

/**
 * The axis `content` scrolls along when it is the content of the game's pooled list (its group, under the list's own
 * scroll rect), else null. Given its data, such a list sizes its content (Layout.fitPooledList) and puts it at 0 along
 * that axis (ui/scroll.ts).
 */
export function pooledListAxis(content: UiNode): "x" | "y" | null {
  const scroll = pooledGroupOf(content) && pooledScrollOf(content);
  return scroll ? (scroll.horizontal ? "x" : "y") : null;
}

/** The scroll motion of the scroll rect whose content `n` is (the nearest above it), when it is the game's pooled list's. */
function pooledScrollOf(n: UiNode): ScrollMotion | null {
  for (let p = n.parent; p; p = p.parent) {
    const c = p.components.find((k) => k.kind === "Other" && k.scroll);
    if (c?.kind === "Other" && c.scroll) return c.type === POOLED_SCROLL_RECT ? c.scroll : null;
  }
  return null;
}

/** nodes a script moves toward a local y (see pullTowardY) */
const pulls = new WeakMap<UiNode, { y: number; share: number }>();

/**
 * A script's move of a node's local position on y (a tween of it, e.g. a counter sliding out of view): the node stands
 * `share` of the way from where the layout puts it to local y `y` (its parent's units from its pivot, y up), also when
 * a layout group places it (the group keeps such a move until it lays out again). `share` 0 (or `null`) ends it.
 */
export function pullTowardY(n: UiNode, pull: { y: number; share: number } | null): void {
  if (pull && pull.share !== 0) pulls.set(n, pull);
  else pulls.delete(n);
}

/**
 * How a camera filming a canvas in perspective sees its depth: `centre` the screen point (pixels, y down) its view's
 * axis goes through, `depth` how far in front of the camera the canvas's plane stands and `unit` the world units one
 * canvas unit spans (along the view; a screen space camera canvas, laid out without `toScreen`: one screen pixel). A
 * part standing off the plane (its local z) shows scaled about the centre by the plane's depth over its own; without it
 * a canvas is drawn flat.
 */
export interface CanvasDepth {
  centre: V2;
  depth: number;
  unit: number;
}

export function layoutTree(tree: { root: UiNode; toScreen?: Matrix; depth?: CanvasDepth }, screen: Size, measure?: MeasureText): LaidOut[] {
  const layout = new Layout(screen, measure);
  if (tree.depth && !tree.toScreen) layout.screenDepth = tree.depth;
  if (tree.toScreen) {
    layout.placeWorldCanvas(tree.root, tree.toScreen, tree.depth);
    return layout.out;
  }
  layout.place(tree.root, { x: 0, y: 0, w: screen.w, h: screen.h }, [1, 0, 0, -1, 0, screen.h], 1, [], null);
  return layout.out;
}
