// A label's characters as TextMesh Pro lays them out for its mesh: each a quad over its glyph's atlas rectangle grown by
// the material's padding (GetPadding: the widest of the face's dilation, outline, underlay and glow), with TMP's
// vertex data (atlas uv, the SDF scale with bold as its sign, vertex colours), drawn by the label's material's own
// distance field shader (ui/gl).
import type { UiMaterialData } from "../content/ui-material";
import type { AlphaTexture } from "./gl/renderer";
import type { Rgba } from "./tree";
import type { SpriteBitmap } from "../content/images";

/** the material settings the padding reads */
export interface PaddingMaterial {
  /** its shader's name (a bitmap shader has no distance field) */
  shaderName: string;
  keywords: readonly string[];
  floats: Readonly<Record<string, number>>;
}

const f = (m: PaddingMaterial, k: string, d = 0) => m.floats[k] ?? d;

/** How far beyond a glyph's rectangle its quad reaches, in atlas pixels (the face's dilation, outline, underlay, glow). */
export function materialPadding(m: PaddingMaterial, gradientScale: number, extraPadding: boolean, bold: boolean): number {
  if (/Bitmap|Sprite/.test(m.shaderName)) return extraPadding ? 4 : 0;
  const ra = f(m, "_ScaleRatioA", 1);
  const rb = f(m, "_ScaleRatioB", 1);
  const rc = f(m, "_ScaleRatioC", 1);
  const dilate = (f(m, "_FaceDilate") + (bold ? f(m, "_WeightBold", 0.5) / 4 : f(m, "_WeightNormal") / 4)) * ra;
  let uniform = f(m, "_OutlineWidth") * ra + f(m, "_OutlineSoftness") * ra + dilate;
  if (m.keywords.includes("GLOW_ON")) uniform = Math.max(uniform, dilate + (f(m, "_GlowOffset") + f(m, "_GlowOuter")) * rb);
  let pad = [uniform, uniform, uniform, uniform];
  if (m.keywords.includes("UNDERLAY_ON")) {
    const ox = f(m, "_UnderlayOffsetX") * rc;
    const oy = f(m, "_UnderlayOffsetY") * rc;
    const base = dilate + (f(m, "_UnderlayDilate") + f(m, "_UnderlaySoftness")) * rc;
    pad = [Math.max(uniform, base - ox), Math.max(uniform, base - oy), Math.max(uniform, base + ox), Math.max(uniform, base + oy)];
  }
  const extra = extraPadding ? 4 : 0;
  return Math.max(...pad.map((p) => Math.min(p + extra, 1))) * gradientScale + 1.25;
}

/**
 * One character's quad. Label units: the label's rect space (y down); atlas pixels: y up. A sprite's quad (`sprite`)
 * maps its sprite's image instead: its uv are fractions of that image's texture (v from the bottom), `atlas` unused.
 */
export interface GlyphQuad {
  /** a <sprite>: the image it draws (with its sprite asset's material, not the label's) */
  sprite?: SpriteBitmap;
  atlas: AlphaTexture;
  /** the font asset whose material draws it (a fallback asset's characters draw with a fallback material) */
  font: string;
  /** the atlas rectangle the quad maps (padding included), atlas pixels: left, bottom, right, top */
  u0: number;
  v0: number;
  u1: number;
  v1: number;
  /** the quad in label units: left, top, right, bottom (before the italic shear) */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** italic: x moves right by `shear` × the height above `baseline` */
  shear: number;
  baseline: number;
  /** the character's scale (label units per font unit), negative for bold: TMP's uv2.y before the label's own scale */
  scale: number;
  /** vertex colours (0..1, straight alpha): top left, top right, bottom left, bottom right */
  colors: readonly [Rgba, Rgba, Rgba, Rgba];
  /** <rotate>: the quad turned by this many radians (anticlockwise) about its centre */
  rotate?: number;
  /** <scale>: the quad stretched sideways by this factor about its centre */
  scaleX?: number;
  /** <material> (or <font>): the material its characters draw with instead of the label's; a sprite's: its sprite asset's material */
  material?: UiMaterialData;
}
