// TextMesh Pro rich text as the drawing reads it: a line break tag (<br>) breaks the line; a colour tag (<color=…> or
// its short form <#…>) colours the text after it until its </color>, which goes back to the colour before (tags nest);
// <noparse>…</noparse> keeps what it holds as text, tags included (a player's message); the other tags are dropped. A
// colour is #RGB, #RGBA, #RRGGBB or #RRGGBBAA, or one of TextMesh Pro's names, quoted or not; a tag with a colour it
// cannot read is dropped and changes nothing. The text keeps the label's colour outside the colour tags, and a tag's
// colour replaces the label's (its alpha capped at the label's). A size tag (<size=75%>, <size=1.5em>, <size=60>,
// <size=+5>) sizes the text after it until its </size>, which goes back to the size before (tags nest). <b>, <i>, <u>,
// <s> make the text after them bold, italic, underlined, struck through until their closing tag (counted, as TMP
// nests them); <align=…> aligns the lines it starts, <alpha=#xx> sets the characters' alpha, <mark=#…> highlights them,
// <sup> / <sub> make them the font's super- / subscript, <cspace=…> / <mspace=…> / <voffset=…> space, monospace and
// raise them, <lowercase> / <uppercase> / <allcaps> / <smallcaps> set their case, each until its closing tag (the
// value before comes back). <link=…> marks a link until </link> (it changes no look; its id and its number among the
// text's links are kept on its characters, for a tap on it: see labelLinks in ui/draw.ts). The layout tags: <space=…> and <line-indent=…>
// move the pen on, <pos=…> and <indent=…> put it at a place (an indent also starts the lines after it there, a line
// indent each paragraph's first line), <margin=…> (or its left / right attributes, <margin-left>, <margin-right>) and
// <width=…> narrow the lines, <line-height=…> sets the baseline-to-baseline distance after a line, <nobr> keeps its text
// on one line, <rotate=…> turns each character about its centre, <scale=…> stretches it (and its advance) sideways; a mark (MARK, an empty character) holds a pen move in
// the text. <font=…>, <material=…>, <gradient=…> and <style=…> name an asset: one the resolver knows applies (a style is
// replaced by its opening and closing definitions, as TMP inlines it); one it does not is kept as text, as TMP draws a
// tag it rejects. A tag TMP does not draw is dropped.
import type { Rgba } from "./tree";

/** a size tag's size: the label's size × `mul` + `add` (60: mul 0, add 60; 75%: mul 0.75) */
export interface RunSize {
  mul: number;
  add: number;
}

/** a length a tag gives: in ems of the label's size, a percentage of it, or label units */
export interface TagLength {
  v: number;
  unit: "em" | "%" | "px";
}

/** the style tags over a run */
export interface RunStyle {
  bold?: true;
  italic?: true;
  underline?: true;
  strike?: true;
  /** "left", "center", "right", "justified", "flush" */
  align?: string;
  /** <alpha=#xx>: the characters' alpha */
  alpha?: number;
  /** <mark=#…>: a highlight drawn over the characters */
  mark?: Rgba;
  /** <sup>, <sub>: the font asset's super- or subscript size and offset */
  script?: "sup" | "sub";
  /** <cspace=…>: extra space after each character */
  cspace?: TagLength;
  /** <mspace=…>: every character advances this much (monospace) */
  mspace?: TagLength;
  /** <voffset=…>: the baseline raised by this much */
  voffset?: TagLength;
  /** on a mark: <space> / <line-indent> move the pen by, <pos> / <indent> put it at, this length */
  move?: { kind: "space" | "pos" | "indent" | "lineIndent"; by: TagLength };
  /** <indent=…>: the lines this run starts begin here */
  indent?: TagLength;
  /** <line-indent=…>: a paragraph's first line this run starts begins this much further */
  lineIndent?: TagLength;
  /** <margin…>: the lines this run starts are this much narrower on the left / right */
  marginLeft?: TagLength;
  marginRight?: TagLength;
  /** <width=…>: the lines this run starts are at most this wide */
  width?: TagLength;
  /** <line-height=…>: the next baseline this far below the line this run ends (plus the line spacing) */
  lineHeight?: TagLength;
  /** <nobr>: no line break in the run */
  nobr?: true;
  /** <rotate=…>: each character turned by this many degrees (anticlockwise) about its centre */
  rotate?: number;
  /** <scale=…>: each character stretched sideways by this factor about its centre, its advance with it */
  scaleX?: number;
  /** <font-weight=…>: the weight (100..900) whose typeface of the font asset's weight table draws the run */
  weight?: number;
  /** <font=…>: the font asset (by name) the run draws with */
  font?: string;
  /** <material=…>: the material (by name) the run draws with */
  material?: string;
  /** <gradient=…>: a colour gradient preset over each character (top left, top right, bottom left, bottom right); `tint`: times the colour, else replacing it (alpha capped) */
  gradient?: { colors: readonly [Rgba, Rgba, Rgba, Rgba]; tint: boolean };
  /** <link=…>: the link the run is part of: its id and its number among the text's links (from 0) */
  link?: { id: string; index: number };
  /**
   * <sprite…>: the run is one sprite (its character U+E000 + index, as TMP stores it): its sprite asset's key, its index
   * in the asset's sprite characters, its colour (white unless the tag gives one) and whether the vertex colour tints it
   */
  sprite?: { asset: string; index: number; color: Rgba; tint: boolean };
}

/** a sprite tag's request: its index (`<sprite=N>`, `index=`) or name (`name=`), and the asset it names (`<sprite="…">`) */
export interface SpriteTag {
  index?: number;
  name?: string;
  asset?: string;
}

/** the character a pen move tag leaves in the text: drawn as nothing, measured as its move */
export const MARK = "\uFDD0";

/** What the named-asset tags can name: each answers whether (and what) the name is; null: not known (the tag is kept as text). */
export interface TagAssets {
  /** the label shows its text in pages (TMP's Page overflow mode): <page> ends the page shown (the first) */
  paged?: boolean;
  font?: (name: string) => boolean;
  material?: (name: string) => boolean;
  gradient?: (name: string) => readonly [Rgba, Rgba, Rgba, Rgba] | null;
  /** a style's opening and closing definitions */
  style?: (name: string) => { open: string; close: string } | null;
  /** the sprite a sprite tag names (the label's sprite asset and its fallbacks, as TMP looks it up); null: none (the tag is text) */
  sprite?: (tag: SpriteTag) => { asset: string; index: number } | null;
}

/** A tag's length value ("1em", "50%", "12", "12px"); null when it is none. */
export function tagLength(value: string): TagLength | null {
  const m = /^\s*"?([+-]?\d*\.?\d+)\s*(em|%|px)?"?\s*$/i.exec(value);
  if (!m) return null;
  return { v: Number(m[1]), unit: ((m[2]?.toLowerCase() ?? "px") as TagLength["unit"]) };
}

/** A tag length in label units for a label size `size`. */
export const lengthOf = (l: TagLength | undefined, size: number): number => (!l ? 0 : l.unit === "em" ? l.v * size : l.unit === "%" ? (l.v * size) / 100 : l.v);

/** A layout tag's length (pos, indent, margin, width): a percentage is of the text area's width `area`. */
export const areaLength = (l: TagLength | undefined, size: number, area: number): number => (!l ? 0 : l.unit === "%" ? (l.v * area) / 100 : lengthOf(l, size));

/** a run of text in one colour (null: the label's own), size (none: the label's own) and style (none: plain) */
export interface TextRun {
  text: string;
  color: Rgba | null;
  size?: RunSize;
  style?: RunStyle;
}

/** A size tag's value: a percentage or em of the label's size, a size added to it (+n, -n) or a size; null when it is none of them. */
export function sizeTag(value: string): RunSize | null {
  const m = /^\s*"?([+-]?)(\d*\.?\d+)\s*(%|em|px)?"?\s*$/i.exec(value);
  if (!m) return null;
  const v = Number(m[2]);
  const unit = m[3]?.toLowerCase();
  if (unit === "%") return { mul: v / 100, add: 0 };
  if (unit === "em") return { mul: v, add: 0 };
  if (m[1]) return { mul: 1, add: m[1] === "-" ? -v : v };
  return { mul: 0, add: v };
}

/** The size a run is drawn at, for the label's size `base` (its auto size's fitted one). */
export const sizeOf = (s: RunSize | undefined, base: number): number => (s ? base * s.mul + s.add : base);

const sameSize = (a: RunSize | undefined, b: RunSize | undefined) => a === b || (!!a && !!b && a.mul === b.mul && a.add === b.add);
const sameStyle = (a: RunStyle | undefined, b: RunStyle | undefined) => a === b || JSON.stringify(a ?? {}) === JSON.stringify(b ?? {});

/** the tags that switch a style on (and off with their closing tag), counted as TMP nests them */
const STYLE_TAGS: Readonly<Record<string, "bold" | "italic" | "underline" | "strike">> = { b: "bold", i: "italic", u: "underline", s: "strike" };

/** the tags whose value holds until their closing tag (the one before comes back) */
const VALUE_TAGS = ["align", "alpha", "mark", "cspace", "mspace", "voffset", "case", "script", "indent", "lineIndent", "marginLeft", "marginRight", "width", "lineHeight", "nobr", "rotate", "scaleX", "weight", "font", "material", "gradient", "link"] as const;
/** the closing tags of value tags, by their name in the text */
const CLOSING: Readonly<Record<string, readonly ValueTag[]>> = {
  align: ["align"],
  alpha: ["alpha"],
  mark: ["mark"],
  cspace: ["cspace"],
  mspace: ["mspace"],
  voffset: ["voffset"],
  indent: ["indent"],
  "line-indent": ["lineIndent"],
  margin: ["marginLeft", "marginRight"],
  "margin-left": ["marginLeft"],
  "margin-right": ["marginRight"],
  width: ["width"],
  "line-height": ["lineHeight"],
  nobr: ["nobr"],
  // <rotate> and <scale> share one effect matrix: either closing tag ends both
  rotate: ["rotate", "scaleX"],
  scale: ["scaleX", "rotate"],
  "font-weight": ["weight"],
  font: ["font"],
  material: ["material"],
  gradient: ["gradient"],
  link: ["link"],
};
/** value tags that reset to none on their closing tag (TMP keeps no stack for them) */
const RESET: ReadonlySet<ValueTag> = new Set(["lineIndent", "marginLeft", "marginRight", "width", "lineHeight", "nobr", "rotate", "scaleX", "link"]);
type ValueTag = (typeof VALUE_TAGS)[number];
/** case tags: what they turn the text into ("small": capitals, the lower case letters at 0.8 of the size) */
const CASE_TAGS: Readonly<Record<string, string>> = { lowercase: "lower", uppercase: "upper", allcaps: "upper", smallcaps: "small" };

/** the colour names TextMesh Pro reads in a colour tag */
const NAMED: Readonly<Record<string, Rgba>> = {
  red: [1, 0, 0, 1],
  lightblue: [173 / 255, 216 / 255, 230 / 255, 1],
  blue: [0, 0, 1, 1],
  grey: [128 / 255, 128 / 255, 128 / 255, 1],
  black: [0, 0, 0, 1],
  green: [0, 1, 0, 1],
  white: [1, 1, 1, 1],
  orange: [1, 128 / 255, 0, 1],
  purple: [160 / 255, 32 / 255, 240 / 255, 1],
  yellow: [1, 235 / 255, 4 / 255, 1],
};

/** A colour tag's value: a hex colour (3, 4, 6 or 8 digits) or a name; null when it is neither. */
export function tagColor(value: string): Rgba | null {
  const v = value.trim().replace(/^"(.*)"$/, "$1");
  const named = NAMED[v.toLowerCase()];
  if (named) return [...named];
  const hex = /^#([0-9a-f]+)$/i.exec(v)?.[1];
  if (!hex) return null;
  if (hex.length === 3 || hex.length === 4) {
    const c = [...hex].map((d) => (parseInt(d, 16) * 17) / 255);
    return [c[0]!, c[1]!, c[2]!, c[3] ?? 1];
  }
  if (hex.length === 6 || hex.length === 8) {
    const c = (i: number) => parseInt(hex.slice(i, i + 2), 16) / 255;
    return [c(0), c(2), c(4), hex.length === 8 ? c(6) : 1];
  }
  return null;
}

/** a tag's attributes after its name (`left=5 right="3"`) */
function attributes(rest: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of rest.matchAll(/([\w-]+)\s*=\s*("[^"]*"|[^\s"]+)/g)) out[m[1]!.toLowerCase()] = m[2]!.replace(/^"(.*)"$/, "$1");
  return out;
}

/** how deep styles may nest in one another (TMP's style stack) */
const STYLE_DEPTH = 8;

/**
 * The text's runs in order, the tags read (`shown` turns each run's text into what is drawn, e.g. its case; `assets`
 * resolves the named-asset tags).
 */
export function richRuns(text: string, shown: (s: string) => string = (s) => s, assets: TagAssets = {}): TextRun[] {
  const runs: TextRun[] = [];
  const stack: Rgba[] = [];
  const sizes: RunSize[] = [];
  // each style tag counts its opens (TMP's nesting); a value tag keeps a stack of its values
  const open: Record<string, number> = {};
  const values = Object.fromEntries(VALUE_TAGS.map((k) => [k, [] as unknown[]])) as Record<ValueTag, unknown[]>;
  /** the links opened so far */
  let links = 0;
  const styleNow = (): RunStyle | undefined => {
    const st: Record<string, unknown> = {};
    for (const [tag, key] of Object.entries(STYLE_TAGS)) if ((open[tag] ?? 0) > 0) st[key] = true;
    for (const k of VALUE_TAGS) if (k !== "case" && values[k].length) st[k] = values[k].at(-1);
    return Object.keys(st).length ? (st as RunStyle) : undefined;
  };
  const push = (s: string, size: RunSize | undefined, extra?: RunStyle) => {
    const color = stack.at(-1) ?? null;
    const now = styleNow();
    const style = extra ? { ...now, ...extra } : now;
    const last = runs.at(-1);
    if (!extra && last && last.color === color && sameSize(last.size, size) && sameStyle(last.style, style)) last.text += shown(s);
    else runs.push({ text: extra ? s : shown(s), color, ...(size ? { size } : {}), ...(style ? { style } : {}) });
  };
  const add = (s: string) => {
    if (!s) return;
    const size = sizes.at(-1);
    const kase = values.case.at(-1) as string | undefined;
    if (kase === "upper") return push(s.toUpperCase(), size);
    if (kase === "lower") return push(s.toLowerCase(), size);
    if (kase !== "small") return push(s, size);
    // small capitals: the lower case letters as capitals at 0.8 of the size
    const small: RunSize = size ? { mul: size.mul * 0.8, add: size.add * 0.8 } : { mul: 0.8, add: 0 };
    for (const piece of s.match(/\p{Ll}+|[^\p{Ll}]+/gu) ?? []) push(piece.toUpperCase(), /\p{Ll}/u.test(piece) ? small : size);
  };
  /** a pen move left in the text as a mark of its own */
  const mark = (kind: NonNullable<RunStyle["move"]>["kind"], by: TagLength) => push(MARK, sizes.at(-1), { move: { kind, by } });
  /** a value tag: `<name=value>` pushes (or sets), `</name>` pops (or resets); false: not a value tag, or rejected */
  const valueTag = (tag: string): boolean => {
    const close = /^\/([\w-]+)$/.exec(tag)?.[1]?.toLowerCase();
    const caseName = (close ?? tag.toLowerCase()).trim();
    if (CASE_TAGS[caseName]) {
      if (close) values.case.pop();
      else values.case.push(CASE_TAGS[caseName]);
      return true;
    }
    if (caseName === "sup" || caseName === "sub") {
      if (close) values.script.pop();
      else values.script.push(caseName);
      return true;
    }
    if (caseName === "nobr") {
      values.nobr = close ? [] : [true];
      return true;
    }
    if (close) {
      const keys = CLOSING[close];
      if (!keys) return false;
      for (const k of keys) {
        if (RESET.has(k)) values[k] = [];
        else values[k].pop();
      }
      return true;
    }
    const m = /^([\w-]+)\s*(?:=\s*("[^"]*"|[^\s"]*))?(.*)$/s.exec(tag);
    const name = m?.[1]?.toLowerCase();
    if (!m || !name) return false;
    const raw = (m[2] ?? "").replace(/^"(.*)"$/, "$1");
    const attrs = attributes(m[3] ?? "");
    const len = tagLength(raw);
    const set = (k: ValueTag, v: unknown) => {
      if (RESET.has(k)) values[k] = [v];
      else values[k].push(v);
    };
    switch (name) {
      case "align":
        set("align", raw.toLowerCase());
        return true;
      case "alpha":
        if (/^#([0-9a-f]{2})$/i.test(raw.trim())) set("alpha", parseInt(raw.trim().slice(1), 16) / 255);
        return true;
      case "mark": {
        const c = tagColor(raw);
        if (c) set("mark", c);
        return true;
      }
      case "cspace":
      case "mspace":
      case "voffset":
        if (len) set(name, len);
        return true;
      case "space":
      case "pos":
        if (len) mark(name, len);
        return true;
      case "indent":
        if (len) {
          set("indent", len);
          mark("indent", len);
        }
        return true;
      case "line-indent":
        if (len) {
          set("lineIndent", len);
          mark("lineIndent", len);
        }
        return true;
      case "margin":
        if (len) {
          set("marginLeft", len);
          set("marginRight", len);
        } else {
          const l = attrs.left === undefined ? null : tagLength(attrs.left);
          const r = attrs.right === undefined ? null : tagLength(attrs.right);
          if (l) set("marginLeft", l);
          if (r) set("marginRight", r);
        }
        return true;
      case "margin-left":
      case "margin-right":
        if (len) set(name === "margin-left" ? "marginLeft" : "marginRight", len);
        return true;
      case "width":
        if (len && len.unit !== "em") set("width", len);
        return true;
      case "line-height":
        if (len) set("lineHeight", len);
        return true;
      case "font-weight": {
        // TMP takes the named weights alone (100, 200, … 900)
        const w = Math.trunc(Number(raw));
        if (!Number.isFinite(w)) return false;
        if (w >= 100 && w <= 900 && w % 100 === 0) set("weight", w);
        else set("weight", values.weight.at(-1));
        return true;
      }
      // one effect matrix: the later of <rotate> and <scale> replaces the other
      case "rotate":
        if (len) {
          set("rotate", len.v);
          set("scaleX", undefined);
        }
        return true;
      case "scale":
        if (len) {
          set("scaleX", len.v);
          set("rotate", undefined);
        }
        return true;
      case "font":
        if (raw.toLowerCase() === "default") set("font", undefined);
        else if (assets.font?.(raw)) set("font", raw);
        else return false;
        return true;
      case "material":
        if (raw.toLowerCase() === "default") set("material", undefined);
        else if (assets.material?.(raw)) set("material", raw);
        else return false;
        return true;
      case "link":
        set("link", { id: raw, index: links++ });
        return true;
      case "gradient": {
        const colors = assets.gradient?.(raw);
        if (!colors) return false;
        set("gradient", { colors, tint: attrs.tint !== undefined && Number(attrs.tint) !== 0 });
        return true;
      }
      default:
        return false;
    }
  };
  /** the styles open (their closing definitions, innermost last) */
  const styles: string[] = [];
  let at = 0;
  const tags = /<([^<>]*)>/g;
  for (let m = tags.exec(text); m; m = tags.exec(text)) {
    add(text.slice(at, m.index));
    at = m.index + m[0].length;
    const tag = m[1]!.trim();
    const styleName = /^style\s*=\s*"?([^"]*)"?$/i.exec(tag)?.[1];
    if (styleName !== undefined || /^\/style$/i.test(tag)) {
      // TMP replaces a style tag by its definition in the text; a style it does not know stays as text
      const def = styleName === undefined ? null : styles.length < STYLE_DEPTH ? (assets.style?.(styleName) ?? null) : null;
      if (styleName !== undefined && !def) add(m[0]);
      else {
        const insert = def ? def.open : (styles.pop() ?? "");
        if (def) styles.push(def.close);
        text = text.slice(0, at) + insert + text.slice(at);
      }
      tags.lastIndex = at;
    } else if (/^noparse$/i.test(tag)) {
      const end = text.toLowerCase().indexOf("</noparse>", at);
      const stop = end < 0 ? text.length : end;
      add(text.slice(at, stop));
      at = end < 0 ? text.length : end + "</noparse>".length;
      tags.lastIndex = at;
    } else if (/^br\s*\/?$/i.test(tag)) add("\n");
    else if (/^page$/i.test(tag)) {
      // a new page: shown only by a paged label, which shows its first page (elsewhere the tag does nothing)
      if (assets.paged) {
        at = text.length;
        break;
      }
    }
    else if (/^\/color$/i.test(tag)) stack.pop();
    else if (/^\/size$/i.test(tag)) sizes.pop();
    else if (/^\/?[bius]$/i.test(tag)) {
      const name = tag.replace("/", "").toLowerCase();
      open[name] = Math.max(0, (open[name] ?? 0) + (tag.startsWith("/") ? -1 : 1));
    } else if (valueTag(tag)) continue;
    else if (/^sprite\b/i.test(tag)) {
      // a sprite: one character of its own; a sprite TMP cannot find leaves the tag as text
      const found = spriteTag(tag, assets);
      if (found) push(String.fromCharCode(0xe000 + found.index), sizes.at(-1), { sprite: found });
      else add(m[0]);
    } else if (/^(font|material|gradient)\s*=/i.test(tag)) add(m[0]); // an asset TMP cannot find: the tag is drawn as text
    else if (/^size\s*=/i.test(tag)) {
      const size = sizeTag(tag.replace(/^size\s*=/i, ""));
      if (size) sizes.push(size);
    } else {
      const value = /^color\s*=(.*)$/is.exec(tag)?.[1] ?? (tag.startsWith("#") ? tag : null);
      const color = value === null ? null : tagColor(value);
      if (color) stack.push(color);
      // a name TMP does not know is no tag: TMP draws it as text (a loc string's placeholder such as <MM DD>)
      else if (!TMP_TAGS.has(tagName(tag))) add(m[0]);
    }
  }
  add(text.slice(at));
  return runs;
}

/**
 * A sprite tag as TMP reads it: `<sprite=N>` (or a bare `<sprite …>`) looks in the label's sprite asset, `<sprite="Asset">`
 * in the named asset; `index=N` or `name="…"` picks the sprite; `tint=1` tints it with the vertex colour, `color=#…`
 * colours it. Null when the sprite is not found (TMP then draws the tag as text).
 */
function spriteTag(tag: string, assets: TagAssets): NonNullable<RunStyle["sprite"]> | null {
  const m = /^sprite\s*(?:=\s*("[^"]*"|[^\s]*))?\s*(.*)$/is.exec(tag);
  if (!m || !assets.sprite) return null;
  const value = m[1]?.replace(/^"(.*)"$/, "$1");
  const attrs = attributes(m[2] ?? "");
  const req: SpriteTag = {};
  if (value !== undefined && value !== "" && !/^-?\d+(\.\d+)?$/.test(value)) req.asset = value;
  else if (value !== undefined && value !== "") req.index = Math.trunc(Number(value));
  if (attrs.index !== undefined) req.index = Math.trunc(Number(attrs.index));
  if (attrs.name !== undefined) req.name = attrs.name;
  if (req.index === undefined && req.name === undefined) return null;
  const found = assets.sprite(req);
  if (!found) return null;
  const color = attrs.color !== undefined ? tagColor(attrs.color) : null;
  return { ...found, color: color ?? [1, 1, 1, 1], tint: attrs.tint !== undefined && Number(attrs.tint) !== 0 };
}

/** a tag's name: what comes before its value or attributes, without the closing slash */
const tagName = (tag: string): string => tag.replace(/^\//, "").split(/[\s=]/, 1)[0]!.toLowerCase();

/** the tag names TMP's parser knows (its markup tags): another name is drawn as text; known ones it does not draw are dropped */
const TMP_TAGS: ReadonlySet<string> = new Set([
  "a", "action", "align", "allcaps", "alpha", "b", "br", "class", "color", "cr", "cspace", "font", "font-weight", "gradient", "i", "indent",
  "line-height", "line-indent", "link", "lowercase", "margin", "margin-left", "margin-right", "mark", "material", "mspace", "nbsp", "nobr",
  "noparse", "page", "pos", "rotate", "s", "scale", "shy", "size", "smallcaps", "space", "sprite", "strikethrough", "style", "sub", "sup",
  "table", "td", "th", "tr", "u", "underline", "uppercase", "voffset", "width", "zwj", "zwsp",
]);

/** the colour names a legacy text's colour tag knows (uGUI's rich text) */
const UGUI_NAMED: Readonly<Record<string, string>> = {
  aqua: "00ffff", black: "000000", blue: "0000ff", brown: "a52a2a", cyan: "00ffff", darkblue: "0000a0", fuchsia: "ff00ff", green: "008000",
  grey: "808080", lightblue: "add8e6", lime: "00ff00", magenta: "ff00ff", maroon: "800000", navy: "000080", olive: "808000", orange: "ffa500",
  purple: "800080", red: "ff0000", silver: "c0c0c0", teal: "008080", white: "ffffff", yellow: "ffff00",
};

/** a legacy text's colour tag value: a name (full opacity) or #rrggbb / #rrggbbaa; null when it is neither */
function uguiColor(value: string): Rgba | null {
  const v = value.replace(/^"(.*)"$/, "$1");
  const hex = UGUI_NAMED[v.toLowerCase()] ?? /^#([0-9a-f]{6}|[0-9a-f]{8})$/i.exec(v)?.[1];
  if (!hex) return null;
  const c = (i: number) => parseInt(hex.slice(i, i + 2), 16) / 255;
  return [c(0), c(2), c(4), hex.length === 8 ? c(6) : 1];
}

/**
 * A legacy uGUI text's runs as uGUI's rich text reads it: <b>, <i>, <size=n> (pixels), <color=…> (a name or hex) until
 * their closing tags, nested in order; <material=n> and <quad …> (text meshes' tags) are consumed and draw nothing. A
 * tag that is not one of these, an opening tag without its closing tag, or a closing tag without its opening tag is
 * text. TMP's other tags (<br> included) are text here too.
 */
export function legacyRuns(text: string): TextRun[] {
  type Open = { name: string; value: string; end: number };
  const tags = [...text.matchAll(/<(\/?)([a-z]+)(?:=("[^"]*"|[^\s>"]+))?(\s[^<>]*)?>/gi)];
  // pair each opening tag with its closing tag (the innermost open one of the same name), as uGUI matches them
  const pairs = new Map<number, number>();
  const stack: { name: string; i: number }[] = [];
  tags.forEach((m, i) => {
    const name = m[2]!.toLowerCase();
    if (!["b", "i", "size", "color", "material"].includes(name)) return;
    const value = m[3]?.replace(/^"(.*)"$/, "$1");
    if (!m[1]) {
      const ok = name === "b" || name === "i" ? value === undefined && !m[4] : name === "color" ? !!value && !!uguiColor(value) : !!value && /^\d+$/.test(value);
      if (ok) stack.push({ name, i });
      return;
    }
    const at = stack.map((s) => s.name).lastIndexOf(name);
    if (at < 0) return;
    const [o] = stack.splice(at);
    pairs.set(o!.i, i);
    pairs.set(i, o!.i);
  });
  const runs: TextRun[] = [];
  const open: Open[] = [];
  const push = (s: string) => {
    if (!s) return;
    const color = (open.filter((o) => o.name === "color").at(-1)?.value ?? null) as string | null;
    const size = open.filter((o) => o.name === "size").at(-1)?.value;
    const style: RunStyle = {};
    if (open.some((o) => o.name === "b")) style.bold = true;
    if (open.some((o) => o.name === "i")) style.italic = true;
    const run: TextRun = { text: s, color: color ? uguiColor(color) : null, ...(size ? { size: { mul: 0, add: Number(size) } } : {}), ...(Object.keys(style).length ? { style } : {}) };
    const last = runs.at(-1);
    if (last && JSON.stringify({ ...last, text: "" }) === JSON.stringify({ ...run, text: "" })) last.text += s;
    else runs.push(run);
  };
  let at = 0;
  tags.forEach((m, i) => {
    const name = m[2]!.toLowerCase();
    const quad = name === "quad" && !m[1];
    if (!quad && !pairs.has(i)) return; // not a tag: stays in the text
    push(text.slice(at, m.index));
    at = m.index + m[0].length;
    if (quad) return;
    if (m[1]) open.splice(open.findIndex((o) => o.end === i));
    else open.push({ name, value: m[3]?.replace(/^"(.*)"$/, "$1") ?? "", end: pairs.get(i)! });
  });
  push(text.slice(at));
  return runs;
}

/**
 * Where each drawn line starts in the runs' text. `lines` are the runs' text laid out (wrapped at spaces, line breaks
 * kept, an overflowing text ended with "…"): each is found in the text in order, the spaces and breaks a wrap
 * consumed skipped; -1 for a line that is not the text's own (a caller's line).
 */
export function linePositions(runs: readonly TextRun[], lines: readonly string[]): number[] {
  const text = runs.map((r) => r.text).join("");
  let cursor = 0;
  return lines.map((line) => {
    const body = line.endsWith("…") && !text.startsWith(line, cursor) ? line.slice(0, -1) : line;
    let at = cursor;
    while (at < text.length && !text.startsWith(body, at) && (text[at] === " " || text[at] === "\n")) at++;
    if (!text.startsWith(body, at)) return -1;
    cursor = at + body.length;
    return at;
  });
}

/** each character's run (the runs' text laid end to end) */
export const charRuns = (runs: readonly TextRun[]): TextRun[] => runs.flatMap((r) => Array.from({ length: r.text.length }, () => r));

/** each character's size (the runs' text laid end to end; none: the label's own) */
export const charSizes = (runs: readonly TextRun[]): (RunSize | undefined)[] => charRuns(runs).map((r) => r.size);
