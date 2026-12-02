// A particle system (Unity's ParticleSystem with its billboard renderer) as plain data for the main thread (worker
// side; three/particles.ts draws it). The modules read: the main module (lifetime, speed, size, rotation, colour,
// gravity, the most particles alive, looping, prewarm, start delay), emission (its rate and bursts), the shape (sphere,
// hemisphere, cone, box, circle, edge, donut, rectangle), velocity, force and limit velocity over the lifetime, colour,
// size and rotation over the lifetime, rotation by speed; on
// request (a UI particle graphic draws them) the texture sheet animation, trails and noise. Systems drawn otherwise (meshes, stretched particles, and texture-sheet ones unless asked) are left out by
// the reader, with the reason.
//
// Values stay in Unity's space; the emitter's matrix is in three.js terms like a mesh's (mirrored on x).
import type { UvScroll } from "../motion/scrolling-uvs";

/** a value picked per particle between `min` and `max` (equal: a constant) */
export type Range = [min: number, max: number];

/** an animation curve: keys of (time, value, in slope, out slope), times 0..1 over the particle's life */
export type Curve = Float32Array;

/** a value over the particle's life, picked per particle between two curves (a constant: flat curves) */
export interface LifeValue {
  min: Curve;
  max: Curve;
}

/** a gradient over the particle's life: colour keys (time, r, g, b) and alpha keys (time, a); `fixed`: no blending */
export interface Gradient {
  colors: Float32Array;
  alphas: Float32Array;
  fixed: boolean;
}

/**
 * the colour over a particle's life, as its module's mode picks it: a gradient over the life; between two gradients
 * (`min`: each particle at its own random point between them); a constant colour or between two constants (as flat
 * gradients); or a random point of the gradient for the whole life (`random`)
 */
export interface LifeColor {
  gradient: Gradient;
  min?: Gradient;
  random?: true;
}

/** how a particle's start colour is picked: a colour, between two colours, or from a gradient at a random point */
export type StartColor = { kind: "between"; min: [number, number, number, number]; max: [number, number, number, number] } | { kind: "gradient"; gradient: Gradient };

export interface ParticleShape {
  /** Unity's shape type: 0 sphere, 2 hemisphere, 4 cone, 5 box, 8 cone volume, 10 circle, 12 edge, 17 donut, 18 rectangle */
  type: number;
  radius: number;
  /** the part of the radius particles start in, from the edge (0: on the edge, 1: anywhere inside) */
  thickness: number;
  /** degrees */
  angle: number;
  /** degrees of the circle used, from +x */
  arc: number;
  length: number;
  donutRadius: number;
  /** the shape's own placement in the emitter: position, rotation (Euler degrees, z then x then y), scale */
  position: [number, number, number];
  rotation: [number, number, number];
  scale: [number, number, number];
}

export interface ParticleBurst {
  time: number;
  count: number;
  /** how many times it repeats in a cycle (at least 1) */
  cycles: number;
  interval: number;
  /** how a clip's value for the count's scalar gives the count (absent: the count stays) */
  countScalar?: ScalarRange;
}

/**
 * How a MinMaxCurve's range follows its scalar when a clip sets it: the scalar times `factors` (1 for a constant, the
 * curves' start values for curves), or for two constants the range from the fixed lower constant `min` to the scalar.
 */
export interface ScalarRange {
  factors: [number, number];
  min?: number;
}

export interface ArenaParticles {
  name: string;
  /** the emitter's matrix in the built scene or part (column-major, three.js space) */
  matrix: Float32Array;
  /** its object's Transform key, when the builder was asked for them (an animated prefab moves the emitter by it) */
  node?: string;
  /** index into ArenaData.materials */
  material: number;
  duration: number;
  looping: boolean;
  prewarm: boolean;
  /** false: the system waits for a script to play it (a UI particle graphic draws nothing until then) */
  playOnAwake?: false;
  delay: number;
  lifetime: Range;
  speed: Range;
  /** how a clip's value for the start speed's scalar gives the speed's range (absent: the speed stays) */
  speedScalar?: ScalarRange;
  /** start size (x; y too when `sizeY` is null) */
  size: Range;
  /** a separate start height (3D start size), or null */
  sizeY: Range | null;
  /** start rotation, radians */
  rotation: Range;
  /** a 3D start rotation's turns about x and y, radians (`rotation` is its turn about z); absent: none */
  rotation3D?: { x: Range; y: Range };
  color: StartColor;
  /** times the world's gravity (9.81 down) */
  gravity: number;
  /** particles emitted per second (already lowered so that no more than the system's maximum are alive) */
  rate: number;
  bursts: ParticleBurst[];
  shape: ParticleShape | null;
  /**
   * velocity over the lifetime: per axis (the emitter's space or the world's), times the speed modifier; its orbital
   * part (radians a second about the emitter's x, y and z, about the centre moved by `offset`) and radial part (units
   * a second away from that centre), when it has them
   */
  velocity: {
    x: LifeValue;
    y: LifeValue;
    z: LifeValue;
    world: boolean;
    speedModifier: LifeValue | null;
    orbital?: { x: LifeValue; y: LifeValue; z: LifeValue; offset: { x: LifeValue; y: LifeValue; z: LifeValue } };
    radial?: LifeValue;
  } | null;
  /** force over the lifetime: an acceleration per axis; `randomize`: picked anew each step between its two values */
  force: { x: LifeValue; y: LifeValue; z: LifeValue; world: boolean; randomize: boolean } | null;
  /** limit velocity over the lifetime: the speed limit (or one per axis), the share of the excess removed, drag */
  limit: { speed: LifeValue; axes: [LifeValue, LifeValue, LifeValue] | null; dampen: number; drag: LifeValue; dragBySize: boolean; dragBySpeed: boolean } | null;
  /** rotation by speed: radians a second, over the speed range when a curve (constants: whatever the speed) */
  rotationBySpeed: { speed: LifeValue; range: [number, number]; curve: boolean } | null;
  colorOverLife: LifeColor | null;
  sizeOverLife: Curve | null;
  /** turning speed over the life, radians per second */
  spin: Range | null;
  /** the largest a particle is drawn, as a share of the screen's height */
  maxScreenSize: number;
  /** the renderer's sorting fudge (lower: drawn later among transparent things) */
  sortFudge: number;
  /** its renderer's scrolling texture offsets (src/motion/scrolling-uvs.ts) */
  uvScroll?: UvScroll[];
  /** the texture sheet animation (read when asked: `modules`) */
  sheet?: TextureSheet | null;
  /** the trails (read when asked) */
  trails?: ParticleTrails | null;
  /** the noise (read when asked) */
  noise?: ParticleNoise | null;
  /** how the renderer draws each particle (read when asked: `modes`; absent: billboards) */
  render?: ParticleRender;
  /** the trail material (index into the arena's materials; absent: the trails are not drawn) */
  trailMaterial?: number;
  /** the external forces module (read when asked): the force fields' push times `multiplier` */
  external?: { multiplier: number } | null;
  /** the triggers module (read when asked): what a particle does inside a trigger and as it enters one (0 ignore,
   *  1 kill, 2 callback: the system's script reacts, e.g. a fly-up kills it) */
  trigger?: { inside: number; enter: number } | null;
  /** at most this many alive at once (the main module's max particles) */
  maxParticles?: number;
  /** the sub-emitters module (read when asked; resolved by the caller to the systems of the same build) */
  subEmitters?: SubEmitterLink[];
  /** this system is another's sub-emitter: it emits only when the parent's particles trigger it, never by itself */
  subEmitterOf?: number[];
}

/** a sub-emitter of a system: the system it plays (index in the build's particles), when, and what it inherits */
export interface SubEmitterLink {
  system: number;
  /** what triggers it (three/particles.ts SUB_EMITTER) */
  type: number;
  /** what it inherits (three/particles.ts SUB_INHERIT flags) */
  inherit: number;
  /** the chance each trigger emits */
  probability: number;
}

/** the sub-emitters module's entries as stored: the emitter's ParticleSystem reference (unresolved), when, inherit */
export function subEmitterRefs(ps: Obj): { emitter: { fileId: number; pathId: bigint }; type: number; inherit: number; probability: number }[] {
  const m = ps.SubModule as Obj | undefined;
  if (!on(m)) return [];
  return ((m!.subEmitters as Obj[] | undefined) ?? [])
    .map((e) => ({ emitter: e.emitter as { fileId: number; pathId: bigint }, type: Number(e.type ?? 0), inherit: Number(e.properties ?? 0), probability: Number(e.emitProbability ?? 1) }))
    .filter((e) => e.emitter && BigInt(e.emitter.pathId) !== 0n);
}

/**
 * A force field pushing a system's particles (Unity's particle system force field), placed in the system's space: its
 * centre, its turn (its own space to the system's) and its parameters. Its shape's volume reaches from its start range
 * to its end range around its centre; its gravity pulls the particles inside toward its focal point, its drag slows
 * them.
 */
export interface ForceFieldPlaced {
  /** 0 sphere, 1 hemisphere, 2 cylinder, 3 box */
  shape: number;
  startRange: number;
  endRange: number;
  /** a cylinder's length */
  length: number;
  gravity: number;
  /** 0: the focal point is the centre; 1: the outer edge */
  gravityFocus: number;
  drag: number;
  position: [number, number, number];
  /** quaternion (x, y, z, w): the field's axes in the system's space */
  rotation: [number, number, number, number];
}

/** A trigger box in a system's space: its centre, half its size (x, y; a 2D collider has no depth) and its turn. */
export interface TriggerPlaced {
  position: [number, number, number];
  half: [number, number];
  rotation: [number, number, number, number];
}

/** What a system's script sets up for one play: the force fields acting on it and the trigger box its particles hit. */
export interface ParticleRun {
  fields: ForceFieldPlaced[];
  trigger: TriggerPlaced | null;
}

/** the particle renderer's mode and its settings */
export interface ParticleRender {
  /** 0 billboard, 1 stretched billboard, 2 horizontal billboard, 3 vertical billboard, 4 mesh */
  mode: number;
  /** what a billboard or mesh faces: 0 the view, 1 the world, 2 the emitter, 3 the camera's position, 4 the velocity */
  alignment: number;
  /** a stretched billboard's length: times its size, times its speed, times the camera's speed */
  lengthScale: number;
  velocityScale: number;
  cameraVelocityScale: number;
  /** the pivot, in particle sizes */
  pivot: [number, number, number];
  /** a mesh particle's mesh (index into the arena's geometries; -1: none) */
  mesh: number;
  /** the renderer's shadow casting: 0 off, 1 on, 2 two sided, 3 shadows only */
  castShadows: number;
  /** the system simulates in world space: its particles stay where they were born when the emitter moves */
  simulationWorld: boolean;
}

/** the texture sheet animation: a grid of frames each particle steps through */
export interface TextureSheet {
  tilesX: number;
  tilesY: number;
  /** the frames are one row of the grid (else the whole sheet, row by row from the top) */
  singleRow: boolean;
  /** a single row's row; -1: a random row per particle */
  row: number;
  /** the frame over each cycle (a fraction of the frames) */
  frameOverTime: Curve;
  /** a frame picked per particle between two values for its whole life (Unity's random between two constants), else null */
  frameRange: Range | null;
  /** the first frame (a fraction of the frames), per particle */
  startFrame: Range;
  /** cycles over the particle's life */
  cycles: number;
  /** frames per second instead of over the life (Unity's FPS time mode), else 0 */
  fps: number;
  /** the share of particles drawn mirrored in u / v */
  flipU: number;
  flipV: number;
}

/** trails behind the particles (or ribbons through them) */
export interface ParticleTrails {
  /** a ribbon through the particles in the order they were born, else a trail behind each */
  ribbon: boolean;
  /** the share of particles with a trail */
  ratio: number;
  /** a trail's length in time, as a share of its particle's life */
  lifetime: Range;
  minVertexDistance: number;
  /** Unity's trail texture mode: 0 stretch, 1 tile, 2 distribute per segment, 3 repeat per segment */
  textureMode: number;
  worldSpace: boolean;
  dieWithParticles: boolean;
  sizeAffectsWidth: boolean;
  sizeAffectsLifetime: boolean;
  inheritColor: boolean;
  colorOverLifetime: StartColor;
  /** the width along the trail (0 at its head, 1 at its end) */
  widthOverTrail: Curve;
  colorOverTrail: StartColor;
  /** its material's index among the renderer's (the trail material) */
  material: number;
}

/** turbulence moving the particles */
export interface ParticleNoise {
  /** strength over the life per axis (separate axes; else the first for all three) */
  strength: [Curve, Curve, Curve];
  frequency: number;
  scrollSpeed: number;
  damping: boolean;
  octaves: number;
  octaveMultiplier: number;
  octaveScale: number;
  positionAmount: number;
  rotationAmount: number;
  sizeAmount: number;
}

type Obj = Record<string, unknown>;
interface Key {
  time: number;
  value: number;
  inSlope: number;
  outSlope: number;
}
interface MinMaxCurve {
  minMaxState: number;
  scalar: number;
  minScalar: number;
  maxCurve?: { m_Curve: Key[] };
  minCurve?: { m_Curve: Key[] };
}
export interface UnityGradient {
  m_Mode?: number;
  m_NumColorKeys: number;
  m_NumAlphaKeys: number;
  [k: string]: unknown;
}
interface MinMaxGradient {
  minMaxState: number;
  minColor: Rgba;
  maxColor: Rgba;
  minGradient: UnityGradient;
  maxGradient: UnityGradient;
}
interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

const BILLBOARD = 0;
const MESH = 4;
const NONE = 5;
const MAX_GRADIENT_KEYS = 8;

/** the curve's value at time 0 (a start value that follows a curve over the system's duration: its start) */
function curveStart(c: MinMaxCurve["maxCurve"]): number {
  return c?.m_Curve[0]?.value ?? 1;
}

/** a MinMaxCurve read as a per-particle range (curves over the system's duration: their value at its start) */
function range(c: MinMaxCurve | undefined, fallback = 0): Range {
  if (!c) return [fallback, fallback];
  switch (c.minMaxState) {
    case 0:
      return [c.scalar, c.scalar];
    case 1:
      return [c.scalar * curveStart(c.maxCurve), c.scalar * curveStart(c.maxCurve)];
    case 2:
      return [c.scalar * curveStart(c.minCurve), c.scalar * curveStart(c.maxCurve)];
    default:
      return [c.minScalar, c.scalar];
  }
}

/** how the MinMaxCurve's range follows its scalar */
function scalarRange(c: MinMaxCurve | undefined): ScalarRange | undefined {
  if (!c) return undefined;
  switch (c.minMaxState) {
    case 0:
      return { factors: [1, 1] };
    case 1:
      return { factors: [curveStart(c.maxCurve), curveStart(c.maxCurve)] };
    case 2:
      return { factors: [curveStart(c.minCurve), curveStart(c.maxCurve)] };
    default:
      return { factors: [1, 1], min: c.minScalar };
  }
}

/** `{ [key]: value }`, or nothing when the value is absent */
function optional<K extends string, V>(key: K, value: V | undefined): { [k in K]?: V } {
  return (value === undefined ? {} : { [key]: value }) as { [k in K]?: V };
}

/** an infinite tangent (a step) as a flat one */
const finite = (v: number) => (Number.isFinite(v) ? v : 0);

/** a MinMaxCurve read as a curve over the particle's life (constants: a flat curve) */
function lifeCurve(c: MinMaxCurve): Curve {
  if (c.minMaxState === 1 && c.maxCurve?.m_Curve.length) {
    const out = new Float32Array(c.maxCurve.m_Curve.length * 4);
    c.maxCurve.m_Curve.forEach((k, i) => out.set([k.time, k.value * c.scalar, finite(k.inSlope) * c.scalar, finite(k.outSlope) * c.scalar], i * 4));
    return out;
  }
  const v = c.minMaxState === 3 ? (c.minScalar + c.scalar) / 2 : c.scalar;
  return new Float32Array([0, v, 0, 0, 1, v, 0, 0]);
}

const flat = (v: number): Curve => new Float32Array([0, v, 0, 0, 1, v, 0, 0]);

/** an animation curve's keys times `scale` */
function keys(c: { m_Curve: Key[] } | undefined, scale: number): Curve {
  if (!c?.m_Curve.length) return flat(scale);
  const out = new Float32Array(c.m_Curve.length * 4);
  c.m_Curve.forEach((k, i) => out.set([k.time, k.value * scale, finite(k.inSlope) * scale, finite(k.outSlope) * scale], i * 4));
  return out;
}

/** a MinMaxCurve as a value over the life (constant, curve, between two curves, between two constants) */
function lifeValue(c: MinMaxCurve | undefined, fallback = 0): LifeValue {
  if (!c) return { min: flat(fallback), max: flat(fallback) };
  switch (c.minMaxState) {
    case 1: {
      const k = keys(c.maxCurve, c.scalar);
      return { min: k, max: k };
    }
    case 2:
      return { min: keys(c.minCurve, c.scalar), max: keys(c.maxCurve, c.scalar) };
    case 3:
      return { min: flat(c.minScalar), max: flat(c.scalar) };
    default:
      return { min: flat(c.scalar), max: flat(c.scalar) };
  }
}

/** a serialized gradient (a line or trail renderer's colour) */
export function readGradient(g: UnityGradient): Gradient {
  return gradient(g);
}

/** a serialized animation curve's keys times `scale` (a line or trail renderer's width) */
export function readCurve(c: { m_Curve: Key[] } | undefined, scale: number): Curve {
  return keys(c, scale);
}

function gradient(g: UnityGradient): Gradient {
  const n = Math.min(MAX_GRADIENT_KEYS, g.m_NumColorKeys);
  const na = Math.min(MAX_GRADIENT_KEYS, g.m_NumAlphaKeys);
  const colors = new Float32Array(n * 4);
  const alphas = new Float32Array(na * 2);
  for (let i = 0; i < n; i++) {
    const k = g[`key${i}`] as Rgba;
    colors.set([Number(g[`ctime${i}`]) / 65535, k.r, k.g, k.b], i * 4);
  }
  for (let i = 0; i < na; i++) alphas.set([Number(g[`atime${i}`]) / 65535, (g[`key${i}`] as Rgba).a], i * 2);
  return { colors, alphas, fixed: g.m_Mode === 1 };
}

const rgba = (c: Rgba): [number, number, number, number] => [c.r, c.g, c.b, c.a];

/** a colour as a gradient that keeps it over the whole life */
const flatGradient = (c: Rgba): Gradient => ({ colors: new Float32Array([0, c.r, c.g, c.b]), alphas: new Float32Array([0, c.a]), fixed: false });

/** the colour over the life module's colour by its mode (0 colour, 1 gradient, 2 two colours, 3 two gradients, 4 random colour) */
export function lifeColor(c: MinMaxGradient): LifeColor {
  switch (c.minMaxState) {
    case 0:
      return { gradient: flatGradient(c.maxColor) };
    case 2:
      return { gradient: flatGradient(c.maxColor), min: flatGradient(c.minColor) };
    case 3:
      return { gradient: gradient(c.maxGradient), min: gradient(c.minGradient) };
    case 4:
      return { gradient: gradient(c.maxGradient), random: true };
    default:
      return { gradient: gradient(c.maxGradient) };
  }
}

function startColor(c: MinMaxGradient): StartColor {
  switch (c.minMaxState) {
    case 1:
    case 3:
    case 4:
      return { kind: "gradient", gradient: gradient(c.maxGradient) };
    case 2:
      return { kind: "between", min: rgba(c.minColor), max: rgba(c.maxColor) };
    default:
      return { kind: "between", min: rgba(c.maxColor), max: rgba(c.maxColor) };
  }
}

const xyz = (v: unknown, d: [number, number, number]): [number, number, number] => {
  const o = v as { x?: number; y?: number; z?: number } | undefined;
  return o ? [o.x ?? d[0], o.y ?? d[1], o.z ?? d[2]] : d;
};

const on = (m: unknown) => !!(m as { enabled?: unknown } | undefined)?.enabled;

/** a MinMaxCurve that is 0 whatever the time (its multiplier 0), or absent */
const isZero = (c: unknown) => !c || (c as MinMaxCurve).scalar === 0;

/** the velocity module's orbital and radial parts, when either moves anything */
function orbitalOf(vel: Obj): { orbital?: NonNullable<ArenaParticles["velocity"]>["orbital"]; radial?: LifeValue } {
  const curve = (k: string) => lifeValue(vel[k] as MinMaxCurve);
  const orbit = ["orbitalX", "orbitalY", "orbitalZ"].some((k) => !isZero(vel[k]));
  const radial = !isZero(vel.radial);
  return {
    ...(orbit ? { orbital: { x: curve("orbitalX"), y: curve("orbitalY"), z: curve("orbitalZ"), offset: { x: curve("orbitalOffsetX"), y: curve("orbitalOffsetY"), z: curve("orbitalOffsetZ") } } } : {}),
    ...(radial ? { radial: curve("radial") } : {}),
  };
}

/** a MinMaxCurve that is the constant 1 (a speed modifier changing nothing) */
const isOne = (c: MinMaxCurve) => c.minMaxState === 0 && c.scalar === 1;

/** the texture sheet animation module (a grid of frames; sprite mode is not read) */
function textureSheet(uv: Obj): TextureSheet | null {
  if (!on(uv) || Number(uv.mode ?? 0) !== 0) return null;
  return {
    tilesX: Math.max(1, Number(uv.tilesX ?? 1)),
    tilesY: Math.max(1, Number(uv.tilesY ?? 1)),
    singleRow: Number(uv.animationType ?? 0) === 1,
    row: Number(uv.rowMode ?? 1) === 1 || uv.randomRow === true ? -1 : Number(uv.rowIndex ?? 0),
    frameOverTime: lifeCurve(uv.frameOverTime as MinMaxCurve),
    frameRange: (uv.frameOverTime as MinMaxCurve | undefined)?.minMaxState === 3 ? range(uv.frameOverTime as MinMaxCurve) : null,
    startFrame: range(uv.startFrame as MinMaxCurve),
    cycles: Math.max(1, Number(uv.cycles ?? 1)),
    fps: Number(uv.timeMode ?? 0) === 2 ? Number(uv.fps ?? 30) : 0,
    flipU: Number(uv.flipU ?? 0),
    flipV: Number(uv.flipV ?? 0),
  };
}

/** a MinMaxGradient as a colour picked per particle (constant, between two, or a gradient) */
const colorOf = (g: MinMaxGradient | undefined): StartColor => (g ? startColor(g) : { kind: "between", min: [1, 1, 1, 1], max: [1, 1, 1, 1] });

/** the trail module (its material: the renderer's second) */
function trailModule(tr: Obj): ParticleTrails | null {
  if (!on(tr)) return null;
  return {
    ribbon: Number(tr.mode ?? 0) === 1,
    ratio: Number(tr.ratio ?? 1),
    lifetime: range(tr.lifetime as MinMaxCurve, 1),
    minVertexDistance: Number(tr.minVertexDistance ?? 0.2),
    textureMode: Number(tr.textureMode ?? 0),
    worldSpace: !!tr.worldSpace,
    dieWithParticles: tr.dieWithParticles === undefined ? true : !!tr.dieWithParticles,
    sizeAffectsWidth: tr.sizeAffectsWidth === undefined ? true : !!tr.sizeAffectsWidth,
    sizeAffectsLifetime: !!tr.sizeAffectsLifetime,
    inheritColor: tr.inheritParticleColor === undefined ? true : !!tr.inheritParticleColor,
    colorOverLifetime: colorOf(tr.colorOverLifetime as MinMaxGradient | undefined),
    widthOverTrail: tr.widthOverTrail ? lifeCurve(tr.widthOverTrail as MinMaxCurve) : new Float32Array([0, 1, 0, 0, 1, 1, 0, 0]),
    colorOverTrail: colorOf(tr.colorOverTrail as MinMaxGradient | undefined),
    material: 1,
  };
}

/** the noise module */
function noiseModule(n: Obj): ParticleNoise | null {
  if (!on(n)) return null;
  const x = lifeCurve(n.strength as MinMaxCurve);
  const separate = !!n.separateAxes;
  return {
    strength: separate ? [x, lifeCurve(n.strengthY as MinMaxCurve), lifeCurve(n.strengthZ as MinMaxCurve)] : [x, x, x],
    frequency: Number(n.frequency ?? 0.5),
    scrollSpeed: range(n.scrollSpeed as MinMaxCurve)[1],
    damping: n.damping === undefined ? true : !!n.damping,
    octaves: Math.max(1, Number(n.octaves ?? 1)),
    octaveMultiplier: Number(n.octaveMultiplier ?? 0.5),
    octaveScale: Number(n.octaveScale ?? 2),
    positionAmount: range(n.positionAmount as MinMaxCurve, 1)[1],
    rotationAmount: range(n.rotationAmount as MinMaxCurve)[1],
    sizeAmount: range(n.sizeAmount as MinMaxCurve)[1],
  };
}

/**
 * The particle system `ps` drawn by its renderer `renderer` with material `material` (an index into the arena's
 * materials), its emitter at matrix `matrix` (three.js space). A string: why it is left out.
 */
export function readParticles(
  name: string,
  ps: Obj,
  renderer: Obj,
  matrix: Float32Array,
  material: number,
  options: { quadMesh?: boolean; modules?: boolean; modes?: { mesh(pptr: unknown): number } } = {},
): ArenaParticles | string {
  const mode = Number(renderer.m_RenderMode ?? BILLBOARD);
  // the scenes' emitters draw every mode (`modes`: the renderer's mesh found by the caller); a mesh particle whose
  // mesh is the built-in quad (a UI particle) draws as a flat quad facing the canvas
  if (mode === NONE) return `${name}: particles not drawn (render mode none)`;
  if (!options.modes && mode !== BILLBOARD && !(options.quadMesh && mode === MESH)) return `${name}: particles drawn as ${String(mode)} (not billboards)`;
  const render: ParticleRender | null = options.modes
    ? {
        mode,
        alignment: Number(renderer.m_RenderAlignment ?? 0),
        lengthScale: Number(renderer.m_LengthScale ?? 2),
        velocityScale: Number(renderer.m_VelocityScale ?? 0),
        cameraVelocityScale: Number(renderer.m_CameraVelocityScale ?? 0),
        pivot: xyz(renderer.m_Pivot, [0, 0, 0]),
        mesh: mode === MESH ? options.modes.mesh(renderer.m_Mesh) : -1,
        castShadows: Number(renderer.m_CastShadows ?? 0),
        simulationWorld: Number(ps.moveWithTransform ?? 0) === 1,
      }
    : null;
  if (render && mode === MESH && render.mesh < 0) return `${name}: mesh particles without a loaded mesh`;
  if (on(ps.UVModule) && !options.modules) return `${name}: texture-sheet particles`;
  const main = ps.InitialModule as Obj;
  const emission = ps.EmissionModule as Obj;
  const lifetime = range(main.startLifetime as MinMaxCurve, 5);
  const meanLife = Math.max(1e-3, (lifetime[0] + lifetime[1]) / 2);
  const max = Number(main.maxNumParticles ?? 1000);
  const rate = on(emission) ? Math.max(0, range(emission.rateOverTime as MinMaxCurve)[1]) : 0;
  const bursts = on(emission)
    ? ((emission.m_Bursts as Obj[] | undefined) ?? []).map((b) => ({
        time: Number(b.time ?? 0),
        count: Math.round(range(b.countCurve as MinMaxCurve)[1]),
        cycles: Math.max(1, Number(b.cycleCount ?? 1)),
        interval: Number(b.repeatInterval ?? 0.01),
        ...optional("countScalar", scalarRange(b.countCurve as MinMaxCurve)),
      }))
    : [];
  const shapeModule = ps.ShapeModule as Obj;
  const shape: ParticleShape | null = on(shapeModule)
    ? {
        type: Number(shapeModule.type ?? 4),
        radius: Number((shapeModule.radius as { value?: number } | undefined)?.value ?? 1),
        thickness: Number(shapeModule.radiusThickness ?? 1),
        angle: Number(shapeModule.angle ?? 25),
        arc: Number((shapeModule.arc as { value?: number } | undefined)?.value ?? 360),
        length: Number(shapeModule.length ?? 5),
        donutRadius: Number(shapeModule.donutRadius ?? 0.2),
        position: xyz(shapeModule.m_Position, [0, 0, 0]),
        rotation: xyz(shapeModule.m_Rotation, [0, 0, 0]),
        scale: xyz(shapeModule.m_Scale, [1, 1, 1]),
      }
    : null;
  const vel = ps.VelocityModule as Obj;
  const velocity = on(vel)
    ? {
        x: lifeValue(vel.x as MinMaxCurve),
        y: lifeValue(vel.y as MinMaxCurve),
        z: lifeValue(vel.z as MinMaxCurve),
        world: !!vel.inWorldSpace,
        speedModifier: vel.speedModifier && !isOne(vel.speedModifier as MinMaxCurve) ? lifeValue(vel.speedModifier as MinMaxCurve, 1) : null,
        ...orbitalOf(vel),
      }
    : null;
  const forceModule = ps.ForceModule as Obj;
  const force = on(forceModule) ? { x: lifeValue(forceModule.x as MinMaxCurve), y: lifeValue(forceModule.y as MinMaxCurve), z: lifeValue(forceModule.z as MinMaxCurve), world: !!forceModule.inWorldSpace, randomize: !!forceModule.randomizePerFrame } : null;
  const clamp = ps.ClampVelocityModule as Obj;
  const limit = on(clamp)
    ? {
        speed: lifeValue(clamp.magnitude as MinMaxCurve, 1),
        axes: clamp.separateAxis ? ([lifeValue(clamp.x as MinMaxCurve, 1), lifeValue(clamp.y as MinMaxCurve, 1), lifeValue(clamp.z as MinMaxCurve, 1)] as [LifeValue, LifeValue, LifeValue]) : null,
        dampen: Number(clamp.dampen ?? 0),
        drag: lifeValue(clamp.drag as MinMaxCurve),
        dragBySize: !!clamp.multiplyDragByParticleSize,
        dragBySpeed: !!clamp.multiplyDragByParticleVelocity,
      }
    : null;
  const bySpeed = ps.RotationBySpeedModule as Obj;
  const bySpeedCurve = bySpeed?.curve as MinMaxCurve | undefined;
  const range2 = bySpeed?.range as { x?: number; y?: number } | undefined;
  const rotationBySpeed = on(bySpeed) ? { speed: lifeValue(bySpeedCurve), range: [Number(range2?.x ?? 0), Number(range2?.y ?? 1)] as [number, number], curve: bySpeedCurve?.minMaxState === 1 || bySpeedCurve?.minMaxState === 2 } : null;
  const colorModule = ps.ColorModule as Obj;
  const colorGradient = colorModule.gradient as MinMaxGradient | undefined;
  const sizeModule = ps.SizeModule as Obj;
  const rot = ps.RotationModule as Obj;
  const size3D = !!main.size3D;
  return {
    name,
    matrix,
    material,
    duration: Number(ps.lengthInSec ?? 5),
    looping: !!ps.looping,
    prewarm: !!ps.prewarm,
    ...(ps.playOnAwake !== undefined && !ps.playOnAwake ? { playOnAwake: false as const } : {}),
    delay: range(ps.startDelay as MinMaxCurve)[0],
    lifetime,
    speed: range(main.startSpeed as MinMaxCurve),
    ...optional("speedScalar", scalarRange(main.startSpeed as MinMaxCurve)),
    size: range(main.startSize as MinMaxCurve, 1),
    sizeY: size3D ? range(main.startSizeY as MinMaxCurve, 1) : null,
    rotation: range(main.startRotation as MinMaxCurve),
    ...(main.rotation3D ? { rotation3D: { x: range(main.startRotationX as MinMaxCurve), y: range(main.startRotationY as MinMaxCurve) } } : {}),
    color: startColor(main.startColor as MinMaxGradient),
    gravity: range(main.gravityModifier as MinMaxCurve)[1],
    // a system at its maximum emits no more: as many alive as the maximum allows
    rate: Math.min(rate, max / meanLife),
    bursts,
    shape,
    velocity,
    force,
    limit,
    rotationBySpeed,
    colorOverLife: on(colorModule) && colorGradient ? lifeColor(colorGradient) : null,
    sizeOverLife: on(sizeModule) ? lifeCurve(sizeModule.curve as MinMaxCurve) : null,
    spin: on(rot) ? range(rot.curve as MinMaxCurve) : null,
    maxScreenSize: Number(renderer.m_MaxParticleSize ?? 0.5),
    sortFudge: Number(renderer.m_SortingFudge ?? 0),
    ...(options.modules
      ? {
          sheet: textureSheet(ps.UVModule as Obj),
          trails: trailModule(ps.TrailModule as Obj),
          noise: noiseModule(ps.NoiseModule as Obj),
          external: on(ps.ExternalForcesModule) ? { multiplier: Number(((ps.ExternalForcesModule as Obj).multiplierCurve as MinMaxCurve | undefined)?.scalar ?? 1) } : null,
          trigger: on(ps.TriggerModule) ? { inside: Number((ps.TriggerModule as Obj).inside ?? 0), enter: Number((ps.TriggerModule as Obj).enter ?? 0) } : null,
          maxParticles: max,
        }
      : {}),
    ...(render ? { render } : {}),
  };
}
