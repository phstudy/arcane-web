// Timings of the asset path, for the performance profile (tools/perf/, tests/perf/): what each asset call cost on
// the main thread (round trip) and in the worker, and what each bundle load cost (read, decode). Bounded: the newest
// entries are kept. Pages opened with ?perf or ?e2e expose them as window.__arcanePerf.

export interface PerfEntry {
  /** "call" (main thread round trip), "handler" (worker time of a method), "bundle" (a bundle read and decoded) */
  kind: "call" | "handler" | "bundle";
  /** the method, or the bundle's name */
  name: string;
  /** the call's first argument (a bundle or asset id), when it has one */
  arg?: string;
  ms: number;
  /** for a bundle: ms reading its bytes (the rest of `ms` is decoding) */
  readMs?: number;
  /** for a bundle: its size on disk */
  bytes?: number;
}

/** what the log keeps (a profile run makes a few thousand) */
const KEEP = 20_000;

export class PerfLog {
  private entries: PerfEntry[] = [];

  constructor(readonly now: () => number = () => performance.now()) {}

  add(entry: PerfEntry): void {
    this.entries.push(entry);
    if (this.entries.length > KEEP) this.entries.splice(0, this.entries.length - KEEP);
  }

  /** the entries since the last take, which are then forgotten */
  take(): PerfEntry[] {
    const out = this.entries;
    this.entries = [];
    return out;
  }
}

/** The first argument of a call as a label (a bundle name, an asset id), else undefined. */
export function argLabel(args: readonly unknown[]): string | undefined {
  const a = args[0];
  if (typeof a === "string") return a;
  if (Array.isArray(a)) return a.slice(0, 3).join(",") + (a.length > 3 ? ",…" : "");
  return undefined;
}

/** pages opened with ?perf or ?e2e keep and expose the timings */
export const perfEnabled = (): boolean => typeof location !== "undefined" && /[?&](perf|e2e)(=|&|$)/.test(location.search);
