// Materials of the content set whose shader is one of the engine's built-in shaders (Sprites/Default, GUI/Text Shader):
// those live in the app's built-in resources, not in any bundle, so the content World cannot resolve them. Such a
// material keeps a reference to its shader (the built-in file and the shader's path id) in what is extracted and
// baked, and each answer resolves it against the app package's player data when it is imported (player.ts), so that
// nothing baked from the set depends on the app package. Without it the material stays undrawn, as before.
import type { UnityShader } from "../unity/shader";
import type { SerializedFile } from "../unity/serialized";
import type { PPtr } from "./world";

/** a built-in shader: its file in the player data and its path id there (a string: kept in JSON records) */
export interface BuiltinShaderRef {
  file: string;
  pathId: string;
}

const BUILTIN_FILE = /(?:^|\/)(unity_builtin_extra|unity default resources)$/i;

/** The built-in shader `pptr` (of a material in `sf`) names, or null when it names none. */
export function builtinShaderRef(sf: SerializedFile, pptr: PPtr | undefined): BuiltinShaderRef | null {
  if (!pptr || pptr.fileId === 0 || pptr.pathId === 0n) return null;
  const m = BUILTIN_FILE.exec(sf.externals[pptr.fileId - 1] ?? "");
  return m ? { file: m[1]!.toLowerCase(), pathId: String(pptr.pathId) } : null;
}

/** what draws a built-in shader: parsed for the keywords `allowed` takes; null: not there */
export type BuiltinShaders = (ref: BuiltinShaderRef, allowed: (keyword: string) => boolean) => Promise<UnityShader | null>;

/** a 3D material waiting for its built-in shader (shader -1; content/shader-table.ts) */
interface SceneMaterial {
  shader: number;
  keywords: string[];
  builtinShader: BuiltinShaderRef;
}
/** a UI material waiting for its built-in shader (shader null; content/ui-material.ts) */
interface CanvasMaterial {
  shader: UnityShader | null;
  keywords: string[];
  builtinShader: BuiltinShaderRef;
}

const isRef = (v: unknown): v is BuiltinShaderRef => !!v && typeof v === "object" && typeof (v as BuiltinShaderRef).pathId === "string" && typeof (v as BuiltinShaderRef).file === "string";

/**
 * `value` with its materials' built-in shaders resolved by `shaders` (null: no app package): a 3D material gets the
 * shader appended to the nearest `shaders` list above it (its index set) or, unresolved, becomes null; a UI material
 * gets the shader itself. The parts that change are copied; `value` is left as it is.
 */
export async function resolveBuiltinShaders<T>(value: T, shaders: BuiltinShaders | null, sceneKeywords: readonly string[], canvasKeywords: readonly string[]): Promise<T> {
  const walk = async (v: unknown, list: UnityShader[] | null, depth: number): Promise<unknown> => {
    if (depth > 8 || !v || typeof v !== "object" || ArrayBuffer.isView(v) || v instanceof Map || v instanceof ArrayBuffer) return v;
    const o = v as Record<string, unknown>;
    if (isRef(o.builtinShader) && Array.isArray(o.keywords)) {
      const m = o as unknown as SceneMaterial | CanvasMaterial;
      const own = new Set(m.keywords);
      const scene = typeof m.shader === "number";
      const extra = new Set(scene ? sceneKeywords : canvasKeywords);
      const shader = shaders ? await shaders(m.builtinShader, (x) => own.has(x) || extra.has(x)) : null;
      const { builtinShader: _ref, ...rest } = o;
      void _ref;
      if (!scene) return { ...rest, shader };
      if (!shader || !list) return null;
      return { ...rest, shader: list.push(shader) - 1 };
    }
    if (Array.isArray(v)) {
      const out = [];
      for (const x of v) out.push(await walk(x, list, depth + 1));
      return out.some((x, i) => x !== v[i]) ? out : v;
    }
    // a list of shaders here: the materials below append theirs to a copy of it
    const own = Array.isArray(o.shaders) ? [...(o.shaders as UnityShader[])] : null;
    const below = own ?? list;
    let changed = false;
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(o)) {
      out[k] = k === "shaders" && own ? x : await walk(x, below, depth + 1);
      if (out[k] !== x) changed = true;
    }
    if (own && own.length !== (o.shaders as unknown[]).length) {
      out.shaders = own;
      changed = true;
    }
    return changed ? out : v;
  };
  return (await walk(value, null, 0)) as T;
}
