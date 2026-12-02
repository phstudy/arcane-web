// The materials' shaders of one built object (a scene, a unit) with their programs, and each material's values as its
// shader reads them (three/unity-material.ts draws them). A shader is read once per keyword set: its programs are kept
// for the material's keywords and the ones the pipeline turns on (unity/scene-keywords.ts), not the thousands it has.
import { parseShader, type UnityShader } from "../unity/shader";
import { SCENE_KEYWORDS } from "../unity/scene-keywords";
import type { SerializedFile } from "../unity/serialized";
import { builtinShaderRef, type BuiltinShaderRef } from "./builtin-shaders";
import type { PPtr, World } from "./world";

/** A material's values for its shader's own program (three/unity-material.ts). */
export interface UnityMaterialData {
  /** index into the object's shaders (-1: a built-in shader the answer resolves: builtinShader) */
  shader: number;
  /** a built-in shader of the app, resolved per answer (builtin-shaders.ts) */
  builtinShader?: BuiltinShaderRef;
  keywords: string[];
  floats: Record<string, number>;
  colors: Record<string, [number, number, number, number]>;
  /** texture properties: index into the object's textures (-1: none set) and scale / offset; `target`: the property
   *  holds one of the object's render targets instead (what a camera of the scene films) */
  textures: Record<string, { texture: number; st: [number, number, number, number]; target?: number }>;
  /** the material's render queue (-1: the shader's) */
  queue: number;
}

/** a Material object's saved properties */
export interface SavedProperties {
  m_TexEnvs: [string, { m_Texture: PPtr; m_Scale: { x: number; y: number }; m_Offset: { x: number; y: number } }][];
  m_Floats: [string, number][];
  m_Colors: [string, { r: number; g: number; b: number; a: number }][];
}

/** what a material's texture property names: a texture's index, one of the scene's render targets, or nothing loaded */
export type TextureRef = (pptr: PPtr) => number | { target: number } | undefined;

export class ShaderTable {
  readonly shaders: UnityShader[] = [];
  private readonly index = new Map<string, number>();

  constructor(private readonly world: World) {}

  /**
   * The material `m` (its file `sf`) for its shader's program; `texture` gives a texture property's index (-1 none).
   * null when its shader is not loaded or has no GLSL ES program.
   */
  material(sf: SerializedFile, m: Record<string, unknown>, texture: TextureRef): UnityMaterialData | null {
    const at = this.world.resolve(sf, m.m_Shader as PPtr);
    const kw = String(m.m_ShaderKeywords ?? "").split(/\s+/).filter(Boolean);
    if (!at) return null;
    const allowed = new Set([...kw, ...SCENE_KEYWORDS]);
    const key = `${at.sf.name}:${at.pathId}|${[...new Set(kw)].sort().join(" ")}`;
    let shader = this.index.get(key);
    if (shader === undefined) {
      const parsed = parseShader(this.world.read(at.sf, at.pathId), (x) => allowed.has(x));
      // a shader without a program for these keywords draws nothing here
      if (!parsed || !parsed.passes.some((p) => p.variants.length)) return null;
      shader = this.shaders.push(parsed) - 1;
      this.index.set(key, shader);
    }
    return { shader, ...this.values(m, kw, texture) };
  }

  /**
   * The material `m` (its file `sf`) when its shader is one of the app's built-in shaders: its values and the shader's
   * reference, resolved per answer (builtin-shaders.ts); null when its shader is none of them.
   */
  builtinMaterial(sf: SerializedFile, m: Record<string, unknown>, texture: TextureRef): UnityMaterialData | null {
    const ref = builtinShaderRef(sf, m.m_Shader as PPtr);
    if (!ref) return null;
    const kw = String(m.m_ShaderKeywords ?? "").split(/\s+/).filter(Boolean);
    return { shader: -1, builtinShader: ref, ...this.values(m, kw, texture) };
  }

  private values(m: Record<string, unknown>, kw: string[], texture: TextureRef): Omit<UnityMaterialData, "shader"> {
    const props = m.m_SavedProperties as SavedProperties;
    return {
      keywords: kw,
      floats: Object.fromEntries(props.m_Floats),
      colors: Object.fromEntries(props.m_Colors.map(([k, c]) => [k, [c.r, c.g, c.b, c.a] as [number, number, number, number]])),
      textures: Object.fromEntries(
        props.m_TexEnvs.map(([k, e]) => {
          const ref = e.m_Texture.pathId === 0n ? undefined : texture(e.m_Texture);
          const st: [number, number, number, number] = [e.m_Scale.x, e.m_Scale.y, e.m_Offset.x, e.m_Offset.y];
          return [k, typeof ref === "object" ? { texture: -1, st, target: ref.target } : { texture: ref ?? -1, st }];
        }),
      ),
      queue: (m.m_CustomRenderQueue as number | undefined) ?? -1,
    };
  }
}
