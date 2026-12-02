// A battle arena (`env_<name>` scene bundle) as plain data for the main thread (worker side): the scene's static
// meshes with their world matrices, their materials reduced to a main texture and colour, the baked lightmaps, the
// character light, ambient colour and fog of the scene, and the battle camera of its BattleEnvironment.
//
// Everything is in the scene's world space, in three.js terms (mirrored on x, see unity/skeleton.ts). Battle positions
// (x, y) stand on the world's (x, 0, y) and the battle camera prefab stands at the world's origin: the arenas are
// moved and turned to fit that fixed layout (an arena's root carries the offset that puts its battle floor at y = 0;
// measured: env_downtown_area_01's root at (-1.82, 0.09, 4.97) turned 8.6°, its floor's top then at y ≈ 0 and its
// battle floor around the spawn points).
//
// A scene's animated models (an object with an Animator and skinned meshes below it: a creature, a moving prop) are
// built by the unit pipeline (content/unit.ts) and played from their Animator's default state (ArenaData.models);
// nothing below such an object is drawn as a static mesh.
//
// Not kept: particle systems (unless asked for), realtime point / area lights (they are baked into the lightmaps),
// audio, reflection probes. A scene's light probes are read (ArenaData.lightProbes); whoever draws it decides whether
// they light anything: the unit views' stages take them, a battle does not (its units drawn with the arena's probes
// come out far brighter than measured on the device; with the scene's ambient they match).
import type { UnityShader } from "../unity/shader";
import { ShaderTable, type UnityMaterialData } from "./shader-table";
import { decodeMesh, type MeshData } from "../unity/mesh";
import { builtinMesh, builtinMeshName, type BuiltinMeshRef } from "./builtin-meshes";
import { mirrorPosition, mirrorQuaternion, type Quat, type Vec3 } from "../unity/skeleton";
import type { SerializedFile } from "../unity/serialized";
import { cubemapImages, ownImage, textureImage } from "../unity/texture";
import { readCurve, readGradient, readParticles, subEmitterRefs, type ArenaParticles, type Curve, type Gradient, type UnityGradient } from "./particles";
import { extractUnitAt, unitTransferables, type UnitData, type UnitTexture } from "./unit";
import { profileOverrides, readPostVolume, type PostOverrides, type PostVolume } from "./post-volume";
import type { PPtr, World } from "./world";
import { DEFAULT_COMPOSER, type ComposerConfig } from "./plain";
import { cinematicOf, type BlendData, type CinematicData } from "./cinematic";
import type { UvScroll } from "../motion/scrolling-uvs";
import { audioRef, type AudioKey } from "./audio";
import { spriteUvs, type SpriteUvTransform } from "../unity/sprite";
import { cameraLens, type Lens } from "../unity/lens";
import { readLightProbes, type LightProbeSet } from "./light-probes";

export type ArenaGeometry = Pick<MeshData, "positions" | "normals" | "uv" | "uv2" | "colors" | "indices" | "groups"> & {
  /** a built-in mesh of the app package this geometry waits for (empty until its answer resolves it: builtin-meshes.ts) */
  builtinMesh?: BuiltinMeshRef;
};

export interface ArenaMesh {
  name: string;
  /** index into ArenaData.geometries: statically batched renderers share one combined mesh */
  geometry: number;
  /** the submeshes this renderer draws (its range of a combined mesh), in `indices` */
  groups: { start: number; count: number }[];
  /** world matrix (column-major, three.js space) */
  matrix: Float32Array;
  /** material per submesh (the last one repeats) */
  materials: number[];
  /** index into ArenaData.lightmaps, -1 when the renderer is not lightmapped */
  lightmap: number;
  /** the renderer's lightmap scale (xy) and offset (zw), on Unity's lightmap uv */
  lightmapST: [number, number, number, number];
  /** its GameObject's layer (lights light the layers of their culling mask) */
  layer: number;
  /** the renderer blends the light probes (absent: it takes the scene's ambient) */
  lightProbes?: true;
  /** its scrolling texture offsets (its object's scrolling-uv scripts), applied at run time (src/motion/scrolling-uvs.ts) */
  uvScroll?: UvScroll[];
  /** the renderer's shadow casting: 0 off, 1 on, 2 two sided, 3 shadows only */
  castShadows: number;
  /** its object's Transform key, when the builder was asked for them (an animated prefab moves its meshes by it) */
  node?: string;
}

/** A realtime light (baked and area lights only live in the lightmaps), Unity world space. */
export interface ArenaLight {
  /** 0 spot, 1 directional, 2 point */
  type: number;
  /** colour × intensity */
  color: [number, number, number];
  position: [number, number, number];
  /** the light's +z axis */
  forward: [number, number, number];
  range: number;
  spotAngle: number;
  innerSpotAngle: number | null;
  cullingMask: number;
  /** RenderSettings' sun */
  sun: boolean;
  /** the shadows it casts (null: none) */
  shadows: LightShadows | null;
  /** a mixed light's lighting mode (0 indirect only, 1 shadow mask, 2 subtractive); absent: realtime */
  mixed?: number;
}

/** a mixed light's lighting mode from its baking output (absent: not mixed) */
function mixedMode(o: Record<string, unknown>): { mixed?: number } {
  const b = (o.m_BakingOutput as { lightmapBakeMode?: { lightmapBakeType?: number; mixedLightingMode?: number } } | undefined)?.lightmapBakeMode;
  return b?.lightmapBakeType === 1 ? { mixed: Number(b.mixedLightingMode ?? 0) } : {};
}

/** A light's shadow settings */
export interface LightShadows {
  /** 1 hard, 2 soft */
  type: number;
  strength: number;
  /** its own depth and normal bias (used when the light does not take the pipeline's) */
  bias: number;
  normalBias: number;
  nearPlane: number;
  /** the pipeline asset's biases apply (no per-light override) */
  pipelineBias: boolean;
}

/** RenderSettings as the original's programs read them */
export interface ArenaEnvironment {
  /** 0 skybox (the baked ambient probe), 1 gradient, 3 flat colour */
  ambientMode: number;
  /** the flat (or sky) ambient colour (gamma) */
  ambientColor: Vec3;
  /** the baked ambient probe's 27 coefficients (r, g, b × 9), linear; used in skybox mode */
  ambientProbe: number[] | null;
  /** the reflection cube (index into ArenaData.textures, -1 none) and its intensity */
  reflection: { texture: number; intensity: number };
  /** fog: mode 1 linear, 2 exponential, 3 exponential squared */
  fog: { mode: number; color: Vec3; density: number; start: number; end: number } | null;
  /** the shadow colour of subtractive mixed lighting (gamma); absent: the engine's default */
  subtractiveShadowColor?: Vec3;
}

export interface ArenaMaterial {
  name: string;
  /** its shader's name */
  shader: string;
  /** the material as its own shader program reads it (null: the shader has no GLSL ES program: not drawn) */
  unity: ArenaUnityMaterial | null;
}

/** A material's values for its shader's own program (three/unity-material.ts). */
export type ArenaUnityMaterial = UnityMaterialData;


/** A camera of a scene or part: where it stands (three.js space) and its lens. */
/** a stored colour {r, g, b, a} as rgba (black when absent) */
const rgbaOf = (v: unknown): [number, number, number, number] => {
  const c = (v ?? {}) as { r?: number; g?: number; b?: number; a?: number };
  return [Number(c.r ?? 0), Number(c.g ?? 0), Number(c.b ?? 0), Number(c.a ?? 0)];
};

export interface ArenaViewCamera {
  name: string;
  /** its object (the key a cinematic's rig node has for it) */
  node: string;
  /** the order cameras draw in (the highest last, over the others) */
  depth: number;
  position: Vec3;
  quaternion: Quat;
  /** vertical field of view, degrees (perspective) */
  fov: number;
  /** a physical camera's lens (its sensor, gate fit and lens shift decide what it films on a target's shape); absent: a
   *  plain camera keeping `fov` */
  lens?: Lens;
  near: number;
  far: number;
  /** half the view's height in world units when orthographic, else null */
  orthographicSize: number | null;
  /** the colour it clears to (rgba 0..1, as stored) when it clears to a solid colour; null: it clears otherwise (sky, depth, nothing) */
  clearColor?: [number, number, number, number] | null;
  /** the layers it films (a bit per layer; absent: all) */
  cullingMask?: number;
  /** the render target it films into (index into ArenaData.renderTargets; absent: it films the screen) */
  target?: number;
  /**
   * The volumes whose post-processing it runs (a camera filming a render target with post-processing on): those on the
   * layers of its volume mask, global or holding its volume trigger (its trigger object, else the camera) in their
   * box, lowest priority first. Absent: it runs none.
   */
  volumes?: CameraVolume[];
}

/** a volume as a camera's stack holds it: its object, its weight as placed, how much of it reaches the trigger */
export interface CameraVolume {
  node: string;
  weight: number;
  /** its blend distance's share at the trigger (1 inside its box) */
  reach: number;
  priority: number;
  overrides: PostOverrides;
}

/** A render texture of the scene: what a camera of the scene films into and its materials sample. */
export interface ArenaRenderTarget {
  name: string;
  width: number;
  height: number;
  /** how it is sampled past its edges, across and up */
  wrapU: "repeat" | "clamp";
  wrapV: "repeat" | "clamp";
}

/** A line renderer: a strip through points its owner sets, `width` world units wide, drawn with `material`. */
/** A trail renderer: a ribbon left behind its object as it moves (built at run time from the object's places). */
export interface ArenaTrail {
  name: string;
  /** the object it follows (column-major, three.js space, in the built scene or part) */
  matrix: Float32Array;
  material: number;
  /** seconds a point lives */
  time: number;
  /** the least distance between two points */
  minVertexDistance: number;
  /** the width along the trail (0 at the object, 1 at its end), the width multiplier applied */
  width: Curve;
  /** the colour along the trail */
  color: Gradient;
  /** 0 stretch, 1 tile, 2 distribute per segment, 3 repeat per segment */
  textureMode: number;
  /** it leaves points (else it shows what it left) */
  emitting: boolean;
}

export interface ArenaLine {
  name: string;
  material: number;
  /** world units (the width multiplier times the width curve's start) */
  width: number;
  /** 0 stretch, 1 tile, 2 distribute per segment, 3 repeat per segment (u runs 0..1 along each segment) */
  textureMode: number;
  /** the colour gradient's start colour (rgba) */
  color: [number, number, number, number];
  /** its sorting order among the renderers of its layer */
  sortingOrder: number;
}

export interface ArenaCamera {
  position: Vec3;
  quaternion: Quat;
  /** vertical field of view, degrees */
  fov: number;
  /** the camera's composer: how it frames the units (src/cine/battle-composer.ts) */
  composer: ComposerConfig;
  /** the battle camera prefab's cameras (src/cine): the battle camera, the victory cameras, the transition group */
  rig: CinematicData | null;
  /** the scene's camera brain's default blend */
  brainBlend: BlendData | null;
  /** the environment's intro cinematic: its prefab (Assets.cinematic), when the environment has one */
  intro: { bundle: string; prefab: string } | null;
}

/** An animated model of a scene: its object's model (the unit pipeline's), placed under its parent. */
export interface ArenaModel {
  /** its object's name */
  name: string;
  /** its object's Transform key ("file:pathId") */
  node: string;
  /** its parent's world matrix (column-major, three.js space); the model's root node carries its own local placement */
  matrix: Float32Array;
  unit: UnitData;
}

export interface ArenaData {
  name: string;
  geometries: ArenaGeometry[];
  meshes: ArenaMesh[];
  materials: ArenaMaterial[];
  textures: UnitTexture[];
  /** texture indices of the scene's lightmaps, by lightmap index */
  lightmaps: number[];
  /** directional lightmaps (the scene's lightmap mode 1): each lightmap's direction texture (texture index, -1 none) */
  lightmapDirs?: number[];
  /**
   * The scene's global unit rim (its GlobalRimLight component): the colour of the light on its GameObject (rgba, not
   * scaled by the light's intensity), the direction that light points (world space, three.js) and the component's
   * min / max. That light lights nothing itself. null: the scene has none (most battle arenas), so units get no rim.
   */
  rim: { color: [number, number, number, number]; dir: Vec3; min: number; max: number } | null;
  /** the realtime lights */
  lights: ArenaLight[];
  environment: ArenaEnvironment;
  /** the scene's baked light probes (absent: none) */
  lightProbes?: LightProbeSet;
  camera: ArenaCamera | null;
  /** the particle systems drawn (only when the builder was asked for them: see ProbeOptions.particles) */
  particles: ArenaParticles[];
  /** the enabled cameras of the built objects (a part's own cameras: e.g. a tile's camera filming its 3D model) */
  cameras: ArenaViewCamera[];
  /** the line renderers (their points are set at run time: only how they draw is read) */
  lines: ArenaLine[];
  /** the trail renderers (absent: none) */
  trails?: ArenaTrail[];
  /** the materials' shaders with their programs for the materials' keyword sets */
  shaders: UnityShader[];
  /** the render textures its cameras film into and its materials sample (absent: none) */
  renderTargets?: ArenaRenderTarget[];
  /** the post-processing of the scene's global Volume (built from a scene, or set by the caller for a prefab part) */
  post: PostVolume | null;
  /** an effect object's own cameras (its virtual cameras, e.g. an ability camera's rig: src/cine), when it has any */
  cinematic?: CinematicData;
  /**
   * A battle environment's sound (its BattleEnvironment): the clip group played as the music while the battle runs and
   * the ambience layers played as sounds (ambience, weather, layer: those it names). Absent: not a battle environment.
   */
  audio?: { music: AudioKey | null; ambience: AudioKey[] };
  /** where a battle environment puts the target reticle: 1 on the target (centred on it); absent: at its spawn point */
  reticleMode?: number;
  /** the scene's animated models (a scene's build only; absent: none) */
  models?: ArenaModel[];
  skipped: string[];
}

/** Unity class ids of the objects the builders read */
/** a physical camera's lens ({} for a plain camera: its field of view is all) */
const physicalLens = (cam: Record<string, unknown>): { lens?: Lens } => {
  const lens = cameraLens(cam);
  return lens.physical ? { lens } : {};
};

/** a renderer's light probe usage that blends the probes */
const BLEND_PROBES = 1;

export const CLASS = { BoxCollider: 65, GameObject: 1, Transform: 4, Camera: 20, Material: 21, MeshRenderer: 23, Texture2D: 28, MeshFilter: 33, RenderTexture: 84, Cubemap: 89, Animator: 95, LineRenderer: 120, TrailRenderer: 96, RenderSettings: 104, Light: 108, MonoBehaviour: 114, SkinnedMeshRenderer: 137, LightmapSettings: 157, ParticleSystem: 198, ParticleSystemRenderer: 199, SpriteRenderer: 212 } as const;
const RECT_TRANSFORM = 224;
const NO_LIGHTMAP = 65535;

type M4 = Float64Array;
const IDENTITY_M4: M4 = Float64Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

/**
 * How much of a local volume reaches point `p` (engine space) through box collider `b` (its object's world matrix,
 * centre and size): 1 inside, falling to 0 over `blend` outside (distance to the box's nearest point), 0 beyond.
 */
export function boxReach(b: { m: ArrayLike<number>; center: Xyz; size: Xyz }, p: Xyz, blend: number): number {
  const m = b.m;
  // the point in the box object's space: solve m · q = p for the 3x3 part and translation
  const [a, bb, c, d, e, f, g, h, k] = [m[0]!, m[4]!, m[8]!, m[1]!, m[5]!, m[9]!, m[2]!, m[6]!, m[10]!];
  const det = a * (e * k - f * h) - bb * (d * k - f * g) + c * (d * h - e * g);
  if (!det) return 0;
  const x = p.x - m[12]!, y = p.y - m[13]!, z = p.z - m[14]!;
  const q = [
    ((e * k - f * h) * x - (bb * k - c * h) * y + (bb * f - c * e) * z) / det,
    (-(d * k - f * g) * x + (a * k - c * g) * y - (a * f - c * d) * z) / det,
    ((d * h - e * g) * x - (a * h - bb * g) * y + (a * e - bb * d) * z) / det,
  ];
  const ctr = [b.center.x, b.center.y, b.center.z];
  const half = [b.size.x / 2, b.size.y / 2, b.size.z / 2];
  // the nearest point of the box (its own space) back in the world, and how far it is
  const near = q.map((v, i) => Math.min(ctr[i]! + half[i]!, Math.max(ctr[i]! - half[i]!, v)));
  const w = [0, 1, 2].map((r) => m[r]! * near[0]! + m[4 + r]! * near[1]! + m[8 + r]! * near[2]! + m[12 + r]!);
  const dist = Math.hypot(w[0]! - p.x, w[1]! - p.y, w[2]! - p.z);
  if (dist <= 1e-6) return 1;
  return blend > 0 ? Math.max(0, 1 - dist / blend) : 0;
}

function trs(p: { x: number; y: number; z: number }, q: { x: number; y: number; z: number; w: number }, s: { x: number; y: number; z: number }): M4 {
  const { x, y, z, w } = q;
  const m = new Float64Array(16);
  m[0] = (1 - 2 * (y * y + z * z)) * s.x;
  m[1] = 2 * (x * y + z * w) * s.x;
  m[2] = 2 * (x * z - y * w) * s.x;
  m[4] = 2 * (x * y - z * w) * s.y;
  m[5] = (1 - 2 * (x * x + z * z)) * s.y;
  m[6] = 2 * (y * z + x * w) * s.y;
  m[8] = 2 * (x * z + y * w) * s.z;
  m[9] = 2 * (y * z - x * w) * s.z;
  m[10] = (1 - 2 * (x * x + y * y)) * s.z;
  m[12] = p.x;
  m[13] = p.y;
  m[14] = p.z;
  m[15] = 1;
  return m;
}

const identity = (): M4 => trs({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0, w: 1 }, { x: 1, y: 1, z: 1 });

function mul(a: M4, b: M4): M4 {
  const out = new Float64Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    let v = 0;
    for (let k = 0; k < 4; k++) v += a[k * 4 + r]! * b[c * 4 + k]!;
    out[c * 4 + r] = v;
  }
  return out;
}

/**
 * The matrix a particle system draws with: its object's world matrix (scaling mode 0, hierarchy), or (1, local) that
 * matrix with only the object's own scale, its parents' scale left out (a system under a model scaled 19 times keeps
 * the sizes it was made with). Shape mode (2) is drawn as hierarchy.
 */
export function particleMatrix(world: M4, scalingMode: number, local: { x: number; y: number; z: number }): M4 {
  if (scalingMode !== 1) return world;
  const out = Float64Array.from(world);
  for (const [c, s] of [[0, local.x], [1, local.y], [2, local.z]] as const) {
    const len = Math.hypot(world[c * 4]!, world[c * 4 + 1]!, world[c * 4 + 2]!) || 1;
    for (let r = 0; r < 3; r++) out[c * 4 + r] = (world[c * 4 + r]! / len) * s;
  }
  return out;
}

/** S·M·S with S = diag(-1, 1, 1, 1): a Unity matrix in three.js space */
function mirror(m: M4): Float32Array {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) out[c * 4 + r] = (r === 0 ? -1 : 1) * (c === 0 ? -1 : 1) * m[c * 4 + r]!;
  return out;
}

interface Obj {
  sf: SerializedFile;
  pathId: bigint;
  classId: number | undefined;
  obj: Record<string, unknown>;
}

interface Xyz {
  x: number;
  y: number;
  z: number;
  w?: number;
}

/** The arena of an `env_*` scene bundle (loaded with its dependencies). Throws when it holds no scene. */
export function extractArena(world: World, bundle: string): ArenaData {
  return new ArenaBuilder(world, bundle, undefined, undefined, false, false, undefined, true).build();
}

/**
 * The meshes of one object of a loaded bundle and everything under it (a part of a prefab, e.g. a board tile's model),
 * in the space of the object's parent: the object's own local placement is kept, its parents' is not.
 */
export function extractObjectArena(world: World, sf: SerializedFile, transformPathId: bigint, name: string, options: Pick<ProbeOptions, "particles" | "activate"> & { nodes?: boolean; atOrigin?: boolean } = {}): ArenaData {
  return new ArenaBuilder(world, name, { sf, pathId: transformPathId, atOrigin: options.atOrigin ?? false }, options.activate, options.particles, options.nodes).build();
}

/** What else a scene's own script needs besides its arena: its components and the world matrices of its objects. */
export interface SceneProbe {
  data: ArenaData;
  /** the first enabled MonoBehaviour of an active object running the script `name`, with the file it is read in */
  behaviour(name: string): { sf: SerializedFile; obj: Record<string, unknown> } | null;
  /** an object a PPtr (read in `sf`) points at */
  resolve(sf: SerializedFile, pptr: PPtr): { sf: SerializedFile; pathId: bigint; obj: Record<string, unknown> } | null;
  /**
   * the world matrix (Unity space, column-major) of an active object, by a PPtr (read in `sf`) to its Transform or to
   * any of its components; null when it is inactive or not in the loaded bundles
   */
  matrixOf(sf: SerializedFile, pptr: PPtr): Float64Array | null;
  /** the same transform's world matrix whether it is active or not (null only when it is not in the loaded bundles) */
  placementOf(sf: SerializedFile, pptr: PPtr): Float64Array | null;
  /** the key ("file:pathId") of the Transform a PPtr (read in `sf`) points at, or of the Transform of the component it points at */
  transformKey(sf: SerializedFile, pptr: PPtr): string | null;
  /** the built objects' Transforms: their parent's key (none for a root), by key */
  parentOf: ReadonlyMap<string, string>;
  /** the built objects' world matrices (Unity space, column-major) by Transform key */
  worldOf: ReadonlyMap<string, Float64Array>;
  /** the Transform key of each of `data.meshes`, and whether it draws a statically batched range (a batched mesh never moves) */
  meshNodes: readonly { node: string; batched: boolean }[];
  /** every enabled MonoBehaviour of the built objects, with its script name and its Transform's key */
  behaviours: readonly { script: string; node: string; sf: SerializedFile; obj: Record<string, unknown> }[];
}

export interface ProbeOptions {
  /**
   * inactive GameObjects to build as if active (by their Transform's key): a scene script switches them on at run time
   * (e.g. one of several variants). Only their renderers and scripts are kept, never their lights.
   */
  activate?: ReadonlySet<string>;
  /** also read the particle systems (the views' stages and worlds whose look depends on them) */
  particles?: boolean;
  /** objects (by their Transform's key) not built, nor anything under them: a scene script moves them (built apart) */
  skip?: ReadonlySet<string>;
  /** record each mesh's and particle system's object (ArenaMesh.node, ArenaParticles.node) */
  nodes?: boolean;
}

/** The arena of a scene bundle, and a probe into the scene for the script that runs it (e.g. a tower's scene). */
export function probeScene(world: World, bundle: string, options: ProbeOptions = {}): SceneProbe {
  const b = new ArenaBuilder(world, bundle, undefined, options.activate, options.particles, options.nodes ?? false, options.skip, true);
  const data = b.build();
  const transformOf = (sf: SerializedFile, pptr: PPtr): { sf: SerializedFile; pathId: bigint } | null => {
    const r = world.resolve(sf, pptr);
    if (!r) return null;
    const classId = r.sf.objects.get(r.pathId)?.classId;
    if (classId === CLASS.Transform || classId === RECT_TRANSFORM) return r;
    // a GameObject, or a component of one: the GameObject's first component is its Transform
    const go = classId === CLASS.GameObject ? r : world.resolve(r.sf, world.read(r.sf, r.pathId).m_GameObject as PPtr);
    const first = go && (world.read(go.sf, go.pathId).m_Component as { component: PPtr }[])[0]?.component;
    return go && first ? world.resolve(go.sf, first) : null;
  };
  return {
    transformKey: (sf, pptr) => {
      const t = transformOf(sf, pptr);
      return t ? `${t.sf.name}:${t.pathId}` : null;
    },
    parentOf: b.parentOf,
    worldOf: b.worldOf,
    meshNodes: b.meshNodes,
    behaviours: b.behaviours,
    data,
    behaviour: (name) => b.scripts.get(name) ?? null,
    resolve: (sf, pptr) => {
      const r = world.resolve(sf, pptr);
      return r ? { ...r, obj: world.read(r.sf, r.pathId) } : null;
    },
    matrixOf: (sf, pptr) => {
      const t = transformOf(sf, pptr);
      return t ? (b.worldOf.get(`${t.sf.name}:${t.pathId}`) ?? null) : null;
    },
    placementOf: (sf, pptr) => {
      const t = transformOf(sf, pptr);
      return t ? b.placementOf(t.sf, t.pathId) : null;
    },
  };
}

/** The buffers of an ArenaData, each once. */
export function arenaTransferables(d: ArenaData): ArrayBuffer[] {
  const out = new Set<ArrayBuffer>();
  const add = (a: ArrayBufferView | undefined) => a && out.add(a.buffer as ArrayBuffer);
  for (const g of d.geometries) for (const a of [g.positions, g.normals, g.uv, g.uv2, g.colors, g.indices]) add(a);
  for (const m of d.meshes) add(m.matrix);
  for (const t of d.textures) {
    add(t.rgba);
    for (const g of t.gpu ?? []) for (const l of g.levels) add(l);
  }
  for (const p of d.particles) add(p.matrix);
  for (const m of d.models ?? []) {
    add(m.matrix);
    for (const b of unitTransferables(m.unit)) out.add(b);
  }
  return [...out];
}

class ArenaBuilder {
  private readonly materials: ArenaMaterial[] = [];
  private readonly materialIndex = new Map<string, number | null>();
  private readonly shaderTable: ShaderTable;
  private readonly textures: UnitTexture[] = [];
  private readonly textureIndex = new Map<string, number>();
  private readonly renderTargets: ArenaRenderTarget[] = [];
  private readonly targetIndex = new Map<string, number>();
  private readonly meshes: ArenaMesh[] = [];
  private readonly geometries: ArenaGeometry[] = [];
  /** geometry index by Mesh key; null: the mesh did not decode */
  private readonly geometryIndex = new Map<string, number | null>();
  private readonly skipped: string[] = [];
  private readonly lights: (ArenaLight & { key: string })[] = [];
  private readonly models: ArenaModel[] = [];
  private rim: ArenaData["rim"] = null;
  /** world matrices of the active transforms ("file:pathId"), for scene scripts (probeScene) */
  readonly worldOf = new Map<string, M4>();
  /** the first enabled MonoBehaviour of each script on an active object */
  readonly scripts = new Map<string, { sf: SerializedFile; obj: Record<string, unknown> }>();
  /** parent Transform key by Transform key, for the built objects */
  readonly parentOf = new Map<string, string>();
  /** per mesh: its Transform's key and whether it is a statically batched range */
  readonly meshNodes: { node: string; batched: boolean }[] = [];
  /** every enabled MonoBehaviour of a built object */
  readonly behaviours: { script: string; node: string; sf: SerializedFile; obj: Record<string, unknown> }[] = [];
  /** every enabled Volume of a built object: its layer and its enabled box colliders (their object's world matrix) */
  private readonly volumes: { node: string; sf: SerializedFile; obj: Record<string, unknown>; layer: number; boxes: { m: M4; center: Xyz; size: Xyz }[] }[] = [];
  /** the filming cameras' pipeline data: their volume mask, trigger and whether they run post-processing */
  private readonly cameraData = new Map<string, { mask: number; trigger: string | null; post: boolean; at: M4 }>();

  constructor(
    private readonly world: World,
    private readonly bundle: string,
    /**
     * an object's transform to build from instead of the scene's roots (a prefab part: no lightmaps, no settings);
     * `atOrigin`: its own local placement left out (a copy whose placement the code resets)
     */
    private readonly root?: { sf: SerializedFile; pathId: bigint; atOrigin?: boolean },
    /** inactive objects (Transform keys) built as if active: their renderers and scripts, not their lights */
    private readonly activate: ReadonlySet<string> = new Set(),
    /** read the particle systems too */
    private readonly withParticles = false,
    /** record each mesh's object (ArenaMesh.node) */
    private readonly withNodes = false,
    /** objects not built (with their subtrees) */
    private readonly skip: ReadonlySet<string> = new Set(),
    /** a scene's build: its animated models are built as models (a part's owner builds its own) */
    private readonly withModels = false,
  ) {
    this.shaderTable = new ShaderTable(world);
  }

  private key(sf: SerializedFile, pathId: bigint): string {
    return `${sf.name}:${pathId}`;
  }

  /**
   * A transform's world matrix whether its objects are active or not: a built one's as built, any other composed from
   * its parents' placements (a marker under a switched-off object still stands where it is placed).
   */
  placementOf(sf: SerializedFile, pathId: bigint): M4 {
    const known = this.worldOf.get(this.key(sf, pathId));
    if (known) return known;
    const classId = sf.objects.get(pathId)?.classId;
    const tr: Obj = { sf, pathId, classId, obj: this.world.read(sf, pathId) };
    const t = tr.obj as { m_LocalPosition: Xyz; m_LocalRotation: Required<Xyz>; m_LocalScale: Xyz; m_Father: PPtr };
    const father = t.m_Father.pathId === 0n ? null : this.at(sf, t.m_Father);
    const parent = father ? this.placementOf(father.sf, father.pathId) : IDENTITY_M4;
    return mul(parent, trs(rectLocalPosition(tr, father ?? undefined) ?? t.m_LocalPosition, t.m_LocalRotation, t.m_LocalScale));
  }

  private at(sf: SerializedFile, pptr: PPtr): Obj | null {
    const r = this.world.resolve(sf, pptr);
    return r ? { ...r, classId: r.sf.objects.get(r.pathId)?.classId, obj: this.world.read(r.sf, r.pathId) } : null;
  }

  private components(go: Obj): Obj[] {
    return (go.obj.m_Component as { component: PPtr }[]).flatMap((c) => this.at(go.sf, c.component) ?? []);
  }

  build(): ArenaData {
    // the scene file: the one with the scene's settings (a scene bundle's shared assets file holds prefabs' objects too)
    const hasClass = (sf: SerializedFile, id: number) => [...sf.objects.values()].some((o) => o.classId === id);
    const files = this.root ? [] : this.world.filesOf(this.bundle);
    const scene = this.root?.sf ?? files.find((sf) => hasClass(sf, CLASS.RenderSettings)) ?? files.find((sf) => hasClass(sf, CLASS.GameObject));
    if (!scene) throw new Error(`${this.bundle}: no scene`);
    const roots: Obj[] = [];
    let renderSettings: Record<string, unknown> | undefined;
    let lightmapSettings: Record<string, unknown> | undefined;
    if (this.root) {
      const { sf, pathId } = this.root;
      roots.push({ sf, pathId, classId: sf.objects.get(pathId)?.classId, obj: this.world.read(sf, pathId) });
    }
    for (const [pathId, o] of this.root ? [] : scene.objects) {
      if (o.classId === CLASS.Transform) {
        const t = this.world.read(scene, pathId);
        if ((t.m_Father as PPtr).pathId === 0n) roots.push({ sf: scene, pathId, classId: o.classId, obj: t });
      } else if (o.classId === CLASS.RenderSettings) renderSettings = this.world.read(scene, pathId);
      else if (o.classId === CLASS.LightmapSettings) lightmapSettings = this.world.read(scene, pathId);
    }

    const renderers: { go: Obj; comps: Obj[]; worldM: M4; node: string }[] = [];
    const lineRenderers: { go: Obj; line: Obj }[] = [];
    const trailRenderers: { go: Obj; trail: Obj; worldM: M4 }[] = [];
    const cameras: ArenaViewCamera[] = [];
    const emitters: { go: Obj; comps: Obj[]; worldM: M4; node: string; localScale: Xyz }[] = [];
    const takeEmitter = (go: Obj, comps: Obj[], m: M4, node: string, localScale: Xyz) => {
      if (this.withParticles && comps.some((c) => c.classId === CLASS.ParticleSystem) && comps.some((c) => c.classId === CLASS.ParticleSystemRenderer && enabled(c.obj))) emitters.push({ go, comps, worldM: m, node, localScale });
    };
    let camPrefab: PPtr | null = null;
    let camSf: SerializedFile | null = null;
    let heightOffset = 0;
    let intro: ArenaCamera["intro"] = null;
    let audio: ArenaData["audio"];
    let reticleMode = 0;
    const walk = (tr: Obj, parent: M4, active: boolean, parentObj?: Obj, forced = false /* below a switched-on object */) => {
      const t = tr.obj as { m_LocalPosition: Xyz; m_LocalRotation: Required<Xyz>; m_LocalScale: Xyz; m_Children: PPtr[]; m_GameObject: PPtr };
      // a built part's own object counts as active: its owner shows it when it needs it (a tile's faded model)
      const isRoot = this.root !== undefined && tr.sf === this.root.sf && tr.pathId === this.root.pathId;
      const m = isRoot && this.root?.atOrigin ? parent : mul(parent, trs(rectLocalPosition(tr, parentObj) ?? t.m_LocalPosition, t.m_LocalRotation, t.m_LocalScale));
      const go = this.at(tr.sf, t.m_GameObject);
      if (!go) return;
      const key = this.key(tr.sf, tr.pathId);
      if (this.skip.has(key)) return;
      const switchedOn = this.activate.has(key);
      const on = active && (isRoot || switchedOn || (go.obj.m_IsActive !== false && go.obj.m_IsActive !== 0));
      if (!on) return; // an inactive GameObject hides its subtree
      const inForced = forced || switchedOn;
      this.worldOf.set(key, m);
      if (parentObj) this.parentOf.set(key, this.key(parentObj.sf, parentObj.pathId));
      const comps = this.components(go);
      if (this.withModels && comps.some((c) => c.classId === CLASS.Animator) && this.skinnedBelow(tr)) {
        // an animated model: drawn by the unit pipeline, with everything under it
        this.model(go, key, parent);
        return;
      }
      for (const c of comps) {
        if (c.classId !== CLASS.MonoBehaviour || !enabled(c.obj)) continue;
        const script = this.world.scriptName(c.sf, c.obj);
        if (script && !this.scripts.has(script) && !inForced) this.scripts.set(script, { sf: c.sf, obj: c.obj });
        if (script) this.behaviours.push({ script, node: key, sf: c.sf, obj: c.obj });
        if (script === "Volume") {
          const boxes = comps.filter((b) => b.classId === CLASS.BoxCollider && enabled(b.obj)).map((b) => ({ m, center: b.obj.m_Center as Xyz, size: b.obj.m_Size as Xyz }));
          this.volumes.push({ node: key, sf: c.sf, obj: c.obj, layer: Number(go.obj.m_Layer ?? 0), boxes });
        }
        if (script === "UniversalAdditionalCameraData") {
          const t = c.obj.m_VolumeTrigger as PPtr | undefined;
          this.cameraData.set(key, {
            mask: Number((c.obj.m_VolumeLayerMask as { m_Bits?: number } | undefined)?.m_Bits ?? 1) >>> 0,
            trigger: t && t.pathId !== 0n ? this.key(c.sf, t.pathId) : null,
            post: !!c.obj.m_RenderPostProcessing,
            at: m,
          });
        }
      }
      if (inForced) {
        // a switched-on variant: its renderers and children only
        for (const c of comps) if ((c.classId === CLASS.MeshRenderer || c.classId === CLASS.SpriteRenderer) && enabled(c.obj)) renderers.push({ go, comps, worldM: m, node: key });
        takeEmitter(go, comps, m, key, t.m_LocalScale);
        for (const child of t.m_Children) {
          const ct = this.at(tr.sf, child);
          if (ct) walk(ct, m, on, tr, true);
        }
        return;
      }
      // a GlobalRimLight turns its GameObject's light off and hands its colour and direction to the units' rim
      const rimLight = comps.find((c) => c.classId === CLASS.MonoBehaviour && enabled(c.obj) && this.world.scriptName(c.sf, c.obj) === "GlobalRimLight");
      const ownLight = comps.find((c) => c.classId === CLASS.Light);
      if (rimLight && ownLight && !this.rim) {
        const col = ownLight.obj.m_Color as { r: number; g: number; b: number; a?: number };
        const len = Math.hypot(m[8]!, m[9]!, m[10]!) || 1;
        const num = (v: unknown, d: number) => (typeof v === "number" ? v : d);
        this.rim = {
          color: [col.r, col.g, col.b, col.a ?? 1],
          dir: [-m[8]! / len, m[9]! / len, m[10]! / len], // a light points along its +z; mirrored
          min: num(rimLight.obj._rimMin, 0.95),
          max: num(rimLight.obj._rimMax, 1),
        };
      }
      for (const c of comps) {
        if (c.classId === CLASS.MonoBehaviour && this.world.scriptName(c.sf, c.obj) === "BattleEnvironment" && !camPrefab) {
          camPrefab = c.obj._battleCamPrefab as PPtr;
          camSf = c.sf;
          if (typeof c.obj._cameraHeightOffset === "number") heightOffset = c.obj._cameraHeightOffset;
          if (typeof c.obj._reticleMode === "number") reticleMode = c.obj._reticleMode;
          intro = this.prefabOf(c.sf, c.obj._introCinematic as PPtr | undefined);
          const ref = (f: string) => audioRef(this.world, c.sf, c.obj[f]);
          audio = { music: ref("_mainAudio"), ambience: ["_ambience", "_ambientWeather", "_ambientLayer"].flatMap((f) => ref(f) ?? []) };
        }
        if (c.classId === CLASS.Light && !rimLight && enabled(c.obj)) this.realtimeLight(c, m, comps);
        if ((c.classId === CLASS.MeshRenderer || c.classId === CLASS.SpriteRenderer) && enabled(c.obj)) renderers.push({ go, comps, worldM: m, node: key });
        if (c.classId === CLASS.LineRenderer && enabled(c.obj)) lineRenderers.push({ go, line: c });
        if (c.classId === CLASS.TrailRenderer && enabled(c.obj)) trailRenderers.push({ go, trail: c, worldM: m });
        if (c.classId === CLASS.Camera && enabled(c.obj))
          cameras.push({
            name: String(go.obj.m_Name),
            node: key,
            depth: Number(c.obj.m_Depth ?? 0),
            position: mirrorPosition({ x: m[12]!, y: m[13]!, z: m[14]! }),
            quaternion: mirrorQuaternion(quatOf(m)),
            fov: Number(c.obj["field of view"] ?? 60),
            ...physicalLens(c.obj),
            near: Number(c.obj["near clip plane"] ?? 0.3),
            far: Number(c.obj["far clip plane"] ?? 1000),
            orthographicSize: c.obj.orthographic ? Number(c.obj["orthographic size"] ?? 5) : null,
            clearColor: Number(c.obj.m_ClearFlags ?? 1) === 2 ? rgbaOf(c.obj.m_BackGroundColor) : null,
            cullingMask: Number((c.obj.m_CullingMask as { m_Bits?: number } | undefined)?.m_Bits ?? 0xffffffff) >>> 0,
            ...targetOf(this.renderTarget(c.sf, c.obj.m_TargetTexture as PPtr | undefined)),
          });
      }
      takeEmitter(go, comps, m, key, t.m_LocalScale);
      for (const child of t.m_Children) {
        const ct = this.at(tr.sf, child);
        if (ct) walk(ct, m, on, tr);
      }
    };
    for (const r of roots) walk(r, identity(), true);


    const lightmaps: number[] = [];
    const lightmapDirs: number[] = [];
    // directional lightmaps: each lightmap's dominant direction beside it
    const directional = Number(lightmapSettings?.m_LightmapsMode ?? 0) === 1;
    for (const lm of (lightmapSettings?.m_Lightmaps as { m_Lightmap: PPtr; m_DirLightmap?: PPtr }[] | undefined) ?? []) {
      lightmaps.push(this.texture(scene, lm.m_Lightmap) ?? -1);
      lightmapDirs.push(directional && lm.m_DirLightmap && lm.m_DirLightmap.pathId !== 0n ? (this.texture(scene, lm.m_DirLightmap) ?? -1) : -1);
    }

    for (const r of renderers) this.mesh(r.go, r.comps, r.worldM, lightmaps, r.node);
    const particles: ArenaParticles[] = [];
    /** each read system's ParticleSystem (by file and path id) and its sub-emitter references, to link them below */
    const systemKeys = new Map<SerializedFile, Map<bigint, number>>();
    const subRefs: { index: number; sf: SerializedFile; refs: ReturnType<typeof subEmitterRefs> }[] = [];
    for (const e of emitters) {
      const label = String(e.go.obj.m_Name);
      const ps = e.comps.find((c) => c.classId === CLASS.ParticleSystem)!;
      const renderer = e.comps.find((c) => c.classId === CLASS.ParticleSystemRenderer)!;
      const material = this.material(renderer.sf, (renderer.obj.m_Materials as PPtr[])[0] ?? { fileId: 0, pathId: 0n });
      const read =
        material === null
          ? `${label}: no particle material loaded`
          : readParticles(label, ps.obj, renderer.obj, mirror(particleMatrix(e.worldM, Number(ps.obj.scalingMode ?? 0), e.localScale)), material, { modules: true, modes: { mesh: (p) => this.particleMesh(renderer.sf, p as PPtr) } });
      if (typeof read === "string") this.skipped.push(read);
      else {
        // the trails draw with the renderer's second material
        const trailRef = read.trails ? (renderer.obj.m_Materials as PPtr[])[1] : undefined;
        const trailMaterial = trailRef ? this.material(renderer.sf, trailRef) : null;
        let inFile = systemKeys.get(ps.sf);
        if (!inFile) systemKeys.set(ps.sf, (inFile = new Map()));
        inFile.set(ps.pathId, particles.length);
        const refs = subEmitterRefs(ps.obj);
        if (refs.length) subRefs.push({ index: particles.length, sf: ps.sf, refs });
        particles.push({ ...read, ...this.uvScrolls(e.comps), ...(trailMaterial !== null ? { trailMaterial } : {}), ...(this.withNodes ? { node: e.node } : {}) });
      }
    }
    // sub-emitters: a parent's links to the systems it plays, and each such system marked as played by its parents
    for (const { index, sf, refs } of subRefs) {
      const links = refs.flatMap((r) => {
        const target = this.at(sf, r.emitter as PPtr);
        const system = target ? systemKeys.get(target.sf)?.get(target.pathId) : undefined;
        return system === undefined ? [] : [{ system, type: r.type, inherit: r.inherit, probability: r.probability }];
      });
      if (!links.length) continue;
      particles[index]!.subEmitters = links;
      for (const l of links) (particles[l.system]!.subEmitterOf ??= []).push(index);
    }

    const trails: ArenaTrail[] = [];
    for (const { go, trail, worldM } of trailRenderers) {
      const material = this.material(trail.sf, (trail.obj.m_Materials as PPtr[])[0] ?? { fileId: 0, pathId: 0n });
      if (material === null) {
        this.skipped.push(`${String(go.obj.m_Name)}: no trail material loaded`);
        continue;
      }
      const p = trail.obj.m_Parameters as { widthMultiplier?: number; widthCurve?: { m_Curve: never[] }; textureMode?: number; colorGradient: UnityGradient };
      trails.push({
        name: String(go.obj.m_Name),
        matrix: mirror(worldM),
        material,
        time: Number(trail.obj.m_Time ?? 5),
        minVertexDistance: Number(trail.obj.m_MinVertexDistance ?? 0.1),
        width: readCurve(p.widthCurve, p.widthMultiplier ?? 1),
        color: readGradient(p.colorGradient),
        textureMode: p.textureMode ?? 0,
        emitting: trail.obj.m_Emitting !== false && trail.obj.m_Emitting !== 0,
      });
    }

    const lines: ArenaLine[] = [];
    for (const { go, line } of lineRenderers) {
      const material = this.material(line.sf, (line.obj.m_Materials as PPtr[])[0] ?? { fileId: 0, pathId: 0n });
      if (material === null) {
        this.skipped.push(`${String(go.obj.m_Name)}: no line material loaded`);
        continue;
      }
      const p = line.obj.m_Parameters as { widthMultiplier?: number; widthCurve?: { m_Curve?: { value: number }[] }; textureMode?: number; colorGradient?: { key0?: Rgba } };
      const c = p.colorGradient?.key0;
      lines.push({
        name: String(go.obj.m_Name),
        material,
        width: (p.widthMultiplier ?? 1) * (p.widthCurve?.m_Curve?.[0]?.value ?? 1),
        textureMode: p.textureMode ?? 0,
        color: c ? [c.r, c.g, c.b, c.a] : [1, 1, 1, 1],
        sortingOrder: Number(line.obj.m_SortingOrder ?? 0),
      });
    }

    const environment = this.environment(scene, renderSettings);
    for (const cam of cameras) if (cam.target !== undefined) this.cameraVolumes(cam);
    const lightProbes = this.root ? null : readLightProbes(this.world, scene, lightmapSettings);

    return {
      name: this.bundle,
      geometries: this.geometries,
      meshes: this.meshes,
      materials: this.materials,
      textures: this.textures,
      lightmaps,
      ...(lightmapDirs.some((d) => d >= 0) ? { lightmapDirs } : {}),
      rim: this.rim,
      lights: this.lights.map(({ key, ...l }) => ({ ...l, sun: key === environment.sun })),
      environment: environment.data,
      ...(lightProbes ? { lightProbes } : {}),
      camera: camPrefab && camSf ? this.camera(camSf, camPrefab, heightOffset, intro) : null,
      particles,
      cameras,
      lines,
      ...(trails.length ? { trails } : {}),
      shaders: this.shaderTable.shaders,
      ...(this.renderTargets.length ? { renderTargets: this.renderTargets } : {}),
      post: readPostVolume(this.world, this.behaviours.filter((b) => b.script === "Volume")),
      ...(audio ? { audio } : {}),
      ...(reticleMode ? { reticleMode } : {}),
      ...(this.models.length ? { models: this.models } : {}),
      skipped: this.skipped,
    };
  }

  /** whether a skinned renderer is on the object of Transform `tr` or anything under it */
  private skinnedBelow(tr: Obj): boolean {
    const t = tr.obj as { m_GameObject: PPtr; m_Children: PPtr[] };
    const go = this.at(tr.sf, t.m_GameObject);
    if (go && this.components(go).some((c) => c.classId === CLASS.SkinnedMeshRenderer)) return true;
    return t.m_Children.some((c) => {
      const ct = this.at(tr.sf, c);
      return ct !== null && this.skinnedBelow(ct);
    });
  }

  /** the animated model on `go` (its Transform's key `node`, its parent's world matrix `parent`), by the unit pipeline */
  private model(go: Obj, node: string, parent: M4): void {
    const name = String(go.obj.m_Name);
    try {
      this.models.push({ name, node, matrix: mirror(parent), unit: extractUnitAt(this.world, go.sf, go.pathId) });
    } catch (e) {
      this.skipped.push(`${name}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /** the prefab (bundle and container name) whose root holds the component `p` points at */
  private prefabOf(sf: SerializedFile, p: PPtr | undefined): ArenaCamera["intro"] {
    const c = p && p.pathId ? this.at(sf, p) : null;
    const go = c && this.at(c.sf, c.obj.m_GameObject as PPtr);
    if (!go) return null;
    const bundle = this.world.bundleOf(go.sf);
    for (const f of this.world.filesOf(bundle))
      for (const o of f.objects.values()) {
        if (o.classId !== 142) continue;
        for (const [path, info] of this.world.read(f, o.pathId).m_Container as [string, { asset: PPtr }][]) {
          const r = this.world.resolve(f, info.asset);
          if (r && r.sf === go.sf && r.pathId === go.pathId && path.endsWith(".prefab")) return { bundle, prefab: path.slice(path.lastIndexOf("/") + 1, -7) };
        }
      }
    return null;
  }

  /** the battle camera prefab's virtual camera ("CM vcam - Battle"): its pose below the prefab root, lens and composer */
  private camera(sf: SerializedFile, prefab: PPtr, heightOffset: number, intro: ArenaCamera["intro"]): ArenaCamera | null {
    const behaviour = this.at(sf, prefab);
    if (!behaviour) {
      this.skipped.push("battle camera prefab: not in the loaded bundles");
      return null;
    }
    const vcamRef = behaviour.obj._battleCam as PPtr | undefined;
    const vcam = vcamRef ? this.at(behaviour.sf, vcamRef) : null;
    const vgo = vcam && this.at(vcam.sf, vcam.obj.m_GameObject as PPtr);
    const rootGo = this.at(behaviour.sf, behaviour.obj.m_GameObject as PPtr);
    if (!vcam || !vgo || !rootGo) return null;
    const transformOf = (go: Obj) => this.components(go).find((c) => c.classId === CLASS.Transform)!;
    // the vcam's matrix up to the prefab's root (the root stands at the world's origin)
    let m = identity();
    let t: Obj | null = transformOf(vgo);
    const rootT = transformOf(rootGo);
    while (t && !(t.sf === rootT.sf && t.pathId === rootT.pathId)) {
      const o = t.obj as { m_LocalPosition: Xyz; m_LocalRotation: Required<Xyz>; m_LocalScale: Xyz; m_Father: PPtr };
      m = mul(trs(o.m_LocalPosition, o.m_LocalRotation, o.m_LocalScale), m);
      t = o.m_Father.pathId === 0n ? null : this.at(t.sf, o.m_Father);
    }
    const lens = vcam.obj.m_Lens as { FieldOfView?: number } | undefined;
    // the composer sits on the vcam's pipeline child
    const composer: ComposerConfig = { ...DEFAULT_COMPOSER, heightModifier: heightOffset };
    const owner = vcam.obj.m_ComponentOwner as PPtr | undefined;
    const pipeT = owner && this.at(vcam.sf, owner);
    const pipeGo = pipeT && (pipeT.classId === CLASS.Transform ? this.at(pipeT.sf, pipeT.obj.m_GameObject as PPtr) : null);
    for (const c of pipeGo ? this.components(pipeGo) : []) {
      if (typeof c.obj._groupFramingSize !== "number") continue;
      const n = (k: string, d: number) => (typeof c.obj[k] === "number" ? (c.obj[k] as number) : d);
      Object.assign(composer, {
        framing: n("_groupFramingSize", composer.framing),
        frameDamping: n("_frameDamping", composer.frameDamping),
        minFov: n("_minimumFOV", composer.minFov),
        maxFov: n("_maximumFOV", composer.maxFov),
        focusWeight: n("_focusWeight", composer.focusWeight),
        unitHeight: n("_unitHeight", composer.unitHeight),
        unitRadius: n("_unitRadius", composer.unitRadius),
        screenX: n("m_ScreenX", composer.screenX),
        screenY: n("m_ScreenY", composer.screenY),
        horizontalDamping: n("m_HorizontalDamping", composer.horizontalDamping),
        verticalDamping: n("m_VerticalDamping", composer.verticalDamping),
      });
    }
    // position and rotation of m, mirrored
    const pos = { x: m[12]!, y: m[13]!, z: m[14]! };
    const q = quatOf(m);
    const brain = this.behaviours.find((b) => b.script === "CinemachineBrain")?.obj.m_DefaultBlend as { m_Style?: number; m_Time?: number } | undefined;
    return {
      position: mirrorPosition(pos),
      quaternion: mirrorQuaternion(q),
      fov: lens?.FieldOfView ?? 60,
      composer,
      rig: cinematicOf(this.world, { sf: rootGo.sf as SerializedFile, pathId: rootGo.pathId as bigint }),
      brainBlend: brain ? { style: Number(brain.m_Style ?? 0), time: Number(brain.m_Time ?? 0), curve: null } : null,
      intro,
    };
  }

  private mesh(go: Obj, comps: Obj[], m: M4, lightmaps: number[], node: string): void {
    const label = String(go.obj.m_Name);
    const sprite = comps.find((c) => c.classId === CLASS.SpriteRenderer);
    if (sprite && !comps.some((c) => c.classId === CLASS.MeshRenderer)) return this.sprite(go, sprite, m, node);
    const renderer = comps.find((c) => c.classId === CLASS.MeshRenderer)!;
    const filter = comps.find((c) => c.classId === CLASS.MeshFilter);
    const meshRef = filter?.obj.m_Mesh as PPtr | undefined;
    const meshAt = filter && meshRef && this.at(filter.sf, meshRef);
    const builtin = !meshAt && filter && meshRef ? builtinMeshName(filter.sf, meshRef) : null;
    if (!meshAt && !builtin) {
      this.skipped.push(`${label}: mesh not in the loaded bundles`);
      return;
    }
    const materials = (renderer.obj.m_Materials as PPtr[]).map((p) => this.material(renderer.sf, p));
    if (!materials.length || materials.every((x) => x === null)) {
      this.skipped.push(`${label}: no material loaded`);
      return;
    }
    const meshKey = meshAt ? this.key(meshAt.sf, meshAt.pathId) : `builtin:${builtin}`;
    let gi = this.geometryIndex.get(meshKey);
    if (gi === undefined) {
      try {
        gi = this.geometries.length;
        if (meshAt) {
          const d = decodeMesh(meshAt.obj, (name) => this.world.resource(name));
          this.geometries.push({ positions: d.positions, normals: d.normals, uv: d.uv, uv2: d.uv2, colors: d.colors, indices: d.indices, groups: d.groups });
        } else this.geometries.push(builtinMesh(builtin!));
      } catch (e) {
        this.skipped.push(`${label}: ${e instanceof Error ? e.message : String(e)}`);
        gi = null;
      }
      this.geometryIndex.set(meshKey, gi);
    }
    if (gi === null) return;
    const data = this.geometries[gi]!;
    // a statically batched renderer draws a range of the combined mesh's submeshes
    const sub = renderer.obj.m_StaticBatchInfo as { firstSubMesh: number; subMeshCount: number } | undefined;
    let groups = data.groups;
    let matrix = mirror(m);
    const batched = !!sub && sub.subMeshCount > 0;
    if (sub && sub.subMeshCount > 0) {
      groups = data.groups.slice(sub.firstSubMesh, sub.firstSubMesh + sub.subMeshCount);
      matrix = mirror(identity()); // a combined mesh is in world space
    }
    const lmIndex = renderer.obj.m_LightmapIndex as number;
    const st = renderer.obj.m_LightmapTilingOffset as Xyz | undefined;
    const lightmap = lmIndex !== NO_LIGHTMAP && lmIndex < lightmaps.length && lightmaps[lmIndex]! >= 0 && data.uv2 ? lmIndex : -1;
    this.meshNodes.push({ node, batched });
    this.meshes.push({
      name: label,
      geometry: gi,
      groups,
      matrix,
      materials: materials.map((x) => x ?? -1),
      lightmap,
      lightmapST: st ? [st.x, st.y, st.z, st.w ?? 0] : [1, 1, 0, 0],
      layer: Number(go.obj.m_Layer ?? 0),
      castShadows: Number(renderer.obj.m_CastShadows ?? 1),
      ...(Number(renderer.obj.m_LightProbeUsage ?? 0) === BLEND_PROBES ? { lightProbes: true as const } : {}),
      ...this.uvScrolls(comps),
      ...(this.withNodes ? { node } : {}),
    });
  }

  /**
   * A sprite renderer (a view's backdrop gradients): its sprite's own mesh in its object's place, the sprite's texture
   * as its material's main texture (as the renderer sets it), the renderer's colour on every vertex.
   */
  private sprite(go: Obj, renderer: Obj, m: M4, node: string): void {
    const label = String(go.obj.m_Name);
    const o = renderer.obj as { m_Sprite: PPtr; m_Materials: PPtr[]; m_Color?: Rgba };
    const sprite = o.m_Sprite.pathId === 0n ? null : this.at(renderer.sf, o.m_Sprite);
    if (!sprite) {
      this.skipped.push(`${label}: sprite not in the loaded bundles`);
      return;
    }
    const rd = sprite.obj.m_RD as Record<string, unknown> & { texture: PPtr };
    const texture = this.texture(sprite.sf, rd.texture);
    const material = o.m_Materials[0] ? this.spriteMaterial(renderer.sf, o.m_Materials[0], texture) : null;
    if (material === null) {
      this.skipped.push(`${label}: sprite material not in the loaded bundles`);
      return;
    }
    let d: MeshData;
    try {
      d = decodeMesh({ m_Name: sprite.obj.m_Name, m_VertexData: rd.m_VertexData, m_IndexBuffer: rd.m_IndexBuffer, m_SubMeshes: rd.m_SubMeshes, m_IndexFormat: 0, m_BindPose: rd.m_Bindpose });
    } catch (e) {
      this.skipped.push(`${label}: ${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    let uv = d.uv;
    // a tight sprite mesh keeps no texture coordinates: they come from its positions
    const tex = this.world.resolve(sprite.sf, rd.texture);
    if (tex && rd.uvTransform && (!uv || uv.every((x, i) => x === (i % 2 ? 1 : 0)))) {
      const t = this.world.read(tex.sf, tex.pathId) as { m_Width: number; m_Height: number };
      uv = spriteUvs(d.positions.map((x, i) => (i % 3 === 0 ? -x : x)), rd.uvTransform as SpriteUvTransform, t.m_Width, t.m_Height);
      // decoded meshes count v from the top row (as their textures are decoded)
      for (let i = 1; i < uv.length; i += 2) uv[i] = 1 - uv[i]!;
    }
    const c = o.m_Color ?? { r: 1, g: 1, b: 1, a: 1 };
    const colors = new Float32Array(d.vertexCount * 4);
    for (let i = 0; i < d.vertexCount; i++) colors.set([c.r, c.g, c.b, c.a], i * 4);
    const geometry = this.geometries.push({ positions: d.positions, normals: d.normals, uv, uv2: d.uv2, colors, indices: d.indices, groups: d.groups }) - 1;
    this.meshNodes.push({ node, batched: false });
    this.meshes.push({
      name: label,
      geometry,
      groups: d.groups,
      matrix: mirror(m),
      materials: [material],
      lightmap: -1,
      lightmapST: [1, 1, 0, 0],
      layer: Number(go.obj.m_Layer ?? 0),
      castShadows: 0,
      ...(this.withNodes ? { node } : {}),
    });
  }

  /** a sprite renderer's material with the sprite's texture as its main texture (one per material and texture) */
  private spriteMaterial(sf: SerializedFile, pptr: PPtr, texture: number | undefined): number | null {
    const base = this.material(sf, pptr);
    if (base === null) return null;
    const key = `${base}|sprite ${texture ?? -1}`;
    let index = this.materialIndex.get(key);
    if (index === undefined) {
      const b = this.materials[base]!;
      index = this.materials.push({ ...b, unity: b.unity && { ...b.unity, textures: { ...b.unity.textures, _MainTex: { texture: texture ?? -1, st: [1, 1, 0, 0] } } } }) - 1;
      this.materialIndex.set(key, index);
    }
    return index;
  }

  /** a mesh particle's mesh as one of the scene's geometries (-1: not loaded) */
  private particleMesh(sf: SerializedFile, pptr: PPtr | undefined): number {
    const at = pptr && pptr.pathId !== 0n ? this.at(sf, pptr) : null;
    const builtin = !at && pptr && pptr.pathId !== 0n ? builtinMeshName(sf, pptr) : null;
    if (builtin) {
      const key = `builtin:${builtin}`;
      let gi = this.geometryIndex.get(key);
      if (gi === undefined) this.geometryIndex.set(key, (gi = this.geometries.push(builtinMesh(builtin)) - 1));
      return gi ?? -1;
    }
    if (!at) return -1;
    const key = this.key(at.sf, at.pathId);
    let gi = this.geometryIndex.get(key);
    if (gi === undefined) {
      try {
        const d = decodeMesh(at.obj, (name) => this.world.resource(name));
        gi = this.geometries.push({ positions: d.positions, normals: d.normals, uv: d.uv, uv2: d.uv2, colors: d.colors, indices: d.indices, groups: d.groups }) - 1;
      } catch (e) {
        this.skipped.push(`particle mesh: ${e instanceof Error ? e.message : String(e)}`);
        gi = null;
      }
      this.geometryIndex.set(key, gi);
    }
    return gi ?? -1;
  }

  /** the scrolling-uv scripts on a renderer's object: which of its materials, which texture, how fast */
  private uvScrolls(comps: Obj[]): { uvScroll?: UvScroll[] } {
    const out: UvScroll[] = [];
    for (const c of comps) {
      if (c.classId !== CLASS.MonoBehaviour || !enabled(c.obj) || this.world.scriptName(c.sf, c.obj) !== "ScrollingUVs") continue;
      const rate = c.obj._uvAnimationRate as { x: number; y: number } | undefined;
      out.push({ material: Number(c.obj._materialIndex ?? 0), texture: String(c.obj._textureName ?? "_MainTex"), rate: [rate?.x ?? 0, rate?.y ?? 0] });
    }
    return out.length ? { uvScroll: out } : {};
  }

  /** a light that lights at run time (not baked only, not an area light) */
  private realtimeLight(c: Obj, m: M4, comps: Obj[]): void {
    const o = c.obj;
    const type = o.m_Type as number;
    if (type !== 0 && type !== 1 && type !== 2) return;
    if ((o.m_Lightmapping as number | undefined) === 2) return; // baked: only in the lightmaps
    const col = o.m_Color as Rgb;
    const k = o.m_Intensity as number;
    const len = Math.hypot(m[8]!, m[9]!, m[10]!) || 1;
    const inner = o.m_InnerSpotAngle;
    this.lights.push({
      key: this.key(c.sf, c.pathId),
      type,
      color: [col.r * k, col.g * k, col.b * k],
      position: [m[12]!, m[13]!, m[14]!],
      forward: [m[8]! / len, m[9]! / len, m[10]! / len],
      range: Number(o.m_Range ?? 10),
      spotAngle: Number(o.m_SpotAngle ?? 30),
      innerSpotAngle: typeof inner === "number" ? inner : null,
      cullingMask: Number((o.m_CullingMask as { m_Bits?: number } | undefined)?.m_Bits ?? -1) | 0,
      sun: false,
      shadows: this.lightShadows(o, comps),
      ...mixedMode(o),
    });
  }

  /** a light's shadows; the pipeline's biases unless its pipeline light data says to use its own */
  private lightShadows(o: Record<string, unknown>, comps: Obj[]): LightShadows | null {
    const sh = o.m_Shadows as { m_Type?: number; m_Strength?: number; m_Bias?: number; m_NormalBias?: number; m_NearPlane?: number } | undefined;
    const type = Number(sh?.m_Type ?? 0);
    if (!sh || type === 0) return null;
    const extra = comps.find((x) => x.classId === CLASS.MonoBehaviour && this.world.scriptName(x.sf, x.obj) === "UniversalAdditionalLightData");
    const own = extra && (extra.obj.m_UsePipelineSettings === false || extra.obj.m_UsePipelineSettings === 0);
    return { type, strength: Number(sh.m_Strength ?? 1), bias: Number(sh.m_Bias ?? 0.05), normalBias: Number(sh.m_NormalBias ?? 0.4), nearPlane: Number(sh.m_NearPlane ?? 0.2), pipelineBias: !own };
  }

  /**
   * A camera's volumes (it films a render target and runs post-processing): the enabled volumes on its volume mask's
   * layers, global or reaching its trigger (inside a box; within the blend distance outside it, by how near), lowest
   * priority first (the order they were met among equal priorities).
   */
  private cameraVolumes(cam: ArenaViewCamera): void {
    const d = this.cameraData.get(cam.node);
    if (!d?.post) return;
    const tm = (d.trigger && this.worldOf.get(d.trigger)) || d.at;
    const p: Xyz = { x: tm[12]!, y: tm[13]!, z: tm[14]! };
    const out: CameraVolume[] = [];
    for (const v of this.volumes) {
      if (!((d.mask >>> v.layer) & 1)) continue;
      const blend = Number(v.obj.blendDistance ?? 0);
      const reach = v.obj.isGlobal ? 1 : Math.max(0, ...v.boxes.map((b) => boxReach(b, p, blend)));
      if (reach <= 0) continue;
      const overrides = profileOverrides(this.world, v.sf, v.obj.sharedProfile as PPtr | undefined);
      if (!overrides) continue;
      out.push({ node: v.node, weight: Number(v.obj.weight ?? 1), reach, priority: Number(v.obj.priority ?? 0), overrides });
    }
    cam.volumes = out.map((v, i) => ({ v, i })).sort((a, b) => a.v.priority - b.v.priority || a.i - b.i).map((x) => x.v);
  }

  /** RenderSettings for the original's programs (the scene's; a prefab part has none: a flat grey, no fog) */
  private environment(scene: SerializedFile, rs: Record<string, unknown> | undefined): { data: ArenaEnvironment; sun: string | null } {
    if (!rs) return { data: { ambientMode: 3, ambientColor: [0.2, 0.2, 0.2], ambientProbe: null, reflection: { texture: -1, intensity: 0 }, fog: null }, sun: null };
    const probe = rs.m_AmbientProbe as Record<string, number> | undefined;
    const coefficients = probe ? Array.from({ length: 27 }, (_, i) => Number(probe[`sh[${String(i).padStart(2, " ")}]`] ?? probe[`sh[${i}]`] ?? 0)) : null;
    const mode = Number(rs.m_DefaultReflectionMode ?? 0);
    const cube = (mode === 1 ? rs.m_CustomReflection : rs.m_GeneratedSkyboxReflection) as PPtr | undefined;
    const fogMode = Number(rs.m_FogMode ?? 1);
    const sunRef = rs.m_Sun as PPtr | undefined;
    const sunAt = sunRef && sunRef.pathId !== 0n ? this.world.resolve(scene, sunRef) : null;
    return {
      data: {
        ambientMode: Number(rs.m_AmbientMode ?? 3),
        ambientColor: rgb((rs.m_AmbientSkyColor as Rgb | undefined) ?? { r: 0.2, g: 0.2, b: 0.2 }),
        ambientProbe: coefficients,
        reflection: { texture: cube && cube.pathId !== 0n ? (this.texture(scene, cube) ?? -1) : -1, intensity: Number(rs.m_ReflectionIntensity ?? 1) },
        ...(rs.m_SubtractiveShadowColor ? { subtractiveShadowColor: rgb(rs.m_SubtractiveShadowColor as Rgb) } : {}),
        fog: rs.m_Fog ? { mode: fogMode, color: rgb(rs.m_FogColor as Rgb), density: Number(rs.m_FogDensity ?? 0.01), start: Number(rs.m_LinearFogStart ?? 0), end: Number(rs.m_LinearFogEnd ?? 300) } : null,
      },
      sun: sunAt ? this.key(sunAt.sf, sunAt.pathId) : null,
    };
  }

  private material(sf: SerializedFile, pptr: PPtr): number | null {
    const at = this.world.resolve(sf, pptr);
    if (!at) return null;
    const key = this.key(at.sf, at.pathId);
    if (this.materialIndex.has(key)) return this.materialIndex.get(key)!;
    const m = this.world.read(at.sf, at.pathId);
    const shaderAt = this.world.resolve(at.sf, m.m_Shader as PPtr);
    const shader = shaderAt ? String((this.world.read(shaderAt.sf, shaderAt.pathId).m_ParsedForm as { m_Name?: string } | undefined)?.m_Name ?? "") : "";
    const index = this.materials.length;
    // a built-in shader of the app: resolved per answer from the app package (builtin-shaders.ts)
    const texture = (p: PPtr) => {
      const target = this.renderTarget(at.sf, p);
      return target === undefined ? this.texture(at.sf, p) : { target };
    };
    this.materials.push({ name: String(m.m_Name), shader, unity: this.shaderTable.material(at.sf, m, texture) ?? this.shaderTable.builtinMaterial(at.sf, m, texture) });
    this.materialIndex.set(key, index);
    return index;
  }

  /**
   * the render target a PPtr names (a RenderTexture of the loaded bundles), registered once; undefined: none. Only a
   * scene's own cameras and materials take part (scene-films.ts): a prefab part's or a view's cameras that film a
   * render texture are the UI's to show (ui/render-texture.ts), so a part leaves its render textures out as before.
   */
  private renderTarget(sf: SerializedFile, pptr: PPtr | undefined): number | undefined {
    if (this.root || !pptr || pptr.pathId === 0n) return undefined;
    const at = this.world.resolve(sf, pptr);
    if (!at || at.sf.objects.get(at.pathId)?.classId !== CLASS.RenderTexture) return undefined;
    const key = this.key(at.sf, at.pathId);
    let index = this.targetIndex.get(key);
    if (index === undefined) {
      const rt = this.world.read(at.sf, at.pathId);
      const ts = (rt.m_TextureSettings ?? {}) as { m_WrapU?: number; m_WrapV?: number };
      // the engine's wrap modes: 0 repeat, 1 clamp (mirror modes are not used by the content set's render textures)
      const wrap = (w: number | undefined) => (Number(w ?? 1) === 0 ? "repeat" : "clamp");
      index = this.renderTargets.push({ name: String(rt.m_Name), width: Number(rt.m_Width ?? 256), height: Number(rt.m_Height ?? 256), wrapU: wrap(ts.m_WrapU), wrapV: wrap(ts.m_WrapV) }) - 1;
      this.targetIndex.set(key, index);
    }
    return index;
  }

  private texture(sf: SerializedFile, pptr: PPtr): number | undefined {
    const at = this.world.resolve(sf, pptr);
    const classId = at?.sf.objects.get(at.pathId)?.classId;
    if (!at || (classId !== CLASS.Texture2D && classId !== CLASS.Cubemap)) return undefined;
    const key = this.key(at.sf, at.pathId);
    let index = this.textureIndex.get(key);
    if (index === undefined) {
      const tex = this.world.read(at.sf, at.pathId);
      try {
        const res = (name: string) => this.world.resource(name);
        const gpu = (classId === CLASS.Cubemap ? cubemapImages(tex, res) : [textureImage(tex, res)]).map(ownImage);
        index = this.textures.length;
        this.textures.push({ name: String(tex.m_Name), width: gpu[0]!.width, height: gpu[0]!.height, gpu, ...(classId === CLASS.Cubemap ? { cube: true } : {}) });
      } catch (e) {
        this.skipped.push(`texture ${String(tex.m_Name)}: ${e instanceof Error ? e.message : String(e)}`);
        index = -1;
      }
      this.textureIndex.set(key, index);
    }
    return index < 0 ? undefined : index;
  }
}

interface Rgb {
  r: number;
  g: number;
  b: number;
}

type Rgba = Rgb & { a: number };

const rgb = (c: Rgb): Vec3 => [c.r, c.g, c.b];
const targetOf = (target: number | undefined): { target?: number } => (target === undefined ? {} : { target });
const enabled = (o: Record<string, unknown>) => o.m_Enabled !== false && o.m_Enabled !== 0;

interface RectT {
  m_AnchorMin: Xyz;
  m_AnchorMax: Xyz;
  m_AnchoredPosition: Xyz;
  m_SizeDelta: Xyz;
  m_Pivot: Xyz;
  m_LocalPosition: Xyz;
}

/**
 * A RectTransform's local position from its anchoring (its stored local position is not kept up to date in scenes):
 * the anchored position from its anchor point in the parent's rect, for point anchors under a parent of fixed size; under
 * a plain Transform, the anchored position itself. null for plain Transforms and stretched anchors (the stored position
 * is used).
 */
export function rectLocalPosition(tr: Pick<Obj, "classId" | "obj">, parent: Pick<Obj, "classId" | "obj"> | undefined): Xyz | null {
  if (tr.classId !== RECT_TRANSFORM) return null;
  const r = tr.obj as unknown as RectT;
  // under a plain Transform (a world-space canvas's root) the anchored position is the local position
  if (!parent || parent.classId !== RECT_TRANSFORM) return { x: r.m_AnchoredPosition.x, y: r.m_AnchoredPosition.y, z: r.m_LocalPosition.z };
  const p = parent.obj as unknown as RectT;
  const point = (q: RectT) => q.m_AnchorMin.x === q.m_AnchorMax.x && q.m_AnchorMin.y === q.m_AnchorMax.y;
  if (!point(r) || !point(p)) return null;
  return {
    x: r.m_AnchoredPosition.x + (r.m_AnchorMin.x - p.m_Pivot.x) * p.m_SizeDelta.x,
    y: r.m_AnchoredPosition.y + (r.m_AnchorMin.y - p.m_Pivot.y) * p.m_SizeDelta.y,
    z: r.m_LocalPosition.z,
  };
}

/** the rotation of a matrix with unit (or uniform) scale as a quaternion */
/** The rotation of a column-major world matrix (Unity space), scale divided out. */
export function quatOf(m: M4): Required<Xyz> {
  const sx = Math.hypot(m[0]!, m[1]!, m[2]!);
  const sy = Math.hypot(m[4]!, m[5]!, m[6]!);
  const sz = Math.hypot(m[8]!, m[9]!, m[10]!);
  const [m00, m10, m20, m01, m11, m21, m02, m12, m22] = [m[0]! / sx, m[1]! / sx, m[2]! / sx, m[4]! / sy, m[5]! / sy, m[6]! / sy, m[8]! / sz, m[9]! / sz, m[10]! / sz];
  const tr = m00 + m11 + m22;
  if (tr > 0) {
    const s = Math.sqrt(tr + 1) * 2;
    return { w: 0.25 * s, x: (m21 - m12) / s, y: (m02 - m20) / s, z: (m10 - m01) / s };
  }
  if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1 + m00 - m11 - m22) * 2;
    return { w: (m21 - m12) / s, x: 0.25 * s, y: (m01 + m10) / s, z: (m02 + m20) / s };
  }
  if (m11 > m22) {
    const s = Math.sqrt(1 + m11 - m00 - m22) * 2;
    return { w: (m02 - m20) / s, x: (m01 + m10) / s, y: 0.25 * s, z: (m12 + m21) / s };
  }
  const s = Math.sqrt(1 + m22 - m00 - m11) * 2;
  return { w: (m10 - m01) / s, x: (m02 + m20) / s, y: (m12 + m21) / s, z: 0.25 * s };
}

