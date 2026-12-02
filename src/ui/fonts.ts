// Text drawn with a font file rather than a font asset's atlas: a legacy uGUI text's font (a TrueType file of the content
// set, registered with the browser by the font store), or the browser's sans-serif for a font the content set lacks.

/** A canvas `font` value for a family (none: sans-serif). `style` holds the style bits (1: bold, 2: italic). */
export function cssFont(family: string | undefined, size: number, style = 0): string {
  return `${style & 2 ? "italic " : ""}${style & 1 ? "bold " : ""}${size}px ${family ? `"${family}"` : "sans-serif"}`;
}

/** a character rendered from a font: its coverage (rows from the top), size, and where it sits from the pen and baseline */
export interface Rendered {
  cover: Uint8Array;
  w: number;
  h: number;
  /** the rectangle's left from the pen and top above the baseline, in pixels */
  left: number;
  top: number;
}

let scratch: OffscreenCanvasRenderingContext2D | undefined;

/**
 * Character `ch` rendered in canvas font `font` at `px` pixels into a cell no glyph reaches out of (an em left of the
 * pen, two above the baseline), trimmed to what it covers with a pixel of margin; null when it covers nothing (a space).
 */
export function renderTrimmed(font: string, px: number, ch: string): Rendered | null {
  const cell = Math.ceil(px * 3) + 2;
  const penX = Math.ceil(px) + 1;
  const baseY = Math.ceil(px * 2) + 1;
  scratch ??= new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: true })!;
  const ctx = scratch;
  if (ctx.canvas.width < cell || ctx.canvas.height < cell) {
    ctx.canvas.width = Math.max(ctx.canvas.width, cell);
    ctx.canvas.height = Math.max(ctx.canvas.height, cell);
  }
  ctx.clearRect(0, 0, cell, cell);
  ctx.font = font;
  ctx.fillStyle = "#fff";
  ctx.textBaseline = "alphabetic";
  ctx.fillText(ch, penX, baseY);
  const rgba = ctx.getImageData(0, 0, cell, cell).data;
  let x0 = cell;
  let y0 = cell;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < cell; y++)
    for (let x = 0; x < cell; x++)
      if (rgba[(y * cell + x) * 4 + 3]) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  if (x1 < 0) return null;
  x0 = Math.max(0, x0 - 1);
  y0 = Math.max(0, y0 - 1);
  const w = Math.min(cell, x1 + 2) - x0;
  const h = Math.min(cell, y1 + 2) - y0;
  const cover = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) cover[y * w + x] = rgba[((y0 + y) * cell + x0 + x) * 4 + 3]!;
  return { cover, w, h, left: penX - x0, top: baseY - y0 };
}
