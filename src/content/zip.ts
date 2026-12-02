// Zip reader over a Blob (a File the player picked): reads the central directory from the end and streams one entry at
// a time from its own byte range, so a multi-GB content set is never held in memory. STORED and DEFLATE entries,
// Zip64 sizes and offsets (APPNOTE 4.3.14-4.3.16, 4.5.3).

export interface ZipEntry {
  name: string;
  /** 0 stored, 8 deflate */
  method: number;
  compressedSize: number;
  size: number;
  crc32: number;
  localHeaderOffset: number;
}

const EOCD = 0x06054b50;
const EOCD64 = 0x06064b50;
const EOCD64_LOCATOR = 0x07064b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
const U16_MAX = 0xffff;
const U32_MAX = 0xffffffff;
const EOCD_SIZE = 22;
const MAX_COMMENT = 0xffff;

export class ZipError extends Error {
  override name = "ZipError";
}

async function read(blob: Blob, start: number, end: number): Promise<DataView> {
  if (start < 0 || end > blob.size || start > end) throw new ZipError(`zip is truncated (needs bytes ${start}-${end} of ${blob.size})`);
  return new DataView(await blob.slice(start, end).arrayBuffer());
}

function u64(v: DataView, at: number): number {
  const n = v.getBigUint64(at, true);
  if (n > BigInt(Number.MAX_SAFE_INTEGER)) throw new ZipError("zip offset out of range");
  return Number(n);
}

export async function listEntries(blob: Blob): Promise<ZipEntry[]> {
  const tailStart = Math.max(0, blob.size - EOCD_SIZE - MAX_COMMENT);
  const tail = await read(blob, tailStart, blob.size);
  let eocd = -1;
  for (let i = tail.byteLength - EOCD_SIZE; i >= 0; i--) {
    if (tail.getUint32(i, true) === EOCD && i + EOCD_SIZE + tail.getUint16(i + 20, true) === tail.byteLength) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new ZipError("not a zip, or the zip is truncated (no end of central directory)");
  let count = tail.getUint16(eocd + 10, true);
  let cdSize = tail.getUint32(eocd + 12, true);
  let cdOffset = tail.getUint32(eocd + 16, true);
  if (count === U16_MAX || cdSize === U32_MAX || cdOffset === U32_MAX) {
    const locAt = tailStart + eocd - 20;
    const loc = await read(blob, locAt, locAt + 20);
    if (loc.getUint32(0, true) !== EOCD64_LOCATOR) throw new ZipError("zip lacks its Zip64 end of central directory locator");
    const recAt = u64(loc, 8);
    const rec = await read(blob, recAt, recAt + 56);
    if (rec.getUint32(0, true) !== EOCD64) throw new ZipError("zip lacks its Zip64 end of central directory");
    count = u64(rec, 32);
    cdSize = u64(rec, 40);
    cdOffset = u64(rec, 48);
  }
  const cd = await read(blob, cdOffset, cdOffset + cdSize);
  const names = new TextDecoder();
  const out: ZipEntry[] = [];
  let p = 0;
  for (let i = 0; i < count; i++) {
    if (p + 46 > cd.byteLength || cd.getUint32(p, true) !== CENTRAL) throw new ZipError(`zip central directory is damaged (entry ${i})`);
    const nameLen = cd.getUint16(p + 28, true);
    const extraLen = cd.getUint16(p + 30, true);
    const commentLen = cd.getUint16(p + 32, true);
    const entry: ZipEntry = {
      name: names.decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nameLen)),
      method: cd.getUint16(p + 10, true),
      crc32: cd.getUint32(p + 16, true),
      compressedSize: cd.getUint32(p + 20, true),
      size: cd.getUint32(p + 24, true),
      localHeaderOffset: cd.getUint32(p + 42, true),
    };
    applyZip64Extra(entry, new DataView(cd.buffer, cd.byteOffset + p + 46 + nameLen, extraLen));
    out.push(entry);
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

/** The Zip64 extra field holds, in this order, only the fields whose 32-bit value is 0xFFFFFFFF. */
function applyZip64Extra(e: ZipEntry, extra: DataView): void {
  const wanted = (["size", "compressedSize", "localHeaderOffset"] as const).filter((k) => e[k] === U32_MAX);
  if (!wanted.length) return;
  for (let q = 0; q + 4 <= extra.byteLength; ) {
    const id = extra.getUint16(q, true);
    const len = extra.getUint16(q + 2, true);
    if (id === 0x0001) {
      wanted.forEach((k, i) => {
        if (8 * i + 8 > len) throw new ZipError(`zip entry ${e.name}: short Zip64 extra field`);
        e[k] = u64(extra, q + 4 + 8 * i);
      });
      return;
    }
    q += 4 + len;
  }
  throw new ZipError(`zip entry ${e.name}: missing Zip64 extra field`);
}

let openEntries = 0;
let peakOpenEntries = 0;

/** How many entry streams were open at once since the last reset (the importer reads one entry at a time). */
export function entryStreamStats(reset = false): { peakOpenEntries: number } {
  const stats = { peakOpenEntries };
  if (reset) peakOpenEntries = openEntries;
  return stats;
}

/** The entry's uncompressed bytes, read from its own byte range only; errors on a wrong length or CRC. */
export function entryStream(blob: Blob, entry: ZipEntry): ReadableStream<Uint8Array> {
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let crc = U32_MAX;
  let length = 0;
  let open = true;
  openEntries++;
  peakOpenEntries = Math.max(peakOpenEntries, openEntries);
  const close = () => {
    if (open) openEntries--;
    open = false;
  };
  return new ReadableStream<Uint8Array>({
    async pull(ctrl) {
      try {
        if (!reader) {
          const local = await read(blob, entry.localHeaderOffset, entry.localHeaderOffset + 30);
          if (local.getUint32(0, true) !== LOCAL) throw new ZipError(`zip entry ${entry.name}: bad local header`);
          const start = entry.localHeaderOffset + 30 + local.getUint16(26, true) + local.getUint16(28, true);
          if (start + entry.compressedSize > blob.size) throw new ZipError(`zip entry ${entry.name} is truncated`);
          let raw: ReadableStream<Uint8Array> = blob.slice(start, start + entry.compressedSize).stream();
          if (entry.method === 8) raw = raw.pipeThrough(new DecompressionStream("deflate-raw") as unknown as TransformStream<Uint8Array, Uint8Array>);
          else if (entry.method !== 0) throw new ZipError(`zip entry ${entry.name}: unsupported compression method ${entry.method}`);
          reader = raw.getReader();
        }
        const { done, value } = await reader.read();
        if (done) {
          if (length !== entry.size) throw new ZipError(`zip entry ${entry.name}: ${length} bytes, expected ${entry.size}`);
          if ((crc ^ U32_MAX) >>> 0 !== entry.crc32) throw new ZipError(`zip entry ${entry.name}: CRC mismatch (damaged zip)`);
          close();
          ctrl.close();
          return;
        }
        length += value.length;
        if (length > entry.size) throw new ZipError(`zip entry ${entry.name}: longer than ${entry.size} bytes`);
        crc = crc32Update(crc, value);
        ctrl.enqueue(value);
      } catch (e) {
        close();
        void reader?.cancel().catch(() => {});
        throw e;
      }
    },
    async cancel(reason) {
      close();
      await reader?.cancel(reason);
    },
  });
}

const CRC_TABLE = (() => {
  // slicing-by-4 tables: four bytes per step
  const t = new Uint32Array(4 * 256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  for (let n = 0; n < 256; n++) {
    let c = t[n]!;
    for (let s = 1; s < 4; s++) {
      c = t[c & 0xff]! ^ (c >>> 8);
      t[s * 256 + n] = c >>> 0;
    }
  }
  return t;
})();

function crc32Update(crc: number, b: Uint8Array): number {
  const t = CRC_TABLE;
  let c = crc >>> 0;
  let i = 0;
  const end4 = b.length - (b.length & 3);
  for (; i < end4; i += 4) {
    c ^= b[i]! | (b[i + 1]! << 8) | (b[i + 2]! << 16) | (b[i + 3]! << 24);
    c = t[768 + (c & 0xff)]! ^ t[512 + ((c >>> 8) & 0xff)]! ^ t[256 + ((c >>> 16) & 0xff)]! ^ t[c >>> 24]!;
  }
  for (; i < b.length; i++) c = t[(c ^ b[i]!) & 0xff]! ^ (c >>> 8);
  return c >>> 0;
}
