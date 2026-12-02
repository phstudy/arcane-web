// PNG for baked images: 8-bit RGBA, non-interlaced, one IDAT. The encoder picks each row's filter by the smallest
// sum of absolute differences (the usual heuristic); the decoder reads only what the encoder writes (any filter, any
// number of IDAT chunks). Deflate is injected: Node's zlib in the web pack tool, the browser's compression streams in
// the worker, so both write the same bytes' meaning (not necessarily the same bytes).

/** zlib-format deflate and inflate (RFC 1950), as PNG's IDAT holds */
export interface Deflate {
  deflate(data: Uint8Array): Promise<Uint8Array>;
  inflate(data: Uint8Array): Promise<Uint8Array>;
}

export class PngError extends Error {
  override name = "PngError";
}

const SIGNATURE = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10);

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(parts: Uint8Array[]): number {
  let c = 0xffffffff;
  for (const p of parts) for (let i = 0; i < p.length; i++) c = CRC_TABLE[(c ^ p[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const v = new DataView(out.buffer);
  v.setUint32(0, data.length);
  const t = new TextEncoder().encode(type);
  out.set(t, 4);
  out.set(data, 8);
  v.setUint32(8 + data.length, crc32([t, data]));
  return out;
}

const paeth = (a: number, b: number, c: number) => {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
};

/** Filters the rows (4 bytes per pixel), each with the filter that leaves the smallest sum of absolute values. */
function filterRows(rgba: Uint8Array, width: number, height: number): Uint8Array {
  const row = width * 4;
  const out = new Uint8Array((row + 1) * height);
  const trial = new Uint8Array(row);
  const zero = new Uint8Array(row);
  for (let y = 0; y < height; y++) {
    const cur = rgba.subarray(y * row, (y + 1) * row);
    const up = y ? rgba.subarray((y - 1) * row, y * row) : zero;
    let best = -1;
    let bestSum = Infinity;
    const at = y * (row + 1);
    for (let f = 0; f < 5; f++) {
      let sum = 0;
      for (let i = 0; i < row; i++) {
        const a = i >= 4 ? cur[i - 4]! : 0;
        const b = up[i]!;
        const c = i >= 4 ? up[i - 4]! : 0;
        const x = cur[i]!;
        const v = (f === 0 ? x : f === 1 ? x - a : f === 2 ? x - b : f === 3 ? x - ((a + b) >> 1) : x - paeth(a, b, c)) & 0xff;
        trial[i] = v;
        sum += v < 128 ? v : 256 - v;
        if (sum >= bestSum) break;
      }
      if (sum < bestSum) {
        bestSum = sum;
        best = f;
        out[at] = f;
        out.set(trial, at + 1);
      }
    }
    if (best < 0) throw new PngError("no filter chosen"); // unreachable: filter 0 always finishes
  }
  return out;
}

/** RGBA pixels (top row first) as a PNG file. */
export async function encodePng(rgba: Uint8Array, width: number, height: number, z: Pick<Deflate, "deflate">): Promise<Uint8Array> {
  if (width <= 0 || height <= 0 || rgba.length !== width * height * 4) throw new PngError(`${rgba.length} bytes are not ${width}x${height} RGBA`);
  const ihdr = new Uint8Array(13);
  const v = new DataView(ihdr.buffer);
  v.setUint32(0, width);
  v.setUint32(4, height);
  ihdr.set([8, 6, 0, 0, 0], 8); // 8-bit, RGBA, deflate, adaptive filtering, no interlace
  const idat = await z.deflate(filterRows(rgba, width, height));
  const parts = [SIGNATURE, chunk("IHDR", ihdr), chunk("IDAT", idat), chunk("IEND", new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/** A PNG this module wrote (8-bit RGBA, not interlaced) as RGBA pixels, top row first. */
export async function decodePng(png: Uint8Array, z: Pick<Deflate, "inflate">): Promise<{ width: number; height: number; rgba: Uint8Array }> {
  if (png.length < 8 || SIGNATURE.some((b, i) => png[i] !== b)) throw new PngError("not a PNG");
  const v = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let width = 0;
  let height = 0;
  const idat: Uint8Array[] = [];
  for (let p = 8; p + 12 <= png.length; ) {
    const len = v.getUint32(p);
    const type = String.fromCharCode(...png.subarray(p + 4, p + 8));
    const data = png.subarray(p + 8, p + 8 + len);
    if (type === "IHDR") {
      width = v.getUint32(p + 8);
      height = v.getUint32(p + 12);
      const [depth, color, , , interlace] = data.subarray(8, 13);
      if (depth !== 8 || color !== 6 || interlace !== 0) throw new PngError(`PNG not 8-bit RGBA non-interlaced (depth ${depth}, colour ${color}, interlace ${interlace})`);
    } else if (type === "IDAT") idat.push(data);
    else if (type === "IEND") break;
    p += 12 + len;
  }
  if (!width || !height || !idat.length) throw new PngError("PNG without header or data");
  const joined = new Uint8Array(idat.reduce((n, d) => n + d.length, 0));
  let o = 0;
  for (const d of idat) {
    joined.set(d, o);
    o += d.length;
  }
  const raw = await z.inflate(joined);
  const row = width * 4;
  if (raw.length < (row + 1) * height) throw new PngError("PNG data too short");
  const out = new Uint8Array(row * height);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (row + 1)]!;
    if (f > 4) throw new PngError(`PNG filter ${f}`);
    const src = raw.subarray(y * (row + 1) + 1, (y + 1) * (row + 1));
    const at = y * row;
    for (let i = 0; i < row; i++) {
      const a = i >= 4 ? out[at + i - 4]! : 0;
      const b = y ? out[at - row + i]! : 0;
      const c = y && i >= 4 ? out[at - row + i - 4]! : 0;
      const x = src[i]!;
      out[at + i] = (f === 0 ? x : f === 1 ? x + a : f === 2 ? x + b : f === 3 ? x + ((a + b) >> 1) : x + paeth(a, b, c)) & 0xff;
    }
  }
  return { width, height, rgba: out };
}

/** Deflate over the platform's compression streams (browser, worker, Node). */
export const streamDeflate: Deflate = {
  deflate: (data) => through(new CompressionStream("deflate"), data),
  inflate: (data) => through(new DecompressionStream("deflate"), data),
};

async function through(stream: CompressionStream | DecompressionStream, data: Uint8Array): Promise<Uint8Array> {
  const out = new Response(new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(stream));
  return new Uint8Array(await out.arrayBuffer());
}
