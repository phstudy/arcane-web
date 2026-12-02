// Synthetic unit bundles: a prefab with a skinned body and a rigid prop, an Animator with either an optimized Avatar
// skeleton or a transform hierarchy, a clip with all three curve kinds, toon materials, a texture. Only the fields the
// unit reader uses, with hand-written typetrees (make-bundle.ts).
import { pathHash } from "../../src/unity/skeleton";
import { makeBundle, makeSerialized, T, type NodeSpec } from "./make-bundle";
import { SHADER_TYPE, shaderObject } from "./make-shader";

const v3 = (name: string) => T.struct("Vector3f", name, [T.float("x"), T.float("y"), T.float("z")]);
const q4 = (name: string) => T.struct("Quaternionf", name, [T.float("x"), T.float("y"), T.float("z"), T.float("w")]);
const v2 = (name: string) => T.struct("Vector2f", name, [T.float("x"), T.float("y")]);
const rgba = (name: string) => T.struct("ColorRGBA", name, [T.float("r"), T.float("g"), T.float("b"), T.float("a")]);
const matrix = (name: string) => T.struct("Matrix4x4f", name, [0, 1, 2, 3].flatMap((r) => [0, 1, 2, 3].map((c) => T.float(`e${r}${c}`))));
const pptrs = (name: string, target: string) => T.vector(name, T.pptr("data", target));

const TYPES: { classId: number; root: NodeSpec }[] = [
  { classId: 142, root: T.struct("AssetBundle", "Base", [T.string("m_Name"), T.vector("m_Dependencies", T.string("data")), T.map("m_Container", T.string("first"), T.struct("AssetInfo", "second", [T.pptr("asset", "Object")]))]) },
  { classId: 1, root: T.struct("GameObject", "Base", [T.vector("m_Component", T.struct("ComponentPair", "data", [T.pptr("component", "Component")])), T.string("m_Name"), T.bool("m_IsActive", true)]) },
  { classId: 4, root: T.struct("Transform", "Base", [T.pptr("m_GameObject", "GameObject"), q4("m_LocalRotation"), v3("m_LocalPosition"), v3("m_LocalScale"), pptrs("m_Children", "Transform"), T.pptr("m_Father", "Transform")]) },
  { classId: 137, root: T.struct("SkinnedMeshRenderer", "Base", [T.pptr("m_GameObject", "GameObject"), T.bool("m_Enabled", true), pptrs("m_Materials", "Material"), T.pptr("m_Mesh", "Mesh"), pptrs("m_Bones", "Transform")]) },
  { classId: 23, root: T.struct("MeshRenderer", "Base", [T.pptr("m_GameObject", "GameObject"), T.u8("m_Enabled", true), pptrs("m_Materials", "Material")]) },
  { classId: 33, root: T.struct("MeshFilter", "Base", [T.pptr("m_GameObject", "GameObject"), T.pptr("m_Mesh", "Mesh")]) },
  {
    classId: 43,
    root: T.struct("Mesh", "Base", [
      T.string("m_Name"),
      T.vector("m_SubMeshes", T.struct("SubMesh", "data", [T.u32("firstByte"), T.u32("indexCount"), T.int("topology"), T.u32("baseVertex")])),
      T.vector("m_BindPose", matrix("data")),
      T.vector("m_BoneNameHashes", T.u32("data")),
      T.u32("m_RootBoneNameHash"),
      T.int("m_IndexFormat"),
      T.vector("m_IndexBuffer", T.u8("data")),
      T.struct("VertexData", "m_VertexData", [
        T.u32("m_VertexCount"),
        T.vector("m_Channels", T.struct("ChannelInfo", "data", [T.u8("stream"), T.u8("offset"), T.u8("format"), T.u8("dimension")])),
        T.typeless("m_DataSize"),
      ]),
      T.struct("StreamingInfo", "m_StreamData", [T.u64("offset"), T.u32("size"), T.string("path")]),
    ]),
  },
  {
    classId: 21,
    root: T.struct("Material", "Base", [
      T.string("m_Name"),
      T.pptr("m_Shader", "Shader"),
      T.struct("UnityPropertySheet", "m_SavedProperties", [
        T.map("m_TexEnvs", T.string("first"), T.struct("UnityTexEnv", "second", [T.pptr("m_Texture", "Texture"), v2("m_Scale"), v2("m_Offset")])),
        T.map("m_Floats", T.string("first"), T.float("second")),
        T.map("m_Colors", T.string("first"), rgba("second")),
      ]),
    ]),
  },
  { classId: 48, root: SHADER_TYPE },
  {
    classId: 28,
    root: T.struct("Texture2D", "Base", [T.string("m_Name"), T.int("m_Width"), T.int("m_Height"), T.int("m_TextureFormat"), T.typeless("image data"), T.struct("StreamingInfo", "m_StreamData", [T.u64("offset"), T.u32("size"), T.string("path")])]),
  },
  { classId: 95, root: T.struct("Animator", "Base", [T.pptr("m_GameObject", "GameObject"), T.pptr("m_Avatar", "Avatar"), T.pptr("m_Controller", "RuntimeAnimatorController"), T.bool("m_HasTransformHierarchy", true)]) },
  {
    classId: 90,
    root: T.struct("Avatar", "Base", [
      T.string("m_Name"),
      T.struct("AvatarConstant", "m_Avatar", [
        T.struct("OffsetPtr", "m_AvatarSkeleton", [T.struct("Skeleton", "data", [T.vector("m_Node", T.struct("Node", "data", [T.int("m_ParentId"), T.int("m_AxesId")])), T.vector("m_ID", T.u32("data"))])]),
        T.struct("OffsetPtr", "m_DefaultPose", [T.struct("SkeletonPose", "data", [T.vector("m_X", T.struct("xform", "data", [v3("t"), q4("q"), v3("s")]))])]),
      ]),
      T.map("m_TOS", T.u32("first"), T.string("second")),
    ]),
  },
  { classId: 91, root: T.struct("AnimatorController", "Base", [T.string("m_Name"), pptrs("m_AnimationClips", "AnimationClip")]) },
  {
    classId: 74,
    root: T.struct("AnimationClip", "Base", [
      T.string("m_Name"),
      T.struct("ClipMuscleConstant", "m_MuscleClip", [
        T.struct("OffsetPtr", "m_Clip", [
          T.struct("Clip", "data", [
            T.struct("StreamedClip", "m_StreamedClip", [T.vector("data", T.u32("data")), T.u32("curveCount")]),
            T.struct("DenseClip", "m_DenseClip", [T.int("m_FrameCount"), T.u32("m_CurveCount"), T.float("m_SampleRate"), T.float("m_BeginTime"), T.vector("m_SampleArray", T.float("data"))]),
            T.struct("ConstantClip", "m_ConstantClip", [T.vector("data", T.float("data"))]),
          ]),
        ]),
        T.float("m_StartTime"),
        T.float("m_StopTime"),
        T.bool("m_LoopTime", true),
      ]),
      T.struct("AnimationClipBindingConstant", "m_ClipBindingConstant", [
        T.vector(
          "genericBindings",
          T.struct("GenericBinding", "data", [T.u32("path"), T.u32("attribute"), T.pptr("script", "Object"), T.int("typeID"), T.u8("customType"), T.u8("isPPtrCurve", true)]),
        ),
      ]),
    ]),
  },
];
const TYPE = Object.fromEntries(TYPES.map((t, i) => [t.root.type, i])) as Record<string, number>;

export const none = { fileId: 0, pathId: 0n };
export const ref = (pathId: bigint, fileId = 0) => ({ fileId, pathId });
const ID = { x: 0, y: 0, z: 0, w: 1 };
const ONE = { x: 1, y: 1, z: 1 };
const ZERO = { x: 0, y: 0, z: 0 };
const identity = Object.fromEntries([0, 1, 2, 3].flatMap((r) => [0, 1, 2, 3].map((c) => [`e${r}${c}`, r === c ? 1 : 0])));

/** A Unity matrix translating by (x, y, z). */
export const translation = (x: number, y: number, z: number) => ({ ...identity, e03: x, e13: y, e23: z });

/** Streamed clip words: frames of (time, keys of (curve, cubic coefficients a, b, c, value)). */
export function streamedWords(frames: { time: number; keys: { curve: number; coeff: [number, number, number, number] }[] }[]): number[] {
  const bytes: number[] = [];
  const buf = new DataView(new ArrayBuffer(4));
  const f32 = (v: number) => (buf.setFloat32(0, v, true), bytes.push(buf.getUint32(0, true)));
  const u32 = (v: number) => bytes.push(v >>> 0);
  for (const f of frames) {
    f32(f.time);
    u32(f.keys.length);
    for (const k of f.keys) {
      u32(k.curve);
      for (const c of k.coeff) f32(c);
    }
  }
  return bytes;
}

export interface Obj {
  pathId: bigint;
  type: string;
  value: Record<string, unknown>;
}

/** Vertex data of a quad (2 triangles) on one stream: position f32×3, normal f32×3, uv f32×2, weights f32×4, indices u32×4 (optional). */
export function quadMesh(name: string, opts: { skin: boolean; bones: number[]; bindPoses: Record<string, number>[]; y?: number }): Record<string, unknown> {
  const y = opts.y ?? 0;
  const verts = [
    [-0.5, y, 0],
    [0.5, y, 0],
    [0.5, y + 1, 0],
    [-0.5, y + 1, 0],
  ];
  const stride = opts.skin ? 12 + 12 + 8 + 16 + 16 : 12 + 12 + 8;
  const data = new DataView(new ArrayBuffer(4 * stride));
  verts.forEach((p, i) => {
    const at = i * stride;
    p.forEach((v, k) => data.setFloat32(at + k * 4, v, true));
    data.setFloat32(at + 20, -1, true); // normal (0, 0, -1): faces a camera on -z in the original's space
    data.setFloat32(at + 24, i === 1 || i === 2 ? 1 : 0, true);
    data.setFloat32(at + 28, i >= 2 ? 1 : 0, true);
    if (opts.skin) {
      data.setFloat32(at + 32, 1, true); // weight 1 on the vertex's bone slot (bottom: 0, top: 1)
      data.setUint32(at + 48, i >= 2 ? 1 : 0, true);
    }
  });
  const ch = (stream: number, offset: number, format: number, dimension: number) => ({ stream, offset, format, dimension });
  const channels = Array.from({ length: 14 }, () => ch(0, 0, 0, 0));
  channels[0] = ch(0, 0, 0, 3);
  channels[1] = ch(0, 12, 0, 3);
  channels[4] = ch(0, 24, 0, 2);
  if (opts.skin) {
    channels[12] = ch(0, 32, 0, 4);
    channels[13] = ch(0, 48, 10, 4);
  }
  // clockwise seen from -z, where the normals point: front faces in the original
  const idx = new Uint8Array(new Uint16Array([0, 2, 1, 0, 3, 2]).buffer);
  return {
    m_Name: name,
    m_SubMeshes: [{ firstByte: 0, indexCount: 6, topology: 0, baseVertex: 0 }],
    m_BindPose: opts.bindPoses,
    m_BoneNameHashes: opts.bones,
    m_RootBoneNameHash: opts.bones[0] ?? 0,
    m_IndexFormat: 0,
    m_IndexBuffer: idx,
    m_VertexData: { m_VertexCount: 4, m_Channels: channels, m_DataSize: new Uint8Array(data.buffer) },
    m_StreamData: { offset: 0n, size: 0, path: "" },
  };
}

export function toonMaterial(name: string, shader: bigint, texture: bigint, fileId = 0): Record<string, unknown> {
  return {
    m_Name: name,
    m_Shader: ref(shader, fileId),
    m_SavedProperties: {
      m_TexEnvs: [["_MainTex", { m_Texture: ref(texture), m_Scale: { x: 1, y: 1 }, m_Offset: { x: 0, y: 0 } }]],
      m_Floats: [
        ["_RampThreshold", 0.5],
        ["_RampSmoothness", 0.1],
        ["_Outline", 0],
      ],
      m_Colors: [
        // the colour the unit programs multiply the texture by
        ["_Color", { r: 1, g: 1, b: 1, a: 1 }],
        ["_HighlightColor", { r: 1, g: 1, b: 1, a: 1 }],
        ["_ShadowColor", { r: 1, g: 1, b: 1, a: 1 }],
        ["_RimColor", { r: 0, g: 0, b: 0, a: 0 }],
      ],
    },
  };
}

export interface UnitSpec {
  /** true: the Animator keeps its transform hierarchy (bones are Transforms); false: optimized, bones in the Avatar */
  hierarchy: boolean;
  /** the shader's name (default: a unit shader with a program); a named one has no program unless shaderHasProgram */
  shaderName?: string;
  shaderHasProgram?: boolean;
  /** the body's material lives in another bundle that is not in the set */
  missingMaterial?: boolean;
  /** the body has a second material, drawn with this (other) shader, which has no program */
  secondShader?: string;
}

/**
 * A bundle `unit_test` with prefab `u_test`: root ─ model (Animator) ─ { body (skinned quad on bones root/top),
 * prop (rigid: bind poses, no weights, on bone "top"), hidden (inactive GameObject) }. The clip "combat_idle" moves
 * bone "top" up by 1 over 1 s (streamed), scales "root" by a dense curve and keeps a constant position; the clip
 * "props_off" switches the prop's GameObject and the body's renderer off. A second prefab `u_test_alt` (a lone static
 * quad) sits in the same bundle.
 */
export function unitBundle(spec: UnitSpec): Uint8Array {
  const objs: Obj[] = [];
  const add = (pathId: bigint, type: string, value: Record<string, unknown>) => objs.push({ pathId, type, value });
  const go = (id: bigint, name: string, comps: bigint[], active = true) => add(id, "GameObject", { m_Component: comps.map((c) => ({ component: ref(c) })), m_Name: name, m_IsActive: active });
  const tr = (id: bigint, goId: bigint, father: bigint, children: bigint[], pos = ZERO) =>
    add(id, "Transform", { m_GameObject: ref(goId), m_LocalRotation: ID, m_LocalPosition: pos, m_LocalScale: ONE, m_Children: children.map((c) => ref(c)), m_Father: ref(father) });

  // ids: GameObjects 10.., Transforms 20.., others 30..
  const boneTransforms = spec.hierarchy ? [27n, 28n] : [];
  go(10n, "u_test", [20n]);
  tr(20n, 10n, 0n, [21n]);
  go(11n, "model", [21n, 30n]);
  tr(21n, 11n, 20n, [22n, 23n, 24n, ...boneTransforms.slice(0, 1)]);
  go(12n, "body", [22n, 31n]);
  tr(22n, 12n, 21n, []);
  go(13n, "prop", [23n, 32n]);
  tr(23n, 13n, 21n, []);
  go(14n, "hidden", [24n, 33n, 34n], false);
  tr(24n, 14n, 21n, []);
  if (spec.hierarchy) {
    go(17n, "e_root", [27n]);
    tr(27n, 17n, 21n, [28n]);
    go(18n, "e_top", [28n]);
    tr(28n, 18n, 27n, [], { x: 0, y: 1, z: 0 });
  }
  const rootHash = pathHash("e_root");
  const topHash = pathHash("e_root/e_top");
  add(30n, "Animator", { m_GameObject: ref(11n), m_Avatar: ref(40n), m_Controller: ref(41n), m_HasTransformHierarchy: spec.hierarchy });
  add(31n, "SkinnedMeshRenderer", {
    m_GameObject: ref(12n),
    m_Enabled: true,
    m_Materials: [spec.missingMaterial ? ref(99n, 1) : ref(50n), ...(spec.secondShader ? [ref(53n)] : [])],
    m_Mesh: ref(60n),
    m_Bones: spec.hierarchy ? [ref(27n), ref(28n)] : [],
  });
  add(32n, "SkinnedMeshRenderer", { m_GameObject: ref(13n), m_Enabled: true, m_Materials: [ref(50n)], m_Mesh: ref(61n), m_Bones: spec.hierarchy ? [ref(28n)] : [] });
  add(33n, "MeshRenderer", { m_GameObject: ref(14n), m_Enabled: 1, m_Materials: [ref(50n)] });
  add(34n, "MeshFilter", { m_GameObject: ref(14n), m_Mesh: ref(62n) });
  add(40n, "Avatar", {
    m_Name: "testAvatar",
    m_Avatar: {
      m_AvatarSkeleton: { data: { m_Node: [{ m_ParentId: -1, m_AxesId: -1 }, { m_ParentId: 0, m_AxesId: -1 }, { m_ParentId: 1, m_AxesId: -1 }], m_ID: [0, rootHash, topHash] } },
      m_DefaultPose: {
        data: {
          m_X: [
            { t: ZERO, q: ID, s: ONE },
            { t: ZERO, q: ID, s: ONE },
            { t: { x: 0, y: 1, z: 0 }, q: ID, s: ONE },
          ],
        },
      },
    },
    m_TOS: [
      [0, ""],
      [rootHash, "e_root"],
      [topHash, "e_root/e_top"],
    ],
  });
  add(41n, "AnimatorController", { m_Name: "test_controller", m_AnimationClips: [ref(42n), ref(43n)] });
  // curves: streamed 0..2 = position of e_top (x, y, z): y = 1 + t (linear cubic); dense 3..5 = scale of e_root; constant 6..9 = rotation of e_root
  add(42n, "AnimationClip", {
    m_Name: "combat_idle",
    m_MuscleClip: {
      m_Clip: {
        data: {
          m_StreamedClip: {
            data: streamedWords([
              { time: -Infinity, keys: [0, 1, 2].map((c) => ({ curve: c, coeff: [0, 0, 0, c === 1 ? 1 : 0] as [number, number, number, number] })) },
              { time: 0, keys: [0, 1, 2].map((c) => ({ curve: c, coeff: [0, 0, c === 1 ? 1 : 0, c === 1 ? 1 : 0.25] as [number, number, number, number] })) },
              { time: Infinity, keys: [] },
            ]),
            curveCount: 3,
          },
          m_DenseClip: { m_FrameCount: 2, m_CurveCount: 3, m_SampleRate: 1, m_BeginTime: 0, m_SampleArray: [1, 1, 1, 2, 2, 2] },
          m_ConstantClip: { data: [0, 0, 0, 1] },
        },
      },
      m_StartTime: 0,
      m_StopTime: 1,
      m_LoopTime: true,
    },
    m_ClipBindingConstant: {
      genericBindings: [
        { path: topHash, attribute: 1, script: none, typeID: 4, customType: 0, isPPtrCurve: 0 },
        { path: rootHash, attribute: 3, script: none, typeID: 4, customType: 0, isPPtrCurve: 0 },
        { path: rootHash, attribute: 2, script: none, typeID: 4, customType: 0, isPPtrCurve: 0 },
      ],
    },
  });
  // constant curves: the prop's GameObject inactive, the body's renderer (any renderer: Renderer's class id) disabled
  add(43n, "AnimationClip", {
    m_Name: "props_off",
    m_MuscleClip: {
      m_Clip: {
        data: {
          m_StreamedClip: { data: [], curveCount: 0 },
          m_DenseClip: { m_FrameCount: 0, m_CurveCount: 0, m_SampleRate: 30, m_BeginTime: 0, m_SampleArray: [] },
          m_ConstantClip: { data: [0, 0] },
        },
      },
      m_StartTime: 0,
      m_StopTime: 1,
      m_LoopTime: true,
    },
    m_ClipBindingConstant: {
      genericBindings: [
        { path: pathHash("prop"), attribute: pathHash("m_IsActive"), script: none, typeID: 1, customType: 0, isPPtrCurve: 0 },
        { path: pathHash("body"), attribute: pathHash("m_Enabled"), script: none, typeID: 25, customType: 0, isPPtrCurve: 0 },
      ],
    },
  });
  // the second prefab: a lone static quad
  go(15n, "u_test_alt", [25n, 35n, 36n]);
  tr(25n, 15n, 0n, []);
  add(35n, "MeshRenderer", { m_GameObject: ref(15n), m_Enabled: 1, m_Materials: [ref(50n)] });
  add(36n, "MeshFilter", { m_GameObject: ref(15n), m_Mesh: ref(62n) });
  add(50n, "Material", toonMaterial("test_mat", 51n, 52n));
  add(51n, "Shader", shaderObject(spec.shaderName ?? "Studio/Unit", spec.shaderName && !spec.shaderHasProgram ? [] : [[]]));
  if (spec.secondShader) {
    add(53n, "Material", toonMaterial("glass_mat", 54n, 52n));
    add(54n, "Shader", shaderObject(spec.secondShader, []));
  }
  add(52n, "Texture2D", { m_Name: "test_d", m_Width: 4, m_Height: 1, m_TextureFormat: 4, "image data": new Uint8Array([255, 0, 0, 255, 255, 0, 0, 255, 0, 0, 255, 255, 0, 0, 255, 255]), m_StreamData: { offset: 0n, size: 0, path: "" } });
  // bind poses are inverse bone matrices: the top bone sits at y = 1
  add(60n, "Mesh", quadMesh("body_geo", { skin: true, bones: [rootHash, topHash], bindPoses: [identity, translation(0, -1, 0)] }));
  add(61n, "Mesh", quadMesh("prop_geo", { skin: false, bones: [topHash], bindPoses: [translation(0, -1, 0)], y: 1 }));
  add(62n, "Mesh", quadMesh("hidden_geo", { skin: false, bones: [], bindPoses: [] }));
  add(1n, "AssetBundle", { m_Name: "unit_test", m_Dependencies: spec.missingMaterial ? ["shared_absent"] : [], m_Container: [
      ["assets/units/test/u_test.prefab", { asset: ref(10n) }],
      ["assets/units/test/u_test_alt.prefab", { asset: ref(15n) }],
    ],
  });

  const sf = makeSerialized({
    types: TYPES,
    objects: objs.map((o) => ({ pathId: o.pathId, type: TYPE[o.type]!, value: o.value })),
    externals: spec.missingMaterial ? ["archive:/CAB-absent/CAB-absent"] : [],
  });
  return makeBundle({ files: [{ name: "CAB-unittest0000000000000000000000", data: sf }] });
}
