import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";

// The client's boundaries are lint rules (tools/lint/eslint.config.js, "arcane/…"); `npm run lint` holds src to them.
// These tests show each rule catches what it is for, in the files it covers, and lets the allowed form through.

const ROOT = join(__dirname, "../..");

/** the part of ESLint's API the tests use */
interface Linter {
  lintText(code: string, options: { filePath: string }): Promise<{ messages: { ruleId: string | null; line: number }[] }[]>;
}
// the linter is a package of its own (tools/lint/package.json, installed by npm install): loaded from there by path
const LINT_PACKAGE = join(ROOT, "tools/lint/node_modules/eslint/lib/api.js");
const { ESLint } = (await import(LINT_PACKAGE)) as { ESLint: new (o: { cwd: string; overrideConfigFile: string }) => Linter };
const eslint = new ESLint({ cwd: ROOT, overrideConfigFile: join(ROOT, "tools/lint/eslint.config.js") });

/** the arcane/* rules a source would break, as `<rule>:<line>`, linted as the file at `path` */
async function broken(path: string, code: string): Promise<string[]> {
  const [r] = await eslint.lintText(code, { filePath: join(ROOT, path) });
  return r!.messages.filter((m) => m.ruleId?.startsWith("arcane/") || m.ruleId?.endsWith("no-restricted-imports")).map((m) => `${m.ruleId}:${m.line}`);
}

/** lines that turn a boundary rule off: an eslint-disable naming an arcane/* rule or the import boundary, or naming none (all rules) */
function disables(text: string): number[] {
  return text.split("\n").flatMap((line, i) => {
    const m = /eslint-disable(?:-next-line|-line)?\b(.*)$/.exec(line);
    if (!m) return [];
    const named = m[1]!.replace(/\*\/.*$/, "").split("--")[0]!.trim();
    return !named || /arcane\/|no-restricted-imports/.test(named) ? [i + 1] : [];
  });
}

describe("no arcane/* rule (nor the import boundary) is turned off in a comment", () => {
  test("no eslint-disable names one, or disables every rule", () => {
    const files = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === "gen" ? [] : files(join(dir, e.name))) : /\.ts$/.test(e.name) ? [join(dir, e.name)] : []));
    const bad = [...files(join(ROOT, "src")), ...files(join(ROOT, "tests"))]
      .filter((f) => f !== __filename)
      .flatMap((f) => disables(readFileSync(f, "utf8")).map((l) => `${f}:${l}`));
    // a boundary rule's message says what to use instead: use that (a rule that is wrong is changed in tools/lint)
    expect(bad).toEqual([]);
  });

  test("the check catches them", () => {
    const lines = ["// eslint-disable-next-line arcane/send-once -- just once", "/* eslint-disable */", "x; // eslint-disable-line @typescript-eslint/no-restricted-imports", "// eslint-disable-next-line @typescript-eslint/no-unused-vars", "plain"];
    expect(disables(lines.join("\n"))).toEqual([1, 2, 3]);
  });
});

describe("arcane/send-once", () => {
  test("a screen's raw conn.call / remoteBattleStart / requests.begin are caught; read and sendOnce pass", async () => {
    const code = [
      'import type { Session } from "../app";',
      'import { read, sendOnce, type Sender } from "../server-requests";',
      "export async function f(session: Session, conn: Session[\"conn\"]) {",
      '  await session.conn.call("buy_store_item", {} as never, {} as never);',
      '  await conn.call("buy_store_item", {} as never, {} as never);',
      '  await session.conn.remoteBattleStart({} as never, "pve_battle_start", {} as never);',
      '  if (!session.requests.begin("k")) return;',
      '  session.requests.end("k");',
      '  await read(session, "player", {} as never, {} as never);',
      '  await sendOnce(session, "k", (send) => send.call("buy_store_item", {} as never, {} as never));',
      '  await (session.conn as unknown as Sender).call("start_raid", {} as never, {} as never);',
      '  await session["conn"].onPush(() => {});',
      '  return session.requests.has("k");',
      "}",
    ].join("\n");
    expect(await broken("src/screens/store.ts", code)).toEqual([4, 5, 6, 7, 8, 11, 12].map((l) => `arcane/send-once:${l}`));
    expect(await broken("src/server-requests.ts", code)).toEqual([]);
  }, 30_000); // the file's first lint: ESLint starts cold (~4 s)
});

describe("arcane/tap-outside", () => {
  test("a scrim in a hit check is caught (includes, a hit helper, a comparison, a path); tappedOutside passes", async () => {
    const code = [
      'import { tappedOutside } from "../ui/hit";',
      'import type { UiNode, UiTree } from "../ui/tree";',
      "const P = { scrim: \"Overlay Canvas/Scrim\", window: \"Overlay Canvas/Window\" };",
      "export function f(on: UiNode[], t: UiTree, at: (p: string) => boolean) {",
      "  if (on.includes(t.root.find(P.scrim))) return 1;",
      "  if (at(P.scrim)) return 2;",
      "  if (on[0] === t.root.find(P.scrim)) return 3;",
      "  if (!on.some((n) => n !== t.root.find(P.scrim))) return 4;",
      '  if (on.includes(t.root.find("Overlay Canvas/Scrim"))) return 5;',
      "  if (tappedOutside(on, t.root.find(P.scrim), t.root.find(P.window))) return 6;",
      "  return 0;",
      "}",
    ].join("\n");
    expect(await broken("src/screens/inbox.ts", code)).toEqual(["arcane/tap-outside:5", "arcane/tap-outside:6", "arcane/tap-outside:7", "arcane/tap-outside:8", "arcane/tap-outside:9"]);
  });
});

describe("bundles through the Assets API only", () => {
  const code = [
    'import type { World } from "../content/world";',
    'import { parseBundle } from "../unity/bundle";',
    'import type { Vec3 } from "../unity/skeleton";',
    'import { ContentStore } from "../content/store";',
    'import type { Assets } from "../content/assets";',
    'import { extractUnit, type UnitData } from "../content/unit";',
    'import type { ArenaData } from "../content/arena";',
    'import { unitBundleOf } from "../content/plain";',
    "export type X = [World, typeof parseBundle, Vec3, ContentStore, Assets, typeof extractUnit, UnitData, ArenaData, typeof unitBundleOf];",
  ].join("\n");
  const R = "@typescript-eslint/no-restricted-imports";

  test("outside the worker: the World, a decoder, the content store, a decoding content module's values are caught; types, the Assets API and the plain values pass", async () => {
    expect(await broken("src/ui/tree.ts", code)).toEqual([`${R}:1`, `${R}:2`, `${R}:4`, `${R}:6`]);
    expect(await broken("src/screens/campaign.ts", code)).toEqual([`${R}:1`, `${R}:2`, `${R}:4`, `${R}:6`]);
  });

  test("the connect screen imports the content set (the store); the worker's own code reads bundles", async () => {
    expect(await broken("src/screens/connect.ts", code)).toEqual([`${R}:1`, `${R}:2`, `${R}:6`]);
    expect(await broken("src/content/handlers.ts", code)).toEqual([]);
  });
});

describe("sprites are closed, not their shared bitmaps", () => {
  const code = ["export function free(img: { bitmap: ImageBitmap; close(): void }, own: { bitmap: ImageBitmap | null }) {", "  img.bitmap.close();", "  img.close();", "  own.bitmap?.close();", "}"].join("\n");

  test("a screen closing a sprite's bitmap is caught; closing the sprite passes", async () => {
    expect(await broken("src/screens/home.ts", code)).toEqual(["arcane/shared-bitmap:2", "arcane/shared-bitmap:4"]);
  });

  test("the 3D worlds close the bitmaps they own", async () => {
    expect(await broken("src/three/home-world.ts", code)).toEqual([]);
  });
});

describe("arcane/motion", () => {
  test("a screen's typed duration, hand-written ease or the old punch helpers are caught; the engine's recipes and pending names pass", async () => {
    const code = [
      'import { punchPath } from "./tween";',
      "const SLIDE_S = 0.4;",
      "export const WAIT_MS = 2 * 1000;",
      "const outQuad = (t: number) => 1 - (1 - t) * (1 - t);",
      "function easeInOut(t: number) { return t; }",
      "const CONFIRM_MS = 5000;",
      'import { flyingAlert } from "../motion/recipes";',
      "const at = { s: 1 };",
      "export { punchPath, SLIDE_S, outQuad, easeInOut, CONFIRM_MS, flyingAlert, at };",
    ].join("\n");
    expect(await broken("src/screens/battle-alert.ts", code)).toEqual([1, 2, 3, 4, 5].map((l) => `arcane/motion:${l}`));
    // the motion engine itself holds the timings and eases
    expect(await broken("src/motion/recipes.ts", code)).toEqual([]);
  }, 30_000);

  test("a hand-written shader outside the shader runtime is caught; the runtime runs the content's programs", async () => {
    const code = [
      'import * as THREE from "three";',
      "const m = new THREE.ShaderMaterial({",
      "  vertexShader: `void main() { gl_Position = vec4(0.0); }`,",
      "});",
      "const n = new THREE.MeshBasicMaterial();",
      "export { m, n };",
    ].join("\n");
    expect(await broken("src/three/home-world.ts", code)).toEqual(["arcane/shaders:2", "arcane/shaders:3", "arcane/shaders:3"]);
    expect(await broken("src/three/unity-material.ts", code)).toEqual([]);
  }, 30_000);

  test("text measured by the browser is caught: text lays out with the font's own metrics", async () => {
    const code = ["const ctx = new OffscreenCanvas(1, 1).getContext(\"2d\")!;", "export const w = ctx.measureText(\"a\").width;"].join("\n");
    expect(await broken("src/ui/draw.ts", code)).toEqual(["arcane/text-metrics:2"]);
  }, 30_000);

  test("a raw read of the events or the expedition status is caught: their readers apply the settled milestone rewards", async () => {
    const code = ['import { read } from "../server-requests";', 'export const r = (s: object) => read(s, "get_scheduled_events", {} as never, {} as never, null);'].join("\n");
    expect(await broken("src/screens/events.ts", code)).toEqual(["arcane/settled-rewards:2"]);
    expect(await broken("src/screens/scheduled-events.ts", code)).toEqual([]);
  }, 30_000);
});

describe("arcane/frame-step", () => {
  test("a frame loop's own clamp on the time since the last frame, or a long gap dropped, is caught; frameStep passes", async () => {
    const code = [
      'import { frameStep } from "../motion/clock";',
      "declare const last: number;",
      "export const a = (t: number) => Math.min(0.1, Math.max(0, (t - last) / 1000));",
      "export const b = (now: number, o: { last: number }) => Math.min(1 / 3, now - o.last);",
      "export const c = (gap: number) => (gap > 0 && gap <= 0.3 ? gap : 0);",
      "export const d = () => Math.min((performance.now() - last) / 1000, 0.25);",
      "export const e = (t: number) => frameStep((t - last) / 1000);",
      "export const f = (points: number, prev: number) => Math.min(1, points - prev);",
    ].join("\n");
    expect(await broken("src/screens/tween.ts", code)).toEqual(["arcane/frame-step:3", "arcane/frame-step:4", "arcane/frame-step:5", "arcane/frame-step:6"]);
    expect(await broken("src/motion/clock.ts", code)).toEqual([]);
  }, 30_000);
});

describe("arcane/poll-hook", () => {
  test("a poll waiting for a value to change that passes on a missing hook is caught; one ending in ?? passes", async () => {
    const code = [
      'import { expect, type Page } from "@playwright/test";',
      "declare const page: Page;",
      "declare const hook: () => Promise<{ model: string } | undefined>;",
      'export const a = () => expect.poll(async () => (await hook())?.model).not.toBe("loading");',
      'export const b = () => expect.poll(() => page.evaluate(() => (window as { h?: { x: string } }).h?.x)).not.toBe("a");',
      'export const c = () => expect.poll(async () => (await hook())?.model ?? "loading").not.toBe("loading");',
      'export const d = () => expect.poll(async () => (await hook())?.model).toBe("shown");',
    ].join("\n");
    expect(await broken("tests/e2e/pack.ts", code)).toEqual(["arcane/poll-hook:4", "arcane/poll-hook:5"]);
  }, 30_000);
});

describe("arcane/gpu", () => {
  test("a test's Chromium launched without the GPU arguments is caught; withGpu or GPU_ARGS passes", async () => {
    const code = [
      'import { chromium } from "@playwright/test";',
      'import { GPU_ARGS, withGpu } from "../support/gpu";',
      'export const a = () => chromium.launchPersistentContext("p", { baseURL: "x" });',
      "export const b = () => chromium.launch();",
      'export const c = () => chromium.launchPersistentContext("p", withGpu({ baseURL: "x" }));',
      "export const d = () => chromium.launch({ args: [...GPU_ARGS] });",
    ].join("\n");
    expect(await broken("tests/browser/fakes.ts", code)).toEqual(["arcane/gpu:3", "arcane/gpu:4"]);
  }, 30_000);
});

describe("arcane/battle-continue", () => {
  test("a test reading the result's CONTINUE place itself is caught; tapContinue's own module may", async () => {
    const code = [
      'import type { Page } from "@playwright/test";',
      "declare const page: Page;",
      "export const a = async () => { const c = (await page.evaluate(() => window.__arcaneBattle!.taps.continue))!; await page.mouse.click(c.x, c.y); };",
    ].join("\n");
    expect(await broken("tests/e2e/pack.ts", code)).toEqual(["arcane/battle-continue:3"]);
    expect(await broken("tests/e2e/battle-continue.ts", code)).toEqual([]);
  }, 30_000);
});

describe("arcane/notice: a screen shows no line of its own over the views", () => {
  test("a view's notice is caught in a screen; the alert text and a log are allowed", async () => {
    expect(await broken("src/screens/towers.ts", 'view.notice("Could not do that");')).toEqual(["arcane/notice:1"]);
    expect(await broken("src/screens/towers.ts", 'refuse(assets, view, text, "default");\nnav.log(e);')).toEqual([]);
  });
});
