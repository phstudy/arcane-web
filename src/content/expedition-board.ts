// A club expedition floor's board as plain data for the main thread (worker side): the board view's room tiles (its
// prefab parts: a model shown for open and completed rooms, a faded model for the others), where a room stands
// (room size × its cell + the view's offset), and the scene under it (the view's Scene: its arena and the camera that
// looks down on the board from a fixed offset and pans over it).
//
// Positions and the tile models are in Unity space here (x not mirrored) where noted; three/expedition-board-world.ts
// places them.
import { audioRef, type AudioKey } from "./audio";
import { mirrorQuaternion, type Quat, type Vec3 } from "../unity/skeleton";
import type { SerializedFile } from "../unity/serialized";
import { arenaTransferables, CLASS, quatOf, extractObjectArena, probeScene, type ArenaData } from "./arena";
import type { PPtr, World } from "./world";

export type RoomTileKind = "empty" | "battle" | "deploy" | "chest" | "boss";

export interface RoomTileModels {
  /** shown for open and completed rooms */
  model: ArenaData | null;
  /** shown for locked rooms (none: nothing shows) */
  faded: ArenaData | null;
  /** the marked target's effect (a leader's mark on the room; its particles), none for a tile without one */
  marked: ArenaData | null;
  /** the effect a room's tile plays as it opens (its particles), none for a tile without one */
  unlock: ArenaData | null;
  /** the effect a room's tile plays as it is completed (its particles), none for a tile without one */
  completed: ArenaData | null;
  /**
   * the model as an animated unit (its Animator's object, by unit asset id "<bundle>/@<path id>"), with the tile's
   * state and trigger names; none for a tile whose model has no Animator (the model above stays still)
   */
  animated: TileAnimation | null;
  /**
   * the quad under an open room's tile (its stencil object: a soft disc drawn over the fog of war around the tile), none
   * for a tile without one
   */
  stencil: ArenaData | null;
  /**
   * the copies the boss tile keeps of its orb (one per beacon chamber left on the floor, turned evenly about the tile's
   * up axis): the orb's particles, none for a tile without one
   */
  orb: ArenaData | null;
  /** the tile's sounds (audio group keys; null: none): marked, unmarked, opened (spawned), completed (destroyed) */
  sounds: { markedOn: AudioKey | null; markedOff: AudioKey | null; spawned: AudioKey | null; destroyed: AudioKey | null };
}

/** an animated tile model and the names its tile plays it by */
export interface TileAnimation {
  /** the unit asset id of the model's Animator object */
  unit: string;
  /** the model's state for an open room, and for a completed one (played to its end) */
  idleState: string;
  completedState: string;
  /** the triggers: the room opens, the room is completed */
  activateTrigger: string;
  completeTrigger: string;
  /** the state the broken model below (its own Animator) is held at the end of, for a completed room; none: the tile has no such model */
  destroyedState: string | null;
  /**
   * the particle systems below the model's Animator object, every one built (its node key on each: it shows while its
   * node is active, moves with it and starts over when the node comes on); meshes left out (the animated unit draws
   * them). None: no particle system there.
   */
  particles: ArenaData | null;
  /** the nodes (Transform keys) an open room's tile switches on as it shows open (e.g. the beacon chamber's glowing orb) */
  openNodes: string[];
  /**
   * the tile's model is an object below the Animator's (the beacon chamber's): switching the model off for a locked
   * room leaves the Animator running in its first state, which shows the model in its start pose (the faded look)
   */
  modelBelow: boolean;
}

export interface ExpeditionBoardData {
  /** the scene under the board (env_expedition_room_select) */
  arena: ArenaData;
  /** the tiles by room type; empty rooms pick one of several */
  tiles: { empty: RoomTileModels[]; battle: RoomTileModels; deploy: RoomTileModels; chest: RoomTileModels; boss: RoomTileModels };
  /** a room's cell size and the offset of cell (0, 0) (Unity space) */
  tileSize: number;
  offset: Vec3;
  camera: {
    /** the board camera's world rotation (mirrored Unity rotation: it looks along its +z) */
    quaternion: Quat;
    fov: number;
    near: number;
    far: number;
    /** where the camera stands from the point it looks at (Unity space) */
    offset: Vec3;
    /** world units a dragged screen pixel pans the camera */
    sensitivity: number;
  };
  /** the scene's ambience and music (audio group keys), null: none */
  ambience: string | null;
  music: string | null;
}

interface Xyz {
  x: number;
  y: number;
  z: number;
  w?: number;
}

const VIEW_SCRIPT = "ExpeditionBoardViewMonoBehaviour";

/** the view's serialized fields (its MonoBehaviour) with the file they are read in */
function viewFields(world: World, bundle: string): { sf: SerializedFile; f: Record<string, unknown> } {
  for (const sf of world.filesOf(bundle)) {
    for (const [pathId, o] of sf.objects) {
      if (o.classId !== CLASS.MonoBehaviour) continue;
      const obj = world.read(sf, pathId);
      if (world.scriptName(sf, obj) === VIEW_SCRIPT) return { sf, f: obj._serializedFields as Record<string, unknown> };
    }
  }
  throw new Error(`${bundle}: no expedition board view`);
}

/** the transform of a GameObject (its first component) */
function transformOf(world: World, sf: SerializedFile, go: PPtr): { sf: SerializedFile; pathId: bigint } | null {
  const g = world.resolve(sf, go);
  if (!g) return null;
  const first = (world.read(g.sf, g.pathId).m_Component as { component: PPtr }[])[0]?.component;
  return first ? world.resolve(g.sf, first) : null;
}

/** the Transform keys of the inactive objects at and below a Transform (to build them as if on) */
function inactiveBelow(world: World, sf: SerializedFile, pathId: bigint, out = new Set<string>()): Set<string> {
  const tr = world.read(sf, pathId);
  const go = world.resolve(sf, tr.m_GameObject as PPtr);
  const active = go ? world.read(go.sf, go.pathId).m_IsActive : true;
  if (active === false || active === 0) out.add(`${sf.name}:${pathId}`);
  for (const c of (tr.m_Children as PPtr[] | undefined) ?? []) {
    const at = world.resolve(sf, c);
    if (at) inactiveBelow(world, at.sf, at.pathId, out);
  }
  return out;
}

/** the Transform keys of the GameObjects of a list of component PPtrs (read in `sf`) */
function transformKeysOf(world: World, sf: SerializedFile, comps: unknown): string[] {
  return ((comps as PPtr[] | undefined) ?? []).flatMap((p) => {
    const c = p && p.pathId !== 0n ? world.resolve(sf, p) : null;
    const tr = c ? transformOf(world, c.sf, world.read(c.sf, c.pathId).m_GameObject as PPtr) : null;
    return tr ? [`${tr.sf.name}:${tr.pathId}`] : [];
  });
}

/** the tile's model Animator as a unit asset id with the tile's state names, or null without one */
function tileAnimation(world: World, sf: SerializedFile, fields: Record<string, unknown>, openNodes: string[]): TileAnimation | null {
  const animatorAt = (p: unknown) => (p && (p as PPtr).pathId !== 0n ? world.resolve(sf, p as PPtr) : null);
  const animator = animatorAt(fields._animator);
  if (!animator) return null;
  const go = world.resolve(animator.sf, world.read(animator.sf, animator.pathId).m_GameObject as PPtr);
  if (!go) return null;
  // the broken model's Animator is another one below the model's (the chest tile names its own Animator twice)
  const destroyed = animatorAt(fields._destroyedAnimator);
  const below = destroyed && !(destroyed.sf === animator.sf && destroyed.pathId === animator.pathId);
  const root = transformOf(world, go.sf, world.read(animator.sf, animator.pathId).m_GameObject as PPtr);
  const modelGo = fields._model && (fields._model as PPtr).pathId !== 0n ? world.resolve(sf, fields._model as PPtr) : null;
  const all = root ? extractObjectArena(world, root.sf, root.pathId, `${String(world.read(go.sf, go.pathId).m_Name)} particles`, { particles: true, nodes: true, activate: inactiveBelow(world, root.sf, root.pathId) }) : null;
  return {
    unit: `${world.bundleOf(go.sf)}/@${go.pathId}`,
    idleState: String(fields._idleStateName ?? "idle"),
    completedState: String(fields._completedStateName ?? "complete"),
    activateTrigger: String(fields._activateTriggerName ?? "Activate"),
    completeTrigger: String(fields._completeTriggerName ?? "Complete"),
    destroyedState: below ? String(fields._destroyedStateName ?? "destroy") : null,
    particles: all?.particles.length ? { ...all, meshes: [] } : null,
    openNodes,
    modelBelow: modelGo !== null && !(modelGo.sf === go.sf && modelGo.pathId === go.pathId),
  };
}

/** a tile prefab (a PPtr to its ExpeditionRoomTile) as its model and faded model */
function tileModels(world: World, sf: SerializedFile, tile: PPtr | undefined, name: string): RoomTileModels {
  const t = tile && world.resolve(sf, tile);
  if (!t) return { model: null, faded: null, marked: null, unlock: null, completed: null, stencil: null, orb: null, animated: null, sounds: { markedOn: null, markedOff: null, spawned: null, destroyed: null } };
  const fields = world.read(t.sf, t.pathId);
  // the still parts with the particle systems they show
  const part = (p: unknown, label: string): ArenaData | null => {
    const tr = p && (p as PPtr).pathId !== 0n ? transformOf(world, t.sf, p as PPtr) : null;
    return tr ? extractObjectArena(world, tr.sf, tr.pathId, `${name} ${label}`, { particles: true }) : null;
  };
  // the tile's node component (a beacon chamber's, a boss room's): the objects it switches on for an open room, the
  // orb a boss room copies
  const nodeAt = fields._nodeComponent && (fields._nodeComponent as PPtr).pathId !== 0n ? world.resolve(t.sf, fields._nodeComponent as PPtr) : null;
  const node = nodeAt ? world.read(nodeAt.sf, nodeAt.pathId) : null;
  const openNodes = node && nodeAt ? transformKeysOf(world, nodeAt.sf, node._visibleVfx) : [];
  const model = part(fields._model, "model");
  // an ornamental (empty) tile has no model part: the whole prefab is its model
  const whole = (): ArenaData | null => {
    const tr = transformOf(world, t.sf, fields.m_GameObject as PPtr);
    return tr ? extractObjectArena(world, tr.sf, tr.pathId, name, { particles: true }) : null;
  };
  // the marked effect is switched off in the prefab (the tile switches it on): built as if on, with its particles
  /** an effect the prefab keeps switched off (the tile switches it on): built as if on, with its particles */
  const effect = (go: PPtr | null | undefined, label: string, from = t.sf): ArenaData | null => {
    const at = go && go.pathId !== 0n ? transformOf(world, from, go) : null;
    return at ? extractObjectArena(world, at.sf, at.pathId, `${name} ${label}`, { particles: true, activate: new Set([`${at.sf.name}:${at.pathId}`]) }) : null;
  };
  /** a particle system field's GameObject */
  const systemObject = (p: unknown): PPtr | null => {
    const ps = p && (p as PPtr).pathId !== 0n ? world.resolve(t.sf, p as PPtr) : null;
    return ps ? ((world.read(ps.sf, ps.pathId).m_GameObject as PPtr | undefined) ?? null) : null;
  };
  const marked = effect(fields._markedVFX as PPtr | undefined, "marked");
  /** the stencil object's quad (its particle system draws nothing: its renderer is off) */
  const stencilPart = (): ArenaData | null => {
    const go = systemObject(fields._stencilEffect);
    const tr = go ? transformOf(world, t.sf, go) : null;
    const a = tr ? extractObjectArena(world, tr.sf, tr.pathId, `${name} stencil`) : null;
    return a?.meshes.length ? a : null;
  };
  return {
    animated: tileAnimation(world, t.sf, fields, openNodes),
    model: model ?? whole(),
    faded: part(fields._fadedModel, "faded"),
    marked,
    unlock: effect(systemObject(fields._unlockEffect), "unlock"),
    completed: effect(systemObject(fields._completedEffect), "completed"),
    orb: node && nodeAt ? effect(node._orb as PPtr | undefined, "orb", nodeAt.sf) : null,
    stencil: stencilPart(),
    sounds: {
      markedOn: audioRef(world, t.sf, fields._markedOn),
      markedOff: audioRef(world, t.sf, fields._markedOff),
      spawned: audioRef(world, t.sf, fields._spawned),
      destroyed: audioRef(world, t.sf, fields._destroyed),
    },
  };
}

/** The board of the expedition board view `viewBundle` (loaded with its dependencies) over its scene. */
export async function extractExpeditionBoard(world: World, viewBundle: string): Promise<ExpeditionBoardData> {
  return world.withBundle(viewBundle, async () => {
    const { sf, f } = viewFields(world, viewBundle);
    const sceneBundle = String(f.Scene ?? "").split("/")[0] ?? "";
    const tiles = {
      empty: ((f.EmptyRooms as PPtr[] | undefined) ?? []).map((p, i) => tileModels(world, sf, p, `empty room ${i + 1}`)),
      battle: tileModels(world, sf, f.BattleRoom as PPtr, "battle room"),
      deploy: tileModels(world, sf, f.DeployRoom as PPtr, "deploy room"),
      chest: tileModels(world, sf, f.ChestRoom as PPtr, "chest room"),
      boss: tileModels(world, sf, f.BossRoom as PPtr, "boss room"),
    };
    const off = (f.Offset as Xyz | undefined) ?? { x: 0, y: 0, z: 0 };
    const tileSize = Number(f.RoomTileSize ?? 1);
    const scene = await world.withBundle(sceneBundle, () => {
      // its particle systems too (the stars over the fog of war)
      const probe = probeScene(world, sceneBundle, { particles: true });
      const board = probe.behaviour("ExpeditionBoardScene");
      if (!board) throw new Error(`${sceneBundle}: no board scene`);
      const scroll = probe.behaviour("ExpeditionScrollController");
      const data = (scroll?.obj._data ?? {}) as { ScrollTarget?: PPtr; ScrollSensitivity?: number };
      // the camera the scroll moves: the virtual camera on the scroll target (its rotation, its lens)
      const target = data.ScrollTarget && scroll ? probe.resolve(scroll.sf, data.ScrollTarget) : null;
      const vcam = target ? (target.obj.m_Component as { component: PPtr }[]).map((c) => probe.resolve(target.sf, c.component)).find((c) => c && c.obj.m_Lens) : null;
      const m = target ? probe.matrixOf(target.sf, (target.obj.m_Component as { component: PPtr }[])[0]!.component) : null;
      const lens = (vcam?.obj.m_Lens ?? {}) as { FieldOfView?: number; NearClipPlane?: number; FarClipPlane?: number };
      const co = (board.obj._cameraOffset as Xyz | undefined) ?? { x: 0, y: 5, z: -4 };
      return {
        arena: probe.data,
        ambience: audioRef(world, board.sf, board.obj._ambience),
        music: audioRef(world, board.sf, board.obj._music),
        camera: {
          quaternion: m ? mirrorQuaternion(quatOf(m)) : ([0, 0, 0, 1] as Quat),
          fov: Number(lens.FieldOfView ?? 34),
          near: Number(lens.NearClipPlane ?? 0.1),
          far: Number(lens.FarClipPlane ?? 5000),
          offset: [co.x, co.y, co.z] as Vec3,
          sensitivity: Math.abs(Number(data.ScrollSensitivity ?? 0.004)),
        },
      };
    });
    return { arena: scene.arena, tiles, tileSize, offset: [off.x, off.y, off.z], camera: scene.camera, ambience: scene.ambience, music: scene.music };
  });
}


/** The buffers of an ExpeditionBoardData, each once. */
export function expeditionBoardTransferables(d: ExpeditionBoardData): ArrayBuffer[] {
  const out = new Set(arenaTransferables(d.arena));
  const all = [...d.tiles.empty, d.tiles.battle, d.tiles.deploy, d.tiles.chest, d.tiles.boss];
  for (const t of all) for (const a of [t.model, t.faded, t.marked, t.unlock, t.completed, t.stencil, t.orb, t.animated?.particles]) if (a) for (const b of arenaTransferables(a)) out.add(b);
  return [...out];
}
