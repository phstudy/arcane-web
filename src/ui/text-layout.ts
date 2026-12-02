// How a TextMesh Pro label lays its text out, from its font asset's face metrics (in ems: the asset's values over its
// point size): lines wrap at spaces within the label's width; consecutive baselines are a line height apart (plus the
// label's line spacing, in hundredths of an em); a block of lines reaches from the first line's ascender to the last
// line's descender, which is its preferred height and what the vertical alignment places (top: the ascender at the
// top, bottom: the last descender at the bottom, middle: the block centred, baseline: the first baseline at the middle,
// cap line: the cap height centred on the middle; these two centre on the whole rect, its top and bottom margins left
// out); auto size takes the largest size in its range at which the text fits, on a 0.05 point grid; overflow modes cut
// what does not fit (truncate) or end the text with an ellipsis where it first overflows. Widths come from the asset's
// glyph advances plus character and word spacing (the drawing font only draws the glyphs). A text in more than one
// size (size tags on some runs) measures each character at its own size, and each line is as high as its largest.

/** a font asset's face metrics, in ems */
export interface FontFace {
  /** baseline to baseline */
  line: number;
  /** above the baseline */
  ascent: number;
  /** below the baseline (negative) */
  descent: number;
  /** the capitals' height */
  cap: number;
  /** each character's advance (by code point), from the asset's glyphs; none: the drawing font measures */
  advances?: Readonly<Record<number, number>>;
  /** each character's advance from the face's font file (a legacy text's: its TrueType metrics); none: as `advances` */
  advance?: (cp: number) => number;
}

/** metrics for a label with no font to measure (none loaded): a block of n lines 1.2 n em high, each character half an em wide */
export const DEFAULT_FACE: FontFace = { line: 1.2, ascent: 0.9, descent: -0.3, cap: 0.65, advance: () => 0.5 };

/** TMP's vertical alignments */
const V = { top: 256, middle: 512, bottom: 1024, baseline: 2048, geometry: 4096, capline: 8192 } as const;
/** TMP's overflow modes this drawing applies (others draw every line) */
export const OVERFLOW = { ellipsis: 1, truncate: 3, page: 5 } as const;

/**
 * Text width at the size laid out; `at`: where `s` starts in the text laid out (a text in more than one size measures
 * each character at its own; without `at`, at the label's size).
 */
export type Width = (s: string, at?: number) => number;

/**
 * A line's width as the asset lays it out: its characters' advances at `size` plus the character spacing (hundredths
 * of an em) between them and the word spacing (hundredths of an em) on each space; a character the asset lacks (a
 * fallback font's) as `fallback` measures it (without advances `fallback` measures the characters and their spacing).
 */
export function faceWidth(f: FontFace, size: number, spacing: number, fallback: Width, wordSpacing = 0): Width {
  const table = f.advances;
  const file = f.advance;
  const perSpace = (wordSpacing * size) / 100;
  const spaces = (s: string) => (perSpace ? s.split(" ").length - 1 : 0) * perSpace;
  if (!table && !file) return (s) => fallback(s) + spaces(s);
  return (s) => {
    let w = 0;
    let n = 0;
    let missing = "";
    for (const ch of s) {
      const cp = ch.codePointAt(0)!;
      const a = table ? table[cp] : file!(cp);
      if (a === undefined) missing += ch;
      else w += a * size;
      n++;
    }
    return w + (missing ? fallback(missing) : 0) + Math.max(0, n - 1) * ((spacing * size) / 100) + spaces(s);
  };
}

/**
 * TextMesh Pro's line breaking rules for East Asian text (its settings' two character lists, the app package's): a
 * line may break after any CJK character, except after a leading character (an opening bracket, a currency sign: it
 * leads what follows) and before a following character (a closing bracket, a full stop, a small kana: it follows what
 * precedes); Hangul breaks between words only under the modern Hangul rules.
 */
export interface LineBreaking {
  leading: ReadonlySet<number>;
  following: ReadonlySet<number>;
  modernHangul: boolean;
}

/** without the app package's settings: no leading or following characters (every CJK character may end a line) */
let lineBreaking: LineBreaking = { leading: new Set(), following: new Set(), modernHangul: true };
const lineBreakingListeners = new Set<() => void>();

/** Takes the text settings' line breaking rules (the app package's); layouts made before are dropped by the listeners. */
export function useLineBreaking(rules: LineBreaking): void {
  lineBreaking = rules;
  for (const fn of lineBreakingListeners) fn();
}

/** Calls `fn` when the line breaking rules change. */
export function onLineBreaking(fn: () => void): void {
  lineBreakingListeners.add(fn);
}

/** The app package's text settings' line breaking rules, when it is imported (else the rules stay as they are). */
export async function loadLineBreaking(assets: { hasPlayerData(): Promise<boolean>; playerObject(path: string): Promise<Record<string, unknown>> }): Promise<void> {
  if (!(await assets.hasPlayerData())) return;
  const [settings, leading, following] = await Promise.all(["tmp settings", "linebreaking leading characters", "linebreaking following characters"].map((p) => assets.playerObject(p)));
  useLineBreaking({
    leading: breakingCharacters(String(leading!.m_Script ?? "")),
    following: breakingCharacters(String(following!.m_Script ?? "")),
    modernHangul: !!settings!.m_UseModernHangulLineBreakingRules,
  });
}

/** The code points of a line breaking characters list (a text asset's text). */
export const breakingCharacters = (text: string): Set<number> => new Set([...text].map((c) => c.codePointAt(0)!));

/** whether TMP breaks around this character as East Asian text (Hangul only under the old rules) */
function isEastAsian(cp: number, modernHangul: boolean): boolean {
  const hangul = (cp > 0x1100 && cp < 0x11ff) || (cp > 0xa960 && cp < 0xa97f) || (cp > 0xac00 && cp < 0xd7ff);
  if (hangul) return !modernHangul;
  return (cp > 0x2e80 && cp < 0x9fff) || (cp > 0xf900 && cp < 0xfaff) || (cp > 0xfe30 && cp < 0xfe4f) || (cp > 0xff00 && cp < 0xffef);
}

/**
 * Which of TMP's two wrappings: the one that builds the text's mesh (drawing, auto size) or the one that measures its
 * preferred size (layout). They differ for East Asian text: measuring lets a leading character end a line's first
 * word whatever follows, and also breaks after the first other character that follows an East Asian one (unless it is
 * a leading character); the mesh breaks after a leading character only when it is the line's first character.
 */
export type WrapMode = "mesh" | "preferred";

/** where a text may not break, and how wide each line may be (by where it starts in the text) */
export interface WrapRules {
  /** the line starting at `at` is at most this wide (default: the width given) */
  maxWidth?: (at: number) => number;
  /** no break at the space or hyphen at `at` (TMP's <nobr>) */
  noBreak?: (at: number) => boolean;
}

/**
 * The lines of a text: its line breaks kept, and wrapped within `maxWidth` when it wraps, as TextMesh Pro wraps: at
 * spaces and after hyphens (not inside a no-break run), and after East Asian characters by the line breaking rules
 * (LineBreaking); a word
 * longer than the width alone breaks between characters
 * (`breakWords`; without it the word stands alone on its line, as auto size tries a size: a word that does not fit
 * makes it smaller). A line break that ends the text opens no line: a line is as high as the characters on it, and
 * nothing follows that break (a heading written "Title\n" stands one line high).
 */
export function wrapLines(text: string, wrap: boolean, maxWidth: number, width: Width, breakWords = true, rules: WrapRules = {}, breaking: LineBreaking = lineBreaking, mode: WrapMode = "mesh"): string[] {
  const out: string[] = [];
  const limit = rules.maxWidth ?? (() => maxWidth);
  let paraAt = 0;
  const paras = text.split("\n");
  if (paras.length > 1 && paras[paras.length - 1] === "") paras.pop();
  for (const para of paras) {
    const start = paraAt;
    paraAt += para.length + 1;
    if (!wrap || !Number.isFinite(maxWidth)) {
      out.push(para);
      continue;
    }
    let line = "";
    let lineAt = start; // where the line starts in the text
    let at = start; // where the next piece starts
    const put = (piece: string, sep: string) => {
      const next = line ? `${line}${sep}${piece}` : piece;
      if (line && width(next, lineAt) > limit(lineAt)) {
        out.push(line);
        line = piece;
        lineAt = at + sep.length;
      } else {
        if (!line) lineAt = at + sep.length;
        line = next;
      }
      at += sep.length + piece.length;
      if (!breakWords) return;
      // a line of one word too long: its characters up to the width make a line each
      while (line.length > 1 && width(line, lineAt) > limit(lineAt)) {
        let n = 1;
        while (n < line.length && width(line.slice(0, n + 1), lineAt) <= limit(lineAt)) n++;
        out.push(line.slice(0, n));
        line = line.slice(n);
        lineAt += n;
      }
    };
    // the pieces between break opportunities: a space (the separator) or after a hyphen, not where no break is allowed
    let piece = "";
    let sep = "";
    let lastEastAsian = false;
    /** a break after the piece so far (the character just added ends it) */
    const breakAfter = () => {
      put(piece, sep);
      piece = "";
      sep = "";
    };
    for (let i = 0; i < para.length; i++) {
      const ch = para[i]!;
      const k = start + i;
      const cp = para.charCodeAt(i);
      if (ch === " " && !rules.noBreak?.(k)) {
        put(piece, sep);
        piece = "";
        sep = " ";
      } else if (ch === "-" && !rules.noBreak?.(k)) {
        piece += ch;
        breakAfter();
      } else if (isEastAsian(cp, breaking.modernHangul) && !rules.noBreak?.(k)) {
        // the line's first word: nothing to break at before it on the line yet
        const firstWord = line === "" && !sep;
        const firstChar = firstWord && piece === "";
        piece += ch;
        const leading = breaking.leading.has(cp);
        const nextFollows = i + 1 < para.length && breaking.following.has(para.charCodeAt(i + 1));
        const allowed = mode === "preferred" || !leading ? (firstWord || !leading) && (!nextFollows || firstWord) : firstChar;
        if (allowed) breakAfter();
        lastEastAsian = true;
        continue;
      } else {
        piece += ch;
        if (mode === "preferred" && lastEastAsian && !breaking.leading.has(cp) && !rules.noBreak?.(k)) breakAfter();
      }
      lastEastAsian = false;
    }
    if (piece || sep || !line) put(piece, sep);
    out.push(line);
  }
  return out;
}

/**
 * The size a TextMesh Pro label asks its layout for along one axis: its text's extent plus its two margins on that axis
 * (a negative margin counts as none), rounded up to the next hundredth (a hundredth more when it is one already), so
 * the room it gets always holds its text on the lines it measured.
 */
export function tmpPreferred(extent: number, marginA: number, marginB: number): number {
  return Math.trunc((extent + Math.max(0, marginA) + Math.max(0, marginB)) * 100 + 1) / 100;
}

/** how far past its room a TextMesh Pro line may reach before it wraps */
export const WRAP_TOLERANCE = 1e-4;

/**
 * The width a TextMesh Pro label's lines may reach before one wraps: its room and the tolerance, and a twentieth more
 * for a justified or flush label (halign 8 or 16), whose lines are spread to the room after wrapping.
 */
export const wrapRoom = (room: number, halign: number): number => (room + WRAP_TOLERANCE) * (halign & 24 ? 1.05 : 1);

/** baseline to baseline, at `size` */
export const lineAdvance = (f: FontFace, size: number, lineSpacing: number): number => size * f.line + (lineSpacing * size) / 100;

/** The height of `lines` lines: the first ascender to the last descender. */
export function blockHeight(f: FontFace, size: number, lines: number, lineSpacing: number): number {
  if (lines <= 0) return 0;
  return (lines - 1) * lineAdvance(f, size, lineSpacing) + size * (f.ascent - f.descent);
}

/**
 * The baselines of lines in more than one size (each line's size: its largest character's), from the block's top, and
 * the block's height: a line's ascender above its baseline, its descender below, the next line's ascender after
 * that, and between them the label's line gap and line spacing (at the label's size `size`). Lines of one size are
 * `lineAdvance` apart, `blockHeight` high. `fixed[i]`: a <line-height> tag's distance from line i - 1 to line i.
 */
export function lineBaselines(f: FontFace, size: number, lineSizes: readonly number[], lineSpacing: number, fixed: readonly (number | undefined)[] = []): { baselines: number[]; height: number } {
  const gap = size * (f.line - (f.ascent - f.descent)) + (lineSpacing * size) / 100;
  const baselines: number[] = [];
  let y = 0;
  lineSizes.forEach((s, i) => {
    // a line height set by a tag (`fixed[i]`: from the line before to this one) replaces the face's spacing
    const set = i > 0 ? fixed[i] : undefined;
    y += i === 0 ? s * f.ascent : set !== undefined ? set + (lineSpacing * size) / 100 : -lineSizes[i - 1]! * f.descent + gap + s * f.ascent;
    baselines.push(y);
  });
  const last = lineSizes.at(-1);
  return { baselines, height: last === undefined ? 0 : y - last * f.descent };
}

/**
 * How far below the box's top the first baseline lies, for the label's vertical alignment. The box is the rect less
 * its margins; baseline and cap line centre on the whole rect (`margin`: the top and bottom margins). `sized`: lines in
 * more than one size (their block's height, the first line's size: lineBaselines).
 */
export function firstBaseline(f: FontFace, size: number, lines: number, boxH: number, valign: number, lineSpacing: number, margin = { top: 0, bottom: 0 }, sized?: { height: number; first: number }): number {
  const block = sized?.height ?? blockHeight(f, size, lines, lineSpacing);
  const first = sized?.first ?? size;
  const ascent = first * f.ascent;
  const rectMiddle = (boxH + margin.top + margin.bottom) / 2 - margin.top;
  if (valign & V.top) return ascent;
  if (valign & V.bottom) return boxH - block + ascent;
  if (valign & V.baseline) return rectMiddle;
  if (valign & V.capline) return rectMiddle + (first * f.cap) / 2;
  return (boxH - block) / 2 + ascent; // middle (and geometry, close to it)
}

/**
 * The lines drawn under the overflow mode: all of them, or those that fit the box's height; ellipsis ends the text
 * with … where it first overflows (the first line too wide, else the last line that fits when lines were cut). Page
 * mode starts a new page at the first line that does not fit and shows the first page: the lines that fit (a page
 * holds one line at least).
 */
export function overflowLines(lines: readonly string[], f: FontFace, size: number, lineSpacing: number, box: { w: number; h: number }, mode: number, width: Width, heightOf: (n: number) => number = (n) => blockHeight(f, size, n, lineSpacing)): string[] {
  if (mode !== OVERFLOW.ellipsis && mode !== OVERFLOW.truncate && mode !== OVERFLOW.page) return [...lines];
  let n = lines.length;
  while (n > 1 && heightOf(n) > box.h + 0.5) n--;
  if (mode === OVERFLOW.truncate || mode === OVERFLOW.page) return lines.slice(0, n);
  const wide = lines.slice(0, n).findIndex((l) => width(l) > box.w + 0.5);
  if (wide < 0 && n === lines.length) return [...lines];
  const end = wide < 0 ? n - 1 : wide;
  const kept = lines.slice(0, end + 1);
  let last = kept[end]!;
  while (last.length && width(`${last}…`) > box.w + 0.5) last = last.slice(0, -1);
  kept[end] = `${last.trimEnd()}…`;
  return kept;
}

/**
 * The largest size in [min, max] at which `fits` holds, halving the range on a 0.05 point grid as TMP does (`fits`
 * holds for every size below one that fits); min when none does.
 */
export function autoSize(fits: (size: number) => boolean, min: number, max: number): number {
  if (fits(max)) return max;
  const grid = (s: number) => Math.round(s * 20) / 20;
  let lo = min;
  let hi = max;
  for (let mid = grid((lo + hi) / 2); hi - lo > 0.051 && mid > lo && mid < hi; mid = grid((lo + hi) / 2)) {
    if (fits(mid)) lo = mid;
    else hi = mid;
  }
  return lo;
}
