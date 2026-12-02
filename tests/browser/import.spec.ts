import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, expect, test as base, webkit, type BrowserContext, type Page } from "@playwright/test";
import type { ReleasePins } from "../../src/content/release";
import { WEB_PACK_INDEX, type WebPackIndex } from "../../src/content/web-pack";
import { DEV_CONVERTER } from "../../tools/web-pack/converter-version";
import { bytes, fflateZip, zip64Zip, type TestEntry } from "../support/zip";
import { withGpu } from "../support/gpu";

// One persistent profile per worker: WebKit offers no OPFS to Playwright's ephemeral contexts (getDirectory fails),
// and its profiles share OPFS per origin, so each test works in its own root directory (harness.use) and the WebKit
// project runs one worker (two WebKit processes on one origin's OPFS lose their storage connection).
const test = base.extend<{}, { profile: BrowserContext }>({
  profile: [
    async ({ browserName }, use, workerInfo) => {
      const dir = mkdtempSync(join(tmpdir(), `arcane-web-${browserName}-${workerInfo.workerIndex}-`));
      const baseURL = workerInfo.project.use.baseURL;
      const context = await (browserName === "webkit" ? webkit.launchPersistentContext(dir, { baseURL }) : chromium.launchPersistentContext(dir, withGpu({ baseURL })));
      await use(context);
      await context.close();
      rmSync(dir, { recursive: true, force: true });
    },
    { scope: "worker" },
  ],
  page: async ({ profile }, use) => {
    const page = await profile.newPage();
    await use(page);
    await page.close();
  },
});

const enc = (s: string) => new TextEncoder().encode(s);
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

/** A synthetic content set: 3 bundles, gamedata, two Loc files. `seed` varies the bundle bytes. */
function contentSet(seed: number) {
  const bundles = [
    ["bundle_a", bytes(70_000, seed)],
    ["bundle_b", bytes(1_000, seed + 1)],
    ["shared_c", bytes(200_000, seed + 2)],
  ] as const;
  const metadata = enc(
    JSON.stringify({
      bundleInfo: bundles.map(([name, data], i) => ({ bundleName: name, downloadSizeByte: String(data.length), downloadOrder: i, crc: "1" })),
    }),
  );
  const gamedata = bytes(5_000, 99);
  const english = enc("hello|Hello\n");
  const french = enc("hello|Bonjour\n");
  const files: Record<string, Uint8Array> = {
    "asset_bundle_metadata.json": metadata,
    "gamedata/gamedata-static.bin": gamedata,
    "localization/Loc_English.txt": english,
    "localization/Loc_French.txt": french,
    "assets/.crc_seed.json": enc("{}"),
  };
  for (const [name, data] of bundles) files[`assets/${name}`] = data;
  const pins: ReleasePins = {
    release: "v29",
    metadataSha256: sha(metadata),
    gamedataSha256: sha(gamedata),
    gamedataJsonSha256: "0".repeat(64),
    localizationSha256: { English: sha(english), French: sha(french), German: "1".repeat(64) },
  };
  return { files, pins, bundles };
}

/** the pinned files' hashes an import of `files` records (release.ts SetHashes) */
const hashesOf = (files: Record<string, Uint8Array>) =>
  Object.fromEntries(Object.entries(files).filter(([p]) => p === "asset_bundle_metadata.json" || p.startsWith("gamedata/") || p.startsWith("localization/")).map(([p, d]) => [p, sha(d)]));

function zipOf(files: Record<string, Uint8Array>, prefix = "content/v29/", build = fflateZip): string {
  const entries: TestEntry[] = Object.entries(files).map(([name, data]) => ({
    name: prefix + name,
    data,
    method: name.startsWith("assets/") ? "store" : "deflate",
  }));
  return Buffer.from(build(entries)).toString("base64");
}

async function open(page: Page) {
  await page.goto("/tests/browser/harness.html");
  await expect(page).toHaveTitle("ready");
  const info = test.info();
  await page.evaluate((root) => window.harness.use(root), `t-${info.testId}-${info.repeatEachIndex}`);
}

const importZip = (page: Page, zip: string, pins: ReleasePins | undefined) =>
  page.evaluate(([z, p]) => window.harness.importZip(z, p), [zip, pins] as const);

test("a content set under content/v29/ imports into OPFS, one entry at a time", async ({ page }) => {
  await open(page);
  const set = contentSet(1);
  expect(await page.evaluate(() => window.harness.hasContent())).toBe(false);
  const { report, progress, peakOpenEntries } = await importZip(page, zipOf(set.files), set.pins);
  expect(report).toEqual({ ok: true, bundles: 3, persisted: expect.any(Boolean) }); // persisted: as the browser decides
  expect(peakOpenEntries).toBe(1);
  expect(progress.length).toBeGreaterThan(0);
  expect(progress.at(-1)!.bytesDone).toBe(progress.at(-1)!.bytesTotal);
  expect(await page.evaluate(() => window.harness.hasContent())).toBe(true);
  expect(await page.evaluate(() => window.harness.readText("localization/Loc_French.txt"))).toBe("hello|Bonjour\n");
  const bundle = await page.evaluate(() => window.harness.readText("assets/shared_c").then((t) => t.length));
  expect(bundle).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.harness.tree())).toEqual([
    "v29",
    "v29/.validated",
    "v29/asset_bundle_metadata.json",
    "v29/assets",
    "v29/assets/.crc_seed.json",
    "v29/assets/bundle_a",
    "v29/assets/bundle_b",
    "v29/assets/shared_c",
    "v29/gamedata",
    "v29/gamedata/gamedata-static.bin",
    "v29/localization",
    "v29/localization/Loc_English.txt",
    "v29/localization/Loc_French.txt",
  ]);
  // what a connect checks against the server's pins
  expect(await page.evaluate(() => window.harness.setHashes())).toEqual(hashesOf(set.files));
});

test("a language not as the release pins it (the server rebuilt it) does not refuse the set: it is recorded as it is, for a connect to show it in English", async ({ page }) => {
  await open(page);
  const set = contentSet(13);
  set.files["localization/Loc_French.txt"] = enc("hello|Salut\n");
  const { report } = await importZip(page, zipOf(set.files), set.pins);
  expect(report).toEqual({ ok: true, bundles: 3, persisted: expect.any(Boolean) });
  const hashes = await page.evaluate(() => window.harness.setHashes());
  expect(hashes["localization/Loc_French.txt"]).not.toBe(set.pins.localizationSha256.French);
});

test("without the server's pins (offline) a whole set imports, its hashes recorded for the connect to check; a set lacking a required file is still refused", async ({ page }) => {
  await open(page);
  const set = contentSet(14);
  expect((await importZip(page, zipOf(set.files), undefined)).report.ok).toBe(true);
  expect(await page.evaluate(() => window.harness.setHashes())).toEqual(hashesOf(set.files));
  for (const path of ["localization/Loc_English.txt", "gamedata/gamedata-static.bin"]) {
    const lacking = contentSet(15);
    delete lacking.files[path];
    const { report } = await importZip(page, zipOf(lacking.files), undefined);
    expect(report.ok, path).toBe(false);
    if (!report.ok) expect(report.problems.join("\n"), path).toMatch(new RegExp(`missing .*${path}`));
  }
});

test("a set imported before imports recorded its hashes has them hashed once and recorded", async ({ page }) => {
  await open(page);
  const set = contentSet(16);
  expect((await importZip(page, zipOf(set.files), set.pins)).report.ok).toBe(true);
  await page.evaluate(() => window.harness.writeTree({ "v29/.validated": JSON.stringify({ id: "old" }) }));
  expect(await page.evaluate(() => window.harness.setHashes())).toEqual(hashesOf(set.files));
  expect(JSON.parse(await page.evaluate(() => window.harness.readText(".validated")))).toEqual({ id: "old", sha256: hashesOf(set.files) });
});

test("a content set at the zip root, in Zip64 form, imports too", async ({ page }) => {
  await open(page);
  const set = contentSet(2);
  const { report } = await importZip(page, zipOf(set.files, "", zip64Zip), set.pins);
  expect(report).toEqual({ ok: true, bundles: 3, persisted: expect.any(Boolean) });
  expect(await page.evaluate(() => window.harness.readText("localization/Loc_English.txt"))).toBe("hello|Hello\n");
});

test("bad content sets are refused with their problems and the previous import stays readable", async ({ page }) => {
  await open(page);
  const good = contentSet(3);
  expect((await importZip(page, zipOf(good.files), good.pins)).report.ok).toBe(true);
  const before = await page.evaluate(() => window.harness.readText("asset_bundle_metadata.json"));

  const noEnglish = contentSet(4);
  delete noEnglish.files["localization/Loc_English.txt"];
  const wrongGamedata = contentSet(5);
  wrongGamedata.files["gamedata/gamedata-static.bin"] = bytes(5_000, 1234);
  const shortBundle = contentSet(6);
  shortBundle.files["assets/bundle_b"] = bytes(999, 7);
  const missingBundle = contentSet(7);
  delete missingBundle.files["assets/bundle_a"];
  const wrongList = contentSet(10);
  wrongList.pins.metadataSha256 = "2".repeat(64); // another release's bundle list
  const noList = contentSet(11);
  delete noList.files["asset_bundle_metadata.json"];
  const twoSets = contentSet(12);
  const twoSetsZip = fflateZip(
    ["content/v29/", "content/v30/"].flatMap((prefix) =>
      Object.entries(twoSets.files).map(([name, data]): TestEntry => ({ name: prefix + name, data, method: "store" })),
    ),
  );
  const truncated = contentSet(9);
  const zip = Buffer.from(zipOf(truncated.files), "base64");

  const cases: [string, string, ReleasePins, RegExp][] = [
    ["no Loc_English.txt", zipOf(noEnglish.files), noEnglish.pins, /Loc_English\.txt/],
    ["wrong gamedata", zipOf(wrongGamedata.files), wrongGamedata.pins, /gamedata.*sha256/],
    ["short bundle", zipOf(shortBundle.files), shortBundle.pins, /bundle_b/],
    ["missing bundle", zipOf(missingBundle.files), missingBundle.pins, /bundle_a/],
    ["wrong bundle list", zipOf(wrongList.files), wrongList.pins, /bundle list.*not the release's/],
    ["no bundle list", zipOf(noList.files), noList.pins, /no asset_bundle_metadata\.json/],
    ["two content sets", Buffer.from(twoSetsZip).toString("base64"), twoSets.pins, /2 content sets/],
    ["truncated", zip.subarray(0, zip.length - 100).toString("base64"), truncated.pins, /truncated/],
  ];
  for (const [label, z, pins, problem] of cases) {
    const { report } = await importZip(page, z, pins);
    expect(report.ok, label).toBe(false);
    if (report.ok) continue;
    expect(report.problems.join("\n"), label).toMatch(problem);
    expect(await page.evaluate(() => window.harness.tree()).then((t) => t.filter((p) => !p.includes("/"))), label).toEqual(["v29"]);
    expect(await page.evaluate(() => window.harness.readText("asset_bundle_metadata.json")), label).toBe(before);
    expect(await page.evaluate(() => window.harness.hasContent()), label).toBe(true);
  }
});

/** a web pack of a synthetic set: its bundle list, gamedata and Loc files, baked results instead of bundles */
function webPack(seed: number, index: Partial<WebPackIndex> = {}) {
  const set = contentSet(seed);
  const files: Record<string, Uint8Array> = {};
  for (const [path, data] of Object.entries(set.files)) if (!path.startsWith("assets/")) files[path] = data;
  // the dev server's client bakes as DEV_CONVERTER
  files["baked/dev/p/index.json"] = enc(JSON.stringify({ format: 1, packs: ["d0", "i0"], entries: {} }));
  files["baked/dev/p/d0"] = bytes(300, seed);
  files["baked/dev/p/i0"] = bytes(500, seed + 1);
  files["baked/0000000000000000/p/d0"] = bytes(10, seed); // another version's: left out
  const sha256 = Object.fromEntries(Object.entries(files).filter(([p]) => p.startsWith("baked/dev/")).map(([p, d]) => [p, createHash("sha256").update(d).digest("hex")]));
  files[WEB_PACK_INDEX] = enc(JSON.stringify({ format: 2, converter: DEV_CONVERTER, complete: true, bundles: 3, records: 1, textures: 1, packs: 2, sha256, playerTypes: false, failedCalls: 0, ...index } satisfies WebPackIndex));
  return { files, pins: set.pins };
}

test("a web pack imports its baked results instead of bundles; one for another client version, or a sample, is refused", async ({ page }) => {
  await open(page);
  const pack = webPack(20);
  const { report } = await importZip(page, zipOf(pack.files, ""), pack.pins);
  expect(report).toEqual({ ok: true, bundles: 3, persisted: expect.any(Boolean) });
  expect(await page.evaluate(() => window.harness.tree())).toEqual([
    "v29",
    "v29/.validated",
    "v29/asset_bundle_metadata.json",
    "v29/baked",
    "v29/baked/dev",
    "v29/baked/dev/p",
    "v29/baked/dev/p/d0",
    "v29/baked/dev/p/i0",
    "v29/baked/dev/p/index.json",
    "v29/gamedata",
    "v29/gamedata/gamedata-static.bin",
    "v29/localization",
    "v29/localization/Loc_English.txt",
    "v29/localization/Loc_French.txt",
    "v29/web-pack.json",
  ]);
  for (const [label, index, problem] of [
    ["another version", { converter: "0000000000000000" }, /another version of this client/],
    ["a sample", { complete: false }, /sample/],
    ["another format", { format: 1 as 2 }, /format 1/],
  ] as const) {
    const other = webPack(21, index);
    const got = (await importZip(page, zipOf(other.files, ""), other.pins)).report;
    expect(got.ok, label).toBe(false);
    if (!got.ok) expect(got.problems.join("\n"), label).toMatch(problem);
  }
  const damaged = webPack(23);
  const d0 = damaged.files["baked/dev/p/d0"]!;
  d0[7] = d0[7]! ^ 1; // after the index was made
  const gotDamaged = (await importZip(page, zipOf(damaged.files, ""), damaged.pins)).report;
  expect(gotDamaged.ok ? "" : gotDamaged.problems.join("\n")).toMatch(/baked\/dev\/p\/d0 is damaged/);
  const wrongLoc = webPack(22);
  wrongLoc.files["localization/Loc_French.txt"] = enc("hello|Salut\n");
  const wrongEnglish = webPack(24);
  wrongEnglish.files["localization/Loc_English.txt"] = enc("hello|Hi\n");
  expect((await importZip(page, zipOf(wrongLoc.files, ""), wrongLoc.pins)).report.ok).toBe(true); // a language not as pinned shows in English, as for a set
  expect((await importZip(page, zipOf(wrongEnglish.files, ""), wrongEnglish.pins)).report.ok).toBe(false); // pinned files are checked as for a set
});

test("a web pack's results are never pruned, and a client of another version is told to import the matching pack", async ({ page }) => {
  await open(page);
  const pack = webPack(30);
  expect((await importZip(page, zipOf(pack.files, ""), pack.pins)).report.ok).toBe(true);
  expect(await page.evaluate(() => window.harness.contentProblem("dev"))).toBeNull();
  expect(await page.evaluate(() => window.harness.contentProblem("abcdef0123456789"))).toMatch(/another version of this client/);
  await page.evaluate(() => window.harness.pruneBaked("abcdef0123456789"));
  expect(await page.evaluate(() => window.harness.tree())).toContain("v29/baked/dev/p/d0");
});

test("results baked on use by another version are pruned unless a tab still uses that version", async ({ page }) => {
  await open(page);
  const set = contentSet(31);
  expect((await importZip(page, zipOf(set.files), set.pins)).report.ok).toBe(true);
  expect(await page.evaluate(() => window.harness.contentProblem("dev"))).toBeNull();
  await page.evaluate(() => window.harness.writeTree({ "v29/baked/old/r/named/a": "x", "v29/baked/held/r/named/a": "y" }));
  expect(await page.evaluate(() => window.harness.bakedRead("held", "r/named/a"))).toBe("y"); // this page now uses "held"
  await page.evaluate(() => window.harness.pruneBaked("new"));
  const tree = await page.evaluate(() => window.harness.tree());
  expect(tree).not.toContain("v29/baked/old");
  expect(tree).toContain("v29/baked/held/r/named/a");
});

test("a baked file being written is not seen until it is whole, and written again it is replaced whole", async ({ page }) => {
  await open(page);
  const set = contentSet(34);
  expect((await importZip(page, zipOf(set.files), set.pins)).report.ok).toBe(true);
  const size = 24 * 1024 * 1024;
  const first = await page.evaluate((n) => window.harness.bakedWriteWhileReading("v1", "r/named/big", n), size);
  expect(first).toEqual({ seen: expect.arrayContaining([-1]) as unknown, after: size });
  expect(first.seen.every((n) => n === -1 || n === size)).toBe(true);
  // a second write of the same result (another worker baking it too) leaves the whole file readable throughout
  const again = await page.evaluate((n) => window.harness.bakedWriteWhileReading("v1", "r/named/big", n), size);
  expect(again).toEqual({ seen: [size], after: size });
  // no half-written leftovers stay beside it
  expect((await page.evaluate(() => window.harness.tree())).filter((p) => p.includes("/r/named/"))).toEqual(["v29/baked/v1/r/named/big"]);
});

test("a bake of a set replaced by a new import is not written into the new set", async ({ page }) => {
  await open(page);
  const first = contentSet(32);
  expect((await importZip(page, zipOf(first.files), first.pins)).report.ok).toBe(true);
  expect(await page.evaluate(() => window.harness.bakedWrite("v1", "r/named/a", "first"))).toBe("ok");
  const second = contentSet(33);
  expect((await importZip(page, zipOf(second.files), second.pins)).report.ok).toBe(true);
  expect(await page.evaluate(() => window.harness.bakedWrite("v1", "r/named/b", "stale"))).toBe("StaleSetError");
  expect((await page.evaluate(() => window.harness.tree())).filter((p) => p.includes("/baked/"))).toEqual([]);
});

test("a swap interrupted after the old set was removed resumes on the next read", async ({ page }) => {
  await open(page);
  // the import was validated, the old set deleted, and the files half moved when the tab closed
  await page.evaluate(() =>
    window.harness.writeTree({
      "v29.importing/.moving": "{}",
      "v29.importing/localization/Loc_English.txt": "new",
      "v29/asset_bundle_metadata.json": "new list",
    }),
  );
  expect(await page.evaluate(() => window.harness.hasContent())).toBe(true);
  expect(await page.evaluate(() => window.harness.readText("localization/Loc_English.txt"))).toBe("new");
  expect(await page.evaluate(() => window.harness.readText("asset_bundle_metadata.json"))).toBe("new list");
  expect(await page.evaluate(() => window.harness.tree())).toEqual([
    "v29",
    "v29/.validated",
    "v29/asset_bundle_metadata.json",
    "v29/localization",
    "v29/localization/Loc_English.txt",
  ]);
});

test("a swap interrupted before the old set was removed replaces it on the next read", async ({ page }) => {
  await open(page);
  await page.evaluate(() =>
    window.harness.writeTree({
      "v29/.validated": "{}",
      "v29/assets/old_bundle": "old",
      "v29.importing/.validated": "{}",
      "v29.importing/asset_bundle_metadata.json": "new list",
    }),
  );
  expect(await page.evaluate(() => window.harness.hasContent())).toBe(true);
  expect(await page.evaluate(() => window.harness.tree())).toEqual(["v29", "v29/.validated", "v29/asset_bundle_metadata.json"]);
});

test("a swap that fails after the set was validated reports ok, and the next read puts the set in place", async ({ page }) => {
  await open(page);
  const old = contentSet(13);
  expect((await importZip(page, zipOf(old.files), old.pins)).report.ok).toBe(true);
  const set = contentSet(14);
  set.files["localization/Loc_French.txt"] = enc("hello|Salut\n");
  set.pins.localizationSha256.French = sha(set.files["localization/Loc_French.txt"]!);
  const report = await page.evaluate(([z, p]) => window.harness.importWithFailingSwap(z, p), [zipOf(set.files), set.pins] as const);
  expect(report).toEqual({ ok: true, bundles: 3 });
  expect(await page.evaluate(() => window.harness.hasContent())).toBe(true);
  expect(await page.evaluate(() => window.harness.readText("localization/Loc_French.txt"))).toBe("hello|Salut\n");
  expect(await page.evaluate(() => window.harness.tree()).then((t) => t.filter((p) => !p.includes("/")))).toEqual(["v29"]);
});

test("an OPFS whose access handles close asynchronously (older iOS) still imports whole files", async ({ page }) => {
  await open(page);
  const set = contentSet(15);
  const got = await page.evaluate(([z, p]) => window.harness.importWithAsyncHandles(z, p), [zipOf(set.files), set.pins] as const);
  expect(got).toEqual({ report: { ok: true, bundles: 3 }, openHandles: 0 });
  expect(await page.evaluate(() => window.harness.readText("localization/Loc_French.txt"))).toBe("hello|Bonjour\n");
});

test("an import the browser has no room for is refused before anything is written", async ({ page }) => {
  await open(page);
  const set = contentSet(16);
  const zip = zipOf(set.files);
  const tight = await page.evaluate(([z, p]) => window.harness.importWithRoom(z, p, 1 << 20), [zip, set.pins] as const);
  expect(tight.hasContent).toBe(false);
  expect(tight.report).toEqual({ ok: false, problems: [expect.stringMatching(/^not enough storage: the import needs about 65 MB, the browser offers 1 MB more/)] });
  expect(await page.evaluate(() => window.harness.tree())).toEqual([]);
  const roomy = await page.evaluate(([z, p]) => window.harness.importWithRoom(z, p, 1 << 30), [zip, set.pins] as const);
  expect(roomy).toEqual({ report: { ok: true, bundles: 3, persisted: true }, hasContent: true });
});

/** answers SERVED_PATH (store.ts) as arcane-server does for this computer's browser: `files` of `set`, or 404 for all */
async function serve(page: Page, set: ReturnType<typeof contentSet> | null, release = "v29"): Promise<string[]> {
  const asked: string[] = [];
  await page.unroute("**/web/content**");
  await page.route("**/web/content**", (route) => {
    const path = new URL(route.request().url()).pathname;
    asked.push(path);
    if (!set) return route.fulfill({ status: 404 });
    if (path === "/web/content") return route.fulfill({ json: { release, sha256: hashesOf(set.files) } });
    const data = set.files[path.slice("/web/content/".length)];
    return data ? route.fulfill({ body: Buffer.from(data) }) : route.fulfill({ status: 404 });
  });
  return asked;
}

const linkServed = (page: Page) => page.evaluate(() => window.harness.linkServed());

test("the set the page's own server serves (the desktop program) is used without an import: read from the server, its hashes the server's, baked results kept here", async ({ page }) => {
  await open(page);
  const set = contentSet(20);
  const asked = await serve(page, set);
  expect(await linkServed(page)).toBe(true);
  expect(await page.evaluate(() => window.harness.hasContent())).toBe(true);
  expect(await page.evaluate(() => window.harness.setHashes())).toEqual(hashesOf(set.files));
  expect(await page.evaluate(() => window.harness.readText("localization/Loc_French.txt"))).toBe("hello|Bonjour\n");
  expect(asked).toContain("/web/content/localization/Loc_French.txt");
  // nothing of the set is copied: only its marker, and what is baked from it
  expect(await page.evaluate(() => window.harness.bakedWrite("c1", "t/0a", "baked"))).toBe("ok");
  expect(await page.evaluate(() => window.harness.bakedRead("c1", "t/0a"))).toBe("baked");
  expect(await page.evaluate(() => window.harness.tree())).toEqual(["v29", "v29/.validated", "v29/baked", "v29/baked/c1", "v29/baked/c1/t", "v29/baked/c1/t/0a"]);
  // a file the server does not serve is missing, as in an imported set
  expect(await page.evaluate(() => window.harness.readText("assets/nope").then(() => "read", (e: unknown) => (e as Error).name))).toBe("NotFoundError");
  // the same set again: nothing changes
  expect(await linkServed(page)).toBe(true);
  expect(await page.evaluate(() => window.harness.bakedRead("c1", "t/0a"))).toBe("baked");
});

test("a served set the server changed is linked again (the old one's baked results go); one it no longer serves is dropped; another release's is not linked", async ({ page }) => {
  await open(page);
  await serve(page, contentSet(21));
  expect(await linkServed(page)).toBe(true);
  expect(await page.evaluate(() => window.harness.bakedWrite("c1", "t/0a", "baked"))).toBe("ok");
  const changed = contentSet(22);
  changed.files["localization/Loc_French.txt"] = enc("hello|Salut\n");
  await serve(page, changed);
  expect(await linkServed(page)).toBe(true);
  expect(await page.evaluate(() => window.harness.setHashes())).toEqual(hashesOf(changed.files));
  expect(await page.evaluate(() => window.harness.tree())).toEqual(["v29", "v29/.validated"]);
  await serve(page, null);
  expect(await linkServed(page)).toBe(false);
  expect(await page.evaluate(() => window.harness.hasContent())).toBe(false);
  await serve(page, contentSet(23), "v30");
  expect(await linkServed(page)).toBe(false);
  expect(await page.evaluate(() => window.harness.hasContent())).toBe(false);
});

test("a set the player imported is kept over the one the server serves", async ({ page }) => {
  await open(page);
  const own = contentSet(24);
  expect((await importZip(page, zipOf(own.files), own.pins)).report.ok).toBe(true);
  const asked = await serve(page, contentSet(25));
  expect(await linkServed(page)).toBe(false);
  expect(asked).toEqual([]);
  expect(await page.evaluate(() => window.harness.setHashes())).toEqual(hashesOf(own.files));
  // and an import over a served set replaces it
  await open(page);
  await serve(page, contentSet(26));
  expect(await linkServed(page)).toBe(true);
  expect((await importZip(page, zipOf(own.files), own.pins)).report.ok).toBe(true);
  expect(await linkServed(page)).toBe(false);
  expect(await page.evaluate(() => window.harness.readText("localization/Loc_French.txt"))).toBe("hello|Bonjour\n");
});
