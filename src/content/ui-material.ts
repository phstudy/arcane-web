// A material a canvas graphic draws with (an image's, a label's, a UI particle graphic's), as the UI layer runs it
// (ui/gl): its shader's programs for the material's keywords (and the keywords the canvas turns on at run time: a
// RectMask2D's clip rect, a Mask's alpha clip), its saved floats, colours and textures (each texture's image key and
// scale / offset), and its render queue.
import { parseShader, type UnityShader } from "../unity/shader";
import type { SerializedFile } from "../unity/serialized";
import type { ImageRef, Rgba } from "../ui/tree";
import type { PPtr, Resolved, World } from "./world";
import { builtinShaderRef, type BuiltinShaderRef } from "./builtin-shaders";

type Obj = Record<string, unknown>;

/** where a material is: "<bundle>:<path id>" (the key a graphic carries as its `materialRef`) */
export type MaterialKey = string;

/** the keywords a canvas turns on for a draw (RectMask2D clipping, a Mask's alpha clip): every material keeps their programs */
export const CANVAS_KEYWORDS: readonly string[] = ["UNITY_UI_CLIP_RECT", "UNITY_UI_ALPHACLIP"];

export interface UiMaterialTexture {
  /** the texture (Assets.image takes it whole); null: none set (the property's default) */
  image: ImageRef | null;
  /** scale x, y, offset x, y */
  st: [number, number, number, number];
}

export interface UiMaterialData {
  name: string;
  /** its shader with the programs for its keywords (with and without the canvas keywords); null: no GLSL program */
  shader: UnityShader | null;
  /** the material's own keywords (the canvas keywords left out: the canvas sets them per draw) */
  keywords: string[];
  floats: Record<string, number>;
  colors: Record<string, Rgba>;
  textures: Record<string, UiMaterialTexture>;
  /** the material's custom render queue (-1: the shader's) */
  queue: number;
  /** its shader is a built-in shader of the app, resolved per answer (builtin-shaders.ts) */
  builtinShader?: BuiltinShaderRef;
}

const isPPtr = (v: unknown): v is PPtr => typeof v === "object" && v !== null && "pathId" in v && "fileId" in v && typeof (v as PPtr).pathId === "bigint";

/** A saved-properties list as name → value (pairs or { first, second }). */
function entries(list: unknown): [string, unknown][] {
  return ((list as unknown[] | undefined) ?? []).map((e) => (Array.isArray(e) ? [String(e[0]), e[1]] : [String((e as Obj).first), (e as Obj).second]));
}

function locate(world: World, key: MaterialKey): Resolved {
  const at = key.lastIndexOf(":");
  return world.locate(key.slice(0, at), BigInt(key.slice(at + 1)));
}

const imageOf = (world: World, sf: SerializedFile, p: unknown): ImageRef | null => {
  if (!isPPtr(p) || p.pathId === 0n) return null;
  const at = world.resolve(sf, p);
  return at ? { bundle: world.bundleOf(at.sf), pathId: at.pathId } : null;
};

/** The material `key` names (in its bundle, loaded by the caller). */
export function extractUiMaterial(world: World, key: MaterialKey): UiMaterialData {
  const at = locate(world, key);
  const m = world.read(at.sf, at.pathId);
  const props = (m.m_SavedProperties as Obj | undefined) ?? {};
  const floats: Record<string, number> = {};
  for (const [k, v] of entries(props.m_Floats)) floats[k] = typeof v === "number" ? v : Number(v);
  const colors: Record<string, Rgba> = {};
  for (const [k, v] of entries(props.m_Colors)) {
    const c = v as { r: number; g: number; b: number; a: number };
    colors[k] = [c.r, c.g, c.b, c.a];
  }
  const textures: Record<string, UiMaterialTexture> = {};
  for (const [k, v] of entries(props.m_TexEnvs)) {
    const e = v as { m_Texture: unknown; m_Scale: { x: number; y: number }; m_Offset: { x: number; y: number } };
    textures[k] = { image: imageOf(world, at.sf, e.m_Texture), st: [e.m_Scale.x, e.m_Scale.y, e.m_Offset.x, e.m_Offset.y] };
  }
  const kw = m.m_ShaderKeywords ?? m.m_ValidKeywords;
  const saved = typeof kw === "string" ? kw.split(/\s+/).filter(Boolean) : Array.isArray(kw) ? kw.map(String) : [];
  const keywords = [...new Set(saved)].filter((k) => !CANVAS_KEYWORDS.includes(k));
  const allowed = new Set([...keywords, ...CANVAS_KEYWORDS]);
  const shaderAt = isPPtr(m.m_Shader) ? world.resolve(at.sf, m.m_Shader) : null;
  const shader = shaderAt ? parseShader(world.read(shaderAt.sf, shaderAt.pathId), (x) => allowed.has(x)) : null;
  const builtin = shaderAt ? null : builtinShaderRef(at.sf, isPPtr(m.m_Shader) ? m.m_Shader : undefined);
  return { name: String(m.m_Name), shader, keywords, floats, colors, textures, queue: typeof m.m_CustomRenderQueue === "number" ? m.m_CustomRenderQueue : -1, ...(builtin ? { builtinShader: builtin } : {}) };
}
