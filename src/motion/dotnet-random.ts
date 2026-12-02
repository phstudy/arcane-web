// The .NET Framework's System.Random (Knuth's subtractive generator, as the engine's class library has it; its
// arithmetic is 32-bit and wraps): the same seed gives the same numbers as the game's, so choices the game makes from
// a seeded generator (which variant of a scene part shows) come out the same.

const MBIG = 2147483647;
const MSEED = 161803398;

export class DotNetRandom {
  private readonly seeds = new Array<number>(56).fill(0);
  private inext = 0;
  private inextp = 21;

  constructor(seed: number) {
    const s = seed | 0;
    // Math.Abs of the lowest int overflows: the library takes the highest instead
    const subtraction = s === -2147483648 ? MBIG : Math.abs(s);
    let mj = MSEED - subtraction;
    this.seeds[55] = mj;
    let mk = 1;
    for (let i = 1; i < 55; i++) {
      const ii = (21 * i) % 55;
      this.seeds[ii] = mk;
      mk = (mj - mk) | 0;
      if (mk < 0) mk += MBIG;
      mj = this.seeds[ii]!;
    }
    for (let k = 1; k < 5; k++) {
      for (let i = 1; i < 56; i++) {
        let v = (this.seeds[i]! - this.seeds[1 + ((i + 30) % 55)]!) | 0;
        if (v < 0) v += MBIG;
        this.seeds[i] = v;
      }
    }
  }

  private sample(): number {
    if (++this.inext >= 56) this.inext = 1;
    if (++this.inextp >= 56) this.inextp = 1;
    let v = (this.seeds[this.inext]! - this.seeds[this.inextp]!) | 0;
    if (v === MBIG) v--;
    if (v < 0) v += MBIG;
    this.seeds[this.inext] = v;
    return v;
  }

  /** a number in [0, 2147483647) */
  next(): number;
  /** a number in [0, max) (0 when max is 0) */
  next(max: number): number;
  next(max?: number): number {
    const v = this.sample();
    return max === undefined ? v : Math.trunc(v * (1 / MBIG) * max);
  }
}
