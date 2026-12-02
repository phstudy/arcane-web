// Render textures in the UI layer: a RawImage whose texture is a render texture shows what a 3D camera films at run
// time (a trophy turning on its stand, the seeker's flame). The camera draws in its own WebGL context
// (three/render-textures.ts); the UI layer samples that context's canvas as the RawImage's texture, uploaded again each
// frame the image changed. The source is pulled when the RawImage is drawn (`refresh`): a texture nobody shows is not
// filmed, and the film is always the frame's own (filmed before the UI samples it).
import type { LiveImage } from "./gl/renderer";
import type { UiNode, UiOf } from "./tree";

/** What a RawImage shows in place of its render texture. */
export interface RenderTextureSource {
  /** the canvas the camera draws into (several textures may share it) */
  readonly image: LiveImage;
  /** this texture's part of the canvas: pixels, rows from the top */
  readonly rect: { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
  /** brings the image up to this frame (the camera films at most once a frame) */
  refresh(): void;
}

/** kept beside the component (a tree crosses structured clones; the source holds a canvas) */
const shown = new WeakMap<UiOf<"RawImage">, RenderTextureSource>();

/** `node`'s RawImage shows `source` (null: its own texture again). Throws when the node has no RawImage. */
export function showRenderTexture(node: UiNode, source: RenderTextureSource | null): void {
  const raw = node.component("RawImage");
  if (!raw) throw new Error(`${node.name} has no RawImage to show a render texture in`);
  if (source) shown.set(raw, source);
  else shown.delete(raw);
}

/** the render texture a RawImage shows, if a screen gave it one */
export const renderTextureOf = (raw: UiOf<"RawImage">): RenderTextureSource | undefined => shown.get(raw);

/** where a source's rect lies in its image as uv (from the bottom left): [u0, v0, u1, v1], as sprite rects are */
export function renderTextureUvs(s: Pick<RenderTextureSource, "image" | "rect">): [number, number, number, number] {
  const { width: W, height: H } = s.image;
  const { x, y, w, h } = s.rect;
  return [x / W, 1 - (y + h) / H, (x + w) / W, 1 - y / H];
}
