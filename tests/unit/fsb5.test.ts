import { describe, expect, it } from "vitest";
import { decodeXboxIma, oggCrc, playableAudio, readFsb5, setupModes, vorbisToOgg, type VorbisSetup } from "../../src/unity/fsb5";
import { vorbisSetups } from "../../src/unity/vorbis-setups";
import { BitWriter, makeFsb5, readOggPages } from "../support/make-fsb5";

/** a setup header whose only content the converter reads is its modes: [count-1:6][per mode 41 bits][framing 1] */
function setupHeader(flags: boolean[], lead = 0b1011): Uint8Array {
  const w = new BitWriter().write(lead, 7).write(flags.length - 1, 6);
  for (const f of flags) w.write(f ? 1 : 0, 1).write(0, 16).write(0, 16).write(0, 8);
  return w.write(1, 1).done();
}

/** an audio packet of mode `mode` (1 mode bit) and some payload */
const packet = (mode: number, size: number) => Uint8Array.from({ length: size }, (_, i) => (i ? i & 255 : mode << 1));

function fsbVorbisData(packets: Uint8Array[]): Uint8Array {
  const out: number[] = [];
  for (const p of packets) out.push(p.length & 255, p.length >> 8, ...p);
  out.push(0, 0);
  return Uint8Array.from(out);
}

describe("FSB5 banks", () => {
  it("reads a sample's format, channels, rate, length and Vorbis CRC", () => {
    const bank = makeFsb5({ format: 15, channels: 2, frequency: 48000, samples: 1234, vorbisCrc: 0xdeadbeef, data: Uint8Array.of(1, 2, 3) });
    const s = readFsb5(bank);
    expect({ ...s, data: [...s.data] }).toEqual({ format: 15, channels: 2, frequency: 48000, samples: 1234, vorbisCrc: 0xdeadbeef, data: [1, 2, 3] });
  });

  it("refuses what is not a bank", () => {
    expect(() => readFsb5(new Uint8Array(100))).toThrow(/not an FSB5/);
  });
});

describe("IMA ADPCM", () => {
  it("decodes Xbox blocks: the header's sample first, then the nibbles from its step, low nibble first, cut to the sample count", () => {
    const block = new Uint8Array(36);
    new DataView(block.buffer).setInt16(0, 1000, true); // predictor 1000, step index 0 (step 7)
    block[4] = 0x44; // +7 → 1007 (index 2, step 9); +10 → 1017 (index 4, step 11)
    block[5] = 0x0c; // −12 → 1005 (index 6, step 13); then nibble 0: +1 → 1006 (index 5)
    const pcm = decodeXboxIma(block, 1, 10);
    expect([...pcm.slice(0, 5)]).toEqual([1000, 1007, 1017, 1005, 1006]);
    expect(pcm.length).toBe(10);
  });

  it("becomes a 16-bit PCM WAV file", () => {
    const bank = makeFsb5({ format: 7, channels: 1, frequency: 22050, samples: 64, data: new Uint8Array(36) });
    const out = playableAudio(bank, () => new Map());
    expect(out.format).toBe("wav");
    const v = new DataView(out.data.buffer);
    expect(String.fromCharCode(...out.data.subarray(0, 4), ...out.data.subarray(8, 12))).toBe("RIFFWAVE");
    expect([v.getUint16(22, true), v.getUint32(24, true), v.getUint16(34, true), v.getUint32(40, true)]).toEqual([1, 22050, 16, 128]);
  });
});

describe("Vorbis to Ogg", () => {
  const setup: VorbisSetup = { short: 8, long: 11, header: setupHeader([false, true]) };

  it("reads the modes' block flags from the end of a setup header", () => {
    expect(setupModes(setupHeader([false, true]))).toEqual([false, true]);
    expect(setupModes(setupHeader([true, false, true], 0))).toEqual([true, false, true]);
  });

  it("pages the headers alone, then the packets, with granule positions from their block sizes", () => {
    const packets = [packet(0, 10), packet(1, 300), packet(1, 20), packet(0, 5)];
    const bank = makeFsb5({ format: 15, channels: 1, frequency: 44100, samples: 100000, vorbisCrc: 7, data: fsbVorbisData(packets) });
    const pages = readOggPages(vorbisToOgg(readFsb5(bank), setup));
    expect(pages.map((p) => p.flags)).toEqual([2, 0, 4]);
    expect(pages.map((p) => p.seq)).toEqual([0, 1, 2]);
    for (const p of pages) expect(p.crc).toBe(oggCrc(p.unsummed));
    const [id, headers, audio] = pages as [(typeof pages)[0], (typeof pages)[0], (typeof pages)[0]];
    expect(id.packets).toHaveLength(1);
    expect(id.packets[0]![0]).toBe(1);
    expect(id.packets[0]![28]).toBe(8 | (11 << 4));
    expect(headers.packets[0]![0]).toBe(3);
    expect([...headers.packets[1]!]).toEqual([...setup.header]);
    expect(audio.packets.map((p) => p.length)).toEqual([10, 300, 20, 5]);
    // 256, 2048, 2048, 256: 0, then +(256+2048)/4, +(2048+2048)/4, +(2048+256)/4
    expect(audio.granule).toBe(BigInt(576 + 1024 + 576));
  });

  it("ends the stream at the clip's length", () => {
    const bank = makeFsb5({ format: 15, channels: 1, frequency: 44100, samples: 1500, vorbisCrc: 7, data: fsbVorbisData([packet(1, 4), packet(1, 4), packet(1, 4)]) });
    expect(readOggPages(vorbisToOgg(readFsb5(bank), setup)).at(-1)!.granule).toBe(1500n);
  });

  it("starts a new page past 4 kB of packets", () => {
    const packets = Array.from({ length: 12 }, () => packet(0, 500));
    const bank = makeFsb5({ format: 15, channels: 1, frequency: 44100, samples: 99999, vorbisCrc: 7, data: fsbVorbisData(packets) });
    const pages = readOggPages(vorbisToOgg(readFsb5(bank), setup)).slice(2);
    expect(pages.map((p) => p.packets.length)).toEqual([8, 4]);
    expect(pages.every((p) => !p.open)).toBe(true);
    expect(pages[0]!.granule).toBe(7n * 128n);
  });

  it("names the CRC it has no setup header for", () => {
    const bank = makeFsb5({ format: 15, channels: 1, frequency: 44100, samples: 1, vorbisCrc: 99, data: fsbVorbisData([packet(0, 3)]) });
    expect(() => playableAudio(bank, () => new Map())).toThrow(/CRC-32 99/);
  });

  it("has a setup header for each table entry: a short and a long mode, one mode where both blocks are one size", async () => {
    const setups = await vorbisSetups();
    expect(setups.size).toBe(164);
    for (const s of setups.values()) {
      expect(setupModes(s.header)).toEqual(s.short === s.long ? [false] : [false, true]);
      expect(s.short >= 6 && s.long <= 13 && s.short <= s.long).toBe(true);
    }
  });
});
