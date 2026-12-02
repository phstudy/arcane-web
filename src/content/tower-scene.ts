// A tower's scene (`env_tower_mode_tier_<n>` bundle) as plain data for the main thread (worker side): its arena (the
// tower, sky and floating stones: content/arena.ts), where its floor markers stand (the tower view's floor banners are
// placed on them), and the camera that climbs the tower: the scene's dolly clip, sampled at the time the tower view's
// vertical scroll gives (clip length × the scroll's normalized position), with the clip time of each floor and of the
// progression chest the view scrolls to.
//
// Everything is in three.js terms (mirrored on x, see unity/skeleton.ts).
import { resampleClip } from "../unity/anim";
import { mirrorPosition, mirrorQuaternion, pathHash, type Quat, type Vec3 } from "../unity/skeleton";
import { arenaTransferables, probeScene, type ArenaData } from "./arena";
import type { PPtr, World } from "./world";

export interface TowerCamera {
  /** the camera's parent's world matrix, mirrored, column-major */
  parent: Float32Array;
  /** the camera's own local pose (where a clip track does not drive it) */
  position: Vec3;
  quaternion: Quat;
  /** vertical field of view, degrees */
  fov: number;
  near: number;
  far: number;
  /** the dolly clip: its length (seconds) and local pose samples at `times` (empty tracks: not animated) */
  duration: number;
  times: Float32Array;
  positions: Float32Array;
  quaternions: Float32Array;
}

export interface TowerSceneData {
  arena: ArenaData;
  /** the floor markers' world positions, floor 1 first */
  markers: Vec3[];
  /** the progression chest's world position, when the scene has one */
  chest: Vec3 | null;
  camera: TowerCamera;
  /** the dolly clip time of each floor marker (seconds) */
  goTo: number[];
  /** the dolly clip time of the progression chest (past the clip's end: its end) */
  chestGoTo: number;
  /**
   * the progression chest's animated model, when the scene has one: its object as a unit id of the scene bundle
   * ("@<path id>", built with what is under it) and its parent's world matrix (mirrored, column-major)
   */
  chestModel: { ref: string; parent: Float32Array; /** its Transform's key */ node: string } | null;
  /**
   * the height of the scroll content that drives the camera (screen pixels: its canvas keeps a constant pixel size):
   * a drag over (this − the screen's height) pixels runs the whole clip
   */
  scrollHeight: number;
}

interface Xyz {
  x: number;
  y: number;
  z: number;
  w?: number;
}

const translation = (m: Float64Array): Vec3 => mirrorPosition({ x: m[12]!, y: m[13]!, z: m[14]! });

function mirrored(m: Float64Array): Float32Array {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) out[c * 4 + r] = (r === 0 ? -1 : 1) * (c === 0 ? -1 : 1) * m[c * 4 + r]!;
  return out;
}

/** The tower scene of `bundle` (loaded with its dependencies). Throws when it has no TowerScene. */
export function extractTowerScene(world: World, bundle: string): TowerSceneData {
  const probe = probeScene(world, bundle);
  const scene = probe.behaviour("TowerScene");
  if (!scene) throw new Error(`${bundle}: no tower scene`);
  const f = scene.obj;
  // a floor's marker stands where it is placed, switched off or not (an event tower's upper floors' are off)
  const markers = ((f._towerNodeMarkers as PPtr[] | undefined) ?? []).map((p) => {
    const m = probe.placementOf(scene.sf, p);
    if (!m) throw new Error(`${bundle}: a floor marker is not in the scene`);
    return translation(m);
  });
  const chestM = f._progressionRewardButton ? probe.placementOf(scene.sf, f._progressionRewardButton as PPtr) : null;

  const chestModel = chestModelOf(probe, scene.sf, f._progressionLootAnimator as PPtr | undefined);

  const cam = probe.resolve(scene.sf, f._camera as PPtr);
  if (!cam) throw new Error(`${bundle}: the tower camera is not in the scene`);
  const go = probe.resolve(cam.sf, cam.obj.m_GameObject as PPtr);
  const tPtr = go && (go.obj.m_Component as { component: PPtr }[])[0]?.component;
  const t = go && tPtr ? probe.resolve(go.sf, tPtr) : null;
  if (!t) throw new Error(`${bundle}: the tower camera has no transform`);
  const father = t.obj.m_Father as PPtr;
  const parentM = father.pathId === 0n ? null : probe.matrixOf(t.sf, father);
  const parent = parentM ? mirrored(parentM) : mirrored(Float64Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]));
  const local = { p: t.obj.m_LocalPosition as Xyz, q: t.obj.m_LocalRotation as Xyz };

  const clipAt = f._cameraDollyAnimation ? probe.resolve(scene.sf, f._cameraDollyAnimation as PPtr) : null;
  let duration = 0;
  let times: Float32Array = new Float32Array(0);
  let positions: Float32Array = new Float32Array(0);
  let quaternions: Float32Array = new Float32Array(0);
  if (clipAt) {
    // the clip is sampled on the camera's own GameObject: its bindings' path is the empty path
    const root = pathHash("");
    const clip = resampleClip(clipAt.obj, (h) => (h === root ? 0 : undefined));
    duration = clip.duration;
    times = clip.times;
    for (const tr of clip.tracks) {
      if (tr.property === "position") positions = tr.values;
      if (tr.property === "quaternion") quaternions = tr.values;
    }
  }
  // the chest's model is played by the tower screen (its triggers), not as one of the scene's own models
  const models = probe.data.models?.filter((m) => m.node !== chestModel?.node);
  return {
    arena: { ...probe.data, models },
    markers,
    chest: chestM ? translation(chestM) : null,
    camera: {
      parent,
      position: mirrorPosition(local.p),
      quaternion: mirrorQuaternion(local.q),
      fov: Number(cam.obj["field of view"] ?? cam.obj.m_FieldOfView ?? 60),
      near: Number(cam.obj["near clip plane"] ?? 0.3),
      far: Number(cam.obj["far clip plane"] ?? 1000),
      duration,
      times,
      positions,
      quaternions,
    },
    goTo: ((f._towerNodeMarkerGoToAnimTime as number[] | undefined) ?? []).map(Number),
    chestGoTo: Number(f._progressionLootGoToAnimTime ?? 0),
    chestModel,
    scrollHeight: scrollHeightOf(probe, scene.sf, f._scrollRect as PPtr | undefined),
  };
}

const IDENTITY = Float64Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

/** The chest's Animator's object (and its parent's world matrix), or null without one. */
function chestModelOf(probe: ReturnType<typeof probeScene>, sf: Parameters<ReturnType<typeof probeScene>["resolve"]>[0], animator: PPtr | undefined): TowerSceneData["chestModel"] {
  const a = animator && animator.pathId !== 0n ? probe.resolve(sf, animator) : null;
  const go = a ? probe.resolve(a.sf, a.obj.m_GameObject as PPtr) : null;
  const tPtr = go && (go.obj.m_Component as { component: PPtr }[])[0]?.component;
  const t = go && tPtr ? probe.resolve(go.sf, tPtr) : null;
  if (!go || !t) return null;
  const father = t.obj.m_Father as PPtr;
  const parentM = father.pathId === 0n ? null : probe.matrixOf(t.sf, father);
  return { ref: `@${go.pathId}`, parent: mirrored(parentM ?? IDENTITY), node: `${t.sf.name}:${t.pathId}` };
}

function scrollHeightOf(probe: ReturnType<typeof probeScene>, sf: Parameters<ReturnType<typeof probeScene>["resolve"]>[0], scroll: PPtr | undefined): number {
  const rect = scroll && probe.resolve(sf, scroll);
  const content = rect && probe.resolve(rect.sf, rect.obj.m_Content as PPtr);
  const h = (content?.obj.m_SizeDelta as Xyz | undefined)?.y;
  return typeof h === "number" && h > 0 ? h : 0;
}

/** The buffers of a TowerSceneData, each once. */
export function towerSceneTransferables(d: TowerSceneData): ArrayBuffer[] {
  const out = new Set(arenaTransferables(d.arena));
  for (const a of [d.camera.parent, d.camera.times, d.camera.positions, d.camera.quaternions, ...(d.chestModel ? [d.chestModel.parent] : [])]) out.add(a.buffer as ArrayBuffer);
  return [...out];
}
