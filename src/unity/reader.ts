// Byte reader over a Uint8Array with switchable endianness (bundle and serialized-file headers are big-endian,
// serialized metadata and objects follow the file's endian flag). Reads past the end throw RangeError (DataView).

const utf8 = new TextDecoder("utf-8", { fatal: false });

export class ByteReader {
  readonly view: DataView;
  pos = 0;

  constructor(
    readonly bytes: Uint8Array,
    public little = false,
  ) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  get length(): number {
    return this.bytes.length;
  }

  u8(): number {
    return this.view.getUint8(this.pos++);
  }
  i8(): number {
    return this.view.getInt8(this.pos++);
  }
  bool(): boolean {
    return this.view.getUint8(this.pos++) !== 0;
  }
  u16(): number {
    const v = this.view.getUint16(this.pos, this.little);
    this.pos += 2;
    return v;
  }
  i16(): number {
    const v = this.view.getInt16(this.pos, this.little);
    this.pos += 2;
    return v;
  }
  u32(): number {
    const v = this.view.getUint32(this.pos, this.little);
    this.pos += 4;
    return v;
  }
  i32(): number {
    const v = this.view.getInt32(this.pos, this.little);
    this.pos += 4;
    return v;
  }
  i64(): bigint {
    const v = this.view.getBigInt64(this.pos, this.little);
    this.pos += 8;
    return v;
  }
  u64(): bigint {
    const v = this.view.getBigUint64(this.pos, this.little);
    this.pos += 8;
    return v;
  }
  /** a 64-bit size or offset as a number; throws above 2^53 */
  u64Number(): number {
    const v = this.u64();
    if (v > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError(`64-bit value ${v} is too large`);
    return Number(v);
  }
  f32(): number {
    const v = this.view.getFloat32(this.pos, this.little);
    this.pos += 4;
    return v;
  }
  f64(): number {
    const v = this.view.getFloat64(this.pos, this.little);
    this.pos += 8;
    return v;
  }
  /** a view (no copy) of the next n bytes */
  take(n: number): Uint8Array {
    if (n < 0 || this.pos + n > this.bytes.length) throw new RangeError(`needs ${n} bytes at ${this.pos} of ${this.bytes.length}`);
    const out = this.bytes.subarray(this.pos, this.pos + n);
    this.pos += n;
    return out;
  }
  /** UTF-8 text of the next n bytes */
  text(n: number): string {
    return utf8.decode(this.take(n));
  }
  /** a NUL-terminated UTF-8 string */
  cstring(): string {
    const end = this.bytes.indexOf(0, this.pos);
    if (end < 0) throw new RangeError(`unterminated string at ${this.pos}`);
    const s = utf8.decode(this.bytes.subarray(this.pos, end));
    this.pos = end + 1;
    return s;
  }
  /** pads to a multiple of n from the start of the bytes */
  align(n: number): void {
    const r = this.pos % n;
    if (r) this.pos += n - r;
  }
}
