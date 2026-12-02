// A club war map's scene (the war definition's mapScene, e.g. env_club_war_1v1) as plain data for the main thread
// (worker side): its arena (the bases, the ground and the sky), where each base stands (the scene's nodes are named by
// their node ids), the camera that looks down on the map, and how far past the bases the camera may pan.
//
// Everything is in three.js terms (mirrored on x, see unity/skeleton.ts).
import { mirrorPosition, mirrorQuaternion, type Quat, type Vec3 } from "../unity/skeleton";
import { arenaTransferables, probeScene, quatOf, type ArenaData } from "./arena";
import type { PPtr, World } from "./world";

export interface ClubWarSceneData {
  arena: ArenaData;
  /** each base's position by its node id */
  nodes: Record<string, Vec3>;
  camera: { position: Vec3; quaternion: Quat; fov: number; near: number; far: number };
  /** added to the bases' box (Unity space: min, max) for the range the camera pans over */
  extent: { min: Vec3; max: Vec3 };
  /**
   * each base's team tint: the material property set on its tintable renderers (each found by its GameObject's name and
   * where it stands) to the colour of the team holding the base (teams 1, 2, 3; none: white)
   */
  tints: BaseTint[];
}

export interface BaseTint {
  node: string;
  property: string;
  colors: [Rgba, Rgba, Rgba];
  renderers: { name: string; position: Vec3 }[];
}

type Rgba = [number, number, number, number];
const rgba = (c: { r?: number; g?: number; b?: number; a?: number } | undefined): Rgba => [c?.r ?? 1, c?.g ?? 1, c?.b ?? 1, c?.a ?? 1];

interface Xyz {
  x: number;
  y: number;
  z: number;
  w?: number;
}


type Xyzw = { r?: number; g?: number; b?: number; a?: number };
const v = (p: Xyz | undefined): Vec3 => [p?.x ?? 0, p?.y ?? 0, p?.z ?? 0];

/** The club war scene of `bundle` (loaded with its dependencies). Throws when it has no club war scene. */
export function extractClubWarScene(world: World, bundle: string): ClubWarSceneData {
  const probe = probeScene(world, bundle);
  const scene = probe.behaviour("ClubWarScene");
  if (!scene) throw new Error(`${bundle}: no club war scene`);
  const f = scene.obj;
  const nodes: Record<string, Vec3> = {};
  const tints: BaseTint[] = [];
  const root = probe.resolve(scene.sf, f._nodesRoot as PPtr);
  for (const child of (root?.obj.m_Children as PPtr[] | undefined) ?? []) {
    const t = probe.resolve(root!.sf, child);
    const go = t && probe.resolve(t.sf, t.obj.m_GameObject as PPtr);
    const m = t && probe.matrixOf(root!.sf, child);
    if (!go || !m) continue;
    const id = String(go.obj.m_Name);
    nodes[id] = mirrorPosition({ x: m[12]!, y: m[13]!, z: m[14]! });
    // the base's scene node behaviour: the renderers its team tints
    for (const c of (go.obj.m_Component as { component: PPtr }[] | undefined) ?? []) {
      const comp = probe.resolve(go.sf, c.component);
      const n = comp?.obj;
      if (!comp || typeof n?._tintPropertyName !== "string") continue;
      const renderers = ((n._tintableRenderers as PPtr[] | undefined) ?? []).flatMap((r) => {
        const rm = probe.placementOf(comp.sf, r);
        const ro = probe.resolve(comp.sf, r);
        const rgo = ro && probe.resolve(ro.sf, ro.obj.m_GameObject as PPtr);
        return rm && rgo ? [{ name: String(rgo.obj.m_Name), position: mirrorPosition({ x: rm[12]!, y: rm[13]!, z: rm[14]! }) }] : [];
      });
      tints.push({ node: id, property: n._tintPropertyName, colors: [rgba(n._teamAColor as Xyzw), rgba(n._teamBColor as Xyzw), rgba(n._teamCColor as Xyzw)], renderers });
    }
  }
  const cam = probe.resolve(scene.sf, f._camera as PPtr);
  const cm = cam ? probe.matrixOf(scene.sf, f._camera as PPtr) : null;
  if (!cam || !cm) throw new Error(`${bundle}: the club war camera is not in the scene`);
  return {
    arena: probe.data,
    nodes,
    camera: {
      position: mirrorPosition({ x: cm[12]!, y: cm[13]!, z: cm[14]! }),
      quaternion: mirrorQuaternion(quatOf(cm)),
      fov: Number(cam.obj["field of view"] ?? 30),
      near: Number(cam.obj["near clip plane"] ?? 0.3),
      far: Number(cam.obj["far clip plane"] ?? 1000),
    },
    extent: { min: v(f._minExtentAdjust as Xyz), max: v(f._maxExtentAdjust as Xyz) },
    tints,
  };
}

/** The buffers of a ClubWarSceneData, each once. */
export function clubWarSceneTransferables(d: ClubWarSceneData): ArrayBuffer[] {
  return arenaTransferables(d.arena);
}
