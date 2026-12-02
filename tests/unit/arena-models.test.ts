// A scene's animated models (an object with an Animator and skinned meshes below it) are built by the unit pipeline
// and played from their Animator's default state on the scene's clock; nothing below such an object is a static mesh.
// Static objects stay meshes. A scene part (a prefab's object built for its owner) leaves its models to its owner.
import type * as THREE from "three";
import { describe, expect, test } from "vitest";
import { extractArena, extractObjectArena, probeScene } from "../../src/content/arena";
import type { ControllerData } from "../../src/content/animator";
import { World } from "../../src/content/world";
import { buildArena } from "../../src/three/arena";
import { unitBundle } from "../support/make-unit";

const BUNDLE = "unit_test";

async function withWorld<T>(make: (w: World) => T): Promise<T> {
  const bytes = unitBundle({ hierarchy: true });
  const world = new World(async (n) => (n === BUNDLE ? bytes : null));
  return world.withBundle(BUNDLE, () => make(world));
}

/** the synthetic scene's roots: "u_test" ─ "model" (Animator, skinned body and prop below), and "u_test_alt" (a quad) */
describe("a scene's animated models", () => {
  test("are kept as models (the unit pipeline's), placed under their parent; their renderers are not static meshes", async () => {
    const a = await withWorld((w) => extractArena(w, BUNDLE));
    expect(a.models?.map((m) => m.name)).toEqual(["model"]);
    const m = a.models![0]!;
    // the unit pipeline's model of that object: its node tree from the object down, its skinned meshes
    expect(m.unit.nodes[0]!.name).toBe("model");
    expect(m.unit.meshes.map((x) => x.name).sort()).toEqual(["body_geo", "hidden_geo", "prop_geo"]);
    expect(m.unit.clips.map((c) => c.name).sort()).toEqual(["combat_idle", "props_off"]);
    // its parent ("u_test") stands at the origin
    expect([...m.matrix].map((v) => v + 0)).toEqual([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    expect(m.node).toMatch(/:21$/);
    // the static quad stays a mesh; nothing of the model is
    expect(a.meshes.map((x) => x.name)).toEqual(["u_test_alt"]);
  });

  test("a probe of the scene has them too; a part of a prefab leaves them to its owner", async () => {
    const probe = await withWorld((w) => probeScene(w, BUNDLE));
    expect(probe.data.models?.map((m) => m.name)).toEqual(["model"]);
    const part = await withWorld((w) => {
      const sf = w.filesOf(BUNDLE)[0]!;
      return extractObjectArena(w, sf, 20n, "u_test");
    });
    expect(part.models).toBeUndefined();
  });

  test("drawn, each plays its Animator from the default state on the scene's clock; a clock set back poses from the start", async () => {
    const data = await withWorld((w) => extractArena(w, BUNDLE));
    const unit = data.models![0]!.unit;
    const controller: ControllerData = {
      name: "scene",
      params: [],
      layers: [{ name: "Base Layer", machine: 0, weight: 1 }],
      machines: [{ states: [{ name: "idle", path: "Base Layer.idle", speed: 1, motion: { kind: "clip", clip: 0 }, transitions: [], behaviours: [] }], any: [], selectors: [], defaultState: 0 }],
      clips: ["combat_idle"],
    };
    unit.controller = controller;
    const arena = buildArena(data);
    expect(arena.failed).toBeUndefined();
    expect(arena.models.map((m) => m.name)).toEqual(["model"]);
    const holder = arena.models[0]!.holder;
    expect(holder.parent).toBe(arena.object3d);
    expect(holder.userData.model).toBe(0);
    const nodeOf = (name: string): THREE.Object3D => {
      const i = unit.nodes.findIndex((n) => n.name === name);
      const o = holder.getObjectByName(`n${i}`);
      if (!o) throw new Error(`no ${name}`);
      return o;
    };
    const top = nodeOf("e_top");
    // combat_idle moves e_top up from 1 by its time (one second long, looping)
    arena.setTime(0.25);
    expect(top.position.y).toBeCloseTo(1.25, 3);
    arena.setTime(0.5);
    expect(top.position.y).toBeCloseTo(1.5, 3);
    arena.setTime(0.25);
    expect(top.position.y).toBeCloseTo(1.25, 3);
    arena.dispose();
  });
});
