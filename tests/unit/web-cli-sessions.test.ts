// The verification CLI's named sessions do not pile up on disk (tools/web/sessions.ts): a start removes the others
// whose browser and server are gone and that were not used for a while, saying what it freed.
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { removeSessions, STALE_HOURS, staleSessions } from "../../tools/web/sessions";

const NOW = Date.UTC(2026, 0, 10, 12); // a fixed instant: the test never reads the clock
const HOUR = 3600_000;
let root = "";
afterEach(() => rmSync(root, { recursive: true, force: true }));

/** a session folder last touched `hoursAgo` before NOW, with a state naming `pids` (none: stopped with --keep) */
function session(name: string, hoursAgo: number, pids?: { browserPid: number; serverPid: number | null }): string {
  const dir = join(root, name);
  mkdirSync(join(dir, "profile"), { recursive: true });
  writeFileSync(join(dir, "profile", "Local State"), "x".repeat(10));
  if (pids) writeFileSync(join(dir, "state.json"), JSON.stringify({ url: "http://127.0.0.1:1/play/", cdp: "", profile: join(dir, "profile"), ...pids }));
  const t = (NOW - hoursAgo * HOUR) / 1000;
  for (const p of [join(dir, "profile"), ...(pids ? [join(dir, "state.json")] : []), dir]) utimesSync(p, t, t);
  return dir;
}

describe("web CLI sessions on disk", () => {
  test("a session whose processes are gone and that was unused past the limit goes; a running, recent or starting one stays", () => {
    root = mkdtempSync(join(tmpdir(), "cli-sessions-"));
    const running = new Set([101]);
    session("old-stopped", STALE_HOURS + 30); // stopped with --keep long ago
    session("old-crashed", STALE_HOURS + 2, { browserPid: 7, serverPid: 8 }); // its processes are gone
    session("old-running", STALE_HOURS + 50, { browserPid: 101, serverPid: null }); // its browser still runs
    session("recent", 1, { browserPid: 9, serverPid: 10 });
    session("me", STALE_HOURS + 40);
    const stale = staleSessions(root, NOW, (pid) => running.has(pid), { keep: "me" });
    expect(stale.map((s) => s.name).sort()).toEqual(["old-crashed", "old-stopped"]);

    const lines: string[] = [];
    removeSessions(stale, NOW, (l) => lines.push(l), () => 2e9);
    expect(existsSync(join(root, "old-crashed"))).toBe(false);
    expect(existsSync(join(root, "old-stopped"))).toBe(false);
    for (const kept of ["old-running", "recent", "me"]) expect(existsSync(join(root, kept))).toBe(true);
    expect(lines.at(-1)).toBe("freed 4.0 GB");
    expect(lines.some((l) => l.includes("old-stopped") && l.includes(`${STALE_HOURS + 30} h`))).toBe(true);
  });

  test("no sessions folder: nothing to remove", () => {
    root = mkdtempSync(join(tmpdir(), "cli-sessions-"));
    expect(staleSessions(join(root, "none"), NOW, () => false)).toEqual([]);
  });
});
