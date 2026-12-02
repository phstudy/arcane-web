// The texture block formats this browser's GPU samples (WebGL 2 extensions): the asset worker keeps a 3D texture's
// stored blocks for them and decodes the others (content/gpu-textures.ts). ETC1 data is a subset of ETC2 RGB8, so it
// goes through the ETC extension where there is one; a GPU with the ETC1 extension alone samples ETC1 in the 2D layer
// (its own upload), while three.js uploads ETC1 only through the ETC extension, so its scenes get those decoded.
import type { BlockFormat } from "../../content/gpu-textures";

/** the block formats sampled where: the 3D scenes (three.js) and the 2D layer (ui/gl/renderer.ts) */
export interface GpuFormats {
  scene: BlockFormat[];
  ui: BlockFormat[];
}

let probed: GpuFormats | undefined;

/** The block formats a WebGL 2 context's extensions give, for the scenes and for the 2D layer. */
export function formatsOf(has: (extension: string) => boolean, astcLdr: boolean): GpuFormats {
  const out: GpuFormats = { scene: [], ui: [] };
  if (has("WEBGL_compressed_texture_etc")) for (const f of [out.scene, out.ui]) f.push("etc1", "etc2-rgba8");
  else if (has("WEBGL_compressed_texture_etc1")) out.ui.push("etc1");
  if (astcLdr) for (const f of [out.scene, out.ui]) f.push("astc-4x4");
  return out;
}

/** The block formats a WebGL 2 context here samples (probed once; none where WebGL 2 is missing). */
export function gpuFormats(): GpuFormats {
  if (probed) return probed;
  let gl: WebGL2RenderingContext | null = null;
  try {
    gl = new OffscreenCanvas(1, 1).getContext("webgl2");
  } catch {
    gl = null;
  }
  if (!gl) return (probed = { scene: [], ui: [] });
  probed = formatsOf((e) => gl.getExtension(e) !== null, !!gl.getExtension("WEBGL_compressed_texture_astc")?.getSupportedProfiles().includes("ldr"));
  gl.getExtension("WEBGL_lose_context")?.loseContext();
  return probed;
}
