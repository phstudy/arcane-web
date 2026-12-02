// The font assets the labels draw with, loaded through the Assets API before a screen draws (sceneImages): each TMP
// font asset with its fallbacks, materials and source fonts, so the drawing finds every character synchronously. A
// character is found as TextMesh Pro finds it: in the label's font asset, else (a dynamic asset) made from its source
// font, else in its fallback assets in order, each searched the same way (each asset once); a character no asset has is
// drawn as the missing glyph (□) where the chain has one, else not at all. A legacy text's font (a TrueType file of the
// content set) is registered with the browser and drawn by name.
import type { Assets } from "../content/assets";
import type { FontAssetData } from "../content/font-asset";
import { fontMetrics, type FontFileMetrics } from "./font-metrics";
import { renderTrimmed } from "./fonts";
import type { UiMaterialData } from "../content/ui-material";
import type { AlphaTexture } from "./gl/renderer";
import { G, GLYPH_STRIDE } from "./glyph-table";
import { distanceField } from "./sdf";
import type { FontFace } from "./text-layout";
import type { UiNode, UiTree } from "./tree";
import type { SpriteAssetData } from "../content/sprite-asset";
import type { SpriteBitmap } from "../content/images";
import { presetCopy, presetParts } from "./font-mapping";

/** a character's glyph: where it is in its atlas (pixels, y from the bottom) and its metrics (its font's points) */
export interface Glyph {
  /** its atlas (rows top first, as the UI layer uploads textures) */
  atlas: AlphaTexture;
  x: number;
  y: number;
  w: number;
  h: number;
  bearingX: number;
  bearingY: number;
  advance: number;
  font: LoadedFont;
}

export interface LoadedFont {
  key: string;
  data: FontAssetData;
  chars: Map<number, Glyph>;
  /** the asset's own material (its gradient scale and texture size; none: the atlas padding + 1) */
  material: UiMaterialData | null;
  /** a dynamic asset's atlas pages for the characters made at run time, the last one being filled */
  pages: DynamicPage[];
  /** a dynamic asset's source font, registered with the browser, and the characters it maps */
  source: { family: string; covers: Uint32Array; metrics: FontFileMetrics | null } | null;
}

/** what the store loads through (sprite assets and their sprites: with the asset calls that load them) */
export type FontSource = Pick<Assets, "fontAsset" | "uiMaterial" | "fontFile"> & Partial<Pick<Assets, "spriteAsset" | "image">>;

/** a TMP sprite asset loaded: its data and each sprite character's image (null: none, or it did not load) */
export interface LoadedSpriteAsset {
  key: string;
  data: SpriteAssetData;
  images: (SpriteBitmap | null)[];
  /** its material (the sprites draw with it and its shader's program); null: none, or it did not load */
  material: UiMaterialData | null;
}

/** an atlas page of glyphs made at run time, filled in rows (shelves) left to right */
interface DynamicPage {
  atlas: AlphaTexture;
  x: number;
  y: number;
  rowH: number;
}

/** a dynamic atlas page's size when the asset's material does not give its atlas size (TMP's default) */
const PAGE = 1024;

/** an atlas stored rows bottom first, as rows top first */
function topFirst(a: { width: number; height: number; alpha: Uint8Array }): AlphaTexture {
  const out = new Uint8Array(a.width * a.height);
  for (let y = 0; y < a.height; y++) out.set(a.alpha.subarray(y * a.width, (y + 1) * a.width), (a.height - 1 - y) * a.width);
  return { width: a.width, height: a.height, alpha: out, version: 0 };
}

/** the character TMP draws for one no font has */
export const MISSING_GLYPH = 0x25a1;

const covers = (ranges: Uint32Array, cp: number): boolean => {
  let lo = 0;
  let hi = ranges.length / 2 - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (cp < ranges[mid * 2]!) hi = mid - 1;
    else if (cp > ranges[mid * 2 + 1]!) lo = mid + 1;
    else return true;
  }
  return false;
};

/** registers a TrueType file with the browser under a family of its own */
type RegisterFont = (family: string, data: Uint8Array) => Promise<void>;

const registerWithDocument: RegisterFont = async (family, data) => {
  const face = new FontFace(family, data.slice().buffer);
  await face.load();
  (globalThis as unknown as { document?: Document }).document?.fonts.add(face);
  (globalThis as unknown as { fonts?: FontFaceSet }).fonts?.add(face);
};

export class FontStore {
  private readonly fonts = new Map<string, LoadedFont>();
  private readonly sprites = new Map<string, LoadedSpriteAsset>();
  private readonly materials = new Map<string, UiMaterialData>();
  private readonly files = new Map<string, { family: string; covers: Uint32Array; face: FontFace | null; metrics: FontFileMetrics | null }>();
  private readonly loading = new Map<string, Promise<unknown>>();
  private readonly failed = new Set<string>();
  private readonly listeners = new Set<() => void>();
  private source: FontSource | undefined;
  private nextFamily = 1;
  private canvas: OffscreenCanvas | undefined;

  constructor(private readonly register: RegisterFont = registerWithDocument) {}

  /** a loaded font asset by key */
  font(key: string | undefined): LoadedFont | undefined {
    return key === undefined ? undefined : this.fonts.get(key);
  }
  /** a loaded sprite asset by key */
  spriteAsset(key: string | undefined): LoadedSpriteAsset | undefined {
    return key === undefined ? undefined : this.sprites.get(key);
  }

  /**
   * The sprite a <sprite> tag names in the label's sprite asset `key`, as TMP looks it up: an index in the asset's own
   * sprite characters; a name in the asset, then its fallbacks (depth first). Null when none (or not loaded).
   */
  findSprite(key: string | undefined, tag: { index?: number; name?: string }): { asset: string; index: number } | null {
    const own = this.spriteAsset(key);
    if (!own) return null;
    if (tag.name === undefined) return tag.index !== undefined && tag.index >= 0 && tag.index < own.data.characters.length ? { asset: own.key, index: tag.index } : null;
    const seen = new Set<string>();
    const search = (a: LoadedSpriteAsset | undefined): { asset: string; index: number } | null => {
      if (!a || seen.has(a.key)) return null;
      seen.add(a.key);
      const i = a.data.characters.findIndex((c) => c.name === tag.name);
      if (i >= 0) return { asset: a.key, index: i };
      for (const f of a.data.fallbacks) {
        const hit = search(this.sprites.get(f));
        if (hit) return hit;
      }
      return null;
    };
    return search(own);
  }

  /** a loaded material by key */
  material(key: string | undefined): UiMaterialData | undefined {
    return key === undefined ? undefined : this.materials.get(key);
  }
  /** a loaded font file's CSS family (a legacy text's font) */
  family(key: string | undefined): string | undefined {
    return key === undefined ? undefined : this.files.get(key)?.family;
  }
  /** a loaded font file's face (its metrics and advances, in ems), what a legacy text lays out with */
  fileFace(key: string | undefined): FontFace | undefined {
    return (key === undefined ? undefined : this.files.get(key)?.face) ?? undefined;
  }
  /** a loaded font asset by its name (a <font=…> tag names one: TMP finds the assets it has loaded) */
  byName(name: string): LoadedFont | undefined {
    for (const f of this.fonts.values()) if (f.data.name === name) return f;
    return undefined;
  }
  /** a loaded material by its name (a <material=…> tag names one) */
  materialByName(name: string): UiMaterialData | undefined {
    for (const m of this.materials.values()) if (m.name === name) return m;
    return undefined;
  }

  /** whether a font asset or file is still loading (a label waits for it rather than drawing in another font) */
  pending(key: string): boolean {
    return this.loading.has(`a|${key}`) && !this.fonts.has(key) && !this.files.has(key) && !this.failed.has(`a|${key}`) && !this.failed.has(`f|${key}`);
  }

  /** Calls `fn` whenever fonts asked for while drawing (not loaded before) have loaded; returns the unsubscribe. */
  onLoaded(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private once<T>(key: string, load: () => Promise<T>): Promise<unknown> {
    let p = this.loading.get(key);
    if (!p) {
      p = load().catch((e: unknown) => {
        this.failed.add(key);
        console.warn(`font ${key} did not load`, e);
      });
      this.loading.set(key, p);
    }
    return p;
  }

  /** Where fonts load from: the session's assets (set when it starts; without it no font loads, labels draw in sans-serif). */
  use(source: FontSource | undefined): void {
    this.source = source;
  }

  /** Loads font assets (with their fallbacks, materials and source fonts), materials and font files. */
  async load(refs: { fonts: Iterable<string>; materials: Iterable<string>; sprites?: Iterable<string> }): Promise<void> {
    const source = this.source;
    if (!source) return;
    await Promise.all([...[...refs.fonts].map((k) => this.loadFont(source, k)), ...[...refs.materials].map((k) => this.loadMaterial(source, k)), ...[...(refs.sprites ?? [])].map((k) => this.loadSprites(source, k))]);
  }

  /** a sprite asset, its fallbacks and its sprites' images */
  private loadSprites(source: FontSource, key: string, chain: ReadonlySet<string> = new Set()): Promise<unknown> {
    const { spriteAsset, image } = source;
    if (chain.has(key) || !spriteAsset || !image) return Promise.resolve();
    const inner = new Set([...chain, key]);
    return this.once(`s|${key}`, async () => {
      const data = await spriteAsset.call(source, key);
      const images = await Promise.all(
        data.characters.map((c) => {
          const s = c.glyph?.sprite;
          return s ? image.call(source, s.bundle, s.pathId).catch(() => null) : Promise.resolve(null);
        }),
      );
      const material = data.material ? await source.uiMaterial(data.material).catch(() => null) : null;
      await Promise.all(data.fallbacks.map((k) => this.loadSprites(source, k, inner)));
      this.sprites.set(key, { key, data, images, material });
    });
  }

  /** a material, or (a preset key: a label that switched fonts) one material's settings copied onto a font's own */
  private loadMaterial(source: FontSource, key: string): Promise<unknown> {
    const preset = presetParts(key);
    return this.once(`m|${key}`, async () => {
      if (!preset) return this.materials.set(key, await source.uiMaterial(key));
      const [from, onto] = await Promise.all([source.uiMaterial(preset.source), source.uiMaterial(preset.dest)]);
      this.materials.set(key, presetCopy(from, onto));
    });
  }

  private loadFile(source: FontSource, key: string): Promise<unknown> {
    return this.once(`f|${key}`, async () => {
      const f = await source.fontFile(key);
      const family = `arcane-font-${this.nextFamily++}`;
      await this.register(family, f.data);
      const m = fontMetrics(f.data);
      // the file's face: a line is its ascent to its descent plus its line gap
      const face: FontFace | null = m ? { line: m.ascent - m.descent + m.lineGap, ascent: m.ascent, descent: m.descent, cap: m.cap, advance: m.advance } : null;
      this.files.set(key, { family, covers: f.covers, face, metrics: m });
    });
  }

  /** a TMP font asset, or (a legacy text's font) a font file */
  private loadFont(source: FontSource, key: string, chain: ReadonlySet<string> = new Set()): Promise<unknown> {
    if (chain.has(key)) return Promise.resolve(); // a fallback loop: the asset is loading further up
    const inner = new Set([...chain, key]);
    return this.once(`a|${key}`, async () => {
      let data: FontAssetData;
      try {
        data = await source.fontAsset(key);
      } catch {
        // not a TMP font asset: a legacy text's Font
        await this.loadFile(source, key);
        return;
      }
      const font: LoadedFont = { key, data, chars: new Map(), material: null, source: null, pages: [] };
      if (data.atlas) {
        const atlas = topFirst(data.atlas);
        const g = data.glyphs;
        for (let i = 0; i < g.length; i += GLYPH_STRIDE) {
          font.chars.set(g[i + G.unicode]!, { atlas, x: g[i + G.x]!, y: g[i + G.y]!, w: g[i + G.w]!, h: g[i + G.h]!, bearingX: g[i + G.bearingX]!, bearingY: g[i + G.bearingY]!, advance: g[i + G.advance]!, font });
        }
      }
      await Promise.all([
        data.material ? this.loadMaterial(source, data.material).then(() => (font.material = this.materials.get(data.material!) ?? null)) : null,
        data.source ? this.loadFile(source, data.source).then(() => (font.source = this.files.get(data.source!) ?? null)) : null,
        ...data.fallbacks.map((k) => this.loadFont(source, k, inner)),
      ]);
      this.fonts.set(key, font);
    });
  }

  /** While drawing: a font asset or material not loaded is loaded, and the listeners told when it has. */
  request(fontRef: string | undefined, materialRef: string | undefined, spriteRef?: string): void {
    const src = this.source;
    if (!src) return;
    const wait: Promise<unknown>[] = [];
    if (spriteRef && !this.sprites.has(spriteRef) && !this.loading.has(`s|${spriteRef}`)) wait.push(this.loadSprites(src, spriteRef));
    if (fontRef && !this.fonts.has(fontRef) && !this.files.has(fontRef) && !this.failed.has(`a|${fontRef}`) && !this.loading.has(`a|${fontRef}`)) wait.push(this.loadFont(src, fontRef));
    if (materialRef && !this.materials.has(materialRef) && !this.loading.has(`m|${materialRef}`)) wait.push(this.loadMaterial(src, materialRef));
    if (wait.length) void Promise.all(wait).then(() => this.listeners.forEach((fn) => fn()));
  }

  /** The glyph TMP draws for code point `cp` in `font` (its fallbacks searched, the missing glyph last), or null. */
  glyph(font: LoadedFont, cp: number): Glyph | null {
    return this.find(font, cp, new Set()) ?? (cp === MISSING_GLYPH ? null : this.find(font, MISSING_GLYPH, new Set()));
  }

  private find(font: LoadedFont, cp: number, seen: Set<string>): Glyph | null {
    if (seen.has(font.key)) return null;
    seen.add(font.key);
    const own = font.chars.get(cp) ?? this.makeDynamic(font, cp);
    if (own) return own;
    for (const k of font.data.fallbacks) {
      const fb = this.fonts.get(k);
      const g = fb ? this.find(fb, cp, seen) : null;
      if (g) return g;
    }
    return null;
  }

  /** a dynamic asset's glyph for a character its source font maps: drawn from the font and turned into a distance field */
  private makeDynamic(font: LoadedFont, cp: number): Glyph | null {
    const src = font.source;
    const dyn = font.data.dynamic;
    if (!src || !dyn || !covers(src.covers, cp) || typeof OffscreenCanvas === "undefined") return null;
    const pad = dyn.padding;
    const size = font.data.pointSize;
    const ch = String.fromCodePoint(cp);
    const metrics = src.metrics;
    if (!metrics) return null;
    const advance = metrics.advance(cp) * size;
    // the glyph's box: its outline's bounds at the asset's point size on whole pixels, as the rasterizer sizes it (a
    // file without TrueType outlines: what its rendering covers)
    let left: number;
    let ascent: number;
    let w: number;
    let h: number;
    let shape: Uint8Array | null = null;
    if (metrics.outlines) {
      const box = metrics.bounds(cp);
      left = box ? -Math.floor(box.xMin * size) : 0;
      ascent = box ? Math.ceil(box.yMax * size) : 0;
      w = box ? Math.max(0, Math.ceil(box.xMax * size) + left) : 0;
      h = box ? Math.max(0, ascent - Math.floor(box.yMin * size)) : 0;
    } else {
      const r = renderTrimmed(`${size}px "${src.family}"`, size, ch);
      left = r?.left ?? 0;
      ascent = r?.top ?? 0;
      w = r?.w ?? 0;
      h = r?.h ?? 0;
      shape = r?.cover ?? null;
    }
    const cw = w + pad * 2;
    const chh = h + pad * 2;
    const cover = new Uint8Array(cw * chh);
    if (shape) for (let y = 0; y < h; y++) cover.set(shape.subarray(y * w, (y + 1) * w), (y + pad) * cw + pad);
    else if (w > 0 && h > 0) {
      this.canvas ??= new OffscreenCanvas(1, 1);
      const ctx = this.canvas.getContext("2d", { willReadFrequently: true })!;
      this.canvas.width = cw;
      this.canvas.height = chh;
      ctx.font = `${size}px "${src.family}"`;
      ctx.fillStyle = "#fff";
      ctx.fillText(ch, pad + left, pad + ascent);
      const rgba = ctx.getImageData(0, 0, cw, chh).data;
      for (let i = 0; i < cover.length; i++) cover[i] = rgba[i * 4 + 3]!;
    }
    const spread = font.material?.floats._GradientScale ?? pad + 1;
    const field = distanceField(cover, cw, chh, spread); // rows bottom first
    const at = this.place(font, cw, chh);
    if (!at) return null;
    const { atlas } = at;
    // into the page, rows top first; the glyph's rectangle counts from the page's bottom
    for (let y = 0; y < chh; y++) atlas.alpha.set(field.subarray((chh - 1 - y) * cw, (chh - y) * cw), (at.y + y) * atlas.width + at.x);
    atlas.version++;
    const glyph: Glyph = { atlas, x: at.x + pad, y: atlas.height - at.y - chh + pad, w, h, bearingX: -left, bearingY: ascent, advance, font };
    font.chars.set(cp, glyph);
    return glyph;
  }

  /** room for a w × h glyph in the font's dynamic pages (top-left corner, rows from the top), a new page when full */
  private place(font: LoadedFont, w: number, h: number): { atlas: AlphaTexture; x: number; y: number } | null {
    const pw = font.material?.floats._TextureWidth ?? PAGE;
    const ph = font.material?.floats._TextureHeight ?? PAGE;
    if (w + 2 > pw || h + 2 > ph) return null;
    let page = font.pages.at(-1);
    if (page && page.x + w + 1 > pw) {
      page.x = 1;
      page.y += page.rowH + 1;
      page.rowH = 0;
    }
    if (!page || page.y + h + 1 > ph) {
      page = { atlas: { width: pw, height: ph, alpha: new Uint8Array(pw * ph), version: 0 }, x: 1, y: 1, rowH: 0 };
      font.pages.push(page);
    }
    const at = { atlas: page.atlas, x: page.x, y: page.y };
    page.x += w + 1;
    page.rowH = Math.max(page.rowH, h);
    return at;
  }
}

/** the labels' fonts, one store for the page (the font assets are few and shared by every screen) */
export const fonts = new FontStore();

/** every font asset and material the trees' labels name (their referenced prefabs too) */
export function fontRefs(trees: readonly UiTree[]): { fonts: Set<string>; materials: Set<string>; sprites: Set<string> } {
  const out = { fonts: new Set<string>(), materials: new Set<string>(), sprites: new Set<string>() };
  const walk = (n: UiNode) => {
    for (const c of n.components) {
      if (c.kind !== "Text") continue;
      if (c.fontRef) out.fonts.add(c.fontRef);
      if (c.materialRef) out.materials.add(c.materialRef);
      // a label's sprite asset, loaded only for a text with a sprite tag
      if (c.spriteRef && /<sprite\b/i.test(c.text)) out.sprites.add(c.spriteRef);
    }
    n.children.forEach(walk);
  };
  for (const t of trees) {
    walk(t.root);
    Object.values(t.prefabs).forEach(walk);
  }
  return out;
}

/** Loads the fonts the trees' labels draw with (before they are drawn), from the source `fonts.use` set. */
export function loadTreeFonts(trees: readonly UiTree[]): Promise<void> {
  return fonts.load(fontRefs(trees));
}
