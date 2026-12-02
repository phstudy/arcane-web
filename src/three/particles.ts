// A particle system (content/particles.ts) drawn as the engine's particle renderer draws it, built on the CPU in the
// emitter's parent's space with the particle's colour and texture coordinates (its texture sheet frame) as the vertex
// streams the material's own program reads: billboards facing the view (or the world, the emitter, the camera's
// position), stretched billboards along the particle's velocity (its size times the length scale plus its speed times
// the velocity scale, trailing behind it), horizontal and vertical billboards, meshes turned and scaled per particle;
// at most the renderer's maximum share of the screen. Trails (the trail module) are strips behind each particle (or
// a ribbon through them) facing the camera, drawn with the renderer's trail material. The particles are worked out
// from the clock alone: particle k of a steady emission left the emitter at k / rate, its random start values come
// from a hash of its number, so the system at time t is the same however the frames fell (and a prewarmed system is
// full from the first frame). Every frame fills preallocated buffers: no allocation per frame.
import * as THREE from "three";
import type { ArenaGeometry } from "../content/arena";
import { SORT_CENTRE, SORT_FUDGE } from "./transparent-sort";
import type { SubEmitterLink, ArenaParticles, Curve, Range, ScalarRange, ForceFieldPlaced, Gradient, LifeColor, LifeValue, ParticleNoise, ParticleRun, ParticleShape, StartColor, TextureSheet, TriggerPlaced } from "../content/particles";

const GRAVITY = 9.81;

/** what triggers a sub-emitter (the sub-emitters module's type): a parent particle's birth, collision, death, a trigger
 *  or a script */
export const SUB_EMITTER = { birth: 0, collision: 1, death: 2, trigger: 3, manual: 4 } as const;

/** what a sub-emitter's particles take from the parent particle (the module's properties flags) */
export const SUB_INHERIT = { color: 1, size: 2, rotation: 4, lifetime: 8, duration: 16 } as const;
const DEG = Math.PI / 180;

/** a stable random number in [0, 1) for particle `id`, channel `ch` of a system seeded `seed` */
export function particleRandom(seed: number, id: number, ch: number): number {
  let h = Math.imul(seed ^ Math.imul(id | 0, 0x9e3779b1), 0x85ebca77) ^ Math.imul(ch + 1, 0xc2b2ae3d) ^ Math.imul((id / 4294967296) | 0, 0x27d4eb2f);
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function seedOf(name: string): number {
  let h = 2166136261;
  for (let i = 0; i < name.length; i++) h = Math.imul(h ^ name.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** an animation curve (Hermite between keys) at `t` */
export function evalCurve(c: Curve, t: number): number {
  const n = c.length / 4;
  if (t <= c[0]!) return c[1]!;
  for (let i = 0; i < n - 1; i++) {
    const t0 = c[i * 4]!;
    const t1 = c[i * 4 + 4]!;
    if (t > t1) continue;
    const dt = t1 - t0;
    if (dt <= 0) return c[i * 4 + 5]!;
    const s = (t - t0) / dt;
    const v0 = c[i * 4 + 1]!;
    const m0 = c[i * 4 + 3]! * dt;
    const v1 = c[i * 4 + 5]!;
    const m1 = c[i * 4 + 6]! * dt;
    const s2 = s * s;
    const s3 = s2 * s;
    return (2 * s3 - 3 * s2 + 1) * v0 + (s3 - 2 * s2 + s) * m0 + (-2 * s3 + 3 * s2) * v1 + (s3 - s2) * m1;
  }
  return c[(n - 1) * 4 + 1]!;
}

/** the random channel a particle's colour over its life picks from (between two gradients or colours, a random point) */
export const LIFE_COLOR_CH = 42;

/** scratch for evalLifeColor */
const LIFE_MIN = new Float32Array(4);

/**
 * a particle's colour over its life at `u` of it into `out` (rgba): the gradient there, or between the two gradients by
 * the particle's random `k`, or a random gradient point (`k`) for the whole life
 */
export function evalLifeColor(c: LifeColor, u: number, k: number, out: Float32Array): void {
  if (c.random) return evalGradient(c.gradient, k, out);
  evalGradient(c.gradient, u, out);
  if (!c.min) return;
  evalGradient(c.min, u, LIFE_MIN);
  for (let i = 0; i < 4; i++) out[i] = LIFE_MIN[i]! + (out[i]! - LIFE_MIN[i]!) * k;
}

/** a gradient at `t` into `out` (rgba) */
export function evalGradient(g: Gradient, t: number, out: Float32Array, at = 0): void {
  const c = g.colors;
  const nc = c.length / 4;
  let i = 0;
  while (i < nc - 1 && t > c[(i + 1) * 4]!) i++;
  if (nc === 0) out[at] = out[at + 1] = out[at + 2] = 1;
  else if (i >= nc - 1 || t <= c[0]!) {
    const k = (t <= c[0]! ? 0 : Math.min(i, nc - 1)) * 4;
    for (let j = 1; j < 4; j++) out[at + j - 1] = c[k + j]!;
  } else {
    const t0 = c[i * 4]!;
    const k = g.fixed ? 0 : (t - t0) / Math.max(c[(i + 1) * 4]! - t0, 1e-6);
    for (let j = 1; j < 4; j++) out[at + j - 1] = c[i * 4 + j]! + (c[(i + 1) * 4 + j]! - c[i * 4 + j]!) * k;
  }
  const a = g.alphas;
  const na = a.length / 2;
  let j = 0;
  while (j < na - 1 && t > a[(j + 1) * 2]!) j++;
  if (na === 0) out[at + 3] = 1;
  else if (j >= na - 1 || t <= a[0]!) out[at + 3] = a[(t <= a[0]! ? 0 : Math.min(j, na - 1)) * 2 + 1]!;
  else {
    const k = g.fixed ? 0 : (t - a[j * 2]!) / Math.max(a[(j + 1) * 2]! - a[j * 2]!, 1e-6);
    out[at + 3] = a[j * 2 + 1]! + (a[(j + 1) * 2 + 1]! - a[j * 2 + 1]!) * k;
  }
}

const lerp = (r: readonly [number, number], k: number) => r[0] + (r[1] - r[0]) * k;
const between = (a: number, b: number, k: number) => a + (b - a) * k;

/** a value over the life at `u` for a particle's random `k` (between its two curves) */
export const evalLife = (v: LifeValue, u: number, k: number): number => (v.min === v.max ? evalCurve(v.max, u) : between(evalCurve(v.min, u), evalCurve(v.max, u), k));

/** a value over the life that does not change over the life (flat curves) */
const flatCurve = (v: LifeValue): boolean => v.min.length === 8 && v.max.length === 8 && v.min[1] === v.min[5] && v.max[1] === v.max[5] && v.min[2] === 0 && v.max[2] === 0 && v.min[7] === 0 && v.max[7] === 0;

/** where a particle has moved since it was born, besides gravity: in the emitter's space, along the world's axes, and its extra turn */
export interface ParticleMotion {
  local: THREE.Vector3;
  world: THREE.Vector3;
  /** radians (rotation by speed) */
  spin: number;
  /** the age at which a trigger killed it (Infinity: none did) */
  killedAt?: number;
}

/**
 * A play's force fields and trigger acting on a system laid flat in its own space (a UI system: its emitter's space is
 * the system's), with the particle's birth place in that space.
 */
export interface MotionRun {
  run: ParticleRun;
  birth: THREE.Vector3;
}

const fieldQ = new THREE.Quaternion();
const fieldQi = new THREE.Quaternion();
const fieldP = new THREE.Vector3();
const fieldA = new THREE.Vector3();
const fieldF = new THREE.Vector3();

/** whether `q` (the field's own space) lies in the field's volume: inside the end range, not inside the start range */
function inField(f: ForceFieldPlaced, q: THREE.Vector3): boolean {
  switch (f.shape) {
    case 3: {
      // a box: the ranges are its half extents along its axes
      const m = Math.max(Math.abs(q.x), Math.abs(q.y), Math.abs(q.z));
      return m <= f.endRange && m >= f.startRange;
    }
    case 2: {
      // a cylinder along its y axis, `length` long
      const r = Math.hypot(q.x, q.z);
      return Math.abs(q.y) <= f.length / 2 && r <= f.endRange && r >= f.startRange;
    }
    case 1: {
      const r = q.length();
      return q.y >= 0 && r <= f.endRange && r >= f.startRange;
    }
    default: {
      const r = q.length();
      return r <= f.endRange && r >= f.startRange;
    }
  }
}

/**
 * The force fields' push on a particle at `pos` (the system's space) over a step of `h` seconds, onto `v` (the
 * system's space). Unity 2020.3's manual (Particle System Force Field,
 * https://docs.unity3d.com/2020.3/Documentation/Manual/class-ParticleSystemForceField.html) gives what each parameter
 * does: forces act on the particles inside the volume between the start and end ranges, in the field's local space;
 * gravity attracts them toward the focal point, which the gravity focus moves from the centre (0) to the outer edge
 * (1); drag slows them; the external forces module scales the push. It leaves the units and the fall-off open: here
 * the gravity pulls in proportion to the distance to the focal point (an acceleration of gravity × distance) and the
 * drag removes the share drag × h of the velocity each step (all of it at most), applied before the pull.
 */
function fieldPush(fields: readonly ForceFieldPlaced[], pos: THREE.Vector3, h: number, multiplier: number, v: THREE.Vector3): void {
  for (const f of fields) {
    fieldQ.set(f.rotation[0], f.rotation[1], f.rotation[2], f.rotation[3]);
    const q = fieldP.set(pos.x - f.position[0], pos.y - f.position[1], pos.z - f.position[2]).applyQuaternion(fieldQi.copy(fieldQ).invert());
    if (!inField(f, q)) continue;
    if (f.drag > 0) v.multiplyScalar(Math.max(0, 1 - f.drag * h));
    // the focal point: on the line from the centre through the particle, at the focus's share of the end range
    const r = q.length();
    fieldF.copy(q).multiplyScalar(r > 1e-6 ? (f.gravityFocus * f.endRange) / r : 0);
    fieldA.subVectors(fieldF, q).applyQuaternion(fieldQ).multiplyScalar(f.gravity * multiplier * h);
    v.add(fieldA);
  }
}

/** whether `pos` (the system's space) lies in the trigger box */
function inTrigger(t: TriggerPlaced, pos: THREE.Vector3): boolean {
  fieldQ.set(t.rotation[0], t.rotation[1], t.rotation[2], t.rotation[3]).invert();
  const q = fieldP.set(pos.x - t.position[0], pos.y - t.position[1], pos.z - t.position[2]).applyQuaternion(fieldQ);
  return Math.abs(q.x) <= t.half[0] && Math.abs(q.y) <= t.half[1];
}

/** the random channels the motion modules pick from (the start speed's and velocity's are the emitters' own) */
const MOTION_CH = { vx: 6, vy: 7, vz: 8, speedModifier: 20, fx: 21, fy: 22, fz: 23, limit: 24, drag: 25, bySpeed: 26, limitX: 27, limitY: 28, limitZ: 29, orbitX: 30, orbitY: 31, orbitZ: 32, offX: 33, offY: 34, offZ: 35, radial: 36, randomize: 64 } as const;
/** the step the motion modules are integrated at (the engine steps them per frame: 30 a second here) */
const MOTION_STEP = 1 / 30;
const MAX_MOTION_STEPS = 90;
const vBase = new THREE.Vector3();
const vWorld = new THREE.Vector3();
const vAnim = new THREE.Vector3();
const vBase0 = new THREE.Vector3();
const vWorld0 = new THREE.Vector3();

/** the velocity over the lifetime's linear part at `u` into `out` */
function animatedVelocity(v: NonNullable<ArenaParticles["velocity"]>, seed: number, id: number, u: number, out: THREE.Vector3): THREE.Vector3 {
  return out.set(evalLife(v.x, u, particleRandom(seed, id, MOTION_CH.vx)), evalLife(v.y, u, particleRandom(seed, id, MOTION_CH.vy)), evalLife(v.z, u, particleRandom(seed, id, MOTION_CH.vz)));
}

/** an excess over a limit cut by the dampen share per engine frame, over a step of `h` seconds */
const limited = (value: number, limit: number, dampen: number, h: number): number => (Math.abs(value) <= limit ? value : Math.sign(value) * (limit + (Math.abs(value) - limit) * Math.pow(1 - dampen, h / MOTION_STEP)));

/**
 * How particle `id` of `data` (seeded `seed`) has moved `age` seconds after its birth, its life `life` seconds, its
 * start velocity `start` (the emitter's space) and size `size`, into `out`: the start velocity and the velocity over the
 * lifetime (times its speed modifier), the force over the lifetime accelerating it, the limit velocity cutting the
 * share `dampen` of its speed over the limit each engine frame and its drag slowing it (times its size or speed when
 * asked), its rotation by speed turning it (an angular velocity over the speed range, or a constant one). Without a
 * force, a limit, rotation by speed or a velocity changing over the life it is the closed form; else the modules are
 * stepped at the engine's frame rate from the birth (the same at an age however the frames fell).
 */
export function particleMotion(data: ArenaParticles, seed: number, id: number, age: number, life: number, start: THREE.Vector3, size: number, out: ParticleMotion, run?: MotionRun, birth: THREE.Vector3 | undefined = run?.birth, cache?: MotionCache): ParticleMotion {
  out.local.set(0, 0, 0);
  out.world.set(0, 0, 0);
  out.spin = 0;
  out.killedAt = Infinity;
  const vel = data.velocity;
  const constantVelocity = !vel || (!vel.speedModifier && flatCurve(vel.x) && flatCurve(vel.y) && flatCurve(vel.z));
  // force fields (the external forces module) and a trigger: only with a run that places them
  const fields = data.external && run ? run.run.fields : [];
  const trigger = run?.run.trigger ?? null;
  // the orbital and radial parts turn and push about a centre: they need the particle's place (its birth place known)
  const orbit = vel?.orbital && birth ? vel.orbital : null;
  const radial = vel?.radial && birth ? vel.radial : null;
  if (!data.force && !data.limit && !data.rotationBySpeed && constantVelocity && !fields.length && !trigger && !orbit && !radial) {
    out.local.copy(start).multiplyScalar(age);
    if (vel) (vel.world ? out.world : out.local).addScaledVector(animatedVelocity(vel, seed, id, 0, vAnim), age);
    return out;
  }
  const step = (i: number, t0: number, h: number): boolean => motionStep(data, seed, id, life, size, run, birth, orbit, radial, fields, trigger, i, t0, h, out);
  if (!cache) {
    // from the birth: at the engine's step, or longer ones past the most steps
    const steps = Math.min(MAX_MOTION_STEPS, Math.max(1, Math.ceil(age / MOTION_STEP)));
    const h = age / steps;
    vBase.copy(start);
    vWorld.set(0, 0, 0);
    for (let i = 0; i < steps; i++) if (step(i, i * h, h)) return out;
    return out;
  }
  // a particle followed frame after frame: the engine's steps it has run are kept (`cache`), the new ones run on from
  // there, and the part of a step since the last whole one on a copy (the same at an age however the frames fell)
  const whole = Math.floor(age / MOTION_STEP + 1e-9);
  if (cache.id !== id || cache.steps > whole) {
    cache.id = id;
    cache.steps = 0;
    cache.vBase.copy(start);
    cache.vWorld.set(0, 0, 0);
    cache.local.set(0, 0, 0);
    cache.world.set(0, 0, 0);
    cache.spin = 0;
    cache.killedAt = Infinity;
  }
  vBase.copy(cache.vBase);
  vWorld.copy(cache.vWorld);
  out.local.copy(cache.local);
  out.world.copy(cache.world);
  out.spin = cache.spin;
  out.killedAt = cache.killedAt;
  if (out.killedAt !== Infinity) return out;
  for (let i = cache.steps; i < whole; i++) if (step(i, i * MOTION_STEP, MOTION_STEP)) break;
  cache.steps = whole;
  cache.vBase.copy(vBase);
  cache.vWorld.copy(vWorld);
  cache.local.copy(out.local);
  cache.world.copy(out.world);
  cache.spin = out.spin;
  cache.killedAt = out.killedAt;
  const rest = age - whole * MOTION_STEP;
  if (out.killedAt === Infinity && rest > 1e-9) step(whole, whole * MOTION_STEP, rest);
  return out;
}

/** a particle's motion after its whole engine steps so far (particleMotion keeps it per particle followed) */
export interface MotionCache {
  id: number;
  steps: number;
  vBase: THREE.Vector3;
  vWorld: THREE.Vector3;
  local: THREE.Vector3;
  world: THREE.Vector3;
  spin: number;
  killedAt: number;
}

export const motionCache = (): MotionCache => ({ id: -1, steps: 0, vBase: new THREE.Vector3(), vWorld: new THREE.Vector3(), local: new THREE.Vector3(), world: new THREE.Vector3(), spin: 0, killedAt: Infinity });

/** `from`'s kept motion into `to` */
function copyMotion(to: MotionCache, from: MotionCache): MotionCache {
  to.id = from.id;
  to.steps = from.steps;
  to.vBase.copy(from.vBase);
  to.vWorld.copy(from.vWorld);
  to.local.copy(from.local);
  to.world.copy(from.world);
  to.spin = from.spin;
  to.killedAt = from.killedAt;
  return to;
}

/**
 * Step `i` of a particle's motion modules: from `t0` seconds after its birth over `h`, on vBase / vWorld (its velocity)
 * and `out` (how it has moved). True when a trigger killed it in the step.
 */
function motionStep(
  data: ArenaParticles,
  seed: number,
  id: number,
  life: number,
  size: number,
  run: MotionRun | undefined,
  birth: THREE.Vector3 | undefined,
  orbit: NonNullable<NonNullable<ArenaParticles["velocity"]>["orbital"]> | null,
  radial: NonNullable<NonNullable<ArenaParticles["velocity"]>["radial"]> | null,
  fields: ParticleRun["fields"],
  trigger: ParticleRun["trigger"] | null,
  i: number,
  t0: number,
  h: number,
  out: ParticleMotion,
): boolean {
  const vel = data.velocity;
  const f = data.force;
  const lim = data.limit;
  const rs = data.rotationBySpeed;
  const u = Math.min(1, (t0 + h / 2) / Math.max(life, 1e-6));
  vBase0.copy(vBase);
  vWorld0.copy(vWorld);
  if (f) {
    // a randomized force picks anew each step between its two values
    const r = (ch: number) => particleRandom(seed, f.randomize ? id * 131 + i * 7919 + MOTION_CH.randomize : id, ch);
    (f.world ? vWorld : vBase).add(vAnim.set(evalLife(f.x, u, r(MOTION_CH.fx)), evalLife(f.y, u, r(MOTION_CH.fy)), evalLife(f.z, u, r(MOTION_CH.fz))).multiplyScalar(h));
  }
  if (vel) animatedVelocity(vel, seed, id, u, vAnim);
  else vAnim.set(0, 0, 0);
  const animWorld = !!vel?.world;
  if (lim) {
    if (lim.axes) {
      const lx = evalLife(lim.axes[0], u, particleRandom(seed, id, MOTION_CH.limitX));
      const ly = evalLife(lim.axes[1], u, particleRandom(seed, id, MOTION_CH.limitY));
      const lz = evalLife(lim.axes[2], u, particleRandom(seed, id, MOTION_CH.limitZ));
      vBase.set(limited(vBase.x, lx, lim.dampen, h), limited(vBase.y, ly, lim.dampen, h), limited(vBase.z, lz, lim.dampen, h));
    } else {
      const speed = Math.hypot(vBase.x + vWorld.x, vBase.y + vWorld.y, vBase.z + vWorld.z);
      const l = evalLife(lim.speed, u, particleRandom(seed, id, MOTION_CH.limit));
      if (speed > l && speed > 0) {
        const k = limited(speed, l, lim.dampen, h) / speed;
        vBase.multiplyScalar(k);
        vWorld.multiplyScalar(k);
      }
    }
    const drag = evalLife(lim.drag, u, particleRandom(seed, id, MOTION_CH.drag)) * (lim.dragBySize ? size : 1) * (lim.dragBySpeed ? Math.hypot(vBase.x + vWorld.x, vBase.y + vWorld.y, vBase.z + vWorld.z) : 1);
    if (drag > 0) {
      const k = Math.max(0, 1 - drag * h);
      vBase.multiplyScalar(k);
      vWorld.multiplyScalar(k);
    }
  }
  if (fields.length && run) fieldPush(fields, posOf(run, out), h, data.external?.multiplier ?? 1, vBase);
  const mod = vel?.speedModifier ? evalLife(vel.speedModifier, u, particleRandom(seed, id, MOTION_CH.speedModifier)) : 1;
  // the step moves by the mean of its start and end velocities (exact under a constant force)
  out.local.addScaledVector(vBase0.add(vBase), (h * mod) / 2);
  out.world.addScaledVector(vWorld0.add(vWorld), (h * mod) / 2);
  (animWorld ? out.world : out.local).addScaledVector(vAnim, h * mod);
  if ((orbit || radial) && birth) orbitStep(orbit, radial, seed, id, u, h * mod, birth, out);
  if (trigger && run && inTrigger(trigger, posOf(run, out))) {
    // the trigger's reaction kills it as it enters
    out.killedAt = t0 + h;
    return true;
  }
  if (rs) {
    const speed = Math.hypot(vBase.x + vWorld.x + vAnim.x, vBase.y + vWorld.y + vAnim.y, vBase.z + vWorld.z + vAnim.z) * mod;
    const at = rs.curve ? Math.min(1, Math.max(0, (speed - rs.range[0]) / Math.max(rs.range[1] - rs.range[0], 1e-6))) : u;
    out.spin += evalLife(rs.speed, at, particleRandom(seed, id, MOTION_CH.bySpeed)) * h;
  }
  return false;
}

const orbP = new THREE.Vector3();
const orbC = new THREE.Vector3();
const orbE = new THREE.Euler();
const orbQ = new THREE.Quaternion();
const orbB = new THREE.Vector3();

/**
 * One step of the velocity over the lifetime's orbital and radial parts (Unity's manual: the orbital velocity turns the
 * particle about the system's centre, moved by the offset; the radial velocity moves it away from that centre): the
 * particle's place relative to the centre turned by the angular velocity over `h`, then pushed along it; the change
 * goes into its emitter-space motion. A positive orbital velocity turns clockwise seen from the axis's negative side
 * (the opposite of a rotation by that angle), as the particles' own rotation does.
 */
function orbitStep(orbit: NonNullable<NonNullable<ArenaParticles["velocity"]>["orbital"]> | null, radial: NonNullable<NonNullable<ArenaParticles["velocity"]>["radial"]> | null, seed: number, id: number, u: number, h: number, birth: THREE.Vector3, out: ParticleMotion): void {
  const r = (ch: number) => particleRandom(seed, id, ch);
  if (orbit) orbC.set(evalLife(orbit.offset.x, u, r(MOTION_CH.offX)), evalLife(orbit.offset.y, u, r(MOTION_CH.offY)), evalLife(orbit.offset.z, u, r(MOTION_CH.offZ)));
  else orbC.set(0, 0, 0);
  orbP.copy(birth).add(out.local).add(out.world).sub(orbC);
  const before = orbB.copy(orbP);
  if (orbit) {
    // turned the engine's way: by minus the angular velocity
    orbE.set(-evalLife(orbit.x, u, r(MOTION_CH.orbitX)) * h, -evalLife(orbit.y, u, r(MOTION_CH.orbitY)) * h, -evalLife(orbit.z, u, r(MOTION_CH.orbitZ)) * h);
    orbP.applyQuaternion(orbQ.setFromEuler(orbE));
  }
  if (radial) {
    const len = orbP.length();
    if (len > 1e-6) orbP.multiplyScalar(1 + (evalLife(radial, u, r(MOTION_CH.radial)) * h) / len);
  }
  out.local.add(orbP.sub(before));
}

/** a particle's place in its system's space: its birth place plus how it has moved so far */
const posOfV = new THREE.Vector3();
const posOf = (run: MotionRun, m: ParticleMotion): THREE.Vector3 => posOfV.copy(run.birth).add(m.local).add(m.world);

/**
 * A start position and direction in the shape's space (Unity's, before the shape's own placement) from four random
 * numbers, into `p` and `d`.
 */
export function sampleShape(s: ParticleShape, r0: number, r1: number, r2: number, r3: number, p: THREE.Vector3, d: THREE.Vector3): void {
  const arc = (s.arc || 360) * DEG;
  const radial = (u: number) => s.radius * (1 - s.thickness * (1 - Math.sqrt(u))); // uniform over the disc's band
  switch (s.type) {
    case 0: // sphere
    case 2: { // hemisphere (+z)
      const z = s.type === 2 ? r0 : 2 * r0 - 1;
      const a = r1 * 2 * Math.PI;
      const q = Math.sqrt(Math.max(0, 1 - z * z));
      d.set(q * Math.cos(a), q * Math.sin(a), z);
      p.copy(d).multiplyScalar(s.radius * (1 - s.thickness * (1 - Math.cbrt(r2))));
      return;
    }
    case 4: // cone: from its base disc, heading out along the cone's side
    case 8: { // cone volume: anywhere along its length
      const a = r0 * arc;
      const rr = radial(r1);
      const tan = Math.tan(s.angle * DEG);
      const x = Math.cos(a) * rr;
      const y = Math.sin(a) * rr;
      d.set((x / Math.max(s.radius, 1e-6)) * tan, (y / Math.max(s.radius, 1e-6)) * tan, 1).normalize();
      p.set(x, y, 0);
      if (s.type === 8) p.addScaledVector(d, (r2 * s.length) / Math.max(d.z, 1e-6));
      return;
    }
    case 5: // box: anywhere in the unit box (scaled below), heading along +z
      p.set(r0 - 0.5, r1 - 0.5, r2 - 0.5);
      d.set(0, 0, 1);
      return;
    case 10: { // circle in the xy plane, heading out
      const a = r0 * arc;
      d.set(Math.cos(a), Math.sin(a), 0);
      p.copy(d).multiplyScalar(radial(r1));
      return;
    }
    case 12: // edge along x
      p.set((r0 * 2 - 1) * s.radius, 0, 0);
      d.set(0, 1, 0);
      return;
    case 17: { // donut: about a circle of the radius, inside a tube of the donut radius
      const a = r0 * arc;
      const b = r1 * 2 * Math.PI;
      const tube = s.donutRadius * (1 - s.thickness * (1 - Math.sqrt(r2)));
      d.set(Math.cos(a), Math.sin(a), 0);
      p.set(Math.cos(a) * (s.radius + Math.cos(b) * tube), Math.sin(a) * (s.radius + Math.cos(b) * tube), Math.sin(b) * tube);
      return;
    }
    case 18: // rectangle in the xy plane
      p.set(r0 - 0.5, r1 - 0.5, 0);
      d.set(0, 0, 1);
      return;
    default:
      void r3;
      p.set(0, 0, 0);
      d.set(0, 0, 1);
  }
}

// ---- noise and the texture sheet (the canvas's particles read them too) ---------------------------------------------

/** a smooth value noise in [-1, 1] at (x, y, z) for channel `ch` (trilinear over a hashed lattice, smoothstep weights) */
export function valueNoise(x: number, y: number, z: number, ch: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const z0 = Math.floor(z);
  const fx = x - x0;
  const fy = y - y0;
  const fz = z - z0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const sz = fz * fz * (3 - 2 * fz);
  const h = (i: number, j: number, k: number) => particleRandom(ch, Math.imul(x0 + i, 73856093) ^ Math.imul(y0 + j, 19349663) ^ Math.imul(z0 + k, 83492791), 0) * 2 - 1;
  const a = between(between(h(0, 0, 0), h(1, 0, 0), sx), between(h(0, 1, 0), h(1, 1, 0), sx), sy);
  const b = between(between(h(0, 0, 1), h(1, 0, 1), sx), between(h(0, 1, 1), h(1, 1, 1), sx), sy);
  return between(a, b, sz);
}

/** the noise field's three values at a point and time (its octaves summed, scrolled through over time) into `out` */
export function noiseField(n: ParticleNoise, x: number, y: number, z: number, t: number, out: Float32Array): Float32Array {
  const scroll = n.scrollSpeed * t;
  for (let axis = 0; axis < 3; axis++) {
    let f = n.frequency;
    let amp = 1;
    let sum = 0;
    let norm = 0;
    for (let o = 0; o < n.octaves; o++) {
      sum += valueNoise(x * f + scroll, y * f + scroll, z * f + scroll, axis * 8 + o) * amp;
      norm += amp;
      amp *= n.octaveMultiplier;
      f *= n.octaveScale;
    }
    out[axis] = norm > 0 ? sum / norm : 0;
  }
  return out;
}

/** steps over a particle's age the noise's drift is summed in */
const NOISE_STEPS = 4;
const NOISE = new Float32Array(3);

/**
 * The noise's drift of a particle born at `born` and `age` seconds old (its life `life`) whose path without the noise
 * is at (x, y, z), into `out`: the field's push (its strength over the life, units per second; damped: divided by the
 * frequency) summed along its age, times the position amount. An approximation of the engine's per-frame turbulence.
 */
export function noiseDrift(n: ParticleNoise, x: number, y: number, z: number, born: number, age: number, life: number, out: THREE.Vector3): THREE.Vector3 {
  out.set(0, 0, 0);
  if (!n.positionAmount || age <= 0) return out;
  const dt = age / NOISE_STEPS;
  const damp = n.damping ? 1 / Math.max(n.frequency, 1e-3) : 1;
  for (let k = 0; k < NOISE_STEPS; k++) {
    const a = (k + 0.5) * dt;
    const u = Math.min(1, a / life);
    noiseField(n, x, y, z, born + a, NOISE);
    out.x += NOISE[0]! * evalCurve(n.strength[0], u) * damp * dt;
    out.y += NOISE[1]! * evalCurve(n.strength[1], u) * damp * dt;
    out.z += NOISE[2]! * evalCurve(n.strength[2], u) * damp * dt;
  }
  return out.multiplyScalar(n.positionAmount);
}

/** a texture sheet frame's rectangle (u0, v0 bottom-left; u1, v1 top-right; mirrored when flipped) */
export interface SheetRect {
  u0: number;
  v0: number;
  u1: number;
  v1: number;
}

/** the random channels of the sheet (frame, row, flips, the frame picked once) */
const SHEET_CH = { frame: 14, row: 15, flipU: 16, flipV: 17, frameRange: 34 } as const;
const frac = (v: number) => v - Math.floor(v);

/**
 * Particle `id`'s texture sheet frame at `u` of its life, `age` seconds old, into `out`: its start frame plus its frame
 * over the cycle (or at its rate, or picked once), on the grid row by row from the top (or one row, a random row).
 */
export function sheetFrame(sheet: TextureSheet, seed: number, id: number, u: number, age: number, out: SheetRect): SheetRect {
  const frames = sheet.singleRow ? sheet.tilesX : sheet.tilesX * sheet.tilesY;
  const start = lerp(sheet.startFrame, particleRandom(seed, id, SHEET_CH.frame));
  const over = sheet.frameRange ? lerp(sheet.frameRange, particleRandom(seed, id, SHEET_CH.frameRange)) : evalCurve(sheet.frameOverTime, frac(u * sheet.cycles));
  const f = sheet.fps > 0 ? Math.floor(start * frames + age * sheet.fps) : Math.floor(frac(start + Math.min(0.9999, Math.max(0, over))) * frames);
  const frame = ((f % frames) + frames) % frames;
  const row = sheet.singleRow ? (sheet.row < 0 ? Math.floor(particleRandom(seed, id, SHEET_CH.row) * sheet.tilesY) : sheet.row) : Math.floor(frame / sheet.tilesX);
  const col = sheet.singleRow ? frame : frame % sheet.tilesX;
  const fu = particleRandom(seed, id, SHEET_CH.flipU) < sheet.flipU;
  const fv = particleRandom(seed, id, SHEET_CH.flipV) < sheet.flipV;
  const a = col / sheet.tilesX;
  const b = 1 - (row + 1) / sheet.tilesY;
  const c = a + 1 / sheet.tilesX;
  const d = b + 1 / sheet.tilesY;
  out.u0 = fu ? c : a;
  out.u1 = fu ? a : c;
  out.v0 = fv ? d : b;
  out.v1 = fv ? b : d;
  return out;
}

// ---- the emitter ---------------------------------------------------------------------------------------------------

const CORNERS = [-0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5] as const;
const right = new THREE.Vector3();
const up = new THREE.Vector3();
const forward = new THREE.Vector3();
const camAt = new THREE.Vector3();
const toLocal = new THREE.Matrix4();
const bx = new THREE.Vector3();
const by = new THREE.Vector3();
const bz = new THREE.Vector3();
const t0 = new THREE.Vector3();
const t1 = new THREE.Vector3();
const t2 = new THREE.Vector3();
const TRAIL_TINT = new Float32Array(4);
const TRAIL_LIFE = new Float32Array(4);
/** the step the particles' velocity is measured over (stretched billboards) */
const VELOCITY_DT = 1 / 60;
/** frames of the emitter's moves kept (world-space particles and trails left behind) */
const HISTORY = 128;
const histMatrix = new THREE.Matrix4();
/** segments of each particle's trail */
const TRAIL_SEGMENTS = 16;
/** the trail module's random channels (the canvas's trails use the same) */
const TRAIL_CH = { trail: 18, life: 19 } as const;
/** the random channels of a 3D start rotation's turns about x and y */
const TURN_CH = { x: 40, y: 41 } as const;
/** scratch for meshTurn */
const TURN = new Float64Array(9);

/**
 * A mesh particle's turn as a row-major 3 × 3 matrix (the engine's mesh space): its turn about z (given by its cosine
 * and sine, the way the particles turn on screen), then a 3D start rotation's turns about x and then y (radians, as
 * the engine turns an object by Euler angles: z, x, y).
 */
export function meshTurn(c: number, s: number, rx: number, ry: number, out: Float64Array = new Float64Array(9)): Float64Array {
  const cx = Math.cos(rx), sx = Math.sin(rx), cy = Math.cos(ry), sy = Math.sin(ry);
  // Ry · Rx · Rz: about z (x, y) → (c x + s y, -s x + c y); about x (y, z) → (cos y - sin z, sin y + cos z); about y
  // (x, z) → (cos x + sin z, -sin x + cos z)
  out[0] = cy * c - sy * sx * s;
  out[1] = cy * s + sy * sx * c;
  out[2] = sy * cx;
  out[3] = -cx * s;
  out[4] = cx * c;
  out[5] = -sx;
  out[6] = -sy * c - cy * sx * s;
  out[7] = -sy * s + cy * sx * c;
  out[8] = cy * cx;
  return out;
}

/** render modes */
const STRETCHED = 1;
const HORIZONTAL = 2;
const VERTICAL = 3;
const MESH = 4;

/** how a draw of the emitter runs its material's program for the camera */
export type EmitterBind = (renderer: THREE.WebGLRenderer, object: THREE.Object3D, camera: THREE.Camera, geometry: THREE.BufferGeometry) => void;

/** One particle system; `update(t)` lays out the particles alive at scene time t (seconds), the draws build their geometry. */
/** the range a MinMaxCurve takes with its scalar set to `s` */
export function rangeWithScalar(r: ScalarRange, s: number): Range {
  return r.min !== undefined ? [r.min, s] : [s * r.factors[0], s * r.factors[1]];
}

/**
 * The values a clip set on a system's module over the scene's clock, each from its time on: what a particle born at a
 * time took (a time going back drops what was set after it; what no live particle can have taken is let go).
 */
export class ClipValues {
  private readonly times: number[] = [];
  private readonly values: number[] = [];

  /** `value` from `now` on; `keep`: seconds back a birth still matters */
  set(now: number, value: number, keep: number): void {
    while (this.times.length && this.times.at(-1)! > now) {
      this.times.pop();
      this.values.pop();
    }
    if (this.values.at(-1) === value) return;
    if (this.times.at(-1) === now) this.values[this.values.length - 1] = value;
    else {
      this.times.push(now);
      this.values.push(value);
    }
    while (this.times.length > 1 && this.times[1]! <= now - keep) {
      this.times.shift();
      this.values.shift();
    }
  }

  /** the value set last at or before `t`, undefined before any */
  at(t: number): number | undefined {
    for (let i = this.times.length - 1; i >= 0; i--) if (this.times[i]! <= t) return this.values[i];
    return undefined;
  }
}

export class ParticleEmitter {
  readonly object3d: THREE.Mesh;
  readonly geometry = new THREE.BufferGeometry();
  /** the trails' strips (drawn with the trail material), when the system has trails and a trail material */
  readonly trailObject: THREE.Mesh | null = null;
  /** the live particles' bounds centre (the object's space) as last built: where the system sorts from */
  private readonly boundsCentre = new THREE.Vector3();
  private readonly trailGeometry: THREE.BufferGeometry | null = null;
  /** the live particles' centres (the first `count` × 3 values), in the emitter's parent's space */
  readonly center: Float32Array;
  private readonly color: Float32Array;
  /** per particle: width, height, rotation */
  private readonly size: Float32Array;
  /** per particle: a 3D start rotation's turns about x and y (radians; meshes) */
  private readonly turn: Float32Array;
  /** a particle's birth place, for the orbital velocity (no allocation per particle) */
  private readonly birthAt = new THREE.Vector3();
  /** per particle: velocity (stretched billboards), its sheet frame, its number, age and life */
  private readonly velocity: Float32Array;
  private readonly rect: Float32Array;
  private readonly ids: Float64Array;
  private readonly ages: Float32Array;
  private readonly lives: Float32Array;
  private readonly position: Float32Array;
  private readonly normal: Float32Array | null = null;
  private readonly vcolor: Float32Array;
  private readonly uv: Float32Array;
  private readonly seed: number;
  private readonly capacity: number;
  private readonly maxLife: number;
  private readonly scale: number;
  /** the emitter's rotation (three.js space, unit columns) */
  private readonly rotation = new THREE.Matrix4();
  private readonly shapeMatrix = new THREE.Matrix4();
  private readonly emitter = new THREE.Matrix4();
  private readonly p = new THREE.Vector3();
  private readonly d = new THREE.Vector3();
  private readonly v = new THREE.Vector3();
  private readonly n = new THREE.Vector3();
  private readonly motion: ParticleMotion = { local: new THREE.Vector3(), world: new THREE.Vector3(), spin: 0 };
  private readonly tint = new Float32Array(4);
  private readonly life = new Float32Array(4);
  private readonly frame: SheetRect = { u0: 0, v0: 0, u1: 1, v1: 1 };
  private readonly mode: number;
  /** the emitter's own place (its matrix's translation): a sub-emitter's particles start at their trigger instead */
  private readonly emitterAt = new THREE.Vector3();
  /** the systems' particles that play this one (a sub-emitter emits only for them, never by itself) */
  private readonly sources: { parent: ParticleEmitter; link: SubEmitterLink }[] = [];
  /** per particle: where its trigger was (a sub-emitter's particle), as the parent's particle stood then */
  private readonly origins: Float32Array;
  /** the trigger of the particle being placed or traced (null: the emitter's own particle) */
  private trigger: Trigger | null = null;
  private readonly triggerNow: Trigger = { origin: new THREE.Vector3(), color: new Float32Array(4), size: 1, rotation: 0, lifeScale: 1, inherit: 0 };
  /** a parent particle's state, for its sub-emitters */
  private readonly parentState: ParticleState = { place: new THREE.Vector3(), color: new Float32Array(4), size: 1, rotation: 0 };
  /** a mesh particle's mesh: its vertices (the engine's space), normals, texture coordinates, colours and triangles */
  private readonly mesh: { positions: Float32Array; normals: Float32Array | null; uv: Float32Array | null; colors: Float32Array | null; indices: ArrayLike<number>; vertices: number } | null = null;

  /**
   * `material`: the particle material's own program, `bind` runs it for the camera before each draw; `mesh`: a mesh
   * particle's mesh; `trail`: the trail material's program.
   */
  constructor(
    private readonly data: ArenaParticles,
    material: THREE.Material,
    bind?: EmitterBind,
    extra: { mesh?: ArenaGeometry; trail?: { material: THREE.Material; bind?: EmitterBind } } = {},
  ) {
    this.seed = seedOf(data.name);
    this.maxLife = Math.max(data.lifetime[0], data.lifetime[1], 1e-3);
    const burst = data.bursts.reduce((n, b) => n + b.count * b.cycles, 0);
    const loops = Math.ceil(this.maxLife / Math.max(data.duration, 1e-3)) + 1;
    // a sub-emitter has as many alive as its maximum allows (its triggers come from its parents)
    this.capacity = data.subEmitterOf?.length ? Math.max(1, data.maxParticles ?? 1000) : Math.max(1, Math.ceil(data.rate * this.maxLife) + 2 + burst * loops);
    const cap = this.capacity;
    this.mode = data.render?.mode ?? 0;
    const m = this.mode === MESH ? extra.mesh : undefined;
    if (m) this.mesh = { positions: m.positions, normals: m.normals ?? null, uv: m.uv ?? null, colors: m.colors ?? null, indices: m.indices, vertices: m.positions.length / 3 };
    this.center = new Float32Array(cap * 3);
    this.origins = new Float32Array(cap * 3);
    this.color = new Float32Array(cap * 4);
    this.size = new Float32Array(cap * 3);
    this.turn = new Float32Array(cap * 2);
    this.velocity = new Float32Array(cap * 3);
    this.rect = new Float32Array(cap * 4);
    this.ids = new Float64Array(cap);
    this.ages = new Float32Array(cap);
    this.lives = new Float32Array(cap);
    // per particle: a quad's four corners, or the mesh's vertices
    const verts = this.mesh ? this.mesh.vertices : 4;
    const tris = this.mesh ? this.mesh.indices.length : 6;
    this.position = new Float32Array(cap * verts * 3);
    this.vcolor = new Float32Array(cap * verts * 4);
    this.uv = new Float32Array(cap * verts * 2);
    const index = new Uint32Array(cap * tris);
    for (let i = 0; i < cap; i++) {
      if (this.mesh) for (let k = 0; k < tris; k++) index[i * tris + k] = i * verts + this.mesh.indices[k]!;
      else index.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3], i * 6);
    }
    this.geometry.setAttribute("in_POSITION0", new THREE.BufferAttribute(this.position, 3).setUsage(THREE.DynamicDrawUsage));
    if (this.mesh) {
      this.normal = new Float32Array(cap * verts * 3);
      this.geometry.setAttribute("in_NORMAL0", new THREE.BufferAttribute(this.normal, 3).setUsage(THREE.DynamicDrawUsage));
    }
    this.geometry.setAttribute("in_COLOR0", new THREE.BufferAttribute(this.vcolor, 4).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute("in_TEXCOORD0", new THREE.BufferAttribute(this.uv, 2).setUsage(THREE.DynamicDrawUsage));
    this.geometry.setIndex(new THREE.BufferAttribute(index, 1));
    this.geometry.setDrawRange(0, 0);
    this.object3d = new THREE.Mesh(this.geometry, material);
    this.object3d.name = data.name;
    this.object3d.frustumCulled = false;
    // sorted among the transparent objects by its particles' bounds, biased by its renderer's sorting fudge
    this.object3d.userData[SORT_FUDGE] = data.sortFudge;
    this.object3d.userData[SORT_CENTRE] = this.boundsCentre;
    this.object3d.onBeforeRender = (renderer, _s, camera) => {
      this.build(camera);
      bind?.(renderer, this.object3d, camera, this.geometry);
    };
    this.emitter.fromArray(data.matrix);
    this.emitterAt.setFromMatrixPosition(this.emitter);
    const e = this.emitter.elements;
    this.scale = (Math.hypot(e[0]!, e[1]!, e[2]!) + Math.hypot(e[4]!, e[5]!, e[6]!) + Math.hypot(e[8]!, e[9]!, e[10]!)) / 3;
    this.rotation.extractRotation(this.emitter);
    const s = data.shape;
    if (s) {
      // the shape's own placement (Unity's Euler order: z, then x, then y)
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(s.rotation[0] * DEG, s.rotation[1] * DEG, s.rotation[2] * DEG, "YXZ"));
      const scale = s.type === 5 ? s.scale : [1, 1, 1];
      this.shapeMatrix.compose(new THREE.Vector3(...s.position), q, new THREE.Vector3(scale[0], scale[1], scale[2]));
    }
    const tr = data.trails;
    if (tr && extra.trail) {
      // a quad per trail segment: the particles' trails, or one ribbon through them
      const quads = tr.ribbon ? cap : cap * TRAIL_SEGMENTS;
      const g = new THREE.BufferGeometry();
      g.setAttribute("in_POSITION0", new THREE.BufferAttribute(new Float32Array(quads * 12), 3).setUsage(THREE.DynamicDrawUsage));
      g.setAttribute("in_COLOR0", new THREE.BufferAttribute(new Float32Array(quads * 16), 4).setUsage(THREE.DynamicDrawUsage));
      g.setAttribute("in_TEXCOORD0", new THREE.BufferAttribute(new Float32Array(quads * 8), 2).setUsage(THREE.DynamicDrawUsage));
      const ti = new Uint32Array(quads * 6);
      for (let i = 0; i < quads; i++) ti.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3], i * 6);
      g.setIndex(new THREE.BufferAttribute(ti, 1));
      g.setDrawRange(0, 0);
      const t = new THREE.Mesh(g, extra.trail.material);
      t.name = `${data.name} trails`;
      t.frustumCulled = false;
      t.userData[SORT_FUDGE] = data.sortFudge;
      t.userData[SORT_CENTRE] = this.boundsCentre;
      const trailBind = extra.trail.bind;
      t.onBeforeRender = (renderer, _s, camera) => {
        this.buildTrails(camera, g);
        trailBind?.(renderer, t, camera, g);
      };
      this.trailGeometry = g;
      this.trailObject = t;
    }
  }

  /** the camera's axes and place in the emitter's parent's space */
  private viewOf(camera: THREE.Camera): void {
    toLocal.copy(this.object3d.matrixWorld).invert();
    const m = camera.matrixWorld.elements;
    right.set(m[0]!, m[1]!, m[2]!).transformDirection(toLocal);
    up.set(m[4]!, m[5]!, m[6]!).transformDirection(toLocal);
    forward.set(-m[8]!, -m[9]!, -m[10]!).transformDirection(toLocal);
    camAt.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(toLocal);
  }

  /**
   * The axes particle `i` is laid along (into bx, by, bz: right, up, and the facing for meshes), as its renderer
   * aligns it: the view, the world, the emitter, the camera's position; horizontal (flat, facing up) and vertical
   * (upright, turned to the camera) billboards.
   */
  private axes(i: number): void {
    const align = this.data.render?.alignment ?? 0;
    if (this.mode === HORIZONTAL) {
      bx.set(-1, 0, 0).transformDirection(toLocal);
      by.set(0, 0, 1).transformDirection(toLocal);
      bz.set(0, -1, 0).transformDirection(toLocal);
      return;
    }
    if (this.mode === VERTICAL) {
      by.set(0, 1, 0).transformDirection(toLocal);
      bx.copy(right).addScaledVector(by, -right.dot(by)).normalize();
      bz.crossVectors(bx, by);
      return;
    }
    if (align === 1) {
      // the world's axes (the original's x, mirrored)
      bx.set(-1, 0, 0).transformDirection(toLocal);
      by.set(0, 1, 0).transformDirection(toLocal);
      bz.set(0, 0, 1).transformDirection(toLocal);
    } else if (align === 2) {
      // the emitter's axes
      const e = this.rotation.elements;
      bx.set(-e[0]!, -e[1]!, -e[2]!);
      by.set(e[4]!, e[5]!, e[6]!);
      bz.set(e[8]!, e[9]!, e[10]!);
    } else if (align === 3 || align === 4) {
      // facing the camera's position
      bz.set(camAt.x - this.center[i * 3]!, camAt.y - this.center[i * 3 + 1]!, camAt.z - this.center[i * 3 + 2]!).normalize();
      bx.crossVectors(up, bz).normalize();
      by.crossVectors(bz, bx);
      bz.negate();
    } else {
      bx.copy(right);
      by.copy(up);
      bz.copy(forward);
    }
  }

  /** the centre of the live particles' box (the object's space); none alive: the emitter's position */
  private centreOfLive(): THREE.Vector3 {
    const n = this.alive;
    if (n === 0) return this.boundsCentre.setFromMatrixPosition(this.emitter);
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (let i = 0; i < n; i++) {
      const x = this.center[i * 3]!, y = this.center[i * 3 + 1]!, z = this.center[i * 3 + 2]!;
      x0 = Math.min(x0, x); y0 = Math.min(y0, y); z0 = Math.min(z0, z);
      x1 = Math.max(x1, x); y1 = Math.max(y1, y); z1 = Math.max(z1, z);
    }
    return this.boundsCentre.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  }

  /** the live particles' geometry for `camera`, in the emitter's parent's space */
  private build(camera: THREE.Camera): void {
    this.record();
    this.viewOf(camera);
    const proj = (camera as THREE.PerspectiveCamera).projectionMatrix.elements[5]!;
    const maxScreen = this.data.maxScreenSize;
    const r = this.data.render;
    const pivot = r?.pivot;
    const n = this.alive;
    for (let i = 0; i < n; i++) {
      const cx = this.center[i * 3]!;
      const cy = this.center[i * 3 + 1]!;
      const cz = this.center[i * 3 + 2]!;
      const depth = Math.max((cx - camAt.x) * forward.x + (cy - camAt.y) * forward.y + (cz - camAt.z) * forward.z, 1e-4);
      const limit = (maxScreen * 2 * depth) / proj;
      const sx = Math.min(this.size[i * 3]!, limit);
      const sy = Math.min(this.size[i * 3 + 1]!, limit);
      const c = Math.cos(this.size[i * 3 + 2]!);
      const s = Math.sin(this.size[i * 3 + 2]!);
      if (this.mesh) {
        this.meshAt(i, sx, sy, c, s);
        continue;
      }
      if (this.mode === STRETCHED && r) {
        this.stretchedAt(i, sx, r.lengthScale, r.velocityScale);
        continue;
      }
      this.axes(i);
      let ox = cx;
      let oy = cy;
      let oz = cz;
      if (pivot) {
        ox += bx.x * pivot[0] * sx + by.x * pivot[1] * sy;
        oy += bx.y * pivot[0] * sx + by.y * pivot[1] * sy;
        oz += bx.z * pivot[0] * sx + by.z * pivot[1] * sy;
      }
      // horizontal and vertical billboards: the quad's diagonal is the particle's size (its side size × √½), as the
      // engine builds them (measured on the device: the same particles, 0.7071 of a view billboard's side)
      const side = this.mode === HORIZONTAL || this.mode === VERTICAL ? Math.SQRT1_2 : 1;
      for (let k = 0; k < 4; k++) {
        const x = CORNERS[k * 2]! * sx * side;
        const y = CORNERS[k * 2 + 1]! * sy * side;
        const a = c * x + s * y;
        const b = -s * x + c * y;
        const o = i * 12 + k * 3;
        this.position[o] = ox + bx.x * a + by.x * b;
        this.position[o + 1] = oy + bx.y * a + by.y * b;
        this.position[o + 2] = oz + bx.z * a + by.z * b;
      }
    }
    this.centreOfLive();
    (this.geometry.getAttribute("in_POSITION0") as THREE.BufferAttribute).needsUpdate = true;
    if (this.normal) (this.geometry.getAttribute("in_NORMAL0") as THREE.BufferAttribute).needsUpdate = true;
  }

  /**
   * Particle `i` as a stretched billboard: its length along its velocity (its size times the length scale plus its
   * speed times the velocity scale) trailing behind it, its width its size, turned about that axis to the camera.
   */
  private stretchedAt(i: number, width: number, lengthScale: number, velocityScale: number): void {
    const cx = this.center[i * 3]!;
    const cy = this.center[i * 3 + 1]!;
    const cz = this.center[i * 3 + 2]!;
    by.set(this.velocity[i * 3]!, this.velocity[i * 3 + 1]!, this.velocity[i * 3 + 2]!);
    const speed = by.length();
    if (speed > 1e-6) by.multiplyScalar(1 / speed);
    else by.copy(up);
    bz.set(camAt.x - cx, camAt.y - cy, camAt.z - cz);
    bx.crossVectors(by, bz).normalize();
    const length = width * lengthScale + speed * velocityScale;
    for (let k = 0; k < 4; k++) {
      const a = CORNERS[k * 2]! * width;
      // the head at the particle (v = 1), the tail behind it: the engine's documentation and the content's shaders do not settle this
      const b = (CORNERS[k * 2 + 1]! - 0.5) * length;
      const o = i * 12 + k * 3;
      this.position[o] = cx + bx.x * a + by.x * b;
      this.position[o + 1] = cy + bx.y * a + by.y * b;
      this.position[o + 2] = cz + bx.z * a + by.z * b;
    }
  }

  /** particle `i` as its mesh: the mesh's vertices turned by the particle's rotation, scaled by its size, on its axes */
  private meshAt(i: number, sx: number, sy: number, c: number, s: number): void {
    const m = this.mesh!;
    this.axes(i);
    const cx = this.center[i * 3]!;
    const cy = this.center[i * 3 + 1]!;
    const cz = this.center[i * 3 + 2]!;
    const sz = sx;
    const base = i * m.vertices;
    const nrm = this.normal!;
    const t = meshTurn(c, s, this.turn[i * 2]!, this.turn[i * 2 + 1]!, TURN);
    for (let k = 0; k < m.vertices; k++) {
      const vx = m.positions[k * 3]! * sx;
      const vy = m.positions[k * 3 + 1]! * sy;
      const vz = m.positions[k * 3 + 2]! * sz;
      // the engine's mesh space: turned by the particle's rotation, then on the particle's axes
      const a = t[0]! * vx + t[1]! * vy + t[2]! * vz;
      const b = t[3]! * vx + t[4]! * vy + t[5]! * vz;
      const z = t[6]! * vx + t[7]! * vy + t[8]! * vz;
      const o = (base + k) * 3;
      this.position[o] = cx + bx.x * a + by.x * b + bz.x * z;
      this.position[o + 1] = cy + bx.y * a + by.y * b + bz.y * z;
      this.position[o + 2] = cz + bx.z * a + by.z * b + bz.z * z;
      if (m.normals) {
        const nx = m.normals[k * 3]!;
        const ny = m.normals[k * 3 + 1]!;
        const nz = m.normals[k * 3 + 2]!;
        const na = t[0]! * nx + t[1]! * ny + t[2]! * nz;
        const nb = t[3]! * nx + t[4]! * ny + t[5]! * nz;
        const nc = t[6]! * nx + t[7]! * ny + t[8]! * nz;
        nrm[o] = bx.x * na + by.x * nb + bz.x * nc;
        nrm[o + 1] = bx.y * na + by.y * nb + bz.y * nc;
        nrm[o + 2] = bx.z * na + by.z * nb + bz.z * nc;
      }
    }
  }

  /** the particles alive at time `t` */
  get count(): number {
    return this.alive;
  }

  private alive = 0;

  /** particle `id`, born at `born`, if alive at `t` */
  /** the start colour as a clip set it (the system's own until then) */
  private startColor: StartColor | null = null;
  /** spans of the clock its emission was switched off for (a clip's switch): no particle is born in them */
  private readonly off: [number, number][] = [];

  /** A clip switches its emission at `now` (the scene's clock): births stop while it is off. */
  setEmitting(on: boolean, now: number): void {
    const last = this.off.at(-1);
    const open = last !== undefined && last[1] === Infinity;
    if (!on && !open) this.off.push([now, Infinity]);
    else if (on && open) last[1] = now;
    // spans no live particle was born after are done with
    while (this.off.length && this.off[0]![1] < now - this.maxLife) this.off.shift();
  }

  /** A clip sets channel `channel` (r, g, b, a) of the start colour's lower (`min`) or upper (`max`) colour. */
  setStartColor(which: "min" | "max", channel: number, value: number): void {
    const own = this.data.color;
    if (own.kind !== "between") return;
    const c = (this.startColor ??= { kind: "between", min: [...own.min], max: [...own.max] });
    if (c.kind === "between") c[which][channel] = value;
  }

  /** the trails' colour over their lifetime as a clip set it (the system's own until then) */
  private trailLife: StartColor | null = null;

  /** A clip sets the alpha of the lower (`min`) or upper (`max`) colour of the trails' colour over their lifetime. */
  setTrailAlpha(which: "min" | "max", value: number): void {
    const own = this.data.trails?.colorOverLifetime;
    if (own?.kind !== "between") return;
    const c = (this.trailLife ??= { kind: "between", min: [...own.min], max: [...own.max] });
    if (c.kind === "between") c[which][3] = value;
  }

  /** the start speed's scalar as clips set it */
  private readonly speedScalar = new ClipValues();
  /** each burst's count's scalar as clips set it */
  private readonly burstScalars = new Map<number, ClipValues>();

  /** A clip sets the start speed's scalar at `now`: particles born from then on start at the speed it gives. */
  setStartSpeed(value: number, now: number): void {
    if (this.data.speedScalar) this.speedScalar.set(now, value, this.maxLife);
  }

  /** A clip sets burst `index`'s count's scalar at `now`: the burst emits the count it gives from then on. */
  setBurstCount(index: number, value: number, now: number): void {
    if (!this.data.bursts[index]?.countScalar) return;
    let v = this.burstScalars.get(index);
    if (!v) this.burstScalars.set(index, (v = new ClipValues()));
    v.set(now, value, this.maxLife);
  }

  /** the start speed range for a particle born at `born` */
  private speedAt(born: number): readonly [number, number] {
    const s = this.speedScalar.at(born);
    return s === undefined ? this.data.speed : rangeWithScalar(this.data.speedScalar!, s);
  }

  /** burst `index`'s count at `born` */
  private burstCountAt(index: number, born: number): number {
    const b = this.data.bursts[index]!;
    const s = this.burstScalars.get(index)?.at(born);
    return s === undefined ? b.count : Math.max(0, Math.round(rangeWithScalar(b.countScalar!, s)[1]));
  }

  /** particle `id`'s life (its trigger's lifetime share for a sub-emitter's particle) */
  private lifeOf(id: number): number {
    return lerp(this.data.lifetime, particleRandom(this.seed, id, 0)) * (this.trigger?.lifeScale ?? 1);
  }

  private emit(id: number, born: number, t: number): void {
    if (this.alive >= this.capacity) return;
    const age = t - born;
    const life = this.lifeOf(id);
    if (age < 0 || age >= life) return;
    this.place(this.alive++, id, age, life);
  }

  /**
   * Every particle the system's own emission makes (its steady rate and its bursts, loop by loop) born in [from, to]
   * (`from` -Infinity: from the start), none at or after `stopAt` nor while a clip has its emission off, in turn to
   * `visit` with its number and birth.
   */
  private schedule(from: number, to: number, stopAt: number, visit: (id: number, born: number) => void): void {
    const data = this.data;
    const off = (born: number) => this.off.some(([a, b]) => born >= a && born < b);
    const loopStart = data.prewarm ? -Infinity : data.delay;
    const end = Math.min(stopAt, data.looping ? Infinity : data.delay + data.duration);
    if (data.rate > 0) {
      const first = Math.ceil(Math.max(from, loopStart === -Infinity ? from : loopStart - 1 / data.rate) * data.rate);
      const last = Math.floor(to * data.rate);
      for (let k = first; k <= last; k++) {
        const born = k / data.rate;
        if (born >= loopStart && born < end && born >= from && !off(born)) visit(k, born);
      }
    }
    if (data.bursts.length) {
      const dur = Math.max(data.duration, 1e-3);
      const firstLoop = Math.floor((from - data.delay) / dur) - 1;
      const lastLoop = Math.floor((to - data.delay) / dur);
      for (let loop = firstLoop; loop <= lastLoop; loop++) {
        if ((!data.prewarm && loop < 0) || (!data.looping && loop !== 0)) continue;
        for (let bi = 0; bi < data.bursts.length; bi++) {
          const b = data.bursts[bi]!;
          for (let j = 0; j < b.cycles; j++) {
            const born = data.delay + loop * dur + b.time + j * b.interval;
            if (born >= stopAt || born < from || born > to || off(born)) continue;
            for (let i = 0, n = this.burstCountAt(bi, born); i < n; i++) visit(-1 - (((loop * 64 + bi) * 256 + j) * 4096 + i), born);
          }
        }
      }
    }
  }

  /** the trigger slot `i`'s particle started from (its place only), to trace it again */
  private traceFrom(i: number): Trigger {
    const trig = this.triggerNow;
    trig.origin.set(this.origins[i * 3]!, this.origins[i * 3 + 1]!, this.origins[i * 3 + 2]!);
    return trig;
  }

  /** This system is `parent`'s sub-emitter by `link`: from now on it emits only when the parent's particles trigger it. */
  playedBy(parent: ParticleEmitter, link: SubEmitterLink): void {
    this.sources.push({ parent, link });
  }

  /** whether this system is another's sub-emitter (its clock is its parent's) */
  get parents(): readonly ParticleEmitter[] {
    return this.sources.map((s) => s.parent);
  }

  /** the longest a burst of this system starts after its trigger */
  private get burstSpan(): number {
    return this.data.bursts.reduce((n, b) => Math.max(n, b.time + (b.cycles - 1) * b.interval), 0);
  }

  /**
   * Particle `id` of this system (born at `born`, `life` long) `age` seconds into its life, for its sub-emitters: its
   * place (the emitter's parent's space), its colour, its size before the emitter's scale and its rotation.
   */
  private stateAt(id: number, born: number, age: number, life: number, out: ParticleState): ParticleState {
    const data = this.data;
    const u = Math.min(1, Math.max(0, age / life));
    this.locate(id, born, age, life, out.place, data.render?.simulationWorld === true ? born : Number.NaN);
    this.colorAt(id, u, out.color);
    out.size = lerp(data.size, particleRandom(this.seed, id, 10)) * (data.sizeOverLife ? Math.max(0, evalCurve(data.sizeOverLife, u)) : 1);
    out.rotation = lerp(data.rotation, particleRandom(this.seed, id, 12)) + (data.spin ? lerp(data.spin, particleRandom(this.seed, id, 13)) * age : 0) + this.motion.spin;
    return out;
  }

  /** particle `id`'s colour `u` of the way through its life: its start colour times the colour over the life */
  private colorAt(id: number, u: number, out: Float32Array): void {
    const data = this.data;
    const c = this.startColor ?? data.color;
    if (c.kind === "between") {
      const k = particleRandom(this.seed, id, 9);
      for (let i = 0; i < 4; i++) out[i] = c.min[i]! + (c.max[i]! - c.min[i]!) * k;
    } else evalGradient(c.gradient, particleRandom(this.seed, id, 9), out);
    if (data.colorOverLife) {
      evalLifeColor(data.colorOverLife, u, particleRandom(this.seed, id, LIFE_COLOR_CH), this.life);
      for (let i = 0; i < 4; i++) out[i]! *= this.life[i]!;
    }
  }

  /**
   * A sub-emitter's particles alive at `t`, from its parents' particles as the engine's sub-emitters module plays it:
   * a parent particle's death (or birth) triggers it with the link's probability; a death plays the system's bursts at
   * the place the particle died, a birth plays its emission (rate and bursts) over the parent particle's life, each
   * particle starting where the parent particle is then. Collisions, triggers and scripts never trigger it here (the
   * web's particles do not collide). The particle takes what the link inherits: the parent particle's colour (times
   * its start colour), size (times its start size), rotation (added), and a lifetime shortened by the share of the
   * parent's life gone.
   */
  private updateSubs(t: number, stopAt: number): void {
    const data = this.data;
    const span = this.burstSpan;
    for (const { parent, link } of this.sources) {
      if (link.type !== SUB_EMITTER.death && link.type !== SUB_EMITTER.birth) continue;
      const lookBack = this.maxLife + span + parent.maxLife + (link.type === SUB_EMITTER.birth && data.rate > 0 ? parent.maxLife : 0);
      parent.schedule(t - lookBack, t, stopAt, (pid, pborn) => {
        const plife = parent.lifeOf(pid);
        if (particleRandom(this.seed, pid, 41) >= link.probability) return;
        const event = (local: number, born: number, parentAge: number) => {
          if (born > t || born <= t - this.maxLife || this.alive >= this.capacity) return;
          const st = parent.stateAt(pid, pborn, parentAge, plife, this.parentState);
          const trig = this.triggerNow;
          trig.origin.copy(st.place);
          trig.inherit = link.inherit;
          trig.color.set(st.color);
          trig.size = st.size;
          trig.rotation = st.rotation;
          trig.lifeScale = link.inherit & SUB_INHERIT.lifetime ? Math.max(0, 1 - parentAge / plife) : 1;
          this.trigger = trig;
          this.emit(pid * 8192 + local, born, t);
          this.trigger = null;
        };
        if (link.type === SUB_EMITTER.death) {
          const died = pborn + plife;
          for (let bi = 0; bi < data.bursts.length; bi++) {
            const b = data.bursts[bi]!;
            for (let j = 0; j < b.cycles; j++) for (let i = 0, n = Math.min(b.count, 255); i < n; i++) event((bi * 16 + j) * 256 + i, died + b.time + j * b.interval, plife);
          }
          return;
        }
        for (let bi = 0; bi < data.bursts.length; bi++) {
          const b = data.bursts[bi]!;
          for (let j = 0; j < b.cycles; j++) {
            const age = b.time + j * b.interval;
            if (age < plife) for (let i = 0, n = Math.min(b.count, 255); i < n; i++) event((bi * 16 + j) * 256 + i, pborn + age, age);
          }
        }
        if (data.rate > 0) for (let k = 0, n = Math.min(Math.floor(plife * data.rate), 4095); k <= n; k++) if (k / data.rate < plife) event(4096 + k, pborn + k / data.rate, k / data.rate);
      });
    }
  }

  /** lays out the particles alive at `t`; none is born at or after `stopAt` (the system stopped emitting then) */
  update(t: number, stopAt = Infinity): void {
    this.alive = 0;
    this.generation++;
    this.time = t;
    this.nowInverse.copy(this.object3d.matrixWorld).invert();
    if (this.sources.length) this.updateSubs(t, stopAt);
    else this.schedule(t - this.maxLife, t, stopAt, (id, born) => this.emit(id, born, t));
    // each vertex takes its particle's colour (a mesh's own colours times it) and its texture coordinates in the
    // particle's sheet frame
    const m = this.mesh;
    const verts = m ? m.vertices : 4;
    this.geometry.setDrawRange(0, this.alive * (m ? m.indices.length : 6));
    for (let i = 0; i < this.alive; i++) {
      const u0 = this.rect[i * 4]!;
      const v0 = this.rect[i * 4 + 1]!;
      const u1 = this.rect[i * 4 + 2]!;
      const v1 = this.rect[i * 4 + 3]!;
      for (let k = 0; k < verts; k++) {
        const o = (i * verts + k) * 4;
        for (let c = 0; c < 4; c++) this.vcolor[o + c] = this.color[i * 4 + c]! * (m?.colors ? m.colors[k * 4 + c]! : 1);
        // a quad's corners in turn (the engine's v up), or the mesh's own coordinates
        const qu = m ? (m.uv ? m.uv[k * 2]! : 0) : k === 1 || k === 2 ? 1 : 0;
        const qv = m ? (m.uv ? m.uv[k * 2 + 1]! : 0) : k >= 2 ? 1 : 0;
        this.uv[(i * verts + k) * 2] = u0 + (u1 - u0) * qu;
        this.uv[(i * verts + k) * 2 + 1] = v0 + (v1 - v0) * qv;
      }
    }
    (this.geometry.getAttribute("in_COLOR0") as THREE.BufferAttribute).needsUpdate = true;
    (this.geometry.getAttribute("in_TEXCOORD0") as THREE.BufferAttribute).needsUpdate = true;
    // the motion kept for the particles that did not show in this update or the last goes (a trail is drawn after the
    // update that placed its particle)
    for (const kept of [this.motions, this.stretchMotions, this.trailMotions]) for (const [id, c] of kept) if (c.seen < this.generation - 1) kept.delete(id);
  }

  private time = 0;
  /**
   * The stepped motion kept per particle shown (particleMotion's cache) and the update that last used it: at its place
   * now, at the stretch's other time (a step back or ahead), and at its trail's oldest point. Each of these times only
   * moves on from frame to frame, so each runs only its new engine steps.
   */
  private readonly motions = new Map<number, MotionCache & { seen: number }>();
  private readonly stretchMotions = new Map<number, MotionCache & { seen: number }>();
  private readonly trailMotions = new Map<number, MotionCache & { seen: number }>();
  /** a trail's points after its oldest, stepped on from a copy of the oldest's kept motion */
  private readonly trailCursor = motionCache();
  private readonly trailPoints = new Float32Array((TRAIL_SEGMENTS + 1) * 3);
  private generation = 0;

  /** particle `id`'s motion kept in `kept`, marked used in this update */
  private motionOf(kept: Map<number, MotionCache & { seen: number }>, id: number): MotionCache {
    let c = kept.get(id);
    if (!c) kept.set(id, (c = { ...motionCache(), seen: 0 }));
    c.seen = this.generation;
    return c;
  }

  /** particle `id`'s centre `age` seconds after its birth (its life `life`) into `out`, in the emitter's parent's space */
  /**
   * Particle `id` (born at `born`) `age` seconds into its life (`life` long) into `out`, in the emitter's parent's
   * space. `at`: the time whose emitter place the point keeps (a world-space system's particles stay where the emitter
   * was at their birth; a world-space trail's points where it was when they were left); NaN: the emitter's place now.
   */
  private locate(id: number, born: number, age: number, life: number, out: THREE.Vector3, at = Number.NaN, cache?: MotionCache): THREE.Vector3 {
    const data = this.data;
    const seed = this.seed;
    const { d, v } = this;
    if (data.shape) {
      sampleShape(data.shape, particleRandom(seed, id, 1), particleRandom(seed, id, 2), particleRandom(seed, id, 3), particleRandom(seed, id, 4), out, d);
      out.applyMatrix4(this.shapeMatrix);
      d.transformDirection(this.shapeMatrix);
    } else {
      out.set(0, 0, 0);
      d.set(0, 0, 1);
    }
    const startSize = lerp(data.size, particleRandom(seed, id, 10));
    const m = particleMotion(data, seed, id, age, life, v.copy(d).multiplyScalar(lerp(this.speedAt(born), particleRandom(seed, id, 5))), startSize, this.motion, undefined, data.velocity?.orbital || data.velocity?.radial ? this.birthAt.copy(out) : undefined, cache);
    out.add(m.local);
    // the noise's drift (in the emitter's space)
    if (data.noise) out.add(noiseDrift(data.noise, out.x, out.y, out.z, born, age, life, this.n));
    // Unity's emitter space mirrored on x, then the emitter's (three.js) matrix; world-space motion along the world's axes
    out.x = -out.x;
    out.applyMatrix4(this.emitter);
    out.set(out.x - m.world.x, out.y + m.world.y, out.z + m.world.z);
    out.y -= 0.5 * GRAVITY * data.gravity * age * age;
    // a sub-emitter's particle starts where its trigger was, not at the emitter
    if (this.trigger) out.add(this.trigger.origin).sub(this.emitterAt);
    // left behind where the emitter was then (the emitter's moves since then undone)
    if (!Number.isNaN(at) && this.histCount > 1) out.applyMatrix4(this.matrixAt(at, histMatrix)).applyMatrix4(this.nowInverse);
    return out;
  }

  /** the emitter's world matrices of the frames drawn (a ring), to leave world-space particles and trails behind */
  private readonly hist = new Float32Array(HISTORY * 16);
  private readonly histTime = new Float64Array(HISTORY);
  private histCount = 0;
  private histHead = 0;
  private readonly nowInverse = new THREE.Matrix4();

  /** records the emitter's world matrix at the current time (a time going back starts the record again) */
  private record(): void {
    const last = this.histCount ? this.histTime[(this.histHead + HISTORY - 1) % HISTORY]! : -Infinity;
    if (this.time < last) this.histCount = 0;
    if (this.histCount && this.time === last) {
      this.object3d.matrixWorld.toArray(this.hist, ((this.histHead + HISTORY - 1) % HISTORY) * 16);
      return;
    }
    this.object3d.matrixWorld.toArray(this.hist, this.histHead * 16);
    this.histTime[this.histHead] = this.time;
    this.histHead = (this.histHead + 1) % HISTORY;
    this.histCount = Math.min(HISTORY, this.histCount + 1);
  }

  /** the emitter's world matrix recorded last at or before `t` (the oldest kept, before the record) into `out` */
  private matrixAt(t: number, out: THREE.Matrix4): THREE.Matrix4 {
    let k = (this.histHead + HISTORY - 1) % HISTORY;
    for (let n = 1; n < this.histCount && this.histTime[k]! > t; n++) k = (k + HISTORY - 1) % HISTORY;
    return out.fromArray(this.hist, k * 16);
  }

  /** writes particle `id` at `age` seconds (its life `life`) into slot `slot` */
  private place(slot: number, id: number, age: number, life: number): void {
    const data = this.data;
    const seed = this.seed;
    const u = age / life;
    const born = this.time - age;
    const world = this.data.render?.simulationWorld === true;
    // the particle's own place this frame: its motion followed from the last
    const p = this.locate(id, born, age, life, this.p, world ? born : Number.NaN, this.motionOf(this.motions, id));
    const at = slot * 3;
    this.center[at] = p.x;
    this.center[at + 1] = p.y;
    this.center[at + 2] = p.z;
    this.ids[slot] = id;
    this.ages[slot] = age;
    this.lives[slot] = life;
    const spin = this.motion.spin;
    if (this.mode === STRETCHED) {
      // the velocity: the change of its place over a short step (back, or ahead at its birth)
      const back = age >= VELOCITY_DT;
      const q = this.locate(id, born, back ? age - VELOCITY_DT : age + VELOCITY_DT, life, t0, world ? born : Number.NaN, this.motionOf(this.stretchMotions, id));
      const k = (back ? 1 : -1) / VELOCITY_DT;
      this.velocity[at] = (this.center[at]! - q.x) * k;
      this.velocity[at + 1] = (this.center[at + 1]! - q.y) * k;
      this.velocity[at + 2] = (this.center[at + 2]! - q.z) * k;
    }

    // a sub-emitter's particle: where its trigger was (its trail is traced from there too)
    const trig = this.trigger;
    if (trig) {
      this.origins[at] = trig.origin.x;
      this.origins[at + 1] = trig.origin.y;
      this.origins[at + 2] = trig.origin.z;
    }

    // colour: the start colour (times the parent particle's, when inherited) times the colour over the life
    const tint = this.tint;
    this.colorAt(id, u, tint);
    if (trig && trig.inherit & SUB_INHERIT.color) for (let i = 0; i < 4; i++) tint[i]! *= trig.color[i]!;
    for (let i = 0; i < 4; i++) this.color[slot * 4 + i] = tint[i]!;

    const grow = (data.sizeOverLife ? Math.max(0, evalCurve(data.sizeOverLife, u)) : 1) * this.scale * (trig && trig.inherit & SUB_INHERIT.size ? trig.size : 1);
    const sx = lerp(data.size, particleRandom(seed, id, 10)) * grow;
    const sy = data.sizeY ? lerp(data.sizeY, particleRandom(seed, id, 11)) * grow : sx;
    // Unity turns a particle clockwise on screen for a positive angle; mirrored, the turn is the same on screen
    const rot = lerp(data.rotation, particleRandom(seed, id, 12)) + (data.spin ? lerp(data.spin, particleRandom(seed, id, 13)) * age : 0) + spin + (trig && trig.inherit & SUB_INHERIT.rotation ? trig.rotation : 0);
    this.size[at] = sx;
    this.size[at + 1] = sy;
    this.size[at + 2] = rot;
    const r3 = data.rotation3D;
    this.turn[slot * 2] = r3 ? lerp(r3.x, particleRandom(seed, id, TURN_CH.x)) : 0;
    this.turn[slot * 2 + 1] = r3 ? lerp(r3.y, particleRandom(seed, id, TURN_CH.y)) : 0;

    const f = data.sheet ? sheetFrame(data.sheet, seed, id, u, age, this.frame) : null;
    this.rect[slot * 4] = f ? f.u0 : 0;
    this.rect[slot * 4 + 1] = f ? f.v0 : 0;
    this.rect[slot * 4 + 2] = f ? f.u1 : 1;
    this.rect[slot * 4 + 3] = f ? f.v1 : 1;
  }

  /**
   * The trails' strips for `camera`: behind each particle with a trail, its places over the trail's share of its life
   * (newest first), as wide as the particle (when its size counts) times the width over the trail, coloured by its
   * colour (when inherited) times the colour over its life and over the trail; or one ribbon through the particles.
   */
  private buildTrails(camera: THREE.Camera, g: THREE.BufferGeometry): void {
    const tr = this.data.trails!;
    this.viewOf(camera);
    const pos = (g.getAttribute("in_POSITION0") as THREE.BufferAttribute).array as Float32Array;
    const col = (g.getAttribute("in_COLOR0") as THREE.BufferAttribute).array as Float32Array;
    const uv = (g.getAttribute("in_TEXCOORD0") as THREE.BufferAttribute).array as Float32Array;
    let quads = 0;
    const seg = (ax: number, ay: number, az: number, bx_: number, by_: number, bz_: number, w0: number, w1: number, ua: number, ub: number, ca: Float32Array, cb: Float32Array) => {
      t1.set(bx_ - ax, by_ - ay, bz_ - az);
      if (t1.lengthSq() < 1e-12) return;
      t2.set(camAt.x - ax, camAt.y - ay, camAt.z - az);
      t1.cross(t2).normalize();
      const o = quads * 12;
      pos[o] = ax - t1.x * w0;
      pos[o + 1] = ay - t1.y * w0;
      pos[o + 2] = az - t1.z * w0;
      pos[o + 3] = ax + t1.x * w0;
      pos[o + 4] = ay + t1.y * w0;
      pos[o + 5] = az + t1.z * w0;
      pos[o + 6] = bx_ + t1.x * w1;
      pos[o + 7] = by_ + t1.y * w1;
      pos[o + 8] = bz_ + t1.z * w1;
      pos[o + 9] = bx_ - t1.x * w1;
      pos[o + 10] = by_ - t1.y * w1;
      pos[o + 11] = bz_ - t1.z * w1;
      const q = quads * 8;
      uv[q] = ua;
      uv[q + 1] = 0;
      uv[q + 2] = ua;
      uv[q + 3] = 1;
      uv[q + 4] = ub;
      uv[q + 5] = 1;
      uv[q + 6] = ub;
      uv[q + 7] = 0;
      for (let c = 0; c < 4; c++) {
        col[quads * 16 + c] = col[quads * 16 + 4 + c] = ca[c]!;
        col[quads * 16 + 8 + c] = col[quads * 16 + 12 + c] = cb[c]!;
      }
      quads++;
    };
    const ca = TRAIL_TINT;
    const cb = TRAIL_LIFE;
    if (tr.ribbon) {
      // one ribbon through the live particles in the order they were born
      const n = this.alive;
      for (let i = 0; i + 1 < n; i++) {
        const ka = n > 1 ? i / (n - 1) : 0;
        const kb = (i + 1) / (n - 1);
        this.trailColor(i, ka, ka, ca);
        this.trailColor(i + 1, kb, kb, cb);
        const wa = (tr.sizeAffectsWidth ? this.size[i * 3]! : 1) * evalCurve(tr.widthOverTrail, ka) * 0.5;
        const wb = (tr.sizeAffectsWidth ? this.size[(i + 1) * 3]! : 1) * evalCurve(tr.widthOverTrail, kb) * 0.5;
        const ua = tr.textureMode === 0 ? ka : 0;
        const ub = tr.textureMode === 0 ? kb : 1;
        seg(this.center[i * 3]!, this.center[i * 3 + 1]!, this.center[i * 3 + 2]!, this.center[(i + 1) * 3]!, this.center[(i + 1) * 3 + 1]!, this.center[(i + 1) * 3 + 2]!, wa, wb, ua, ub, ca, cb);
      }
    } else {
      for (let i = 0; i < this.alive; i++) {
        const id = this.ids[i]!;
        if (particleRandom(this.seed, id, TRAIL_CH.trail) >= tr.ratio) continue;
        const life = this.lives[i]!;
        const age = this.ages[i]!;
        const head = tr.sizeAffectsWidth ? this.size[i * 3]! : 1;
        const length = lerp(tr.lifetime, particleRandom(this.seed, id, TRAIL_CH.life)) * life * (tr.sizeAffectsLifetime ? head : 1);
        const span = Math.min(age, length);
        if (span <= 0) continue;
        const born = this.time - age;
        // a sub-emitter's particle's trail starts where its trigger was
        this.trigger = this.sources.length ? this.traceFrom(i) : null;
        // a world-space system's particles, or a world-space trail's points, stay where they were left
        const worldSystem = this.data.render?.simulationWorld === true;
        // the points from the oldest (k = 1) to the head (k = 0): the oldest's motion kept from frame to frame, the
        // others stepped on from it (their ages rise in turn)
        const pts = this.trailPoints;
        const cursor = this.trailCursor;
        for (let s = TRAIL_SEGMENTS; s >= 0; s--) {
          const back = span * (s / TRAIL_SEGMENTS);
          this.locate(id, born, age - back, life, t0, worldSystem ? born : tr.worldSpace ? born + age - back : Number.NaN, s === TRAIL_SEGMENTS ? this.motionOf(this.trailMotions, id) : cursor);
          if (s === TRAIL_SEGMENTS) copyMotion(cursor, this.motionOf(this.trailMotions, id));
          pts[s * 3] = t0.x;
          pts[s * 3 + 1] = t0.y;
          pts[s * 3 + 2] = t0.z;
        }
        for (let s = 0; s < TRAIL_SEGMENTS; s++) {
          const ka = s / TRAIL_SEGMENTS;
          const kb = (s + 1) / TRAIL_SEGMENTS;
          this.trailColor(i, age / life, ka, ca);
          this.trailColor(i, age / life, kb, cb);
          const ua = tr.textureMode === 0 ? ka : 0;
          const ub = tr.textureMode === 0 ? kb : 1;
          const a = s * 3;
          const b = a + 3;
          seg(pts[a]!, pts[a + 1]!, pts[a + 2]!, pts[b]!, pts[b + 1]!, pts[b + 2]!, head * evalCurve(tr.widthOverTrail, ka) * 0.5, head * evalCurve(tr.widthOverTrail, kb) * 0.5, ua, ub, ca, cb);
        }
      }
      this.trigger = null;
    }
    g.setDrawRange(0, quads * 6);
    (g.getAttribute("in_POSITION0") as THREE.BufferAttribute).needsUpdate = true;
    (g.getAttribute("in_COLOR0") as THREE.BufferAttribute).needsUpdate = true;
    (g.getAttribute("in_TEXCOORD0") as THREE.BufferAttribute).needsUpdate = true;
  }

  /** a trail point's colour: particle `i`'s colour (when inherited) times the colour over its life (`u`) and over the trail (`k`) */
  private trailColor(i: number, u: number, k: number, out: Float32Array): void {
    const tr = this.data.trails!;
    pickTrailColor(this.trailLife ?? tr.colorOverLifetime, u, out);
    pickTrailColor(tr.colorOverTrail, k, this.life);
    for (let c = 0; c < 4; c++) out[c] = out[c]! * this.life[c]! * (tr.inheritColor ? this.color[i * 4 + c]! : 1);
  }

  dispose(): void {
    this.geometry.dispose();
    this.trailGeometry?.dispose();
  }
}

/** a trail colour (a constant, between two colours at `k`, or a gradient at `k`) into `out` */
function pickTrailColor(c: NonNullable<ArenaParticles["trails"]>["colorOverTrail"], k: number, out: Float32Array): void {
  if (c.kind === "between") for (let i = 0; i < 4; i++) out[i] = c.min[i]! + (c.max[i]! - c.min[i]!) * k;
  else evalGradient(c.gradient, k, out);
}

/** a sub-emitter's trigger: where the parent particle was, what of it the particle inherits */
interface Trigger {
  origin: THREE.Vector3;
  color: Float32Array;
  size: number;
  rotation: number;
  /** the share of its life the particle gets (inherited lifetime) */
  lifeScale: number;
  /** SUB_INHERIT flags */
  inherit: number;
}

/** a particle's state at an age, as its sub-emitters read it */
interface ParticleState {
  place: THREE.Vector3;
  color: Float32Array;
  size: number;
  rotation: number;
}
