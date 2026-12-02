// A club expedition's floor select scene (`env_expedition_floor_select`) as plain data for the main thread (worker
// side): the scene (its lights and effects), the camera on the rig the drag moves, the drag's settings, the entrance
// prefab (one is placed per floor, `width` apart, and shows one variant of each of its four groups of parts), the
// floor widget prefab shown over each entrance, and the seeker that flies from one entrance to the next when a floor
// unlocks (built apart from the scene: the screen moves it).
//
// Positions are in Unity space here (x not mirrored); three/expedition-floor-world.ts places them. Part models are
// ArenaData in their parent's space, like every built part.
import type { UiTree } from "../ui/tree";
import { mirrorQuaternion, type Quat, type Vec3 } from "../unity/skeleton";
import type { SerializedFile } from "../unity/serialized";
import { arenaTransferables, CLASS, extractObjectArena, probeScene, quatOf, type ArenaData } from "./arena";
import { extractPrefabAt } from "./prefab";
import { EXPEDITION_FLOOR_SCENE } from "./plain";
import type { PPtr, Resolved, World } from "./world";
import { audioRef } from "./audio";
import { noiseProfile, type NoiseProfile } from "../cine/noise";
import { cinematicOf, cinematicTransferables, type CinematicData } from "./cinematic";


/** one variant of an entrance's group of parts */
export interface EntrancePart {
  name: string;
  /** the variant's model, in the entrance's space once moved by `offset` */
  model: ArenaData;
  /** where the variant's parent stands in the entrance (Unity space) */
  offset: Vec3;
  /** Transform keys of the objects shown only while the floor is unlocked (and everything under them) */
  unlockedOnly: string[];
  /** Transform keys of the renderers whose materials glow from a point outwards (the unlock's reveal) */
  emissive: string[];
  /** that point while the part is unlocked: the part's own position (Unity space, in the entrance) */
  origin: Vec3;
}

export interface FloorEntrance {
  /** the groups in the order the variants are picked (thrones, backgrounds, foregrounds, entrances) */
  groups: EntrancePart[][];
  /** the distance between two entrances along x */
  width: number;
  /** where the floor's widget hangs, where the seeker stops and the midpoint of its flight (Unity space, in the entrance) */
  widgetAnchor: Vec3;
  seekerAnchor: Vec3;
  seekerMidpoint: Vec3;
}

export interface ExpeditionFloorSceneData {
  arena: ArenaData;
  /** the entrances' container's world position (Unity space; entrance i stands at width × i along x from it) */
  container: Vec3;
  entrance: FloorEntrance;
  /** the floor widget (a screen-space widget pinned over its entrance's widget anchor) */
  widget: UiTree;
  camera: {
    /** the rig the drag moves: its position at load (Unity space) */
    rig: Vec3;
    /** the camera's position from the rig (Unity space) and its world rotation (mirrored: it looks along its +z) */
    offset: Vec3;
    quaternion: Quat;
    fov: number;
    near: number;
    far: number;
  };
  /** where the rig stands while the difficulty is being chosen (Unity space) */
  difficultySelect: Vec3;
  scroll: {
    /** the axes a drag moves the rig along */
    x: boolean;
    z: boolean;
    /** world units per dragged screen pixel */
    sensitivity: number;
    /** the opening zoom: from (rig + offset) to the rig in `zoomInDuration` seconds */
    zoomInOffset: Vec3;
    zoomInDuration: number;
    /** a floor picked: the rig moves to its entrance + offset in the duration; the wipe starts after `wipeDelay` */
    selectedOffset: Vec3;
    selectedDuration: number;
    wipeDelay: number;
    /** the expedition's first visit: after the zoom (at the last floor) it holds this long, then goes back to the
     *  first floor in `backToStartDuration` */
    hold: number;
    backToStartDuration: number;
  };
  /** the sound a floor's unlock plays (an audio group key), null: none */
  unlockSound: string | null;
  /** the scene's ambience (an audio group key), null: none */
  ambience: string | null;
  /** the virtual camera's Perlin noise (its profile and gains), null: none */
  noise: { profile: NoiseProfile; amplitudeGain: number; frequencyGain: number } | null;
  /**
   * the entrance's door sequence the scene plays as a floor is entered, when it has one (the difficulty select scene's
   * outro): its object as a cinematic (its director's timeline over the objects below it, every one drawn), and that
   * object's parent's world matrix (Unity space, column-major). The scene is built without it.
   */
  door: {
    cinematic: CinematicData;
    parent: Float64Array;
    /** its skinned models (drawn as units, by unit asset id), each with the cinematic's node of its root: the timeline's
     *  poses of that node's tree move it */
    models: { unit: string; node: number }[];
  } | null;
  /**
   * the difficulty widget, when the scene has one: where it stands on a screen-space canvas (its anchored position on
   * a canvas of the reference size, matching the screen's height)
   */
  difficultyWidget: { position: [number, number]; reference: [number, number] } | null;
  /** the unlock's seeker: its model (particles), where it rests, and its flight's settings */
  seeker: {
    trail: ArenaData | null;
    /** the burst switched on as the floor lights up */
    activated: ArenaData | null;
    position: Vec3;
    speed: number;
    swirl: number;
    swirlDuration: number;
    maxEmission: number;
    cameraDuration: number;
  } | null;
}

interface Xyz {
  x: number;
  y: number;
  z: number;
  w?: number;
}

const keyOf = (r: Resolved) => `${r.sf.name}:${r.pathId}`;
const v3 = (v: Xyz | undefined, d: Vec3 = [0, 0, 0]): Vec3 => (v ? [Number(v.x), Number(v.y), Number(v.z)] : d);

/** the first enabled MonoBehaviour running `script` in the files of `bundle` */
function behaviourIn(world: World, bundle: string, script: string): { sf: SerializedFile; pathId: bigint; obj: Record<string, unknown> } | null {
  for (const sf of world.filesOf(bundle)) {
    for (const [pathId, o] of sf.objects) {
      if (o.classId !== CLASS.MonoBehaviour) continue;
      const obj = world.read(sf, pathId);
      if (world.scriptName(sf, obj) === script) return { sf, pathId, obj };
    }
  }
  return null;
}

/** the Transform of the GameObject a PPtr (to it or to one of its components) points at */
function transformOf(world: World, sf: SerializedFile, p: PPtr | undefined): Resolved | null {
  if (!p || p.pathId === 0n) return null;
  const r = world.resolve(sf, p);
  if (!r) return null;
  const cls = r.sf.objects.get(r.pathId)?.classId;
  if (cls === CLASS.Transform || cls === 224) return r;
  const go = cls === CLASS.GameObject ? r : world.resolve(r.sf, world.read(r.sf, r.pathId).m_GameObject as PPtr);
  const first = go && (world.read(go.sf, go.pathId).m_Component as { component: PPtr }[])[0]?.component;
  return go && first ? world.resolve(go.sf, first) : null;
}

const parentOf = (world: World, t: Resolved): Resolved | null => {
  const f = world.read(t.sf, t.pathId).m_Father as PPtr;
  return f.pathId === 0n ? null : world.resolve(t.sf, f);
};

/** rotates v by the unit quaternion q */
function rotate(q: Required<Xyz>, v: Vec3): Vec3 {
  const { x, y, z, w } = q;
  const tx = 2 * (y * v[2] - z * v[1]);
  const ty = 2 * (z * v[0] - x * v[2]);
  const tz = 2 * (x * v[1] - y * v[0]);
  return [v[0] + w * tx + (y * tz - z * ty), v[1] + w * ty + (z * tx - x * tz), v[2] + w * tz + (x * ty - y * tx)];
}

/**
 * Where point `p` of object `t`'s space stands in the space of `root` placed at the origin (its rotation and scale
 * kept): an instance of the prefab is moved by setting its position only.
 */
function pointIn(world: World, t: Resolved, root: Resolved, p: Vec3 = [0, 0, 0]): Vec3 {
  let at = p;
  for (let cur: Resolved | null = t; cur; cur = parentOf(world, cur)) {
    const tr = world.read(cur.sf, cur.pathId);
    const s = v3(tr.m_LocalScale as Xyz, [1, 1, 1]);
    at = rotate(tr.m_LocalRotation as Required<Xyz>, [at[0] * s[0], at[1] * s[1], at[2] * s[2]]);
    if (keyOf(cur) === keyOf(root)) break;
    const lp = v3(tr.m_LocalPosition as Xyz);
    at = [at[0] + lp[0], at[1] + lp[1], at[2] + lp[2]];
  }
  return at;
}

/** the Transform keys of `t` and everything under it */
function subtree(world: World, t: Resolved, out: string[] = []): string[] {
  out.push(keyOf(t));
  for (const c of world.read(t.sf, t.pathId).m_Children as PPtr[]) {
    const r = world.resolve(t.sf, c);
    if (r) subtree(world, r, out);
  }
  return out;
}

function entranceOf(world: World, sf: SerializedFile, prefab: PPtr): FloorEntrance {
  const at = world.resolve(sf, prefab);
  if (!at) throw new Error("expedition floor select: the entrance prefab is not loaded");
  const e = world.read(at.sf, at.pathId);
  const root = transformOf(world, at.sf, e.m_GameObject as PPtr);
  if (!root) throw new Error("expedition floor select: the entrance has no transform");
  const point = (p: unknown): Vec3 => {
    const t = transformOf(world, at.sf, p as PPtr);
    return t ? pointIn(world, t, root) : [0, 0, 0];
  };
  const part = (p: PPtr): EntrancePart | null => {
    const r = world.resolve(at.sf, p);
    if (!r) return null;
    const f = world.read(r.sf, r.pathId);
    const t = transformOf(world, r.sf, f.m_GameObject as PPtr);
    if (!t) return null;
    const unlocked = ((f._unlockedObjects as PPtr[] | undefined) ?? []).flatMap((u) => {
      const ut = transformOf(world, r.sf, u);
      return ut ? subtree(world, ut) : [];
    });
    const emissive = ((f._emissiveObjects as PPtr[] | undefined) ?? []).flatMap((u) => {
      const ut = transformOf(world, r.sf, u);
      return ut ? [keyOf(ut)] : [];
    });
    const parent = parentOf(world, t);
    const go = world.resolve(t.sf, world.read(t.sf, t.pathId).m_GameObject as PPtr);
    const name = go ? String(world.read(go.sf, go.pathId).m_Name ?? "part") : "part";
    return {
      name,
      // the unlocked-only objects are built whatever their saved state: the floor switches them
      model: extractObjectArena(world, t.sf, t.pathId, name, { particles: true, nodes: true, activate: new Set(unlocked) }),
      offset: parent ? pointIn(world, parent, root) : [0, 0, 0],
      unlockedOnly: unlocked,
      emissive,
      origin: pointIn(world, t, root),
    };
  };
  const group = (k: string) => ((e[k] as PPtr[] | undefined) ?? []).flatMap((p) => part(p) ?? []);
  return {
    groups: ["_thrones", "_backgrounds", "_foregrounds", "_entrances"].map(group),
    width: Number(e._width ?? 0),
    widgetAnchor: point(e._widgetAnchor),
    seekerAnchor: point(e._seekerAnchor),
    seekerMidpoint: point(e._seekerAnimMidpoint),
  };
}

/** The floor select scene `bundle` (loaded with its dependencies). Throws when it has no floor select script. */
export function extractExpeditionFloorScene(world: World, bundle: string = EXPEDITION_FLOOR_SCENE): ExpeditionFloorSceneData {
  // the seeker is moved by the screen: found first so the scene is built without it
  const animator = behaviourIn(world, bundle, "ExpeditionFloorUnlockAnimator");
  const vfxAt = animator ? world.resolve(animator.sf, animator.obj._unlockVFX as PPtr) : null;
  const vfx = vfxAt ? { ...vfxAt, obj: world.read(vfxAt.sf, vfxAt.pathId) } : null;
  const vfxT = vfx ? transformOf(world, vfx.sf, vfx.obj.m_GameObject as PPtr) : null;
  // the door sequence is played by the screen: built apart, so the scene is built without it
  const sceneScript = behaviourIn(world, bundle, "ExpeditionFloorSelectScene");
  const directorT = sceneScript ? transformOf(world, sceneScript.sf, sceneScript.obj._unlockDirector as PPtr | undefined) : null;
  const skip = new Set([...(vfxT ? [keyOf(vfxT)] : []), ...(directorT ? [keyOf(directorT)] : [])]);
  const probe = probeScene(world, bundle, { particles: true, ...(skip.size ? { skip } : {}) });
  const scene = probe.behaviour("ExpeditionFloorSelectScene");
  if (!scene) throw new Error(`${bundle}: no floor select scene`);
  const f = scene.obj;
  const translation = (m: Float64Array | null): Vec3 => (m ? [m[12]!, m[13]!, m[14]!] : [0, 0, 0]);

  // the camera: the virtual camera under the rig the drag moves
  const scroll = probe.behaviour("ExpeditionScrollController")?.obj ?? {};
  const data = (scroll._data ?? {}) as { X?: number; Z?: number; ScrollTarget?: PPtr; ScrollSensitivity?: number };
  const sc = probe.behaviour("ExpeditionScrollController");
  const rigM = data.ScrollTarget && sc ? probe.matrixOf(sc.sf, data.ScrollTarget) : null;
  const vcam = probe.behaviours.find((b) => b.script === "CinemachineVirtualCamera");
  const vcamM = vcam ? (probe.worldOf.get(vcam.node) ?? null) : null;
  const lens = (vcam?.obj.m_Lens ?? {}) as { FieldOfView?: number; NearClipPlane?: number; FarClipPlane?: number };
  const rig = translation(rigM);
  const camAt = vcamM ? translation(vcamM) : rig;

  const entrance = entranceOf(world, scene.sf, f._entrancePrefab as PPtr);
  const widgetAt = world.resolve(scene.sf, f._entranceWidget as PPtr);
  const widgetGo = widgetAt && world.resolve(widgetAt.sf, world.read(widgetAt.sf, widgetAt.pathId).m_GameObject as PPtr);
  if (!widgetGo) throw new Error(`${bundle}: no floor widget`);
  const widget = extractPrefabAt(world, bundle, "FloorSelectWidget", widgetGo);

  const camData = (f._cameraData ?? {}) as { DifficultySelectPos?: Xyz };
  // the virtual camera's noise (on its pipeline's hidden object)
  const perlin = probe.behaviours.find((b) => b.script === "CinemachineBasicMultiChannelPerlin");
  const profileAt = perlin?.obj.m_NoiseProfile ? world.resolve(perlin.sf, perlin.obj.m_NoiseProfile as PPtr) : null;
  const noise = perlin && profileAt ? { profile: noiseProfile(world.read(profileAt.sf, profileAt.pathId)), amplitudeGain: Number(perlin.obj.m_AmplitudeGain ?? 1), frequencyGain: Number(perlin.obj.m_FrequencyGain ?? 1) } : null;
  let seeker: ExpeditionFloorSceneData["seeker"] = null;
  if (vfx && vfxT) {
    const part = (p: unknown): ArenaData | null => {
      const t = transformOf(world, vfx.sf, p as PPtr);
      return t ? extractObjectArena(world, t.sf, t.pathId, "seeker part", { particles: true, activate: new Set([keyOf(t)]) }) : null;
    };
    // built apart, so not in the probe: its place from its parents (the seeker's chain stands at the scene's root)
    const m = probe.worldOf.get(keyOf(parentOf(world, vfxT) ?? vfxT));
    const local = v3(world.read(vfxT.sf, vfxT.pathId).m_LocalPosition as Xyz);
    seeker = {
      trail: part(vfx.obj._trailObject),
      activated: part(vfx.obj._activatedVFX),
      position: m && parentOf(world, vfxT) ? [m[12]! + local[0], m[13]! + local[1], m[14]! + local[2]] : local,
      speed: Number(vfx.obj._speed ?? 0),
      swirl: Number(vfx.obj._swrilamount ?? 0),
      swirlDuration: Number(vfx.obj._swrilduration ?? 1),
      maxEmission: Number(vfx.obj._maxEmissionDistance ?? 1),
      cameraDuration: Number(vfx.obj._cameraTweenDuration ?? 1),
    };
  }
  let door: ExpeditionFloorSceneData["door"] = null;
  if (directorT) {
    const go = world.resolve(directorT.sf, world.read(directorT.sf, directorT.pathId).m_GameObject as PPtr);
    const father = world.read(directorT.sf, directorT.pathId).m_Father as PPtr;
    const parent = father.pathId !== 0n ? probe.matrixOf(directorT.sf, father) : null;
    if (go) {
      const cinematic = cinematicOf(world, go, { scene: true });
      door = { cinematic, parent: parent ?? Float64Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]), models: skinnedModels(world, directorT, cinematic) };
    }
  }
  const difficultyWidget = difficultyWidgetOf(world, scene.sf, f._difficultySelectWidget as PPtr | undefined);
  return {
    door,
    difficultyWidget,
    arena: probe.data,
    container: translation(probe.matrixOf(scene.sf, f._entranceObjectContainer as PPtr)),
    entrance,
    widget,
    camera: {
      rig,
      offset: [camAt[0] - rig[0], camAt[1] - rig[1], camAt[2] - rig[2]],
      quaternion: vcamM ? mirrorQuaternion(quatOf(vcamM)) : [0, 0, 0, 1],
      fov: Number(lens.FieldOfView ?? 34),
      near: Number(lens.NearClipPlane ?? 0.1),
      far: Number(lens.FarClipPlane ?? 5000),
    },
    difficultySelect: v3(camData.DifficultySelectPos),
    scroll: {
      x: !!data.X,
      z: !!data.Z,
      sensitivity: Number(data.ScrollSensitivity ?? 0),
      zoomInOffset: v3(scroll._zoomInOffset as Xyz),
      zoomInDuration: Number(scroll._zoomInDuration ?? 1),
      selectedOffset: v3(scroll._floorSelectedZoomInOffset as Xyz),
      selectedDuration: Number(scroll._floorSelectedZoomInDuration ?? 0.5),
      wipeDelay: Number(scroll._floorSelectedWipeDelay ?? 0),
      hold: Number(scroll._hold ?? 0),
      backToStartDuration: Number(scroll._backToStartDuration ?? 0),
    },
    unlockSound: audioRef(world, scene.sf, f._floorUnlockSound),
    ambience: audioRef(world, scene.sf, f._ambience),
    noise,
    seeker,
  };
}

const SKINNED_MESH_RENDERER = 137;
const ANIMATOR = 95;

/**
 * The skinned models below a sequence's object (the cinematic draws no skinned meshes): each object with an Animator
 * that has a skinned renderer below it, as a unit asset id and the cinematic's node of that object.
 */
function skinnedModels(world: World, top: Resolved, cinematic: CinematicData): { unit: string; node: number }[] {
  const out: { unit: string; node: number }[] = [];
  const comps = (t: Resolved): number[] => {
    const go = world.resolve(t.sf, world.read(t.sf, t.pathId).m_GameObject as PPtr);
    return go ? (world.read(go.sf, go.pathId).m_Component as { component: PPtr }[]).flatMap((c) => {
      const r = world.resolve(go.sf, c.component);
      const cls = r && r.sf.objects.get(r.pathId)?.classId;
      return cls === undefined || cls === null ? [] : [cls];
    }) : [];
  };
  const children = (t: Resolved): Resolved[] => (world.read(t.sf, t.pathId).m_Children as PPtr[]).flatMap((c) => world.resolve(t.sf, c) ?? []);
  const hasSkin = (t: Resolved): boolean => comps(t).includes(SKINNED_MESH_RENDERER) || children(t).some(hasSkin);
  const walk = (t: Resolved) => {
    if (t !== top && comps(t).includes(ANIMATOR) && hasSkin(t)) {
      const go = world.resolve(t.sf, world.read(t.sf, t.pathId).m_GameObject as PPtr);
      const node = cinematic.rig.nodes.findIndex((n) => n.key === keyOf(t));
      if (go && node >= 0) out.push({ unit: `${world.bundleOf(go.sf)}/@${go.pathId}`, node });
      return;
    }
    children(t).forEach(walk);
  };
  walk(top);
  return out;
}

/** where the difficulty widget stands on its screen-space canvas (anchored at the canvas's corner), null: none */
function difficultyWidgetOf(world: World, sf: SerializedFile, widget: PPtr | undefined): ExpeditionFloorSceneData["difficultyWidget"] {
  const t = transformOf(world, sf, widget);
  if (!t) return null;
  const rect = world.read(t.sf, t.pathId) as { m_AnchoredPosition?: { x: number; y: number } };
  // the canvas scaler above it: its reference size
  for (let cur: Resolved | null = t; cur; cur = parentOf(world, cur)) {
    const go = world.resolve(cur.sf, world.read(cur.sf, cur.pathId).m_GameObject as PPtr);
    for (const c of go ? (world.read(go.sf, go.pathId).m_Component as { component: PPtr }[]) : []) {
      const r = world.resolve(go!.sf, c.component);
      const o = r && world.read(r.sf, r.pathId);
      const ref = o?.m_ReferenceResolution as { x: number; y: number } | undefined;
      if (ref) return { position: [Number(rect.m_AnchoredPosition?.x ?? 0), Number(rect.m_AnchoredPosition?.y ?? 0)], reference: [Number(ref.x), Number(ref.y)] };
    }
  }
  return null;
}

/** The buffers of an ExpeditionFloorSceneData, each once. */
export function expeditionFloorSceneTransferables(d: ExpeditionFloorSceneData): ArrayBuffer[] {
  const out = new Set(arenaTransferables(d.arena));
  if (d.door) for (const b of cinematicTransferables(d.door.cinematic)) out.add(b);
  const parts = [...d.entrance.groups.flat().map((p) => p.model), d.seeker?.trail, d.seeker?.activated];
  for (const a of parts) if (a) for (const b of arenaTransferables(a)) out.add(b);
  return [...out];
}
