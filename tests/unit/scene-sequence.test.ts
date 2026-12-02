// A scene's own sequence (three/scene-sequence.ts): its timeline poses its tree; its skinned models' bones follow the
// tree's nodes (by their Transform), standing where the scene puts the sequence; it ends once its timeline has run.
import * as THREE from "three";
import { expect, test } from "vitest";
import type { CinematicData, RigNode } from "../../src/content/cinematic";
import { extractUnit, type UnitData } from "../../src/content/unit";
import { World } from "../../src/content/world";
import { SceneSequence } from "../../src/three/scene-sequence";
import { UnityEnv } from "../../src/three/unity-material";
import { unitBundle } from "../support/make-unit";

async function model(): Promise<UnitData> {
  const bundle = unitBundle({ hierarchy: false });
  const world = new World(async (name) => (name === "unit_test" ? bundle : null));
  return world.withBundle("unit_test", () => extractUnit(world, "unit_test/u_test"));
}

const node = (name: string, parent: number, key?: string): RigNode => ({ name, parent, position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1], active: true, ...(key ? { key } : {}) });

test("the timeline moves the model's root, which stands where the scene puts the sequence; the end is told once", async () => {
  const d = await model();
  // the model's root Transform is node 1 of the sequence's tree
  const rig = { nodes: [node("sequence", -1), node("door", 0, d.nodes[0]!.key)], cameras: [], groups: [], paths: [], carts: [], brain: null };
  const clip = { name: "open", duration: 2, loop: false, times: new Float32Array([0, 2]), tracks: [{ node: 1, property: "position" as const, values: new Float32Array([0, 0, 0, -4, 0, 0]) }] };
  const cinematic: CinematicData = {
    rig,
    clips: [clip],
    components: [],
    directors: [
      {
        node: 0,
        wrap: 2,
        playOnAwake: false,
        timeline: {
          name: "door",
          duration: 2,
          tracks: [{ kind: "animation", script: "", name: "door", muted: false, node: 1, clips: [{ name: "open", start: 0, duration: 2, clipIn: 0, timeScale: 1, mixIn: 0, mixInCurve: [], mixOut: 0, mixOutCurve: [], pre: 0, preTime: 0, post: 0, postTime: 0, clip: 0 }], markers: [] }],
        },
      },
    ],
  };
  // the sequence's parent 10 units along Unity's z
  const parent = Float64Array.from(new THREE.Matrix4().makeTranslation(0, 0, 10).toArray());
  const seq = new SceneSequence({ cinematic, parent, models: [{ data: d, node: 1 }] }, new UnityEnv());
  const unitRoot = seq.object3d.children[0]!.children[0]!;
  const root = unitRoot.getObjectByName("n0") ?? unitRoot;
  const at = () => root.getWorldPosition(new THREE.Vector3());
  seq.object3d.updateMatrixWorld(true);
  expect(at().toArray()).toEqual([0, 0, 10]);
  let ended = 0;
  seq.play(() => ended++);
  seq.update(1);
  seq.object3d.updateMatrixWorld(true);
  // halfway: Unity x 2 (the clip is in client space, x mirrored), client x -2
  expect(at().x).toBeCloseTo(-2);
  expect(at().z).toBeCloseTo(10);
  seq.update(5);
  seq.update(1);
  expect(ended).toBe(1);
  seq.dispose();
});
