// A pinned (sticky) row of a scroll list, as the game's lists keep one row in sight: while the row is wholly inside the
// list's viewport it shows where it is; once any of it is outside, a copy of it stands at the list's edge on that side
// (the top when the row is above the view, the bottom when below), as wide and high as the row, and the rows the copy
// covers (the pinned row itself among them) are not drawn and take no pointer; their places in the layout are kept.
//
// The screen builds the copy (the row bound the same) and calls update() after each layout; update() says whether the
// picture changed (draw again). A tap on the copy is a tap on its row (rowOf).
import type { LaidOut } from "./layout";
import type { UiComponent, UiNode } from "./tree";

/** layout rounding: a row this close to the viewport's edge counts as inside */
const EPS = 0.5;

/** the hidden look given to a covered row (kept in its layout, not drawn, no pointer) */
const covered = (): UiComponent => ({ type: "CanvasGroup", enabled: true, kind: "CanvasGroup", alpha: 0, ignoreParentGroups: false, blocksRaycasts: false }) as UiComponent;

export class StickyRow {
  /** the copy standing at the edge (null: none shown) */
  private shown: UiNode | null = null;
  private atBottom = false;
  private readonly hiding = new Map<UiNode, UiComponent>();

  constructor(
    /** the scroll list: the copy stands at its edges (it is the copy's parent) */
    private readonly list: UiNode,
    private readonly viewport: UiNode,
    private readonly content: UiNode,
    /** the pinned row's index among the content's active rows */
    readonly index: number,
    /** a copy of the pinned row, bound as it is */
    private readonly makeCopy: () => UiNode,
  ) {}

  private rows(): UiNode[] {
    return this.content.children.filter((c) => c.active);
  }

  /** the copy while it shows */
  get copy(): UiNode | null {
    return this.shown;
  }

  /** whether the copy stands at the bottom edge (else the top) while it shows */
  get bottom(): boolean {
    return this.atBottom;
  }

  /** The pinned row's index when the pointer is on its copy, else null. */
  rowOf(on: readonly UiNode[]): number | null {
    const c = this.shown;
    if (!c) return null;
    for (const n of on) for (let p: UiNode | null = n; p; p = p.parent) if (p === c) return this.index;
    return null;
  }

  /** Takes the copy away and shows the covered rows again (the list is rebound). */
  dispose(): void {
    if (this.shown) this.list.children = this.list.children.filter((c) => c !== this.shown);
    this.shown = null;
    for (const [r, g] of this.hiding) r.components = r.components.filter((c) => c !== g);
    this.hiding.clear();
  }

  /** Places the copy and the covered rows from a layout of the tree; whether anything changed. */
  update(laid: readonly LaidOut[]): boolean {
    const row = this.rows()[this.index];
    const vp = laid.find((l) => l.node === this.viewport);
    const at = row && laid.find((l) => l.node === row);
    const list = laid.find((l) => l.node === this.list);
    if (!row || !vp || !at || !list) return this.set(null, false, laid);
    const above = at.rect.y < vp.rect.y - EPS;
    const below = at.rect.y + at.rect.h > vp.rect.y + vp.rect.h + EPS;
    if (!above && !below) return this.set(null, false, laid);
    return this.set(at, below && !above, laid, list);
  }

  private set(row: LaidOut | null | undefined, bottom: boolean, laid: readonly LaidOut[], list?: LaidOut): boolean {
    let changed = false;
    if (!row || !list) {
      if (this.shown) {
        this.list.children = this.list.children.filter((c) => c !== this.shown);
        this.shown = null;
        changed = true;
      }
      return this.cover(null, laid) || changed;
    }
    const scale = list.scale || 1;
    const w = row.rect.w / scale;
    const h = row.rect.h / scale;
    if (!this.shown || this.atBottom !== bottom) {
      if (this.shown) this.list.children = this.list.children.filter((c) => c !== this.shown);
      const copy = this.makeCopy();
      copy.active = true;
      const r = copy.rect;
      if (r) {
        // at the list's left edge as wide as the row, at its top or bottom edge as high as the row
        r.anchorMin = { x: 0, y: bottom ? 0 : 1 };
        r.anchorMax = { x: 0, y: bottom ? 0 : 1 };
        r.sizeDelta = { x: w, y: h };
        r.anchoredPosition = { x: w * r.pivot.x, y: bottom ? h * r.pivot.y : -h * (1 - r.pivot.y) };
      }
      this.list.children = [...this.list.children, copy];
      this.shown = copy;
      this.atBottom = bottom;
      changed = true;
    }
    // the rows the copy covers: those overlapping the band it takes at the edge
    const top = bottom ? list.rect.y + list.rect.h - row.rect.h : list.rect.y;
    return this.cover({ top, bottom: top + row.rect.h }, laid) || changed;
  }

  /** hides the rows overlapping `band` (screen pixels) and shows the others again; whether any changed */
  private cover(band: { top: number; bottom: number } | null, laid: readonly LaidOut[]): boolean {
    let changed = false;
    for (const r of this.rows()) {
      const l = laid.find((x) => x.node === r);
      const hide = !!band && !!l && l.rect.y < band.bottom - EPS && l.rect.y + l.rect.h > band.top + EPS;
      const had = this.hiding.get(r);
      if (hide && !had) {
        const g = covered();
        r.components.push(g);
        this.hiding.set(r, g);
        changed = true;
      } else if (!hide && had) {
        r.components = r.components.filter((c) => c !== had);
        this.hiding.delete(r);
        changed = true;
      }
    }
    return changed;
  }
}

