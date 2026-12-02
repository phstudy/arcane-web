// Skeletons of animated models as plain node lists, in three.js space. Unity is left-handed, three.js right-handed:
// everything is mirrored on x (a position (x, y, z) becomes (-x, y, z), a rotation (x, y, z, w) becomes (x, -y, -z, w),
// a matrix M becomes S·M·S with S = diag(-1, 1, 1, 1)); scale is unchanged.
//
// Two kinds: an Animator with its transform hierarchy (bones are the prefab's Transforms) and an optimized one, whose
// bones exist only in its Avatar (`m_AvatarSkeleton` + `m_DefaultPose`, paths in `m_TOS`). Animation bindings and mesh
// bone names refer to bones by the CRC32 of their path below the Animator's GameObject.
import { crc32 } from "../content/plain";

export type Vec3 = [number, number, number];
export type Quat = [number, number, number, number];

export interface SkeletonNode {
  /** last path segment (the Animator's own node: its GameObject's name) */
  name: string;
  /** path below the Animator's GameObject ("" for the Animator's node) */
  path: string;
  /** index of the parent node, -1 for the root */
  parent: number;
  position: Vec3;
  quaternion: Quat;
  scale: Vec3;
}

interface XYZ {
  x: number;
  y: number;
  z: number;
  w?: number;
}

/** CRC-32 (IEEE) of a path's UTF-8 bytes, unsigned: Unity's hash for binding paths and bone names. */
export const pathHash = crc32;

export const mirrorPosition = (v: XYZ): Vec3 => [-v.x, v.y, v.z];
export const mirrorQuaternion = (q: XYZ): Quat => [q.x, -q.y, -q.z, q.w ?? 1];
export const plainScale = (v: XYZ): Vec3 => [v.x, v.y, v.z];

/** A Unity Matrix4x4f ({e00 … e33}, row r column c in `e<r><c>`) mirrored, as column-major numbers (three.js order). */
export function mirrorMatrix(m: Record<string, number>, out: Float32Array, at: number): void {
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      const sign = (r === 0 ? -1 : 1) * (c === 0 ? -1 : 1);
      out[at + c * 4 + r] = sign * m[`e${r}${c}`]!;
    }
  }
}

/** The bones of an optimized Animator, from its Avatar's skeleton and default pose. */
export function skeletonFromAvatar(avatar: Record<string, unknown>, rootName: string): SkeletonNode[] {
  const av = avatar.m_Avatar as Record<string, Record<string, Record<string, unknown>>>;
  const skel = av.m_AvatarSkeleton!.data as { m_Node: { m_ParentId: number }[]; m_ID: number[] };
  const pose = av.m_DefaultPose!.data as { m_X: { t: XYZ; q: XYZ; s: XYZ }[] };
  const tos = new Map(avatar.m_TOS as [number, string][]);
  if (pose.m_X.length !== skel.m_Node.length) throw new Error(`avatar ${String(avatar.m_Name)}: ${skel.m_Node.length} bones but ${pose.m_X.length} poses`);
  return skel.m_Node.map((node, i) => {
    const path = tos.get(skel.m_ID[i]!) ?? "";
    const x = pose.m_X[i]!;
    return {
      name: path ? path.slice(path.lastIndexOf("/") + 1) : rootName,
      path,
      parent: node.m_ParentId,
      position: mirrorPosition(x.t),
      quaternion: mirrorQuaternion(x.q),
      scale: plainScale(x.s),
    };
  });
}

/**
 * Bone lookup by path hash. A path also answers for its suffixes (the bindings of a clip made for a child that holds
 * the rig name their bones relative to that child); a full path wins over a suffix.
 */
export function boneIndex(paths: readonly string[]): Map<number, number> {
  const out = new Map<number, number>();
  paths.forEach((path, i) => out.set(pathHash(path), i));
  paths.forEach((path, i) => {
    const parts = path.split("/");
    for (let k = 1; k < parts.length; k++) {
      const h = pathHash(parts.slice(k).join("/"));
      if (!out.has(h)) out.set(h, i);
    }
  });
  return out;
}
