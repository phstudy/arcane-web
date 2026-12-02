// The game's font mapping (the content set's `ui_fonts` asset "FontMapping"): for some languages a primary font asset
// that labels switch to (ui/font-mapping.ts). Each entry names its language by the game's language number.
import { readFace } from "./prefab";
import type { FontFace } from "../ui/text-layout";
import type { FontKey } from "./font-asset";
import type { MaterialKey } from "./ui-material";
import type { PPtr, World } from "./world";

/** the bundle and asset name of the mapping */
export const FONT_MAPPING_BUNDLE = "ui_fonts";
const FONT_MAPPING = "FontMapping";

/** the game's languages by number (a mapping entry's language), named as the content set's Loc files name them */
export const GAME_LANGUAGES = ["English", "French", "German", "Italian", "Japanese", "Korean", "Russian", "Spanish", "ChineseSimplified", "ChineseTraditional", "PortugueseBrazilian"] as const;

/** a language's primary font: the font asset, its name and face (as a label carries them) and its own material */
export interface PrimaryFont {
  language: string;
  font: FontKey;
  name: string;
  face: FontFace | null;
  material: MaterialKey | null;
}

const isPPtr = (v: unknown): v is PPtr => typeof v === "object" && v !== null && "pathId" in v && "fileId" in v && typeof (v as PPtr).pathId === "bigint";

/**
 * The mapping's entries in order (a language listed twice: its first entry counts, as the game looks it up); empty
 * when the bundle has no mapping. An entry with no font or an unknown language number is left out.
 */
export function extractFontMapping(world: World): PrimaryFont[] {
  let at;
  try {
    const named = world.named(FONT_MAPPING_BUNDLE, FONT_MAPPING);
    at = world.locate(named.bundle, named.pathId);
  } catch {
    return [];
  }
  const m = world.read(at.sf, at.pathId);
  const out: PrimaryFont[] = [];
  for (const e of (m._languageFonts as { Language?: unknown; PrimaryFont?: unknown }[] | undefined) ?? []) {
    const language = GAME_LANGUAGES[Number(e.Language)];
    const fontAt = isPPtr(e.PrimaryFont) ? world.resolve(at.sf, e.PrimaryFont) : null;
    if (!language || !fontAt || out.some((p) => p.language === language)) continue;
    const a = world.read(fontAt.sf, fontAt.pathId);
    const matAt = isPPtr(a.material) ? world.resolve(fontAt.sf, a.material) : null;
    out.push({
      language,
      font: `${world.bundleOf(fontAt.sf)}:${fontAt.pathId}`,
      name: String(a.m_Name ?? ""),
      face: readFace(a),
      material: matAt ? `${world.bundleOf(matAt.sf)}:${matAt.pathId}` : null,
    });
  }
  return out;
}
