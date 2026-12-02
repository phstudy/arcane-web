// A font file's layout metrics, read from the TrueType / OpenType bytes the Assets API hands over (fontFile): what a
// legacy text lays its characters out with (the file's own advances and vertical metrics), as the engine's font does.
/** a TrueType / OpenType file's layout metrics, in ems (font units over units per em) */
export interface FontFileMetrics {
  ascent: number;
  /** below the baseline (negative) */
  descent: number;
  lineGap: number;
  /** the capitals' height (the OS/2 table's; else 0.7 of the ascent) */
  cap: number;
  /** a character's advance (a character the file does not map: its missing glyph's, as the rasterizer draws it) */
  advance(cp: number): number;
  /**
   * a character's glyph box (its outline's bounds from the glyph table), or null: an empty glyph (a space) or a file
   * without TrueType outlines
   */
  bounds(cp: number): { xMin: number; yMin: number; xMax: number; yMax: number } | null;
  /** whether the file holds TrueType outlines (a glyph table) whose bounds `bounds` reads */
  outlines: boolean;
}

/**
 * The metrics a font file lays text out with: its horizontal header's ascent, descent and line gap, its glyphs'
 * advances (the horizontal metrics of the glyph its character map gives) and boxes (the glyph table's bounds), its
 * capitals' height; null when the file lacks those tables.
 */
export function fontMetrics(ttf: Uint8Array): FontFileMetrics | null {
  const v = new DataView(ttf.buffer, ttf.byteOffset, ttf.byteLength);
  if (ttf.length < 12) return null;
  const at: Record<string, number> = {};
  const tables = v.getUint16(4);
  for (let i = 0; i < tables; i++) {
    const rec = 12 + i * 16;
    if (rec + 16 > ttf.length) break;
    at[String.fromCharCode(ttf[rec]!, ttf[rec + 1]!, ttf[rec + 2]!, ttf[rec + 3]!)] = v.getUint32(rec + 8);
  }
  const head = at.head;
  const hhea = at.hhea;
  const hmtx = at.hmtx;
  if (head === undefined || hhea === undefined || hmtx === undefined) return null;
  const upm = v.getUint16(head + 18) || 1000;
  const metrics = v.getUint16(hhea + 34);
  const os2 = at["OS/2"];
  const cap = os2 !== undefined && v.getUint16(os2) >= 2 && os2 + 90 <= ttf.length ? v.getInt16(os2 + 88) : 0;
  const ascent = v.getInt16(hhea + 4) / upm;
  const glyphOf = cmapGlyph(ttf, v, at.cmap);
  const advanceOf = (g: number) => v.getUint16(hmtx + Math.min(g, Math.max(0, metrics - 1)) * 4) / upm;
  const cache = new Map<number, number>();
  const loca = at.loca;
  const glyf = at.glyf;
  const longOffsets = v.getInt16(head + 50) === 1;
  const glyphCount = at.maxp !== undefined ? v.getUint16(at.maxp + 4) : 0;
  /** a glyph's outline offset and length in the glyph table (0: empty) */
  const outline = (g: number): [number, number] => {
    if (loca === undefined || glyf === undefined || g >= glyphCount) return [0, 0];
    const o0 = longOffsets ? v.getUint32(loca + g * 4) : v.getUint16(loca + g * 2) * 2;
    const o1 = longOffsets ? v.getUint32(loca + g * 4 + 4) : v.getUint16(loca + g * 2 + 2) * 2;
    return [glyf + o0, o1 - o0];
  };
  return {
    outlines: loca !== undefined && glyf !== undefined,
    ascent,
    descent: v.getInt16(hhea + 6) / upm,
    lineGap: v.getInt16(hhea + 8) / upm,
    cap: cap ? cap / upm : ascent * 0.7,
    advance(cp) {
      let a = cache.get(cp);
      if (a === undefined) cache.set(cp, (a = advanceOf(glyphOf(cp))));
      return a;
    },
    bounds(cp) {
      const [o, n] = outline(glyphOf(cp));
      if (n < 10) return null;
      return { xMin: v.getInt16(o + 2) / upm, yMin: v.getInt16(o + 4) / upm, xMax: v.getInt16(o + 6) / upm, yMax: v.getInt16(o + 8) / upm };
    },
  };
}

/** A character's glyph id by the file's Unicode character map (format 12 or 4); 0 (the missing glyph) when it maps none. */
function cmapGlyph(ttf: Uint8Array, v: DataView, cmap: number | undefined): (cp: number) => number {
  if (cmap === undefined) return () => 0;
  let best = -1;
  let bestRank = 0;
  for (let i = 0; i < v.getUint16(cmap + 2); i++) {
    const platform = v.getUint16(cmap + 4 + i * 8);
    const encoding = v.getUint16(cmap + 6 + i * 8);
    const sub = cmap + v.getUint32(cmap + 8 + i * 8);
    const format = v.getUint16(sub);
    const unicode = platform === 0 || (platform === 3 && (encoding === 1 || encoding === 10));
    const rank = !unicode ? 0 : format === 12 ? 2 : format === 4 ? 1 : 0;
    if (rank > bestRank) [best, bestRank] = [sub, rank];
  }
  if (bestRank === 2) {
    const groups = v.getUint32(best + 12);
    return (cp) => {
      let lo = 0;
      let hi = groups - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const g = best + 16 + mid * 12;
        if (cp < v.getUint32(g)) hi = mid - 1;
        else if (cp > v.getUint32(g + 4)) lo = mid + 1;
        else return v.getUint32(g + 8) + cp - v.getUint32(g);
      }
      return 0;
    };
  }
  if (bestRank === 1) {
    const segs = v.getUint16(best + 6) / 2;
    const ends = best + 14;
    const starts = ends + segs * 2 + 2;
    const deltas = starts + segs * 2;
    const offsets = deltas + segs * 2;
    return (cp) => {
      if (cp > 0xffff) return 0;
      for (let i = 0; i < segs; i++) {
        if (cp > v.getUint16(ends + i * 2)) continue;
        const start = v.getUint16(starts + i * 2);
        if (cp < start) return 0;
        const delta = v.getUint16(deltas + i * 2);
        const offset = v.getUint16(offsets + i * 2);
        if (offset === 0) return (cp + delta) & 0xffff;
        const g = offsets + i * 2 + offset + (cp - start) * 2;
        const glyph = g + 2 <= ttf.length ? v.getUint16(g) : 0;
        return glyph ? (glyph + delta) & 0xffff : 0;
      }
      return 0;
    };
  }
  return () => 0;
}
