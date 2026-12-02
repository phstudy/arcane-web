// Builds a canvas's draw: its laid-out uGUI nodes as uGUI meshes them (ui/gl/mesh.ts: images simple, 9-sliced, tiled,
// filled, preserve aspect; raw images; labels' characters from their font assets' distance field atlases with TMP's
// vertex data; a legacy text's characters; UI particle graphics), each graphic with its own material (or the canvas's
// default), the CanvasGroup alpha in its vertex colours, RectMask2D clipping as a clip rect and Mask clipping with the
// stencil values uGUI's stencil materials set. The UI layer (ui/gl/renderer.ts) runs the draws.

import type { Assets } from "../content/assets";
import type { SpriteBitmap } from "../content/images";
import type { UiMaterialData } from "../content/ui-material";
import { fonts, type Glyph, type LoadedFont, type LoadedSpriteAsset } from "./font-store";
import { renderTextureOf, renderTextureUvs } from "./render-texture";
import { imageMesh, rawImageMesh, spriteUvs, UiMesh, VERTEX_FLOATS, type SpriteData, type Xform } from "./gl/mesh";
import type { DrawCall, GlMaterial, StencilOverride, TextureSource } from "./gl/renderer";
import { legacyGlyph } from "./legacy-font";
import { DEFAULT_MATERIAL, glMaterial, materials } from "./materials";
import { materialPadding, type GlyphQuad } from "./text-glyphs";
import { particleMesh, trailMesh } from "./ui-particles";
import { motionNow, motionSince } from "../motion/clock";
import { gradientShimmer, type ShimmerMode } from "../motion/gradient-shimmer";
import { autoSize, blockHeight, wrapRoom, DEFAULT_FACE, faceWidth, firstBaseline, lineAdvance, lineBaselines, onLineBreaking, overflowLines, wrapLines, type FontFace, type Width, type WrapMode } from "./text-layout";
import type { Clip, LaidOut, MeasureText, Rect, Size } from "./layout";
import { areaLength, charRuns, charSizes, legacyRuns, lengthOf, linePositions, MARK, richRuns, sizeOf, type RunSize, type RunStyle, type TagAssets, type TextRun } from "./rich-text";
import { imageKey, imageRefs, type Rgba, type UiNode, type UiOf, type UiText, type UiTree } from "./tree";

/** decoded images by `imageKey` */
export type Images = Map<string, SpriteBitmap>;

/** Fetches every image a tree draws; one that fails to decode is left out (and drawn as nothing). */
export async function loadImages(assets: Pick<Assets, "image">, tree: UiTree): Promise<Images> {
  const refs = imageRefs(tree);
  const got = await Promise.allSettled(refs.map((r) => assets.image(r.bundle, r.pathId)));
  const images: Images = new Map();
  got.forEach((g, i) => {
    if (g.status === "fulfilled") images.set(imageKey(refs[i]!), g.value);
  });
  return images;
}

/** a sprite as the mesh reads it */
const spriteData = (img: SpriteBitmap): SpriteData => ({ rect: img.rect, pad: img.pad, border: img.border, ppu: img.ppu, texW: img.bitmap.width, texH: img.bitmap.height });

// ---- the canvas's draw -------------------------------------------------------------------------------------------

/** a draw's mask state: the RectMask2D clip rect (canvas space) and soft edge, the stencil values, the alpha clip */
interface MaskState {
  clip: readonly number[] | null;
  softness: readonly number[];
  stencil: StencilOverride | null;
  alphaClip: boolean;
}

const NO_SOFTNESS: readonly number[] = [0, 0];

/**
 * A canvas's vertices and draws, built anew each frame into the same buffers (a draw continuing the one before with
 * the same state joins it).
 */
export class CanvasBatch {
  readonly mesh = new UiMesh();
  readonly calls: DrawCall[] = [];
  /** draws used this frame */
  count = 0;
  /** screen pixels, and the pixels per canvas unit of the node being added (its root canvas's) */
  width = 1;
  height = 1;
  scale = 1;
  /** particles were drawn (they move: the canvas draws again next frame) */
  moving = false;

  begin(width: number, height: number): void {
    this.mesh.clear();
    this.count = 0;
    this.width = width;
    this.height = height;
    this.moving = false;
  }

  /** the map from a laid-out node's rect (y up from its bottom-left) to canvas space (y up from the screen's centre) */
  xform(o: LaidOut, out: Xform): Xform {
    const [a, b, c, d, e, f] = o.matrix;
    const s = o.scale || 1;
    const h = o.size.h;
    this.scale = s;
    out.a = a / s;
    out.c = -c / s;
    out.e = (c * h + e - this.width / 2) / s;
    out.b = -b / s;
    out.d = d / s;
    out.f = (this.height / 2 - d * h - f) / s;
    return out;
  }

  /** the quads written since vertex `start` drawn with this state */
  add(material: GlMaterial, texture: TextureSource | null, mask: MaskState, start: number): DrawCall | null {
    const first = start / 4;
    const n = this.mesh.count / 4 - first;
    if (n <= 0) return null;
    const last = this.count > 0 ? this.calls[this.count - 1]! : null;
    if (last && last.material === material && last.texture === texture && last.clip === mask.clip && last.softness === mask.softness && last.stencil === mask.stencil && last.alphaClip === mask.alphaClip && last.scale === this.scale && last.first + last.count === first) {
      last.count += n;
      return last;
    }
    return this.push(material, texture, mask, first, n);
  }

  /** a draw of quads already written (a Mask's graphic again, to undo its stencil) */
  push(material: GlMaterial, texture: TextureSource | null, mask: MaskState, first: number, n: number): DrawCall {
    let c = this.calls[this.count];
    if (!c) this.calls.push((c = { material, texture, clip: null, softness: NO_SOFTNESS, stencil: null, alphaClip: false, scale: 1, first, count: n }));
    c.material = material;
    c.texture = texture;
    c.clip = mask.clip;
    c.softness = mask.softness;
    c.stencil = mask.stencil;
    c.alphaClip = mask.alphaClip;
    c.scale = this.scale;
    c.first = first;
    c.count = n;
    this.count++;
    return c;
  }
}

// ---- text ----------------------------------------------------------------------------------------------------------

/**
 * What the named-asset tags find: the font assets and materials loaded (TMP's material reference manager knows the
 * assets it has loaded). Colour gradient presets and style sheets TMP loads from its resources and settings, which the
 * content set does not hold: <gradient=…> and <style=…> stay as text, as in the original.
 */
const TAG_ASSETS: TagAssets = { font: (n) => !!fonts.byName(n), material: (n) => !!fonts.materialByName(n) };

/** Rich text as plain text: a line break tag (TextMesh Pro's <br>) breaks the line, the other tags are dropped. */
export function plainRichText(text: string): string {
  return richRuns(text, undefined, TAG_ASSETS)
    .map((r) => r.text)
    .join("")
    .replaceAll(MARK, "");
}

/** the case style's change (otherwise the case as written: the font assets draw lower case too) */
const caseOf =
  (t: Pick<UiText, "style">) =>
  (s: string): string =>
    t.style & 16 ? s.toUpperCase() : t.style & 8 ? s.toLowerCase() : s;

/** the fields that say how a label's text is read */
type TextOf = Pick<UiText, "text" | "style"> & Partial<Pick<UiText, "legacy" | "plainText" | "spriteRef" | "overflow">>;

/** how a label's text is read and cased (and whether its sprite asset has loaded), as a cache key */
const readKey = (t: TextOf): string => `${t.legacy ? (t.plainText ? "p" : "l") : "t"}${t.style}${t.overflow === PAGE_OVERFLOW ? "P" : ""}${t.spriteRef ? `|${t.spriteRef}${fonts.spriteAsset(t.spriteRef) ? "+" : ""}` : ""}`;

/** the label's tag assets: the loaded font assets and materials, and its own sprite asset (loaded when a sprite tag asks) */
function tagAssets(t: TextOf): TagAssets {
  if (!/<sprite\b/i.test(t.text)) return TAG_ASSETS;
  if (t.spriteRef && !fonts.spriteAsset(t.spriteRef)) fonts.request(undefined, undefined, t.spriteRef);
  // a named sprite asset (<sprite="…">) is looked for in TMP's Resources path, which holds none
  return { ...TAG_ASSETS, sprite: (tag) => (tag.asset !== undefined ? null : fonts.findSprite(t.spriteRef, tag)) };
}

/**
 * The text's colour runs as drawn (rich-text.ts): a TMP label's tags read as TMP reads them, the case style applied; a
 * legacy text's as uGUI's rich text reads them, or (rich text off) as written.
 */
export function shownRuns(t: TextOf): TextRun[] {
  if (t.legacy) return t.plainText ? [{ text: t.text, color: null }] : legacyRuns(t.text);
  return richRuns(t.text, caseOf(t), t.overflow === PAGE_OVERFLOW ? { ...tagAssets(t), paged: true } : tagAssets(t));
}

/** TMP's Page overflow mode: the label shows its first page */
const PAGE_OVERFLOW = 5;

/** The text as drawn: its rich-text tags read (a line break tag breaks the line, the others are dropped), the case style applied. */
export function shownText(t: TextOf): string {
  return shownRuns(t)
    .map((r) => r.text)
    .join("");
}

/** the face a label lays out with: its font asset's, else its font file's (a legacy text's), else the default */
const faceOf = (t: UiText): FontFace => t.face ?? fonts.fileFace(t.fontRef) ?? DEFAULT_FACE;

// ---- text layout cache -------------------------------------------------------------------------------------------
//
// A screen is laid out and drawn again on every change (a tap, a scroll, a timer), with the same labels: their
// measured widths, wrapped lines and auto sizes are kept, keyed by everything they depend on (the text as shown, the
// font, size, spacings, the width or box). Measurements depend on the fonts: the cache is emptied when fonts load.

/** entries kept before the cache starts over (a screen has a few hundred labels) */
const TEXT_CACHE_MAX = 20_000;
const textCache = new Map<string, unknown>();
/** font faces (the font assets' metrics) by object: part of a key */
const faceIds = new WeakMap<FontFace, number>();
let nextFaceId = 1;
const faceId = (f: FontFace) => faceIds.get(f) ?? (faceIds.set(f, nextFaceId), nextFaceId++);

function cached<T>(key: string, make: () => T): T {
  if (textCache.has(key)) return textCache.get(key) as T;
  if (textCache.size >= TEXT_CACHE_MAX) textCache.clear();
  const v = make();
  textCache.set(key, v);
  return v;
}

/** the label's font and spacing as a key */
const fontKey = (t: UiText, size: number) => `${fonts.font(t.fontRef) ? `a${t.fontRef}` : `f${t.fontRef ?? ""}`}|${size}|${t.style}|${t.spacing}|${t.wordSpacing ?? 0}|${faceId(faceOf(t))}`;

/** the text cache's size (tests); emptied by `clearTextCache` */
export const textCacheSize = (): number => textCache.size;
/** forgets every measurement (the fonts changed) */
export function clearTextCache(): void {
  textCache.clear();
}
fonts.onLoaded(clearTextCache);
onLineBreaking(clearTextCache); // wrapped lines follow the text settings' line breaking rules

/** the advances of characters the label's font asset lacks, from the glyphs its fallback chain draws them with */
function fallbackWidth(font: LoadedFont, size: number, s: string): number {
  let w = 0;
  for (const ch of s) {
    const g = fonts.glyph(font, ch.codePointAt(0)!);
    if (g) w += (g.advance * g.font.data.scale * size) / g.font.data.pointSize;
  }
  return w;
}

/**
 * A string's width as the label's font lays it out at `size`: its font asset's advances, the character spacing (and
 * the bold style's), the fallback chain's glyphs for characters the asset lacks; a label drawn with a font file
 * measures with the file's own advances.
 */
const assetWidth = (t: UiText, size: number): ((s: string) => number) => {
  const font = fonts.font(t.fontRef);
  if (!font) return faceWidth(faceOf(t), size, t.spacing, () => 0, t.wordSpacing);
  const spacing = t.spacing + (t.style & 1 ? font.data.boldSpacing : font.data.normalSpacingOffset);
  return faceWidth(faceOf(t), size, spacing, (s) => fallbackWidth(font, size, s), t.wordSpacing);
};

/** each shown character's run */
const runsByChar = (t: TextOf): TextRun[] => cached(`c|${readKey(t)}|${t.text}`, () => charRuns(shownRuns(t)));

/** the run style fields that move characters (their advance, the pen, the lines' room or spacing) */
const LAYOUT_STYLE: readonly (keyof RunStyle)[] = ["sprite", "bold", "cspace", "mspace", "script", "move", "indent", "lineIndent", "marginLeft", "marginRight", "width", "lineHeight", "nobr", "font", "scaleX", "weight"];

/**
 * Whether the label lays its characters out one by one (in more than one size, or with tags that move characters):
 * TMP's pen walk measures and places them; else a line's width is its advances summed.
 */
const perChar = (t: TextOf): boolean => cached(`p|${readKey(t)}|${t.text}`, () => !!mixedSizes(t) || shownRuns(t).some((r) => r.style && LAYOUT_STYLE.some((k) => r.style![k] !== undefined)));

/** a character on its line as the pen walk places it */
interface PenChar {
  cp: number;
  run: TextRun | undefined;
  /** its glyph (a font asset label's) and the asset it comes from */
  glyph: Glyph | null;
  /** the size it is drawn at (a script's applied) and the size its run is at */
  px: number;
  em: number;
  /** its pen position (monospace: centred in its cell), its advance */
  pen: number;
  adv: number;
  bold: boolean;
  /** a sprite: its asset, its character's index, its scale (label units per sprite pixel) and its baseline offset */
  sprite?: { asset: LoadedSpriteAsset; index: number; scale: number; lift: number };
}

/**
 * A sprite's scale and baseline offset at size `em` with the font asset `f`, as TMP sizes it: by the sprite asset's own
 * face when it has a point size, else so that the sprite's height matches the font's ascent line.
 */
function spriteScale(sa: LoadedSpriteAsset, index: number, f: LoadedFont, em: number): { scale: number; lift: number } | null {
  const ch = sa.data.characters[index];
  const g = ch?.glyph;
  if (!ch || !g) return null;
  const fontScale = (em / f.data.pointSize) * f.data.scale;
  const face = sa.data.face;
  if (face.pointSize > 0) return { scale: ch.scale * g.scale * (em / face.pointSize) * face.scale, lift: face.baseline * fontScale * face.scale };
  return { scale: g.h > 0 ? (f.data.lines.ascent / g.h) * ch.scale * g.scale * fontScale : 0, lift: f.data.lines.baseline * fontScale * f.data.scale };
}

/** the font asset a character of `run` draws with: a <font> tag's, else the label's */
/**
 * The font asset a run draws with: its <font> tag's, else the label's; then, when that asset's weight table names a
 * typeface for the run's weight (its <font-weight>, else bold's 700 for bold text), that typeface (italic or regular).
 */
const runFont = (font: LoadedFont, run: TextRun | undefined, bold = !!run?.style?.bold): LoadedFont => {
  const base = run?.style?.font ? (fonts.byName(run.style.font) ?? font) : font;
  const weights = base.data.weights;
  const weight = run?.style?.weight ?? (bold ? 700 : 400);
  const face = weights?.[weight / 100 - 1];
  const key = (run?.style?.italic ? face?.italic : face?.regular) ?? null;
  return key ? (fonts.font(key) ?? (fonts.request(key, undefined), base)) : base;
};

/**
 * TMP's pen walk over a line `s` that starts at `at` in the shown text (-1: not the text's own): the line starts at its
 * indent (a paragraph's first line also at its line indent); each character advances the pen by its advance (its
 * glyph's at its size, or its monospace cell) plus the character spacing (and the bold spacing, its <cspace>, the word
 * spacing on a space); a mark moves the pen as its tag does. Calls `each` with every character; returns the line's
 * width (the last character's spacing left out). `area`: the text area's width (layout tags' percentages).
 */
function penWalk(t: UiText, font: LoadedFont | null, size: number, s: string, at: number, area: number, each?: (c: PenChar) => void): number {
  const runs = at >= 0 ? runsByChar(t) : [];
  const sized = !!mixedSizes(t);
  const face = faceOf(t);
  const first = runs[at]?.style;
  const paragraph = at <= 0 || shownText(t)[at - 1] === "\n";
  let pen = at >= 0 ? areaLength(first?.indent, size, area) + (paragraph ? areaLength(first?.lineIndent, size, area) : 0) : 0;
  let last = 0;
  let k = 0;
  for (const ch of s) {
    const run = runs[at + k];
    k += ch.length;
    const st = run?.style;
    const em = sized ? sizeOf(run?.size, size) : size;
    if (ch === MARK) {
      const by = st?.move;
      if (by?.kind === "pos" || by?.kind === "indent") pen = areaLength(by.by, em, area);
      else if (by) pen += areaLength(by.by, em, area);
      last = 0;
      continue;
    }
    const cp = ch.codePointAt(0)!;
    const bold = (t.style & 1) !== 0 || !!st?.bold;
    let px = em;
    let own: number;
    let glyph: Glyph | null = null;
    let boldSpacing = 0;
    let sprite: PenChar["sprite"];
    const sp = st?.sprite;
    const sa = sp && font ? fonts.spriteAsset(sp.asset) : undefined;
    const spriteFit = sa && font ? spriteScale(sa, sp!.index, runFont(font, run), em) : null;
    if (sa && spriteFit) {
      sprite = { asset: sa, index: sp!.index, ...spriteFit };
      own = sa.data.characters[sp!.index]!.glyph!.advance * spriteFit.scale;
    } else if (font) {
      const f = runFont(font, run);
      const lines = f.data.lines;
      px = em * (st?.script === "sup" ? lines.superSize || 1 : st?.script === "sub" ? lines.subSize || 1 : 1);
      glyph = fonts.glyph(f, cp);
      // <scale>: the glyph's own advance stretched with it (TMP multiplies the glyph's advance alone)
      own = glyph ? (glyph.advance * (st?.scaleX ?? 1) * glyph.font.data.scale * px) / glyph.font.data.pointSize : 0;
      boldSpacing = bold ? f.data.boldSpacing : f.data.normalSpacingOffset;
    } else own = (face.advance?.(cp) ?? face.advances?.[cp] ?? 0) * px;
    // monospace: each character centred in the same advance
    const mono = st?.mspace ? lengthOf(st.mspace, em) : 0;
    const adv = mono || own;
    each?.({ cp, run, glyph, px, em, pen: pen + (mono ? (mono - own) / 2 : 0), adv, bold, ...(sprite ? { sprite } : {}) });
    last = ((t.spacing + boldSpacing) * px) / 100 + lengthOf(st?.cspace, em);
    pen += adv + last + (cp === 32 ? ((t.wordSpacing ?? 0) * px) / 100 : 0);
  }
  return Math.max(0, pen - last);
}

/** the room a line starting at `at` has: its left margin and width (the text area less its <margin>s, at most its <width>) */
function lineArea(t: UiText, size: number, area: number, at: number): { left: number; width: number } {
  const st = at >= 0 ? runsByChar(t)[at]?.style : undefined;
  if (!st) return { left: 0, width: area };
  const left = Math.max(0, areaLength(st.marginLeft, size, area));
  const room = area - left - Math.max(0, areaLength(st.marginRight, size, area));
  return { left, width: st.width ? Math.min(room, areaLength(st.width, size, area)) : room };
}

/** A line's width as the label's font lays it out at `size` (`at`: where the line starts in the shown text; see penWalk). */
function widthOf(t: UiText, size: number, area: number): Width {
  const one = assetWidth(t, size);
  if (!perChar(t)) return one;
  const font = fonts.font(t.fontRef) ?? null;
  return (s, at) => (at === undefined ? one(s) : penWalk(t, font, size, s, at, area));
}

/** each line's size: the label's, or in a text of more than one size its largest character's (an empty line: its break's) */
function lineSizes(t: UiText, size: number, laid: readonly string[]): number[] {
  const sizes = mixedSizes(t);
  if (!sizes) return laid.map(() => size);
  const starts = linePositions(shownRuns(t), laid);
  return laid.map((line, i) => {
    const at = starts[i]!;
    if (at < 0) return size;
    let px = line.length ? 0 : sizeOf(sizes[at - 1] ?? sizes[at], size);
    for (let k = 0; k < line.length && at + k < sizes.length; k++) px = Math.max(px, sizeOf(sizes[at + k], size));
    return px || size;
  });
}

/** <line-height> tags: each line's distance from the line before (none: the face's), from the run that ends the line before */
function fixedHeights(t: UiText, size: number, laid: readonly string[]): (number | undefined)[] | null {
  if (!perChar(t)) return null;
  const runs = runsByChar(t);
  if (!runs.some((r) => r.style?.lineHeight)) return null;
  const starts = linePositions(shownRuns(t), laid);
  const face = faceOf(t);
  return laid.map((_, i) => {
    const at = starts[i]!;
    const lh = i > 0 && at > 0 ? runs[at - 1]?.style?.lineHeight : undefined;
    if (!lh) return undefined;
    return lh.unit === "%" ? (face.line * size * lh.v) / 100 : lengthOf(lh, size);
  });
}

/** the first `n` laid lines' baselines (from the block's top) and height, when they are not one line height apart */
function laidBaselines(t: UiText, size: number, laid: readonly string[], n = laid.length): { baselines: number[]; height: number } | null {
  const fixed = fixedHeights(t, size, laid);
  if (!mixedSizes(t) && !fixed) return null;
  return lineBaselines(faceOf(t), size, lineSizes(t, size, laid.slice(0, n)), t.lineSpacing, fixed ?? []);
}

/** the height of the first `n` laid lines */
function laidHeight(t: UiText, size: number, laid: readonly string[], n = laid.length): number {
  return laidBaselines(t, size, laid, n)?.height ?? blockHeight(faceOf(t), size, n, t.lineSpacing);
}

/** the text's lines at `size`, wrapped at `maxWidth` when the text wraps (`breakWords`: see wrapLines); their widest and their block's height */
function lines(t: UiText, size: number, maxWidth: number, breakWords = true, mode: WrapMode = "mesh"): { lines: string[]; width: number; height: number } {
  const text = shownText(t);
  const each = perChar(t);
  return cached(`l|${mode}|${fontKey(t, size)}|${t.wrap ? maxWidth : ""}|${breakWords}|${t.lineSpacing}|${text}|${each ? t.text : ""}`, () => {
    const area = Number.isFinite(maxWidth) ? maxWidth : 0;
    const w = widthOf(t, size, area);
    const runs = each ? runsByChar(t) : [];
    // a TextMesh Pro line wraps only once it passes its room by more than TMP's tolerance (wrapRoom)
    const room = (r: number) => (t.legacy ? r : wrapRoom(r, t.halign));
    const out = wrapLines(text, t.wrap, room(maxWidth), w, breakWords, each ? { maxWidth: (at) => room(lineArea(t, size, area, at).width), noBreak: (at) => !!runs[at]?.style?.nobr } : {}, undefined, mode);
    const starts = each ? linePositions(shownRuns(t), out) : [];
    return { lines: out, width: Math.max(0, ...out.map((l, i) => w(l, starts[i]))), height: laidHeight(t, size, out) };
  });
}

/** the runs' sizes: the same for all of the text (spaces and line breaks aside), or else each character's */
function runSizes(t: TextOf): { whole?: RunSize; each?: (RunSize | undefined)[] } {
  return cached(`z|${readKey(t)}|${t.text}`, () => {
    const runs = shownRuns(t);
    const shown = runs.filter((r) => r.text.trim());
    const first = shown[0]?.size;
    if (shown.every((r) => r.size === first || (r.size && first && r.size.mul === first.mul && r.size.add === first.add))) return first ? { whole: first } : {};
    return { each: charSizes(runs) };
  });
}

/** The size tag over all of the label's text (spaces and line breaks aside), if one is: the text is drawn at that size. */
const textSizeTag = (t: TextOf): RunSize | undefined => runSizes(t).whole;

/** In a text of more than one size, each shown character's size tag (none: the label's size); undefined for a text in one size. */
const mixedSizes = (t: TextOf): (RunSize | undefined)[] | undefined => runSizes(t).each;

/** The size the label's text is drawn at: auto size's largest in its range at which the text fits the box, else its own; then its size tag's. */
function fittedSize(t: UiText, box: Size): number {
  const tag = textSizeTag(t);
  if (!t.autoSize) return sizeOf(tag, t.size);
  return cached(`a|${fontKey(t, 0)}|${t.sizeMin}|${t.sizeMax}|${box.w}|${box.h}|${t.wrap}|${t.lineSpacing}|${tag ? `${tag.mul},${tag.add}` : ""}|${shownText(t)}|${perChar(t) ? t.text : ""}`, () =>
    sizeOf(
      tag,
      autoSize(
        (s) => {
          const l = lines(t, sizeOf(tag, s), box.w, false); // a word too long for a line takes a smaller size first
          return l.width <= box.w + 1e-4 && l.height <= box.h + 1e-4; // TMP's tolerance
        },
        t.sizeMin,
        t.sizeMax,
      ),
    ),
  );
}

/** a laid line: its text, where it starts in the shown text (-1: not the text's own), its baseline (box space) and its room */
interface LineFrame {
  text: string;
  at: number;
  baseline: number;
  area: { left: number; width: number };
}

/** where a label's lines go: each line's text, start, baseline and room; the label's alignment */
function lineFrame(t: UiText, size: number, box: Rect, margin: { top: number; bottom: number }): { lines: LineFrame[]; align: "left" | "center" | "right" } {
  const face = faceOf(t);
  const width = widthOf(t, size, box.w);
  const all = lines(t, size, box.w).lines;
  const laid = overflowLines(all, face, size, t.lineSpacing, box, t.overflow ?? 0, width, (n) => laidHeight(t, size, all, n));
  // each line's baseline below the first's: lines of one size a line apart, else as each line's size spaces them
  const sized = laidBaselines(t, size, laid);
  const below = (i: number) => (sized ? sized.baselines[i]! - sized.baselines[0]! : i * lineAdvance(face, size, t.lineSpacing));
  const top = box.y + firstBaseline(face, size, laid.length, box.h, t.valign, t.lineSpacing, margin, sized ? { height: sized.height, first: lineSizes(t, size, laid)[0] ?? size } : undefined);
  const align = t.halign & 4 ? "right" : t.halign & (2 | 32) ? "center" : "left";
  const starts = linePositions(shownRuns(t), laid);
  const each = perChar(t);
  return { align, lines: laid.map((text, i) => ({ text, at: starts[i]!, baseline: top + below(i), area: each ? lineArea(t, size, box.w, starts[i]!) : { left: 0, width: box.w } })) };
}

/** where a line of width `w` starts in its room for its alignment (a tag's <align> over the label's) */
function lineLeft(box: Rect, line: LineFrame, align: string, w: number): number {
  const x = box.x + line.area.left;
  return align === "center" ? x + (line.area.width - w) / 2 : align === "right" ? x + line.area.width - w : x;
}

/** a line's alignment: its first character's <align> tag, else the label's */
function alignOf(t: UiText, line: LineFrame, label: string): string {
  const tag = line.at >= 0 ? runsByChar(t)[line.at]?.style?.align : undefined;
  return tag === "center" || tag === "right" || tag === "left" ? tag : label;
}

// ---- labels ------------------------------------------------------------------------------------------------------

/** the label's material: its own when loaded, else its font asset's */
function materialDataOf(t: UiText, font: LoadedFont): UiMaterialData | null {
  const own = fonts.material(t.materialRef);
  if (!own && t.materialRef) fonts.request(undefined, t.materialRef);
  return own ?? font.material;
}

const gradientOf = (m: { floats: Readonly<Record<string, number>> } | null, font: LoadedFont) => m?.floats._GradientScale ?? font.data.padding + 1;
const mulColor = (a: Rgba, b: Rgba): Rgba => [a[0] * b[0], a[1] * b[1], a[2] * b[2], a[3] * b[3]];

type PaddingLook = (fa: LoadedFont, m: UiMaterialData | null, bold: boolean) => { pad: number; stylePad: number };

/** the label's style, or a style tag's, in a font asset's material: bold pads its characters wider */
function paddingLooks(t: UiText): PaddingLook {
  const looks = new Map<string, { pad: number; stylePad: number }>();
  return (fa, m, bold) => {
    const key = `${fa.key}|${m?.name ?? ""}|${bold}`;
    let l = looks.get(key);
    if (!l) {
      const gs = gradientOf(m, fa);
      const stylePad = ((bold ? fa.data.boldStyle : fa.data.normalStyle) / 4) * gs * (m?.floats._ScaleRatioA ?? 1);
      const padMat = { shaderName: m?.shader?.name ?? "", keywords: m?.keywords ?? [], floats: m?.floats ?? {} };
      looks.set(key, (l = { stylePad, pad: Math.max(0, Math.min(materialPadding(padMat, gs, !!t.extraPadding, bold), gs - stylePad)) }));
    }
    return l;
  };
}

/** a character's glyph material: a <material> tag's, else a <font> tag's asset's own, else the label's (a fallback's as TMP derives it) */
function taggedMaterial(c: PenChar, g: Glyph): UiMaterialData | undefined {
  const st = c.run?.style;
  return st?.material ? fonts.materialByName(st.material) : st?.font && g.font.data.name === st.font ? (g.font.material ?? undefined) : undefined;
}

/**
 * A character's quad edges across the line (label units from the line's left): its glyph's bearing from the pen, widened
 * by the material's padding and the style's (as TMP places the quad, also for a blank character); without a glyph its
 * pen and advance.
 */
function quadX(c: PenChar, font: LoadedFont, mat: UiMaterialData | null, look: PaddingLook): { x0: number; x1: number; pad: number; stylePad: number; es: number } {
  const g = c.glyph;
  if (!g || c.sprite) return { x0: c.pen, x1: c.pen + c.adv, pad: 0, stylePad: 0, es: 0 };
  const tagged = taggedMaterial(c, g);
  const { pad, stylePad } = look(tagged ? g.font : font, tagged ?? mat, c.bold);
  const es = (g.font.data.scale * c.px) / g.font.data.pointSize;
  const x0 = c.pen + (g.bearingX - pad - stylePad) * es;
  return { x0, x1: x0 + (g.w + 2 * (pad + stylePad)) * es, pad, stylePad, es };
}

/**
 * The label's characters as quads (label units), laid out as the lines are measured (penWalk): each character at its
 * glyph's bearing from the pen. Cached with the layout (a label drawn again places nothing).
 */
function placeGlyphs(t: UiText, font: LoadedFont, size: number, box: Rect, margin: { top: number; bottom: number }): GlyphQuad[] {
  const mat = materialDataOf(t, font);
  return cached(`g|${fontKey(t, size)}|${t.materialRef ?? ""}|${mat?.name ?? ""}|${box.x},${box.y},${box.w},${box.h},${margin.top},${margin.bottom}|${t.halign}|${t.valign}|${t.lineSpacing}|${t.overflow ?? 0}|${t.wrap}|${t.color.join()}|${t.gradient?.flat().join() ?? ""}|${t.extraPadding ? 1 : 0}|${t.text}`, () => {
    const f = lineFrame(t, size, box, margin);
    const look = paddingLooks(t);
    const italic = font.data.italicStyle * 0.01;
    const label = t.color;
    const unit = (font.data.scale * size) / font.data.pointSize;
    const out: GlyphQuad[] = [];
    const chars: PenChar[] = [];
    for (const line of f.lines) {
      const baseline = line.baseline;
      chars.length = 0;
      const lineWidth = penWalk(t, font, size, line.text, line.at, box.w, (c) => chars.push(c));
      const left = lineLeft(box, line, alignOf(t, line, f.align), lineWidth);
      // a colour tag's colour, its alpha capped at the label's (an alpha tag's alpha likewise)
      const vertexColor = (c: Rgba | null, alpha?: number): Rgba => {
        const base: Rgba = c ? [c[0], c[1], c[2], Math.min(c[3], label[3])] : label;
        return alpha === undefined ? base : [base[0], base[1], base[2], Math.min(alpha, label[3])];
      };
      const rise = (c: PenChar) => {
        const st = c.run?.style;
        const lines = runFont(font, c.run).data.lines;
        return (st?.script === "sup" ? lines.superOffset * unit : st?.script === "sub" ? lines.subOffset * unit : 0) + lengthOf(st?.voffset, c.em);
      };
      // highlights (<mark>) under their runs, from the face's ascender to its descender
      const bar = fonts.glyph(font, 95);
      const runsOf = (has: (c: PenChar) => unknown, each: (c0: PenChar, c1: PenChar) => void) => {
        for (let a = 0; a < chars.length; ) {
          if (!has(chars[a]!)) {
            a++;
            continue;
          }
          let b = a;
          while (b + 1 < chars.length && has(chars[b + 1]!) === has(chars[a]!)) b++;
          each(chars[a]!, chars[b]!);
          a = b + 1;
        }
      };
      if (bar && bar.w > 0)
        runsOf(
          (c) => c.run?.style?.mark,
          (c0, c1) => {
            const m = c0.run!.style!.mark!;
            const face = faceOf(t);
            const mid = bar.x + bar.w / 2;
            const midV = bar.y + bar.h / 2;
            out.push({ atlas: bar.atlas, font: bar.font.key, u0: mid, v0: midV, u1: mid, v1: midV, x0: left + c0.pen, y0: baseline - face.ascent * c0.px, x1: left + c1.pen + c1.adv, y1: baseline - face.descent * c0.px, shear: 0, baseline, scale: unit, colors: [m, m, m, m] });
          },
        );
      for (const c of chars) {
        if (c.sprite) {
          const q = spriteQuad(c, left, baseline - rise(c), label, vertexColor(c.run?.color ?? null, c.run?.style?.alpha), font);
          if (q) out.push(q);
          continue;
        }
        const g = c.glyph;
        if (!g || g.w <= 0 || g.h <= 0) continue;
        const st = c.run?.style;
        const tagged = taggedMaterial(c, g);
        const q = quadX(c, font, mat, look);
        const { pad, stylePad, es } = q;
        const shear = t.style & 2 || st?.italic ? italic : 0;
        const up = rise(c);
        const x0 = left + q.x0;
        // TMP's quad: its height padded by the material's padding, its atlas rectangle by the bold padding too
        const y0 = baseline - up - (g.bearingY + pad) * es;
        // the vertex colour, times the vertex gradient where no colour tag sets it; a <gradient> tag's over it
        const vc = vertexColor(c.run?.color ?? null, st?.alpha);
        let colors: readonly [Rgba, Rgba, Rgba, Rgba] = t.gradient && !c.run?.color ? (t.gradient.map((k) => mulColor(k, vc)) as [Rgba, Rgba, Rgba, Rgba]) : [vc, vc, vc, vc];
        const gr = st?.gradient;
        if (gr) colors = colors.map((k, i) => (gr.tint ? mulColor(k, gr.colors[i]!) : ([gr.colors[i]![0], gr.colors[i]![1], gr.colors[i]![2], Math.min(gr.colors[i]![3], k[3])] as Rgba))) as unknown as [Rgba, Rgba, Rgba, Rgba];
        out.push({
          atlas: g.atlas,
          font: g.font.key,
          u0: g.x - pad - stylePad,
          v0: g.y - pad - stylePad,
          u1: g.x + g.w + pad + stylePad,
          v1: g.y + g.h + pad + stylePad,
          x0,
          y0,
          x1: left + q.x1,
          y1: y0 + (g.h + 2 * pad) * es,
          shear,
          baseline: baseline - up,
          scale: c.bold ? -es : es,
          colors,
          ...(st?.rotate ? { rotate: (st.rotate * Math.PI) / 180 } : {}),
          ...(st?.scaleX !== undefined && st.scaleX !== 1 ? { scaleX: st.scaleX } : {}),
          ...(tagged ? { material: tagged } : {}),
        });
      }
      // underlines and strike-throughs: the underline character's glyph at the face's underline (or strike-through)
      // offset under (or through) each run, stretched over it from the middle of the glyph (no caps)
      for (const kind of ["underline", "strike"] as const) {
        const all = kind === "underline" ? (t.style & 4) !== 0 : (t.style & 64) !== 0;
        if (!bar || bar.w <= 0) break;
        runsOf(
          (c) => all || c.run?.style?.[kind],
          (c0, c1) => {
            const es = (bar.font.data.scale * c0.px) / bar.font.data.pointSize;
            const { pad } = look(font, mat, false);
            const lines = font.data.lines;
            // the bar's middle at the face's offset (strike-through: else half the cap height)
            const offset = kind === "strike" ? lines.strikethrough * unit * (c0.px / size) || (faceOf(t).cap * c0.px) / 2 : lines.underline * unit * (c0.px / size);
            const lift = offset - (bar.bearingY - bar.h / 2) * es;
            const y0 = baseline - (bar.bearingY + pad) * es - (kind === "underline" && !lines.underline ? 0 : lift);
            const mid = bar.x + bar.w / 2;
            const vc = vertexColor(c0.run?.color ?? null, c0.run?.style?.alpha);
            out.push({ atlas: bar.atlas, font: bar.font.key, u0: mid, v0: bar.y - pad, u1: mid, v1: bar.y + bar.h + pad, x0: left + c0.pen, y0, x1: left + c1.pen + c1.adv, y1: y0 + (bar.h + 2 * pad) * es, shear: 0, baseline, scale: es, colors: [vc, vc, vc, vc] });
          },
        );
      }
    }
    return out;
  });
}

/** an atlas a sprite's quad carries (it maps its sprite's image instead) */
const NO_ATLAS: GlyphQuad["atlas"] = { width: 1, height: 1, alpha: new Uint8Array(1), version: 0 };

/**
 * A sprite's quad as TMP places it: its glyph's bearings and size at its scale from the pen and the baseline (its
 * asset's baseline offset above it); white (or its tag's colour), tinted by the vertex colour when its tag says so,
 * its alpha capped at the vertex colour's and the label's. Null when its image has not loaded.
 */
function spriteQuad(c: PenChar, left: number, baseline: number, label: Rgba, vertex: Rgba, font: LoadedFont): GlyphQuad | null {
  const sp = c.sprite!;
  const g = sp.asset.data.characters[sp.index]?.glyph;
  const img = sp.asset.images[sp.index];
  if (!g || !img) return null;
  const tag = c.run!.style!.sprite!;
  const base: Rgba = tag.tint ? mulColor(tag.color, vertex) : tag.color;
  const color: Rgba = [base[0], base[1], base[2], Math.min(base[3], vertex[3], label[3])];
  const [u0, v0, u1, v1] = spriteUvs(spriteData(img)).outer;
  const s = sp.scale;
  const x0 = left + c.pen + g.bearingX * s;
  const y0 = baseline - sp.lift - g.bearingY * s;
  return { sprite: img, atlas: NO_ATLAS, font: font.key, u0, v0, u1, v1, x0, y0, x1: x0 + g.w * s, y1: y0 + g.h * s, shear: 0, baseline, scale: s, colors: [color, color, color, color], ...(sp.asset.material ? { material: sp.asset.material } : {}) };
}

/** the sprite assets' materials as drawn, by material data */
const spriteMaterials = new WeakMap<UiMaterialData, GlMaterial>();

/** the material a sprite draws with: its sprite asset's (its shader's program, the sprite's image as its main texture) */
function spriteMaterial(data: UiMaterialData | undefined): GlMaterial {
  if (!data) return DEFAULT_MATERIAL;
  let m = spriteMaterials.get(data);
  if (!m) spriteMaterials.set(data, (m = glMaterial(data)));
  return m;
}

/** the labels' materials as drawn, by material data; a fallback asset's characters by (material, fallback asset) */
const labelMaterials = new WeakMap<UiMaterialData, GlMaterial>();
const fallbackMaterials = new WeakMap<UiMaterialData, Map<string, GlMaterial>>();

/** the material floats a fallback asset's own material replaces in the label's material, as TMP makes its fallback materials */
const FALLBACK_FLOATS = ["_GradientScale", "_TextureWidth", "_TextureHeight", "_WeightNormal", "_WeightBold"] as const;

/**
 * The floats of the material a fallback asset's characters draw with: the label material's `floats` with the fallback
 * asset's gradient scale, atlas size and weights (`own`: the floats of the asset's own material).
 */
export function fallbackFloats(floats: Readonly<Record<string, number>>, own: Readonly<Record<string, number>>): Record<string, number> {
  const out = { ...floats };
  for (const k of FALLBACK_FLOATS) if (own[k] !== undefined) out[k] = own[k]!;
  return out;
}

/**
 * The material a label's characters of `glyphFont` draw with: the label's, or (a fallback asset's characters) a copy of
 * it with the fallback asset's gradient scale, atlas size and weights (fallbackFloats).
 */
function labelMaterial(data: UiMaterialData | null, labelFont: LoadedFont, glyphFont: LoadedFont): GlMaterial {
  if (!data) return DEFAULT_MATERIAL;
  let base = labelMaterials.get(data);
  if (!base) labelMaterials.set(data, (base = glMaterial(data)));
  const own = glyphFont.material;
  if (glyphFont === labelFont || !own) return base;
  let per = fallbackMaterials.get(data);
  if (!per) fallbackMaterials.set(data, (per = new Map()));
  let m = per.get(glyphFont.key);
  if (!m) {
    per.set(glyphFont.key, (m = { ...base, floats: fallbackFloats(data.floats, own.floats) }));
  }
  return m;
}

const C0: Rgba = [0, 0, 0, 0];
const C1: Rgba = [0, 0, 0, 0];
const C2: Rgba = [0, 0, 0, 0];
const C3: Rgba = [0, 0, 0, 0];
/** a colour with its alpha times `alpha`, into `out` */
const faded = (c: Rgba, alpha: number, out: Rgba): Rgba => {
  out[0] = c[0];
  out[1] = c[1];
  out[2] = c[2];
  out[3] = c[3] * alpha;
  return out;
};

/** a quad corner turned about the quad's centre (cx, cy; y up) by cos / sin */
const turnX = (x: number, y: number, cx: number, cy: number, cos: number, sin: number) => cx + (x - cx) * cos - (y - cy) * sin;
const turnY = (x: number, y: number, cx: number, cy: number, cos: number, sin: number) => cy + (x - cx) * sin + (y - cy) * cos;

/** writes one character quad: TMP's corners (bottom-left, top-left, top-right, bottom-right), atlas uv, uv2.y the scale */
function glyphQuad(batch: CanvasBatch, t: Xform, q: GlyphQuad, h: number, alpha: number, nodeScale: number): void {
  const m = batch.mesh;
  const W = q.atlas.width;
  const H = q.atlas.height;
  const sc = q.scale * nodeScale;
  const sx = (y: number) => q.shear * (q.baseline - y);
  // corners in the rect's space (y up)
  let xb0 = q.x0 + sx(q.y1);
  let xt0 = q.x0 + sx(q.y0);
  let xt1 = q.x1 + sx(q.y0);
  let xb1 = q.x1 + sx(q.y1);
  const yb = h - q.y1;
  const yt = h - q.y0;
  // <scale>: stretched sideways about the centre of its top-right and bottom-left corners, as TMP's FX matrix does
  if (q.scaleX !== undefined) {
    const c = (xt1 + xb0) / 2;
    [xb0, xt0, xt1, xb1] = [xb0, xt0, xt1, xb1].map((x) => c + (x - c) * q.scaleX!) as [number, number, number, number];
  }
  if (!q.rotate) {
    m.vert(t, xb0, yb, faded(q.colors[2], alpha, C2), q.u0 / W, q.v0 / H, 0, sc);
    m.vert(t, xt0, yt, faded(q.colors[0], alpha, C0), q.u0 / W, q.v1 / H, 0, sc);
    m.vert(t, xt1, yt, faded(q.colors[1], alpha, C1), q.u1 / W, q.v1 / H, 0, sc);
    m.vert(t, xb1, yb, faded(q.colors[3], alpha, C3), q.u1 / W, q.v0 / H, 0, sc);
    return;
  }
  // <rotate>: about the centre of its top-right and bottom-left corners, as TMP turns it
  const cx = (xt1 + xb0) / 2;
  const cy = (yt + yb) / 2;
  const cos = Math.cos(q.rotate);
  const sin = Math.sin(q.rotate);
  m.vert(t, turnX(xb0, yb, cx, cy, cos, sin), turnY(xb0, yb, cx, cy, cos, sin), faded(q.colors[2], alpha, C2), q.u0 / W, q.v0 / H, 0, sc);
  m.vert(t, turnX(xt0, yt, cx, cy, cos, sin), turnY(xt0, yt, cx, cy, cos, sin), faded(q.colors[0], alpha, C0), q.u0 / W, q.v1 / H, 0, sc);
  m.vert(t, turnX(xt1, yt, cx, cy, cos, sin), turnY(xt1, yt, cx, cy, cos, sin), faded(q.colors[1], alpha, C1), q.u1 / W, q.v1 / H, 0, sc);
  m.vert(t, turnX(xb1, yb, cx, cy, cos, sin), turnY(xb1, yb, cx, cy, cos, sin), faded(q.colors[3], alpha, C3), q.u1 / W, q.v0 / H, 0, sc);
}

/** a <material> tag's (or <font> tag's) material as drawn */
const taggedMaterials = new WeakMap<UiMaterialData, GlMaterial>();

/**
 * A label's characters: the main font asset's first, then each other asset's (TMP's sub meshes), each (atlas page,
 * material) a draw.
 */
function drawGlyphText(batch: CanvasBatch, o: LaidOut, t: UiText, font: LoadedFont, size: number, box: Rect, margin: { top: number; bottom: number }, mask: MaskState, xf: Xform): void {
  const quads = placeGlyphs(t, font, size, box, margin);
  if (!quads.length) return;
  const data = materialDataOf(t, font);
  const nodeScale = Math.hypot(o.matrix[2], o.matrix[3]) / (o.scale || 1);
  const h = o.size.h;
  const groups: { font: string; atlas: GlyphQuad["atlas"]; material: UiMaterialData | undefined }[] = [];
  for (const main of [true, false])
    for (const q of quads) if (!q.sprite && (q.font === font.key) === main && !groups.some((g) => g.font === q.font && g.atlas === q.atlas && g.material === q.material)) groups.push({ font: q.font, atlas: q.atlas, material: q.material });
  for (const g of groups) {
    const start = batch.mesh.count;
    for (const q of quads) if (!q.sprite && q.font === g.font && q.atlas === g.atlas && q.material === g.material) glyphQuad(batch, xf, q, h, o.alpha, nodeScale);
    let material: GlMaterial;
    if (g.material) {
      material = taggedMaterials.get(g.material) ?? glMaterial(g.material);
      taggedMaterials.set(g.material, material);
    } else material = labelMaterial(data, font, fonts.font(g.font) ?? font);
    batch.add(withProps(material, t.materialProps), g.atlas, mask, start);
  }
  // the sprites (TMP's sprite sub meshes), each with its image as the main texture of its sprite asset's material
  for (const q of quads) {
    if (!q.sprite) continue;
    const start = batch.mesh.count;
    batch.mesh.quad(xf, q.x0, h - q.y1, q.x1, h - q.y0, faded(q.colors[0], o.alpha, C0), q.u0, q.v0, q.u1, q.v1);
    batch.add(spriteMaterial(q.material), q.sprite.bitmap, mask, start);
  }
}

/**
 * A label drawn with a font file (a legacy text's, or one whose font asset is not in the content set): laid out with the
 * file's own advances (penWalk), each character rendered at the size it is shown at.
 */
function drawFontText(batch: CanvasBatch, o: LaidOut, t: UiText, size: number, box: Rect, margin: { top: number; bottom: number }, mask: MaskState, xf: Xform): void {
  const f = lineFrame(t, size, box, margin);
  const family = fonts.family(t.fontRef);
  const screen = Math.hypot(o.matrix[2], o.matrix[3]) || 1;
  const h = o.size.h;
  for (const line of f.lines) {
    const y = line.baseline;
    const lineWidth = penWalk(t, null, size, line.text, line.at, box.w);
    const left = lineLeft(box, line, alignOf(t, line, f.align), lineWidth);
    penWalk(t, null, size, line.text, line.at, box.w, (c) => {
      const pxs = Math.max(1, Math.round(c.px * screen));
      const unit = c.px / pxs;
      const g = legacyGlyph(family, t.style | (c.run?.style?.bold ? 1 : 0) | (c.run?.style?.italic ? 2 : 0), pxs, String.fromCodePoint(c.cp));
      if (!g) return;
      // a colour tag's colour, its alpha capped at the label's
      const col = c.run?.color;
      const color = col ? faded(col, Math.min(1, t.color[3] / Math.max(col[3], 1e-6)) * o.alpha, C0) : faded(t.color, o.alpha, C0);
      const start = batch.mesh.count;
      const x0 = left + c.pen - g.left * unit;
      const x1 = x0 + g.w * unit;
      const y0 = y - g.top * unit;
      const y1 = y0 + g.h * unit;
      const W = g.atlas.width;
      const H = g.atlas.height;
      batch.mesh.quad(xf, x0, h - y1, x1, h - y0, color, g.x / W, 1 - (g.y + g.h) / H, (g.x + g.w) / W, 1 - g.y / H);
      batch.add(DEFAULT_MATERIAL, g.atlas, mask, start);
    });
  }
}

function drawText(batch: CanvasBatch, o: LaidOut, t: UiText, mask: MaskState, xf: Xform): void {
  const font = fonts.font(t.fontRef);
  if (!font && t.fontRef && !fonts.family(t.fontRef)) {
    fonts.request(t.fontRef, t.materialRef); // drawn once its font has loaded
    if (fonts.pending(t.fontRef)) return;
  }
  const [ml, mt, mr, mb] = t.margin;
  const box = { x: ml, y: mt, w: o.size.w - ml - mr, h: o.size.h - mt - mb };
  // masking overflow: the text clipped to its box
  const m = t.overflow === 2 ? withClip(mask, boxClip(o, box, batch)) : mask;
  const size = fittedSize(t, box);
  if (font) drawGlyphText(batch, o, t, font, size, box, { top: mt, bottom: mb }, m, xf);
  else drawFontText(batch, o, t, size, box, { top: mt, bottom: mb }, m, xf);
}

/**
 * A label's characters laid out in its rect of `w` × `h` (label units, y down) as the drawing places them, with the
 * material they draw with; null until its font asset has loaded (it is asked for). A 3D TextMeshPro label lays out at
 * a tenth of its font size (TMP scales a non-orthographic text's font by 0.1): `sizeScale`.
 */
export function labelGlyphs(t: UiText, w: number, h: number, sizeScale = 1): { quads: GlyphQuad[]; material: UiMaterialData | null; font: LoadedFont } | null {
  const font = fonts.font(t.fontRef);
  if (!font) {
    if (t.fontRef) fonts.request(t.fontRef, t.materialRef);
    return null;
  }
  const s = sizeScale === 1 ? t : { ...t, size: t.size * sizeScale, sizeMin: t.sizeMin * sizeScale, sizeMax: t.sizeMax * sizeScale };
  const [ml, mt, mr, mb] = s.margin;
  const box = { x: ml, y: mt, w: w - ml - mr, h: h - mt - mb };
  return { quads: placeGlyphs(s, font, fittedSize(s, box), box, { top: mt, bottom: mb }), material: materialDataOf(s, font), font };
}

/** a link's characters on one line of a label: its id, its number among the text's links, its box (label units, y down) */
export interface LinkBox {
  id: string;
  index: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/**
 * Where a label's links are as the drawing lays its text out in a rect of `w` × `h`: a box per link per line, from
 * its first character's pen to its last one's advance, between the face's ascender and descender (null until its font
 * asset has loaded).
 */
export function labelLinks(t: UiText, w: number, h: number): LinkBox[] | null {
  const font = fonts.font(t.fontRef);
  if (!font) return null;
  const [ml, mt, mr, mb] = t.margin;
  const box = { x: ml, y: mt, w: w - ml - mr, h: h - mt - mb };
  const size = fittedSize(t, box);
  const f = lineFrame(t, size, box, { top: mt, bottom: mb });
  const face = faceOf(t);
  const mat = materialDataOf(t, font);
  const look = paddingLooks(t);
  const out: LinkBox[] = [];
  const chars: PenChar[] = [];
  for (const line of f.lines) {
    chars.length = 0;
    const lineWidth = penWalk(t, font, size, line.text, line.at, box.w, (c) => chars.push(c));
    const left = lineLeft(box, line, alignOf(t, line, f.align), lineWidth);
    for (let a = 0; a < chars.length; ) {
      const link = chars[a]!.run?.style?.link;
      let b = a;
      while (b + 1 < chars.length && chars[b + 1]!.run?.style?.link?.index === link?.index) b++;
      if (link) {
        const c0 = chars[a]!;
        const c1 = chars[b]!;
        // as TMP finds a link under a point: per line, from its first character's quad to its last one's, from the
        // face's ascender to its descender
        out.push({ id: link.id, index: link.index, x0: left + quadX(c0, font, mat, look).x0, y0: line.baseline - face.ascent * c0.px, x1: left + quadX(c1, font, mat, look).x1, y1: line.baseline - face.descent * c0.px });
      }
      a = b + 1;
    }
  }
  return out;
}

/**
 * The size a label asks its layout room for: an auto-sized TextMeshPro label measures at the largest size of its range
 * (it then fits the room it got), a legacy best-fit text at its own size.
 */
export const preferredSize = (t: UiText): number => (t.autoSize && !t.legacy ? t.sizeMax : t.size);

/** A text measurer for `layoutTree` (preferred sizes), with the same fonts and wrapping as the drawing. */
export function textMeasurer(): MeasureText {
  return (t, maxWidth) => {
    const l = lines(t, sizeOf(textSizeTag(t), preferredSize(t)), maxWidth, true, "preferred"); // as TMP measures its preferred size
    return { w: l.width, h: l.height };
  };
}

// ---- timings -------------------------------------------------------------------------------------------------------

/** What the 2D drawing cost so far (the performance profile reads it on ?perf / ?e2e pages: window.__arcaneDraw). */
export const drawStats = { draws: 0, ms: 0, maxMs: 0 };

/** Counts one whole draw of a screen (layout and drawing) that took `ms`. */
export function countDraw(ms: number): void {
  drawStats.draws++;
  drawStats.ms += ms;
  drawStats.maxMs = Math.max(drawStats.maxMs, ms);
}

declare global {
  interface Window {
    /** the 2D drawing's cost so far (drawStats) */
    __arcaneDraw?: typeof drawStats;
  }
}
if (typeof window !== "undefined" && /[?&](perf|e2e)(=|&|$)/.test(location.search)) window.__arcaneDraw = drawStats;

// ---- clipping ------------------------------------------------------------------------------------------------------

/** the screen box of a clip (a mask's rect) */
function clipBox(c: Clip): Rect {
  const [a, b, cc, d, e, f] = c.matrix;
  const xs = [e, a * c.size.w + e, cc * c.size.h + e, a * c.size.w + cc * c.size.h + e];
  const ys = [f, b * c.size.w + f, d * c.size.h + f, b * c.size.w + d * c.size.h + f];
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

/**
 * Whether a node lies wholly outside a mask above it (a list item scrolled out of its view), so drawing it would draw
 * nothing. A label may draw past its rect (uGUI labels overflow, and a zero-width one is common): its box grows on each
 * side by what its text could cover at most (an em per character at its largest size), and at least half its size.
 */
export function clippedAway(o: LaidOut): boolean {
  if (!o.clips.length) return false;
  let mx = 0;
  let my = 0;
  for (const c of o.node.components) {
    if (c.kind !== "Text") continue;
    const reach = Math.max(c.size, c.autoSize ? c.sizeMax : 0) * (c.text.length + 1) * o.scale;
    mx = Math.max(mx, o.rect.w / 2, reach);
    my = Math.max(my, o.rect.h / 2, reach);
  }
  return o.clips.some((c) => {
    const k = clipBox(c);
    return o.rect.x - mx > k.x + k.w || o.rect.x + o.rect.w + mx < k.x || o.rect.y - my > k.y + k.h || o.rect.y + o.rect.h + my < k.y;
  });
}

// ---- masks ---------------------------------------------------------------------------------------------------------

/** a node's stencil Mask: enabled, not a RectMask2D, on a node with a graphic (uGUI's MaskEnabled) */
function stencilMask(n: UiNode): UiOf<"Mask"> | null {
  const m = n.component("Mask");
  if (!m || !m.enabled || m.rect2d) return null;
  return n.components.some((c) => c.enabled && (c.kind === "Image" || c.kind === "RawImage")) ? m : null;
}

/** uGUI's stencil materials' values, by stencil depth: a masked graphic's, a mask graphic's (shown or not), its undoing */
const MASKED: StencilOverride[] = [];
const MASKING: StencilOverride[][] = [];
const UNMASKING: StencilOverride[] = [];
for (let d = 0; d < 8; d++) {
  const bit = 1 << d;
  MASKED.push({ _Stencil: bit - 1, _StencilComp: 3, _StencilOp: 0, _StencilReadMask: bit - 1, _StencilWriteMask: 0, _ColorMask: 15 });
  MASKING.push(
    [0, 15].map((colorMask) =>
      d === 0
        ? { _Stencil: 1, _StencilComp: 8, _StencilOp: 2, _StencilReadMask: 255, _StencilWriteMask: 255, _ColorMask: colorMask }
        : { _Stencil: bit | (bit - 1), _StencilComp: 3, _StencilOp: 2, _StencilReadMask: bit - 1, _StencilWriteMask: bit | (bit - 1), _ColorMask: colorMask },
    ),
  );
  UNMASKING.push(d === 0 ? { _Stencil: 1, _StencilComp: 8, _StencilOp: 1, _StencilReadMask: 255, _StencilWriteMask: 255, _ColorMask: 0 } : { _Stencil: bit - 1, _StencilComp: 3, _StencilOp: 2, _StencilReadMask: bit - 1, _StencilWriteMask: bit | (bit - 1), _ColorMask: 0 });
}

const UNMASKED: MaskState = { clip: null, softness: NO_SOFTNESS, stencil: null, alphaClip: false };
/** mask states by the layout's clip lists (one list is shared by a mask's children) */
let maskStates = new WeakMap<readonly Clip[], { state: MaskState; depth: number }>();

/** the canvas-space box of a clip's rect (its bounding box) */
function clipRect(c: Clip, batch: CanvasBatch): [number, number, number, number] {
  const b = clipBox(c);
  const s = batch.scale;
  return [(b.x - batch.width / 2) / s, (batch.height / 2 - b.y - b.h) / s, (b.x + b.w - batch.width / 2) / s, (batch.height / 2 - b.y) / s];
}

/** a node's mask state from the masks above it: the RectMask2Ds' clip rects intersected, the stencil masks' depth */
function maskOf(o: LaidOut, batch: CanvasBatch): { state: MaskState; depth: number } {
  if (!o.clips.length) return { state: UNMASKED, depth: 0 };
  const have = maskStates.get(o.clips);
  if (have) return have;
  let depth = 0;
  let clip: [number, number, number, number] | null = null;
  let softness = NO_SOFTNESS;
  for (const c of o.clips) {
    const m = c.node.component("Mask");
    if (!m || !m.enabled) continue;
    if (!m.rect2d) {
      if (stencilMask(c.node)) depth++;
      continue;
    }
    const r = clipRect(c, batch);
    clip = clip ? [Math.max(clip[0], r[0]), Math.max(clip[1], r[1]), Math.min(clip[2], r[2]), Math.min(clip[3], r[3])] : r;
    if (m.softness) softness = m.softness;
  }
  const got = { state: depth || clip ? { clip, softness, stencil: depth ? MASKED[Math.min(depth, 7)]! : null, alphaClip: false } : UNMASKED, depth };
  maskStates.set(o.clips, got);
  return got;
}

/** a label box's canvas-space clip rect */
function boxClip(o: LaidOut, box: Rect, batch: CanvasBatch): [number, number, number, number] {
  const [a, b, c, d, e, f] = o.matrix;
  return clipRect({ matrix: [a, b, c, d, a * box.x + c * box.y + e, b * box.x + d * box.y + f], size: { w: box.w, h: box.h }, node: o.node }, batch);
}

/** a mask state further clipped to `r` */
function withClip(m: MaskState, r: [number, number, number, number]): MaskState {
  const clip = m.clip ? [Math.max(m.clip[0]!, r[0]), Math.max(m.clip[1]!, r[1]), Math.min(m.clip[2]!, r[2]), Math.min(m.clip[3]!, r[3])] : r;
  return { ...m, clip };
}

// ---- graphics ------------------------------------------------------------------------------------------------------

/**
 * The graphic's material: its own once loaded (null while it loads: drawn when it has), else the canvas's default (no
 * material of its own, or no source to load one from).
 */
function materialOf(ref: string | undefined): GlMaterial | null {
  if (!ref || !materials.available) return DEFAULT_MATERIAL;
  const m = materials.get(ref);
  if (m) return m;
  if (materials.pending(ref)) return null;
  materials.request(ref);
  return materials.get(ref) ?? null;
}

/** materials with a graphic's run-time property values over them, by the values' object */
const propMaterials = new WeakMap<object, WeakMap<GlMaterial, GlMaterial>>();

/** `m` with the graphic's run-time property values over its own (see UiComponent.materialProps) */
function withProps(m: GlMaterial, props: Readonly<Record<string, number | Rgba>> | undefined): GlMaterial {
  if (!props) return m;
  let per = propMaterials.get(props);
  if (!per) propMaterials.set(props, (per = new WeakMap()));
  const have = per.get(m);
  if (have) return have;
  const floats = { ...m.floats };
  const colors = { ...m.colors };
  for (const [k, v] of Object.entries(props)) {
    if (typeof v === "number") floats[k] = v;
    else colors[k] = v;
  }
  const mat = { ...m, floats, colors };
  per.set(m, mat);
  return mat;
}

const COLOR: Rgba = [0, 0, 0, 0];

// ---- animated gradient (a graphic's gradient mesh effect, on the app-wide shimmer: motion/gradient-shimmer.ts) ----

type GradientEffect = UiOf<"Other"> & { materialRef: string };

/** the graphic's enabled animated gradient effect, if it has one */
function gradientEffect(node: UiNode): GradientEffect | null {
  for (const c of node.components) if (c.kind === "Other" && c.enabled && c.type === "AnimatedGradientEffect" && c.materialRef) return c as GradientEffect;
  return null;
}

/** each effect's own copy of its material (its instance), whose offset and colours the shimmer sets each frame */
const gradientMaterials = new WeakMap<GradientEffect, GlMaterial>();
const shimmer: { mode: ShimmerMode; offset: number } = { mode: 0, offset: 0 };
const BLACK: Rgba = [0, 0, 0, 1];

/**
 * The material a graphic with an animated gradient draws with now: while the shimmer sweeps, the effect's instance
 * with the sweep's offset and the effect's start and end colours (swapped on the second sweep); at rest the graphic's
 * own. null: the effect's material is still loading.
 */
function gradientMaterial(effect: GradientEffect, own: GlMaterial, batch: CanvasBatch): GlMaterial | null {
  batch.moving = true; // the shimmer runs by itself
  gradientShimmer(motionNow(), shimmer);
  if (shimmer.mode === 0) return own;
  let m = gradientMaterials.get(effect);
  if (!m) {
    const base = materialOf(effect.materialRef);
    if (!base) return null;
    gradientMaterials.set(effect, (m = { ...base, floats: { ...base.floats }, colors: { ...base.colors } }));
  }
  const start = effect.colorRefs?._startGradientColor ?? BLACK;
  const end = effect.colorRefs?._endGradientColor ?? BLACK;
  const floats = m.floats as Record<string, number>;
  const colors = m.colors as Record<string, Rgba>;
  floats._Offset = shimmer.offset;
  colors._GradientStartColor = shimmer.mode === 1 ? start : end;
  colors._GradientEndColor = shimmer.mode === 1 ? end : start;
  return m;
}

/** the effect's per-vertex position across the graphic (uv1.x: 0 at its left / bottom edge, 1 at its right / top) */
export function gradientUvs(mesh: UiMesh, from: number, xf: Xform, w: number, h: number, vertical: boolean): void {
  const det = xf.a * xf.d - xf.b * xf.c;
  if (!det) return;
  const f = mesh.f32;
  for (let i = from; i < mesh.count; i++) {
    const o = i * VERTEX_FLOATS;
    const X = f[o]! - xf.e;
    const Y = f[o + 1]! - xf.f;
    f[o + 6] = vertical ? (-xf.b * X + xf.a * Y) / det / (h || 1) : (xf.d * X - xf.c * Y) / det / (w || 1);
    f[o + 7] = 0;
  }
}

function drawImage(batch: CanvasBatch, o: LaidOut, im: UiOf<"Image">, images: Images, mask: MaskState, xf: Xform): void {
  const own = materialOf(im.materialRef);
  if (!own) return;
  const effect = gradientEffect(o.node);
  const material = effect ? gradientMaterial(effect, withProps(own, im.materialProps), batch) : withProps(own, im.materialProps);
  if (!material) return;
  const img = im.sprite ? images.get(imageKey(im.sprite)) : undefined;
  if (im.sprite && !img) return;
  const start = batch.mesh.count;
  imageMesh(batch.mesh, xf, im, img ? spriteData(img) : null, { w: o.size.w, h: o.size.h, pivot: o.node.rect?.pivot ?? { x: 0.5, y: 0.5 }, refPpu: o.refPpu }, faded(im.color, o.alpha, COLOR));
  if (effect) gradientUvs(batch.mesh, start, xf, o.size.w, o.size.h, effect.numberRefs?._gradientType === 1);
  batch.add(material, img ? img.bitmap : null, mask, start);
}

function drawRawImage(batch: CanvasBatch, o: LaidOut, raw: UiOf<"RawImage">, images: Images, mask: MaskState, xf: Xform): void {
  // a render texture is a 3D camera's target at run time: drawn when a screen films into it (or put an image in)
  const film = renderTextureOf(raw);
  if (raw.renderTarget && !raw.texture && !film) return;
  const own = materialOf(raw.materialRef);
  if (!own) return;
  const effect = gradientEffect(o.node);
  const material = effect ? gradientMaterial(effect, withProps(own, raw.materialProps), batch) : withProps(own, raw.materialProps);
  if (!material) return;
  if (film) {
    film.refresh();
    const start = batch.mesh.count;
    rawImageMesh(batch.mesh, xf, raw.uvRect, o.size.w, o.size.h, faded(raw.color, o.alpha, COLOR), renderTextureUvs(film));
    if (effect) gradientUvs(batch.mesh, start, xf, o.size.w, o.size.h, effect.numberRefs?._gradientType === 1);
    batch.add(material, film.image, mask, start);
    batch.moving = true; // the camera films every frame
    return;
  }
  const img = raw.texture ? images.get(imageKey(raw.texture)) : undefined;
  if (raw.texture && !img) return;
  const start = batch.mesh.count;
  rawImageMesh(batch.mesh, xf, raw.uvRect, o.size.w, o.size.h, faded(raw.color, o.alpha, COLOR), img ? spriteUvs(spriteData(img)).outer : undefined);
  if (effect) gradientUvs(batch.mesh, start, xf, o.size.w, o.size.h, effect.numberRefs?._gradientType === 1);
  batch.add(material, img ? img.bitmap : null, mask, start);
}

/** when each particle graphic was first drawn (its system starts then) */
const particleStarts = new WeakMap<object, number>();

function drawUiParticles(batch: CanvasBatch, o: LaidOut, c: UiOf<"Particles">, images: Images, mask: MaskState, xf: Xform): void {
  const own = materialOf(c.materialRef);
  if (!own) return;
  const material = withProps(own, c.materialProps);
  // a texture its script put on the material: each particle shows it whole (its sprite's rectangle of the atlas)
  const img = c.texture ? images.get(imageKey(c.texture)) : undefined;
  if (c.texture && !img) return;
  // a system that does not play on awake shows nothing until a script plays it
  if (c.system.playOnAwake === false && c.playedAt === undefined) return;
  const now = motionNow();
  let start = c.playedAt ?? particleStarts.get(c);
  if (start === undefined) particleStarts.set(c, (start = now));
  const pivot = o.node.rect?.pivot ?? { x: 0.5, y: 0.5 };
  const first = batch.mesh.count;
  const time = motionSince(start, now);
  const color = faded(c.color, o.alpha, COLOR);
  // a system a sequence stopped emits no more from then (its particles live out)
  const stopAt = c.stoppedAt === undefined ? Infinity : motionSince(start, c.stoppedAt);
  particleMesh(batch.mesh, xf, c.system, time, pivot.x * o.size.w, pivot.y * o.size.h, c.scale, color, stopAt, c.run);
  if (img) {
    const [u0, v0, u1, v1] = spriteUvs(spriteData(img)).outer;
    const f = batch.mesh.f32;
    for (let i = first; i < batch.mesh.count; i++) {
      const at = i * VERTEX_FLOATS;
      f[at + 4] = u0 + (u1 - u0) * f[at + 4]!;
      f[at + 5] = v0 + (v1 - v0) * f[at + 5]!;
    }
  }
  batch.add(material, img ? img.bitmap : null, mask, first);
  // trails after the particles, with the trail material
  const trail = c.trailMaterialRef ? materialOf(c.trailMaterialRef) : null;
  if (trail) {
    const from = batch.mesh.count;
    trailMesh(batch.mesh, xf, c.system, time, pivot.x * o.size.w, pivot.y * o.size.h, c.scale, color, stopAt, c.run);
    batch.add(withProps(trail, c.materialProps), null, mask, from);
  }
  batch.moving = true;
}

const XF: Xform = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };

/** a stencil mask whose children are being drawn: its graphic's quads, drawn again to undo its stencil after them */
interface OpenMask {
  node: UiNode;
  material: GlMaterial;
  texture: TextureSource | null;
  state: MaskState;
  first: number;
  count: number;
}
const openMasks: OpenMask[] = [];

/**
 * Adds laid-out nodes to the canvas's draw in order. Load the labels' fonts and the graphics' materials first
 * (`sceneImages` does).
 */
export function drawTree(batch: CanvasBatch, laidOut: readonly LaidOut[], images: Images): void {
  maskStates = new WeakMap();
  const close = (until: (m: OpenMask) => boolean) => {
    while (openMasks.length && !until(openMasks.at(-1)!)) {
      const m = openMasks.pop()!;
      if (m.count > 0) batch.push(m.material, m.texture, m.state, m.first, m.count);
    }
  };
  for (const o of laidOut) {
    close((m) => o.clips.some((c) => c.node === m.node));
    if (o.alpha <= 0 || clippedAway(o)) continue;
    const xf = batch.xform(o, XF);
    const { state, depth } = maskOf(o, batch);
    const own = stencilMask(o.node);
    // a mask's own graphic writes its stencil bit (drawn or not); its children test it
    const graphicState: MaskState = own ? { clip: state.clip, softness: state.softness, stencil: MASKING[Math.min(depth, 7)]![own.showGraphic ? 1 : 0]!, alphaClip: true } : state;
    const before = batch.mesh.count;
    let drawn: DrawCall | null = null;
    for (const c of o.node.components) {
      if (!c.enabled) continue;
      const calls = batch.count;
      if (c.kind === "Image") drawImage(batch, o, c, images, graphicState, xf);
      else if (c.kind === "RawImage") drawRawImage(batch, o, c, images, graphicState, xf);
      else if (c.kind === "Text") drawText(batch, o, c, state, xf);
      else if (c.kind === "Particles") drawUiParticles(batch, o, c, images, state, xf);
      if (own && !drawn && batch.count > calls) drawn = batch.calls[batch.count - 1]!;
    }
    if (own && drawn) {
      const unmask: MaskState = { clip: state.clip, softness: state.softness, stencil: UNMASKING[Math.min(depth, 7)]!, alphaClip: true };
      openMasks.push({ node: o.node, material: drawn.material, texture: drawn.texture, state: unmask, first: before / 4, count: drawn.first + drawn.count - before / 4 });
    }
  }
  close(() => false);
}
