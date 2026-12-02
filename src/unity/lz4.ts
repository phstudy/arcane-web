// LZ4 block decoder (the LZ4 block format: sequences of a token, literals, a 2-byte offset and a match length).
// Bundles use it for LZ4 and LZ4HC blocks (the same format; HC only compresses harder).

export class Lz4Error extends Error {
  override name = "Lz4Error";
}

/** Decodes into `out`, which must have exactly the uncompressed size. */
export function decodeLz4Into(src: Uint8Array, out: Uint8Array): Uint8Array {
  const n = src.length;
  const outSize = out.length;
  let ip = 0;
  let op = 0;
  const truncated = () => new Lz4Error(`lz4: block is truncated at ${ip} of ${n}`);
  for (;;) {
    if (ip >= n) throw truncated();
    const token = src[ip++]!;
    let lit = token >>> 4;
    if (lit === 15) {
      let b: number;
      do {
        if (ip >= n) throw truncated();
        b = src[ip++]!;
        lit += b;
      } while (b === 255);
    }
    if (ip + lit > n) throw truncated();
    if (op + lit > outSize) throw new Lz4Error(`lz4: output overruns ${outSize} bytes`);
    out.set(src.subarray(ip, ip + lit), op);
    ip += lit;
    op += lit;
    if (ip === n) break; // the last sequence has literals only
    if (ip + 2 > n) throw truncated();
    const offset = src[ip]! | (src[ip + 1]! << 8);
    ip += 2;
    if (offset === 0 || offset > op) throw new Lz4Error(`lz4: bad offset ${offset} at output ${op}`);
    let len = (token & 15) + 4;
    if ((token & 15) === 15) {
      let b: number;
      do {
        if (ip >= n) throw truncated();
        b = src[ip++]!;
        len += b;
      } while (b === 255);
    }
    if (op + len > outSize) throw new Lz4Error(`lz4: output overruns ${outSize} bytes`);
    const from = op - offset;
    if (offset >= len && len > 32) out.copyWithin(op, from, from + len);
    else for (let i = 0; i < len; i++) out[op + i] = out[from + i]!;
    op += len;
  }
  if (op !== outSize) throw new Lz4Error(`lz4: decoded ${op} bytes, expected ${outSize}`);
  return out;
}

export function decodeLz4Block(src: Uint8Array, outSize: number): Uint8Array {
  return decodeLz4Into(src, new Uint8Array(outSize));
}
