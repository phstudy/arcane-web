// A tap on a link in a label (TextMesh Pro's <link=…> runs): which link of which label lies under a screen point, by
// where the drawing lays the label's characters out (labelLinks). Every screen asks it the same way.
import { labelLinks, type LinkBox } from "./draw";
import { inside, toLocal } from "./hit";
import type { LaidOut } from "./layout";
import type { UiNode } from "./tree";

/** the link a point is on: its label, its id and its number among the label's links */
export interface LinkHit {
  node: UiNode;
  id: string;
  index: number;
}

/** the link of `box` under label point (u, v) */
const onBox = (b: LinkBox, u: number, v: number) => u >= b.x0 && u <= b.x1 && v >= b.y0 && v <= b.y1;

/** The link under screen pixel (x, y) in a layout's labels (the topmost label first); null when none is. */
export function linkAt(laidOut: readonly LaidOut[], x: number, y: number, links: typeof labelLinks = labelLinks): LinkHit | null {
  for (let i = laidOut.length - 1; i >= 0; i--) {
    const l = laidOut[i]!;
    const text = l.node.component("Text");
    if (!text || !text.text.includes("<link")) continue;
    if (!inside(l.matrix, l.size, x, y) || !l.clips.every((c) => inside(c.matrix, c.size, x, y))) continue;
    const p = toLocal(l.matrix, x, y)!;
    const box = links(text, l.size.w, l.size.h)?.find((b) => onBox(b, p.u, p.v));
    if (box) return { node: l.node, id: box.id, index: box.index };
  }
  return null;
}
