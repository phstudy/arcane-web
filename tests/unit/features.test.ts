import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FEATURES } from "../../tools/web/features";
import { DOC, renderedDoc } from "../../tools/web/features-doc";
import { screenClasses } from "../../tools/web/registry";

// The feature map is one list (tools/web/features.ts): every screen the client draws has its feature there, the doc's
// tables are rendered from it, and what it points at exists.
describe("feature map", () => {
  it("names a feature for every screen of the client", () => {
    const owned = new Set(FEATURES.flatMap((f) => f.screens));
    const missing = screenClasses().filter((c) => !owned.has(c));
    expect(missing, "screens with no feature in tools/web/features.ts: add one (its on-screen name, where it is, its route or e2e spec)").toEqual([]);
  });

  it("lists only screens the client has, each under one feature, and unique names", () => {
    const classes = new Set(screenClasses());
    const screens = FEATURES.flatMap((f) => f.screens);
    expect(screens.filter((s) => !classes.has(s)), "screens in the list the client does not draw").toEqual([]);
    expect(screens.filter((s, i) => screens.indexOf(s) !== i), "screens under two features").toEqual([]);
    const names = FEATURES.map((f) => f.name.toLowerCase());
    expect(names.filter((n, i) => names.indexOf(n) !== i), "names used twice").toEqual([]);
    const shows = FEATURES.flatMap((f) => (f.route ? [f.route.shows] : []));
    expect(shows.filter((s) => !classes.has(s)), "routes ending on a screen the client does not draw").toEqual([]);
  });

  it("points at end-to-end specs that exist", () => {
    const specs = FEATURES.flatMap((f) => f.e2e ?? []);
    expect(specs.filter((s) => !existsSync(join(import.meta.dirname, "..", "e2e", s)))).toEqual([]);
  });

  it("is what docs/FEATURES.md shows (npm run web -- doc --write renders it)", () => {
    expect(readFileSync(DOC, "utf8")).toBe(renderedDoc());
  });
});
