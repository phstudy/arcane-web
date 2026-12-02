/**
 * The keywords the pipeline turns on for the original's programs (fog by RenderSettings' mode, lightmaps, the
 * additional lights drawn per pixel, the main light's shadows in one cascade, subtractive mixed lighting, directional
 * lightmaps): programs for
 * other sets are not kept.
 */
export const SCENE_KEYWORDS: ReadonlySet<string> = new Set(["FOG_LINEAR", "FOG_EXP", "FOG_EXP2", "LIGHTMAP_ON", "_ADDITIONAL_LIGHTS", "_MAIN_LIGHT_SHADOWS", "_MIXED_LIGHTING_SUBTRACTIVE", "LIGHTMAP_SHADOW_MIXING", "DIRLIGHTMAP_COMBINED"]);
