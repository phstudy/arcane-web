import { expect, test } from "vitest";
import type { ArenaParticles, StartColor } from "../../src/content/particles";
import { UiMesh, VERTEX_FLOATS, type Xform } from "../../src/ui/gl/mesh";
import { simulate, trailMesh, type UiParticle } from "../../src/ui/ui-particles";

/** a value over the life that is one constant */
const constant = (v: number) => ({ min: new Float32Array([0, v, 0, 0, 1, v, 0, 0]), max: new Float32Array([0, v, 0, 0, 1, v, 0, 0]) });

const system = (over: Partial<ArenaParticles> = {}): ArenaParticles => ({
  name: "frame",
  matrix: new Float32Array(16),
  material: 0,
  duration: 2,
  looping: true,
  prewarm: true,
  delay: 0,
  lifetime: [2, 2],
  speed: [0, 0],
  size: [2120, 2120],
  sizeY: null,
  rotation: [0, 0],
  color: { kind: "between", min: [0.4, 0.1, 0.5, 1], max: [0.4, 0.1, 0.5, 1] },
  gravity: 0,
  rate: 1,
  bursts: [],
  shape: null,
  velocity: null,
  force: null,
  limit: null,
  rotationBySpeed: null,
  colorOverLife: { gradient: { colors: new Float32Array([0, 1, 1, 1, 1, 1, 1, 1]), alphas: new Float32Array([0, 0, 1, 1]), fixed: false } },
  sizeOverLife: null,
  spin: null,
  maxScreenSize: 0.5,
  sortFudge: 0,
  ...over,
});

const at = (s: ArenaParticles, t: number): UiParticle[] => {
  const out: UiParticle[] = [];
  simulate(s, t, (p) => out.push({ ...p, color: [...p.color] }));
  return out;
};

test("a prewarmed looping system has its particles alive from the start, each a pure function of the time", () => {
  const s = system();
  const now = at(s, 0.5);
  expect(now).toHaveLength(2); // one a second, two seconds each
  expect(now[0]!.w).toBe(2120);
  expect(at(s, 0.5)).toEqual(now); // the same time draws the same particles
  // colour over the life: alpha rises from 0 to 1 over the life
  const ages = now.map((p) => p.color[3]).sort();
  expect(ages[0]).toBeCloseTo(0.25);
  expect(ages[1]).toBeCloseTo(0.75);
  expect(now[0]!.color[0]).toBeCloseTo(0.4);
});

test("bursts fire at their times each loop; a system without prewarm starts empty", () => {
  const s = system({ prewarm: false, rate: 0, lifetime: [0.5, 0.5], bursts: [{ time: 0, count: 3, cycles: 1, interval: 0 }, { time: 0.35, count: 2, cycles: 1, interval: 0 }] });
  expect(at(s, 0.1)).toHaveLength(3);
  expect(at(s, 0.4)).toHaveLength(5);
  expect(at(s, 0.6)).toHaveLength(2);
  expect(at(s, 2.1)).toHaveLength(3); // the next loop
});

const linear = (a: number, b: number) => new Float32Array([0, a, b - a, b - a, 1, b, b - a, b - a]);
const flat = (v: number) => new Float32Array([0, v, 0, 0, 1, v, 0, 0]);
const white: StartColor = { kind: "between", min: [1, 1, 1, 1], max: [1, 1, 1, 1] };

test("texture sheet particles show their frame of the grid over their life (row by row from the top), or a frame picked once", () => {
  const sheet = { tilesX: 2, tilesY: 2, singleRow: false, row: 0, frameOverTime: linear(0, 1), frameRange: null, startFrame: [0, 0] as [number, number], cycles: 1, fps: 0, flipU: 0, flipV: 0 };
  const s = system({ sheet, colorOverLife: null });
  // particle k born at k s, living 2 s: at t = 3.1 the one born at 3 is 5% through (frame 0), the one born at 2 is 55% (frame 2)
  const ps = at(s, 3.1);
  const young = ps.find((p) => p.born === 3)!;
  const old = ps.find((p) => p.born === 2)!;
  expect([young.u0, young.v0, young.u1, young.v1]).toEqual([0, 0.5, 0.5, 1]);
  expect([old.u0, old.v0, old.u1, old.v1]).toEqual([0, 0, 0.5, 0.5]);
  // a frame picked between two constants keeps for the particle's life
  const picked = system({ sheet: { ...sheet, frameRange: [0.75, 0.75] }, colorOverLife: null });
  expect(at(picked, 3.1).map((p) => [p.u0, p.v0])).toEqual([
    [0.5, 0],
    [0.5, 0],
  ]);
});

test("noise drifts the particles through a smooth field, the same at the same time", () => {
  const noise = { strength: [flat(1), flat(1), flat(1)] as [Float32Array, Float32Array, Float32Array], frequency: 0.5, scrollSpeed: 0, damping: false, octaves: 1, octaveMultiplier: 0.5, octaveScale: 2, positionAmount: 1, rotationAmount: 0, sizeAmount: 0 };
  const calm = at(system({ colorOverLife: null }), 3.5);
  const moved = at(system({ noise, colorOverLife: null }), 3.5);
  expect(moved.length).toBe(calm.length);
  expect(moved.some((p, i) => Math.hypot(p.x - calm[i]!.x, p.y - calm[i]!.y) > 1e-3)).toBe(true);
  // at most the strength times the age (a field value is within ±1)
  moved.forEach((p, i) => expect(Math.hypot(p.x - calm[i]!.x, p.y - calm[i]!.y)).toBeLessThanOrEqual(Math.SQRT2 * 2 + 1e-6));
  expect(at(system({ noise, colorOverLife: null }), 3.5)).toEqual(moved);
});

test("trails: each particle's past places over the trail's share of its life, a strip as wide as the particle", () => {
  const trails = { ribbon: false, ratio: 1, lifetime: [0.5, 0.5] as [number, number], minVertexDistance: 0.1, textureMode: 0, worldSpace: false, dieWithParticles: true, sizeAffectsWidth: true, sizeAffectsLifetime: false, inheritColor: true, colorOverLifetime: white, widthOverTrail: flat(1), colorOverTrail: white, material: 1 };
  // moving right at 10 units a second, 2 units wide, one born each second, living 2 s
  const s = system({ trails, size: [2, 2], velocity: { x: constant(10), y: constant(0), z: constant(0), world: false, speedModifier: null }, colorOverLife: null });
  const mesh = new UiMesh();
  const id: Xform = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
  const quads = trailMesh(mesh, id, s, 3.5, 0, 0, 1, [1, 1, 1, 1]);
  // the particle born at 3 (0.5 s old) trails over its whole age, the one born at 2 over 1 s: 16 segments each
  expect(quads).toBe(32);
  expect(mesh.count).toBe(quads * 4);
  const xs = Array.from({ length: mesh.count }, (_, i) => mesh.f32[i * VERTEX_FLOATS]!);
  const ys = Array.from({ length: mesh.count }, (_, i) => mesh.f32[i * VERTEX_FLOATS + 1]!);
  // the older one's trail reaches from x = 15 back to x = 5, the strip 2 wide
  expect(Math.max(...xs)).toBeCloseTo(15);
  expect(Math.min(...xs)).toBeCloseTo(0);
  expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(2);
});

test("a stopped system emits no more: the particles born before the stop live out their lives", () => {
  const s = system({ prewarm: false, rate: 4, lifetime: [1, 1], bursts: [{ time: 1.5, count: 3, cycles: 1, interval: 0 }] });
  const live = (t: number, stopAt?: number) => {
    const out: number[] = [];
    simulate(s, t, (p) => out.push(p.born), stopAt);
    return out;
  };
  expect(live(1.9).length).toBeGreaterThan(live(1.9, 1).length);
  // stopped at 1: those born before 1 are still alive at 1.5, none born at or after 1 (the burst at 1.5 neither)
  expect(live(1.5, 1).every((b) => b < 1)).toBe(true);
  expect(live(1.5, 1).length).toBeGreaterThan(0);
  expect(live(2.1, 1)).toEqual([]);
});
