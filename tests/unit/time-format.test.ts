import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, test } from "vitest";
import { Loc } from "../../src/content/loc";
import { formatTimeLeft } from "../../src/ui/time-format";

const loc = new Loc(new Map([["TIME_SUFFIX_DAY", "d"], ["TIME_SUFFIX_HOUR", "h"], ["TIME_SUFFIX_MINUTE", "m"], ["TIME_SUFFIX_SECOND", "s"]]));

describe("formatTimeLeft", () => {
  test("the two largest units with a value, unpadded", () => {
    expect(formatTimeLeft(6 * 86400 + 21 * 3600 + 59 * 60, loc)).toBe("6d 21h");
    expect(formatTimeLeft(86400, loc)).toBe("1d 0h");
    expect(formatTimeLeft(3 * 3600 + 5 * 60 + 9, loc)).toBe("3h 5m");
    expect(formatTimeLeft(4 * 60 + 10, loc)).toBe("4m 10s");
    expect(formatTimeLeft(12.9, loc)).toBe("12s");
    expect(formatTimeLeft(-5, loc)).toBe("0s");
  });
});

// Every duration on screen goes through formatTimeLeft, and is shown as it returns it: the original formats them in one
// place (unpadded numbers, its Loc suffixes, lower case in English) and the label's own case style applies after.
describe("durations are formatted in one place", () => {
  const SRC = join(__dirname, "../../src");
  const files = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === "gen" ? [] : files(join(dir, e.name))) : /\.ts$/.test(e.name) ? [join(dir, e.name)] : []));
  const sources = files(SRC).map((f) => ({ f: relative(SRC, f), text: readFileSync(f, "utf8") }));

  /** lines that build a duration themselves or change the case of a formatted one */
  function handRolled(f: string, text: string): string[] {
    if (f === join("ui", "time-format.ts")) return [];
    return text.split("\n").flatMap((line, i) =>
      /TIME_SUFFIX_/.test(line) || /formatTimeLeft\((?:[^()]|\([^()]*\))*\)\s*\.\s*to(?:Upper|Lower)Case\(/.test(line) ? [`${f}:${i + 1}: ${line.trim()}`] : [],
    );
  }

  test("no screen builds a duration from the time suffixes or changes a formatted duration's case", () => {
    // Fix: call formatTimeLeft (src/ui/time-format.ts) and show its text as is; a label whose style sets upper case
    // (TMP style bit 16) is upper-cased when drawn, so the screen never needs to.
    expect(sources.flatMap(({ f, text }) => handRolled(f, text))).toEqual([]);
  });

  test("the check catches both", () => {
    expect(handRolled("a.ts", 'x = formatTimeLeft(t - now, loc).toUpperCase();\ny = loc.t("TIME_SUFFIX_DAY");\nz = formatTimeLeft(t, loc);')).toEqual([
      "a.ts:1: x = formatTimeLeft(t - now, loc).toUpperCase();",
      'a.ts:2: y = loc.t("TIME_SUFFIX_DAY");',
    ]);
  });
});
