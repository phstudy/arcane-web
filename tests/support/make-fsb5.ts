// Writes FSB5 sound banks holding one sample, the tests' only source of them, and reads Ogg pages back.

export interface Fsb5Spec {
  format: number;
  channels: number;
  /** a rate from FSB5's table (8000 … 48000) */
  frequency: number;
  samples: number;
  vorbisCrc?: number;
  data: Uint8Array;
}

const RATE_CODES: Record<number, number> = { 8000: 1, 11000: 2, 11025: 3, 16000: 4, 22050: 5, 24000: 6, 32000: 7, 44100: 8, 48000: 9 };

export function makeFsb5(s: Fsb5Spec): Uint8Array {
  const chunks: Uint8Array[] = [];
  if (s.vorbisCrc !== undefined) {
    const c = new Uint8Array(4 + 8);
    const v = new DataView(c.buffer);
    v.setUint32(0, (8 << 1) | (11 << 25), true);
    v.setUint32(4, s.vorbisCrc, true);
    chunks.push(c);
  }
  const header = new Uint8Array(8 + chunks.reduce((n, c) => n + c.length, 0));
  const hv = new DataView(header.buffer);
  const lo = (chunks.length ? 1 : 0) | (RATE_CODES[s.frequency]! << 1) | ((s.channels - 1) << 5);
  hv.setUint32(0, lo, true);
  hv.setUint32(4, s.samples << 2, true);
  let at = 8;
  for (const c of chunks) {
    header.set(c, at);
    at += c.length;
  }
  const out = new Uint8Array(0x3c + header.length + s.data.length);
  const v = new DataView(out.buffer);
  out.set([0x46, 0x53, 0x42, 0x35], 0);
  v.setUint32(4, 1, true);
  v.setUint32(8, 1, true);
  v.setUint32(12, header.length, true);
  v.setUint32(16, 0, true);
  v.setUint32(20, s.data.length, true);
  v.setUint32(24, s.format, true);
  out.set(header, 0x3c);
  out.set(s.data, 0x3c + header.length);
  return out;
}

/** Bits written least significant first, as Vorbis packs them. */
export class BitWriter {
  private readonly bytes: number[] = [];
  private n = 0;
  write(value: number, bits: number): this {
    for (let i = 0; i < bits; i++, this.n++) {
      if (!(this.n & 7)) this.bytes.push(0);
      if ((value >>> i) & 1) this.bytes[this.bytes.length - 1]! |= 1 << (this.n & 7);
    }
    return this;
  }
  done(): Uint8Array {
    return Uint8Array.from(this.bytes);
  }
}

export interface OggPage {
  flags: number;
  granule: bigint;
  seq: number;
  crc: number;
  /** the page with its CRC field zeroed */
  unsummed: Uint8Array;
  packets: Uint8Array[];
  /** the last segment's packet continues on the next page */
  open: boolean;
}

export function readOggPages(file: Uint8Array): OggPage[] {
  const out: OggPage[] = [];
  for (let p = 0; p < file.length; ) {
    const v = new DataView(file.buffer, file.byteOffset + p);
    if (String.fromCharCode(...file.subarray(p, p + 4)) !== "OggS") throw new Error(`no page at ${p}`);
    const nseg = file[p + 26]!;
    const lacing = file.subarray(p + 27, p + 27 + nseg);
    const bodyLen = lacing.reduce((a, b) => a + b, 0);
    const end = p + 27 + nseg + bodyLen;
    const unsummed = file.slice(p, end);
    unsummed.fill(0, 22, 26);
    const packets: Uint8Array[] = [];
    let at = p + 27 + nseg;
    let len = 0;
    for (const l of lacing) {
      len += l;
      if (l < 255) {
        packets.push(file.subarray(at, at + len));
        at += len;
        len = 0;
      }
    }
    out.push({ flags: file[p + 5]!, granule: v.getBigInt64(6, true), seq: v.getUint32(18, true), crc: v.getUint32(22, true), unsummed, packets, open: len > 0 });
    p = end;
  }
  return out;
}
