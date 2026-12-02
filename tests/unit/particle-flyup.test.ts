// Rewards flying to their counters (screens/particle-flyup.ts) through the shared particle simulation's force fields
// and triggers (three/particles.ts, ui/ui-particles.ts): the emission grows with the count, the system turns toward
// the counter, the field pulls the particles there and its trigger box kills them on arrival.
import { describe, expect, test } from "vitest";
import type { ArenaParticles, ParticleRun } from "../../src/content/particles";
import { flyupBursts, flyupSystem, PARTICLE_DURATION, towards } from "../../src/screens/particle-flyup";
import { simulate, type UiParticle } from "../../src/ui/ui-particles";

const system = (over: Partial<ArenaParticles> = {}): ArenaParticles => ({
  name: "UiParticleFlyup",
  matrix: new Float32Array(16),
  material: 0,
  duration: 1,
  looping: false,
  prewarm: false,
  delay: 0,
  lifetime: [2, 2],
  speed: [0, 0],
  size: [84, 84],
  sizeY: null,
  rotation: [0, 0],
  color: { kind: "between", min: [1, 1, 1, 1], max: [1, 1, 1, 1] },
  gravity: 0,
  rate: 0,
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
  external: { multiplier: 1 },
  trigger: { inside: 2, enter: 2 },
  maxParticles: 100,
  ...over,
});

const at = (s: ArenaParticles, t: number, run?: ParticleRun): UiParticle[] => {
  const out: UiParticle[] = [];
  simulate(s, t, (p) => out.push({ ...p, color: [...p.color] }), Infinity, run);
  return out;
};

/** the pack's attractor: a box of end range 500, gravity 1000, drag 10000, focus at its centre; its 160 × 160 trigger */
const run = (x: number, y: number): ParticleRun => ({
  fields: [{ shape: 3, startRange: 0, endRange: 500, length: 100, gravity: 1000, gravityFocus: 0, drag: 10000, position: [x, y, 0], rotation: [0, 0, 0, 1] }],
  trigger: { position: [x, y, 0], half: [80, 80], rotation: [0, 0, 0, 1] },
});

describe("particle fly-up", () => {
  test("its emission: one particle per item up to 100, then slowly more, in bursts over its duration", () => {
    expect(flyupBursts(0).n).toBe(0);
    const one = flyupBursts(1);
    expect(one.bursts).toEqual([{ time: 0, count: 1, cycles: 1, interval: PARTICLE_DURATION }]);
    const ten = flyupBursts(10);
    expect(ten.n).toBe(10);
    expect(ten.bursts.length).toBe(1);
    expect(ten.bursts[0]!.cycles).toBe(10);
    const thirty = flyupBursts(30);
    expect(thirty.bursts.map((b) => [b.time, b.cycles])).toEqual([
      [0, 15],
      [PARTICLE_DURATION / 2, 15],
    ]);
    const many = flyupBursts(5000);
    expect(many.n).toBe(100 + Math.trunc(Math.log(4900) / Math.log(1.1)));
    expect(many.bursts.reduce((n, b) => n + b.cycles * b.count, 0)).toBe(many.n);
  });

  test("the system turns so that its up axis points at the counter", () => {
    expect(towards({ x: 0, y: 0 }, { x: 0, y: -100 })).toBeCloseTo(0);
    expect(towards({ x: 0, y: 0 }, { x: 100, y: 0 })).toBeCloseTo(-90);
    expect(towards({ x: 0, y: 0 }, { x: -100, y: 0 })).toBeCloseTo(90);
  });

  test("the field pulls its particles to the counter and its trigger kills them there", () => {
    const s = flyupSystem(system(), 3);
    expect(s.maxParticles).toBe(3);
    const target = run(0, 400);
    // born at the system's origin, at rest; on its way at once
    const early = at(s, 0.02, target);
    expect(early[0]!.y).toBeGreaterThan(0);
    expect(early[0]!.y).toBeLessThan(400);
    // all born by the end of the emission; none left once they reached the box around the counter
    expect(at(s, PARTICLE_DURATION, target).length).toBeGreaterThan(0);
    expect(at(s, 1.5, target)).toEqual([]);
    // outside the field nothing pulls: they stay where they were born
    expect(at(s, 0.5, run(0, 2000)).every((p) => p.y === 0)).toBe(true);
  });

  test("a play keeps the system's max particles: the first born that many", () => {
    const s = flyupSystem(system({ rate: 100 }), 3);
    // 3 burst particles and 30 more by the rate over the emission: only the first 3 born fly
    expect(at(s, PARTICLE_DURATION, run(0, 2000)).length).toBe(3);
  });
});

describe("particle fly-up on a view", () => {
  test("flies from the source to the target: the system there, turned to the target, the field and its box at the target", async () => {
    const { ParticleFlyup } = await import("../../src/screens/particle-flyup");
    const { UiNode } = await import("../../src/ui/tree");
    const rect = () => ({ anchorMin: { x: 0.5, y: 0.5 }, anchorMax: { x: 0.5, y: 0.5 }, pivot: { x: 0.5, y: 0.5 }, anchoredPosition: { x: 0, y: 0 }, sizeDelta: { x: 1, y: 1 } });
    const particles = { kind: "Particles", type: "Particle", enabled: true, system: system(), scale: 1, materialRef: "m", color: [1, 1, 1, 1] } as never;
    const script = { kind: "Other", type: "ParticleFlyup", enabled: true, nodeRefs: { _forceFieldRectTransform: "#field" } } as never;
    const collider = { kind: "Collider2D", type: "BoxCollider2D", enabled: true, size: { x: 160, y: 160 }, offset: { x: 0, y: 0 } } as never;
    const field = { kind: "ForceField", type: "ParticleSystemForceField", enabled: true, shape: 3, startRange: 0, endRange: 500, length: 100, gravity: 1000, gravityFocus: 0, drag: 10000 } as never;
    const sys = new UiNode({ name: "UiParticleFlyup", active: true, rect: rect(), components: [particles, script], children: [] });
    const box = new UiNode({ name: "Collider", active: true, rect: rect(), components: [collider], children: [] });
    const ff = Object.assign(new UiNode({ name: "Force Field Attractor", active: true, rect: rect(), components: [field], children: [box] }), { refIds: ["#field"] });
    const holder = new UiNode({ name: "HudFlyupParticle", active: true, rect: rect(), components: [], children: [sys, ff] });
    // the holder drawn at screen (500, 300), one pixel per canvas unit; its children's pivots there too
    const laidOf = (node: InstanceType<typeof UiNode>) => ({ node, size: { w: 1, h: 1 }, matrix: [1, 0, 0, 1, 499.5, 299.5] as [number, number, number, number, number, number], rect: { x: 0, y: 0, w: 1, h: 1 }, alpha: 1, clips: [], scale: 1, refPpu: 100 });
    const laid = new Map([holder, sys, ff].map((n) => [n, laidOf(n)] as const));
    const parents = new Map([
      [sys, holder],
      [ff, holder],
      [box, ff],
    ]);
    const f = new ParticleFlyup(sys, holder);
    const icon = { bundle: "icons_x", pathId: 7n };
    f.flyTo({ x: 500, y: 100 }, { x: 400, y: 300 }, 10, laid, parents, icon);
    // moved by the screen offsets: x right, y up
    expect(sys.rect!.anchoredPosition).toEqual({ x: -100, y: 0 });
    expect(ff.rect!.anchoredPosition).toEqual({ x: 0, y: 200 });
    // up and to the right: turned clockwise
    expect(sys.rotZ).toBeCloseTo((Math.atan2(200, 100) * 180) / Math.PI - 90);
    const c = sys.components[0] as unknown as { system: ArenaParticles; run: ParticleRun; playedAt?: number };
    expect(c.system.maxParticles).toBe(10);
    expect(c.playedAt).toBeDefined();
    // the field straight ahead along the system's up axis, at the distance to the target
    const [fx, fy] = c.run.fields[0]!.position;
    expect(fx).toBeCloseTo(0);
    expect(fy).toBeCloseTo(Math.hypot(100, 200));
    expect(c.run.trigger!.half).toEqual([80, 80]);
    // its particles show the flying item's icon until it stops
    expect((c as { texture?: unknown }).texture).toBe(icon);
    expect(f.playing).toBe(true);
    f.stop();
    expect(f.playing).toBe(false);
    expect((c as { texture?: unknown }).texture).toBeUndefined();
  });
});
