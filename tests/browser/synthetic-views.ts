// Synthetic views with rects, for test pages that tap: a 1000 × 500 reference canvas (a 1280 wide page: 1.28 px per unit).
import { UiNode, type RectData, type UiComponent, type UiTree } from "../../src/ui/tree";


export const v = (x: number, y: number) => ({ x, y });
/** `w` × `h` canvas units, `x` right and `y` down from the parent's top-left */
export const box = (x: number, y: number, w: number, h: number): RectData => ({ anchorMin: v(0, 1), anchorMax: v(0, 1), pivot: v(0, 1), anchoredPosition: v(x, -y), sizeDelta: v(w, h) });
export const stretch: RectData = { anchorMin: v(0, 0), anchorMax: v(1, 1), pivot: v(0, 1), anchoredPosition: v(0, 0), sizeDelta: v(0, 0) };
export const solid = (r: number, g: number, b: number): UiComponent => ({
  type: "Image",
  enabled: true,
  kind: "Image",
  sprite: null,
  color: [r, g, b, 1],
  imageType: 0,
  fillMethod: 0,
  fillAmount: 1,
  fillOrigin: 0,
  fillClockwise: true,
  preserveAspect: false,
  fillCenter: true,
  ppuMul: 1,
  slicedFill: false,
});
export const rootCanvas: UiComponent[] = [
  { type: "Canvas", enabled: true, kind: "Canvas", sortingOrder: 0, overrideSorting: false },
  { type: "CanvasScaler", enabled: true, kind: "Scaler", mode: 1, ref: v(1000, 500), match: 0, screenMatchMode: 0, scaleFactor: 1, refPpu: 100 },
];
/** a node owns its rect (a copy: the shared `stretch` would move every node that uses it when a screen moves one) */
export const ui = (name: string, rect: RectData | null, components: UiComponent[] = [], children: UiNode[] = []) =>
  new UiNode({ name, active: true, rect: rect && structuredClone(rect), components, children });

/** a view whose root holds one root canvas named "Overlay Canvas", with nodes at the given paths below it */
export function viewWith(nodes: [path: string, rect: RectData, components?: UiComponent[]][]): UiTree {
  const canvas = ui("Overlay Canvas", stretch, rootCanvas);
  for (const [path, rect, components] of nodes) {
    const names = path.split("/").slice(1);
    let at = canvas;
    names.forEach((name, i) => {
      let next = at.children.find((c) => c.name === name);
      if (!next) at.children.push((next = ui(name, i === names.length - 1 ? rect : stretch, i === names.length - 1 ? (components ?? []) : [])));
      at = next;
    });
  }
  return { bundle: "b", path: "p", root: ui("View", null, [], [canvas]), prefabs: {} };
}
export const text = (t = ""): UiComponent => ({ type: "Label", enabled: true, kind: "Text", text: t, font: null, material: null, size: 20, autoSize: false, sizeMin: 20, sizeMax: 20, color: [1, 1, 1, 1], halign: 2, valign: 512, style: 0, spacing: 0, lineSpacing: 0, wrap: false, margin: [0, 0, 0, 0] });
export const rawImage = (): UiComponent => ({ type: "RawImage", enabled: true, kind: "RawImage", texture: null, color: [1, 1, 1, 1], uvRect: { x: 0, y: 0, w: 1, h: 1 } });
