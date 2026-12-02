import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";

// A browser keeps a limited number of live WebGL contexts (about 16) and drops the oldest past that: a screen that
// makes a renderer must hand the context back when it leaves, or every visit leaves one behind until garbage collection.

const SRC = join(__dirname, "../../src");

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === "gen" ? [] : files(join(dir, e.name))) : /\.ts$/.test(e.name) ? [join(dir, e.name)] : []));

test("every file that makes a WebGLRenderer also calls forceContextLoss() on it", () => {
  const bad = files(SRC)
    .filter((f) => /new\s+(?:THREE\.)?WebGLRenderer\(/.test(readFileSync(f, "utf8")))
    .filter((f) => !/\.forceContextLoss\(\)/.test(readFileSync(f, "utf8")))
    .map((f) => f.slice(SRC.length + 1));
  expect(bad, "add `renderer.forceContextLoss()` right after `renderer.dispose()` in the owner's dispose(): dispose() frees three.js objects but keeps the WebGL context alive").toEqual([]);
});
