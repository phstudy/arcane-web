// Synthetic Shader objects for tests: GLSL ES programs in an LZ4 blob as the shader compiler stores them, as read
// values (shaderObject) and with a type tree for synthetic bundles (SHADER_TYPE).
import { writeBlobProgram } from "../../src/unity/shader";
import { T, type NodeSpec } from "./make-bundle";

/** an LZ4 block holding `data` as one literal run */
function lz4Literal(data: Uint8Array): Uint8Array {
  const out: number[] = [];
  const n = data.length;
  out.push(Math.min(n, 15) << 4);
  if (n >= 15) {
    let rest = n - 15;
    while (rest >= 255) {
      out.push(255);
      rest -= 255;
    }
    out.push(rest);
  }
  out.push(...data);
  return new Uint8Array(out);
}

/** a GLSL ES 3 program text as the shader compiler writes it (vertex and fragment parts), tagged by `tag` */
export const PROGRAM = (tag: string): string => `#ifdef VERTEX
#version 300 es

#define HLSLCC_ENABLE_UNIFORM_BUFFERS 1
#if HLSLCC_ENABLE_UNIFORM_BUFFERS
#define UNITY_UNIFORM
#else
#define UNITY_UNIFORM uniform
#endif
#define UNITY_SUPPORTS_UNIFORM_LOCATION 1
#if UNITY_SUPPORTS_UNIFORM_LOCATION
#define UNITY_LOCATION(x) layout(location = x)
#else
#define UNITY_LOCATION(x)
#endif
uniform 	vec4 hlslcc_mtx4x4unity_MatrixVP[4];
#if HLSLCC_ENABLE_UNIFORM_BUFFERS
UNITY_BINDING(0) uniform UnityPerDraw {
#endif
	UNITY_UNIFORM vec4 hlslcc_mtx4x4unity_ObjectToWorld[4];
#if HLSLCC_ENABLE_UNIFORM_BUFFERS
};
#endif
in highp vec4 in_POSITION0;
in highp vec2 in_TEXCOORD0;
out highp vec2 vs_TEXCOORD0;
vec4 u_xlat0;
vec4 u_xlat1;
void main()
{
    vs_TEXCOORD0.xy = in_TEXCOORD0.xy;
    u_xlat0 = in_POSITION0.yyyy * hlslcc_mtx4x4unity_ObjectToWorld[1];
    u_xlat0 = hlslcc_mtx4x4unity_ObjectToWorld[0] * in_POSITION0.xxxx + u_xlat0;
    u_xlat0 = hlslcc_mtx4x4unity_ObjectToWorld[2] * in_POSITION0.zzzz + u_xlat0;
    u_xlat0 = u_xlat0 + hlslcc_mtx4x4unity_ObjectToWorld[3];
    u_xlat1 = u_xlat0.yyyy * hlslcc_mtx4x4unity_MatrixVP[1];
    u_xlat1 = hlslcc_mtx4x4unity_MatrixVP[0] * u_xlat0.xxxx + u_xlat1;
    u_xlat1 = hlslcc_mtx4x4unity_MatrixVP[2] * u_xlat0.zzzz + u_xlat1;
    gl_Position = hlslcc_mtx4x4unity_MatrixVP[3] * u_xlat0.wwww + u_xlat1;
    return;
}

#endif
#ifdef FRAGMENT
#version 300 es

precision highp float;
#define UNITY_SUPPORTS_UNIFORM_LOCATION 1
#if UNITY_SUPPORTS_UNIFORM_LOCATION
#define UNITY_LOCATION(x) layout(location = x)
#else
#define UNITY_LOCATION(x)
#endif
uniform 	mediump vec4 _Color;
UNITY_LOCATION(0) uniform mediump sampler2D _MainTex;
in highp vec2 vs_TEXCOORD0;
layout(location = 0) out mediump vec4 SV_Target0;
void main() { SV_Target0 = texture(_MainTex, vs_TEXCOORD0.xy) * _Color; // ${tag}
}

#endif
`;

/**
 * A Shader object's fields as read: one sub shader (queue Transparent+1) with one forward pass whose programs are
 * `programs` (keyword sets), blending and culling from material properties.
 */
export function shaderObject(name = "Test/Shader", programs: readonly (readonly string[])[] = [[], ["FOG_LINEAR"], ["FOG_LINEAR", "_EMISSION"]]) {
  const progs = programs.map((k) => writeBlobProgram(k, PROGRAM(k.length ? k.map((x) => x.toLowerCase().replace(/^_/, "").replace(/_linear$/, "")).join("+") : "plain")));
  const header = 4 + progs.length * 12;
  const total = header + progs.reduce((a, p) => a + p.length, 0);
  const blob = new Uint8Array(total);
  const dv = new DataView(blob.buffer);
  dv.setInt32(0, progs.length, true);
  let at = header;
  progs.forEach((p, i) => {
    dv.setInt32(4 + i * 12, at, true);
    dv.setInt32(8 + i * 12, p.length, true);
    dv.setInt32(12 + i * 12, 0, true);
    blob.set(p, at);
    at += p.length;
  });
  const compressed = lz4Literal(blob);
  const v = (val: number, name = "<noninit>") => ({ val, name });
  return {
    m_ParsedForm: {
      m_Name: name,
      m_PropInfo: { m_Props: [{ m_Name: "_MainTex", m_Type: 4, "m_DefValue[0]": 0, m_DefTexture: { m_DefaultName: "white", m_TexDim: 2 } }] },
      m_SubShaders: [
        {
          m_Tags: { tags: [["Queue", "Transparent+1"]] },
          m_Passes: [
            {
              m_Type: 0,
              m_State: { m_Name: "Main", m_Tags: { tags: [["LIGHTMODE", "UniversalForward"]] }, rtBlend0: { srcBlend: v(5, "_SrcBlend"), destBlend: v(10) }, zWrite: v(0), zTest: v(4), culling: v(2, "_Cull") },
              progVertex: { m_SubPrograms: progs.map((_, i) => ({ m_BlobIndex: i })) },
            },
          ],
        },
      ],
    },
    platforms: [9],
    offsets: [[0]],
    compressedLengths: [[compressed.length]],
    decompressedLengths: [[blob.length]],
    compressedBlob: compressed,
  };
}


const state = (name: string) => T.struct("SerializedShaderFloatValue", name, [T.float("val"), T.string("name")]);
const tags = (name: string) => T.struct("SerializedTagMap", name, [T.map("tags", T.string("first"), T.string("second"))]);

/** the Shader type tree for the fields shaderObject fills */
export const SHADER_TYPE: NodeSpec = T.struct("Shader", "Base", [
  T.struct("SerializedShader", "m_ParsedForm", [
    T.struct("SerializedProperties", "m_PropInfo", [
      T.vector("m_Props", T.struct("SerializedProperty", "data", [T.string("m_Name"), T.int("m_Type"), T.float("m_DefValue[0]"), T.struct("SerializedTextureProperty", "m_DefTexture", [T.string("m_DefaultName"), T.int("m_TexDim")])])),
    ]),
    T.vector(
      "m_SubShaders",
      T.struct("SerializedSubShader", "data", [
        T.vector(
          "m_Passes",
          T.struct("SerializedPass", "data", [
            T.int("m_Type"),
            T.struct("SerializedShaderState", "m_State", [
              T.string("m_Name"),
              T.struct("SerializedShaderRTBlendState", "rtBlend0", [state("srcBlend"), state("destBlend")]),
              state("zTest"),
              state("zWrite"),
              state("culling"),
              tags("m_Tags"),
            ]),
            T.struct("SerializedProgram", "progVertex", [T.vector("m_SubPrograms", T.struct("SerializedSubProgram", "data", [T.u32("m_BlobIndex")]))]),
          ]),
        ),
        tags("m_Tags"),
      ]),
    ),
    T.string("m_Name"),
  ]),
  T.vector("platforms", T.u32("data")),
  T.vector("offsets", T.vector("data", T.u32("data"))),
  T.vector("compressedLengths", T.vector("data", T.u32("data"))),
  T.vector("decompressedLengths", T.vector("data", T.u32("data"))),
  T.vector("compressedBlob", T.u8("data")),
]);
