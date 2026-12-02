// A scene's own cameras filming its render textures (src/three/scene-films.ts): which layers the screen's camera and
// each filming camera draw, the filming order, and the built-in meshes the scenes draw (src/content/builtin-meshes.ts).
import { describe, expect, test } from "vitest";
import * as THREE from "three";
import type { ArenaViewCamera } from "../../src/content/arena";
import { builtinMesh } from "../../src/content/builtin-meshes";
import { films, renderTarget, SceneFilms } from "../../src/three/scene-films";

const cam = (name: string, extra: Partial<ArenaViewCamera>): ArenaViewCamera => ({ name, node: name, depth: 0, position: [0, 7, 1], quaternion: [0, 0, 0, 1], fov: 60, near: 0.3, far: 50, orthographicSize: 7.6, clearColor: [0, 0, 0, 0], ...extra });

describe("scene films", () => {
  test("a layer is filmed when its bit is in the mask; an object without a layer is on the default layer", () => {
    expect(films(256, 8)).toBe(true);
    expect(films(256, 0)).toBe(false);
    expect(films(256, undefined)).toBe(false);
    expect(films(0xffffffff, 31)).toBe(true);
  });

  test("a scene without a camera filming a texture has none; the screen draws its main camera's layers", () => {
    const target = renderTarget({ name: "Mask", width: 1024, height: 1024, wrapU: "clamp", wrapV: "repeat" });
    expect(target.texture.wrapS).toBe(THREE.ClampToEdgeWrapping);
    expect(target.texture.wrapT).toBe(THREE.RepeatWrapping);
    expect(SceneFilms.of({ cameras: [cam("Main Camera", { cullingMask: 3639 })] }, [target])).toBeNull();
    const f = SceneFilms.of({ cameras: [cam("Main Camera", { cullingMask: 3639, orthographicSize: null }), cam("Mask Camera", { cullingMask: 256, target: 0 })], renderTargets: [] }, [target])!;
    expect(f.viewMask).toBe(3639);
    // the screen's camera hides the mask camera's layer (8) and shows the default one
    const scene = new THREE.Scene();
    const disc = new THREE.Mesh();
    disc.userData.layer = 8;
    const tile = new THREE.Mesh();
    const group = new THREE.Group();
    group.add(disc, tile);
    scene.add(group);
    f.cull(scene, f.viewMask);
    expect([disc.visible, tile.visible, group.visible]).toEqual([false, true, true]);
    f.uncull();
    expect(disc.visible).toBe(true);
    f.cull(scene, 256);
    expect([disc.visible, tile.visible]).toEqual([true, false]);
    f.uncull();
  });
});

describe("a physical filming camera", () => {
  test("films what its sensor's gate fit shows on its target's shape (a horizontal fit keeps the sensor's width)", () => {
    const target = renderTarget({ name: "Titan", width: 500, height: 650, wrapU: "clamp", wrapV: "clamp" });
    // 36 x 24 mm sensor, 80 mm lens: 25.36° across; on a 500 x 650 target that is 32.6° up (its plain field of view says 17.06°)
    const lens = { fov: (2 * Math.atan(12 / 80) * 180) / Math.PI, physical: { aspect: 1.5, gate: "horizontal" as const, shift: [0, 0] as [number, number] } };
    const f = SceneFilms.of({ cameras: [cam("Titan Camera", { fov: 17.06, orthographicSize: null, target: 0, lens })] }, [target])!;
    const c = f.cameras[0] as THREE.PerspectiveCamera;
    expect(c.fov).toBeCloseTo((2 * Math.atan(Math.tan(Math.atan(18 / 80)) / (500 / 650)) * 180) / Math.PI, 3);
    expect(c.fov).toBeCloseTo(32.6, 1);
    // a plain camera keeps its field of view
    expect((SceneFilms.of({ cameras: [cam("Plain", { fov: 17.06, orthographicSize: null, target: 0 })] }, [target])!.cameras[0] as THREE.PerspectiveCamera).fov).toBeCloseTo(17.06);
  });
});

describe("built-in meshes", () => {
  test("the plane: 10 × 10 facing up, 11 × 11 vertices, 200 triangles wound to face up, uv across it", () => {
    const p = builtinMesh("plane");
    expect(p.positions.length / 3).toBe(121);
    expect(p.indices.length / 3).toBe(200);
    const xs = Array.from({ length: 121 }, (_, i) => p.positions[i * 3]!);
    const zs = Array.from({ length: 121 }, (_, i) => p.positions[i * 3 + 2]!);
    expect([Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)]).toEqual([-5, 5, -5, 5]);
    for (let i = 0; i < 121; i++) expect([p.positions[i * 3 + 1], p.normals![i * 3 + 1]]).toEqual([0, 1]);
    // every triangle's winding gives the same face (the decoded meshes' winding)
    const v = (i: number) => new THREE.Vector3(p.positions[i * 3]!, p.positions[i * 3 + 1]!, p.positions[i * 3 + 2]!);
    const ys = new Set<number>();
    for (let t = 0; t < 200; t++) {
      const [a, b, c] = [v(p.indices[t * 3]!), v(p.indices[t * 3 + 1]!), v(p.indices[t * 3 + 2]!)];
      ys.add(Math.sign(new THREE.Vector3().crossVectors(b.sub(a), c.sub(a)).y));
    }
    expect(ys.size).toBe(1);
    const q = builtinMesh("quad");
    const qa = new THREE.Vector3(...q.positions.slice(0, 3));
    const qn = new THREE.Vector3().crossVectors(new THREE.Vector3(...q.positions.slice(3, 6)).sub(qa), new THREE.Vector3(...q.positions.slice(9, 12)).sub(qa));
    const pa = v(p.indices[0]!);
    const pn = new THREE.Vector3().crossVectors(v(p.indices[1]!).sub(pa), v(p.indices[2]!).sub(pa));
    // the quad faces -z with its normal; the plane faces +y with its: both wound the same way about their normals
    expect(Math.sign(qn.z)).toBe(Math.sign(q.normals![2]!) * Math.sign(pn.y));
    expect([p.uv![0], p.uv![1], p.uv![240], p.uv![241]]).toEqual([0, 1, 1, 0]);
  });
});
