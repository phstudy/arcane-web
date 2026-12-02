// Serialized file (versions 21 and 22, as written by 2019.4 and 2020.3): a big-endian header, metadata in the file's
// endianness (types with their typetrees, the object table, external references), then the objects' bytes.

import { ByteReader } from "./reader";
import { readTypeTreeBlob, readValue, type TypeTreeNode } from "./typetree";

export class SerializedError extends Error {
  override name = "SerializedError";
}

export interface ObjRef {
  pathId: bigint;
  classId: number;
  /** the typetree root's type name, e.g. GameObject (`class <id>` while a file without typetrees has none for it) */
  type: string;
  /** absolute offset of the object's bytes in the file */
  byteStart: number;
  byteSize: number;
  /** index into the file's types */
  typeIndex: number;
  /** the stored typetree; undefined in a file stored without typetrees (a player build's data) */
  typeTree: TypeTreeNode | undefined;
}

/** A type of a serialized file: its class, script (MonoBehaviours), layout hash and stored typetree, if any. */
export interface SerializedType {
  classId: number;
  /** index into the file's script types (MonoBehaviours), else -1 */
  scriptTypeIndex: number;
  /** hash of the type's layout (hex): the same hash is the same layout */
  hash: string;
  tree: TypeTreeNode | undefined;
}

export interface SerializedFile {
  name: string;
  version: number;
  unityVersion: string;
  targetPlatform: number;
  bigEndian: boolean;
  /** referenced files by name, lower case: a CAB name for other bundles' files, else the path's last part */
  externals: string[];
  /** false: stored without typetrees (they are found elsewhere, see World's typetree source) */
  hasTypeTrees: boolean;
  types: SerializedType[];
  /** the MonoScripts of the file's MonoBehaviour types (by scriptTypeIndex), as PPtrs from this file */
  scriptTypes: { fileId: number; pathId: bigint }[];
  objects: Map<bigint, ObjRef>;
  data: Uint8Array;
}

const SUPPORTED = [21, 22];
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const MONO_BEHAVIOUR = 114;

export function parseSerialized(name: string, data: Uint8Array): SerializedFile {
  const r = new ByteReader(data, false);
  if (data.length < 20) throw new SerializedError(`${name}: too short for a serialized file (${data.length} bytes)`);
  let metadataSize = r.u32();
  let fileSize = r.u32();
  const version = r.u32();
  let dataOffset = r.u32();
  if (!SUPPORTED.includes(version)) throw new SerializedError(`${name}: serialized file version ${version} is not supported`);
  const bigEndian = r.u8() !== 0;
  r.take(3);
  if (version >= 22) {
    metadataSize = r.u32();
    fileSize = r.u64Number();
    dataOffset = r.u64Number();
    r.u64();
  }
  if (fileSize !== data.length) throw new SerializedError(`${name}: header size ${fileSize} != ${data.length} bytes`);
  if (r.pos + metadataSize > dataOffset || dataOffset > fileSize) throw new SerializedError(`${name}: bad metadata size or data offset`);
  r.little = !bigEndian;

  try {
    const unityVersion = r.cstring();
    const targetPlatform = r.i32();
    const hasTypeTrees = r.bool();
    const types: SerializedType[] = [];
    for (let n = r.i32(); n > 0; n--) {
      const classId = r.i32();
      r.bool(); // stripped
      const scriptTypeIndex = r.i16();
      if (classId === MONO_BEHAVIOUR) r.take(16); // script id
      const hash = hex(r.take(16)); // old type hash
      const tree = hasTypeTrees ? readTypeTreeBlob(r, version) : undefined;
      if (hasTypeTrees) r.take(4 * r.i32()); // type dependencies
      types.push({ classId, scriptTypeIndex, hash, tree });
    }

    const objects = new Map<bigint, ObjRef>();
    for (let n = r.i32(); n > 0; n--) {
      r.align(4);
      const pathId = r.i64();
      const start = version >= 22 ? r.u64Number() : r.u32();
      const byteSize = r.u32();
      const typeIndex = r.i32();
      const t = types[typeIndex];
      if (!t) throw new SerializedError(`${name}: object ${pathId} has unknown type ${typeIndex}`);
      const byteStart = dataOffset + start;
      if (byteStart + byteSize > data.length) throw new SerializedError(`${name}: object ${pathId} lies outside the file`);
      objects.set(pathId, { pathId, classId: t.classId, type: t.tree?.type ?? `class ${t.classId}`, byteStart, byteSize, typeIndex, typeTree: t.tree });
    }

    const scriptTypes: { fileId: number; pathId: bigint }[] = [];
    for (let n = r.i32(); n > 0; n--) {
      const fileId = r.i32(); // local serialized file index
      r.align(4);
      scriptTypes.push({ fileId, pathId: r.i64() }); // local identifier in file
    }

    const externals: string[] = [];
    for (let n = r.i32(); n > 0; n--) {
      r.cstring(); // empty
      r.take(16); // guid
      r.i32(); // type
      const path = r.cstring();
      externals.push(path.slice(path.lastIndexOf("/") + 1).toLowerCase());
    }

    return { name, version, unityVersion, targetPlatform, bigEndian, externals, hasTypeTrees, types, scriptTypes, objects, data };
  } catch (e) {
    if (e instanceof RangeError) throw new SerializedError(`${name}: metadata is truncated or corrupt (${e.message})`);
    throw e;
  }
}

/**
 * Reads an object's fields by its stored typetree, or by `tree` (a file stored without typetrees); see `readValue` for
 * how values are represented.
 */
export function readObject(sf: SerializedFile, pathId: bigint, tree?: TypeTreeNode): Record<string, unknown> {
  const obj = sf.objects.get(pathId);
  if (!obj) throw new SerializedError(`${sf.name}: no object ${pathId}`);
  const typeTree = tree ?? obj.typeTree;
  if (!typeTree) throw new SerializedError(`${sf.name}: object ${pathId} (${obj.type}, layout ${sf.types[obj.typeIndex]?.hash}) has no typetree`);
  // objects start 8-aligned in the file; alignment inside an object is relative to its start
  const r = new ByteReader(sf.data.subarray(obj.byteStart, obj.byteStart + obj.byteSize), !sf.bigEndian);
  let value: Record<string, unknown>;
  try {
    value = readValue(r, typeTree) as Record<string, unknown>;
  } catch (e) {
    if (e instanceof RangeError) throw new SerializedError(`${sf.name}: object ${pathId} (${obj.type}) does not match its typetree (${e.message})`);
    throw e;
  }
  return value;
}
