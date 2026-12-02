import { expect, test } from "vitest";
import { readParticles, type ArenaParticles } from "../../src/content/particles";

const curve = (scalar: number, keys?: [number, number][]) => (keys ? { minMaxState: 1, scalar, minScalar: 0, maxCurve: { m_Curve: keys.map(([time, value]) => ({ time, value, inSlope: 0, outSlope: 0 })) } } : { minMaxState: 0, scalar, minScalar: 0 });
const white = { minMaxState: 0, minColor: { r: 1, g: 1, b: 1, a: 1 }, maxColor: { r: 1, g: 0.5, b: 1, a: 1 } };

const ps = (over: Record<string, unknown>) => ({
  InitialModule: { startLifetime: curve(2), startSpeed: curve(0), startSize: curve(1), startRotation: curve(0), startColor: white, gravityModifier: curve(0), maxNumParticles: 100 },
  EmissionModule: { enabled: true, rateOverTime: curve(5), m_Bursts: [] },
  ShapeModule: { enabled: false },
  VelocityModule: { enabled: false },
  ColorModule: { enabled: false },
  SizeModule: { enabled: false },
  RotationModule: { enabled: false },
  lengthInSec: 2,
  looping: true,
  startDelay: curve(0),
  ...over,
});
const renderer = { m_RenderMode: 0 };
const id = new Float32Array(16);

test("a texture-sheet system is left out unless the modules are read; then its sheet, trails and noise come with it", () => {
  const uv = { enabled: true, mode: 0, tilesX: 2, tilesY: 4, animationType: 0, rowMode: 1, rowIndex: 0, frameOverTime: { minMaxState: 3, scalar: 0.75, minScalar: 0.25 }, startFrame: curve(0), cycles: 2, timeMode: 0, fps: 30, flipU: 0.5, flipV: 0 };
  const trails = { enabled: true, mode: 0, ratio: 0.5, lifetime: curve(0.3), minVertexDistance: 0.1, textureMode: 0, worldSpace: false, dieWithParticles: true, sizeAffectsWidth: true, sizeAffectsLifetime: false, inheritParticleColor: true, colorOverLifetime: white, widthOverTrail: curve(1, [[0, 1], [1, 0]]), colorOverTrail: white };
  const noise = { enabled: true, strength: curve(2), strengthY: curve(3), strengthZ: curve(4), separateAxes: true, frequency: 0.8, damping: true, octaves: 2, octaveMultiplier: 0.5, octaveScale: 2, scrollSpeed: curve(0.1), positionAmount: curve(1), rotationAmount: curve(0), sizeAmount: curve(0) };
  const system = ps({ UVModule: uv, TrailModule: trails, NoiseModule: noise });
  expect(readParticles("x", system, renderer, id, 0)).toBe("x: texture-sheet particles");
  const read = readParticles("x", system, renderer, id, 0, { modules: true }) as ArenaParticles;
  expect(read.sheet).toMatchObject({ tilesX: 2, tilesY: 4, singleRow: false, row: -1, frameRange: [0.25, 0.75], cycles: 2, fps: 0, flipU: 0.5 });
  expect(read.trails).toMatchObject({ ribbon: false, ratio: 0.5, lifetime: [0.3, 0.3], textureMode: 0, inheritColor: true, material: 1 });
  expect([...read.trails!.widthOverTrail]).toEqual([0, 1, 0, 0, 1, 0, 0, 0]);
  expect(read.noise).toMatchObject({ frequency: 0.8, scrollSpeed: 0.1, octaves: 2, positionAmount: 1 });
  expect(read.noise!.strength.map((c) => c[1])).toEqual([2, 3, 4]);
  // without the modules asked for, a system reads as before
  expect(readParticles("y", ps({}), renderer, id, 0)).not.toHaveProperty("sheet");
});

test("the motion modules: velocity over the lifetime as values over the life, force, limit velocity, rotation by speed", () => {
  const read = readParticles(
    "m",
    ps({
      VelocityModule: { enabled: true, x: curve(2), y: { minMaxState: 3, scalar: 1, minScalar: -1 }, z: curve(1, [[0, 0], [1, 1]]), inWorldSpace: true, speedModifier: curve(1) },
      ForceModule: { enabled: true, x: { minMaxState: 3, scalar: 2, minScalar: -2 }, y: curve(0), z: curve(0), inWorldSpace: false, randomizePerFrame: true },
      ClampVelocityModule: { enabled: true, x: curve(1), y: curve(1), z: curve(1), magnitude: curve(1, [[0, 1], [1, 0.44]]), separateAxis: false, inWorldSpace: false, multiplyDragByParticleSize: false, multiplyDragByParticleVelocity: true, dampen: 0.3, drag: curve(0.001) },
      RotationBySpeedModule: { enabled: true, x: curve(0), y: curve(0), curve: { minMaxState: 3, scalar: 5.24, minScalar: -5.24 }, separateAxes: false, range: { x: 0, y: 1 } },
    }),
    renderer,
    id,
    0,
  ) as ArenaParticles;
  const ends = (v: { min: Float32Array; max: Float32Array }) => [v.min[1], v.max[1], v.max[5]];
  expect(read.velocity!.world).toBe(true);
  expect(read.velocity!.speedModifier).toBeNull(); // the constant 1 changes nothing
  expect(ends(read.velocity!.x)).toEqual([2, 2, 2]);
  expect(ends(read.velocity!.y)).toEqual([-1, 1, 1]);
  expect(ends(read.velocity!.z)).toEqual([0, 0, 1]);
  expect(read.force).toMatchObject({ world: false, randomize: true });
  expect(ends(read.force!.x)).toEqual([-2, 2, 2]);
  expect(read.limit).toMatchObject({ axes: null, dampen: 0.3, dragBySize: false, dragBySpeed: true });
  expect(read.limit!.speed.max[5]).toBeCloseTo(0.44);
  expect(read.rotationBySpeed).toMatchObject({ range: [0, 1], curve: false });
  expect(read.rotationBySpeed!.speed.min[1]).toBeCloseTo(-5.24);
});

test("the scenes' renderer modes: stretched settings, a mesh found by the caller, shadow casting; none is left out", () => {
  const r = { m_RenderMode: 1, m_RenderAlignment: 2, m_LengthScale: 6, m_VelocityScale: 0.5, m_CameraVelocityScale: 0, m_Pivot: { x: 0, y: 0.5, z: 0 }, m_CastShadows: 1 };
  expect(readParticles("s", ps({}), r, id, 0)).toBe("s: particles drawn as 1 (not billboards)");
  const read = readParticles("s", ps({}), r, id, 0, { modes: { mesh: () => 3 } }) as ArenaParticles;
  expect(read.render).toEqual({ mode: 1, alignment: 2, lengthScale: 6, velocityScale: 0.5, cameraVelocityScale: 0, pivot: [0, 0.5, 0], mesh: -1, castShadows: 1, simulationWorld: false });
  expect((readParticles("m", ps({}), { m_RenderMode: 4 }, id, 0, { modes: { mesh: () => 3 } }) as ArenaParticles).render?.mesh).toBe(3);
  expect(readParticles("m", ps({}), { m_RenderMode: 4 }, id, 0, { modes: { mesh: () => -1 } })).toBe("m: mesh particles without a loaded mesh");
  expect(readParticles("n", ps({}), { m_RenderMode: 5 }, id, 0, { modes: { mesh: () => 3 } })).toBe("n: particles not drawn (render mode none)");
});
