// The engine's built-in meshes a scene names: the Quad and the Plane made here, the others (Cube, Sphere, …) kept as a
// reference that each answer resolves against the app package (empty without it).
import { describe, expect, test } from "vitest";
import { builtinMesh, resolveBuiltinMeshes, type BuiltinMeshRef } from "../../src/content/builtin-meshes";

describe("built-in meshes", () => {
  test("a Cube waits for the app package; resolved, it takes the mesh read there; without it, it stays empty", async () => {
    const cube = builtinMesh("cube");
    expect(cube.positions.length).toBe(0);
    expect(cube.builtinMesh).toEqual({ file: "unity default resources", pathId: "10202" });
    expect(builtinMesh("quad").builtinMesh).toBeUndefined();
    const answer = { name: "scene", geometries: [builtinMesh("quad"), cube] };
    const asked: BuiltinMeshRef[] = [];
    const mesh = { positions: new Float32Array(72), normals: undefined, uv: undefined, uv2: undefined, colors: undefined, indices: new Uint16Array(36), groups: [{ start: 0, count: 36 }] };
    const got = await resolveBuiltinMeshes(answer, async (ref) => (asked.push(ref), mesh));
    expect(asked).toEqual([cube.builtinMesh]);
    expect(got.geometries[1]).toEqual(mesh);
    expect(got.geometries[0]).toBe(answer.geometries[0]);
    // the answer itself is left as it is
    expect(answer.geometries[1]).toBe(cube);
    const none = await resolveBuiltinMeshes(answer, null);
    expect(none.geometries[1]!.positions.length).toBe(0);
    expect("builtinMesh" in none.geometries[1]!).toBe(false);
    // a mesh the app package does not have stays empty
    const missing = await resolveBuiltinMeshes(answer, async () => null);
    expect(missing.geometries[1]!.indices.length).toBe(0);
  });
});
