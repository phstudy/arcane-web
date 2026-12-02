// docs/FEATURES.md's tables, rendered from the feature list (tools/web/features.ts) between two markers; the prose
// around them is written by hand. `npm run web -- doc --write` renders them into the file;
// tests/unit/features.test.ts fails while the file differs from the list.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { FEATURES, SECTIONS, type Feature } from "./features";

export const DOC = join(import.meta.dirname, "..", "..", "docs", "FEATURES.md");
export const BEGIN = "<!-- features:begin (rendered from tools/web/features.ts: npm run web -- doc --write) -->";
export const END = "<!-- features:end -->";

const cell = (s: string) => s.replace(/\|/g, "\\|");

function drive(f: Feature): string {
  const out: string[] = [];
  if (f.route) out.push(`\`goto "${f.name}"\``);
  else if (f.link) out.push(`\`goto "${f.name}"\` (link)`);
  for (const sc of f.scenarios ?? []) out.push(`\`--scenario ${sc}\``);
  for (const spec of f.e2e ?? []) out.push(`[${spec}](../tests/e2e/${spec})`);
  return out.join(", ");
}

/** the tables, one per section, as they stand between the markers */
export function renderTables(features: readonly Feature[] = FEATURES): string {
  const parts: string[] = [];
  for (const [key, title] of Object.entries(SECTIONS)) {
    const rows = features.filter((f) => f.section === key);
    if (!rows.length) continue;
    parts.push(`## ${title}`, "", "| Name | Where | Screen | Drive it |", "|---|---|---|---|");
    for (const f of rows) {
      const name = f.missing ? `${f.name} (not yet)` : `**${f.name}**`;
      const screens = f.screens.map((s) => `\`${s}\``).join(" ");
      parts.push(`| ${cell(name)} | ${cell(f.where)} | ${screens} | ${cell(drive(f))} |`);
    }
    parts.push("");
  }
  return parts.join("\n");
}

/** the doc with its tables rendered from the list */
export function renderedDoc(doc: string = readFileSync(DOC, "utf8")): string {
  const a = doc.indexOf(BEGIN);
  const b = doc.indexOf(END);
  if (a < 0 || b < a) throw new Error(`${DOC} has lost its markers: put "${BEGIN}" and "${END}" back around the tables`);
  return `${doc.slice(0, a + BEGIN.length)}\n\n${renderTables()}\n${doc.slice(b)}`;
}

/** writes the rendered tables into the doc; whether it changed */
export function writeDoc(): boolean {
  const now = readFileSync(DOC, "utf8");
  const next = renderedDoc(now);
  if (next !== now) writeFileSync(DOC, next);
  return next !== now;
}
