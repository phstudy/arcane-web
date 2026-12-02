// How the particle renderer builds each mode (three/particles.ts): stretched billboards along the velocity, horizontal
// billboards flat, meshes per particle, the texture sheet's frame, and trails behind the particles.
import * as THREE from "three";
import { describe, expect, test } from "vitest";
import type { ArenaParticles, ParticleRender } from "../../src/content/particles";
import { meshTurn, ParticleEmitter, sheetFrame } from "../../src/three/particles";

const flat = (v: number) => new Float32Array([0, v, 0, 0, 1, v, 0, 0]);
const system = (over: Partial<ArenaParticles> = {}): ArenaParticles => ({
  name: "render",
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
  rate: 1,
  bursts: [],
  shape: null,
  velocity: null,
  force: null,
  limit: null,
  rotationBySpeed: null,
  colorOverLife: null,
  sizeOverLife: null,
  spin: null,
  maxScreenSize: 100,
  sortFudge: 0,
  ...over,
});
const render = (over: Partial<ParticleRender>): ParticleRender => ({ mode: 0, alignment: 0, lengthScale: 2, velocityScale: 0, cameraVelocityScale: 0, pivot: [0, 0, 0], mesh: -1, castShadows: 0, simulationWorld: false, ...over });
const camera = () => {
  const c = new THREE.PerspectiveCamera(60, 1, 0.1, 100);
  c.position.set(10, 0, 0);
  c.lookAt(0, 0, 0);
  c.updateMatrixWorld();
  return c;
};
/** builds the emitter's geometry for the camera as a draw would */
function draw(e: ParticleEmitter, cam: THREE.Camera): Float32Array {
  e.object3d.updateMatrixWorld();
  (e.object3d.onBeforeRender as unknown as (r: unknown, s: unknown, c: THREE.Camera) => void)(null, null, cam);
  return (e.geometry.getAttribute("in_POSITION0") as THREE.BufferAttribute).array as Float32Array;
}

describe("particle render modes", () => {
  test("a stretched billboard: its size × length scale along its velocity, behind it, facing the camera", () => {
    // moving along +z (the emitter's), mirrored on x: along +z in three.js space too
    const e = new ParticleEmitter(system({ render: render({ mode: 1, lengthScale: 3 }) }), new THREE.ShaderMaterial());
    e.update(1.5);
    const p = draw(e, camera());
    const c = [e.center[0]!, e.center[1]!, e.center[2]!];
    const zs = [p[2]!, p[5]!, p[8]!, p[11]!];
    expect(Math.max(...zs)).toBeCloseTo(c[2]!, 5);
    expect(Math.min(...zs)).toBeCloseTo(c[2]! - 1.5, 5);
    // its width across, at right angles to the camera's view (along y here)
    const ys = [p[1]!, p[4]!, p[7]!, p[10]!];
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(0.5, 5);
  });

  test("a horizontal billboard lies flat (no height), whatever the camera", () => {
    const e = new ParticleEmitter(system({ render: render({ mode: 2 }) }), new THREE.ShaderMaterial());
    e.update(1);
    const p = draw(e, camera());
    for (let k = 0; k < 4; k++) expect(p[k * 3 + 1]).toBeCloseTo(e.center[1]!, 6);
  });

  test("horizontal and vertical billboards: the quad's diagonal is the size; a view billboard's side is", () => {
    const side = (mode: number) => {
      const e = new ParticleEmitter(system({ render: render({ mode }) }), new THREE.ShaderMaterial());
      e.update(1);
      const p = draw(e, camera());
      return Math.hypot(p[3]! - p[0]!, p[4]! - p[1]!, p[5]! - p[2]!);
    };
    expect(side(0)).toBeCloseTo(0.5, 5);
    expect(side(2)).toBeCloseTo(0.5 * Math.SQRT1_2, 5);
    expect(side(3)).toBeCloseTo(0.5 * Math.SQRT1_2, 5);
  });

  test("a mesh particle: the mesh's vertices per particle, scaled by its size", () => {
    const tri = { positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), normals: null, uv: null, uv2: null, colors: null, indices: new Uint32Array([0, 1, 2]), groups: [] };
    const e = new ParticleEmitter(system({ render: render({ mode: 4, mesh: 0 }) }), new THREE.ShaderMaterial(), undefined, { mesh: tri as never });
    e.update(1);
    expect(e.geometry.drawRange.count).toBe(e.count * 3);
    const p = draw(e, camera());
    const d = Math.hypot(p[3]! - p[0]!, p[4]! - p[1]!, p[5]! - p[2]!);
    expect(d).toBeCloseTo(0.5, 5);
  });

  test("a mesh particle's 3D start rotation turns its mesh about x and y after z (a quad turned 90° about x lies flat)", () => {
    // a quad in the mesh's x-y plane, facing -z, as the engine's quad
    const quad = { positions: new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), normals: new Float32Array([0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1]), uv: null, uv2: null, colors: null, indices: new Uint32Array([0, 1, 2, 0, 2, 3]), groups: [] };
    const flatQuad = (rotation3D?: ArenaParticles["rotation3D"]) => {
      const e = new ParticleEmitter(system({ render: render({ mode: 4, mesh: 0, alignment: 1 }), ...(rotation3D ? { rotation3D } : {}) }), new THREE.ShaderMaterial(), undefined, { mesh: quad as never });
      e.update(1);
      const p = draw(e, camera());
      return [0, 1, 2, 3].map((k) => p[k * 3 + 1]! - e.center[1]!);
    };
    // upright without one; flat (no height) when turned a quarter about x
    expect(Math.max(...flatQuad()) - Math.min(...flatQuad())).toBeCloseTo(0.5, 5);
    for (const h of flatQuad({ x: [Math.PI / 2, Math.PI / 2], y: [0, 0] })) expect(h).toBeCloseTo(0, 5);
    // the engine's Euler order: z, then x (y up to z, z down to -y), then y; the -z facing turns up
    const t = meshTurn(1, 0, Math.PI / 2, 0);
    const apply = (v: number[]) => [0, 1, 2].map((r) => t[r * 3]! * v[0]! + t[r * 3 + 1]! * v[1]! + t[r * 3 + 2]! * v[2]!).map((x) => Math.round(x * 1e6) / 1e6 + 0);
    expect(apply([0, 1, 0])).toEqual([0, 0, 1]);
    expect(apply([0, 0, -1])).toEqual([0, 1, 0]);
    // a turn about y after x: x goes to -z
    const ty = meshTurn(1, 0, 0, Math.PI / 2);
    expect([ty[6], ty[7], ty[8]].map((x) => Math.round(x! * 1e6) / 1e6 + 0)).toEqual([-1, 0, 0]);
  });

  test("the texture sheet: a frame of the grid, row by row from the top", () => {
    const sheet = { tilesX: 2, tilesY: 2, singleRow: false, row: 0, frameOverTime: flat(0.5), startFrame: [0, 0] as [number, number], cycles: 1, fps: 0, flipU: 0, flipV: 0, frameRange: null };
    const r = sheetFrame(sheet as never, 1, 1, 0.3, 0.3, { u0: 0, v0: 0, u1: 0, v1: 0 });
    // frame 2 of 4: the second row's first cell (the bottom left)
    expect(r).toEqual({ u0: 0, v0: 0, u1: 0.5, v1: 0.5 });
  });

  test("trails: a strip behind each particle, drawn with the trail material", () => {
    const trails = { ribbon: false, ratio: 1, lifetime: [0.5, 0.5] as [number, number], minVertexDistance: 0.2, textureMode: 0, worldSpace: false, dieWithParticles: true, sizeAffectsWidth: true, sizeAffectsLifetime: false, inheritColor: true, colorOverLifetime: { kind: "between" as const, min: [1, 1, 1, 1] as [number, number, number, number], max: [1, 1, 1, 1] as [number, number, number, number] }, widthOverTrail: flat(1), colorOverTrail: { kind: "between" as const, min: [1, 1, 1, 1] as [number, number, number, number], max: [1, 1, 1, 1] as [number, number, number, number] }, material: 1 };
    const e = new ParticleEmitter(system({ trails, trailMaterial: 1 }), new THREE.ShaderMaterial(), undefined, { trail: { material: new THREE.ShaderMaterial() } });
    e.update(1.5);
    const t = e.trailObject!;
    t.updateMatrixWorld();
    e.object3d.updateMatrixWorld();
    (t.onBeforeRender as unknown as (r: unknown, s: unknown, c: THREE.Camera) => void)(null, null, camera());
    // two live particles, 16 segments each (both older than the trail)
    expect(t.geometry.drawRange.count).toBe(e.count * 16 * 6);
  });
});

describe("stepped motion followed from frame to frame", () => {
  const constant = (v: number) => ({ min: new Float32Array([0, v, 0, 0, 1, v, 0, 0]), max: new Float32Array([0, v, 0, 0, 1, v, 0, 0]) });
  const zero = { x: constant(0), y: constant(0), z: constant(0) };
  // orbital velocity: the motion is stepped at the engine's rate (no closed form)
  const velocity = { x: constant(0.5), y: constant(0), z: constant(0), world: false, speedModifier: null, orbital: { x: constant(0), y: constant(0), z: constant(1), offset: zero } };
  const white = { kind: "between" as const, min: [1, 1, 1, 1], max: [1, 1, 1, 1] };
  const trails = { ribbon: false, ratio: 1, lifetime: [0.5, 0.5] as [number, number], minVertexDistance: 0, textureMode: 0, worldSpace: false, dieWithParticles: true, sizeAffectsWidth: false, sizeAffectsLifetime: false, inheritColor: false, colorOverLifetime: white, widthOverTrail: new Float32Array([0, 1, 0, 0, 1, 1, 0, 0]), colorOverTrail: white, material: 0 };
  const made = () => new ParticleEmitter(system({ velocity: velocity as never, trails: trails as never, render: render({ mode: 1, lengthScale: 3 }) }), new THREE.ShaderMaterial(), undefined, { trail: { material: new THREE.ShaderMaterial() } });
  /** the stretched quads' and the trails' corners after updates at `times` (drawn after each, as frames are) */
  const drawn = (times: number[]) => {
    const e = made();
    let quads = new Float32Array();
    let trail = new Float32Array();
    for (const t of times) {
      e.update(t);
      quads = draw(e, camera()).slice();
      (e.trailObject!.onBeforeRender as unknown as (r: unknown, s: unknown, c: THREE.Camera) => void)(null, null, camera());
      const g = e.trailObject!.geometry;
      trail = ((g.getAttribute("in_POSITION0") as THREE.BufferAttribute).array as Float32Array).slice(0, g.drawRange.count * 2);
    }
    return { quads, trail };
  };

  test("a stretched particle's velocity and its trail's points stand where they would however the frames fell", () => {
    const direct = drawn([3.7]);
    const framed = drawn([0.5, 1.13, 1.9, 2.04, 3.0, 3.7]);
    expect(direct.trail.length).toBeGreaterThan(0);
    expect(framed.trail.length).toBe(direct.trail.length);
    const most = (a: Float32Array, b: Float32Array) => a.reduce((m, v, i) => Math.max(m, Math.abs(v - b[i]!)), 0);
    expect(most(framed.quads, direct.quads)).toBeLessThan(1e-5);
    expect(most(framed.trail, direct.trail)).toBeLessThan(1e-5);
  });
});
