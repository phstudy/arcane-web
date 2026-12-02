// TextMesh Pro font assets and their source fonts as the main thread draws them (ui/font-store.ts): a font asset's glyph
// table and SDF atlas (one byte a pixel, rows bottom first as the glyph rectangles count them), its face and style
// settings, its fallback assets and its material (Assets.uiMaterial); a source font (a TrueType file a dynamic asset makes glyphs from at run time) with
// the characters it has.
import { alpha8 } from "../unity/texture";
import type { SerializedFile } from "../unity/serialized";
import { GLYPH_STRIDE } from "../ui/glyph-table";
import type { PPtr, Resolved, World } from "./world";

type Obj = Record<string, unknown>;

/** where a font asset, material or font file is: "<bundle>:<path id>" (the key the label carries) */
export type FontKey = string;

export interface FontAssetData {
  name: string;
  pointSize: number;
  /** the face's scale (glyph metrics are multiplied by it) */
  scale: number;
  /** the atlas padding (pixels) the glyphs were made with */
  padding: number;
  /** TMP's bold: the face dilation (in quarters of the gradient) and the extra advance (hundredths of an em) */
  boldStyle: number;
  boldSpacing: number;
  /** italic shear, in hundredths */
  italicStyle: number;
  normalStyle: number;
  normalSpacingOffset: number;
  /** the atlas, when the asset holds glyphs */
  atlas: { width: number; height: number; alpha: Uint8Array } | null;
  /** GLYPH_STRIDE numbers a character (ui/glyph-table.ts), the character's scale applied to its metrics */
  glyphs: Float32Array;
  /** the fallback assets, searched in order (each with its own fallbacks) */
  fallbacks: FontKey[];
  /** its weight table: the typeface (regular, italic) of each weight 100..900 (index weight / 100 - 1), none: its own */
  weights?: { regular: FontKey | null; italic: FontKey | null }[];
  /** the asset's own material (a fallback glyph is drawn with the label's material settings over this one's atlas) */
  material: FontKey | null;
  /** a dynamic asset's source font: characters it lacks are made from it */
  source: FontKey | null;
  /** the atlas the asset makes dynamic glyphs in: its size and the sampling point size */
  dynamic: { pointSize: number; padding: number } | null;
  /** the face's line and script metrics (font units; sizes as fractions): ascent line, baseline, descent line, underline, strike-through, super- and subscript */
  lines: { ascent: number; baseline: number; descent: number; underline: number; underlineThickness: number; strikethrough: number; superOffset: number; superSize: number; subOffset: number; subSize: number };
}

export interface FontFileData {
  name: string;
  /** the TrueType file */
  data: Uint8Array;
  /** the characters it maps, as [first, last] code point pairs */
  covers: Uint32Array;
}

const num = (v: unknown, fallback = 0): number => (typeof v === "number" ? v : typeof v === "boolean" ? Number(v) : fallback);
const isPPtr = (v: unknown): v is PPtr => typeof v === "object" && v !== null && "pathId" in v && "fileId" in v && typeof (v as PPtr).pathId === "bigint";

export const fontKey = (world: World, at: Resolved): FontKey => `${world.bundleOf(at.sf)}:${at.pathId}`;

/** An object by its key, in its bundle (loaded by the caller). */
function locate(world: World, key: FontKey): Resolved {
  const at = key.lastIndexOf(":");
  return world.locate(key.slice(0, at), BigInt(key.slice(at + 1)));
}

const keyOf = (world: World, sf: SerializedFile, p: unknown): FontKey | null => {
  if (!isPPtr(p)) return null;
  const at = world.resolve(sf, p);
  return at ? fontKey(world, at) : null;
};

/** a font asset's weight table (TMP's alternative typefaces per weight), when it names any typeface */
function weightsOf(world: World, sf: SerializedFile, table: unknown): Pick<FontAssetData, "weights"> {
  const rows = ((table as { regularTypeface?: unknown; italicTypeface?: unknown }[] | undefined) ?? []).slice(1, 10);
  const weights = rows.map((r) => ({ regular: keyOf(world, sf, r.regularTypeface), italic: keyOf(world, sf, r.italicTypeface) }));
  return weights.some((w) => w.regular || w.italic) ? { weights } : {};
}

/** A TMP font asset: its glyphs, atlas, settings, fallbacks, material and source font. */
export function extractFontAsset(world: World, key: FontKey): FontAssetData {
  const at = locate(world, key);
  const a = world.read(at.sf, at.pathId);
  if (!a.m_FaceInfo) throw new Error(`${key} is not a TMP font asset`);
  const fi = a.m_FaceInfo as Obj;
  const glyphOf = new Map<number, Obj>();
  for (const g of (a.m_GlyphTable as Obj[] | undefined) ?? []) glyphOf.set(num(g.m_Index), g);
  const chars = (a.m_CharacterTable as Obj[] | undefined) ?? [];
  const glyphs = new Float32Array(chars.length * GLYPH_STRIDE);
  let n = 0;
  for (const c of chars) {
    const g = glyphOf.get(num(c.m_GlyphIndex));
    if (!g) continue;
    const m = (g.m_Metrics as Obj | undefined) ?? {};
    const r = (g.m_GlyphRect as Obj | undefined) ?? {};
    const s = num(g.m_Scale, 1) * num(c.m_Scale, 1);
    glyphs.set([num(c.m_Unicode), num(r.m_X), num(r.m_Y), num(r.m_Width), num(r.m_Height), num(m.m_HorizontalBearingX) * s, num(m.m_HorizontalBearingY) * s, num(m.m_Width) * s, num(m.m_Height) * s, num(m.m_HorizontalAdvance) * s], n * GLYPH_STRIDE);
    n++;
  }
  const texKey = ((a.m_AtlasTextures as unknown[] | undefined) ?? [a.atlas]).map((t) => (isPPtr(t) ? world.resolve(at.sf, t) : null))[0];
  const atlas = n > 0 && texKey ? alpha8(world.read(texKey.sf, texKey.pathId), (name) => world.resource(name)) : null;
  const dynamicPop = num(a.m_AtlasPopulationMode) === 1;
  const source = dynamicPop ? keyOf(world, at.sf, a.m_SourceFontFile) : null;
  const created = (a.m_CreationSettings as Obj | undefined) ?? {};
  return {
    name: String(a.m_Name),
    pointSize: num(fi.m_PointSize, 1) || 1,
    scale: num(fi.m_Scale, 1) || 1,
    padding: num(a.m_AtlasPadding, 5),
    boldStyle: num(a.boldStyle, 0.75),
    boldSpacing: num(a.boldSpacing, 7),
    italicStyle: num(a.italicStyle, 35),
    normalStyle: num(a.normalStyle),
    normalSpacingOffset: num(a.normalSpacingOffset),
    atlas,
    glyphs: glyphs.slice(0, n * GLYPH_STRIDE),
    fallbacks: ((a.m_FallbackFontAssetTable as unknown[] | undefined) ?? []).map((f) => keyOf(world, at.sf, f)).filter((k): k is FontKey => k !== null),
    ...weightsOf(world, at.sf, a.m_FontWeightTable),
    material: keyOf(world, at.sf, a.material),
    source,
    dynamic: source ? { pointSize: num(created.pointSize, num(fi.m_PointSize, 32)), padding: num(a.m_AtlasPadding, num(created.padding, 5)) } : null,
    lines: {
      ascent: num(fi.m_AscentLine),
      baseline: num(fi.m_Baseline),
      descent: num(fi.m_DescentLine),
      underline: num(fi.m_UnderlineOffset),
      underlineThickness: num(fi.m_UnderlineThickness),
      strikethrough: num(fi.m_StrikethroughOffset),
      superOffset: num(fi.m_SuperscriptOffset),
      superSize: num(fi.m_SuperscriptSize, 0.5),
      subOffset: num(fi.m_SubscriptOffset),
      subSize: num(fi.m_SubscriptSize, 0.5),
    },
  };
}

/** A Font (a TrueType file) and the characters its character map maps. */
export function extractFontFile(world: World, key: FontKey): FontFileData {
  const at = locate(world, key);
  const f = world.read(at.sf, at.pathId);
  const raw = f.m_FontData;
  const data = raw instanceof Uint8Array ? raw.slice() : Uint8Array.from((raw as number[] | undefined) ?? [], (b) => b & 255);
  return { name: String(f.m_Name), data, covers: cmapRanges(data) };
}

/**
 * The characters a TrueType / OpenType file maps (its cmap: a Unicode subtable, format 12 or 4), as [first, last]
 * pairs; none when the file has no such table.
 */
export function cmapRanges(ttf: Uint8Array): Uint32Array {
  const v = new DataView(ttf.buffer, ttf.byteOffset, ttf.byteLength);
  if (ttf.length < 12) return new Uint32Array(0);
  const tables = v.getUint16(4);
  let cmap = -1;
  for (let i = 0; i < tables; i++) {
    const rec = 12 + i * 16;
    if (rec + 16 > ttf.length) break;
    if (String.fromCharCode(ttf[rec]!, ttf[rec + 1]!, ttf[rec + 2]!, ttf[rec + 3]!) === "cmap") cmap = v.getUint32(rec + 8);
  }
  if (cmap < 0) return new Uint32Array(0);
  const subtables = v.getUint16(cmap + 2);
  let best = -1;
  let bestRank = 0;
  for (let i = 0; i < subtables; i++) {
    const platform = v.getUint16(cmap + 4 + i * 8);
    const encoding = v.getUint16(cmap + 6 + i * 8);
    const at = cmap + v.getUint32(cmap + 8 + i * 8);
    const format = v.getUint16(at);
    const unicode = platform === 0 || (platform === 3 && (encoding === 1 || encoding === 10));
    const rank = !unicode ? 0 : format === 12 ? 2 : format === 4 ? 1 : 0;
    if (rank > bestRank) [best, bestRank] = [at, rank];
  }
  const out: number[] = [];
  if (bestRank === 2) {
    const groups = v.getUint32(best + 12);
    for (let i = 0; i < groups; i++) out.push(v.getUint32(best + 16 + i * 12), v.getUint32(best + 20 + i * 12));
  } else if (bestRank === 1) {
    const segs = v.getUint16(best + 6) / 2;
    const ends = best + 14;
    const starts = ends + segs * 2 + 2;
    const deltas = starts + segs * 2;
    const offsets = deltas + segs * 2;
    for (let i = 0; i < segs; i++) {
      const end = v.getUint16(ends + i * 2);
      const start = v.getUint16(starts + i * 2);
      if (start === 0xffff) continue;
      const delta = v.getUint16(deltas + i * 2);
      const offset = v.getUint16(offsets + i * 2);
      // a segment maps to glyphs by a delta (all mapped) or through the glyph id array (0: not mapped)
      let run = -1;
      for (let c = start; c <= end; c++) {
        let glyph: number;
        if (offset === 0) glyph = (c + delta) & 0xffff;
        else {
          const at = offsets + i * 2 + offset + (c - start) * 2;
          glyph = at + 2 <= ttf.length ? v.getUint16(at) : 0;
          if (glyph) glyph = (glyph + delta) & 0xffff;
        }
        if (glyph && run < 0) run = c;
        if ((!glyph || c === end) && run >= 0) {
          out.push(run, glyph ? c : c - 1);
          run = -1;
        }
      }
    }
  }
  return Uint32Array.from(out);
}
