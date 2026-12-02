// The content set's static gamedata (gamedata/gamedata-static.json, as arcane-server's gamedata.py reads it), for the
// browser. The JSON is tens of MB: GamedataHost parses it once, in the asset worker, and hands out only the tables a
// screen asks for (structured clone); Gamedata on the main thread keeps those tables and answers lookups synchronously.
//
// The server's served gamedata delta (served_gamedata.py, "AGD1") is NOT applied to these tables. It rewrites:
// passholder season begin/end (read from the served .bin instead: seasonWindows, served-seasons.ts), the news URLs in
// constants, game durations / timestamps scaled to the server's game speed (the
// GAMEDATA_FIELDS list: energy, club, koth, stamp, raid and offer-wall timings; identity at speed 1), and the stamp
// kill switch. None of these is read by the roster, campaign or battle screens (they read unit, campaign,
// battleScript and gear tables, and constants' battle fields, which are real-time and never scaled). A screen that
// reads one of those rewritten fields must apply the delta to its value first.
//
// Ids are JSON numbers; the only values past 2^53 in the data are stampSet.slotReward, so id keys are plain numbers.
import type { BakedCache } from "./bake/cache";
import { GAMEDATA_JSON_PATH, GAMEDATA_PATH } from "./layout";
import { servedSeasonWindows, type SeasonWindow } from "./served-seasons";
import { servedStamps, type ServedStamps } from "./served-stamps";
import type { Loc } from "./loc";

export type Row = Record<string, unknown>;

/** Where the tables come from: the asset worker (Assets.tables) or, in tests, a GamedataHost. */
export interface GamedataSource {
  /** The named top-level tables as the JSON holds them; names the data lacks are left out. */
  tables(names: string[]): Promise<Record<string, unknown>>;
}

/** The passholder seasons' windows as the server serves them (served-seasons.ts): the worker's gamedata answers both. */
export interface SeasonWindowSource {
  /** `delta`: the server's delta of the .bin; null: the content set's own windows */
  seasonWindows(delta: Uint8Array | null): Promise<SeasonWindow[]>;
  /** the stamp cards as the server serves them (served-stamps.ts) */
  stamps(delta: Uint8Array | null): Promise<ServedStamps>;
}

/**
 * Worker side: reads the JSON on the first request and keeps every table as its own JSON string (about the file's size
 * in compact strings) instead of the parsed objects (several times larger); a request parses only the tables it names.
 * A failed read or parse is not remembered: the next request tries again.
 */
export class GamedataHost implements GamedataSource, SeasonWindowSource {
  private split: Promise<Map<string, string>> | undefined;
  /** the tables were handed to the cache to bake (once per worker) */
  private baked = false;

  constructor(
    private readonly readFile: (path: string) => Promise<Blob>,
    /** baked tables, one record each: a screen's tables are read without parsing the whole JSON */
    private readonly cache?: BakedCache,
  ) {}

  private async load(): Promise<Map<string, string>> {
    const raw = JSON.parse(await (await this.readFile(GAMEDATA_JSON_PATH)).text()) as Record<string, unknown>;
    const out = new Map<string, string>();
    for (const [name, value] of Object.entries(raw)) {
      out.set(name, JSON.stringify(value));
      delete raw[name]; // the parsed table is garbage as soon as its string exists
    }
    return out;
  }

  async tables(names: string[]): Promise<Record<string, unknown>> {
    const cache = this.cache;
    if (cache) {
      const listed = await cache.get("tableNames", []).catch(() => null);
      if (listed) {
        const have = new Set(listed.value as string[]);
        const got = await Promise.all(names.filter((n) => have.has(n)).map(async (n) => [n, (await cache.get("table", [n]))?.value] as const));
        if (got.every(([, v]) => v !== undefined)) return Object.fromEntries(got);
      }
    }
    const split = (this.split ??= this.load().catch((e: unknown) => {
      this.split = undefined;
      throw e;
    }));
    const all = await split;
    if (cache && !this.baked) {
      this.baked = true;
      for (const [n, json] of all) cache.put("table", [n], JSON.parse(json));
      cache.put("tableNames", [], [...all.keys()]);
    }
    return Object.fromEntries(names.filter((n) => all.has(n)).map((n) => [n, JSON.parse(all.get(n)!)]));
  }

  /** Reads the .bin for each request (seasons are asked for once per session): see served-seasons.ts. */
  async seasonWindows(delta: Uint8Array | null): Promise<SeasonWindow[]> {
    const bin = new Uint8Array(await (await this.readFile(GAMEDATA_PATH)).arrayBuffer());
    return servedSeasonWindows(bin, delta);
  }

  /** Reads the .bin for each request (once per session): see served-stamps.ts. */
  async stamps(delta: Uint8Array | null): Promise<ServedStamps> {
    const bin = new Uint8Array(await (await this.readFile(GAMEDATA_PATH)).arrayBuffer());
    return servedStamps(bin, delta);
  }
}

export class Gamedata {
  private readonly loaded = new Map<string, unknown>();
  private readonly ids = new Map<string, Map<number, Row>>();

  private constructor(
    private readonly source: GamedataSource,
    private readonly loc: Loc,
  ) {}

  /** Starts over a source with the tables a screen needs; more come with use(). */
  static async load(source: GamedataSource, loc: Loc, names: string[] = []): Promise<Gamedata> {
    const gd = new Gamedata(source, loc);
    await gd.use(...names);
    return gd;
  }

  /** Fetches the tables not loaded yet (once each). */
  async use(...names: string[]): Promise<void> {
    const missing = [...new Set(names)].filter((n) => !this.loaded.has(n));
    if (!missing.length) return;
    const got = await this.source.tables(missing);
    for (const n of missing) this.loaded.set(n, got[n] ?? null); // null: the data lacks it
  }

  private get(name: string): unknown {
    if (!this.loaded.has(name)) throw new Error(`gamedata table ${name} is not loaded (await use("${name}") first)`);
    return this.loaded.get(name);
  }

  /** A top-level vector, e.g. "unit"; a lone struct reads as one row; empty when absent. */
  table(name: string): Row[] {
    const v = this.get(name);
    if (v == null) return [];
    return Array.isArray(v) ? (v as Row[]) : [v as Row];
  }

  /** A top-level single struct, e.g. "constants" (the first row of a vector); empty when absent. */
  single(name: string): Row {
    const v = this.get(name);
    if (Array.isArray(v)) return (v[0] as Row | undefined) ?? {};
    return (v as Row | null) ?? {};
  }

  /** The table's rows by id (rows without an id are skipped), built once. */
  byId(name: string): Map<number, Row> {
    let m = this.ids.get(name);
    if (!m) {
      m = new Map();
      for (const row of this.table(name)) if ("id" in row) m.set(Number(row.id), row);
      this.ids.set(name, m);
    }
    return m;
  }

  /** The text of a localization key (English behind the language, the key itself when neither has it). */
  locText(key: string, ...args: (string | number | bigint)[]): string {
    return this.loc.t(key, ...args);
  }
}
