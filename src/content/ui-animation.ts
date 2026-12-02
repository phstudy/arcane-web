// A view's animation components as plain data (worker side, read with its prefab): an Animator (its controller and
// clips) or a legacy Animation (its clips and the one it plays), each clip sampled 30 times a second into the values of
// the properties a view's nodes take. The 2D layer (motion/ui-animator.ts) applies:
//
//   scale.x / scale.y, position.x / position.y (the Transform's local position: a rect node moves its anchored
//   position by as much), rotation (degrees about z), active, anchoredPosition.x / .y, sizeDelta.x / .y,
//   color.r / .g / .b / .a (a graphic's colour, a label's font colour), alpha (a canvas group's).
//
// A view's 3D stage (three/view-stage.ts) plays the same legacy clips on its objects with every channel they hold:
// position.x / .y / .z, scale.x / .y / .z, quaternion.x / .y / .z / .w (the local rotation, from the clip's quaternion
// or Euler curves), active, and the floats the stages play ("float" tracks with what they drive: a particle system's
// emission switch and start colour, a renderer's material colour; unity/clip-floats.ts). Both sample a track with
// motion/clip-track.ts, so a legacy clip is read here and sampled there, in one place each.
//
// Which 2D properties: what the views' clips drive (counted over every view's clips). Other bindings (3D renderers'
// material floats, other particle modules, cameras) are left out.
import { readAnimatorClips, type ControllerData } from "./animator";
import { eulerToQuaternion, MATERIAL_BINDING, resampleClip, SAMPLE_RATE } from "../unity/anim";
import { clipFloatByName, type ClipFloat } from "../unity/clip-floats";
import { pathHash } from "../unity/skeleton";
import type { SerializedFile } from "../unity/serialized";
import type { PPtr, World } from "./world";

export type UiAnimProp =
  | "scale.x"
  | "scale.y"
  | "position.x"
  | "position.y"
  | "rotation"
  | "active"
  | "anchoredPosition.x"
  | "anchoredPosition.y"
  | "sizeDelta.x"
  | "sizeDelta.y"
  | "color.r"
  | "color.g"
  | "color.b"
  | "color.a"
  | "alpha"
  // the 3D stages' only (a 2D node has no depth and turns about z only)
  | "position.z"
  | "scale.z"
  | "quaternion.x"
  | "quaternion.y"
  | "quaternion.z"
  | "quaternion.w"
  | "float";


export interface UiClipTrack {
  /** the node's path below the animation's node ("" for that node) */
  path: string;
  prop: UiAnimProp;
  /** one value per sample time */
  values: Float32Array;
  /** a "float" track: what it drives on a stage's object */
  drive?: ClipFloat;
}

export interface UiClip {
  name: string;
  /** seconds */
  duration: number;
  loop: boolean;
  /** sample times (seconds), shared by every track */
  times: Float32Array;
  tracks: UiClipTrack[];
}

export type UiAnimation =
  | { kind: "animator"; controller: ControllerData | null; clips: UiClip[]; /** it steps on real time (the Animator's unscaled update mode), whatever the game's time scale */ unscaled: boolean }
  | { kind: "animation"; clips: UiClip[]; /** the clip it plays */ main: string; /** it plays when its object shows */ auto: boolean; /** its wrap mode (0 default: once, 2 loop) */ wrap: number };

type Rec = Record<string, unknown>;

/** float properties by class and attribute name */
const FLOAT_PROPS: Readonly<Record<string, UiAnimProp>> = {
  "1:m_IsActive": "active",
  "224:m_AnchoredPosition.x": "anchoredPosition.x",
  "224:m_AnchoredPosition.y": "anchoredPosition.y",
  "224:m_SizeDelta.x": "sizeDelta.x",
  "224:m_SizeDelta.y": "sizeDelta.y",
  "225:m_Alpha": "alpha",
  "114:m_Color.r": "color.r",
  "114:m_Color.g": "color.g",
  "114:m_Color.b": "color.b",
  "114:m_Color.a": "color.a",
  "114:m_fontColor.r": "color.r",
  "114:m_fontColor.g": "color.g",
  "114:m_fontColor.b": "color.b",
  "114:m_fontColor.a": "color.a",
};
/** the same by attribute hash (an Animator's clip names its attributes by their hash) */
const FLOAT_BY_HASH = new Map(Object.entries(FLOAT_PROPS).map(([k, v]) => {
  const [cls, name] = k.split(":") as [string, string];
  return [`${cls}:${pathHash(name)}`, v] as const;
}));

const sampleTimes = (duration: number): Float32Array => {
  const steps = Math.max(1, Math.ceil(duration * SAMPLE_RATE - 1e-6));
  return Float32Array.from({ length: steps + 1 }, (_, i) => (i === steps ? Math.max(duration, 1 / SAMPLE_RATE) : i / SAMPLE_RATE));
};

/** a keyed curve (Hermite between keys, held outside them) at `t` */
function hermite(keys: { time: number; value: number; inSlope: number; outSlope: number }[], t: number): number {
  if (!keys.length) return 0;
  if (t <= keys[0]!.time) return keys[0]!.value;
  for (let i = 0; i < keys.length - 1; i++) {
    const a = keys[i]!;
    const b = keys[i + 1]!;
    if (t > b.time) continue;
    const dt = b.time - a.time;
    if (dt <= 0) return b.value;
    // a step key (infinite slope) holds its value
    if (!Number.isFinite(a.outSlope) || !Number.isFinite(b.inSlope)) return a.value;
    const s = (t - a.time) / dt;
    const s2 = s * s;
    const s3 = s2 * s;
    return (2 * s3 - 3 * s2 + 1) * a.value + (s3 - 2 * s2 + s) * a.outSlope * dt + (-2 * s3 + 3 * s2) * b.value + (s3 - s2) * b.inSlope * dt;
  }
  return keys[keys.length - 1]!.value;
}

type Key = { time: number; value: number; inSlope: number; outSlope: number };
type VKey = { time: number; value: Rec; inSlope: Rec; outSlope: Rec };

/** Unity's rotation orders (RotationOrder): the axes in the order they turn */
const ORDERS = ["xyz", "xzy", "yzx", "yxz", "zxy", "zyx"] as const;

/** Euler angles (degrees) turned in `order` (0..5; 4, z then x then y, is Unity's default) as a quaternion [x, y, z, w] */
function eulerQuaternion(e: { x: number; y: number; z: number }, order: number): [number, number, number, number] {
  if (order === 4 || !ORDERS[order]) return eulerToQuaternion(e.x, e.y, e.z);
  let q: [number, number, number, number] = [0, 0, 0, 1];
  for (const axis of ORDERS[order] as unknown as ("x" | "y" | "z")[]) {
    const h = (e[axis] * Math.PI) / 360;
    const r: [number, number, number, number] = [axis === "x" ? Math.sin(h) : 0, axis === "y" ? Math.sin(h) : 0, axis === "z" ? Math.sin(h) : 0, Math.cos(h)];
    // the next axis turns after: r × q
    q = [r[3] * q[0] + r[0] * q[3] + r[1] * q[2] - r[2] * q[1], r[3] * q[1] - r[0] * q[2] + r[1] * q[3] + r[2] * q[0], r[3] * q[2] + r[0] * q[1] - r[1] * q[0] + r[2] * q[3], r[3] * q[3] - r[0] * q[0] - r[1] * q[1] - r[2] * q[2]];
  }
  return q;
}

/**
 * A legacy clip sampled into tracks: every curve it holds. Position and scale give their three axes; a rotation (its
 * quaternion curves, each channel keyed and the result normalized, or its Euler curves turned in their rotation order)
 * gives the quaternion's four channels (neighbouring samples kept in one hemisphere) and its turn about z in degrees
 * (unwound, for the 2D layer); a float curve gives a 2D property, a float a stage plays, or nothing.
 */
export function legacyClip(clip: Rec): UiClip {
  const name = String(clip.m_Name ?? "");
  const curves = (k: string) => (clip[k] as Rec[] | undefined) ?? [];
  const keysOf = (c: Rec) => (((c.curve as Rec | undefined)?.m_Curve as VKey[] | undefined) ?? []);
  let end = 0;
  for (const k of ["m_RotationCurves", "m_EulerCurves", "m_PositionCurves", "m_ScaleCurves", "m_FloatCurves"]) for (const c of curves(k)) for (const key of keysOf(c)) end = Math.max(end, key.time);
  const times = sampleTimes(end);
  const tracks: UiClipTrack[] = [];
  const channel = (keys: VKey[], c: string): Key[] => keys.map((k) => ({ time: k.time, value: Number(k.value[c] ?? 0), inSlope: Number(k.inSlope[c] ?? 0), outSlope: Number(k.outSlope[c] ?? 0) }));
  const sampled = (keys: Key[]) => Float32Array.from(times, (t) => hermite(keys, t));
  const vector = (k: string, prop: "position" | "scale") => {
    for (const c of curves(k)) {
      const keys = keysOf(c);
      for (const ch of ["x", "y", "z"]) tracks.push({ path: String(c.path ?? ""), prop: `${prop}.${ch}` as UiAnimProp, values: sampled(channel(keys, ch)) });
    }
  };
  vector("m_PositionCurves", "position");
  vector("m_ScaleCurves", "scale");
  const rotation = (path: string, at: (t: number) => [number, number, number, number]) => {
    const q = [0, 1, 2, 3].map(() => new Float32Array(times.length));
    const z = new Float32Array(times.length);
    times.forEach((t, i) => {
      let v = at(t);
      const len = Math.hypot(...v) || 1;
      v = v.map((x) => x / len) as typeof v;
      // the short way between neighbouring samples
      if (i > 0 && v[0] * q[0]![i - 1]! + v[1] * q[1]![i - 1]! + v[2] * q[2]![i - 1]! + v[3] * q[3]![i - 1]! < 0) v = v.map((x) => -x) as typeof v;
      v.forEach((x, k) => (q[k]![i] = x));
      // the turn about z, unwound so neighbouring samples differ by less than half a turn
      let deg = (2 * Math.atan2(v[2], v[3]) * 180) / Math.PI;
      if (i > 0) deg += 360 * Math.round((z[i - 1]! - deg) / 360);
      z[i] = deg;
    });
    ["x", "y", "z", "w"].forEach((ch, k) => tracks.push({ path, prop: `quaternion.${ch}` as UiAnimProp, values: q[k]! }));
    tracks.push({ path, prop: "rotation", values: z });
  };
  for (const c of curves("m_RotationCurves")) {
    const keys = keysOf(c);
    const ch = ["x", "y", "z", "w"].map((a) => channel(keys, a));
    rotation(String(c.path ?? ""), (t) => ch.map((k) => hermite(k, t)) as [number, number, number, number]);
  }
  for (const c of curves("m_EulerCurves")) {
    const keys = keysOf(c);
    const [x, y, zc] = ["x", "y", "z"].map((a) => channel(keys, a)) as [Key[], Key[], Key[]];
    const order = Number((c.curve as Rec | undefined)?.m_RotationOrder ?? 4);
    const path = String(c.path ?? "");
    rotation(path, (t) => eulerQuaternion({ x: hermite(x, t), y: hermite(y, t), z: hermite(zc, t) }, order));
    // the 2D layer takes the Euler z as keyed (a spin past half a turn keeps its direction)
    tracks[tracks.length - 1] = { path, prop: "rotation", values: sampled(zc) };
  }
  for (const c of curves("m_FloatCurves")) {
    const path = String(c.path ?? "");
    const keys = (((c.curve as Rec | undefined)?.m_Curve as Key[] | undefined) ?? []);
    const prop = FLOAT_PROPS[`${Number(c.classID)}:${String(c.attribute)}`];
    if (prop) tracks.push({ path, prop, values: prop === "active" ? Float32Array.from(times, (t) => (hermite(keys, t) > 0.5 ? 1 : 0)) : sampled(keys) });
    const drive = clipFloatByName(Number(c.classID), String(c.attribute));
    if (drive) tracks.push({ path, prop: "float", values: sampled(keys), drive });
  }
  const settings = clip.m_AnimationClipSettings as Rec | undefined;
  return { name, duration: end, loop: Boolean(settings?.m_LoopTime), times, tracks };
}

/** An Animator clip (resampled, its bindings by hash) as UI tracks, `paths` the nodes below the Animator by index. */
function mecanimClip(clip: Rec, paths: readonly string[], index: ReadonlyMap<number, number>): UiClip {
  const data = resampleClip(clip, (h) => index.get(h), { gameObjectOf: (h) => index.get(h), floats: true });
  const tracks: UiClipTrack[] = [];
  const n = data.times.length;
  for (const t of data.tracks) {
    const path = paths[t.node] ?? "";
    const pick = (size: number, k: number, sign = 1) => Float32Array.from({ length: n }, (_, i) => sign * t.values[i * size + k]!);
    if (t.property === "scale") tracks.push({ path, prop: "scale.x", values: pick(3, 0) }, { path, prop: "scale.y", values: pick(3, 1) });
    // positions come mirrored on x (the 3D scenes' convention): undone for the canvas
    else if (t.property === "position") tracks.push({ path, prop: "position.x", values: pick(3, 0, -1) }, { path, prop: "position.y", values: pick(3, 1) });
    else if (t.property === "quaternion")
      // mirrored (x, -y, -z, w): the turn about z of the original quaternion, in degrees
      tracks.push({ path, prop: "rotation", values: Float32Array.from({ length: n }, (_, i) => (2 * Math.atan2(-t.values[i * 4 + 2]!, t.values[i * 4 + 3]!) * 180) / Math.PI) });
    else if (t.property === "active") tracks.push({ path, prop: "active", values: t.values });
    else if (t.property === "float" && t.binding && t.binding.customType !== MATERIAL_BINDING) {
      const prop = FLOAT_BY_HASH.get(`${t.binding.typeID}:${t.binding.attribute >>> 0}`);
      if (prop) tracks.push({ path, prop, values: t.values });
    }
  }
  return { name: data.name, duration: data.duration, loop: data.loop, times: data.times, tracks };
}

/** the paths of a Transform's subtree ("" for itself), in walk order */
function subtreePaths(world: World, sf: SerializedFile, transform: PPtr): string[] {
  const out: string[] = [];
  const walk = (tsf: SerializedFile, pptr: PPtr, path: string, depth: number) => {
    const r = world.resolve(tsf, pptr);
    if (!r || depth > 32) return;
    out.push(path);
    const t = world.read(r.sf, r.pathId);
    for (const c of (t.m_Children as PPtr[] | undefined) ?? []) {
      const cr = world.resolve(r.sf, c);
      const go = cr ? world.resolve(cr.sf, world.read(cr.sf, cr.pathId).m_GameObject as PPtr) : null;
      const name = go ? String(world.read(go.sf, go.pathId).m_Name ?? "") : "";
      walk(r.sf, c, path ? `${path}/${name}` : name, depth + 1);
    }
  };
  walk(sf, transform, "", 0);
  return out;
}

/** An Animator component (on a GameObject whose first component is its Transform) as UI animation data. */
export function readUiAnimator(world: World, at: { sf: SerializedFile; pathId: bigint; obj: Rec }): UiAnimation | null {
  const go = world.resolve(at.sf, at.obj.m_GameObject as PPtr);
  if (!go) return null;
  const first = (world.read(go.sf, go.pathId).m_Component as { component: PPtr }[])[0]?.component;
  if (!first) return null;
  const paths = subtreePaths(world, go.sf, first);
  const index = new Map(paths.map((p, i) => [pathHash(p), i] as const));
  const out = readAnimatorClips(world, at, (clip) => mecanimClip(clip, paths, index));
  // update modes: 0 normal, 1 with the physics, 2 unscaled time
  return { kind: "animator", controller: out.controller ?? null, clips: out.clips, unscaled: Number(at.obj.m_UpdateMode ?? 0) === 2 };
}

/** A legacy Animation component as UI animation data. */
export function readUiAnimation(world: World, at: { sf: SerializedFile; obj: Rec }): UiAnimation | null {
  const clips: UiClip[] = [];
  for (const pptr of (at.obj.m_Animations as PPtr[] | undefined) ?? []) {
    const r = pptr.pathId !== 0n ? world.resolve(at.sf, pptr) : null;
    if (r) clips.push(legacyClip(world.read(r.sf, r.pathId)));
  }
  const mainRef = at.obj.m_Animation as PPtr | undefined;
  const main = mainRef && mainRef.pathId !== 0n ? world.resolve(at.sf, mainRef) : null;
  const mainName = main ? String(world.read(main.sf, main.pathId).m_Name ?? "") : (clips[0]?.name ?? "");
  if (main && !clips.some((c) => c.name === mainName)) clips.push(legacyClip(world.read(main.sf, main.pathId)));
  return { kind: "animation", clips, main: mainName, auto: Boolean(at.obj.m_PlayAutomatically), wrap: Number(at.obj.m_WrapMode ?? 0) };
}
