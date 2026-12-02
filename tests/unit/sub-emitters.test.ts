// Sub-emitters (three/particles.ts): a system another system plays emits only when the parent's particles trigger it,
// where the parent particle is then, with what the link inherits.
import * as THREE from "three";
import { describe, expect, test } from "vitest";
import type { ArenaParticles, SubEmitterLink } from "../../src/content/particles";
import { ParticleEmitter, SUB_EMITTER, SUB_INHERIT } from "../../src/three/particles";

const system = (over: Partial<ArenaParticles> = {}): ArenaParticles => ({
  name: "sub",
  matrix: new THREE.Matrix4().toArray(new Float32Array(16)),
  material: 0,
  duration: 5,
  looping: true,
  prewarm: false,
  delay: 0,
  lifetime: [1, 1],
  speed: [1, 1],
  size: [0.5, 0.5],
  sizeY: null,
  rotation: [0, 0],
  color: { kind: "between", min: [1, 0, 0, 1], max: [1, 0, 0, 1] },
  gravity: 0,
  rate: 2,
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

/** a parent (2 a second, 1 s lives, moving 1 unit a second along z) and a child system it plays by `link` */
function pair(link: Omit<SubEmitterLink, "system">, child: Partial<ArenaParticles>) {
  const parent = new ParticleEmitter(system({ name: "parent", subEmitters: [{ system: 1, ...link }] }), new THREE.ShaderMaterial());
  const sub = new ParticleEmitter(
    system({ name: "child", speed: [0, 0], color: { kind: "between", min: [1, 1, 1, 0.5], max: [1, 1, 1, 0.5] }, looping: false, subEmitterOf: [0], maxParticles: 100, ...child }),
    new THREE.ShaderMaterial(),
  );
  sub.playedBy(parent, { system: 1, ...link });
  return { parent, sub };
}

const zs = (e: ParticleEmitter) => Array.from({ length: e.count }, (_, i) => e.center[i * 3 + 2]!).sort((a, b) => a - b);
const colorOf = (e: ParticleEmitter, i: number) => Array.from((e.geometry.getAttribute("in_COLOR0") as THREE.BufferAttribute).array.slice(i * 16, i * 16 + 4));

describe("sub-emitters", () => {
  test("death: the child's bursts play where each parent particle died, coloured by it; never by itself", () => {
    const { sub } = pair({ type: SUB_EMITTER.death, inherit: SUB_INHERIT.color, probability: 1 }, { rate: 0, lifetime: [0.5, 0.5], bursts: [{ time: 0, count: 5, cycles: 1, interval: 0.01 }] });
    // its own burst at 0 would show now: it plays only for its parent
    sub.update(0.2);
    expect(sub.count).toBe(0);
    // the parent's first particle (born at 0) died at 1 s, 1 unit along z: five particles there, red times white
    sub.update(1.2);
    expect(sub.count).toBe(5);
    for (const z of zs(sub)) expect(z).toBeCloseTo(1, 5);
    expect(colorOf(sub, 0)).toEqual([1, 0, 0, 0.5]);
    // the second (born at 0.5) died at 1.5: its burst alive, the first one's gone
    sub.update(1.6);
    expect(sub.count).toBe(5);
  });

  test("a link's probability: 0 never triggers", () => {
    const { sub } = pair({ type: SUB_EMITTER.death, inherit: 0, probability: 0 }, { rate: 0, lifetime: [0.5, 0.5], bursts: [{ time: 0, count: 5, cycles: 1, interval: 0.01 }] });
    sub.update(1.2);
    expect(sub.count).toBe(0);
  });

  test("birth: the child emits over each parent particle's life, each particle starting where the parent particle is then", () => {
    const { sub } = pair({ type: SUB_EMITTER.birth, inherit: 0, probability: 1 }, { rate: 10, lifetime: [0.3, 0.3], bursts: [] });
    sub.update(1.05);
    // alive: born after 0.75. Parent 0 (born 0): at 0.8, 0.9; parent 1 (born 0.5): at 0.8, 0.9, 1.0; parent 2 (born 1): at 1.0
    const got = zs(sub);
    expect(got.length).toBe(6);
    [0, 0.3, 0.4, 0.5, 0.8, 0.9].forEach((z, i) => expect(got[i]).toBeCloseTo(z, 5));
  });

  test("collision links do not play (the particles do not collide)", () => {
    const { sub } = pair({ type: SUB_EMITTER.collision, inherit: 0, probability: 1 }, { rate: 0, lifetime: [0.5, 0.5], bursts: [{ time: 0, count: 5, cycles: 1, interval: 0.01 }] });
    sub.update(1.2);
    expect(sub.count).toBe(0);
  });
});
