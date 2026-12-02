// The floats of 3D clips the stages play (unity/clip-floats.ts) and what they do to a particle system
// (three/particles.ts): its emission switch stops births while off, its start colour channels change.
import * as THREE from "three";
import { describe, expect, test } from "vitest";
import type { ArenaParticles } from "../../src/content/particles";
import { MATERIAL_BINDING, materialPropertyHash } from "../../src/unity/anim";
import { clipFloat, clipFloatByName, PARTICLE_SYSTEM } from "../../src/unity/clip-floats";
import { pathHash } from "../../src/unity/skeleton";
import { ParticleEmitter } from "../../src/three/particles";

describe("clip floats", () => {
  test("a particle system's emission switch and start colour channels, a material's colour channels", () => {
    const b = (name: string) => ({ typeID: PARTICLE_SYSTEM, customType: 0, attribute: pathHash(name) });
    expect(clipFloat(b("EmissionModule.enabled"))).toEqual({ kind: "emission" });
    expect(clipFloat(b("InitialModule.startColor.maxColor.a"))).toEqual({ kind: "startColor", which: "max", channel: 3 });
    expect(clipFloat(b("InitialModule.startColor.minColor.g"))).toEqual({ kind: "startColor", which: "min", channel: 1 });
    // the trails' colour over their lifetime, its two colours' alpha (the pack opening hands' clips fade them)
    expect(clipFloat(b("TrailModule.colorOverLifetime.minColor.a"))).toEqual({ kind: "trailAlpha", which: "min" });
    expect(clipFloat({ typeID: 198, customType: 0, attribute: 2348025269 })).toEqual({ kind: "trailAlpha", which: "max" });
    expect(clipFloat(b("ShapeModule.radius.value"))).toBeNull();
    // a material binding: the property's name hash with its channel in the top bits
    const attribute = (materialPropertyHash("_TintColor") | (7 << 28)) >>> 0;
    expect(clipFloat({ typeID: 199, customType: MATERIAL_BINDING, attribute })).toEqual({ kind: "material", hash: materialPropertyHash("_TintColor"), channel: 3 });
    // a float property (kind 8): no channel
    const dissolve = (materialPropertyHash("_DissolveAmount") | (8 << 28)) >>> 0;
    expect(clipFloat({ typeID: 23, customType: MATERIAL_BINDING, attribute: dissolve })).toEqual({ kind: "material", hash: materialPropertyHash("_DissolveAmount"), channel: -1 });
    // a vector's channel (kinds 0..3: x..w; a texture's scale and offset)
    expect(clipFloat({ typeID: 23, customType: MATERIAL_BINDING, attribute: (materialPropertyHash("_MainTex_ST") | (2 << 28)) >>> 0 })).toEqual({ kind: "material", hash: materialPropertyHash("_MainTex_ST"), channel: 2 });
    expect(clipFloat({ typeID: 23, customType: MATERIAL_BINDING, attribute: materialPropertyHash("_MainTex_ST") })).toEqual({ kind: "material", hash: materialPropertyHash("_MainTex_ST"), channel: 0 });
  });

  test("start speed, burst counts, camera field of view and a virtual camera's lens, by hash and by name", () => {
    const b = (name: string) => ({ typeID: PARTICLE_SYSTEM, customType: 0, attribute: pathHash(name) });
    expect(clipFloat(b("InitialModule.startSpeed.scalar"))).toEqual({ kind: "startSpeed" });
    expect(clipFloat(b("EmissionModule.m_Bursts.Array.data[1].countCurve.scalar"))).toEqual({ kind: "burstCount", index: 1 });
    expect(clipFloat({ typeID: 20, customType: 0, attribute: pathHash("field of view") })).toEqual({ kind: "cameraFov" });
    expect(clipFloat({ typeID: 114, customType: 0, attribute: pathHash("m_Lens.FieldOfView") })).toEqual({ kind: "lensFov" });
    expect(clipFloatByName(198, "EmissionModule.m_Bursts.Array.data[0].countCurve.scalar")).toEqual({ kind: "burstCount", index: 0 });
    expect(clipFloatByName(198, "InitialModule.startSpeed.scalar")).toEqual({ kind: "startSpeed" });
    expect(clipFloatByName(20, "field of view")).toEqual({ kind: "cameraFov" });
    expect(clipFloatByName(114, "m_Lens.FieldOfView")).toEqual({ kind: "lensFov" });
    expect(clipFloatByName(23, "material._Alpha")).toEqual({ kind: "material", hash: materialPropertyHash("_Alpha"), channel: -1 });
  });

  test("a start speed set by a clip moves the particles born after it; a burst count set by a clip changes the burst", () => {
    const e = new ParticleEmitter(emitterData({ rate: 0, speed: [1, 1], speedScalar: { factors: [1, 1], min: 1 }, bursts: [{ time: 0, count: 3, cycles: 1, interval: 0, countScalar: { factors: [1, 1] } }] }), new THREE.MeshBasicMaterial());
    const alive = () => (e as unknown as { alive: number }).alive;
    e.update(0.5);
    expect(alive()).toBe(3);
    const speed = (born: number) => (e as unknown as { speedAt(t: number): number[] }).speedAt(born);
    e.setStartSpeed(9, 0.2);
    // two constants: the clip sets the upper one
    expect(speed(0.1)).toEqual([1, 1]);
    expect(speed(0.3)).toEqual([1, 9]);
    e.setBurstCount(0, 1, 0.6);
    e.update(10.5);
    // the next loop's burst emits the clip's count
    expect(alive()).toBe(1);
    // the time going back drops what was set after it
    e.setBurstCount(0, 3, 0.1);
    e.update(0.5);
    expect(alive()).toBe(3);
  });

  test("an emission switched off stops births for as long as it is off; a start colour channel tints new particles", () => {
    const data = emitterData({});
    const e = new ParticleEmitter(data, new THREE.MeshBasicMaterial());
    const alive = () => (e as unknown as { alive: number }).alive;
    e.update(5);
    expect(alive()).toBe(10);
    e.setEmitting(false, 5);
    e.update(5.5);
    // only those born before the switch, still alive
    expect(alive()).toBe(4);
    e.setEmitting(true, 5.5);
    e.update(6.6);
    expect(alive()).toBe(10);
    e.setStartColor("min", 3, 0);
    e.setStartColor("max", 3, 0);
    e.update(6.7);
    const color = (e.geometry.getAttribute("in_COLOR0") as THREE.BufferAttribute).array;
    expect(color[3]).toBe(0);
  });
});

function emitterData(over: Partial<ArenaParticles>): ArenaParticles {
  return {
    name: "p",
    matrix: new Float32Array(16),
    duration: 10,
    looping: true,
    prewarm: false,
    delay: 0,
    lifetime: [1, 1],
    speed: [0, 0],
    size: [1, 1],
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
    maxParticles: 1000,
    ...over,
  } as unknown as ArenaParticles;
}
