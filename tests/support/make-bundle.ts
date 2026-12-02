// Writes UnityFS bundles holding serialized files with hand-written typetrees, the tests' only source of bundles.
// Bundle format 7 or 8, blocks stored or LZ4 (a small greedy compressor below), optional pre-compressed LZMA block;
// serialized file version 21 or 22 with its typetree, objects encoded from plain values by the typetree.
import { COMMON_STRINGS } from "../../src/unity/typetree";

export interface NodeSpec {
  type: string;
  name: string;
  /** metaFlag 0x4000: align to 4 bytes after the field */
  align?: boolean;
  /** typeFlags 1: the node itself is an array (children: size, data) */
  array?: boolean;
  children?: NodeSpec[];
}

const leaf = (type: string) => (name: string, align = false): NodeSpec => ({ type, name, align });
const arrayOf = (data: NodeSpec, align: boolean): NodeSpec => ({
  type: "Array",
  name: "Array",
  array: true,
  align,
  children: [{ type: "int", name: "size" }, { ...data, name: "data" }],
});

export const T = {
  bool: leaf("bool"),
  u8: leaf("UInt8"),
  i16: leaf("SInt16"),
  u16: leaf("UInt16"),
  int: leaf("int"),
  u32: leaf("unsigned int"),
  i64: leaf("SInt64"),
  u64: leaf("UInt64"),
  float: leaf("float"),
  double: leaf("double"),
  string: (name: string): NodeSpec => ({ type: "string", name, children: [arrayOf({ type: "char", name: "data" }, true)] }),
  vector: (name: string, data: NodeSpec, align = true): NodeSpec => ({ type: "vector", name, children: [arrayOf(data, align)] }),
  map: (name: string, first: NodeSpec, second: NodeSpec): NodeSpec => ({
    type: "map",
    name,
    children: [arrayOf({ type: "pair", name: "data", children: [{ ...first, name: "first" }, { ...second, name: "second" }] }, true)],
  }),
  pptr: (name: string, target: string): NodeSpec => ({
    type: `PPtr<${target}>`,
    name,
    children: [{ type: "int", name: "m_FileID" }, { type: "SInt64", name: "m_PathID" }],
  }),
  typeless: (name: string): NodeSpec => ({
    type: "TypelessData",
    name,
    array: true,
    align: true,
    children: [{ type: "int", name: "size" }, { type: "UInt8", name: "data" }],
  }),
  pair: (name: string, first: NodeSpec, second: NodeSpec): NodeSpec => ({
    type: "pair",
    name,
    children: [{ ...first, name: "first" }, { ...second, name: "second" }],
  }),
  struct: (type: string, name: string, children: NodeSpec[], align = false): NodeSpec => ({ type, name, children, align }),
};

class Writer {
  private buf = new Uint8Array(256);
  private view = new DataView(this.buf.buffer);
  pos = 0;
  constructor(public little = true) {}

  private room(n: number) {
    if (this.pos + n <= this.buf.length) return;
    let size = this.buf.length * 2;
    while (size < this.pos + n) size *= 2;
    const next = new Uint8Array(size);
    next.set(this.buf);
    this.buf = next;
    this.view = new DataView(next.buffer);
  }
  u8(v: number) {
    this.room(1);
    this.view.setUint8(this.pos++, v);
  }
  i8(v: number) {
    this.room(1);
    this.view.setInt8(this.pos++, v);
  }
  u16(v: number) {
    this.room(2);
    this.view.setUint16(this.pos, v, this.little);
    this.pos += 2;
  }
  i16(v: number) {
    this.room(2);
    this.view.setInt16(this.pos, v, this.little);
    this.pos += 2;
  }
  u32(v: number) {
    this.room(4);
    this.view.setUint32(this.pos, v, this.little);
    this.pos += 4;
  }
  i32(v: number) {
    this.room(4);
    this.view.setInt32(this.pos, v, this.little);
    this.pos += 4;
  }
  i64(v: bigint) {
    this.room(8);
    this.view.setBigInt64(this.pos, v, this.little);
    this.pos += 8;
  }
  u64(v: bigint) {
    this.room(8);
    this.view.setBigUint64(this.pos, v, this.little);
    this.pos += 8;
  }
  f32(v: number) {
    this.room(4);
    this.view.setFloat32(this.pos, v, this.little);
    this.pos += 4;
  }
  f64(v: number) {
    this.room(8);
    this.view.setFloat64(this.pos, v, this.little);
    this.pos += 8;
  }
  bytes(b: Uint8Array) {
    this.room(b.length);
    this.buf.set(b, this.pos);
    this.pos += b.length;
  }
  cstring(s: string) {
    this.bytes(new TextEncoder().encode(s));
    this.u8(0);
  }
  align(n: number, base = 0) {
    while ((this.pos - base) % n) this.u8(0);
  }
  done(): Uint8Array {
    return this.buf.slice(0, this.pos);
  }
}

// ---- object values -------------------------------------------------------------------------------------------------

function writeValue(w: Writer, node: NodeSpec, value: unknown): void {
  const kids = node.children ?? [];
  const writeArray = (arr: NodeSpec, items: unknown) => {
    const data = arr.children![1]!;
    const list = items instanceof Uint8Array ? [...items] : (items as unknown[]);
    w.i32(list.length);
    for (const item of list) writeValue(w, data, item);
    if (arr.align) w.align(4);
  };
  switch (node.type) {
    case "bool":
      w.u8(value ? 1 : 0);
      break;
    case "UInt8":
    case "char":
      w.u8(value as number);
      break;
    case "SInt16":
      w.i16(value as number);
      break;
    case "UInt16":
      w.u16(value as number);
      break;
    case "int":
      w.i32(value as number);
      break;
    case "unsigned int":
      w.u32(value as number);
      break;
    case "SInt64":
      w.i64(value as bigint);
      break;
    case "UInt64":
      w.u64(value as bigint);
      break;
    case "float":
      w.f32(value as number);
      break;
    case "double":
      w.f64(value as number);
      break;
    case "string": {
      const b = new TextEncoder().encode(value as string);
      w.i32(b.length);
      w.bytes(b);
      if (kids[0]!.align) w.align(4);
      break;
    }
    case "pair": {
      const [first, second] = value as [unknown, unknown];
      writeValue(w, kids[0]!, first);
      writeValue(w, kids[1]!, second);
      break;
    }
    default:
      if (node.type.startsWith("PPtr<")) {
        const p = value as { fileId: number; pathId: bigint };
        w.i32(p.fileId);
        w.i64(p.pathId);
      } else if (node.array) writeArray(node, value);
      else if (kids.length === 1 && kids[0]!.array) writeArray(kids[0]!, value);
      else for (const k of kids) writeValue(w, k, (value as Record<string, unknown>)[k.name]);
  }
  if (node.align) w.align(4);
}

// ---- serialized file -----------------------------------------------------------------------------------------------

export interface TypeSpec {
  classId: number;
  root: NodeSpec;
  /** the layout hash (16 bytes; default all 0x22) */
  hash?: Uint8Array;
  /** MonoBehaviours: index into the file's script types (default 0) */
  scriptTypeIndex?: number;
}
export interface ObjectSpec {
  pathId: bigint;
  /** index into `types` */
  type: number;
  value: Record<string, unknown>;
}
export interface SerializedSpec {
  version?: 21 | 22;
  unityVersion?: string;
  bigEndian?: boolean;
  types: TypeSpec[];
  objects: ObjectSpec[];
  externals?: string[];
  /** false: stored without typetrees, as a player build's data (objects are still encoded by `root`) */
  typeTrees?: boolean;
  /** the MonoScripts of the MonoBehaviour types (local file index, path id) */
  scriptTypes?: { fileId: number; pathId: bigint }[];
}

const commonOffsets = (() => {
  const map = new Map<string, number>();
  let at = 0;
  for (const s of COMMON_STRINGS) {
    map.set(s, at);
    at += new TextEncoder().encode(s).length + 1;
  }
  return map;
})();

function writeTypeTree(w: Writer, root: NodeSpec): void {
  const flat: { node: NodeSpec; level: number }[] = [];
  const walk = (node: NodeSpec, level: number) => {
    flat.push({ node, level });
    for (const c of node.children ?? []) walk(c, level + 1);
  };
  walk(root, 0);
  const local = new Writer();
  const localOffsets = new Map<string, number>();
  const offset = (s: string) => {
    const common = commonOffsets.get(s);
    if (common !== undefined) return (common | 0x80000000) >>> 0;
    let at = localOffsets.get(s);
    if (at === undefined) {
      at = local.pos;
      localOffsets.set(s, at);
      local.cstring(s);
    }
    return at;
  };
  const nodes = flat.map(({ node, level }) => ({ node, level, type: offset(node.type), name: offset(node.name) }));
  const strings = local.done();
  w.i32(nodes.length);
  w.i32(strings.length);
  for (const [i, n] of nodes.entries()) {
    w.u16(1);
    w.u8(n.level);
    w.u8(n.node.array ? 1 : 0);
    w.u32(n.type);
    w.u32(n.name);
    w.i32(-1); // byteSize: the reader does not need it
    w.i32(i);
    w.i32(n.node.align ? 0x4000 : 0);
    w.u64(0n); // refTypeHash
  }
  w.bytes(strings);
}

export function makeSerialized(spec: SerializedSpec): Uint8Array {
  const version = spec.version ?? 22;
  const little = !spec.bigEndian;
  const headerSize = version >= 22 ? 48 : 20;
  const meta = new Writer(little);
  meta.pos = 0;
  // metadata is written as if it started at headerSize, so alignment matches absolute file positions
  const base = -headerSize;
  meta.cstring(spec.unityVersion ?? "2020.3.41f1");
  meta.i32(13); // target platform
  const trees = spec.typeTrees !== false;
  meta.u8(trees ? 1 : 0); // typetree enabled
  meta.i32(spec.types.length);
  for (const t of spec.types) {
    meta.i32(t.classId);
    meta.u8(0); // stripped
    meta.i16(t.classId === 114 ? (t.scriptTypeIndex ?? 0) : -1); // script type index
    if (t.classId === 114) meta.bytes(new Uint8Array(16).fill(0x11)); // script id
    meta.bytes(t.hash ?? new Uint8Array(16).fill(0x22)); // old type hash
    if (trees) {
      writeTypeTree(meta, t.root);
      meta.i32(0); // type dependencies
    }
  }
  const bodies = spec.objects.map((o) => {
    const w = new Writer(little);
    writeValue(w, spec.types[o.type]!.root, o.value);
    return w.done();
  });
  meta.i32(spec.objects.length);
  let dataAt = 0;
  const starts: number[] = [];
  for (const b of bodies) {
    starts.push(dataAt);
    dataAt += b.length;
    dataAt += (8 - (dataAt % 8)) % 8;
  }
  for (const [i, o] of spec.objects.entries()) {
    meta.align(4, base);
    meta.i64(o.pathId);
    if (version >= 22) meta.i64(BigInt(starts[i]!));
    else meta.u32(starts[i]!);
    meta.u32(bodies[i]!.length);
    meta.i32(o.type);
  }
  const scripts = spec.scriptTypes ?? [];
  meta.i32(scripts.length); // script types
  for (const st of scripts) {
    meta.i32(st.fileId);
    meta.align(4, base);
    meta.i64(st.pathId);
  }
  const externals = spec.externals ?? [];
  meta.i32(externals.length);
  for (const e of externals) {
    meta.cstring("");
    meta.bytes(new Uint8Array(16));
    meta.i32(0);
    meta.cstring(e);
  }
  meta.i32(0); // ref types
  meta.cstring(""); // user information
  const metadata = meta.done();
  const dataOffset = Math.ceil((headerSize + metadata.length) / 16) * 16;
  const fileSize = dataOffset + dataAt;

  const w = new Writer(false);
  if (version >= 22) {
    w.u32(0);
    w.u32(0);
    w.u32(version);
    w.u32(0);
    w.u8(little ? 0 : 1);
    w.bytes(new Uint8Array(3));
    w.u32(metadata.length);
    w.u64(BigInt(fileSize));
    w.u64(BigInt(dataOffset));
    w.u64(0n);
  } else {
    w.u32(metadata.length);
    w.u32(fileSize);
    w.u32(version);
    w.u32(dataOffset);
    w.u8(little ? 0 : 1);
    w.bytes(new Uint8Array(3));
  }
  w.bytes(metadata);
  w.align(16);
  for (const [i, b] of bodies.entries()) {
    while (w.pos < dataOffset + starts[i]!) w.u8(0);
    w.bytes(b);
  }
  while (w.pos < fileSize) w.u8(0);
  return w.done();
}

// ---- LZ4 (greedy, valid block format) -----------------------------------------------------------------------------

export function lz4Compress(src: Uint8Array): Uint8Array {
  const out = new Writer(true);
  const n = src.length;
  const table = new Map<number, number>();
  const u32 = (i: number) => (src[i]! | (src[i + 1]! << 8) | (src[i + 2]! << 16) | (src[i + 3]! << 24)) >>> 0;
  const length = (v: number) => {
    for (; v >= 255; v -= 255) out.u8(255);
    out.u8(v);
  };
  const sequence = (litStart: number, litEnd: number, offset: number, matchLen: number) => {
    const lit = litEnd - litStart;
    const m = matchLen - 4;
    out.u8((Math.min(lit, 15) << 4) | (offset ? Math.min(m, 15) : 0));
    if (lit >= 15) length(lit - 15);
    out.bytes(src.subarray(litStart, litEnd));
    if (!offset) return;
    out.u16(offset);
    if (m >= 15) length(m - 15);
  };
  let anchor = 0;
  let i = 0;
  while (i + 12 < n) {
    const key = u32(i);
    const cand = table.get(key);
    table.set(key, i);
    if (cand !== undefined && i - cand <= 0xffff && u32(cand) === key) {
      let len = 4;
      while (i + len < n - 5 && src[cand + len] === src[i + len]) len++;
      sequence(anchor, i, i - cand, len);
      i += len;
      anchor = i;
    } else i++;
  }
  sequence(anchor, n, 0, 0);
  return out.done();
}

// ---- bundle --------------------------------------------------------------------------------------------------------

export interface BundleSpec {
  format?: 7 | 8;
  unityRevision?: string;
  files: { name: string; data: Uint8Array; flags?: number }[];
  /** data blocks: stored (0) or LZ4 (2), split every `blockSize` bytes */
  compression?: 0 | 2;
  blockSize?: number;
  /** blocks info: stored (0) or LZ4 (2) */
  infoCompression?: 0 | 2;
  infoAtEnd?: boolean;
  /** flag 0x200 (2020.3.34+): blocks start on a 16-byte boundary after the blocks info */
  padAtStart?: boolean;
  /** one more file whose data is a single pre-compressed LZMA block (5 props bytes + raw stream) */
  lzmaFile?: { name: string; props: Uint8Array; stream: Uint8Array; size: number };
  /** raw value of the flags word, overriding the computed one */
  flagsOverride?: number;
}

export function makeBundle(spec: BundleSpec): Uint8Array {
  const format = spec.format ?? 8;
  const blocks: { u: number; data: Uint8Array; flags: number }[] = [];
  const nodes: { offset: number; size: number; flags: number; name: string }[] = [];
  let total = 0;
  for (const f of spec.files) {
    nodes.push({ offset: total, size: f.data.length, flags: f.flags ?? 4, name: f.name });
    total += f.data.length;
  }
  const all = new Uint8Array(total);
  let at = 0;
  for (const f of spec.files) {
    all.set(f.data, at);
    at += f.data.length;
  }
  const blockSize = spec.blockSize ?? 0x20000;
  for (let s = 0; s < total; s += blockSize) {
    const chunk = all.subarray(s, Math.min(total, s + blockSize));
    blocks.push(spec.compression === 2 ? { u: chunk.length, data: lz4Compress(chunk), flags: 2 } : { u: chunk.length, data: chunk, flags: 0 });
  }
  if (spec.lzmaFile) {
    const l = spec.lzmaFile;
    nodes.push({ offset: total, size: l.size, flags: 0, name: l.name });
    const block = new Uint8Array(5 + l.stream.length);
    block.set(l.props);
    block.set(l.stream, 5);
    blocks.push({ u: l.size, data: block, flags: 1 });
  }

  const info = new Writer(false);
  info.bytes(new Uint8Array(16));
  info.i32(blocks.length);
  for (const b of blocks) {
    info.u32(b.u);
    info.u32(b.data.length);
    info.u16(b.flags);
  }
  info.i32(nodes.length);
  for (const n of nodes) {
    info.i64(BigInt(n.offset));
    info.i64(BigInt(n.size));
    info.u32(n.flags);
    info.cstring(n.name);
  }
  const rawInfo = info.done();
  const infoBytes = spec.infoCompression === 2 ? lz4Compress(rawInfo) : rawInfo;
  const flags =
    spec.flagsOverride ?? ((spec.infoCompression ?? 0) | 0x40 | (spec.infoAtEnd ? 0x80 : 0) | (spec.padAtStart ? 0x200 : 0));

  const build = (size: number) => {
    const w = new Writer(false);
    w.cstring("UnityFS");
    w.u32(format);
    w.cstring("5.x.x");
    w.cstring(spec.unityRevision ?? (format === 7 ? "2019.4.34f1" : "2020.3.41f1"));
    w.i64(BigInt(size));
    w.u32(infoBytes.length);
    w.u32(rawInfo.length);
    w.u32(flags);
    w.align(16);
    if (!spec.infoAtEnd) {
      w.bytes(infoBytes);
      if (spec.padAtStart) w.align(16);
    }
    for (const b of blocks) w.bytes(b.data);
    if (spec.infoAtEnd) w.bytes(infoBytes);
    return w.done();
  };
  const size = build(0).length;
  return build(size);
}
