// The idle motions a scene's own scripts give its objects (worker side), and which of them move each object: an
// object moves with its own motion and its parents' (outermost first). Three.js terms (mirrored on x, see
// unity/skeleton.ts); three/object-motions.ts poses them.
import { mirrorPosition, mirrorQuaternion, type Quat, type Vec3 } from "../unity/skeleton";
import type { SceneProbe } from "./arena";
import type { PPtr } from "./world";

/**
 * An idle motion of a scene object (and everything under it):
 * - bob: its height swings by ±range/2 along `axis` (its parent's up, world space), eased, a full swing every 2 / speed
 *   seconds, starting `phase` (0..1) into it;
 * - spin: it turns about the world's up axis through `pivot` at `speed` degrees a second (Unity's sense of turning);
 * - swing: its own turn about its parent's up axis is `angle` × sin(t × speed) + `offset` degrees (Unity's sense), in
 *   place of the turn it is placed with (`rest`, its local rotation); `frame` is its parent's world matrix with its own
 *   local position (column-major).
 */
export type ObjectMotion =
  | { kind: "bob"; axis: Vec3; speed: number; phase: number; range: number }
  | { kind: "spin"; pivot: Vec3; speed: number }
  | { kind: "swing"; frame: Float32Array; rest: Quat; speed: number; angle: number; offset: number };

export interface ObjectMotions {
  motions: ObjectMotion[];
  /** the motions moving the object of Transform `key`: its parents' first, then its own */
  chainOf(key: string): number[];
}

type M4 = Float64Array;
interface Xyz {
  x: number;
  y: number;
  z: number;
  w?: number;
}

const translation = (m: M4): Vec3 => mirrorPosition({ x: m[12]!, y: m[13]!, z: m[14]! });

/** S·M·S with S = diag(-1, 1, 1, 1): a Unity matrix in three.js space */
function mirrored(m: M4): Float32Array {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) out[c * 4 + r] = (r === 0 ? -1 : 1) * (c === 0 ? -1 : 1) * m[c * 4 + r]!;
  return out;
}

const IDENTITY: M4 = Float64Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

/** The motions of a probed scene's built objects (their scripts BobOnYAxis, rotateOverTime, SwingOverTime). */
export function objectMotions(probe: SceneProbe): ObjectMotions {
  const parentMatrix = (key: string): M4 | null => {
    const p = probe.parentOf.get(key);
    return p ? (probe.worldOf.get(p) ?? null) : null;
  };
  const motions: ObjectMotion[] = [];
  const motionOf = new Map<string, number[]>();
  for (const b of probe.behaviours) {
    const m = probe.worldOf.get(b.node);
    if (!m) continue;
    let motion: ObjectMotion | null = null;
    if (b.script === "BobOnYAxis") {
      const pm = parentMatrix(b.node);
      const up = pm ? { x: pm[4]!, y: pm[5]!, z: pm[6]! } : { x: 0, y: 1, z: 0 };
      motion = { kind: "bob", axis: mirrorPosition(up), speed: Number(b.obj._speedMetersPerSecond ?? 0), phase: Number(b.obj._phaseOffset ?? 0), range: Number(b.obj._movementRangeInUnits ?? 0) };
    } else if (b.script === "rotateOverTime") {
      motion = { kind: "spin", pivot: translation(m), speed: Number(b.obj._rotationSpeed ?? 0) };
    } else if (b.script === "SwingOverTime") {
      const local = localOf(probe, b);
      if (local) {
        // the parent's frame moved to the object's own place: its turn happens there
        const frame = Float64Array.from(parentMatrix(b.node) ?? IDENTITY);
        const p = local.position;
        for (let r = 0; r < 3; r++) frame[12 + r] = frame[r]! * p.x + frame[4 + r]! * p.y + frame[8 + r]! * p.z + frame[12 + r]!;
        motion = { kind: "swing", frame: mirrored(frame), rest: mirrorQuaternion(local.rotation), speed: Number(b.obj._rotationSpeed ?? 0), angle: Number(b.obj._rotationAngle ?? 0), offset: Number(b.obj._startOffset ?? 0) };
      }
    }
    if (!motion) continue;
    motions.push(motion);
    motionOf.set(b.node, [...(motionOf.get(b.node) ?? []), motions.length - 1]);
  }
  return {
    motions,
    chainOf(key: string): number[] {
      const chain: number[] = [];
      for (let k: string | undefined = key; k; k = probe.parentOf.get(k)) chain.unshift(...(motionOf.get(k) ?? []));
      return chain;
    },
  };
}

/** the local position and rotation (Unity space) of the object a behaviour is on, from its Transform */
function localOf(probe: SceneProbe, b: SceneProbe["behaviours"][number]): { position: Xyz; rotation: Required<Xyz> } | null {
  const go = probe.resolve(b.sf, b.obj.m_GameObject as PPtr);
  const first = go && (go.obj.m_Component as { component: PPtr }[] | undefined)?.[0]?.component;
  const t = go && first ? probe.resolve(go.sf, first) : null;
  return t ? { position: t.obj.m_LocalPosition as Xyz, rotation: t.obj.m_LocalRotation as Required<Xyz> } : null;
}
