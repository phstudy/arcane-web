// The floats of a 3D object's animation clips that the stages play (besides transforms and on / off flags): a particle
// system's emission switch, the channels of its start colour (the two colours it picks between), its start speed,
// its bursts' counts and the alpha of its trails' colour over their lifetime (the two colours); a renderer's material properties (its material property bindings: a float, or a colour's or
// vector's channel); a camera's field of view and a virtual camera's lens field of view. A clip's float track names its
// target by the component's class, the binding's custom type and the attribute (the hash of the property's path, or a
// material property's name hash and channel).
import { MATERIAL_BINDING, materialProperty, materialPropertyHash } from "./anim";
import { pathHash } from "./skeleton";

export const PARTICLE_SYSTEM = 198;
const CAMERA = 20;
/** a script's field (a virtual camera's lens is one) */
const MONO_BEHAVIOUR = 114;
/** the bursts a clip can name by index (a system has a handful at most) */
const MAX_BURSTS = 8;

export type ClipFloat =
  | { kind: "emission" }
  | { kind: "startColor"; which: "min" | "max"; channel: number }
  /** the alpha of the trails' colour over their lifetime: of its lower or upper colour */
  | { kind: "trailAlpha"; which: "min" | "max" }
  /** the start speed's scalar (its constant, upper constant or curve multiplier) */
  | { kind: "startSpeed" }
  /** burst `index`'s count's scalar */
  | { kind: "burstCount"; index: number }
  /** a material property of the object's renderer by its name hash: a float (`channel` -1) or a colour's / vector's channel */
  | { kind: "material"; hash: number; channel: number }
  /** the field of view of the object's Camera */
  | { kind: "cameraFov" }
  /** the lens field of view of the object's virtual camera */
  | { kind: "lensFov" };

const PARTICLE_FLOATS = new Map<string, ClipFloat>([
  ["EmissionModule.enabled", { kind: "emission" }],
  ["InitialModule.startSpeed.scalar", { kind: "startSpeed" }],
]);
for (const which of ["min", "max"] as const)
  ["r", "g", "b", "a"].forEach((c, channel) => PARTICLE_FLOATS.set(`InitialModule.startColor.${which}Color.${c}`, { kind: "startColor", which, channel }));
for (const which of ["min", "max"] as const) PARTICLE_FLOATS.set(`TrailModule.colorOverLifetime.${which}Color.a`, { kind: "trailAlpha", which });
for (let index = 0; index < MAX_BURSTS; index++) PARTICLE_FLOATS.set(`EmissionModule.m_Bursts.Array.data[${index}].countCurve.scalar`, { kind: "burstCount", index });
const PARTICLE_BY_HASH = new Map([...PARTICLE_FLOATS].map(([path, f]) => [pathHash(path) >>> 0, f]));

const CAMERA_FOV = "field of view";
const LENS_FOV = "m_Lens.FieldOfView";

/** What a float track drives on the stage, or null when the stages do not play it. */
export function clipFloat(binding: { typeID: number; customType: number; attribute: number }): ClipFloat | null {
  if (binding.customType === MATERIAL_BINDING) return { kind: "material", ...materialProperty(binding.attribute) };
  const attribute = binding.attribute >>> 0;
  if (binding.typeID === PARTICLE_SYSTEM) return PARTICLE_BY_HASH.get(attribute) ?? null;
  if (binding.typeID === CAMERA && attribute === pathHash(CAMERA_FOV) >>> 0) return { kind: "cameraFov" };
  if (binding.typeID === MONO_BEHAVIOUR && attribute === pathHash(LENS_FOV) >>> 0) return { kind: "lensFov" };
  return null;
}

const CHANNELS: Readonly<Record<string, number>> = { r: 0, g: 1, b: 2, a: 3, x: 0, y: 1, z: 2, w: 3 };

/**
 * The same for a legacy clip's float curve, which names its target by the component's class and the property's path
 * ("EmissionModule.enabled"; a renderer's material property as "material.<name>" or "material.<name>.<channel>").
 */
export function clipFloatByName(classID: number, attribute: string): ClipFloat | null {
  const m = /^material\.([^.]+)(?:\.([rgbaxyzw]))?$/.exec(attribute);
  if (m) return { kind: "material", hash: materialPropertyHash(m[1]!), channel: m[2] ? CHANNELS[m[2]]! : -1 };
  if (classID === PARTICLE_SYSTEM) return PARTICLE_FLOATS.get(attribute) ?? null;
  if (classID === CAMERA && attribute === CAMERA_FOV) return { kind: "cameraFov" };
  if (classID === MONO_BEHAVIOUR && attribute === LENS_FOV) return { kind: "lensFov" };
  return null;
}
