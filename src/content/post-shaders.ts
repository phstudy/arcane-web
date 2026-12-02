// The render pipeline's post-processing programs (worker side), found as the pipeline finds them: its renderer's
// post-processing data names the LUT builder, bloom and uber post shaders, the renderer itself its copy (blit). Their programs are kept for the keyword sets
// the post-processing turns on (three/unity-post.ts); the shaders are the content's own, drawn by the original's code.
import { parseShader, type UnityShader } from "../unity/shader";
import type { PPtr, World } from "./world";

/** the content's bundle holding the render pipeline's assets (pipeline assets, renderer, post-processing data, shaders) */
export const PIPELINE_BUNDLE = "shared_1f8a90695758300132061b3121b81ded";

export interface PostShaders {
  /** builds the colour grading lookup texture (low dynamic range grading, the pipeline assets' mode) */
  lutBuilder: UnityShader;
  /** passes: prefilter, blur across, blur down, upsample */
  bloom: UnityShader;
  /** bloom, vignette and grading in one pass to the screen */
  uber: UnityShader;
  /** the renderer's copy */
  blit: UnityShader;
  /** depth of field: passes circle of confusion, prefilter (downsample), blur (across / down, or the bokeh and its
   *  post filter), composite */
  gaussianDof: UnityShader;
  bokehDof: UnityShader;
}

/** the keywords the post-processing may turn on, per shader (other variants are not kept) */
const KEEP: Record<keyof PostShaders, ReadonlySet<string>> = {
  lutBuilder: new Set(),
  bloom: new Set(["_BLOOM_HQ"]),
  uber: new Set(["_BLOOM_LQ", "_BLOOM_HQ", "_TONEMAP_ACES", "_TONEMAP_NEUTRAL", "_DISTORTION"]),
  blit: new Set(),
  gaussianDof: new Set(["_HIGH_QUALITY_SAMPLING"]),
  bokehDof: new Set(),
};

/** The post-processing programs (the pipeline bundle must be loaded). */
export function extractPostShaders(world: World): PostShaders {
  const at = world.named(PIPELINE_BUNDLE, "forwardrenderer");
  const rendererFile = world.filesOf(at.bundle).find((f) => f.objects.has(at.pathId));
  const data = rendererFile && world.resolve(rendererFile, world.read(rendererFile, at.pathId).postProcessData as PPtr);
  if (!data) throw new Error("the pipeline's renderer: no post-processing data");
  const post = world.read(data.sf, data.pathId).shaders as Record<string, PPtr>;
  const own = world.read(rendererFile, at.pathId).shaders as Record<string, PPtr>;
  const read = (field: string, key: keyof PostShaders): UnityShader => {
    const r = post[field] ? world.resolve(data.sf, post[field]) : world.resolve(rendererFile, own[field]!);
    const keep = KEEP[key];
    const s = r ? parseShader(world.read(r.sf, r.pathId), (x) => keep.has(x)) : null;
    if (!s) throw new Error(`post-processing data: ${field} has no program`);
    return s;
  };
  return {
    lutBuilder: read("lutBuilderLdrPS", "lutBuilder"),
    bloom: read("bloomPS", "bloom"),
    uber: read("uberPostPS", "uber"),
    blit: read("blitPS", "blit"),
    gaussianDof: read("gaussianDepthOfFieldPS", "gaussianDof"),
    bokehDof: read("bokehDepthOfFieldPS", "bokehDof"),
  };
}
