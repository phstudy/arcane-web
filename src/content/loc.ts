// The content set's localization: localization/Loc_<Language>.txt, one "key|text" per line (the text may hold "|"
// itself). Read as arcane-server reads it: universal newlines, split at the first "|", lines without one skipped.
import { classify, locPath } from "./layout";
import { FALLBACK_LANGUAGE } from "./release";

export function parseLoc(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of text.split(/\r\n|\r|\n/)) {
    const at = line.indexOf("|");
    if (at >= 0) out.set(line.slice(0, at), line.slice(at + 1));
  }
  return out;
}

/** The client languages (Loc_<Language>.txt) by the browser's language tag. */
const LANGUAGES: [RegExp, string][] = [
  [/^zh-(tw|hk|mo|hant)/i, "ChineseTraditional"],
  [/^zh/i, "ChineseSimplified"],
  [/^fr/i, "French"],
  [/^de/i, "German"],
  [/^it/i, "Italian"],
  [/^ja/i, "Japanese"],
  [/^ko/i, "Korean"],
  [/^pt/i, "PortugueseBrazilian"],
  [/^ru/i, "Russian"],
  [/^es/i, "Spanish"],
];

/** The Loc language for a browser language tag such as "zh-TW"; English when the set has no such language. */
export function languageFor(tag: string): string {
  return LANGUAGES.find(([re]) => re.test(tag))?.[1] ?? FALLBACK_LANGUAGE;
}

/** reads a file of the content set (the localization files) */
export type LocReader = (path: string) => Promise<Blob>;

/**
 * The set's files as the server's release takes them: a language whose file is not as the release pins it (or absent:
 * the set's `languages` lack it) reads as English, as the server serves it to a phone (content/release.ts releaseFit).
 */
export function servedLoc(read: LocReader, languages: ReadonlySet<string>): LocReader {
  return (path) => {
    const what = classify(path);
    return read(what?.kind === "localization" && !languages.has(what.language) ? locPath(FALLBACK_LANGUAGE) : path);
  };
}

/**
 * One language's texts; a key it lacks or holds empty comes from English, a key neither has shows as itself. A Loc
 * loaded from the content set can switch to another language in place (`switchTo`): every view, screen and gamedata
 * lookup that holds it shows the new language from then on.
 */
export class Loc {
  /** the language shown (Loc_<language>.txt); "" for a Loc made from maps */
  language = "";
  private read: LocReader | undefined;

  constructor(
    private own: ReadonlyMap<string, string>,
    private fallback: ReadonlyMap<string, string> = own,
  ) {}

  /** Loads a language (English if its file is absent) with English behind it. */
  static async load(readFile: LocReader, language: string): Promise<Loc> {
    const read = async (lang: string) => parseLoc(await (await readFile(locPath(lang))).text());
    const fallback = await read(FALLBACK_LANGUAGE);
    let loc: Loc;
    if (language === FALLBACK_LANGUAGE) loc = Object.assign(new Loc(fallback), { language });
    else {
      try {
        loc = Object.assign(new Loc(await read(language), fallback), { language });
      } catch {
        loc = Object.assign(new Loc(fallback), { language: FALLBACK_LANGUAGE });
      }
    }
    loc.read = readFile;
    return loc;
  }

  /** Shows `language` from now on (English behind it); a language the set lacks throws and changes nothing. */
  async switchTo(language: string): Promise<void> {
    const readFile = this.read;
    if (!readFile) throw new Error("this Loc has no localization files to read");
    const read = async (lang: string) => parseLoc(await (await readFile(locPath(lang))).text());
    const fallback = await read(FALLBACK_LANGUAGE);
    const own = language === FALLBACK_LANGUAGE ? fallback : await read(language);
    this.own = own;
    this.fallback = fallback;
    this.language = language;
  }

  /** whether the language (or English behind it) has a text for `key` */
  has(key: string): boolean {
    return !!(this.own.get(key) || this.fallback.get(key));
  }

  /** The text of a key with its {0}, {1}, ... filled in (a number's format after a colon: see formatArg). */
  t(key: string, ...args: (string | number | bigint)[]): string {
    const s = this.own.get(key) || this.fallback.get(key) || key;
    return args.length ? s.replace(/\{(\d+)(?::([^}]*))?\}/g, (m, i: string, f?: string) => (Number(i) < args.length ? formatArg(args[Number(i)]!, f) : m)) : s;
  }
}

/**
 * An argument as a text's placeholder formats it (.NET numeric formats, the one formatter of the client): a custom
 * format of digits ("0", "00": at least that many integer digits; "0.00", "0.#": fixed and optional decimals), a
 * grouped number ("N0", "N2"; two decimals without a count), a percentage ("P0": × 100, grouped, then "%", as the original's texts show it: "+35%");
 * anything else, and a text, as it is.
 */
export function formatArg(v: string | number | bigint, format?: string): string {
  if (format === undefined || typeof v === "string") return String(v);
  const n = Number(v);
  const custom = /^(0+)(?:\.(0*)(#*))?$/.exec(format);
  if (custom) {
    const keep = custom[2]?.length ?? 0;
    const fixed = n.toFixed(keep + (custom[3]?.length ?? 0));
    const [whole, frac = ""] = fixed.split(".") as [string, string?];
    const sign = whole.startsWith("-") ? "-" : "";
    const digits = whole.replace("-", "").padStart(custom[1]!.length, "0");
    const trimmed = frac.slice(0, keep) + frac.slice(keep).replace(/0+$/, "");
    return `${sign}${digits}${trimmed ? `.${trimmed}` : ""}`;
  }
  const std = /^([NnPp])(\d*)$/.exec(format);
  if (std) {
    const k = std[2] ? Number(std[2]) : 2;
    const percent = std[1]!.toUpperCase() === "P";
    const x = percent ? n * 100 : n;
    const text = (Object.is(Math.round(x * 10 ** k), -0) ? 0 : x).toLocaleString("en-US", { minimumFractionDigits: k, maximumFractionDigits: k });
    return percent ? `${text}%` : text;
  }
  return String(v);
}
