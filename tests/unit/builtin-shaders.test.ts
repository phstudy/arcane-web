// Content materials naming one of the app's built-in shaders: the reference is kept, and each answer resolves it from
// the app package (a 3D material's shader appended to its record's shaders, a UI material's set), or, without it, a
// 3D material is left undrawn (null) and a UI material keeps no shader; the value given is not changed.
import { describe, expect, test } from "vitest";
import { builtinShaderRef, resolveBuiltinShaders, type BuiltinShaderRef } from "../../src/content/builtin-shaders";
import type { SerializedFile } from "../../src/unity/serialized";
import type { UnityShader } from "../../src/unity/shader";

const ref: BuiltinShaderRef = { file: "unity_builtin_extra", pathId: "10753" };
const shader = (name: string) => ({ name, passes: [] }) as unknown as UnityShader;

describe("built-in shaders", () => {
  test("a material's shader in the built-in files is a reference", () => {
    const sf = { externals: ["archive:/CAB-x/CAB-x", "Resources/unity_builtin_extra", "library/unity default resources"] } as unknown as SerializedFile;
    expect(builtinShaderRef(sf, { fileId: 2, pathId: 10753n })).toEqual(ref);
    expect(builtinShaderRef(sf, { fileId: 3, pathId: 10101n })).toEqual({ file: "unity default resources", pathId: "10101" });
    expect(builtinShaderRef(sf, { fileId: 1, pathId: 5n })).toBeNull();
    expect(builtinShaderRef(sf, { fileId: 0, pathId: 5n })).toBeNull();
  });

  test("resolved per answer from the app package, or left undrawn without it", async () => {
    const record = {
      shaders: [shader("own")],
      materials: [
        { name: "a", unity: { shader: 0, keywords: [] } },
        { name: "b", unity: { shader: -1, keywords: ["K"], builtinShader: ref } },
      ],
    };
    const asked: string[] = [];
    const got = await resolveBuiltinShaders(
      record,
      async (r, allowed) => (asked.push(`${r.file}:${r.pathId} ${allowed("K")} ${allowed("FOG_LINEAR")} ${allowed("X")}`), shader("Sprites/Default")),
      ["FOG_LINEAR"],
      [],
    );
    expect(asked).toEqual(["unity_builtin_extra:10753 true true false"]);
    expect(got.shaders.map((s) => (s as unknown as { name: string }).name)).toEqual(["own", "Sprites/Default"]);
    expect(got.materials[1]!.unity).toEqual({ shader: 1, keywords: ["K"] });
    expect(record.shaders.length).toBe(1); // the value given is left as it is
    expect(record.materials[1]!.unity.shader).toBe(-1);
    const none = await resolveBuiltinShaders(record, null, [], []);
    expect(none.materials[1]!.unity).toBeNull();
    const ui = await resolveBuiltinShaders({ name: "m", shader: null, keywords: [], builtinShader: ref }, async () => shader("Sprites/Default"), [], ["UNITY_UI_CLIP_RECT"]);
    expect(ui).toEqual({ name: "m", shader: shader("Sprites/Default"), keywords: [] });
    expect(await resolveBuiltinShaders(record.materials[0], null, [], [])).toBe(record.materials[0]); // nothing to resolve: the same value
  });
});
