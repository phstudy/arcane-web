// UnityFS asset bundle (formats 6-8): a big-endian header, a blocks info (data block sizes and compression, then the
// file table), and the data blocks, whose concatenated output holds the files. Blocks are stored, LZMA or LZ4/LZ4HC.

import { decodeLz4Into } from "./lz4";
import { decodeLzmaInto } from "./lzma";
import { ByteReader } from "./reader";

export class BundleError extends Error {
  override name = "BundleError";
}

export interface BundleFile {
  name: string;
  /** a view into the bundle's decompressed data */
  data: Uint8Array;
  /** node flags; 4 = a serialized file */
  flags: number;
}

export interface Bundle {
  /** the engine revision, e.g. 2020.3.41f1 */
  unityVersion: string;
  files: BundleFile[];
}

const SIGNATURE = [...new TextEncoder().encode("UnityFS\0")];
const COMPRESSION_MASK = 0x3f;
const INFO_AT_END = 0x80;
/** since 2020.3.34 / 2021.3.2 / 2022.1.1: the blocks start on a 16-byte boundary after the blocks info */
const PADDING_AT_START = 0x200;
/** before those versions 0x200 meant encryption; after, 0x400 / 0x1000 */
const OLD_ENCRYPTION = 0x200;
const NEW_ENCRYPTION = 0x1400;

/** true when the revision uses the newer flag meanings (0x200 = padding at start) */
function newFlags(revision: string): boolean {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(revision);
  if (!m) return true;
  const [major, minor, patch] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const atLeast = (b: number, c: number) => minor > b || (minor === b && patch >= c);
  if (major < 2020) return false;
  if (major === 2020) return atLeast(3, 34);
  if (major === 2021) return atLeast(3, 2);
  if (major === 2022) return atLeast(1, 1);
  return true;
}

function decompress(src: Uint8Array, out: Uint8Array, compression: number, what: string): void {
  switch (compression) {
    case 0:
      if (src.length !== out.length) throw new BundleError(`${what}: stored size ${src.length} != ${out.length}`);
      out.set(src);
      return;
    case 1:
      if (src.length < 5) throw new BundleError(`${what}: LZMA block too short`);
      decodeLzmaInto(src.subarray(0, 5), src.subarray(5), out);
      return;
    case 2:
    case 3:
      decodeLz4Into(src, out);
      return;
    default:
      throw new BundleError(`${what}: unsupported compression ${compression}`);
  }
}

export function parseBundle(bytes: Uint8Array): Bundle {
  const r = new ByteReader(bytes, false);
  if (!SIGNATURE.every((b, i) => bytes[i] === b)) throw new BundleError("not a UnityFS bundle (no UnityFS signature)");
  r.pos = SIGNATURE.length;
  const format = r.u32();
  if (format < 6 || format > 8) throw new BundleError(`unsupported UnityFS format ${format}`);
  r.cstring(); // player version, "5.x.x"
  const unityVersion = r.cstring();
  const size = r.u64Number();
  if (size > bytes.length) throw new BundleError(`bundle is truncated (${bytes.length} of ${size} bytes)`);
  const infoSize = r.u32();
  const infoRawSize = r.u32();
  const flags = r.u32();
  const isNew = newFlags(unityVersion);
  if (flags & (isNew ? NEW_ENCRYPTION : OLD_ENCRYPTION)) throw new BundleError("encrypted bundles are not supported");
  if (format >= 7) r.align(16);

  let infoBytes: Uint8Array;
  if (flags & INFO_AT_END) {
    if (infoSize > bytes.length - r.pos) throw new BundleError("bundle is truncated (blocks info)");
    infoBytes = bytes.subarray(bytes.length - infoSize);
  } else {
    infoBytes = r.take(infoSize);
    if (isNew && flags & PADDING_AT_START) r.align(16);
  }
  const info = new Uint8Array(infoRawSize);
  decompress(infoBytes, info, flags & COMPRESSION_MASK, "blocks info");

  const ir = new ByteReader(info, false);
  ir.take(16); // hash of the uncompressed data
  const blocks: { size: number; packed: number; flags: number }[] = [];
  for (let n = ir.i32(); n > 0; n--) blocks.push({ size: ir.u32(), packed: ir.u32(), flags: ir.u16() });
  const nodes: { offset: number; size: number; flags: number; name: string }[] = [];
  for (let n = ir.i32(); n > 0; n--) nodes.push({ offset: ir.u64Number(), size: ir.u64Number(), flags: ir.u32(), name: ir.cstring() });

  const total = blocks.reduce((n, b) => n + b.size, 0);
  let data: Uint8Array;
  const only = blocks[0];
  if (blocks.length === 1 && only && (only.flags & COMPRESSION_MASK) === 0) {
    data = r.take(only.packed); // stored: no copy
    if (only.packed !== only.size) throw new BundleError(`block 0: stored size ${only.packed} != ${only.size}`);
  } else {
    data = new Uint8Array(total);
    let at = 0;
    for (const [i, b] of blocks.entries()) {
      if (b.packed > bytes.length - r.pos) throw new BundleError(`bundle is truncated (block ${i})`);
      decompress(r.take(b.packed), data.subarray(at, at + b.size), b.flags & COMPRESSION_MASK, `block ${i}`);
      at += b.size;
    }
  }

  const files = nodes.map((n) => {
    if (n.offset + n.size > total) throw new BundleError(`file ${n.name} lies outside the bundle data`);
    return { name: n.name, data: data.subarray(n.offset, n.offset + n.size), flags: n.flags };
  });
  return { unityVersion, files };
}
