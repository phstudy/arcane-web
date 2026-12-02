// The original's shader programs: a Shader object's passes, state and programs per keyword set (src/unity/shader.ts),
// and their text made ready for WebGL 2 (src/three/unity-material.ts). Synthetic shader objects only.
import { describe, expect, test } from "vitest";
import * as THREE from "three";
import { declaredUniforms, lightConstants, pickVariant, SCRIM_CLEAR, SCRIM_DIM, splitProgram, stateOf, UnityEnv } from "../../src/three/unity-material";
import { parseQueue, parseShader } from "../../src/unity/shader";
import { shaderObject } from "../support/make-shader";

describe("original shader programs", () => {
  test("a pass's state, tags and programs per keyword set; only the kept sets", () => {
    const s = parseShader(shaderObject(), (x) => x !== "_EMISSION")!;
    expect(s.name).toBe("Test/Shader");
    expect(s.queue).toBe(3001);
    expect(s.glsl).toBe(300);
    const pass = s.passes[0]!;
    expect(pass.lightMode).toBe("UniversalForward");
    expect(pass.variants.map((x) => x.keywords)).toEqual([[], ["FOG_LINEAR"]]);
    expect(stateOf(pass.state.cull, { _Cull: 0 })).toBe(0);
    expect(stateOf(pass.state.srcBlend, {})).toBe(5);
    expect(stateOf(pass.state.zWrite, { _ZWrite: 1 })).toBe(0);
    expect(s.props[0]).toMatchObject({ name: "_MainTex", texture: "white" });
  });

  test("the variant for the enabled keywords: the most keywords, all enabled", () => {
    const s = parseShader(shaderObject(), () => true)!;
    const pass = s.passes[0]!;
    expect(s.codes[pickVariant(pass, new Set(["FOG_LINEAR", "OTHER"]))!.code]).toContain("// fog");
    expect(s.codes[pickVariant(pass, new Set(["FOG_LINEAR", "_EMISSION"]))!.code]).toContain("// fog+emission");
    expect(s.codes[pickVariant(pass, new Set())!.code]).toContain("// plain");
  });

  test("program text for WebGL 2: parts split, plain uniforms, no uniform locations, v-flipping lookups", () => {
    const s = parseShader(shaderObject(), () => false)!;
    const { vertex, fragment } = splitProgram(s.codes[0]!);
    expect(vertex).not.toMatch(/#version|#ifdef VERTEX|FRAGMENT/);
    expect(vertex).toContain("#define HLSLCC_ENABLE_UNIFORM_BUFFERS 0");
    expect(fragment).toContain("#define UNITY_SUPPORTS_UNIFORM_LOCATION 0");
    expect(fragment).toMatch(/vec4 u_texture\(sampler2D s, vec2 c\) \{ return texture\(s, vec2\(c\.x, 1\.0 - c\.y\)\); \}/);
    expect(fragment).toContain("SV_Target0 = u_texture(_MainTex, vs_TEXCOORD0.xy)");
    // the bias overloads only where the language allows them
    expect(vertex).not.toContain("float b)");
    expect([...declaredUniforms(vertex).entries()]).toEqual([
      ["hlslcc_mtx4x4unity_MatrixVP", ["vec4", 4]],
      ["hlslcc_mtx4x4unity_ObjectToWorld", ["vec4", 4]],
    ]);
    expect(declaredUniforms(fragment).get("_MainTex")).toEqual(["sampler2D", 0]);
  });

  test("varyings lose their locations (GLSL ES 3.00 takes them on vertex inputs and fragment outputs only)", () => {
    const code = "#ifdef VERTEX\n#version 300 es\nlayout(location = 0) in highp vec4 in_POSITION0;\nlayout(location = 0) out highp vec2 vs_TEXCOORD0;\nvoid main() {}\n#endif\n#ifdef FRAGMENT\n#version 300 es\nlayout(location = 0) in highp vec2 vs_TEXCOORD0;\nlayout(location = 0) out mediump vec4 SV_Target0;\nvoid main() {}\n#endif\n";
    const { vertex, fragment } = splitProgram(code);
    expect(vertex).toContain("layout(location = 0) in highp vec4 in_POSITION0;");
    expect(vertex).toMatch(/(^|\n)out highp vec2 vs_TEXCOORD0;/);
    expect(fragment).toMatch(/(^|\n)in highp vec2 vs_TEXCOORD0;/);
    expect(fragment).toContain("layout(location = 0) out mediump vec4 SV_Target0;");
  });

  test("a texture drawn by a camera (rows bottom first) is sampled without the flip", () => {
    const s = parseShader(shaderObject(), () => false)!;
    const { fragment } = splitProgram(s.codes[0]!, { bottomUp: new Set(["_MainTex"]) });
    expect(fragment).toContain("SV_Target0 = texture(_MainTex, vs_TEXCOORD0.xy)");
    expect(fragment).not.toContain("u_texture");
  });

  test("a skinned mesh: the program reads the skinned position, run first in main", () => {
    const s = parseShader(shaderObject(), () => false)!;
    const { vertex } = splitProgram(s.codes[0]!, { skinned: true });
    expect(vertex).toContain("in highp vec4 in_POSITION0;");
    expect(vertex).toContain("highp vec4 s_POSITION0;");
    expect(vertex).toMatch(/void main\(\)\s*\{\n {2}u_skin\(\);/);
    expect(vertex).toContain("u_xlat0 = s_POSITION0.yyyy * hlslcc_mtx4x4unity_ObjectToWorld[1];");
    expect(vertex).not.toMatch(/[^.]in_POSITION0\.yyyy/);
    expect(vertex).toContain("s_POSITION0 = vec4((m * vec4(in_POSITION0.xyz, 1.0)).xyz, in_POSITION0.w);");
  });

  test("URP's light constants: direction or position, range fade, spot cone", () => {
    const [pos, color, atten, spot] = [new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4()];
    const base = { color: [2, 1, 0.5] as const, position: [1, 2, 3] as const, forward: [0, 0, 1] as const, range: 10, spotAngle: 60, innerSpotAngle: 30, cullingMask: -1 };
    lightConstants({ ...base, type: 1 }, pos, color, atten, spot);
    expect(pos.toArray()).toEqual([-0, -0, -1, 0]);
    expect(atten.toArray()).toEqual([0, 1, 0, 1]);
    lightConstants({ ...base, type: 2 }, pos, color, atten, spot);
    expect(pos.toArray()).toEqual([1, 2, 3, 1]);
    // full light to 8 (80 % of the range), none at 10: x·d² + y
    expect(64 * atten.x + atten.y).toBeCloseTo(1);
    expect(100 * atten.x + atten.y).toBeCloseTo(0);
    lightConstants({ ...base, type: 0 }, pos, color, atten, spot);
    expect(spot.toArray()).toEqual([-0, -0, -1, 0]);
    expect(Math.cos(Math.PI / 6) * atten.z + atten.w).toBeCloseTo(0); // the outer edge
    expect(Math.cos(Math.PI / 12) * atten.z + atten.w).toBeCloseTo(1); // the inner edge
  });

  test("the main light: RenderSettings' sun, else the brightest directional light; the others are additional", () => {
    const light = (type: number, c: number, extra: object = {}) => ({ type, color: [c, c, c] as const, position: [0, 0, 0] as const, forward: [0, -1, 0] as const, range: 5, spotAngle: 30, innerSpotAngle: null, cullingMask: -1, ...extra });
    const env = new UnityEnv();
    env.setLights([light(2, 5), light(1, 1), light(1, 2)]);
    expect(env.mainLightColor.x).toBe(2);
    expect(env.mainLightPosition.toArray()).toEqual([-0, 1, -0, 0]);
    expect(env.additional.map((l) => l.color[0])).toEqual([5, 1]);
    env.setLights([light(1, 1, { sun: true }), light(1, 2)]);
    expect(env.mainLightColor.x).toBe(1);
  });

  test("ambient: a flat colour as the constant band (linear), a baked probe swizzled as the engine does", () => {
    const env = new UnityEnv();
    env.setFlatAmbient([1, 0.5, 0], 1);
    expect(env.sh[0]!.w).toBeCloseTo(1);
    expect(env.sh[1]!.w).toBeCloseTo(0.214, 3);
    expect(env.glossyEnvironment.y).toBeCloseTo(0.5, 3);
    const sh = Array.from({ length: 27 }, (_, i) => i);
    env.setProbe(sh, 1);
    expect(env.sh[0]!.toArray()).toEqual([3, 1, 2, 0 - 6]);
    expect(env.sh[4]!.toArray()).toEqual([13, 14, 45, 16]);
    expect(env.sh[6]!.toArray()).toEqual([8, 17, 26, 1]);
  });

  test("a sub shader without programs (one the platform does not run) is skipped for the next", () => {
    const obj = shaderObject();
    const pf = obj.m_ParsedForm as { m_SubShaders: { m_Passes: { progVertex: { m_SubPrograms: unknown[] } }[] }[] };
    const empty = structuredClone(pf.m_SubShaders[0]!);
    empty.m_Passes[0]!.progVertex.m_SubPrograms = [];
    pf.m_SubShaders.unshift(empty);
    const s = parseShader(obj, () => true)!;
    expect(s.passes[0]!.variants.length).toBe(3);
  });

  test("a shader built only with a keyword the material lacks: its closest programs are kept and drawn", () => {
    // every program has _EMISSION; the material and the pipeline allow FOG_LINEAR only
    const s = parseShader(shaderObject("Test/Emissive", [["_EMISSION"], ["FOG_LINEAR", "_EMISSION"], ["FOG_LINEAR", "_EMISSION", "_OTHER"]]), (x) => x === "FOG_LINEAR")!;
    const pass = s.passes[0]!;
    expect(pass.variants.map((v) => v.keywords)).toEqual([["_EMISSION"], ["FOG_LINEAR", "_EMISSION"]]);
    expect(pickVariant(pass, new Set(["FOG_LINEAR"]))!.keywords).toEqual(["FOG_LINEAR", "_EMISSION"]);
    expect(pickVariant(pass, new Set())!.keywords).toEqual(["_EMISSION"]);
  });

  test("a sub shader of GLES 3.1 programs (a higher target) is skipped for the fallback WebGL 2 runs; GLES 3.1 variants are dropped", () => {
    const obj = shaderObject();
    const pf = obj.m_ParsedForm as { m_SubShaders: { m_Passes: { progVertex: { m_SubPrograms: { m_BlobIndex: number; m_GpuProgramType?: number }[] } }[] }[] };
    const high = structuredClone(pf.m_SubShaders[0]!);
    for (const sp of high.m_Passes[0]!.progVertex.m_SubPrograms) sp.m_GpuProgramType = 3;
    pf.m_SubShaders.unshift(high);
    const fallback = pf.m_SubShaders[1]!.m_Passes[0]!.progVertex.m_SubPrograms;
    fallback.forEach((sp, i) => (sp.m_GpuProgramType = i === 2 ? 3 : 4));
    const s = parseShader(obj, () => true)!;
    expect(s.passes[0]!.variants.map((v) => v.keywords)).toEqual([[], ["FOG_LINEAR"]]);
  });

  test("the scrim colour: white (no dimming) until the game dims the scene, then white again", () => {
    const env = new UnityEnv();
    const scrim = env.globals.get("_ScrimColor")!.value as THREE.Vector4;
    expect(scrim.toArray()).toEqual(SCRIM_CLEAR);
    env.setScrimColor(SCRIM_DIM);
    expect(scrim.toArray()).toEqual([0, 0, 0, expect.closeTo(0.7333, 4)]);
    env.setScrimColor(SCRIM_CLEAR);
    expect(scrim.w).toBe(1);
  });

  test("queue tags", () => {
    expect(parseQueue("Geometry")).toBe(2000);
    expect(parseQueue("AlphaTest+1")).toBe(2451);
    expect(parseQueue("Transparent - 10")).toBe(2990);
    expect(parseQueue("2600")).toBe(2600);
    expect(parseQueue("Odd")).toBeNull();
  });
});
