// The squad select's 3D stage (the `env_squad_select` scene bundle) as plain data for the main thread (worker side):
// the hall (content/arena.ts), the camera that films it and the five slot markers the squad's units stand on (slot 0
// first), each with its empty slot indicator. The scene keeps its content under a root object switched on when the view shows: it is built as active.
//
// Everything is in three.js terms (mirrored on x, see unity/skeleton.ts).
import { mirrorPosition, mirrorQuaternion, type Quat, type Vec3 } from "../unity/skeleton";
import { arenaTransferables, probeScene, quatOf, type ArenaData } from "./arena";
import { cameraLens, type Lens } from "../unity/lens";
import { SQUAD_SCENE_BUNDLE } from "./plain";
import type { PPtr, World } from "./world";


export interface SquadSceneData {
  arena: ArenaData;
  camera: {
    position: Vec3;
    quaternion: Quat;
    lens: Lens;
    near: number;
    far: number;
  };
  /** each slot's marker: its world matrix (column-major, three.js space) */
  markers: Float32Array[];
  /** each slot's empty slot indicator: the hall's meshes (indices into arena.meshes) under it, shown while no unit stands there */
  emptyIndicators: number[][];
}

/** S·M·S with S = diag(-1, 1, 1, 1): a Unity matrix in three.js space */
function mirror(m: Float64Array): Float32Array {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) out[c * 4 + r] = (r === 0 ? -1 : 1) * (c === 0 ? -1 : 1) * m[c * 4 + r]!;
  return out;
}

/** The squad stage of `bundle` (loaded with its dependencies). Throws when it has no squad select scene. */
export function extractSquadScene(world: World, bundle: string = SQUAD_SCENE_BUNDLE): SquadSceneData {
  const first = probeScene(world, bundle);
  const script = first.behaviour("SquadSelectScene");
  if (!script) throw new Error(`${bundle}: no squad select scene`);
  // the scene's root objects are switched on when the view shows
  const roots = [script.obj._rootObject, ...((script.obj._rootObjects as unknown[] | undefined) ?? [])] as PPtr[];
  const activate = new Set(roots.flatMap((r) => (r && r.pathId !== 0n ? [first.transformKey(script.sf, r)] : [])).filter((k): k is string => !!k));
  const probe = probeScene(world, bundle, { activate, particles: true });
  const scene = probe.behaviour("SquadSelectScene") ?? script;
  const camRef = scene.obj._camera as PPtr;
  const cam = probe.resolve(scene.sf, camRef);
  const cm = probe.matrixOf(scene.sf, camRef);
  if (!cam || !cm) throw new Error(`${bundle}: the squad camera is not in the scene`);
  const slots = (scene.obj._worldSlotMarkers as { UnitMarkerParent: PPtr; EmptySlotIndicator?: PPtr }[] | undefined) ?? [];
  const markers = slots.map((s) => {
    const m = probe.matrixOf(scene.sf, s.UnitMarkerParent);
    if (!m) throw new Error(`${bundle}: a slot marker is not in the scene`);
    return mirror(m);
  });
  // a mesh is under an indicator when the indicator's Transform is the mesh's own or one of its parents
  const under = (node: string, root: string): boolean => {
    for (let at: string | undefined = node; at; at = probe.parentOf.get(at)) if (at === root) return true;
    return false;
  };
  const emptyIndicators = slots.map((s) => {
    const root = s.EmptySlotIndicator && s.EmptySlotIndicator.pathId !== 0n ? probe.transformKey(scene.sf, s.EmptySlotIndicator) : null;
    return root ? probe.meshNodes.flatMap((m, i) => (under(m.node, root) ? [i] : [])) : [];
  });
  return {
    arena: probe.data,
    camera: {
      position: mirrorPosition({ x: cm[12]!, y: cm[13]!, z: cm[14]! }),
      quaternion: mirrorQuaternion(quatOf(cm)),
      lens: cameraLens(cam.obj),
      near: Number(cam.obj["near clip plane"] ?? 0.3),
      far: Number(cam.obj["far clip plane"] ?? 1000),
    },
    markers,
    emptyIndicators,
  };
}

/** The buffers of a SquadSceneData, each once. */
export function squadSceneTransferables(d: SquadSceneData): ArrayBuffer[] {
  const out = new Set(arenaTransferables(d.arena));
  for (const m of d.markers) out.add(m.buffer as ArrayBuffer);
  return [...out];
}
