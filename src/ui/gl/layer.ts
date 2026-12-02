// The page's one UI layer: a single WebGL 2 context (on an offscreen canvas) draws every screen's canvases, so each
// material's program is compiled once and each texture uploaded once for all of them. The offscreen drawing buffer only
// grows (to the largest canvas drawn): a canvas draws into its bottom-left corner at its own size, and that corner is
// copied onto the page canvas (a GPU copy), so canvases of different sizes in one frame do not reallocate the buffer. A
// canvas is drawn only when its screen asks (something on it changed, or it shows motion).
import { CanvasBatch } from "../draw";
import { UiRenderer } from "./renderer";

let renderer: UiRenderer | null = null;
const batch = new CanvasBatch();

function layer(): UiRenderer {
  renderer ??= new UiRenderer(new OffscreenCanvas(1, 1));
  return renderer;
}

/** whether the last frame drew something that moves by itself (particles, a shader reading the time) */
let lastMoving = false;
export const drawnMoving = (): boolean => lastMoving;

/** the page canvases' 2D contexts the frames are copied into */
const targets = new WeakMap<object, CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null>();

/** The drawing buffer's size for a canvas of w × h: grown to hold it, never shrunk. */
export function bufferSize(have: { width: number; height: number }, w: number, h: number): { width: number; height: number } {
  return { width: Math.max(have.width, w), height: Math.max(have.height, h) };
}

/**
 * Draws a frame for page canvas `target` at its pixel size: `build` adds the canvas's nodes to the batch; the frame
 * is cleared to `clear` (premultiplied rgba) first.
 */
export function drawCanvas(target: HTMLCanvasElement | OffscreenCanvas, clear: readonly number[], time: number, build: (batch: CanvasBatch) => void): void {
  const r = layer();
  const off = r.canvas as OffscreenCanvas;
  const w = Math.max(1, target.width);
  const h = Math.max(1, target.height);
  const size = bufferSize(off, w, h);
  if (off.width !== size.width || off.height !== size.height) {
    off.width = size.width;
    off.height = size.height;
  }
  batch.begin(w, h);
  build(batch);
  r.begin({ width: w, height: h, time }, clear);
  r.draw(batch.mesh, batch.calls, batch.count);
  lastMoving = batch.moving || r.takeTimed();
  let ctx = targets.get(target);
  if (ctx === undefined) targets.set(target, (ctx = target.getContext("2d") as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null));
  if (!ctx) return;
  // the frame is the buffer's bottom-left w × h (GL rows go up): in the canvas's image rows, from off.height - h
  ctx.globalCompositeOperation = "copy";
  ctx.drawImage(off, 0, off.height - h, w, h, 0, 0, w, h);
}
