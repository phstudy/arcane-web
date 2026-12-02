// A scroll rect along one axis: the content node moved by an offset (canvas units), kept between the start and the
// point where the content's farthest item (a child in its layout, plus the layout group's end padding) meets the
// viewport's far edge. The range is measured from a layout, so it follows the items the screen put in and the screen
// size. Vertical: the content moves up (a list read downwards); horizontal: it moves left (a map read rightwards).
// A drag moves one as the engine's scroll rect does (past an elastic list's ends with a rubber band), and it moves on
// after the release: its inertia, or springing back to its end (ui/scroll-inertia.ts).
import { pooledListAxis, type LaidOut } from "./layout";
import { ScrollAxis, scrollBy, scrollMotionOf, type ScrollTarget } from "./scroll-inertia";
import type { ScrollMotion, UiNode } from "./tree";

/** the content's items: with a layout group, the children that take part in it (a background that ignores the layout
 *  is none); without one, every child */
function itemsOf(content: UiNode): Set<UiNode> {
  const grouped = !!(content.component("LinearLayout") ?? content.component("GridLayout"));
  return new Set(grouped ? content.children.filter((c) => !c.component("LayoutElement")?.ignore) : content.children);
}

class AxisScroll implements ScrollTarget {
  /** the content's place and motion along the axis (canvas units: how far it is moved up / left) */
  readonly axis: ScrollAxis;
  readonly along: "x" | "y";
  /** screen pixels per canvas unit, as of the last measure() */
  private scale = 1;
  private readonly base: number;

  constructor(
    private readonly viewport: UiNode,
    private readonly content: UiNode,
    private readonly dir: "x" | "y",
  ) {
    if (!content.rect) throw new Error(`${content.name}: a scroll view's content needs a RectTransform`);
    const rect = content.rect;
    // the game's pooled list, given its data, puts its content at 0 along its scroll axis
    if (pooledListAxis(content) === dir) rect.anchoredPosition[dir] = 0;
    this.base = rect.anchoredPosition[dir];
    this.along = dir;
    this.axis = new ScrollAxis(scrollMotionOf(viewport), (o) => (rect.anchoredPosition[dir] = dir === "y" ? this.base + o : this.base - o));
  }

  /** how far the content is moved (up / left), in canvas units (past either end while an elastic list is dragged or springs back) */
  get offset(): number {
    return this.axis.offset;
  }

  get motion(): ScrollMotion {
    return this.axis.motion;
  }

  get pixelsPerUnit(): number {
    return this.scale;
  }

  /** the largest offset, as of the last measure() */
  get range(): number {
    return this.axis.range;
  }

  /** Takes the scroll range from a layout of the tree (done with the current offset). */
  measure(laidOut: readonly LaidOut[]): void {
    const vp = laidOut.find((l) => l.node === this.viewport);
    if (!vp) return; // not shown
    this.scale = vp.scale;
    this.axis.viewSize = (this.dir === "y" ? vp.rect.h : vp.rect.w) / (vp.scale || 1);
    const items = itemsOf(this.content);
    const far = (r: LaidOut["rect"]) => (this.dir === "y" ? r.y + r.h : r.x + r.w);
    let end = -Infinity;
    for (const l of laidOut) if (items.has(l.node) && l.node.active) end = Math.max(end, far(l.rect));
    if (end === -Infinity) {
      this.axis.setRange(0);
    } else {
      const group = this.content.component("GridLayout") ?? this.content.component("LinearLayout");
      const pad = (this.dir === "y" ? group?.padding.bottom : group?.padding.right) ?? 0;
      // measured at the current offset, the range carries the layout's rounding (290.00000000000006 at the far end):
      // kept to a millionth of a canvas unit, so the far end is the same number however far the list was moved
      this.axis.setRange(Math.max(0, Math.round((this.offset + (end - far(vp.rect)) / vp.scale + pad) * 1e6) / 1e6));
    }
  }

  /**
   * The offset that brings the content's item `index` (in its layout's order, active ones) to the start, as a wrapped
   * scroll rect scrolls to an index: the item's distance from the first item along the axis, within the range (as of
   * the layout `laidOut`, done with the current offset); null when the item is not laid out.
   */
  indexOffset(laidOut: readonly LaidOut[], index: number): number | null {
    const items = [...itemsOf(this.content)].filter((n) => n.active);
    const first = laidOut.find((l) => l.node === items[0]);
    const at = laidOut.find((l) => l.node === items[index]);
    if (!first || !at) return null;
    const d = this.dir === "y" ? at.rect.y - first.rect.y : at.rect.x - first.rect.x;
    return Math.min(this.range, Math.max(0, d / this.scale));
  }

  /** Moves the content by `pixels` screen pixels (as last measured); whether it moved. A drag moves it as a scroll rect's drag does. */
  byPixels(pixels: number): boolean {
    return scrollBy(this, pixels);
  }

  /** Moves the content by `delta` canvas units (back when negative), within the range; whether it moved. */
  by(delta: number): boolean {
    return this.to(this.offset + delta);
  }

  /** Moves the content to `offset` canvas units, within the range; whether it moved. */
  to(offset: number): boolean {
    return this.axis.to(offset);
  }
}

/** A vertical scroll rect: positive offsets move the content up. */
export class VerticalScroll extends AxisScroll {
  constructor(viewport: UiNode, content: UiNode) {
    super(viewport, content, "y");
  }
}

/** A horizontal scroll rect: positive offsets move the content left. */
export class HorizontalScroll extends AxisScroll {
  constructor(viewport: UiNode, content: UiNode) {
    super(viewport, content, "x");
  }
}

/**
 * A feed read upwards (a chat): its content stands on the viewport's bottom with the newest item lowest; positive
 * offsets move the content down to bring older items in, until the topmost item (plus the group's top padding) meets
 * the viewport's top edge.
 */
export class UpwardScroll implements ScrollTarget {
  /** the content's place and motion (canvas units: how far it is moved down) */
  readonly axis: ScrollAxis;
  readonly along = "y" as const;
  private scale = 1;
  private readonly base: number;

  constructor(
    private readonly viewport: UiNode,
    private readonly content: UiNode,
  ) {
    if (!content.rect) throw new Error(`${content.name}: a scroll view's content needs a RectTransform`);
    const rect = content.rect;
    this.base = rect.anchoredPosition.y;
    this.axis = new ScrollAxis(scrollMotionOf(viewport), (o) => (rect.anchoredPosition.y = this.base - o));
  }

  /** how far the content is moved down, in canvas units */
  get offset(): number {
    return this.axis.offset;
  }

  get motion(): ScrollMotion {
    return this.axis.motion;
  }

  get pixelsPerUnit(): number {
    return this.scale;
  }

  get range(): number {
    return this.axis.range;
  }

  /** Takes the scroll range from a layout of the tree (done with the current offset). */
  measure(laidOut: readonly LaidOut[]): void {
    const vp = laidOut.find((l) => l.node === this.viewport);
    if (!vp) return;
    this.scale = vp.scale;
    this.axis.viewSize = vp.rect.h / (vp.scale || 1);
    const items = itemsOf(this.content);
    let top = Infinity;
    for (const l of laidOut) if (items.has(l.node) && l.node.active) top = Math.min(top, l.rect.y);
    const g = this.content.components.find((c) => c.kind === "Other" && c.padding);
    const pad = g?.kind === "Other" ? (g.padding?.top ?? 0) : 0;
    this.axis.setRange(top === Infinity ? 0 : Math.max(0, this.offset + (vp.rect.y - top) / vp.scale + pad));
  }

  /** Moves the content by `pixels` screen pixels (down: older items); whether it moved. A drag moves it as a scroll rect's drag does. */
  byPixels(pixels: number): boolean {
    return scrollBy(this, pixels);
  }

  /** Moves the content to `offset` canvas units (0: the newest item at the bottom), within the range. */
  to(offset: number): boolean {
    return this.axis.to(offset);
  }
}
