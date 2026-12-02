// The client's screens as the page shows them: every 2D screen is a ViewCanvas whose element has the class
// `screen view <class>` (src/screens/view-canvas.ts), and the few page screens set `screen <class>` themselves (the
// connect form, the tutorial's host). The classes are read from the sources, so a new screen shows up here (and in
// tests/unit/features.test.ts, which wants a feature for each) without anyone listing it.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const SRC = join(import.meta.dirname, "..", "..", "src");

/** a class given as a template with one `${x}` whose values are the string union named in `unions` */
const TEMPLATE = /^`([a-z-]*)\$\{(\w+)\}([a-z-]*)`$/;

/** the string literal union `type <name> = "a" | "b"` in the sources, else null */
function union(sources: readonly string[], name: string): string[] | null {
  for (const s of sources) {
    const m = new RegExp(`type ${name} = ((?:"[^"]*"\\s*\\|?\\s*)+);`).exec(s);
    if (m) return [...m[1]!.matchAll(/"([^"]*)"/g)].map((x) => x[1]!);
  }
  return null;
}

function tsFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === "gen" ? [] : tsFiles(join(dir, e.name))) : e.name.endsWith(".ts") ? [join(dir, e.name)] : []));
}

/** Every screen class the client's sources give a screen, sorted; throws on a class it cannot read (say how to). */
export function screenClasses(src: string = SRC): string[] {
  const files = tsFiles(src);
  const sources = files.map((f) => readFileSync(f, "utf8"));
  const classes = new Set<string>();
  // the parameter a screen's variable class is typed with, by name (`raidDetailsScreen(…, tab: RaidTab …)`)
  const paramType = (s: string, param: string) => new RegExp(`\\b${param}\\??: (\\w+)`).exec(s)?.[1];
  sources.forEach((s, i) => {
    for (const m of s.matchAll(/new ViewCanvas(?:<[^(]*?>)?\(\s*("[^"]*"|`[^`]*`|[^,)]+)/g)) {
      const arg = m[1]!.trim();
      if (arg.startsWith('"')) {
        classes.add(arg.slice(1, -1));
        continue;
      }
      const t = TEMPLATE.exec(arg);
      const values = t && union(sources, paramType(s, t[2]!) ?? "");
      if (!t || !values)
        throw new Error(
          `${files[i]}: a ViewCanvas class the screen registry cannot read (${arg}): give it a string literal, or a template \`prefix-\${param}\` whose parameter is typed with a string union type`,
        );
      for (const v of values) classes.add(`${t[1]}${v}${t[3]}`);
    }
    for (const m of s.matchAll(/className = "screen ([a-z-]+)"/g)) classes.add(m[1]!);
  });
  return [...classes].sort();
}
