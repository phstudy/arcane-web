// The home screen's 3D world (the `env_home_screen` scene bundle) as plain data for the main thread (worker side): the
// floating islands under the home view's world tiles, where each tile's marker stands, the camera, the idle motions
// of the islands, the tower variants (one shows, by the tower being climbed) and the event portal's quad (it shows the
// current event's marquee image).
//
// Everything is in three.js terms (mirrored on x, see unity/skeleton.ts).
import { cameraLens, type Lens } from "../unity/lens";
import { mirrorPosition, mirrorQuaternion, type Quat, type Vec3 } from "../unity/skeleton";
import { arenaTransferables, probeScene, quatOf, type ArenaData } from "./arena";
import { HOME_SCENE_BUNDLE } from "./plain";
import { objectMotions, type ObjectMotion } from "./object-motions";
import type { PPtr, World } from "./world";

export { HOME_SCENE_BUNDLE };


/** A world tile of the home view and its marker in the scene share this number (the tile's `_iconType`). */
export const WORLD_ICON = { dailyEvents: 1, scheduledEvents: 2, clubs: 3, clubDungeon: 4, tower: 5, koth: 6, clubWar: 7 } as const;

export interface HomeSceneData {
  arena: ArenaData;
  /** the idle motions; meshMotions[i] lists those moving arena.meshes[i], outermost first */
  motions: ObjectMotion[];
  meshMotions: number[][];
  /** per arena mesh: the tower variant it belongs to (index into `towerVariants`), -1: not a tower variant */
  meshVariant: number[];
  /** how many tower variants the scene holds (each a set of meshes, one shown at a time) */
  towerVariants: number;
  /** the variant for a tower being climbed (tower id, map id); others show `defaultVariant` */
  towers: { towerId: string; mapId: number; variant: number }[];
  defaultVariant: number;
  /** each world tile's marker by its icon type: the tile stands where the marker shows on screen */
  markers: Record<number, Vec3>;
  camera: {
    position: Vec3;
    quaternion: Quat;
    lens: Lens;
    near: number;
    far: number;
    /** the camera's clear colour (rgb, gamma) */
    background: Vec3;
  };
  /**
   * the event portal's quad: its mesh (index into arena.meshes; its material shows the event's image as its main
   * texture, faded by its alpha) and how long the fade takes
   */
  portal: { mesh: number; fadeSeconds: number } | null;
}

type M4 = Float64Array;

const translation = (m: M4): Vec3 => mirrorPosition({ x: m[12]!, y: m[13]!, z: m[14]! });

/** The home scene of `bundle` (loaded with its dependencies). Throws when it has no home scene. */
export function extractHomeScene(world: World, bundle: string = HOME_SCENE_BUNDLE): HomeSceneData {
  // first pass: find the scene script and its tower variants (inactive objects it switches on)
  const first = probeScene(world, bundle);
  const script = first.behaviour("HomeScene");
  if (!script) throw new Error(`${bundle}: no home scene`);
  const f = script.obj;
  const variantKeys: string[] = [];
  const variantOf = (p: PPtr | undefined): number => {
    const key = p && p.pathId !== 0n ? first.transformKey(script.sf, p) : null;
    if (!key) return -1;
    if (!variantKeys.includes(key)) variantKeys.push(key);
    return variantKeys.indexOf(key);
  };
  const defaultVariant = variantOf(f._defaultTowerObject as PPtr | undefined);
  const towers = ((f._customTowerObjects as { TowerId: bigint | number; MapId: bigint | number; Object: PPtr }[] | undefined) ?? [])
    .map((t) => ({ towerId: String(t.TowerId), mapId: Number(t.MapId), variant: variantOf(t.Object) }))
    .filter((t) => t.variant >= 0);

  // second pass: the scene with every tower variant built (shown one at a time on the main thread)
  const probe = probeScene(world, bundle, { activate: new Set(variantKeys), particles: true });
  const scene = probe.behaviour("HomeScene");
  if (!scene) throw new Error(`${bundle}: no home scene`);

  const { motions, chainOf } = objectMotions(probe);
  const variantAt = (key: string): number => {
    for (let k: string | undefined = key; k; k = probe.parentOf.get(k)) {
      const v = variantKeys.indexOf(k);
      if (v >= 0) return v;
    }
    return -1;
  };
  // the event portal's quad: the world sets the event's image on its material
  const portalRef = scene.obj._activeEventRenderer as PPtr | undefined;
  const portalKey = portalRef ? probe.transformKey(scene.sf, portalRef) : null;
  const portalMesh = probe.meshNodes.findIndex((n) => n.node === portalKey);
  const arena = probe.data;
  const nodes = probe.meshNodes;
  // a statically batched range never moves (its transform no longer drives it)
  const meshMotions = nodes.map((n) => (n.batched ? [] : chainOf(n.node)));
  const meshVariant = nodes.map((n) => variantAt(n.node));

  const markers: Record<number, Vec3> = {};
  for (const mk of (scene.obj._worldIconMarkers as { IconType: number; WorldTransform: PPtr }[] | undefined) ?? []) {
    const m = probe.matrixOf(scene.sf, mk.WorldTransform);
    if (m) markers[Number(mk.IconType)] = translation(m);
  }

  const camAt = probe.resolve(scene.sf, scene.obj._camera as PPtr);
  const cm = camAt ? probe.matrixOf(scene.sf, scene.obj._camera as PPtr) : null;
  if (!camAt || !cm) throw new Error(`${bundle}: the home camera is not in the scene`);
  const bg = camAt.obj.m_BackGroundColor as { r: number; g: number; b: number } | undefined;

  return {
    arena,
    motions,
    meshMotions,
    meshVariant,
    towerVariants: variantKeys.length,
    towers,
    defaultVariant,
    markers,
    camera: {
      position: translation(cm),
      quaternion: mirrorQuaternion(quatOf(cm)),
      lens: cameraLens(camAt.obj),
      near: Number(camAt.obj["near clip plane"] ?? 0.3),
      far: Number(camAt.obj["far clip plane"] ?? 1000),
      background: bg ? [bg.r, bg.g, bg.b] : [0, 0, 0],
    },
    portal: portalMesh >= 0 ? { mesh: portalMesh, fadeSeconds: Number(scene.obj._eventAlphaSwapDurationS ?? 1) } : null,
  };
}

/** The buffers of a HomeSceneData, each once. */
export function homeSceneTransferables(d: HomeSceneData): ArrayBuffer[] {
  return [...new Set(arenaTransferables(d.arena))];
}
