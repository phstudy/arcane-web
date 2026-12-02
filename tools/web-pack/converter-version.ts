// The converter's version: a hash of the code that turns a content set's bundles into what the asset calls answer
// (the asset handlers, the bake plan, the record format, the gamedata host, and every module and data file they import as values). Baked records and web packs are made by one version and read only
// by the same one, so a change to that code can never serve results made by the code before it. The client's build
// (vite.config.ts) and the web pack tool (tools/web-pack/) define it as __ARCANE_CONVERTER__; the dev server and the
// unit tests define DEV_CONVERTER, under which nothing is baked (sources change under them).
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** the dev server's and the tests' version: the asset worker bakes nothing under it */
export const DEV_CONVERTER = "dev";

const ROOT = join(import.meta.dirname, "../..");
/** what bakes: the asset handlers and the plan, the record format and its image files, the gamedata's tables, the bundle reader; and what they import */
const ROOTS = ["src/content/handlers.ts", "src/content/bake/plan.ts", "src/content/bake/cache.ts", "src/content/bake/image.ts", "src/content/gamedata.ts", "src/content/world.ts"];

/** the module a relative specifier names (".ts" or "/index.ts" added), or the data file it imports ("x.bin?inline") */
function resolveTs(from: string, spec: string): string {
  const query = spec.indexOf("?");
  if (query >= 0) {
    const data = join(dirname(from), spec.slice(0, query));
    if (existsSync(join(ROOT, data))) return data;
  }
  const base = join(dirname(from), spec);
  for (const p of [base, `${base}.ts`, join(base, "index.ts")]) if (existsSync(join(ROOT, p)) && p.endsWith(".ts")) return p;
  throw new Error(`${from}: cannot resolve ${spec}`);
}

/** the specifiers a module loads code from: static imports and re-exports (not \`import type\`), side-effect and dynamic imports, workers */
export function specifiers(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/^(import|export)\s+(type\s+)?[^;]*?from\s+"([^"]+)"/gms)) if (!m[2]) out.push(m[3]!);
  for (const m of text.matchAll(/^import\s+"([^"]+)"/gm)) out.push(m[1]!);
  for (const m of text.matchAll(/\bimport\(\s*"([^"]+)"\s*\)/g)) out.push(m[1]!);
  for (const m of text.matchAll(/new URL\(\s*"(\.[^"]+)"\s*,\s*import\.meta\.url\)/g)) out.push(m[1]!);
  return out;
}

/** the package a bare specifier names ("@scope/name/sub" → "@scope/name") */
const packageOf = (spec: string) => spec.split("/").slice(0, spec.startsWith("@") ? 2 : 1).join("/");

/** the roots and every module they load code from, relative to the repo; the npm packages they use */
function closure(): { files: string[]; packages: string[] } {
  const seen = new Set<string>();
  const packages = new Set<string>();
  const visit = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    if (!file.endsWith(".ts")) return; // a data file: its bytes count, it imports nothing
    for (const spec of specifiers(readFileSync(join(ROOT, file), "utf8"))) {
      // a package's own file (a module the bundler emits beside the code): the package's version counts
      const inPackage = spec.indexOf("node_modules/");
      if (inPackage >= 0) packages.add(packageOf(spec.slice(inPackage + "node_modules/".length)));
      else if (spec.startsWith(".")) visit(resolveTs(file, spec));
      else if (!spec.startsWith("node:")) packages.add(packageOf(spec));
    }
  };
  ROOTS.forEach(visit);
  return { files: [...seen].sort(), packages: [...packages].sort() };
}

/** 16 hex digits of the sha256 over the bake's sources (paths and contents, in a fixed order) and its packages' versions */
export function converterVersion(): string {
  const h = createHash("sha256");
  const { files, packages } = closure();
  for (const f of files) h.update(`${f}\0`).update(readFileSync(join(ROOT, f))).update("\0");
  for (const p of packages) h.update(`${p}@${(JSON.parse(readFileSync(join(ROOT, "node_modules", p, "package.json"), "utf8")) as { version: string }).version}\0`);
  return h.digest("hex").slice(0, 16);
}

/** the files the version is made of (tests) */
export const converterSources = (): string[] => closure().files;
/** the npm packages the bake uses (tests) */
export const converterPackages = (): string[] => closure().packages;
