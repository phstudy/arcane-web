// Builds small zips for tests (node side). Normal zips come from fflate; `zip64Zip` writes the Zip64 form
// (sizes and offsets in the Zip64 extra field, Zip64 end records) that fflate does not write, the way large
// archives carry them. CRCs come from node's zlib, independent of the code under test.
import { crc32 } from "node:zlib";
import { deflateSync, zipSync, type Zippable } from "fflate";

export interface TestEntry {
  name: string;
  data: Uint8Array;
  method: "store" | "deflate";
}

export function fflateZip(entries: TestEntry[]): Uint8Array {
  const files: Zippable = {};
  for (const e of entries) files[e.name] = [e.data, { level: e.method === "store" ? 0 : 6 }];
  return zipSync(files);
}

const U32_MAX = 0xffffffff;

/** Every entry and the end of central directory in Zip64 form (all 32-bit fields 0xFFFFFFFF). */
export function zip64Zip(entries: TestEntry[]): Uint8Array {
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = new TextEncoder().encode(e.name);
    const body = e.method === "store" ? e.data : deflateSync(e.data);
    const crc = crc32(e.data) >>> 0;
    const extra = zip64Extra([e.data.length, body.length]);
    const local = header(30, (v) => {
      v.setUint32(0, 0x04034b50, true);
      v.setUint16(4, 45, true);
      v.setUint16(6, 0x0800, true);
      v.setUint16(8, e.method === "store" ? 0 : 8, true);
      v.setUint32(14, crc, true);
      v.setUint32(18, U32_MAX, true);
      v.setUint32(22, U32_MAX, true);
      v.setUint16(26, name.length, true);
      v.setUint16(28, extra.length, true);
    });
    parts.push(local, name, extra, body);
    const cextra = zip64Extra([e.data.length, body.length, offset]);
    central.push(
      header(46, (v) => {
        v.setUint32(0, 0x02014b50, true);
        v.setUint16(4, 45, true);
        v.setUint16(6, 45, true);
        v.setUint16(8, 0x0800, true);
        v.setUint16(10, e.method === "store" ? 0 : 8, true);
        v.setUint32(16, crc, true);
        v.setUint32(20, U32_MAX, true);
        v.setUint32(24, U32_MAX, true);
        v.setUint16(28, name.length, true);
        v.setUint16(30, cextra.length, true);
        v.setUint32(42, U32_MAX, true);
      }),
      name,
      cextra,
    );
    offset += local.length + name.length + extra.length + body.length;
  }
  const cdSize = central.reduce((n, p) => n + p.length, 0);
  const eocd64At = offset + cdSize;
  const eocd64 = header(56, (v) => {
    v.setUint32(0, 0x06064b50, true);
    v.setBigUint64(4, 44n, true);
    v.setUint16(12, 45, true);
    v.setUint16(14, 45, true);
    v.setBigUint64(24, BigInt(entries.length), true);
    v.setBigUint64(32, BigInt(entries.length), true);
    v.setBigUint64(40, BigInt(cdSize), true);
    v.setBigUint64(48, BigInt(offset), true);
  });
  const locator = header(20, (v) => {
    v.setUint32(0, 0x07064b50, true);
    v.setBigUint64(8, BigInt(eocd64At), true);
    v.setUint32(16, 1, true);
  });
  const eocd = header(22, (v) => {
    v.setUint32(0, 0x06054b50, true);
    v.setUint16(8, 0xffff, true);
    v.setUint16(10, 0xffff, true);
    v.setUint32(12, U32_MAX, true);
    v.setUint32(16, U32_MAX, true);
  });
  return concat([...parts, ...central, eocd64, locator, eocd]);
}

function zip64Extra(values: number[]): Uint8Array {
  return header(4 + 8 * values.length, (v) => {
    v.setUint16(0, 0x0001, true);
    v.setUint16(2, 8 * values.length, true);
    values.forEach((x, i) => v.setBigUint64(4 + 8 * i, BigInt(x), true));
  });
}

function header(size: number, fill: (v: DataView) => void): Uint8Array {
  const b = new Uint8Array(size);
  fill(new DataView(b.buffer));
  return b;
}

export function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** Deterministic pseudo-random bytes (incompressible enough to exercise multi-chunk streams). */
export function bytes(n: number, seed = 1): Uint8Array {
  const out = new Uint8Array(n);
  let x = seed >>> 0 || 1;
  for (let i = 0; i < n; i++) {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    out[i] = x & 0xff;
  }
  return out;
}
