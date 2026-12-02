// An AudioClip's data is an FMOD sound bank (FSB5) holding one sample. A browser plays neither of its codecs as
// stored, so each becomes a file it decodes itself (decodeAudioData):
//
//   Vorbis    an Ogg Vorbis file. The bank keeps the audio packets (each a u16 length and its bytes) and the CRC-32 of
//             the setup header, not the header: the header is the one libvorbis's encoder writes for the stream's
//             quality, channels and rate (vorbis-setups.bin, made by tools/vorbis-setups). The identification and
//             comment headers are written here; each packet's granule position follows from its block size.
//   IMA ADPCM a 16-bit PCM WAV file: Xbox IMA ADPCM, 36-byte blocks per channel (a 4-byte header with the first sample
//             and the step index, then 32 bytes of nibbles, low nibble first: 64 samples a block, measured against
//             the vendor library's own decoding).
//
// Format details follow python-fsb5 (MIT) and vgmstream (ISC).

export class Fsb5Error extends Error {
  override name = "Fsb5Error";
}

export const enum SoundFormat {
  Pcm16 = 2,
  ImaAdpcm = 7,
  Vorbis = 15,
}

const FREQUENCIES: Record<number, number> = { 1: 8000, 2: 11000, 3: 11025, 4: 16000, 5: 22050, 6: 24000, 7: 32000, 8: 44100, 9: 48000 };
const CHUNK_CHANNELS = 1;
const CHUNK_FREQUENCY = 2;
const CHUNK_VORBIS = 11;

export interface Fsb5Sample {
  format: number;
  channels: number;
  frequency: number;
  /** length in samples (per channel) */
  samples: number;
  /** the Vorbis setup header's CRC-32 (Vorbis only) */
  vorbisCrc?: number;
  data: Uint8Array;
}

/** The first sample of an FSB5 bank. */
export function readFsb5(bank: Uint8Array): Fsb5Sample {
  const v = new DataView(bank.buffer, bank.byteOffset, bank.byteLength);
  if (bank.length < 0x3c || v.getUint32(0, false) !== 0x46534235) throw new Fsb5Error("not an FSB5 sound bank");
  const version = v.getUint32(4, true);
  const count = v.getUint32(8, true);
  const headersSize = v.getUint32(12, true);
  const namesSize = v.getUint32(16, true);
  const dataSize = v.getUint32(20, true);
  const format = v.getUint32(24, true);
  const base = version === 0 ? 0x40 : 0x3c;
  if (count < 1) throw new Fsb5Error("the sound bank holds no sample");
  let p = base;
  const lo = v.getUint32(p, true);
  const hi = v.getUint32(p + 4, true);
  p += 8;
  let more = lo & 1;
  let frequency = FREQUENCIES[(lo >>> 1) & 15] ?? 0;
  let channels = ((lo >>> 5) & 1) + 1;
  const offset = ((lo >>> 6) | ((hi & 0x3) << 26)) * 16;
  const samples = hi >>> 2;
  let vorbisCrc: number | undefined;
  while (more) {
    const c = v.getUint32(p, true);
    p += 4;
    more = c & 1;
    const size = (c >>> 1) & 0xffffff;
    const type = c >>> 25;
    if (type === CHUNK_CHANNELS) channels = bank[p]!;
    else if (type === CHUNK_FREQUENCY) frequency = v.getUint32(p, true);
    else if (type === CHUNK_VORBIS) vorbisCrc = v.getUint32(p, true);
    p += size;
  }
  if (!frequency) throw new Fsb5Error("the sample names no sample rate");
  const dataStart = base + headersSize + namesSize;
  let end = dataStart + dataSize;
  if (count > 1) {
    // the next sample's header follows this one's chunks; its data starts where this one's ends
    end = dataStart + ((v.getUint32(p, true) >>> 6) | ((v.getUint32(p + 4, true) & 0x3) << 26)) * 16;
  }
  if (dataStart + offset > bank.length || end > bank.length) throw new Fsb5Error("the sample's data lies outside the bank");
  return { format, channels, frequency, samples, vorbisCrc, data: bank.subarray(dataStart + offset, end) };
}

// ---- IMA ADPCM → WAV ----

const IMA_STEPS = [
  7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107, 118, 130, 143, 157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544,
  598, 658, 724, 796, 876, 963, 1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894, 6484, 7132, 7845, 8630, 9493, 10442, 11487, 12635,
  13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767,
];
const IMA_INDEX = [-1, -1, -1, -1, 2, 4, 6, 8];
const BLOCK = 0x24;
const BLOCK_SAMPLES = 64;

/** Xbox IMA ADPCM (`channels` interleaved per block) as 16-bit PCM, interleaved, `samples` long. */
export function decodeXboxIma(data: Uint8Array, channels: number, samples: number): Int16Array {
  const out = new Int16Array(samples * channels);
  const block = BLOCK * channels;
  for (let b = 0, at = 0; at + block <= data.length && b * BLOCK_SAMPLES < samples; b++, at += block) {
    for (let ch = 0; ch < channels; ch++) {
      const h = at + ch * 4;
      let hist = (data[h]! | (data[h + 1]! << 8)) << 16 >> 16;
      let step = Math.min(88, data[h + 2]!);
      const first = b * BLOCK_SAMPLES;
      if (first < samples) out[first * channels + ch] = hist;
      // the header's sample is the block's first; 63 nibbles follow it (the last nibble is not played)
      for (let i = 0; i < BLOCK_SAMPLES - 1; i++) {
        // after the headers, 4 bytes (8 samples) of each channel in turn
        const group = i >> 3;
        const byte = data[at + 4 * channels + (group * channels + ch) * 4 + ((i & 7) >> 1)]!;
        const nib = i & 1 ? byte >> 4 : byte & 15;
        const s = IMA_STEPS[step]!;
        let diff = s >> 3;
        if (nib & 1) diff += s >> 2;
        if (nib & 2) diff += s >> 1;
        if (nib & 4) diff += s;
        hist = Math.max(-32768, Math.min(32767, nib & 8 ? hist - diff : hist + diff));
        step = Math.max(0, Math.min(88, step + IMA_INDEX[nib & 7]!));
        const n = first + 1 + i;
        if (n < samples) out[n * channels + ch] = hist;
      }
    }
  }
  return out;
}

/** 16-bit PCM (interleaved) as a WAV file. */
export function wavFile(pcm: Int16Array, channels: number, frequency: number): Uint8Array {
  const bytes = pcm.length * 2;
  const out = new Uint8Array(44 + bytes);
  const v = new DataView(out.buffer);
  const tag = (at: number, s: string) => [...s].forEach((c, i) => (out[at + i] = c.charCodeAt(0)));
  tag(0, "RIFF");
  v.setUint32(4, 36 + bytes, true);
  tag(8, "WAVE");
  tag(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, channels, true);
  v.setUint32(24, frequency, true);
  v.setUint32(28, frequency * channels * 2, true);
  v.setUint16(32, channels * 2, true);
  v.setUint16(34, 16, true);
  tag(36, "data");
  v.setUint32(40, bytes, true);
  for (let i = 0; i < pcm.length; i++) v.setInt16(44 + i * 2, pcm[i]!, true);
  return out;
}

// ---- Vorbis → Ogg ----

export interface VorbisSetup {
  /** log2 of the short and long block sizes */
  short: number;
  long: number;
  header: Uint8Array;
}

/**
 * The block flag of each mode of a Vorbis setup header, read from its end: after the modes comes only the framing bit,
 * and each mode is 41 bits (block flag, 16-bit window type 0, 16-bit transform type 0, 8-bit mapping) after a 6-bit
 * count. The largest count that the bits agree with is taken.
 */
export function setupModes(header: Uint8Array): boolean[] {
  const bit = (i: number) => (header[i >> 3]! >> (i & 7)) & 1;
  const bits = (from: number, n: number) => {
    let x = 0;
    for (let k = 0; k < n; k++) x |= bit(from + k) << k;
    return x;
  };
  let framing = header.length * 8 - 1;
  while (framing >= 0 && !bit(framing)) framing--;
  if (framing < 0) throw new Fsb5Error("the Vorbis setup header has no framing bit");
  const flags: boolean[] = []; // last mode first
  for (let at = framing - 41; at >= 0 && flags.length < 64; at -= 41) {
    if (bits(at + 1, 16) || bits(at + 17, 16)) break;
    flags.push(bit(at) === 1);
  }
  for (let n = flags.length; n >= 1; n--) {
    const countAt = framing - 41 * n - 6;
    if (countAt >= 0 && bits(countAt, 6) === n - 1) return flags.slice(0, n).reverse();
  }
  throw new Fsb5Error("the Vorbis setup header's modes could not be read");
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let r = i << 24;
    for (let k = 0; k < 8; k++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1;
    t[i] = r >>> 0;
  }
  return t;
})();

/** the Ogg page checksum */
export function oggCrc(bytes: Uint8Array): number {
  let crc = 0;
  for (const b of bytes) crc = ((crc << 8) ^ CRC_TABLE[((crc >>> 24) ^ b) & 255]!) >>> 0;
  return crc;
}

interface Packet {
  data: Uint8Array;
  granule: bigint;
}

/** Ogg pages of one logical stream: each header packet on pages of its own, audio packets up to ~4 kB a page. */
class OggWriter {
  private readonly pages: Uint8Array[] = [];
  private seq = 0;

  page(packets: Packet[], flags: number): void {
    const lacing: number[] = [];
    for (const p of packets) {
      let n = p.data.length;
      while (n >= 255) {
        lacing.push(255);
        n -= 255;
      }
      lacing.push(n);
    }
    if (lacing.length > 255) throw new Fsb5Error("an Ogg page with more than 255 segments");
    const body = packets.reduce((n, p) => n + p.data.length, 0);
    const out = new Uint8Array(27 + lacing.length + body);
    const v = new DataView(out.buffer);
    out.set([0x4f, 0x67, 0x67, 0x53], 0);
    out[5] = flags;
    v.setBigInt64(6, packets.length ? packets.at(-1)!.granule : -1n, true);
    v.setUint32(14, 1, true); // serial number
    v.setUint32(18, this.seq++, true);
    out[26] = lacing.length;
    out.set(lacing, 27);
    let at = 27 + lacing.length;
    for (const p of packets) {
      out.set(p.data, at);
      at += p.data.length;
    }
    v.setUint32(22, oggCrc(out), true);
    this.pages.push(out);
  }

  bytes(): Uint8Array {
    const out = new Uint8Array(this.pages.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of this.pages) {
      out.set(p, at);
      at += p.length;
    }
    return out;
  }
}

const VENDOR = "arcane-web";

function identification(channels: number, frequency: number, setup: VorbisSetup): Uint8Array {
  const out = new Uint8Array(30);
  const v = new DataView(out.buffer);
  out.set([1, 0x76, 0x6f, 0x72, 0x62, 0x69, 0x73], 0);
  out[11] = channels;
  v.setUint32(12, frequency, true);
  out[28] = setup.short | (setup.long << 4);
  out[29] = 1;
  return out;
}

function comment(): Uint8Array {
  const vendor = new TextEncoder().encode(VENDOR);
  const out = new Uint8Array(7 + 4 + vendor.length + 4 + 1);
  const v = new DataView(out.buffer);
  out.set([3, 0x76, 0x6f, 0x72, 0x62, 0x69, 0x73], 0);
  v.setUint32(7, vendor.length, true);
  out.set(vendor, 11);
  out[out.length - 1] = 1;
  return out;
}

/** page body size after which audio packets go on a new page (as libogg pages them) */
const PAGE_BODY = 4096;

/** An FSB5 Vorbis sample as an Ogg Vorbis file, with the setup header its CRC names. */
export function vorbisToOgg(sample: Fsb5Sample, setup: VorbisSetup): Uint8Array {
  const modes = setupModes(setup.header);
  const modeBits = Math.max(0, 32 - Math.clz32(modes.length - 1));
  const ogg = new OggWriter();
  ogg.page([{ data: identification(sample.channels, sample.frequency, setup), granule: 0n }], 2);
  ogg.page([{ data: comment(), granule: 0n }, { data: setup.header, granule: 0n }], 0);
  const d = sample.data;
  const packets: Packet[] = [];
  let granule = 0n;
  let prev = 0;
  for (let p = 0; p + 2 <= d.length; ) {
    const size = d[p]! | (d[p + 1]! << 8);
    if (!size || p + 2 + size > d.length) break;
    const data = d.subarray(p + 2, p + 2 + size);
    p += 2 + size;
    const mode = (data[0]! >> 1) & ((1 << modeBits) - 1);
    const block = 1 << (modes[mode] ? setup.long : setup.short);
    if (prev) granule += BigInt((prev + block) / 4);
    prev = block;
    packets.push({ data, granule });
  }
  // the last page says where the stream ends: its samples beyond the clip's length are cut
  const last = packets.at(-1);
  if (last && sample.samples && BigInt(sample.samples) < last.granule) last.granule = BigInt(sample.samples);
  let page: Packet[] = [];
  let bytes = 0;
  let segments = 0;
  for (let i = 0; i < packets.length; i++) {
    const p = packets[i]!;
    const segs = Math.floor(p.data.length / 255) + 1;
    if (page.length && (bytes + p.data.length > PAGE_BODY || segments + segs > 255)) {
      ogg.page(page, 0);
      page = [];
      bytes = 0;
      segments = 0;
    }
    page.push(p);
    bytes += p.data.length;
    segments += segs;
  }
  ogg.page(page, 4);
  return ogg.bytes();
}

/** The setup headers by CRC-32, from vorbis-setups.bin (inflated). */
export function readVorbisSetups(table: Uint8Array): Map<number, VorbisSetup> {
  const v = new DataView(table.buffer, table.byteOffset, table.byteLength);
  if (v.getUint32(0, false) !== 0x41565331) throw new Fsb5Error("not a Vorbis setup table");
  const out = new Map<number, VorbisSetup>();
  let p = 8;
  for (let i = v.getUint32(4, true); i > 0; i--) {
    const crc = v.getUint32(p, true);
    const len = v.getUint32(p + 8, true);
    out.set(crc, { short: table[p + 4]!, long: table[p + 5]!, header: table.subarray(p + 12, p + 12 + len) });
    p += 12 + len;
  }
  return out;
}

export interface PlayableAudio {
  /** "ogg": Ogg Vorbis, "wav": 16-bit PCM */
  format: "ogg" | "wav";
  data: Uint8Array;
}

/** An FSB5 bank's sample as a file a browser decodes; `setups` gives the Vorbis setup headers. */
export function playableAudio(bank: Uint8Array, setups: () => Map<number, VorbisSetup>): PlayableAudio {
  const s = readFsb5(bank);
  if (s.format === SoundFormat.Vorbis) {
    const setup = s.vorbisCrc === undefined ? undefined : setups().get(s.vorbisCrc);
    if (!setup) throw new Fsb5Error(`no Vorbis setup header has CRC-32 ${s.vorbisCrc ?? "(none)"}`);
    return { format: "ogg", data: vorbisToOgg(s, setup) };
  }
  if (s.format === SoundFormat.ImaAdpcm) return { format: "wav", data: wavFile(decodeXboxIma(s.data, s.channels, s.samples), s.channels, s.frequency) };
  if (s.format === SoundFormat.Pcm16) {
    const pcm = new Int16Array(s.samples * s.channels);
    const v = new DataView(s.data.buffer, s.data.byteOffset, s.data.byteLength);
    for (let i = 0; i < pcm.length && i * 2 + 1 < s.data.length; i++) pcm[i] = v.getInt16(i * 2, true);
    return { format: "wav", data: wavFile(pcm, s.channels, s.frequency) };
  }
  throw new Fsb5Error(`sound format ${s.format} is not supported`);
}
