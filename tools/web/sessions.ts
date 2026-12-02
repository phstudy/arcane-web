// The verification CLI's named sessions (WEB_CLI_SESSION=<name>) on disk: each keeps its state and a browser profile
// under test-results-persistent/web-cli/sessions/<name>/, and the profile holds the content set imported for the
// session's origin (tens of GB). So they do not pile up: `stop` deletes the profile (unless --keep), and `start`
// removes every other session whose browser and server are gone and that was last used longer ago than STALE_HOURS.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";

/** a session left this long without a running browser or server is removed by the next start */
export const STALE_HOURS = 12;

export interface SessionOnDisk {
  name: string;
  dir: string;
  /** when it was last used (ms): the newest of its folder, its state file and its profile folder */
  lastUsed: number;
}

const mtime = (p: string): number => (existsSync(p) ? statSync(p).mtimeMs : 0);

/**
 * The sessions under `root` (…/web-cli/sessions) that may go: none of their processes alive (`alive`), last used more
 * than `maxAgeH` hours before `now`; `keep` (the session starting) never.
 */
export function staleSessions(root: string, now: number, alive: (pid: number) => boolean, { maxAgeH = STALE_HOURS, keep = "" } = {}): SessionOnDisk[] {
  if (!existsSync(root)) return [];
  const out: SessionOnDisk[] = [];
  for (const e of readdirSync(root, { withFileTypes: true })) {
    if (!e.isDirectory() || e.name === keep) continue;
    const dir = join(root, e.name);
    const stateFile = join(dir, "state.json");
    let pids: number[] = [];
    try {
      const s = JSON.parse(readFileSync(stateFile, "utf8")) as { browserPid?: number; serverPid?: number | null };
      pids = [s.browserPid, s.serverPid].filter((p): p is number => typeof p === "number" && p > 0);
    } catch {
      // no state (stopped with --keep) or an unreadable one: its age alone decides
    }
    if (pids.some(alive)) continue;
    const lastUsed = Math.max(mtime(dir), mtime(stateFile), mtime(join(dir, "profile")));
    if (now - lastUsed > maxAgeH * 3600_000) out.push({ name: e.name, dir, lastUsed });
  }
  return out;
}

/** a folder's size in bytes (du: fast on a large profile), 0 when it cannot be measured */
export function folderBytes(dir: string): number {
  try {
    return Number(execFileSync("du", ["-sk", dir], { encoding: "utf8" }).split(/\s/)[0]) * 1024;
  } catch {
    return 0;
  }
}

/** removes `sessions`, saying which and the space freed */
export function removeSessions(sessions: readonly SessionOnDisk[], now: number, log: (line: string) => void = console.log, size: (dir: string) => number = folderBytes): void {
  let freed = 0;
  for (const s of sessions) {
    const bytes = size(s.dir);
    rmSync(s.dir, { recursive: true, force: true, maxRetries: 5 });
    freed += bytes;
    log(`removed web CLI session ${s.name} (unused for ${Math.round((now - s.lastUsed) / 3600_000)} h, ${gb(bytes)})`);
  }
  if (sessions.length) log(`freed ${gb(freed)}`);
}

const gb = (bytes: number): string => `${(bytes / 1e9).toFixed(1)} GB`;
