// A zip written entry by entry to a sink (the web pack tool writes a file of several GB): stored or deflated entries,
// whose sizes and CRC are known when they are added, Zip64 where a size, an offset or the entry count needs it
// (APPNOTE 4.3.14-4.3.16, 4.5.3), as src/content/zip.ts reads it.

export interface ZipInput {
  name: string;
  /** the entry's bytes */
  size: number;
  crc32: number;
  /** what is stored: the bytes themselves (method 0) or their raw deflate (method 8) */
  method: 0 | 8;
  body: Uint8Array;
}

const U16_MAX = 0xffff;
const U32_MAX = 0xffffffff;
const UTF8 = 0x0800;

export class ZipWriter {
  private offset = 0;
  private readonly central: Uint8Array[] = [];
  private count = 0;

  constructor(
    private readonly sink: (chunk: Uint8Array) => Promise<void>,
    /** Zip64 fields for every entry and the end records (tests: the large form without large data) */
    private readonly forceZip64 = false,
  ) {}

  /** bytes written so far */
  get written(): number {
    return this.offset;
  }

  async add(e: ZipInput): Promise<void> {
    const name = new TextEncoder().encode(e.name);
    const big = this.forceZip64 || e.size >= U32_MAX || e.body.length >= U32_MAX;
    const bigOffset = this.forceZip64 || this.offset >= U32_MAX;
    // local header: Zip64 sizes in its extra field when large
    const localExtra = big ? zip64Extra([e.size, e.body.length]) : new Uint8Array(0);
    const local = new Uint8Array(30 + name.length + localExtra.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, big ? 45 : 20, true);
    lv.setUint16(6, UTF8, true);
    lv.setUint16(8, e.method, true);
    lv.setUint32(14, e.crc32 >>> 0, true);
    lv.setUint32(18, big ? U32_MAX : e.body.length, true);
    lv.setUint32(22, big ? U32_MAX : e.size, true);
    lv.setUint16(26, name.length, true);
    lv.setUint16(28, localExtra.length, true);
    local.set(name, 30);
    local.set(localExtra, 30 + name.length);
    // central entry: the Zip64 extra holds only the fields set to 0xFFFFFFFF, in the order size, compressed, offset
    const extraFields = [...(big ? [e.size, e.body.length] : []), ...(bigOffset ? [this.offset] : [])];
    const cExtra = extraFields.length ? zip64Extra(extraFields) : new Uint8Array(0);
    const c = new Uint8Array(46 + name.length + cExtra.length);
    const cv = new DataView(c.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 45, true);
    cv.setUint16(6, big || bigOffset ? 45 : 20, true);
    cv.setUint16(8, UTF8, true);
    cv.setUint16(10, e.method, true);
    cv.setUint32(16, e.crc32 >>> 0, true);
    cv.setUint32(20, big ? U32_MAX : e.body.length, true);
    cv.setUint32(24, big ? U32_MAX : e.size, true);
    cv.setUint16(28, name.length, true);
    cv.setUint16(30, cExtra.length, true);
    cv.setUint32(42, bigOffset ? U32_MAX : this.offset, true);
    c.set(name, 46);
    c.set(cExtra, 46 + name.length);
    this.central.push(c);
    this.count++;
    await this.write(local);
    await this.write(e.body);
  }

  /** Writes the central directory and the end records. */
  async finish(): Promise<void> {
    const cdStart = this.offset;
    for (const c of this.central) await this.write(c);
    const cdSize = this.offset - cdStart;
    const zip64 = this.forceZip64 || this.count >= U16_MAX || cdStart >= U32_MAX || cdSize >= U32_MAX;
    if (zip64) {
      const recAt = this.offset;
      const rec = new Uint8Array(56);
      const rv = new DataView(rec.buffer);
      rv.setUint32(0, 0x06064b50, true);
      rv.setBigUint64(4, 44n, true);
      rv.setUint16(12, 45, true);
      rv.setUint16(14, 45, true);
      rv.setBigUint64(24, BigInt(this.count), true);
      rv.setBigUint64(32, BigInt(this.count), true);
      rv.setBigUint64(40, BigInt(cdSize), true);
      rv.setBigUint64(48, BigInt(cdStart), true);
      await this.write(rec);
      const loc = new Uint8Array(20);
      const lv = new DataView(loc.buffer);
      lv.setUint32(0, 0x07064b50, true);
      lv.setBigUint64(8, BigInt(recAt), true);
      lv.setUint32(16, 1, true);
      await this.write(loc);
    }
    const end = new Uint8Array(22);
    const ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, zip64 ? U16_MAX : this.count, true);
    ev.setUint16(10, zip64 ? U16_MAX : this.count, true);
    ev.setUint32(12, zip64 ? U32_MAX : cdSize, true);
    ev.setUint32(16, zip64 ? U32_MAX : cdStart, true);
    await this.write(end);
  }

  private async write(b: Uint8Array): Promise<void> {
    await this.sink(b);
    this.offset += b.length;
  }
}

function zip64Extra(values: number[]): Uint8Array {
  const out = new Uint8Array(4 + 8 * values.length);
  const v = new DataView(out.buffer);
  v.setUint16(0, 0x0001, true);
  v.setUint16(2, 8 * values.length, true);
  values.forEach((n, i) => v.setBigUint64(4 + 8 * i, BigInt(n), true));
  return out;
}
