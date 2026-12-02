import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { expect, test } from "vitest";

// One way to gate a feature: featureUnlocked(player, featureId("NAME")) from content/lockable-features.ts (it also
// honours the server's disabled features). Reading the player's feature lists directly, or naming a feature by its
// number, bypasses it.

const SRC = join(__dirname, "../../src");
const HELPER = "content/lockable-features.ts";

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return f === "gen" ? [] : files(p);
    return p.endsWith(".ts") ? [p] : [];
  });
}

test("features are gated only through featureUnlocked / featureId", () => {
  const bad: string[] = [];
  for (const f of files(SRC)) {
    const rel = relative(SRC, f);
    if (rel === HELPER) continue;
    readFileSync(f, "utf8")
      .split("\n")
      .forEach((line, i) => {
        if (/(unlocked|disabled)Features\.includes\(/.test(line) || /\b\w*FEATURE\w*\s*=\s*\d+n?\b/.test(line)) bad.push(`${rel}:${i + 1}: ${line.trim()}`);
      });
  }
  // use featureUnlocked(player, featureId("<LockableFeature name>")) from src/content/lockable-features.ts: it checks
  // the player's unlocked features and the server's disabled ones, and a misspelt name throws
  expect(bad).toEqual([]);
});
