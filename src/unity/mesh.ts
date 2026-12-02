// Mesh objects as plain vertex data in three.js space (see skeleton.ts: mirrored on x, so triangles are wound the
// other way), uv v flipped (textures are decoded top row first). Vertex data is interleaved per stream (inline
// `m_VertexData`, or in a resource file of the bundle, `m_StreamData`), one stream after the other, each starting on a
// 16-byte boundary. Only triangle lists (topology 0) are drawn by the models of the content set.
import type { Resources } from "./texture";
import { mirrorMatrix } from "./skeleton";

export interface MeshData {
  name: string;
  vertexCount: number;
  positions: Float32Array;
  normals?: Float32Array;
  /** xyz of the tangents: the models keep smoothed normals there for the outline */
  tangents?: Float32Array;
  uv?: Float32Array;
  /** the second uv set (a static mesh's lightmap coordinates), v flipped like uv */
  uv2?: Float32Array;
  colors?: Float32Array;
  /** four bone slots per vertex (with skinWeights), absent for a mesh without bone weights */
  skinIndices?: Uint16Array;
  skinWeights?: Float32Array;
  indices: Uint16Array | Uint32Array;
  /** one per submesh, in index order: start and count in `indices` */
  groups: { start: number; count: number }[];
  /** inverse bind matrices, 16 numbers each (column-major) */
  bindPoses: Float32Array;
  /** bone path hashes, by bone slot */
  boneHashes: number[];
  rootBoneHash: number;
}

const enum Channel {
  Position = 0,
  Normal = 1,
  Tangent = 2,
  Color = 3,
  UV0 = 4,
  UV1 = 5,
  BlendWeight = 12,
  BlendIndices = 13,
}

/** VertexFormat (2019+): byte size by format */
const FORMAT_SIZE = [4, 2, 1, 1, 2, 2, 1, 1, 2, 2, 4, 4];

interface ChannelInfo {
  stream: number;
  offset: number;
  format: number;
  dimension: number;
}

function float16(h: number): number {
  const s = h & 0x8000 ? -1 : 1;
  const e = (h >> 10) & 0x1f;
  const f = h & 0x3ff;
  if (e === 0) return s * f * 2 ** -24;
  if (e === 31) return f ? NaN : s * Infinity;
  return s * (1 + f / 1024) * 2 ** (e - 15);
}

function readComponent(view: DataView, at: number, format: number): number {
  switch (format) {
    case 0:
      return view.getFloat32(at, true);
    case 1:
      return float16(view.getUint16(at, true));
    case 2:
      return view.getUint8(at) / 255;
    case 3:
      return Math.max(-1, view.getInt8(at) / 127);
    case 4:
      return view.getUint16(at, true) / 65535;
    case 5:
      return Math.max(-1, view.getInt16(at, true) / 32767);
    case 6:
      return view.getUint8(at);
    case 7:
      return view.getInt8(at);
    case 8:
      return view.getUint16(at, true);
    case 9:
      return view.getInt16(at, true);
    case 10:
      return view.getUint32(at, true);
    case 11:
      return view.getInt32(at, true);
    default:
      throw new Error(`vertex format ${format} is not supported`);
  }
}

function vertexBytes(mesh: Record<string, unknown>, resources?: Resources): Uint8Array {
  const stream = mesh.m_StreamData as { offset: bigint; size: number; path: string } | undefined;
  if (stream && stream.size > 0 && stream.path) {
    const file = resources?.(stream.path);
    if (!file) throw new Error(`mesh ${String(mesh.m_Name)}: resource file ${stream.path} is not loaded`);
    const at = Number(stream.offset);
    if (at + stream.size > file.length) throw new Error(`mesh ${String(mesh.m_Name)}: ${stream.path} ends before ${at + stream.size}`);
    return file.subarray(at, at + stream.size);
  }
  return (mesh.m_VertexData as { m_DataSize: Uint8Array }).m_DataSize;
}

/** A Mesh object's vertices, triangles, skin and bind poses. */
export function decodeMesh(mesh: Record<string, unknown>, resources?: Resources): MeshData {
  const name = String(mesh.m_Name);
  const vd = mesh.m_VertexData as { m_VertexCount: number; m_Channels: ChannelInfo[] };
  const n = vd.m_VertexCount;
  const channels = vd.m_Channels.map((c) => ({ ...c, dimension: c.dimension & 0xf }));
  const compressed = (mesh.m_CompressedMesh as { m_Vertices?: { m_NumItems: number } } | undefined)?.m_Vertices?.m_NumItems ?? 0;
  if (compressed > 0) throw new Error(`mesh ${name}: compressed meshes are not supported`);
  const data = vertexBytes(mesh, resources);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);

  // stream layout: strides from the channels in each stream, streams one after the other on 16-byte boundaries
  const streamCount = Math.max(0, ...channels.filter((c) => c.dimension).map((c) => c.stream + 1));
  const strides = new Array<number>(streamCount).fill(0);
  for (const c of channels) if (c.dimension) strides[c.stream] = Math.max(strides[c.stream]!, c.offset + FORMAT_SIZE[c.format]! * c.dimension);
  const starts: number[] = [];
  let at = 0;
  for (let s = 0; s < streamCount; s++) {
    starts.push(at);
    at += n * strides[s]!;
    at = (at + 15) & ~15;
  }
  if (n > 0 && starts[streamCount - 1]! + n * strides[streamCount - 1]! > data.length) {
    throw new Error(`mesh ${name}: vertex data of ${data.length} bytes is too short for ${n} vertices`);
  }

  /** a channel's components into `size` floats per vertex (missing components 0, `fill` for the 4th) */
  const read = (index: Channel, size: number): Float32Array | undefined => {
    const c = channels[index];
    if (!c || !c.dimension) return undefined;
    const out = new Float32Array(n * size);
    const step = FORMAT_SIZE[c.format];
    if (step === undefined) throw new Error(`mesh ${name}: vertex format ${c.format} is not supported`);
    const dims = Math.min(c.dimension, size);
    for (let v = 0; v < n; v++) {
      const base = starts[c.stream]! + v * strides[c.stream]! + c.offset;
      for (let k = 0; k < dims; k++) out[v * size + k] = readComponent(view, base + k * step, c.format);
    }
    return out;
  };

  const positions = read(Channel.Position, 3);
  if (!positions) throw new Error(`mesh ${name}: no positions`);
  const normals = read(Channel.Normal, 3);
  const tangents = read(Channel.Tangent, 3);
  for (const arr of [positions, normals, tangents]) if (arr) for (let i = 0; i < arr.length; i += 3) arr[i] = -arr[i]!;
  const uv = read(Channel.UV0, 2);
  if (uv) for (let i = 1; i < uv.length; i += 2) uv[i] = 1 - uv[i]!;
  const uv2 = read(Channel.UV1, 2);
  if (uv2) for (let i = 1; i < uv2.length; i += 2) uv2[i] = 1 - uv2[i]!;
  const colors = read(Channel.Color, 4);
  if (colors && channels[Channel.Color]!.dimension < 4) for (let i = 3; i < colors.length; i += 4) colors[i] = 1;

  let skinIndices: Uint16Array | undefined;
  let skinWeights: Float32Array | undefined;
  const w = read(Channel.BlendWeight, 4);
  const bi = read(Channel.BlendIndices, 4);
  if (bi) {
    skinIndices = Uint16Array.from(bi);
    skinWeights = w ?? new Float32Array(n * 4);
    if (!w) for (let v = 0; v < n; v++) skinWeights[v * 4] = 1; // one bone each
    for (let v = 0; v < n; v++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) sum += skinWeights[v * 4 + k]!;
      if (sum > 0) for (let k = 0; k < 4; k++) skinWeights[v * 4 + k]! /= sum;
      else skinWeights[v * 4] = 1;
    }
  }

  // triangles: 16- or 32-bit indices, per submesh (with its base vertex), wound the other way after the mirror
  const ib = mesh.m_IndexBuffer as Uint8Array;
  const wide = (mesh.m_IndexFormat as number) === 1;
  const iv = new DataView(ib.buffer, ib.byteOffset, ib.byteLength);
  const subs = mesh.m_SubMeshes as { firstByte: number; indexCount: number; topology: number; baseVertex: number }[];
  const total = subs.reduce((s, m) => s + (m.topology === 0 ? m.indexCount - (m.indexCount % 3) : 0), 0);
  const indices = n > 65535 ? new Uint32Array(total) : new Uint16Array(total);
  const groups: MeshData["groups"] = [];
  let out = 0;
  for (const sm of subs) {
    const count = sm.topology === 0 ? sm.indexCount - (sm.indexCount % 3) : 0;
    groups.push({ start: out, count });
    const size = wide ? 4 : 2;
    if (sm.firstByte + count * size > ib.length) throw new Error(`mesh ${name}: submesh indices lie outside the index buffer`);
    for (let t = 0; t < count; t += 3) {
      for (const k of [0, 2, 1]) {
        const p = sm.firstByte + (t + k) * size;
        const index = (wide ? iv.getUint32(p, true) : iv.getUint16(p, true)) + sm.baseVertex;
        if (index >= n) throw new Error(`mesh ${name}: index ${index} beyond ${n} vertices`);
        indices[out++] = index;
      }
    }
  }

  const poses = mesh.m_BindPose as Record<string, number>[];
  const bindPoses = new Float32Array(poses.length * 16);
  poses.forEach((m, i) => mirrorMatrix(m, bindPoses, i * 16));
  return {
    name,
    vertexCount: n,
    positions,
    normals,
    tangents,
    uv,
    uv2,
    colors,
    skinIndices,
    skinWeights,
    indices,
    groups,
    bindPoses,
    boneHashes: [...((mesh.m_BoneNameHashes as number[] | undefined) ?? [])],
    rootBoneHash: (mesh.m_RootBoneNameHash as number | undefined) ?? 0,
  };
}
