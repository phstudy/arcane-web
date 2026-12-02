// Raw LZMA decoder, written from the public LZMA specification (lzma-specification.txt / LzmaSpec.cpp, public
// domain): range coder, adaptive bit probabilities, literal / match / rep states. A bundle's LZMA block is 5
// properties bytes plus the raw stream with no size header; the size comes from the bundle's blocks info. The
// whole output is the dictionary (it is allocated at its final size), so there is no sliding window to wrap.

export class LzmaError extends Error {
  override name = "LzmaError";
}

const NUM_STATES = 12;
const POS_STATES_MAX = 16; // 1 << 4
const PROB_INIT = 1024; // 1 << (kNumBitModelTotalBits - 1)
const END_POS_MODEL_INDEX = 14;
const NUM_FULL_DISTANCES = 128;
const MATCH_MIN_LEN = 2;

// offsets into one probability array
const IS_MATCH = 0;
const IS_REP = IS_MATCH + NUM_STATES * POS_STATES_MAX;
const IS_REP_G0 = IS_REP + NUM_STATES;
const IS_REP_G1 = IS_REP_G0 + NUM_STATES;
const IS_REP_G2 = IS_REP_G1 + NUM_STATES;
const IS_REP0_LONG = IS_REP_G2 + NUM_STATES;
const POS_SLOT = IS_REP0_LONG + NUM_STATES * POS_STATES_MAX; // 4 length states x 6-bit trees
const SPEC_POS = POS_SLOT + 4 * 64;
const ALIGN = SPEC_POS + 1 + NUM_FULL_DISTANCES - END_POS_MODEL_INDEX;
const LEN = ALIGN + 16;
// length decoder: choice, choice2, low[16][8], mid[16][8], high[256]
const LEN_CHOICE2 = 1;
const LEN_LOW = 2;
const LEN_MID = LEN_LOW + POS_STATES_MAX * 8;
const LEN_HIGH = LEN_MID + POS_STATES_MAX * 8;
const LEN_SIZE = LEN_HIGH + 256;
const REP_LEN = LEN + LEN_SIZE;
const LITERAL = REP_LEN + LEN_SIZE;

// The range coder keeps `range` and `code` as int32 bit patterns of the specification's uint32 values, so V8 keeps
// them in small-integer registers instead of doubles; unsigned comparisons flip the sign bit first.
const SIGN = -0x80000000;
const TOP_MASK = -0x1000000; // range < 2^24 (unsigned) <=> no bits in the top byte

class Decoder {
  range = -1; // 0xFFFFFFFF
  code = 0;
  /** past the end of the input the reads yield undefined, which `|` turns into 0; the caller checks the overrun */
  inPos = 0;
  readonly probs: Uint16Array;

  constructor(
    readonly input: Uint8Array,
    literalStates: number,
  ) {
    this.probs = new Uint16Array(LITERAL + 0x300 * literalStates).fill(PROB_INIT);
    if (input.length < 5 || input[0] !== 0) throw new LzmaError("lzma: stream does not start with a range coder header");
    for (let i = 1; i < 5; i++) this.code = (this.code << 8) | input[i]!;
    this.inPos = 5;
    if (this.code === this.range) throw new LzmaError("lzma: corrupted range coder header");
  }

  bit(i: number): number {
    const probs = this.probs;
    const p = probs[i]!;
    let range = this.range;
    let code = this.code;
    const bound = Math.imul(range >>> 11, p);
    let b: number;
    if ((code ^ SIGN) < (bound ^ SIGN)) {
      range = bound;
      probs[i] = p + ((2048 - p) >>> 5);
      b = 0;
    } else {
      range = (range - bound) | 0;
      code = (code - bound) | 0;
      probs[i] = p - (p >>> 5);
      b = 1;
    }
    if ((range & TOP_MASK) === 0) {
      range <<= 8;
      code = (code << 8) | (this.input[this.inPos++] as number);
    }
    this.range = range;
    this.code = code;
    return b;
  }

  /** a literal without a match byte: an 8-bit tree, with the range coder state in locals (the hottest loop) */
  literal(base: number): number {
    const probs = this.probs;
    const input = this.input;
    let range = this.range;
    let code = this.code;
    let symbol = 1;
    do {
      const i = base + symbol;
      const p = probs[i]!;
      const bound = Math.imul(range >>> 11, p);
      if ((code ^ SIGN) < (bound ^ SIGN)) {
        range = bound;
        probs[i] = p + ((2048 - p) >>> 5);
        symbol <<= 1;
      } else {
        range = (range - bound) | 0;
        code = (code - bound) | 0;
        probs[i] = p - (p >>> 5);
        symbol = (symbol << 1) | 1;
      }
      if ((range & TOP_MASK) === 0) {
        range <<= 8;
        code = (code << 8) | (input[this.inPos++] as number);
      }
    } while (symbol < 0x100);
    this.range = range;
    this.code = code;
    return symbol - 0x100;
  }

  /** fixed-probability bits (spec: DecodeDirectBits); code < range always, so the borrow's sign tells the bit */
  direct(numBits: number): number {
    let range = this.range;
    let code = this.code;
    let res = 0;
    for (; numBits > 0; numBits--) {
      range >>>= 1;
      code = (code - range) | 0;
      const t = code >> 31; // -1 when the subtraction borrowed: bit 0
      code = (code + (range & t)) | 0;
      res = res * 2 + (t + 1);
      if ((range & TOP_MASK) === 0) {
        range <<= 8;
        code = (code << 8) | (this.input[this.inPos++] as number);
      }
    }
    this.range = range;
    this.code = code;
    return res;
  }

  tree(base: number, numBits: number): number {
    let m = 1;
    for (let i = 0; i < numBits; i++) m = (m << 1) | this.bit(base + m);
    return m - (1 << numBits);
  }

  reverseTree(base: number, numBits: number): number {
    let m = 1;
    let sym = 0;
    for (let i = 0; i < numBits; i++) {
      const b = this.bit(base + m);
      m = (m << 1) | b;
      sym |= b << i;
    }
    return sym;
  }

  len(base: number, posState: number): number {
    if (this.bit(base) === 0) return this.tree(base + LEN_LOW + posState * 8, 3);
    if (this.bit(base + LEN_CHOICE2) === 0) return 8 + this.tree(base + LEN_MID + posState * 8, 3);
    return 16 + this.tree(base + LEN_HIGH, 8);
  }

  distance(len: number): number {
    const lenState = len < 3 ? len : 3;
    const slot = this.tree(POS_SLOT + lenState * 64, 6);
    if (slot < 4) return slot;
    const numDirectBits = (slot >>> 1) - 1;
    let dist = (2 | (slot & 1)) * 2 ** numDirectBits; // may exceed 2^31: keep it a plain number
    if (slot < END_POS_MODEL_INDEX) return dist + this.reverseTree(SPEC_POS + dist - slot, numDirectBits);
    dist += this.direct(numDirectBits - 4) * 16;
    return dist + this.reverseTree(ALIGN, 4);
  }
}

/** Decodes into `out`, which must have exactly the uncompressed size. */
export function decodeLzmaInto(props: Uint8Array, data: Uint8Array, out: Uint8Array): Uint8Array {
  if (props.length !== 5) throw new LzmaError(`lzma: properties are 5 bytes, got ${props.length}`);
  let d = props[0]!;
  if (d >= 9 * 5 * 5) throw new LzmaError(`lzma: bad properties byte ${d}`);
  const lc = d % 9;
  d = (d / 9) | 0;
  const lp = d % 5;
  const pb = (d / 5) | 0;
  let dictSize = (props[1]! | (props[2]! << 8) | (props[3]! << 16) | (props[4]! << 24)) >>> 0;
  if (dictSize < 4096) dictSize = 4096;

  const outSize = out.length;
  if (outSize === 0) return out;
  const rc = new Decoder(data, 1 << (lc + lp));
  const pbMask = (1 << pb) - 1;
  const lpMask = (1 << lp) - 1;
  const litShift = 8 - lc;

  let state = 0;
  let rep0 = 0;
  let rep1 = 0;
  let rep2 = 0;
  let rep3 = 0;
  let pos = 0;

  while (pos < outSize) {
    const posState = pos & pbMask;
    if (rc.bit(IS_MATCH + (state << 4) + posState) === 0) {
      // literal
      const prev = pos > 0 ? out[pos - 1]! : 0;
      const base = LITERAL + 0x300 * (((pos & lpMask) << lc) + (prev >>> litShift));
      let symbol = 1;
      if (state >= 7) {
        let matchByte = out[pos - rep0 - 1]!;
        do {
          const matchBit = (matchByte >>> 7) & 1;
          matchByte <<= 1;
          const b = rc.bit(base + ((1 + matchBit) << 8) + symbol);
          symbol = (symbol << 1) | b;
          if (matchBit !== b) break;
        } while (symbol < 0x100);
      }
      if (symbol === 1) out[pos++] = rc.literal(base);
      else {
        while (symbol < 0x100) symbol = (symbol << 1) | rc.bit(base + symbol);
        out[pos++] = symbol - 0x100;
      }
      state = state < 4 ? 0 : state < 10 ? state - 3 : state - 6;
      continue;
    }

    let len: number;
    if (rc.bit(IS_REP + state) !== 0) {
      if (pos === 0) throw new LzmaError("lzma: corrupted stream (rep match at start)");
      if (rc.bit(IS_REP_G0 + state) === 0) {
        if (rc.bit(IS_REP0_LONG + (state << 4) + posState) === 0) {
          // short rep: one byte at rep0
          state = state < 7 ? 9 : 11;
          out[pos] = out[pos - rep0 - 1]!;
          pos++;
          continue;
        }
      } else {
        let dist: number;
        if (rc.bit(IS_REP_G1 + state) === 0) dist = rep1;
        else {
          if (rc.bit(IS_REP_G2 + state) === 0) dist = rep2;
          else {
            dist = rep3;
            rep3 = rep2;
          }
          rep2 = rep1;
        }
        rep1 = rep0;
        rep0 = dist;
      }
      len = rc.len(REP_LEN, posState);
      state = state < 7 ? 8 : 11;
    } else {
      rep3 = rep2;
      rep2 = rep1;
      rep1 = rep0;
      len = rc.len(LEN, posState);
      state = state < 7 ? 7 : 10;
      rep0 = rc.distance(len);
      if (rep0 === 0xffffffff) throw new LzmaError(`lzma: end marker after ${pos} of ${outSize} bytes`);
      if (rep0 >= pos || rep0 >= dictSize) throw new LzmaError(`lzma: corrupted stream (distance ${rep0} at ${pos})`);
    }

    len += MATCH_MIN_LEN;
    if (len > outSize - pos) throw new LzmaError(`lzma: corrupted stream (match of ${len} past the end at ${pos})`);
    const src = pos - rep0 - 1;
    if (len > 32 && rep0 + 1 >= len) {
      out.copyWithin(pos, src, src + len);
      pos += len;
    } else {
      for (let i = 0; i < len; i++) out[pos + i] = out[src + i]!;
      pos += len;
    }
  }
  if (rc.inPos > data.length) throw new LzmaError(`lzma: stream is truncated (${data.length} bytes)`);
  return out;
}

/** Decodes a raw LZMA stream with its 5 properties bytes (lc/lp/pb, dictionary size) into `outSize` bytes. */
export function decodeLzma(props: Uint8Array, data: Uint8Array, outSize: number): Uint8Array {
  return decodeLzmaInto(props, data, new Uint8Array(outSize));
}
