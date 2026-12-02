// A baked record: one asset call's result (plain data with typed arrays, bigints, Maps) as one file, read back as the
// same value. Typed arrays are stored as raw bytes after a JSON header (the same array twice is stored once and comes
// back as one array); an RGBA image inside it ({ width, height, rgba } with 4 bytes per pixel: a 3D texture) is stored
// as an image file (image.ts) and comes back as the codec decodes it ({ width, height, rgba } or { width, height,
// bitmap }).
//
//   "ABR1" | u32 LE header length | header JSON | the chunks, each at a 4-byte boundary
//
// The header is { v: the value with placeholders, c: [[kind, offset, length], ...] }: {$a: i} a typed array (chunk i,
// kind its constructor's name), {$p: i} an image's pixels (chunk i a PNG or WebP, kind the array's constructor), {$n: "123"}
// a bigint, {$f: "NaN"} NaN or ±Infinity, {$u: 0} undefined, {$m: [[k, v], ...]} a Map, {$o: {...}} a plain object
// whose keys start with "$". As a structured clone, an object comes back a plain object with its own fields (a class
// instance loses its class).
import type { FilePixels, ImageCodec } from "./image";

const MAGIC = 0x31524241; // "ABR1" little endian

export class RecordError extends Error {
  override name = "RecordError";
}

const ARRAYS = {
  Int8Array,
  Uint8Array,
  Uint8ClampedArray,
  Int16Array,
  Uint16Array,
  Int32Array,
  Uint32Array,
  Float32Array,
  Float64Array,
  BigInt64Array,
  BigUint64Array,
} as const;
type ArrayKind = keyof typeof ARRAYS;
type Typed = InstanceType<(typeof ARRAYS)[ArrayKind]>;
type Chunk = [kind: string, offset: number, length: number];

const kindOf = (a: ArrayBufferView): ArrayKind | undefined => {
  const name = a.constructor.name as ArrayKind;
  return ARRAYS[name] && a instanceof ARRAYS[name] ? name : undefined;
};

function isImage(o: Record<string, unknown>): o is { width: number; height: number; rgba: Uint8Array | Uint8ClampedArray } {
  const { width, height, rgba } = o;
  return (
    typeof width === "number" &&
    typeof height === "number" &&
    width > 0 &&
    height > 0 &&
    (rgba instanceof Uint8Array || rgba instanceof Uint8ClampedArray) &&
    rgba.length === width * height * 4
  );
}

/** `value` as a record file. */
export async function encodeRecord(value: unknown, images: Pick<ImageCodec, "encode">): Promise<Uint8Array> {
  const chunks: { kind: string; bytes: Uint8Array | Promise<Uint8Array> }[] = [];
  const seen = new Map<ArrayBufferView, number>();
  const add = (a: ArrayBufferView, kind: string, bytes: () => Uint8Array | Promise<Uint8Array>) => {
    let i = seen.get(a);
    if (i === undefined) {
      i = chunks.push({ kind, bytes: bytes() }) - 1;
      seen.set(a, i);
    }
    return i;
  };
  const walk = (v: unknown, path: string): unknown => {
    if (v === undefined) return { $u: 0 };
    if (v === null || typeof v === "string" || typeof v === "boolean") return v;
    if (typeof v === "number") return Number.isFinite(v) ? v : { $f: String(v) }; // NaN, ±Infinity (JSON has none)
    if (typeof v === "bigint") return { $n: v.toString() };
    if (ArrayBuffer.isView(v)) {
      const kind = kindOf(v);
      if (!kind) throw new RecordError(`${path}: ${v.constructor.name} cannot be stored`);
      return { $a: add(v, kind, () => new Uint8Array(v.buffer, v.byteOffset, v.byteLength).slice()) };
    }
    if (Array.isArray(v)) return v.map((x, i) => walk(x, `${path}[${i}]`));
    if (v instanceof Map) return { $m: [...v].map(([k, x], i) => [walk(k, `${path}<key ${i}>`), walk(x, `${path}<${i}>`)]) };
    // as a structured clone does: an object's own fields (a class instance comes back a plain object), other kinds refused
    if (typeof v !== "object" || v instanceof Set || v instanceof Date || v instanceof RegExp || v instanceof ArrayBuffer || v instanceof Blob) {
      throw new RecordError(`${path}: ${typeof v === "object" ? (v as object).constructor.name : typeof v} cannot be stored`);
    }
    const o = v as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(o)) {
      if (k === "rgba" && isImage(o)) {
        const rgba = o.rgba;
        out[k] = { $p: add(rgba, kindOf(rgba)!, () => images.encode({ width: o.width, height: o.height, rgba }, "model")) };
      } else out[k] = walk(x, `${path}.${k}`);
    }
    return Object.keys(o).some((k) => k.startsWith("$")) ? { $o: out } : out;
  };
  const v = walk(value, "value");
  const bytes = await Promise.all(chunks.map((c) => Promise.resolve(c.bytes)));
  const c: Chunk[] = [];
  const head0 = new TextEncoder().encode(JSON.stringify({ v, c: chunks.map((x, i) => [x.kind, 0, bytes[i]!.length]) }));
  // the offsets depend on the header's length: lay the chunks out after a header with room for the offsets' digits
  const pad = (n: number) => (n + 3) & ~3;
  let headLen = head0.length + chunks.length * 12;
  let at = pad(8 + headLen);
  for (let i = 0; i < chunks.length; i++) {
    c.push([chunks[i]!.kind, at, bytes[i]!.length]);
    at = pad(at + bytes[i]!.length);
  }
  let head = new TextEncoder().encode(JSON.stringify({ v, c }));
  if (head.length > headLen) throw new RecordError("record header grew past its room"); // offsets have at most 12 more digits each
  head = Uint8Array.from({ length: headLen }, (_, i) => head[i] ?? 0x20); // padded with spaces (valid JSON)
  const out = new Uint8Array(at);
  const view = new DataView(out.buffer);
  view.setUint32(0, MAGIC, true);
  view.setUint32(4, headLen, true);
  out.set(head, 8);
  c.forEach(([, o], i) => out.set(bytes[i]!, o));
  return out;
}

/** A record file's value, with what to transfer: its typed arrays' buffers (each its own), its images' bitmaps. */
export async function decodeRecord(file: Uint8Array, images: Pick<ImageCodec, "decode">): Promise<{ value: unknown; transfer: Transferable[] }> {
  if (file.length < 8) throw new RecordError("record too short");
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  if (view.getUint32(0, true) !== MAGIC) throw new RecordError("not a baked record");
  const headLen = view.getUint32(4, true);
  if (8 + headLen > file.length) throw new RecordError("record header past its end");
  const { v, c } = JSON.parse(new TextDecoder().decode(file.subarray(8, 8 + headLen))) as { v: unknown; c: Chunk[] };
  const bytes = (i: number) => {
    const ch = c[i];
    if (!ch || ch[1] + ch[2] > file.length) throw new RecordError(`chunk ${i} past the record's end`);
    return file.subarray(ch[1], ch[1] + ch[2]);
  };
  const arrays = new Map<number, Typed>();
  const array = (i: number, data: Uint8Array): Typed => {
    let a = arrays.get(i);
    if (!a) {
      const Ctor = ARRAYS[c[i]![0] as ArrayKind];
      if (!Ctor) throw new RecordError(`chunk ${i}: unknown array kind ${c[i]![0]}`);
      const buf = data.slice().buffer;
      a = new Ctor(buf, 0, buf.byteLength / Ctor.BYTES_PER_ELEMENT);
      arrays.set(i, a);
    }
    return a;
  };
  // the images first (async), then the synchronous walk
  const decoded = new Map<number, FilePixels | null>();
  const findImages = (x: unknown): void => {
    if (Array.isArray(x)) x.forEach(findImages);
    else if (x && typeof x === "object") {
      const o = x as Record<string, unknown>;
      const single = Object.keys(o).length === 1;
      if (single && typeof o.$p === "number") decoded.set(o.$p, null);
      else if (single && o.$o && typeof o.$o === "object") for (const y of Object.values(o.$o)) findImages(y);
      else for (const y of Object.values(o)) findImages(y);
    }
  };
  findImages(v);
  await Promise.all([...decoded.keys()].map(async (i) => decoded.set(i, await images.decode(bytes(i)))));
  const bitmaps: ImageBitmap[] = [];
  const walk = (x: unknown): unknown => {
    if (Array.isArray(x)) return x.map(walk);
    if (!x || typeof x !== "object") return x;
    const o = x as Record<string, unknown>;
    const keys = Object.keys(o);
    if (keys.length === 1) {
      if (typeof o.$a === "number") return array(o.$a, bytes(o.$a));
      if (typeof o.$n === "string") return BigInt(o.$n);
      if (typeof o.$f === "string") return Number(o.$f);
      if (o.$u === 0) return undefined;
      if (Array.isArray(o.$m)) return new Map((o.$m as [unknown, unknown][]).map(([k, y]) => [walk(k), walk(y)]));
      if (o.$o && typeof o.$o === "object") return plain(o.$o as Record<string, unknown>);
    }
    return plain(o);
  };
  const plain = (o: Record<string, unknown>) => {
    const out: Record<string, unknown> = {};
    for (const [k, y] of Object.entries(o)) {
      const p = k === "rgba" && y && typeof y === "object" && Object.keys(y).length === 1 ? (y as { $p?: unknown }).$p : undefined;
      if (typeof p !== "number") {
        out[k] = walk(y);
        continue;
      }
      // an image: its pixels as decoded (RGBA bytes in the field, or a bitmap in place of the field)
      const px = decoded.get(p)!;
      if (px.bitmap) {
        out.bitmap = px.bitmap;
        bitmaps.push(px.bitmap);
      } else out[k] = array(p, px.rgba);
    }
    return out;
  };
  const value = walk(v);
  return { value, transfer: [...[...arrays.values()].map((a) => a.buffer as ArrayBuffer), ...new Set(bitmaps)] };
}
