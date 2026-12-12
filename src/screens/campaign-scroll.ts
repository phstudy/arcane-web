// A campaign's world scrolls sideways over its whole content, as the client's scroll rect does: offset 0 puts the
// content's left edge on the viewport's left edge (the first map), the largest offset its right edge on the viewport's
// right edge; the range is the content's width less the viewport's (the client's normalized scroll position is
// offset / range). The world prefabs save their content wherever it was last left in the editor (one scrolled
// thousands of units along, some anchored on the viewport's right edge), so that saved place is not the start: the
// content is anchored on the left at its start once, and moved from there. The range comes from the content's own
// width, not from where its last marker stands (a map may end in open ground).
import { scrollBy, ScrollAxis, scrollMotionOf, type ScrollTarget } from "../ui/scroll-inertia";
import type { LaidOut } from "../ui/layout";
import type { ScrollMotion, UiNode, UiTree } from "../ui/tree";
import { WORLD } from "./campaign-bindings";

export class WorldScroll implements ScrollTarget {
  /** the content's place and motion (canvas units: how far it is moved left) */
  readonly axis: ScrollAxis;
  readonly along = "x" as const;
  private scale = 1;
  /** the content's width (canvas units) */
  private readonly width: number;

  constructor(
    private readonly viewport: UiNode,
    content: UiNode,
  ) {
    const rect = content.rect;
    if (!rect) throw new Error(`${content.name}: a campaign world's content needs a RectTransform`);
    // a content stretched with the viewport would change width with the screen; every world's has a fixed width
    if (rect.anchorMin.x !== rect.anchorMax.x) throw new Error(`${content.name}: a campaign world's content must have a fixed width (its x anchors apart: ${rect.anchorMin.x}, ${rect.anchorMax.x})`);
    this.width = rect.sizeDelta.x;
    // anchored on the viewport's left edge, its own left edge there at offset 0
    rect.anchorMin.x = rect.anchorMax.x = 0;
    const start = rect.pivot.x * this.width;
    this.axis = new ScrollAxis(scrollMotionOf(viewport), (o) => (rect.anchoredPosition.x = start - o));
    rect.anchoredPosition.x = start;
  }

  /** how far the content is moved left, in canvas units (past either end while dragged or springing back) */
  get offset(): number {
    return this.axis.offset;
  }

  get motion(): ScrollMotion {
    return this.axis.motion;
  }

  get pixelsPerUnit(): number {
    return this.scale;
  }

  /** the largest offset, as of the last measure(): the content's width past the viewport's */
  get range(): number {
    return this.axis.range;
  }

  /** Takes the viewport's width (and so the range) from a layout of the tree. */
  measure(laidOut: readonly LaidOut[]): void {
    const vp = laidOut.find((l) => l.node === this.viewport);
    if (!vp) return; // not shown
    this.scale = vp.scale;
    this.axis.viewSize = vp.rect.w / (vp.scale || 1);
    this.axis.setRange(Math.max(0, this.width - this.axis.viewSize));
  }

  /** Moves the content by `pixels` screen pixels (as last measured); whether it moved. A drag moves it as a scroll rect's drag does. */
  byPixels(pixels: number): boolean {
    return scrollBy(this, pixels);
  }

  /** Moves the content to `offset` canvas units, within the range; whether it moved. */
  to(offset: number): boolean {
    return this.axis.to(offset);
  }
}

/** The scroll of a campaign's world (cmp_<campaign>/world). */
export function worldScroll(world: UiTree): WorldScroll {
  return new WorldScroll(world.root.find(WORLD.viewport), world.root.find(WORLD.content));
}
