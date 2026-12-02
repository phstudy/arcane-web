import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { BASE } from "../../vite.config";

const WORKFLOWS = join(__dirname, "../../.github/workflows");
const files = readdirSync(WORKFLOWS).filter((f) => /\.ya?ml$/.test(f));
const RELEASE = readFileSync(join(WORKFLOWS, "release.yml"), "utf8");

/** `key: value` lines whose plain (unquoted) value holds ": ": GitHub rejects the whole file, and only on the next push. */
function colonInPlainValues(text: string): string[] {
  const bad: string[] = [];
  text.split("\n").forEach((line, i) => {
    if (line.trimStart().startsWith("#")) return;
    const m = /^\s*(?:- )?[\w-]+: (?!["'|>[{])(.*)$/.exec(line);
    if (m && m[1]!.split(" #")[0]!.includes(": ")) bad.push(`${i + 1}: ${line.trim()}`);
  });
  return bad;
}

describe("GitHub workflows", () => {
  test("the release lints, and so does every commit (the pre-commit hook lints the staged files)", () => {
    expect(RELEASE).toMatch(/^\s+run: npm run lint$/m);
    expect(readFileSync(join(__dirname, "../../.githooks/pre-commit"), "utf8")).toMatch(/^exec tools\/lint\/staged\.sh$/m);
  });

  test("no plain value holds a colon-space", () => {
    expect(files.length).toBeGreaterThan(0);
    expect(files.flatMap((f) => colonInPlainValues(readFileSync(join(WORKFLOWS, f), "utf8")).map((l) => `${f}:${l}`))).toEqual([]);
  });

  test("the checker catches what GitHub rejects", () => {
    expect(colonInPlainValues("      - name: Build: dist\n      - name: \"Build: dist\"\n# x: y: z")).toEqual(["1: - name: Build: dist"]);
  });

  test("the release builds dist/ from a clean install and attaches arcane-web-<version>.zip with its sha256", () => {
    // arcane-server's --fetch-web-client downloads exactly these names from release v<version>: arcane-web-<version>.zip
    // and <zip>.sha256, whose first word is the zip's sha256
    expect(RELEASE).toMatch(/^\s+- run: npm ci$/m);
    expect(RELEASE).toMatch(/^\s+- run: npm run build$/m);
    expect(RELEASE).toContain('ver="$(node -p \'require("./package.json").version\')"');
    expect(RELEASE).toContain('name="arcane-web-$ver.zip"');
    expect(RELEASE).toContain('sha256sum "$name" > "$name.sha256"'); // `<hex>  <name>`
    expect(RELEASE).toContain('gh release create "$GITHUB_REF_NAME" release/*');
    // zipped from inside dist/: index.html at the top of the zip, as the server's install expects
    expect(RELEASE).toContain("(cd dist && find . -type f");
    expect(RELEASE).toMatch(/tags: \["v\*"\]/);
  });

  test("a tag is the package version, so the zip's name is the tag's", () => {
    expect(RELEASE).toContain('want="v$(node -p \'require("./package.json").version\')"');
    expect(RELEASE).toContain('[ "$GITHUB_REF_NAME" = "$want" ]');
  });

  test("every action is pinned to a commit", () => {
    const uses = files.flatMap((f) => [...readFileSync(join(WORKFLOWS, f), "utf8").matchAll(/^\s*(?:- )?uses: (\S+)/gm)].map((m) => `${f}: ${m[1]}`));
    expect(uses.length).toBeGreaterThan(0);
    expect(uses.filter((u) => !/@[0-9a-f]{40}$/.test(u))).toEqual([]);
  });

  test("the release build is the one the server serves at /play/", () => {
    expect(BASE).toBe("/play/");
    expect(RELEASE).toContain("base path /play/");
  });
});
