// Typetrees: the field layout a serialized file stores for each of its types (flat nodes with a depth level), and
// reading an object's bytes by it. Node names point into the type's own string buffer, or, with the high bit set,
// into the engine's common string buffer below (NUL-separated, offsets are byte positions).

import type { ByteReader } from "./reader";

/** The engine's common type-tree strings, in buffer order (as of 2020.3; 2019.4 has all but the last one). */
export const COMMON_STRINGS: readonly string[] = [
  "AABB", "AnimationClip", "AnimationCurve", "AnimationState", "Array", "Base", "BitField", "bitset", "bool", "char",
  "ColorRGBA", "Component", "data", "deque", "double", "dynamic_array", "FastPropertyName", "first", "float", "Font",
  "GameObject", "Generic Mono", "GradientNEW", "GUID", "GUIStyle", "int", "list", "long long", "map", "Matrix4x4f",
  "MdFour", "MonoBehaviour", "MonoScript", "m_ByteSize", "m_Curve", "m_EditorClassIdentifier", "m_EditorHideFlags",
  "m_Enabled", "m_ExtensionPtr", "m_GameObject", "m_Index", "m_IsArray", "m_IsStatic", "m_MetaFlag", "m_Name",
  "m_ObjectHideFlags", "m_PrefabInternal", "m_PrefabParentObject", "m_Script", "m_StaticEditorFlags", "m_Type",
  "m_Version", "Object", "pair", "PPtr<Component>", "PPtr<GameObject>", "PPtr<Material>", "PPtr<MonoBehaviour>",
  "PPtr<MonoScript>", "PPtr<Object>", "PPtr<Prefab>", "PPtr<Sprite>", "PPtr<TextAsset>", "PPtr<Texture>",
  "PPtr<Texture2D>", "PPtr<Transform>", "Prefab", "Quaternionf", "Rectf", "RectInt", "RectOffset", "second", "set",
  "short", "size", "SInt16", "SInt32", "SInt64", "SInt8", "staticvector", "string", "TextAsset", "TextMesh",
  "Texture", "Texture2D", "Transform", "TypelessData", "UInt16", "UInt32", "UInt64", "UInt8", "unsigned int",
  "unsigned long long", "unsigned short", "vector", "Vector2f", "Vector3f", "Vector4f", "m_ScriptingClassIdentifier",
  "Gradient", "Type*", "int2_storage", "int3_storage", "BoundsInt", "m_CorrespondingSourceObject",
  "m_PrefabInstance", "m_PrefabAsset", "FileSize",
];

const COMMON_BY_OFFSET = (() => {
  const map = new Map<number, string>();
  let at = 0;
  for (const s of COMMON_STRINGS) {
    map.set(at, s);
    at += new TextEncoder().encode(s).length + 1;
  }
  return map;
})();

const enum Kind {
  Bool,
  I8,
  U8,
  I16,
  U16,
  I32,
  U32,
  I64,
  U64,
  F32,
  F64,
  String,
  /** a node with the array flag: children size, data */
  Array,
  /** a wrapper (vector, set, map, ...) whose only child is the array */
  Wrapper,
  /** pair<first, second>, read as a [first, second] tuple (so a map reads as an array of them) */
  Pair,
  PPtr,
  Struct,
}

const KINDS: Record<string, Kind> = {
  bool: Kind.Bool,
  SInt8: Kind.I8,
  UInt8: Kind.U8,
  char: Kind.U8,
  short: Kind.I16,
  SInt16: Kind.I16,
  UInt16: Kind.U16,
  "unsigned short": Kind.U16,
  int: Kind.I32,
  SInt32: Kind.I32,
  UInt32: Kind.U32,
  "unsigned int": Kind.U32,
  "Type*": Kind.U32,
  "long long": Kind.I64,
  SInt64: Kind.I64,
  UInt64: Kind.U64,
  "unsigned long long": Kind.U64,
  FileSize: Kind.U64,
  float: Kind.F32,
  double: Kind.F64,
  string: Kind.String,
  pair: Kind.Pair,
};

const ALIGN_FLAG = 0x4000;
const ARRAY_FLAG = 1;

export interface TypeTreeNode {
  type: string;
  name: string;
  level: number;
  /** typeFlags; 1 = array */
  typeFlags: number;
  /** metaFlag; 0x4000 = align to 4 after the field */
  metaFlag: number;
  byteSize: number;
  children: TypeTreeNode[];
  /** @internal how the reader handles the node */
  kind: Kind;
  /** @internal align after the value (this node's flag, or for strings and wrappers their array's flag) */
  align: boolean;
}

function kindOf(node: TypeTreeNode): Kind {
  const k = KINDS[node.type];
  if (k !== undefined) return k;
  if (node.typeFlags & ARRAY_FLAG) return Kind.Array;
  if (node.type.startsWith("PPtr<")) return Kind.PPtr;
  if (node.children.length === 1 && node.children[0]!.typeFlags & ARRAY_FLAG) return Kind.Wrapper;
  return Kind.Struct;
}

/** Reads a typetree blob (serialized file version 12 and later) and returns its root node. */
export function readTypeTreeBlob(r: ByteReader, version: number): TypeTreeNode {
  const count = r.i32();
  const stringSize = r.i32();
  if (count <= 0) throw new RangeError(`typetree has ${count} nodes`);
  const nodeSize = version >= 19 ? 32 : 24;
  const nodesStart = r.pos;
  r.take(count * nodeSize);
  const strings = r.take(stringSize);
  const end = r.pos;
  const name = (offset: number): string => {
    if (offset & 0x80000000) {
      const s = COMMON_BY_OFFSET.get(offset & 0x7fffffff);
      if (s === undefined) throw new RangeError(`unknown common typetree string at ${offset & 0x7fffffff}`);
      return s;
    }
    const stop = strings.indexOf(0, offset);
    return new TextDecoder().decode(strings.subarray(offset, stop < 0 ? strings.length : stop));
  };
  r.pos = nodesStart;
  const flat: TypeTreeNode[] = [];
  for (let i = 0; i < count; i++) {
    const at = r.pos;
    r.u16(); // version
    const level = r.u8();
    const typeFlags = r.u8();
    const type = name(r.u32());
    const nodeName = name(r.u32());
    const byteSize = r.i32();
    r.i32(); // index
    const metaFlag = r.i32();
    r.pos = at + nodeSize;
    flat.push({ type, name: nodeName, level, typeFlags, metaFlag, byteSize, children: [], kind: Kind.Struct, align: false });
  }
  r.pos = end;
  return linkTree(flat);
}

/** A node as a serialized type tree stores it: depth, type, name, type flags (1: an array) and meta flags. */
export type FlatNode = [level: number, type: string, name: string, typeFlags: number, metaFlag: number];

/** A tree from its nodes in stored order (depth first, each with its depth), as readTypeTreeBlob reads them. */
export function treeFromFlat(nodes: readonly FlatNode[]): TypeTreeNode {
  if (!nodes.length) throw new RangeError("typetree has no nodes");
  return linkTree(nodes.map(([level, type, name, typeFlags, metaFlag]) => ({ type, name, level, typeFlags, metaFlag, byteSize: -1, children: [], kind: Kind.Struct, align: false })));
}

/** A tree's nodes in stored order (the inverse of treeFromFlat). */
export function flattenTree(root: TypeTreeNode): FlatNode[] {
  const out: FlatNode[] = [];
  const walk = (n: TypeTreeNode) => {
    out.push([n.level, n.type, n.name, n.typeFlags, n.metaFlag]);
    for (const c of n.children) walk(c);
  };
  walk(root);
  return out;
}

function linkTree(flat: TypeTreeNode[]): TypeTreeNode {
  const stack: TypeTreeNode[] = [];
  for (const node of flat) {
    while (stack.length > node.level) stack.pop();
    const parent = stack[stack.length - 1];
    if (parent) parent.children.push(node);
    else if (node !== flat[0]) throw new RangeError("typetree has more than one root");
    stack.push(node);
  }
  for (const node of flat) {
    node.kind = kindOf(node);
    const inner = node.kind === Kind.String || node.kind === Kind.Wrapper ? node.children[0] : undefined;
    node.align = ((node.metaFlag | (inner?.metaFlag ?? 0)) & ALIGN_FLAG) !== 0;
  }
  return flat[0]!;
}

function readArray(r: ByteReader, arrayNode: TypeTreeNode): unknown {
  const count = r.i32();
  const data = arrayNode.children[1];
  if (count < 0 || !data) throw new RangeError(`bad array ${arrayNode.name} (${count} items)`);
  if (data.kind === Kind.U8 && !data.align) return r.take(count);
  const out = new Array<unknown>(count);
  for (let i = 0; i < count; i++) out[i] = readValue(r, data);
  return out;
}

/**
 * Reads one value by its node: numbers (64-bit ones as bigint), booleans, strings, arrays (byte arrays and
 * TypelessData as Uint8Array views), pairs as [first, second] (so maps are arrays of them), PPtrs as {fileId, pathId: bigint}, structs as objects.
 */
export function readValue(r: ByteReader, node: TypeTreeNode): unknown {
  let v: unknown;
  switch (node.kind) {
    case Kind.Bool:
      v = r.bool();
      break;
    case Kind.I8:
      v = r.i8();
      break;
    case Kind.U8:
      v = r.u8();
      break;
    case Kind.I16:
      v = r.i16();
      break;
    case Kind.U16:
      v = r.u16();
      break;
    case Kind.I32:
      v = r.i32();
      break;
    case Kind.U32:
      v = r.u32();
      break;
    case Kind.I64:
      v = r.i64();
      break;
    case Kind.U64:
      v = r.u64();
      break;
    case Kind.F32:
      v = r.f32();
      break;
    case Kind.F64:
      v = r.f64();
      break;
    case Kind.String: {
      const n = r.i32();
      if (n < 0) throw new RangeError(`bad string length ${n} at ${r.pos}`);
      v = r.text(n);
      break;
    }
    case Kind.Array:
      v = readArray(r, node);
      break;
    case Kind.Wrapper:
      v = readArray(r, node.children[0]!);
      break;
    case Kind.Pair:
      if (node.children.length !== 2) throw new RangeError(`pair ${node.name} has ${node.children.length} fields`);
      v = [readValue(r, node.children[0]!), readValue(r, node.children[1]!)];
      break;
    case Kind.PPtr: {
      const fileId = r.i32();
      const pathId = node.children[1]?.kind === Kind.I64 ? r.i64() : BigInt(r.i32());
      v = { fileId, pathId };
      break;
    }
    case Kind.Struct: {
      const obj: Record<string, unknown> = {};
      for (const c of node.children) obj[c.name] = readValue(r, c);
      v = obj;
      break;
    }
  }
  if (node.align) r.align(4);
  return v;
}
