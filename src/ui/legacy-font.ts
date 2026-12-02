// A legacy text's characters (a uGUI Text with a TrueType font, or a label whose font asset the content set lacks) as
// the engine's dynamic font texture holds them: each character rendered from the font file at the pixel size it is
// shown at (into a cell large enough for any glyph, then trimmed to what it covers), kept in an alpha atlas (pages
// filled in rows), drawn as a quad of that atlas by the canvas's default material (an alpha texture: white plus
// _TextureSampleAdd, times the vertex colour). Where the characters go is the layout's (the file's own advances).
import type { AlphaTexture } from "./gl/renderer";
import { cssFont, renderTrimmed } from "./fonts";

/** a character in a page: its rectangle (pixels, rows from the top), where it sits from the pen and baseline */
export interface LegacyGlyph {
  atlas: AlphaTexture;
  x: number;
  y: number;
  w: number;
  h: number;
  /** the rectangle's left from the pen and top above the baseline, in pixels */
  left: number;
  top: number;
}

const PAGE = 1024;
const pages: { atlas: AlphaTexture; x: number; y: number; rowH: number }[] = [];
const glyphs = new Map<string, LegacyGlyph | null>();

function place(w: number, h: number): { atlas: AlphaTexture; x: number; y: number } | null {
  if (w + 2 > PAGE || h + 2 > PAGE) return null;
  let page = pages.at(-1);
  if (page && page.x + w + 1 > PAGE) {
    page.x = 1;
    page.y += page.rowH + 1;
    page.rowH = 0;
  }
  if (!page || page.y + h + 1 > PAGE) {
    page = { atlas: { width: PAGE, height: PAGE, alpha: new Uint8Array(PAGE * PAGE), version: 0 }, x: 1, y: 1, rowH: 0 };
    pages.push(page);
  }
  const at = { atlas: page.atlas, x: page.x, y: page.y };
  page.x += w + 1;
  page.rowH = Math.max(page.rowH, h);
  return at;
}

/** Character `ch` of `family` (none: sans-serif) in style bits `style` at `px` pixels, rendered once. */
export function legacyGlyph(family: string | undefined, style: number, px: number, ch: string): LegacyGlyph | null {
  const key = `${family ?? ""}|${style & 3}|${px}|${ch}`;
  const have = glyphs.get(key);
  if (have !== undefined) return have;
  if (typeof OffscreenCanvas === "undefined") return null;
  let glyph: LegacyGlyph | null = null;
  const r = ch.trim() ? renderTrimmed(cssFont(family, px, style), px, ch) : null;
  const at = r ? place(r.w, r.h) : null;
  if (r && at) {
    const a = at.atlas;
    for (let y = 0; y < r.h; y++) a.alpha.set(r.cover.subarray(y * r.w, (y + 1) * r.w), (at.y + y) * a.width + at.x);
    a.version++;
    glyph = { atlas: a, x: at.x, y: at.y, w: r.w, h: r.h, left: r.left, top: r.top };
  }
  glyphs.set(key, glyph);
  return glyph;
}
