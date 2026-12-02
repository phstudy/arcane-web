// Numbers as the original's labels show them, in English: digits grouped by three ("1,234,567"), percentages with two
// decimals and a space before the sign ("150.00 %"), counts abbreviated from a chosen unit on ("4.75 M": the unit's
// whole part, then at most two decimals of the next three digits, cut, trailing zeros dropped) and "have / need"
// fractions.

const SEPARATOR = ",";
const UNITS = [
  { level: "quintillions", div: 10n ** 18n, letter: "Qi" },
  { level: "quadrillions", div: 10n ** 15n, letter: "Qa" },
  { level: "trillions", div: 10n ** 12n, letter: "T" },
  { level: "billions", div: 10n ** 9n, letter: "B" },
  { level: "millions", div: 10n ** 6n, letter: "M" },
  { level: "thousands", div: 10n ** 3n, letter: "K" },
] as const;
/** the smallest unit a number is abbreviated in (larger ones are used when the number reaches them) */
export type Abbreviation = (typeof UNITS)[number]["level"];

const whole = (n: number | bigint): bigint => (typeof n === "bigint" ? n : BigInt(Math.trunc(n)));

/** Digits grouped by three, a leading minus; a fraction is cut towards zero. */
export function grouped(n: number | bigint): string {
  const v = whole(n);
  const digits = (v < 0n ? -v : v).toString();
  const out = digits.replace(/\B(?=(\d{3})+(?!\d))/g, SEPARATOR);
  return v < 0n ? `-${out}` : out;
}

/** A fraction as a percentage: times 100, two decimals (rounded), grouped, a space before "%". */
export function percent(v: number): string {
  const [int, dec] = (v * 100).toFixed(2).split(".") as [string, string];
  return `${grouped(BigInt(int))}.${dec} %`;
}

/**
 * Abbreviated in the largest unit it reaches, down to `level` (by default millions, as the original's labels count:
 * "20,000", "4.75 M"); below that, grouped.
 */
export function abbreviated(n: number | bigint, level: Abbreviation = "millions"): string {
  const v = whole(n);
  const abs = v < 0n ? -v : v;
  const last = UNITS.findIndex((u) => u.level === level);
  const unit = UNITS.slice(0, last + 1).find((u) => abs >= u.div);
  if (!unit) return grouped(v);
  const int = abs / unit.div;
  const decimals = ((abs % unit.div) * 1000n) / unit.div / 10n; // the next three digits, the last cut
  const dec = decimals.toString().padStart(2, "0").replace(/0+$/, "");
  return `${v < 0n ? "-" : ""}${int}${dec ? `.${dec}` : ""} ${unit.letter}`;
}

/** "have / need", each abbreviated from `level` on. */
export function fraction(have: number | bigint, need: number | bigint, level: Abbreviation = "millions"): string {
  return `${abbreviated(have, level)} / ${abbreviated(need, level)}`;
}

/** the colour tag an item count's "have" takes while it is short of the need */
const SHORT_COLOR_TAG = "<#FF4274>";

/** "have / need" as an item count shows it: as `fraction`, the "have" coloured (a rich-text tag) while it is short. */
export function itemFraction(have: number | bigint, need: number | bigint, level: Abbreviation = "millions"): string {
  const a = abbreviated(have, level);
  return `${BigInt(have) < BigInt(need) ? `${SHORT_COLOR_TAG}${a}</color>` : a} / ${abbreviated(need, level)}`;
}
