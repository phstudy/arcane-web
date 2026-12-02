// TextMesh Pro sprite assets (a label's <sprite> tags draw from them: ui/draw.ts): the sprite characters by index and
// name, each one's glyph (its metrics and the Sprite it shows), the asset's face and its fallback assets.
import type { ImageRef } from "../ui/tree";
import { fontKey, type FontKey } from "./font-asset";
import type { PPtr, World } from "./world";

type Obj = Record<string, unknown>;

export interface SpriteGlyph {
  /** metrics (sprite pixels): width, height, bearings, advance; and the glyph's own scale */
  w: number;
  h: number;
  bearingX: number;
  bearingY: number;
  advance: number;
  scale: number;
  /** the Sprite it shows (Assets.image), null when the glyph names none */
  sprite: ImageRef | null;
}

export interface SpriteCharacter {
  /** its name (`<sprite name="…">`), its own scale and its glyph */
  name: string;
  scale: number;
  glyph: SpriteGlyph | null;
}

export interface SpriteAssetData {
  name: string;
  /** the asset's face: a point size of 0 sizes its sprites by the label's font asset instead */
  face: { pointSize: number; scale: number; ascent: number; descent: number; baseline: number };
  /** the sprite characters in their order (`<sprite=N>`: index N) */
  characters: SpriteCharacter[];
  fallbacks: FontKey[];
  /** its material (TMP's sprite material: the sprites draw with it and its shader), Assets.uiMaterial's key; null: none */
  material: FontKey | null;
}

const num = (v: unknown, fallback = 0): number => (typeof v === "number" ? v : typeof v === "boolean" ? Number(v) : fallback);
const isPPtr = (v: unknown): v is PPtr => typeof v === "object" && v !== null && "pathId" in v && "fileId" in v && typeof (v as PPtr).pathId === "bigint";

/** A TMP sprite asset by its key ("<bundle>:<path id>"), its bundle loaded. */
export function extractSpriteAsset(world: World, key: FontKey): SpriteAssetData {
  const i = key.lastIndexOf(":");
  const at = world.locate(key.slice(0, i), BigInt(key.slice(i + 1)));
  const a = world.read(at.sf, at.pathId);
  if (!a.m_SpriteCharacterTable) throw new Error(`${key} is not a TMP sprite asset`);
  const fi = (a.m_FaceInfo as Obj | undefined) ?? {};
  const ref = (p: unknown): ImageRef | null => {
    const r = isPPtr(p) && p.pathId !== 0n ? world.resolve(at.sf, p) : null;
    return r ? { bundle: world.bundleOf(r.sf), pathId: r.pathId } : null;
  };
  const glyphs = new Map<number, SpriteGlyph>();
  for (const g of (a.m_SpriteGlyphTable as Obj[] | undefined) ?? []) {
    const m = (g.m_Metrics as Obj | undefined) ?? {};
    glyphs.set(num(g.m_Index), {
      w: num(m.m_Width),
      h: num(m.m_Height),
      bearingX: num(m.m_HorizontalBearingX),
      bearingY: num(m.m_HorizontalBearingY),
      advance: num(m.m_HorizontalAdvance),
      scale: num(g.m_Scale, 1),
      sprite: ref(g.sprite),
    });
  }
  return {
    name: String(a.m_Name),
    face: { pointSize: num(fi.m_PointSize), scale: num(fi.m_Scale, 1), ascent: num(fi.m_AscentLine), descent: num(fi.m_DescentLine), baseline: num(fi.m_Baseline) },
    characters: ((a.m_SpriteCharacterTable as Obj[] | undefined) ?? []).map((c) => ({ name: String(c.m_Name ?? ""), scale: num(c.m_Scale, 1), glyph: glyphs.get(num(c.m_GlyphIndex)) ?? null })),
    fallbacks: ((a.fallbackSpriteAssets as unknown[] | undefined) ?? []).flatMap((f) => {
      const r = isPPtr(f) ? world.resolve(at.sf, f) : null;
      return r ? [fontKey(world, r)] : [];
    }),
    material: (() => {
      const r = isPPtr(a.material) && a.material.pathId !== 0n ? world.resolve(at.sf, a.material) : null;
      return r ? fontKey(world, r) : null;
    })(),
  };
}
