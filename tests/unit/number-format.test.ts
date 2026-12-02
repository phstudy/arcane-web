import { describe, expect, test } from "vitest";
import { abbreviated, fraction, grouped, itemFraction, percent } from "../../src/ui/number-format";

// Numbers as the original's labels show them (English): grouped digits, the stats popup's two-decimal percentages,
// counts abbreviated from a level on ("4.75 M") and "have / need" fractions.

describe("grouped", () => {
  test("a separator every three digits, no abbreviation, a leading minus", () => {
    expect(grouped(0)).toBe("0");
    expect(grouped(999)).toBe("999");
    expect(grouped(1000)).toBe("1,000");
    expect(grouped(1234567)).toBe("1,234,567");
    expect(grouped(-45678)).toBe("-45,678");
    expect(grouped(12345678901234n)).toBe("12,345,678,901,234");
  });
  test("a fraction is cut towards zero (whole-number stats)", () => {
    expect(grouped(1234.9)).toBe("1,234");
    expect(grouped(-1.5)).toBe("-1");
  });
});

describe("percent", () => {
  test("times 100, two decimals, a space before the sign", () => {
    expect(percent(1.5)).toBe("150.00 %");
    expect(percent(0.05)).toBe("5.00 %");
    expect(percent(0.123456)).toBe("12.35 %");
    expect(percent(0)).toBe("0.00 %");
  });
  test("thousands are grouped", () => {
    expect(percent(12.5)).toBe("1,250.00 %");
  });
});

describe("abbreviated", () => {
  test("below the level's unit: grouped digits", () => {
    expect(abbreviated(999_999, "millions")).toBe("999,999");
    expect(abbreviated(999, "thousands")).toBe("999");
  });
  test("the largest unit the level allows, two decimals cut, trailing zeros dropped, a space before the letter", () => {
    expect(abbreviated(4_750_000, "millions")).toBe("4.75 M");
    expect(abbreviated(4_759_999, "millions")).toBe("4.75 M");
    expect(abbreviated(1_500_000, "millions")).toBe("1.5 M");
    expect(abbreviated(2_000_000, "millions")).toBe("2 M");
    expect(abbreviated(4_050_000, "millions")).toBe("4.05 M");
    expect(abbreviated(12_345_678, "millions")).toBe("12.34 M");
    expect(abbreviated(3_210_000_000, "millions")).toBe("3.21 B");
    expect(abbreviated(25_300, "thousands")).toBe("25.3 K");
    expect(abbreviated(-4_750_000, "millions")).toBe("-4.75 M");
  });
  test("by default from millions, as the labels count; a cost button from thousands (a raid tier's start cost)", () => {
    expect(abbreviated(20_000)).toBe("20,000");
    expect(abbreviated(4_750_000n)).toBe("4.75 M");
    expect([30_000, 100_000, 1_500, 1_999, 2_500_000, 999].map((n) => abbreviated(n, "thousands"))).toEqual(["30 K", "100 K", "1.5 K", "1.99 K", "2.5 M", "999"]);
  });
});

describe("fraction", () => {
  test("have / need, each abbreviated from millions on", () => {
    expect(fraction(12, 15)).toBe("12 / 15");
    expect(fraction(1234, 100)).toBe("1,234 / 100");
    expect(fraction(4_750_000, 10_000_000)).toBe("4.75 M / 10 M");
  });
});

describe("item fraction", () => {
  test("the count held is coloured while it is short of the need", () => {
    expect(itemFraction(0, 50)).toBe("<#FF4274>0</color> / 50");
    expect(itemFraction(3548, 5000)).toBe("<#FF4274>3,548</color> / 5,000");
    expect(itemFraction(50, 50)).toBe("50 / 50");
    expect(itemFraction(60n, 50n)).toBe("60 / 50");
  });
});
