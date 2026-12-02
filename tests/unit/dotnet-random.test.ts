// The .NET generator against numbers the .NET runtime gives for the same seeds (new Random(seed).Next(), .Next(3)).
import { describe, expect, test } from "vitest";
import { DotNetRandom } from "../../src/motion/dotnet-random";

const KNOWN: [number, number[], number[]][] = [
  [0, [1559595546, 1755192844, 1649316166, 1198642031, 442452829, 1200195957], [2, 2, 2, 1, 0, 1, 2, 1]],
  [1, [534011718, 237820880, 1002897798, 1657007234, 1412011072, 929393559], [0, 0, 1, 2, 1, 1, 1, 2]],
  [42, [1434747710, 302596119, 269548474, 1122627734, 361709742, 563913476], [2, 0, 0, 1, 0, 0, 2, 1]],
  [7, [822959691, 1871007331, 1419354884, 112231158, 786909589, 1452062818], [1, 2, 1, 0, 1, 2, 0, 2]],
  [-5, [726643700, 610783965, 564707973, 1342984399, 995276750, 1993667614], [1, 0, 0, 1, 1, 2, 0, 2]],
  [-2147483648, [1559595546, 1755192844, 1649316172, 1198642031, 442452829, 1200195955], [2, 2, 2, 1, 0, 1, 2, 1]],
];

describe(".NET System.Random", () => {
  test.each(KNOWN)("seed %i", (seed, next, next3) => {
    const a = new DotNetRandom(seed);
    expect(next.map(() => a.next())).toEqual(next);
    const b = new DotNetRandom(seed);
    expect(next3.map(() => b.next(3))).toEqual(next3);
  });
});
