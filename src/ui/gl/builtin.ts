// The canvas's default material: the engine's built-in "UI/Default" shader, which a graphic without a material of its
// own draws with. It ships with the engine, not in the content set, so it is given here as the engine's shader
// compiler would give it for GLES 3 (one text with its vertex and fragment parts, plain uniforms, Unity's names),
// written from Unity's built-in shader source of the same engine version (MIT licence): the vertex colour times the
// tint, times the texture plus _TextureSampleAdd (white for an alpha-only font texture), the RectMask2D clip rect with
// its soft edge, the Mask's alpha clip, the colour premultiplied; blend One / OneMinusSrcAlpha, the stencil and colour
// mask from the material's properties (a Mask sets them).
import type { ShaderPass, ShaderProp, StateValue, UnityShader } from "../../unity/shader";

const VERTEX = /* glsl */ `#ifdef VERTEX
#version 300 es
uniform vec4 _ScreenParams;
uniform vec4 hlslcc_mtx4x4unity_ObjectToWorld[4];
uniform vec4 hlslcc_mtx4x4glstate_matrix_projection[4];
uniform vec4 hlslcc_mtx4x4unity_MatrixVP[4];
uniform mediump vec4 _Color;
uniform vec4 _ClipRect;
uniform vec4 _MainTex_ST;
uniform float _UIMaskSoftnessX;
uniform float _UIMaskSoftnessY;
in highp vec4 in_POSITION0;
in mediump vec4 in_COLOR0;
in highp vec2 in_TEXCOORD0;
out mediump vec4 vs_COLOR0;
out highp vec2 vs_TEXCOORD0;
out highp vec4 vs_TEXCOORD1;
out highp vec4 vs_TEXCOORD2;
void main()
{
    vec4 world = hlslcc_mtx4x4unity_ObjectToWorld[0] * in_POSITION0.x + hlslcc_mtx4x4unity_ObjectToWorld[1] * in_POSITION0.y + hlslcc_mtx4x4unity_ObjectToWorld[2] * in_POSITION0.z + hlslcc_mtx4x4unity_ObjectToWorld[3];
    vec4 clip = hlslcc_mtx4x4unity_MatrixVP[0] * world.x + hlslcc_mtx4x4unity_MatrixVP[1] * world.y + hlslcc_mtx4x4unity_MatrixVP[2] * world.z + hlslcc_mtx4x4unity_MatrixVP[3] * world.w;
    gl_Position = clip;
    vec2 pixelSize = vec2(clip.w) / abs(hlslcc_mtx4x4glstate_matrix_projection[0].xy * _ScreenParams.x + hlslcc_mtx4x4glstate_matrix_projection[1].xy * _ScreenParams.y);
    vec4 clamped = clamp(_ClipRect, vec4(-2e10), vec4(2e10));
    vs_TEXCOORD2 = vec4(in_POSITION0.xy * 2.0 - clamped.xy - clamped.zw, 0.25 / (0.25 * vec2(_UIMaskSoftnessX, _UIMaskSoftnessY) + abs(pixelSize)));
    vs_TEXCOORD0 = in_TEXCOORD0 * _MainTex_ST.xy + _MainTex_ST.zw;
    vs_COLOR0 = in_COLOR0 * _Color;
    vs_TEXCOORD1 = in_POSITION0;
}
#endif
`;

const FRAGMENT = /* glsl */ `#ifdef FRAGMENT
#version 300 es
precision highp float;
precision highp int;
uniform mediump vec4 _TextureSampleAdd;
uniform vec4 _ClipRect;
uniform mediump sampler2D _MainTex;
in mediump vec4 vs_COLOR0;
in highp vec2 vs_TEXCOORD0;
in highp vec4 vs_TEXCOORD2;
layout(location = 0) out mediump vec4 SV_Target0;
void main()
{
    mediump vec4 color = vs_COLOR0 * (texture(_MainTex, vs_TEXCOORD0) + _TextureSampleAdd);
#ifdef UNITY_UI_CLIP_RECT
    mediump vec2 m = clamp((_ClipRect.zw - _ClipRect.xy - abs(vs_TEXCOORD2.xy)) * vs_TEXCOORD2.zw, 0.0, 1.0);
    color.a *= m.x * m.y;
#endif
#ifdef UNITY_UI_ALPHACLIP
    if (color.a - 0.001 < 0.0) discard;
#endif
    color.rgb *= color.a;
    SV_Target0 = color;
}
#endif
`;

const KEYWORD_SETS: string[][] = [[], ["UNITY_UI_CLIP_RECT"], ["UNITY_UI_ALPHACLIP"], ["UNITY_UI_CLIP_RECT", "UNITY_UI_ALPHACLIP"]];

/** a program text for a keyword set: the keywords defined at the top of both parts */
const programText = (keywords: readonly string[]): string => {
  const defines = keywords.map((k) => `#define ${k} 1\n`).join("");
  const withDefines = (part: string) => part.replace(/(#version 300 es\n)/, `$1${defines}`);
  return withDefines(VERTEX) + withDefines(FRAGMENT);
};

const fixed = (value: number): StateValue => ({ value, prop: null });
const named = (prop: string, value: number): StateValue => ({ value, prop });

const prop = (name: string, type: number, value: [number, number, number, number], texture = ""): ShaderProp => ({ name, type, value, texture, dimension: 2 });

const pass: ShaderPass = {
  name: "Default",
  lightMode: "",
  state: {
    srcBlend: fixed(1),
    dstBlend: fixed(10),
    srcBlendAlpha: fixed(1),
    dstBlendAlpha: fixed(10),
    blendOp: fixed(0),
    colorMask: named("_ColorMask", 15),
    zTest: fixed(8),
    zWrite: fixed(0),
    cull: fixed(0),
    offsetFactor: fixed(0),
    offsetUnits: fixed(0),
    stencil: { ref: named("_Stencil", 0), readMask: named("_StencilReadMask", 255), writeMask: named("_StencilWriteMask", 255), comp: named("_StencilComp", 8), pass: named("_StencilOp", 0), fail: fixed(0), zFail: fixed(0) },
  },
  variants: KEYWORD_SETS.map((keywords, code) => ({ keywords, code })),
};

/** the engine's built-in UI/Default shader */
export const UI_DEFAULT: UnityShader = {
  name: "UI/Default",
  props: [
    prop("_MainTex", 4, [0, 0, 0, 0], "white"),
    prop("_Color", 0, [1, 1, 1, 1]),
    prop("_StencilComp", 2, [8, 0, 0, 0]),
    prop("_Stencil", 2, [0, 0, 0, 0]),
    prop("_StencilOp", 2, [0, 0, 0, 0]),
    prop("_StencilWriteMask", 2, [255, 0, 0, 0]),
    prop("_StencilReadMask", 2, [255, 0, 0, 0]),
    prop("_ColorMask", 2, [15, 0, 0, 0]),
    prop("_UseUIAlphaClip", 2, [0, 0, 0, 0]),
  ],
  queue: 3000,
  passes: [pass],
  codes: KEYWORD_SETS.map(programText),
  glsl: 300,
};
