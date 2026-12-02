// AnimationClips of Animators (Mecanim "generic" clips) resampled at a fixed rate into per-bone tracks, in three.js
// space (see skeleton.ts). A clip's float curves come in three kinds, numbered one after the other: streamed (cubic
// segments, keyed by frames), dense (samples at a fixed rate) and constant. `m_ClipBindingConstant.genericBindings`
// says what the curves drive, in order: a Transform position, scale or euler rotation takes 3 curves, a quaternion
// 4, anything else 1, a PPtr curve (an object reference swapped: a renderer's material, a sprite) too: its values are
// indexes into the clip's pptrCurveMapping. Asked for (`materialOf`), a renderer's material reference curve becomes a
// "material" track of the renderer's GameObject: per sample the material the slot shows (the caller's index of the
// mapped material); other PPtr curves are skipped.
//
// Besides Transforms, clips switch objects on and off: a GameObject's active flag and a renderer's enabled flag (props
// and costume parts that appear for one move). Those become on / off tracks of the GameObject. Asked for, every other
// float a clip drives becomes a "float" track of its GameObject with what it drives: a material property's channel
// (materialProperty), a particle system's module value or switch, a camera's or a script's field (the attribute is the
// CRC-32 of the property path, e.g. "EmissionModule.enabled", "field of view", a script field's name).
import { mirrorPosition, mirrorQuaternion, pathHash, type Quat } from "./skeleton";
import type { ClipFloat } from "./clip-floats";

export const SAMPLE_RATE = 30;

/** a Transform's position, rotation or scale; a GameObject's active flag, or its renderer's enabled flag; any other
 *  float; a renderer's material in one of its slots */
export type TrackProperty = "position" | "quaternion" | "scale" | "active" | "enabled" | "float" | "material";

export interface TrackData {
  /** index of the node the track drives (see the caller's node lookup) */
  node: number;
  property: TrackProperty;
  /** 3 or 4 numbers per sample time; 1 (on: 1, off: 0) for the flags; 1 for a float; 1 for a material (the caller's
   *  index of the material, -1: one it does not know) */
  values: Float32Array;
  /** a material track's slot in the renderer's material list */
  slot?: number;
  /** a float track's target: the component's class id, the binding's custom type (MATERIAL_BINDING: a material
   *  property) and attribute, and for a script's field its script's path id */
  binding?: { typeID: number; customType: number; attribute: number; script?: string };
  /** a float track the 3D stages play: what it drives (unity/clip-floats.ts) */
  drive?: ClipFloat;
}

export interface ClipData {
  name: string;
  /** seconds */
  duration: number;
  loop: boolean;
  /** sample times in seconds, shared by every track */
  times: Float32Array;
  tracks: TrackData[];
}

export interface Binding {
  path: number;
  attribute: number;
  typeID: number;
  isPPtrCurve: number;
  customType?: number;
  script?: { pathId?: bigint };
}

/** the custom binding type of a renderer's material property */
export const MATERIAL_BINDING = 22;
/** the custom binding type of a renderer's own fields (a PPtr curve of it swaps a material: its attribute is the slot) */
export const RENDERER_BINDING = 21;

/** A material property binding's attribute: the property's name hash (materialPropertyHash) and which channel of a
 *  colour or vector it drives (0..3: r / x … a / w), or -1 for a float. Its top four bits say which: 0..3 a vector's
 *  x..w (a texture's scale and offset, _ST), 4..7 a colour's r..a, 8 a float (as the content's clips carry them). */
export function materialProperty(attribute: number): { hash: number; channel: number } {
  const kind = attribute >>> 28;
  return { hash: attribute & 0x0fffffff, channel: kind < 4 ? kind : kind < 8 ? kind - 4 : -1 };
}

/** the name hash a material property binding carries for property `name` (e.g. "_TintColor") */
export { materialPropertyHash } from "../content/plain";

/** A curve's value at a time (seconds since the clip's start time). */
export type Curve = (t: number) => number;

const TRANSFORM = 4;
const GAME_OBJECT = 1;
/** Renderer (the binding of any renderer's properties), MeshRenderer, SkinnedMeshRenderer: what a unit draws */
const RENDERERS = new Set([25, 23, 137]);
/** a binding's attribute for a non-Transform property is the CRC-32 of its name */
const ACTIVE = pathHash("m_IsActive");
const ENABLED = pathHash("m_Enabled");
/** an animated flag is on for any value but zero */
const isOn = (v: number) => Math.abs(v) > 1e-3;
const enum Attr {
  Position = 1,
  Rotation = 2,
  Scale = 3,
  Euler = 4,
}

interface StreamedKey {
  time: number;
  coeff: [number, number, number, number];
}

/** Streamed clip words: frames of (time f32, key count u32, keys of (curve index i32, 4 coefficients f32)). */
export function streamedCurves(words: readonly number[]): Map<number, Curve> {
  const bytes = new Uint8Array(Uint32Array.from(words).buffer);
  const view = new DataView(bytes.buffer);
  const keys = new Map<number, StreamedKey[]>();
  let at = 0;
  while (at + 8 <= bytes.length) {
    const time = view.getFloat32(at, true);
    const count = view.getUint32(at + 4, true);
    at += 8;
    if (at + count * 20 > bytes.length) throw new Error(`streamed clip: frame at ${time} lists ${count} keys beyond its data`);
    for (let k = 0; k < count; k++) {
      const index = view.getInt32(at, true);
      const coeff: StreamedKey["coeff"] = [view.getFloat32(at + 4, true), view.getFloat32(at + 8, true), view.getFloat32(at + 12, true), view.getFloat32(at + 16, true)];
      at += 20;
      let list = keys.get(index);
      if (!list) keys.set(index, (list = []));
      list.push({ time, coeff });
    }
  }
  const out = new Map<number, Curve>();
  for (const [index, list] of keys) {
    list.sort((a, b) => a.time - b.time);
    out.set(index, (t) => {
      // the last key at or before t; its cubic runs until the next key (the first and last frames sit at ±infinity)
      let lo = 0;
      let hi = list.length - 1;
      if (t < list[0]!.time) return list[0]!.coeff[3];
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (list[mid]!.time <= t) lo = mid;
        else hi = mid - 1;
      }
      const key = list[lo]!;
      if (!Number.isFinite(key.time)) return key.coeff[3];
      const d = t - key.time;
      const [a, b, c, v] = key.coeff;
      return ((a * d + b) * d + c) * d + v;
    });
  }
  return out;
}

/** Every float curve of a clip by its index (streamed, then dense, then constant). */
export function clipCurves(clip: Record<string, unknown>): Map<number, Curve> {
  const muscle = clip.m_MuscleClip as Record<string, unknown>;
  const data = (muscle.m_Clip as { data: Record<string, unknown> }).data;
  const streamed = data.m_StreamedClip as { data: number[]; curveCount: number };
  const dense = data.m_DenseClip as { m_FrameCount: number; m_CurveCount: number; m_SampleRate: number; m_BeginTime: number; m_SampleArray: number[] };
  const constant = (data.m_ConstantClip as { data: number[] }).data;
  const start = muscle.m_StartTime as number;
  const curves = new Map<number, Curve>();
  for (const [i, c] of streamedCurves(streamed.data)) if (i < streamed.curveCount) curves.set(i, (t) => c(t + start));
  const frames = dense.m_FrameCount;
  const stride = dense.m_CurveCount;
  if (frames * stride > dense.m_SampleArray.length) throw new Error(`clip ${String(clip.m_Name)}: dense samples missing`);
  for (let k = 0; k < stride; k++) {
    curves.set(streamed.curveCount + k, (t) => {
      const f = Math.min(Math.max((t + start - dense.m_BeginTime) * dense.m_SampleRate, 0), frames - 1);
      const f0 = Math.floor(f);
      const f1 = Math.min(f0 + 1, frames - 1);
      const a = dense.m_SampleArray[f0 * stride + k]!;
      return a + (dense.m_SampleArray[f1 * stride + k]! - a) * (f - f0);
    });
  }
  constant.forEach((v, k) => curves.set(streamed.curveCount + stride + k, () => v));
  return curves;
}

/** Each binding with its first curve index and curve count (a PPtr binding takes one curve; left out unless `pptr`). */
export function bindingCurves(clip: Record<string, unknown>, pptr = false): { binding: Binding; first: number; count: number }[] {
  const bindings = (clip.m_ClipBindingConstant as { genericBindings: Binding[] }).genericBindings;
  const out: { binding: Binding; first: number; count: number }[] = [];
  let index = 0;
  for (const b of bindings) {
    const count = b.isPPtrCurve ? 1 : b.typeID === TRANSFORM ? (b.attribute === Attr.Rotation ? 4 : 3) : 1;
    if (!b.isPPtrCurve || pptr) out.push({ binding: b, first: index, count });
    index += count;
  }
  return out;
}

/** Euler angles in degrees, applied Z then X then Y (Unity's order), as a quaternion (Unity space). */
export function eulerToQuaternion(x: number, y: number, z: number): Quat {
  const r = Math.PI / 360;
  const [cx, sx, cy, sy, cz, sz] = [Math.cos(x * r), Math.sin(x * r), Math.cos(y * r), Math.sin(y * r), Math.cos(z * r), Math.sin(z * r)];
  return [cy * sx * cz + sy * cx * sz, sy * cx * cz - cy * sx * sz, cy * cx * sz - sy * sx * cz, cy * cx * cz + sy * sx * sz];
}

export interface ResampleOptions {
  /** samples per second (SAMPLE_RATE) */
  rate?: number;
  /** the node of a GameObject by its path hash, for on / off curves (none: those are skipped) */
  gameObjectOf?: (pathHash: number) => number | undefined;
  /** also keep every other float a clip drives as "float" tracks of its GameObject (gameObjectOf) */
  floats?: boolean;
  /**
   * also keep a renderer's material reference curves as "material" tracks of its GameObject (gameObjectOf): the
   * caller's index of the material at entry `mapping` of the clip's pptrCurveMapping (undefined: unknown, -1)
   */
  materialOf?: (mapping: number) => number | undefined;
}

/** What a binding drives, or null when the caller does not use it (`floats`: any other float is kept). */
function target(b: Binding, floats: boolean, materials: boolean): TrackProperty | null {
  if (b.isPPtrCurve) return materials && RENDERERS.has(b.typeID) && (b.customType ?? 0) === RENDERER_BINDING ? "material" : null;
  if (b.typeID === TRANSFORM) return b.attribute === Attr.Position ? "position" : b.attribute === Attr.Scale ? "scale" : b.attribute === Attr.Rotation || b.attribute === Attr.Euler ? "quaternion" : null;
  if (b.typeID === GAME_OBJECT && b.attribute === ACTIVE) return "active";
  if (RENDERERS.has(b.typeID) && b.attribute === ENABLED && (b.customType ?? 0) !== MATERIAL_BINDING) return "enabled";
  return floats ? "float" : null;
}

/**
 * A clip resampled at `rate` per second, from its start to its stop time inclusive. Transform bindings whose path
 * `nodeOf` does not know, on / off bindings of GameObjects `gameObjectOf` does not know, and bindings of other
 * properties are left out (counted in `skipped`).
 */
export function resampleClip(clip: Record<string, unknown>, nodeOf: (pathHash: number) => number | undefined, options: ResampleOptions = {}): ClipData & { skipped: number } {
  const rate = options.rate ?? SAMPLE_RATE;
  const muscle = clip.m_MuscleClip as Record<string, unknown>;
  const duration = Math.max(0, (muscle.m_StopTime as number) - (muscle.m_StartTime as number));
  const steps = Math.max(1, Math.ceil(duration * rate - 1e-6));
  const times = new Float32Array(steps + 1);
  for (let i = 0; i <= steps; i++) times[i] = i === steps ? Math.max(duration, 1 / rate) : i / rate;
  const curves = clipCurves(clip);
  const tracks: TrackData[] = [];
  let skipped = 0;
  const materialOf = options.materialOf;
  for (const { binding: b, first, count } of bindingCurves(clip, true)) {
    const property = target(b, options.floats ?? false, !!materialOf);
    const flag = property === "active" || property === "enabled" || property === "float" || property === "material";
    const node = property === null ? undefined : flag ? options.gameObjectOf?.(b.path) : nodeOf(b.path);
    const comps = Array.from({ length: count }, (_, k) => curves.get(first + k));
    if (property === null || node === undefined || comps.some((c) => !c)) {
      skipped++;
      continue;
    }
    if (property === "material") {
      // a reference curve steps: its value is an entry of the mapping
      tracks.push({ node, property, slot: b.attribute, values: Float32Array.from(times, (t) => materialOf!(Math.round(comps[0]!(t))) ?? -1) });
      continue;
    }
    if (property === "float") {
      const script = b.script?.pathId;
      const binding = { typeID: b.typeID, customType: b.customType ?? 0, attribute: b.attribute, ...(script ? { script: String(script) } : {}) };
      tracks.push({ node, property, values: Float32Array.from(times, (t) => comps[0]!(t)), binding });
      continue;
    }
    if (flag) {
      tracks.push({ node, property, values: Float32Array.from(times, (t) => (isOn(comps[0]!(t)) ? 1 : 0)) });
      continue;
    }
    const sample = (i: number) => comps.map((c) => c!(times[i]!));
    const rotation = b.attribute === Attr.Rotation || b.attribute === Attr.Euler;
    const size = rotation ? 4 : 3;
    const values = new Float32Array(times.length * size);
    for (let i = 0; i < times.length; i++) {
      const v = sample(i);
      let out: number[];
      if (b.attribute === Attr.Position) out = mirrorPosition({ x: v[0]!, y: v[1]!, z: v[2]! });
      else if (b.attribute === Attr.Scale) out = v;
      else {
        const q = b.attribute === Attr.Euler ? eulerToQuaternion(v[0]!, v[1]!, v[2]!) : (v as Quat);
        out = mirrorQuaternion({ x: q[0], y: q[1], z: q[2], w: q[3] });
        const len = Math.hypot(...out) || 1;
        out = out.map((x) => x / len);
        if (i > 0) {
          // keep neighbouring samples in one hemisphere, so interpolation takes the short way
          let dot = 0;
          for (let k = 0; k < 4; k++) dot += out[k]! * values[(i - 1) * 4 + k]!;
          if (dot < 0) out = out.map((x) => -x);
        }
      }
      values.set(out, i * size);
    }
    tracks.push({ node, property, values });
  }
  return { name: String(clip.m_Name), duration, loop: Boolean(muscle.m_LoopTime), times, tracks, skipped };
}
