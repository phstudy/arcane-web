// A particle system on the canvas (a UI particle graphic: a store item's neon frame, an event card's frame, sparkles):
// the same particle simulation the 3D emitters run (three/particles.ts: each particle a pure function of the time, its
// seeded randoms, the start values and the over-the-life modules), laid flat: the system's units times the graphic's
// scale are canvas units around the graphic's pivot (y up), each particle a quad of its texture turned by its rotation,
// in its colour (start colour × colour over the life × the graphic's colour), drawn by its material's own shader on
// the UI layer. The modules a UI particle reads on top: the texture sheet (each particle's frame of the grid, over its
// life, cycles or frames per second, a random row, mirrored shares), noise (a smooth turbulence field the particle
// drifts through, also scaling and turning it), trails (each particle's path over the trail's share of its life, or a
// ribbon through the particles in birth order, a strip drawn with the trail material, its width and colour over the
// trail). The time comes from the motion clock (tests fix it); a canvas showing particles draws every frame.
import * as THREE from "three";
import type { ArenaParticles, ParticleRun, StartColor } from "../content/particles";
import { evalCurve, evalGradient, evalLifeColor, LIFE_COLOR_CH, noiseDrift, noiseField, particleMotion, particleRandom, sampleShape, seedOf, sheetFrame, type ParticleMotion } from "../three/particles";
import type { UiMesh, Xform } from "./gl/mesh";
import type { Rgba, UiNode } from "./tree";
import { motionNow } from "../motion/clock";

/** a particle alive at the time asked: its place (system units, y up), size, rotation (radians), colour, sheet frame */
export interface UiParticle {
  /** its number (stable while it lives) and when it was born */
  id: number;
  born: number;
  /** its age as a share of its life */
  life: number;
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
  color: Rgba;
  /** its texture sheet frame: the rectangle of the texture it shows (u0, v0 bottom-left; u1, v1 top-right) */
  u0: number;
  v0: number;
  u1: number;
  v1: number;
}

const GRAVITY = 9.81;
const lerp = (r: readonly [number, number], k: number) => r[0] + (r[1] - r[0]) * k;

/** scratch objects of the simulation (no allocation per particle) */
const P = new THREE.Vector3();
const D = new THREE.Vector3();
const V = new THREE.Vector3();
const MOTION: ParticleMotion = { local: new THREE.Vector3(), world: new THREE.Vector3(), spin: 0 };
const SHAPE = new THREE.Matrix4();
const Q = new THREE.Quaternion();
const E = new THREE.Euler();
const LIFE = new Float32Array(4);
const TINT = new Float32Array(4);
const NOISE = new Float32Array(3);
const DRIFT = new THREE.Vector3();
const DEG = Math.PI / 180;

/** the random channels a particle's values come from */
const CH = { life: 0, shape: 1, speed: 5, color: 9, size: 10, sizeY: 11, rotation: 12, spin: 13, frame: 14, row: 15, flipU: 16, flipV: 17, trail: 18, trailLife: 19 } as const;


// ---- simulation ----------------------------------------------------------------------------------------------------

/** a system's constants for one evaluation */
interface Sim {
  data: ArenaParticles;
  seed: number;
  /** what the system's script set up for this play (force fields, a trigger, its max particles) */
  run?: ParticleRun | undefined;
}

const BIRTH = new THREE.Vector3();

/**
 * Particle `id`'s place `age` seconds after its birth at `born`, into P (system units): its start on the shape, its
 * speed along the shape's direction, the motion modules (particleMotion), gravity, and the noise's drift.
 */
function placeAt(sim: Sim, id: number, born: number, age: number, life: number): boolean {
  const { data, seed } = sim;
  const s = data.shape;
  if (s) {
    sampleShape(s, particleRandom(seed, id, CH.shape), particleRandom(seed, id, CH.shape + 1), particleRandom(seed, id, CH.shape + 2), particleRandom(seed, id, CH.shape + 3), P, D);
    P.applyMatrix4(SHAPE);
    D.transformDirection(SHAPE);
  } else {
    P.set(0, 0, 0);
    D.set(0, 0, 1);
  }
  // the motion modules (velocity, force, limit velocity over the lifetime), shared with the 3D emitters; laid flat, the
  // world's axes are the canvas's
  const m = particleMotion(data, seed, id, age, life, V.copy(D).multiplyScalar(lerp(data.speed, particleRandom(seed, id, CH.speed))), lerp(data.size, particleRandom(seed, id, CH.size)), MOTION, sim.run ? { run: sim.run, birth: BIRTH.copy(P) } : undefined);
  // a trigger killed it on its way
  if ((m.killedAt ?? Infinity) <= age) return false;
  P.add(m.local).add(m.world);
  P.y -= 0.5 * GRAVITY * data.gravity * age * age;
  // the engine's noise source is not public: this smooth value-noise drift approximates its look, not its values
  const n = data.noise;
  if (n) {
    // the drift: the field's push summed along the particle's path (shared with the 3D emitters)
    noiseDrift(n, P.x, P.y, P.z, born, age, life, DRIFT);
    P.x += DRIFT.x;
    P.y += DRIFT.y;
  }
  return true;
}

/** a colour picked per particle (a constant, between two, or from a gradient) at random `k`, into `out` */
function pickColor(c: StartColor, k: number, out: Float32Array): void {
  if (c.kind === "between") for (let i = 0; i < 4; i++) out[i] = c.min[i]! + (c.max[i]! - c.min[i]!) * k;
  else evalGradient(c.gradient, k, out);
}

/** the shape's matrix for a system (set before placing its particles) */
function shapeMatrix(data: ArenaParticles): void {
  const s = data.shape;
  if (!s) return;
  const k = s.type === 5 ? s.scale : ([1, 1, 1] as const);
  SHAPE.compose(P.set(s.position[0], s.position[1], s.position[2]), Q.setFromEuler(E.set(s.rotation[0] * DEG, s.rotation[1] * DEG, s.rotation[2] * DEG, "YXZ")), D.set(k[0], k[1], k[2]));
}

/**
 * Calls `each` with every particle of `data` alive at `t` seconds after the system started (reusing one object); none
 * is born at or after `stopAt` (the system stopped emitting then: those alive live out their lives).
 */
export function simulate(data: ArenaParticles, t: number, each: (p: UiParticle) => void, stopAt = Infinity, run?: ParticleRun): void {
  const sim: Sim = { data, seed: seedOf(data.name), run };
  const seed = sim.seed;
  const maxLife = Math.max(data.lifetime[0], data.lifetime[1], 1e-3);
  shapeMatrix(data);
  const out: UiParticle = { id: 0, born: 0, life: 0, x: 0, y: 0, w: 0, h: 0, rotation: 0, color: [1, 1, 1, 1], u0: 0, v0: 0, u1: 1, v1: 1 };
  const sheet = data.sheet;
  const place = (id: number, born: number) => {
    const age = t - born;
    const life = lerp(data.lifetime, particleRandom(seed, id, CH.life));
    if (age < 0 || age >= life) return;
    const u = age / life;
    if (!placeAt(sim, id, born, age, life)) return;
    pickColor(data.color, particleRandom(seed, id, CH.color), TINT);
    if (data.colorOverLife) {
      evalLifeColor(data.colorOverLife, u, particleRandom(seed, id, LIFE_COLOR_CH), LIFE);
      for (let i = 0; i < 4; i++) TINT[i]! *= LIFE[i]!;
    }
    let grow = data.sizeOverLife ? Math.max(0, evalCurve(data.sizeOverLife, u)) : 1;
    let turn = 0;
    const n = data.noise;
    if (n && (n.sizeAmount || n.rotationAmount)) {
      noiseField(n, P.x, P.y, P.z, t, NOISE);
      const strength = evalCurve(n.strength[0], u);
      grow *= Math.max(0, 1 + NOISE[2]! * strength * n.sizeAmount);
      turn = NOISE[2]! * strength * n.rotationAmount * DEG * age;
    }
    const sx = lerp(data.size, particleRandom(seed, id, CH.size)) * grow;
    out.id = id;
    out.born = born;
    out.life = u;
    out.x = P.x;
    out.y = P.y;
    out.w = sx;
    out.h = data.sizeY ? lerp(data.sizeY, particleRandom(seed, id, CH.sizeY)) * grow : sx;
    out.rotation = lerp(data.rotation, particleRandom(seed, id, CH.rotation)) + (data.spin ? lerp(data.spin, particleRandom(seed, id, CH.spin)) * age : 0) + MOTION.spin + turn;
    out.color[0] = TINT[0]!;
    out.color[1] = TINT[1]!;
    out.color[2] = TINT[2]!;
    out.color[3] = TINT[3]!;
    // the frame: its start plus its frame over the cycle (or at its rate), on the grid row by row from the top
    if (sheet) sheetFrame(sheet, seed, id, u, age, out);
    each(out);
  };
  // a play its script set up (a fly-up: its bursts all within one short cycle) keeps the system's max particles: the
  // first born that many (none of them dies before the last is born), the later ones are not emitted
  const capped = run && !data.looping && data.maxParticles !== undefined;
  const births: [id: number, born: number][] = [];
  const emit = capped ? (id: number, born: number) => void births.push([id, born]) : place;
  const loopStart = data.prewarm ? -Infinity : data.delay;
  const end = Math.min(stopAt, data.looping ? Infinity : data.delay + data.duration);
  if (data.rate > 0) {
    const first = Math.ceil((t - maxLife) * data.rate);
    const last = Math.floor(t * data.rate);
    for (let k = first; k <= last; k++) {
      const born = k / data.rate;
      if (born >= loopStart && born < end) emit(k, born);
    }
  }
  if (data.bursts.length) {
    const dur = Math.max(data.duration, 1e-3);
    const firstLoop = Math.floor((t - maxLife - data.delay) / dur);
    const lastLoop = Math.floor((t - data.delay) / dur);
    for (let loop = firstLoop; loop <= lastLoop; loop++) {
      if ((!data.prewarm && loop < 0) || (!data.looping && loop !== 0)) continue;
      for (let bi = 0; bi < data.bursts.length; bi++) {
        const b = data.bursts[bi]!;
        for (let j = 0; j < b.cycles; j++) {
          const born = data.delay + loop * dur + b.time + j * b.interval;
          if (born >= stopAt) continue;
          for (let i = 0; i < b.count; i++) emit(-1 - (((loop * 64 + bi) * 256 + j) * 4096 + i), born);
        }
      }
    }
  }
  if (capped) {
    births.sort((a, b) => a[1] - b[1]);
    for (const [id, born] of births.slice(0, data.maxParticles)) place(id, born);
  }
}

// ---- meshes ------------------------------------------------------------------------------------------------------

/** the particle's corners (bottom-left, top-left, top-right, bottom-right) */
const CORNERS = [-0.5, -0.5, -0.5, 0.5, 0.5, 0.5, 0.5, -0.5];
const COLOR: Rgba = [0, 0, 0, 0];

/**
 * Writes a system's particles at `t` seconds as quads of `mesh` (the rect's space, y up): its origin at (ox, oy),
 * `scale` canvas units per system unit, each particle turned by its rotation (clockwise on screen), in its colour times
 * `color` (the graphic's), showing its texture sheet frame. The material's shader draws them (its texture, tint and
 * blending). Returns how many it wrote.
 */
export function particleMesh(mesh: UiMesh, t: Xform, data: ArenaParticles, time: number, ox: number, oy: number, scale: number, color: Rgba, stopAt = Infinity, run?: ParticleRun): number {
  let n = 0;
  simulate(data, time, (p) => {
    const a = p.color[3] * color[3];
    if (a <= 0 || p.w <= 0) return;
    n++;
    COLOR[0] = p.color[0] * color[0];
    COLOR[1] = p.color[1] * color[1];
    COLOR[2] = p.color[2] * color[2];
    COLOR[3] = a;
    const cx = ox + p.x * scale;
    const cy = oy + p.y * scale;
    const cos = Math.cos(-p.rotation);
    const sin = Math.sin(-p.rotation);
    const w = p.w * scale;
    const h = p.h * scale;
    for (let i = 0; i < 4; i++) {
      const x = CORNERS[i * 2]! * w;
      const y = CORNERS[i * 2 + 1]! * h;
      const right = CORNERS[i * 2]! > 0;
      const top = CORNERS[i * 2 + 1]! > 0;
      mesh.vert(t, cx + x * cos - y * sin, cy + x * sin + y * cos, COLOR, right ? p.u1 : p.u0, top ? p.v1 : p.v0);
    }
  }, stopAt, run);
  return n;
}

/** a trail's points (newest first): places, widths and colours, reused */
const TRAIL_POINTS = 64;
const TRAIL_X = new Float32Array(TRAIL_POINTS);
const TRAIL_Y = new Float32Array(TRAIL_POINTS);
const TRAIL_W = new Float32Array(TRAIL_POINTS);
const TRAIL_C = new Float32Array(TRAIL_POINTS * 4);
const TRAIL_SEGMENTS = 16;
const TW = new Float32Array(4);
const TL = new Float32Array(4);
const SC0: Rgba = [0, 0, 0, 0];
const SC1: Rgba = [0, 0, 0, 0];

/** a trail point's colour times the graphic's, into `out` */
function pointColor(i: number, color: Rgba, out: Rgba): Rgba {
  for (let c = 0; c < 4; c++) out[c] = TRAIL_C[i * 4 + c]! * color[c]!;
  return out;
}

/**
 * A strip through trail points 0..n-1 (newest first) as quads of `mesh`: each segment as wide as its points' widths
 * across it, the texture stretched once along the trail (texture mode stretch) or once per segment.
 */
function strip(mesh: UiMesh, t: Xform, n: number, textureMode: number, ox: number, oy: number, scale: number, color: Rgba): number {
  let quads = 0;
  for (let i = 0; i + 1 < n; i++) {
    const x0 = TRAIL_X[i]!;
    const y0 = TRAIL_Y[i]!;
    const x1 = TRAIL_X[i + 1]!;
    const y1 = TRAIL_Y[i + 1]!;
    const len = Math.hypot(x1 - x0, y1 - y0);
    if (len <= 1e-6) continue;
    const nx = -(y1 - y0) / len;
    const ny = (x1 - x0) / len;
    const w0 = TRAIL_W[i]! / 2;
    const w1 = TRAIL_W[i + 1]! / 2;
    const ua = textureMode === 0 ? i / (n - 1) : 0;
    const ub = textureMode === 0 ? (i + 1) / (n - 1) : 1;
    const c0 = pointColor(i, color, SC0);
    const c1 = pointColor(i + 1, color, SC1);
    mesh.vert(t, ox + (x0 - nx * w0) * scale, oy + (y0 - ny * w0) * scale, c0, ua, 0);
    mesh.vert(t, ox + (x0 + nx * w0) * scale, oy + (y0 + ny * w0) * scale, c0, ua, 1);
    mesh.vert(t, ox + (x1 + nx * w1) * scale, oy + (y1 + ny * w1) * scale, c1, ub, 1);
    mesh.vert(t, ox + (x1 - nx * w1) * scale, oy + (y1 - ny * w1) * scale, c1, ub, 0);
    quads++;
  }
  return quads;
}

/**
 * Writes the system's trails at `t` seconds as quads of `mesh` (drawn with the trail material): behind each particle
 * with a trail, its places over the trail's share of its life (newest first), a strip as wide as the particle times the
 * width over the trail, coloured by the particle's colour (when inherited) times the colour over the trail and over
 * the life; a ribbon joins the particles alive in the order they were born. Returns how many quads it wrote.
 */
export function trailMesh(mesh: UiMesh, t: Xform, data: ArenaParticles, time: number, ox: number, oy: number, scale: number, color: Rgba, stopAt = Infinity, run?: ParticleRun): number {
  const tr = data.trails;
  if (!tr) return 0;
  const sim: Sim = { data, seed: seedOf(data.name), run };
  const seed = sim.seed;
  if (tr.ribbon) {
    // a ribbon: the live particles in birth order, each a point with its own width and colour (newest first)
    let n = 0;
    simulate(data, time, (p) => {
      if (n >= TRAIL_POINTS) return;
      TRAIL_X[n] = p.x;
      TRAIL_Y[n] = p.y;
      TRAIL_W[n] = tr.sizeAffectsWidth ? p.w : 1;
      for (let c = 0; c < 4; c++) TRAIL_C[n * 4 + c] = tr.inheritColor ? p.color[c]! : 1;
      n++;
    }, stopAt, run);
    TRAIL_X.subarray(0, n).reverse();
    TRAIL_Y.subarray(0, n).reverse();
    TRAIL_W.subarray(0, n).reverse();
    for (let i = 0; i < n / 2; i++)
      for (let c = 0; c < 4; c++) {
        const j = (n - 1 - i) * 4 + c;
        const v = TRAIL_C[i * 4 + c]!;
        TRAIL_C[i * 4 + c] = TRAIL_C[j]!;
        TRAIL_C[j] = v;
      }
    for (let i = 0; i < n; i++) {
      const k = n > 1 ? i / (n - 1) : 0;
      TRAIL_W[i]! *= evalCurve(tr.widthOverTrail, k);
      pickColor(tr.colorOverTrail, k, TW);
      for (let c = 0; c < 4; c++) TRAIL_C[i * 4 + c]! *= TW[c]!;
    }
    return strip(mesh, t, n, tr.textureMode, ox, oy, scale, color);
  }
  let quads = 0;
  simulate(data, time, (p) => {
    if (particleRandom(seed, p.id, CH.trail) >= tr.ratio) return;
    const life = lerp(data.lifetime, particleRandom(seed, p.id, CH.life));
    const age = time - p.born;
    const length = lerp(tr.lifetime, particleRandom(seed, p.id, CH.trailLife)) * life * (tr.sizeAffectsLifetime ? p.w : 1);
    const span = Math.min(age, length);
    if (span <= 0) return;
    const n = TRAIL_SEGMENTS + 1;
    const head = tr.sizeAffectsWidth ? p.w : 1;
    pickColor(tr.colorOverLifetime, p.life, TL);
    for (let c = 0; c < 4; c++) TL[c]! *= tr.inheritColor ? p.color[c]! : 1;
    for (let i = 0; i < n; i++) {
      const k = i / (n - 1);
      TRAIL_W[i] = head * evalCurve(tr.widthOverTrail, k);
      pickColor(tr.colorOverTrail, k, TW);
      for (let c = 0; c < 4; c++) TRAIL_C[i * 4 + c] = TL[c]! * TW[c]!;
    }
    // the particle's past places (placing them moves the scratch vector the particle was read from: read it first)
    for (let i = 0; i < n; i++) {
      placeAt(sim, p.id, p.born, age - (span * i) / (n - 1), life);
      TRAIL_X[i] = P.x;
      TRAIL_Y[i] = P.y;
    }
    quads += strip(mesh, t, n, tr.textureMode, ox, oy, scale, color);
  }, stopAt, run);
  return quads;
}

/** A script plays the particle systems at and below `node` (its children with it): each starts over now. */
export function playParticles(node: UiNode): void {
  for (const c of node.components) {
    if (c.kind !== "Particles") continue;
    c.playedAt = motionNow();
    c.stoppedAt = undefined;
  }
  for (const ch of node.children) playParticles(ch);
}
