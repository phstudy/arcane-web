// Synthetic views for binding tests: only the nodes a binding touches, at the paths the real prefabs have them.
import { UiNode, type RectData, type SpriteRef, type UiComponent, type UiTree } from "../../src/ui/tree";

export const label = (s = ""): UiComponent => ({
  type: "Label",
  enabled: true,
  kind: "Text",
  text: s,
  font: null,
  material: null,
  size: 10,
  autoSize: false,
  sizeMin: 10,
  sizeMax: 10,
  color: [1, 1, 1, 1],
  halign: 1,
  valign: 256,
  style: 0,
  spacing: 0,
  lineSpacing: 0,
  wrap: false,
  margin: [0, 0, 0, 0],
});
export const sprite = (pathId: bigint): SpriteRef => ({ bundle: "shared", pathId, w: 16, h: 16, border: [0, 0, 0, 0], ppu: 100 });
export const image = (s: SpriteRef | null = null): UiComponent => ({
  type: "Image",
  enabled: true,
  kind: "Image",
  sprite: s,
  color: [1, 1, 1, 1],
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
export const raw = (): UiComponent => ({ type: "RawImage", enabled: true, kind: "RawImage", texture: null, color: [1, 1, 1, 1], uvRect: { x: 0, y: 0, w: 1, h: 1 } });
export const other = (type: string, extra: Partial<UiComponent> = {}): UiComponent => ({ type, enabled: true, kind: "Other", ...extra }) as UiComponent;

const rect = (): RectData => ({ anchorMin: { x: 0.5, y: 0.5 }, anchorMax: { x: 0.5, y: 0.5 }, pivot: { x: 0.5, y: 0.5 }, anchoredPosition: { x: 0, y: 0 }, sizeDelta: { x: 10, y: 10 } });

/**
 * A node tree from paths: every path (and each of its prefixes) becomes a node, in the order first named; a path's
 * components are the ones given. A path starting with "-" is an inactive node.
 */
export function build(rootName: string, spec: Record<string, UiComponent[]>): UiNode {
  const root = new UiNode({ name: rootName, active: true, rect: rect(), components: [], children: [] });
  for (const [raw, comps] of Object.entries(spec)) {
    const inactive = raw.startsWith("-");
    const path = inactive ? raw.slice(1) : raw;
    let at = root;
    for (const name of path.split("/")) {
      let next = at.children.find((c) => c.name === name);
      if (!next) {
        next = new UiNode({ name, active: true, rect: rect(), components: [], children: [] });
        at.children.push(next);
      }
      at = next;
    }
    at.components.push(...comps);
    if (inactive) at.active = false;
  }
  return root;
}

export const view = (bundle: string, root: UiNode, prefabs: Record<string, UiNode> = {}): UiTree => ({ bundle, path: `assets/${bundle}.prefab`, root, prefabs });
