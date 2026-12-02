import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";

// Unit models on a test page: a synthetic unit converted, built, animated and sampled; placeholders. Opt-in
// (ARCANE_CONTENT_DIR): every unit model the game data names converted in the worker, units whose clips switch parts
// on and off, and the battle model of unit_mickey_mouse rendered with a fixed viewer camera, saved under
// test-results/ to look at.

async function open(page: Page) {
  await page.goto("/tests/browser/unit.html");
  await expect(page).toHaveTitle("ready");
}

const RED = [255, 0, 0, 255];
const BLACK = [0, 0, 0, 255];
const near = (got: number[], want: number[], tolerance = 8) => got.every((v, i) => Math.abs(v - want[i]!) <= tolerance);

test("the unit details' stage and the battle scene give their WebGL context back when disposed (paging through units, battle after battle)", async ({ page }) => {
  await open(page);
  const warnings: string[] = [];
  page.on("console", (m) => warnings.push(m.text()));
  const lost = await page.evaluate(() => window.unitPage.contextsLost(20));
  expect(lost).toEqual({ details: Array(20).fill(true), battle: Array(20).fill(true) });
  expect(warnings.filter((w) => /too many active webgl contexts/i.test(w))).toEqual([]);
});

test("a synthetic unit skins, carries its rigid prop on the bone and follows its clip", async ({ page }) => {
  await open(page);
  // heights in world units: body (0..1), prop (1..2 on the top bone), empty above; at t = 1 the root is scaled 2× and
  // the top bone raised, so the body reaches 4 and the prop sits at 4..6
  const out = await page.evaluate(() => window.unitPage.synthetic([0.5, 1.5, 3, 5, 6.6]));
  expect(out.clips).toEqual(["combat_idle", "props_off"]);
  expect(out.meshes).toBe(3); // the outline is off (width 0): body, prop and the hidden static mesh
  const [body0, prop0, empty0, high0] = out.t0;
  expect(near(body0!, RED), `body at t0: ${body0}`).toBe(true);
  expect(near(prop0!, RED), `prop at t0: ${prop0}`).toBe(true);
  expect(near(empty0!, BLACK), `empty at t0: ${empty0}`).toBe(true);
  expect(near(high0!, BLACK), `high at t0: ${high0}`).toBe(true);
  const [, , body1, prop1, above1] = out.t1;
  expect(near(body1!, RED), `stretched body at t1: ${body1}`).toBe(true);
  expect(near(prop1!, RED), `prop at t1: ${prop1}`).toBe(true);
  expect(near(above1!, BLACK), `above at t1: ${above1}`).toBe(true);
});

test("a clip switching a GameObject and a renderer off hides their meshes until it stops", async ({ page }) => {
  await open(page);
  // body (0..1, its renderer switched off), prop (1..2, its GameObject switched off while it rides on its bone)
  const out = await page.evaluate(() => window.unitPage.toggled([0.5, 1.5]));
  const [body, prop] = out.off;
  expect(near(body!, BLACK), `body while off: ${body}`).toBe(true);
  expect(near(prop!, BLACK), `prop while off: ${prop}`).toBe(true);
  // drawn again (in the bind pose, without a clip: the sample sits near the texture's red / blue edge)
  const [body1, prop1] = out.after;
  expect(body1![0], `body after: ${body1}`).toBeGreaterThan(150);
  expect(prop1![0], `prop after: ${prop1}`).toBeGreaterThan(150);
});

test("a unit that does not convert shows a placeholder", async ({ page }) => {
  await open(page);
  const out = await page.evaluate(() => window.unitPage.placeholders());
  expect(out.name).toBe("placeholder");
  expect(out.broken).toMatch(/no node 999/);
  expect(out.rejected).toMatch(/unit_nothing\/u_nothing: no unit prefab/);
});

const dir = process.env.ARCANE_CONTENT_DIR;

interface UnitRow {
  prefab?: string;
  battlePrefab?: string;
  skins?: { prefab?: string; battlePrefab?: string }[];
  battleAltPrefabs?: { battlePrefab?: string }[];
}

/** every unit model the content set's game data names: battle (units', skins', alternatives') and detail models */
function namedModels(): { battle: string[]; detail: string[] } {
  const gd = JSON.parse(readFileSync(join(dir!, "gamedata", "gamedata-static.json"), "utf8")) as { unit: UnitRow[] };
  const battle = new Set<string>();
  const detail = new Set<string>();
  for (const u of gd.unit) {
    for (const id of [u.battlePrefab, ...(u.skins ?? []).map((s) => s.battlePrefab), ...(u.battleAltPrefabs ?? []).map((a) => a.battlePrefab)]) if (id) battle.add(id);
    for (const id of [u.prefab, ...(u.skins ?? []).map((s) => s.prefab)]) if (id) detail.add(id);
  }
  return { battle: [...battle].sort(), detail: [...detail].sort() };
}

test("every unit model the game data names converts, from the prefab it names", async ({ page, browserName }) => {
  test.skip(!dir, "needs ARCANE_CONTENT_DIR (the unpacked content set)");
  test.skip(browserName !== "chromium", "one browser is enough for the batch");
  test.setTimeout(3_600_000);
  await open(page);
  const { battle, detail } = namedModels();
  const ids = [...new Set([...battle, ...detail])];
  const out = await page.evaluate((b) => window.unitPage.batch(b), ids);
  const bundles = readdirSync(join(dir!, "assets")).filter((n) => n.startsWith("unit_"));
  const named = new Set(ids.map((id) => id.split("/")[0]!));
  const report = { ...out, battle: battle.length, detail: detail.length, unnamedBundles: bundles.filter((b) => !named.has(b)) };
  mkdirSync("test-results", { recursive: true });
  writeFileSync("test-results/unit_batch.json", JSON.stringify(report, null, 2));
  console.log(`units: ${out.ok.length}/${ids.length} converted in ${Math.round(out.ms)} ms (${bundles.length} unit bundles, ${report.unnamedBundles.length} named by no unit); failed: ${JSON.stringify(out.failed)}`);
  // each model is the prefab its id names
  for (const u of out.ok) expect(u.name.toLowerCase(), u.id).toBe(u.id.slice(u.id.indexOf("/") + 1).toLowerCase());
  expect(out.ok.length / ids.length).toBeGreaterThanOrEqual(0.95);
});

/**
 * Units whose clips switch GameObjects or renderers on and off, rendered at clip times (clip "": no clip, the prefab as
 * it is): vanellope's glitch hides her body between 0.03 and 0.23 s; the ice pillar's and the pillar's clips switch on
 * renderers the prefab has off.
 */
const TOGGLING: [string, string, ...number[]][] = [
  ["unit_vanellope/u_vanellope", "glitch_looped", 0, 0.1],
  ["unit_hydros/u_icepillar", "", 0],
  ["unit_hydros/u_icepillar", "spawn_loop", 0.5],
  ["unit_jafar_pillar/u_jafar_pillar", "", 0],
  ["unit_jafar_pillar/u_jafar_pillar", "pillar_stage_02", 1],
];

test("units whose clips switch parts on and off render both ways", async ({ page, browserName }) => {
  test.skip(!dir, "needs ARCANE_CONTENT_DIR (the unpacked content set)");
  test.skip(browserName !== "chromium", "one browser is enough for a visual check");
  test.setTimeout(600_000);
  await open(page);
  mkdirSync("test-results", { recursive: true });
  for (const [id, clip, ...times] of TOGGLING) {
    for (const t of times) {
      const out = await page.evaluate(([i, c, at]) => window.unitPage.render(i, c, at, 600, 600), [id, clip, t] as const);
      expect(out.failed, id).toBeUndefined();
      writeFileSync(`test-results/toggle_${id.replace("/", "_")}_${clip || "prefab"}_${t}.png`, Buffer.from(out.png.split(",")[1]!, "base64"));
    }
  }
});

test("a real battle model (unit_mickey_mouse) renders with the toon look", async ({ page, browserName }) => {
  test.skip(!dir, "needs ARCANE_CONTENT_DIR (the unpacked content set)");
  test.skip(browserName !== "chromium", "one browser is enough for a visual check");
  test.setTimeout(180_000);
  await open(page);
  const out = await page.evaluate(() => window.unitPage.render("unit_mickey_mouse/u_mickey_mouse", "combat_idle", 0, 900, 700));
  expect(out.failed).toBeUndefined();
  mkdirSync("test-results", { recursive: true });
  writeFileSync("test-results/unit_mickey_mouse.png", Buffer.from(out.png.split(",")[1]!, "base64"));
});
