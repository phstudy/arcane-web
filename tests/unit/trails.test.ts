// Trails behind moving objects: a trail renderer's ribbon (three/trails.ts) and a world-space particle system's
// particles left where they were born when its emitter moves (three/particles.ts).
import * as THREE from "three";
import { describe, expect, test } from "vitest";
import type { ArenaTrail } from "../../src/content/arena";
import type { ArenaParticles } from "../../src/content/particles";
import { ParticleEmitter } from "../../src/three/particles";
import { TrailRibbon } from "../../src/three/trails";

const flat = (v: number) => new Float32Array([0, v, 0, 0, 1, v, 0, 0]);
const trail = (over: Partial<ArenaTrail> = {}): ArenaTrail => ({
  name: "t",
  matrix: new THREE.Matrix4().toArray(new Float32Array(16)),
  material: 0,
  time: 0.4,
  minVertexDistance: 0.1,
  width: flat(0.2),
  color: { colors: new Float32Array([0, 1, 1, 1]), alphas: new Float32Array([0, 1]), fixed: false },
  textureMode: 0,
  emitting: true,
  ...over,
});
const camera = () => {
  const c = new THREE.PerspectiveCamera(60, 1, 0.1, 100);
  c.position.set(0, 10, 0);
  c.lookAt(0, 0, 0);
  c.updateMatrixWorld();
  return c;
};
const drawOf = (o: THREE.Object3D, cam: THREE.Camera) => (o.onBeforeRender as unknown as (r: unknown, s: unknown, c: THREE.Camera) => void)(null, null, cam);

describe("trails behind moving objects", () => {
  test("a trail renderer leaves points as its object moves, drops them after its time, and starts over on a reset", () => {
    const root = new THREE.Group();
    const t = new TrailRibbon(trail(), new THREE.ShaderMaterial());
    root.add(t.anchor, t.mesh);
    const cam = camera();
    for (let f = 0; f <= 10; f++) {
      root.position.set(f * 0.5, 0, 0);
      root.updateMatrixWorld();
      t.setTime(f / 30);
      drawOf(t.mesh, cam);
    }
    // 11 places, 0.5 apart, all within 0.4 s: a segment from the object to each older point
    expect(t.mesh.geometry.drawRange.count).toBe(10 * 6);
    // the ribbon is in world space: it spans where the object went
    const p = (t.mesh.geometry.getAttribute("in_POSITION0") as THREE.BufferAttribute).array as Float32Array;
    expect(p[0]).toBeCloseTo(5, 5);
    // later, the old points are gone
    t.setTime(2);
    drawOf(t.mesh, cam);
    expect(t.mesh.geometry.drawRange.count).toBeLessThanOrEqual(6);
    t.setTime(0);
    drawOf(t.mesh, cam);
    expect(t.mesh.geometry.drawRange.count).toBe(0);
  });

  test("a world-space system's particles stay where they were born when the emitter moves; a local one's move with it", () => {
    const sys = (world: boolean): ArenaParticles => ({
      name: "w", matrix: new THREE.Matrix4().toArray(new Float32Array(16)), material: 0, duration: 5, looping: true, prewarm: false, delay: 0,
      lifetime: [5, 5], speed: [0, 0], size: [1, 1], sizeY: null, rotation: [0, 0], color: { kind: "between", min: [1, 1, 1, 1], max: [1, 1, 1, 1] },
      gravity: 0, rate: 0, bursts: [{ time: 0, count: 1, cycles: 1, interval: 0 }], shape: null, velocity: null, force: null, limit: null, rotationBySpeed: null,
      colorOverLife: null, sizeOverLife: null, spin: null, maxScreenSize: 100, sortFudge: 0,
      render: { mode: 0, alignment: 0, lengthScale: 2, velocityScale: 0, cameraVelocityScale: 0, pivot: [0, 0, 0], mesh: -1, castShadows: 0, simulationWorld: world },
    });
    const cam = camera();
    for (const world of [true, false]) {
      const holder = new THREE.Group();
      const e = new ParticleEmitter(sys(world), new THREE.ShaderMaterial());
      holder.add(e.object3d);
      // drawn at the start where it was born, then the holder moves 3 along x
      for (const [t, x] of [[0.01, 0], [0.5, 3], [0.6, 3]] as const) {
        holder.position.set(x, 0, 0);
        holder.updateMatrixWorld();
        e.update(t);
        drawOf(e.object3d, cam);
      }
      const worldX = e.center[0]! + holder.position.x;
      expect(worldX).toBeCloseTo(world ? 0 : 3, 5);
    }
  });
});
