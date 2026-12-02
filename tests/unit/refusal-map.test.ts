import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { REFUSALS, refusalProblems, tapsWhenOffButtons, type RefusalMap } from "../../src/screens/refusal-map";
import type { UiComponent } from "../../src/ui/tree";
import { build, other, view } from "../support/ui-tree";

const SCREENS = join(__dirname, "../../src/screens");
const off = () => other("InteractableOverrideButton", { tapsWhenOff: true } as Partial<UiComponent>);

describe("refusal map", () => {
  test("a button that takes taps while off and has no entry fails, saying how to add it", () => {
    const tree = view("ui_view_x", build("X", { "Overlay Canvas/Go Button": [off()], "Overlay Canvas/Plain": [other("Button")] }));
    const buttons = tapsWhenOffButtons(tree);
    expect(buttons).toEqual(["Go Button"]);
    const problems = refusalProblems("ui_view_x", buttons, {});
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("refusal-map.ts");
    expect(problems[0]).toContain("refuse(assets, view, text)");
    expect(refusalProblems("ui_view_x", buttons, { ui_view_x: { "Go Button": { kind: "silent", why: "nothing" } } })).toEqual([]);
  });

  test("an entry for a button the view does not have fails", () => {
    const map: RefusalMap = { ui_view_x: { Gone: { kind: "silent", why: "nothing" } } };
    expect(refusalProblems("ui_view_x", [], map)[0]).toContain("remove the entry");
  });

  test("every entry is well formed: wired ones name a screen file holding their marker, the others say why", () => {
    const bad: string[] = [];
    const bound = readdirSync(SCREENS).map((f) => readFileSync(join(SCREENS, f), "utf8")).join("\n");
    for (const [bundle, entries] of Object.entries(REFUSALS)) {
      for (const [name, e] of Object.entries(entries)) {
        const at = `${bundle} / ${name}`;
        if (e.kind === "wired") {
          const file = join(SCREENS, e.file);
          if (!existsSync(file)) bad.push(`${at}: no screen file ${e.file}`);
          else if (!readFileSync(file, "utf8").includes(e.marker)) bad.push(`${at}: ${e.file} no longer holds "${e.marker}": the refusal was removed or renamed`);
        } else if (e.why.length < 10) bad.push(`${at}: say why (${e.kind})`);
        // a view some screen binds is no longer "no screen": wire its buttons
        if (e.kind === "noScreen" && bound.includes(`"${bundle}"`)) bad.push(`${at}: a screen binds ${bundle} now: wire this button and replace noScreen`);
      }
    }
    expect(bad).toEqual([]);
  });
});
