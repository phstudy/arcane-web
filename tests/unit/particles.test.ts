// Particle systems worked out from the clock (three/particles.ts): the same frame whatever came before, a prewarmed
// system full from the start, the start values, curves and gradients over the life, the shapes, bursts.
import * as THREE from "three";
import { describe, expect, test } from "vitest";
import type { ArenaParticles } from "../../src/content/particles";
import { evalCurve, evalGradient, motionCache, ParticleEmitter, particleMotion, particleRandom, sampleShape } from "../../src/three/particles";

/** a value over the life that is one constant */
const constant = (v: number) => ({ min: new Float32Array([0, v, 0, 0, 1, v, 0, 0]), max: new Float32Array([0, v, 0, 0, 1, v, 0, 0]) });

const system = (over: Partial<ArenaParticles> = {}): ArenaParticles => ({
  name: "test",
  matrix: new THREE.Matrix4().toArray(new Float32Array(16)),
  material: 0,
  duration: 5,
  looping: true,
  prewarm: true,
  delay: 0,
  lifetime: [2, 2],
  speed: [1, 1],
  size: [0.5, 0.5],
  sizeY: null,
  rotation: [0, 0],
  color: { kind: "between", min: [1, 1, 1, 1], max: [1, 1, 1, 1] },
  gravity: 0,
  rate: 10,
  bursts: [],
  shape: null,
  velocity: null,
  force: null,
  limit: null,
  rotationBySpeed: null,
  colorOverLife: null,
  sizeOverLife: null,
  spin: null,
  maxScreenSize: 0.5,
  sortFudge: 0,
  ...over,
});

const emitter = (d: ArenaParticles) => new ParticleEmitter(d, new THREE.ShaderMaterial());
const centers = (e: ParticleEmitter) => Array.from(e.center.slice(0, e.count * 3));

describe("particles", () => {
  test("a steady emission: rate × lifetime alive, prewarmed from the first frame; the same at a time however it was reached", () => {
    const e = emitter(system());
    e.update(0);
    expect(e.count).toBe(20);
    const a = emitter(system());
    a.update(3.25);
    const b = emitter(system());
    for (const t of [0, 1, 2.7, 3.25]) b.update(t);
    expect(centers(b)).toEqual(centers(a));
  });

  test("without prewarm the system starts empty and fills over a lifetime; a one-shot system stops emitting after its duration", () => {
    const e = emitter(system({ prewarm: false }));
    e.update(0.05);
    expect(e.count).toBe(1);
    e.update(1);
    expect(e.count).toBe(11);
    const once = emitter(system({ prewarm: false, looping: false, duration: 1 }));
    once.update(2.5); // born 0.6 .. 0.9: younger than their 2 s
    expect(once.count).toBe(4);
    once.update(3.1);
    expect(once.count).toBe(0);
  });

  test("particles move along their direction at their speed, fall with gravity, mirrored on x like the scene", () => {
    const e = emitter(system({ rate: 1, lifetime: [10, 10], speed: [2, 2], gravity: 1, velocity: { x: constant(1), y: constant(0), z: constant(0), world: false, speedModifier: null } }));
    e.update(0.5); // the particle born at 0 is 0.5 s old
    const c = centers(e);
    const i = c.length - 3;
    // +z at 2 per second; Unity's +x velocity is three's -x; gravity 9.81 × 0.5 × 0.25
    expect(c[i]).toBeCloseTo(-0.5);
    expect(c[i + 1]).toBeCloseTo(-9.81 * 0.125);
    expect(c[i + 2]).toBeCloseTo(1);
  });

  test("bursts emit their count each cycle", () => {
    const e = emitter(system({ rate: 0, prewarm: false, bursts: [{ time: 0, count: 5, cycles: 2, interval: 0.5 }], lifetime: [1, 1], duration: 2 }));
    e.update(0.25);
    expect(e.count).toBe(5);
    e.update(0.75);
    expect(e.count).toBe(10);
    e.update(2.1); // the next loop's first burst; the last loop's particles are gone
    expect(e.count).toBe(5);
  });

  test("curves are Hermite between their keys; gradients blend their colour and alpha keys", () => {
    const c = new Float32Array([0, 0, 0, 0, 1, 1, 0, 0]);
    expect(evalCurve(c, 0.5)).toBeCloseTo(0.5);
    expect(evalCurve(c, 0.25)).toBeCloseTo(0.15625);
    expect(evalCurve(c, 2)).toBe(1);
    const out = new Float32Array(4);
    evalGradient({ colors: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1]), alphas: new Float32Array([0, 0, 0.5, 1]), fixed: false }, 0.25, out);
    expect(Array.from(out).map((v) => +v.toFixed(3))).toEqual([0.75, 0, 0.25, 0.5]);
  });

  test("shapes: a circle's particles start on its radius heading out; a box's anywhere inside heading +z", () => {
    const p = new THREE.Vector3();
    const d = new THREE.Vector3();
    const shape = { type: 10, radius: 2, thickness: 0, angle: 0, arc: 360, length: 1, donutRadius: 0, position: [0, 0, 0] as [number, number, number], rotation: [0, 0, 0] as [number, number, number], scale: [1, 1, 1] as [number, number, number] };
    sampleShape(shape, 0.25, 0.5, 0, 0, p, d);
    expect(p.x).toBeCloseTo(0);
    expect(p.y).toBeCloseTo(2);
    expect(d.y).toBeCloseTo(1);
    sampleShape({ ...shape, type: 5 }, 0.75, 0.5, 0, 0, p, d);
    expect(p.toArray()).toEqual([0.25, 0, -0.5]);
    expect(d.toArray()).toEqual([0, 0, 1]);
  });

  test("random numbers are stable per system, particle and channel, and spread over [0, 1)", () => {
    expect(particleRandom(7, 3, 1)).toBe(particleRandom(7, 3, 1));
    expect(particleRandom(7, 3, 1)).not.toBe(particleRandom(7, 3, 2));
    const xs = Array.from({ length: 2000 }, (_, i) => particleRandom(11, i, 0));
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...xs)).toBeLessThan(1);
    expect(xs.reduce((a, b) => a + b, 0) / xs.length).toBeCloseTo(0.5, 1);
  });
});

describe("motion modules (shared by the 3D emitters and the canvas)", () => {
  const at = (over: Partial<ArenaParticles>, age: number, size = 1) => {
    const out = { local: new THREE.Vector3(), world: new THREE.Vector3(), spin: 0 };
    particleMotion(system({ lifetime: [10, 10], ...over }), 1, 0, age, 10, new THREE.Vector3(0, 0, 0), size, out);
    return out;
  };
  test("a particle followed frame after frame runs only its new steps, and stands where it would however the frames fell", () => {
    const zero = { x: constant(0), y: constant(0), z: constant(0) };
    const data = system({ lifetime: [10, 10], velocity: { x: constant(0.5), y: constant(0), z: constant(0), world: false, speedModifier: null, orbital: { x: constant(0), y: constant(0), z: constant(1), offset: zero } } });
    const birth = new THREE.Vector3(1, 0, 0);
    const place = (ages: number[]) => {
      const cache = motionCache();
      const out = { local: new THREE.Vector3(), world: new THREE.Vector3(), spin: 0 };
      for (const age of ages) particleMotion(data, 1, 7, age, 10, new THREE.Vector3(), 1, out, undefined, birth, cache);
      return { at: out.local.clone(), steps: cache.steps };
    };
    const direct = place([4.25]);
    const framed = place([0.4, 1.01, 2.5, 3.3, 4.25]);
    expect(framed.at.distanceTo(direct.at)).toBeLessThan(1e-9);
    expect(framed.steps).toBe(direct.steps);
    // the engine's steps of a 30th of a second: 127 whole ones by 4.25 s, the rest of the last on the side
    expect(direct.steps).toBe(127);
    // an earlier age (the clock posed back) starts again from the birth
    expect(place([4.25, 1]).at.distanceTo(place([1]).at)).toBeLessThan(1e-9);
  });

  test("orbital velocity turns a particle about the centre (moved by the offset); radial velocity moves it away", () => {
    const orbitAt = (over: Partial<NonNullable<ArenaParticles["velocity"]>>, birth: THREE.Vector3, age: number) => {
      const out = { local: new THREE.Vector3(), world: new THREE.Vector3(), spin: 0 };
      const velocity = { x: constant(0), y: constant(0), z: constant(0), world: false, speedModifier: null, ...over };
      particleMotion(system({ lifetime: [10, 10], velocity }), 1, 0, age, 10, new THREE.Vector3(), 1, out, undefined, birth);
      return birth.clone().add(out.local);
    };
    const zero = { x: constant(0), y: constant(0), z: constant(0) };
    // a quarter turn a second about z: (1, 0, 0) to (0, -1, 0) in a second, the distance kept. A positive orbital
    // velocity turns clockwise seen from the axis's negative side, as the engine's particle rotation does: the home
    // world's edge debris (a ring about its emitter's z with -0.2) then drifts along the screen's right and top edges;
    // turned the other way it crossed the islands as dark blots
    const turned = orbitAt({ orbital: { x: constant(0), y: constant(0), z: constant(Math.PI / 2), offset: zero } }, new THREE.Vector3(1, 0, 0), 1);
    expect(turned.x).toBeCloseTo(0, 3);
    expect(turned.y).toBeCloseTo(-1, 3);
    // the same about x and y: (0, 1, 0) to (0, 0, -1), (0, 0, 1) to (-1, 0, 0)
    const aboutX = orbitAt({ orbital: { x: constant(Math.PI / 2), y: constant(0), z: constant(0), offset: zero } }, new THREE.Vector3(0, 1, 0), 1);
    expect([aboutX.x, aboutX.y, aboutX.z].map((v) => +v.toFixed(3) + 0)).toEqual([0, 0, -1]);
    const aboutY = orbitAt({ orbital: { x: constant(0), y: constant(Math.PI / 2), z: constant(0), offset: zero } }, new THREE.Vector3(0, 0, 1), 1);
    expect([aboutY.x, aboutY.y, aboutY.z].map((v) => +v.toFixed(3) + 0)).toEqual([-1, 0, 0]);
    // about a centre moved to (1, 0, 0): a particle born there stays
    const still = orbitAt({ orbital: { x: constant(0), y: constant(0), z: constant(Math.PI / 2), offset: { x: constant(1), y: constant(0), z: constant(0) } } }, new THREE.Vector3(1, 0, 0), 1);
    expect(still.length()).toBeCloseTo(1, 3);
    // 2 units a second away from the centre
    expect(orbitAt({ radial: constant(2) }, new THREE.Vector3(0, 3, 0), 1).y).toBeCloseTo(5, 3);
    // without its birth place the orbit is not known: the particle moves as before
    const out = { local: new THREE.Vector3(), world: new THREE.Vector3(), spin: 0 };
    particleMotion(system({ lifetime: [10, 10], velocity: { ...zero, world: false, speedModifier: null, radial: constant(2) } }), 1, 0, 1, 10, new THREE.Vector3(), 1, out);
    expect(out.local.length()).toBe(0);
  });
  test("a force accelerates (half a t squared), in the emitter's space or the world's", () => {
    const force = { x: constant(2), y: constant(0), z: constant(0), world: false, randomize: false };
    expect(at({ force }, 1).local.x).toBeCloseTo(1);
    expect(at({ force: { ...force, world: true } }, 1).world.x).toBeCloseTo(1);
  });
  test("a velocity over the lifetime curve is followed over the life; its speed modifier scales the motion", () => {
    const ramp = { min: new Float32Array([0, 0, 1, 1, 1, 1, 1, 1]), max: new Float32Array([0, 0, 1, 1, 1, 1, 1, 1]) };
    // the velocity rises from 0 to 1 over the 10 s life: after 10 s the particle moved 5 units (stepped: within a step)
    expect(at({ velocity: { x: ramp, y: constant(0), z: constant(0), world: false, speedModifier: null } }, 10).local.x).toBeCloseTo(0.1 * 50, 0);
    expect(at({ velocity: { x: constant(1), y: constant(0), z: constant(0), world: false, speedModifier: constant(0.5) } }, 2).local.x).toBeCloseTo(1);
  });
  test("limit velocity cuts the excess speed by its dampen share each engine frame; drag slows", () => {
    const force = { x: constant(10), y: constant(0), z: constant(0), world: false, randomize: false };
    const limit = { speed: constant(1), axes: null, dampen: 1, drag: constant(0), dragBySize: false, dragBySpeed: false };
    // fully dampened: never faster than the limit, so at most 1 unit a second
    expect(at({ force, limit }, 2).local.x).toBeLessThanOrEqual(2 + 1e-6);
    expect(at({ force, limit }, 2).local.x).toBeGreaterThan(1.8);
    const drag = { ...limit, speed: constant(1000), drag: constant(1) };
    expect(at({ force, limit: drag }, 2).local.x).toBeLessThan(at({ force }, 2).local.x);
  });
  test("rotation by speed: a constant turns at its rate; a curve maps the speed over its range", () => {
    const spinning = { speed: constant(Math.PI), range: [0, 1] as [number, number], curve: false };
    expect(at({ rotationBySpeed: spinning }, 2).spin).toBeCloseTo(2 * Math.PI);
    const bySpeed = { speed: { min: new Float32Array([0, 0, 0, 0, 1, 1, 0, 0]), max: new Float32Array([0, 0, 0, 0, 1, 1, 0, 0]) }, range: [0, 2] as [number, number], curve: true };
    // still: no turn; moving at 2 (the top of the range): 1 radian a second
    expect(at({ rotationBySpeed: bySpeed }, 1).spin).toBeCloseTo(0);
    expect(at({ rotationBySpeed: bySpeed, velocity: { x: constant(2), y: constant(0), z: constant(0), world: false, speedModifier: null } }, 1).spin).toBeCloseTo(1);
  });
});
