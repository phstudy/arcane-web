// A scene's post-processing (worker side): its global Volume's profile, the effects the cameras that film the scene run
// over their picture (content/post-stack.ts, three/unity-post.ts), and a profile read as the settings it overrides.
import type { SerializedFile } from "../unity/serialized";
import type { PPtr, World } from "./world";
import { postFromStack, type PostOverrides, type PostVolume } from "./post-stack";

export type { CurveName, DepthOfField, PostOverrides, PostVolume, TextureCurve } from "./post-stack";

const MONO_BEHAVIOUR = 114;

/** A volume profile (`ref`, read in `sf`) as the settings it overrides, by its active effects; null when not loaded. */
export function profileOverrides(world: World, sf: SerializedFile, ref: PPtr | undefined): PostOverrides | null {
  const profile = ref && ref.pathId !== 0n ? world.resolve(sf, ref) : null;
  if (!profile) return null;
  const out: PostOverrides = {};
  for (const c of (world.read(profile.sf, profile.pathId).components as PPtr[] | undefined) ?? []) {
    const r = world.resolve(profile.sf, c);
    if (!r || r.sf.objects.get(r.pathId)?.classId !== MONO_BEHAVIOUR) continue;
    const obj = world.read(r.sf, r.pathId);
    const name = world.scriptName(r.sf, obj);
    if (!name || !obj.active) continue;
    const params: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      const p = v as { m_OverrideState?: number | boolean; m_Value?: unknown } | null;
      if (p && typeof p === "object" && "m_OverrideState" in p && p.m_OverrideState) params[k] = p.m_Value;
    }
    out[name] = params;
  }
  return out;
}

/**
 * The post-processing of the global Volume with the highest priority among `volumes` (enabled Volume components of
 * active objects, each with the file it was read in); null when none is global or its profile is not loaded.
 */
export function readPostVolume(world: World, volumes: readonly { sf: SerializedFile; obj: Record<string, unknown> }[]): PostVolume | null {
  const global = volumes.filter((v) => v.obj.isGlobal && Number(v.obj.weight ?? 1) > 0).sort((a, b) => Number(b.obj.priority ?? 0) - Number(a.obj.priority ?? 0))[0];
  const overrides = global ? profileOverrides(world, global.sf, global.obj.sharedProfile as PPtr | undefined) : null;
  return overrides ? postFromStack([{ overrides, weight: 1 }]) : null;
}
