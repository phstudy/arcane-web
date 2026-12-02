import * as THREE from "three";
import { describe, expect, test } from "vitest";
import { extractUnit, type UnitData } from "../../src/content/unit";
import { World } from "../../src/content/world";
import { buildUnit } from "../../src/three/unit";
import { unitBundle } from "../support/make-unit";

async function synthetic(): Promise<UnitData> {
  const bundle = unitBundle({ hierarchy: false });
  const world = new World(async (name) => (name === "unit_test" ? bundle : null));
  return world.withBundle("unit_test", () => extractUnit(world, "unit_test/u_test"));
}

describe("buildUnit clips", () => {
  test("keep the clip's loop flag", async () => {
    const data = await synthetic();
    const base = data.clips[0]!;
    data.clips = [
      { ...base, name: "combat_idle", loop: true },
      { ...base, name: "die", loop: false },
    ];
    const unit = buildUnit(data);
    expect(unit.clips.get("combat_idle")!.userData.loop).toBe(true);
    expect(unit.clips.get("die")!.userData.loop).toBe(false);
    unit.dispose();
  });

  test("a zero-duration clip lasts until its last key, so sampling it is not NaN", async () => {
    const data = await synthetic();
    const base = data.clips[0]!;
    data.clips = [{ ...base, name: "hide", duration: 0, times: new Float32Array([0, 1 / 30]), tracks: base.tracks.map((t) => ({ ...t, values: t.values.slice(0, (t.values.length / base.times.length) * 2) })) }];
    const unit = buildUnit(data);
    const clip = unit.clips.get("hide")!;
    expect(clip.duration).toBeCloseTo(1 / 30);
    const action = unit.mixer.clipAction(clip);
    action.play();
    unit.mixer.update(0.5);
    let nan = false;
    unit.object3d.traverse((o) => void (o.position.toArray().some(Number.isNaN) && (nan = true)));
    expect(nan).toBe(false);
    unit.dispose();
  });
});

describe("placeholderUnit", () => {
  test("dispose takes the capsule out of the scene it stands in", async () => {
    const { placeholderUnit } = await import("../../src/three/unit");
    const THREE = await import("three");
    const scene = new THREE.Scene();
    const p = placeholderUnit("no model");
    scene.add(p.object3d);
    p.dispose();
    expect(scene.children).toEqual([]);
  });
});

describe("buildUnit textures", () => {
  /** the textures the unit's materials draw with */
  const texturesOf = (unit: ReturnType<typeof buildUnit>) => {
    const out = new Set<THREE.Texture>();
    unit.object3d.traverse((o) => {
      const mats = (o as THREE.Mesh).material;
      for (const m of Array.isArray(mats) ? mats : mats ? [mats] : []) for (const u of Object.values((m as THREE.ShaderMaterial).uniforms ?? {})) if (u.value instanceof THREE.Texture) out.add(u.value);
    });
    return out;
  };

  test("units built from one data share their textures, disposed with the last of them", async () => {
    const data = await synthetic();
    expect(data.textures.length).toBeGreaterThan(0);
    const a = buildUnit(data);
    const b = buildUnit(data);
    const ta = [...texturesOf(a)].filter((t) => (t.image as { width?: number } | null)?.width !== 1);
    expect(ta.length).toBeGreaterThan(0);
    expect(ta.every((t) => texturesOf(b).has(t))).toBe(true);
    let disposed = 0;
    for (const t of ta) t.addEventListener("dispose", () => disposed++);
    a.dispose();
    a.dispose(); // twice: released once
    expect(disposed).toBe(0);
    b.dispose();
    expect(disposed).toBe(ta.length);
    const c = buildUnit(data); // after: made again
    expect([...texturesOf(c)].some((t) => ta.includes(t))).toBe(false);
    c.dispose();
  });
});
