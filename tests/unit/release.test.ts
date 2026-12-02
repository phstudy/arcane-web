import { describe, expect, test } from "vitest";
import { GAMEDATA_JSON_PATH, GAMEDATA_PATH, locPath, METADATA_PATH } from "../../src/content/layout";
import { fetchReleasePins, parseReleasePins, RELEASE_NAME, RELEASE_PATH, releaseFit, type ReleasePins } from "../../src/content/release";

const h = (c: string) => c.repeat(64);

/** the server's answer (GET /web/release: the release file's pins) */
const served = {
  release: RELEASE_NAME,
  metadata_sha256: h("a"),
  gamedata_sha256: h("b"),
  gamedata_json_sha256: h("c"),
  localization_sha256: { English: h("1"), French: h("2"), German: h("3") },
};

const pins: ReleasePins = parseReleasePins(served);

/** a set imported exactly as pinned */
const exact = (): Record<string, string> => ({
  [METADATA_PATH]: h("a"),
  [GAMEDATA_PATH]: h("b"),
  [GAMEDATA_JSON_PATH]: h("c"),
  [locPath("English")]: h("1"),
  [locPath("French")]: h("2"),
  [locPath("German")]: h("3"),
});

describe("the release's pins, as the server serves them", () => {
  test("read from the server's answer", () => {
    expect(pins).toEqual({
      release: RELEASE_NAME,
      metadataSha256: h("a"),
      gamedataSha256: h("b"),
      gamedataJsonSha256: h("c"),
      localizationSha256: { English: h("1"), French: h("2"), German: h("3") },
    });
  });

  test("an answer that is not a release's pins is refused, saying what is wrong", () => {
    expect(() => parseReleasePins(null)).toThrow(/not the release's pins/);
    expect(() => parseReleasePins({ ...served, metadata_sha256: "abc" })).toThrow(/metadata_sha256/);
    expect(() => parseReleasePins({ ...served, release: 29 })).toThrow(/release/);
    expect(() => parseReleasePins({ ...served, localization_sha256: { French: h("2") } })).toThrow(/English/);
    expect(() => parseReleasePins({ ...served, localization_sha256: { English: h("1"), French: "x" } })).toThrow(/French/);
  });

  test("asked of the server at its base address; a server that does not answer them is an error", async () => {
    const asked: string[] = [];
    const ok = async (url: string) => {
      asked.push(url);
      return new Response(JSON.stringify(served));
    };
    expect(await fetchReleasePins("http://s:1", ok)).toEqual(pins);
    expect(asked).toEqual([`http://s:1${RELEASE_PATH}`]);
    await expect(fetchReleasePins("http://s:1", async () => new Response("no", { status: 404 }))).rejects.toThrow(/404/);
    await expect(fetchReleasePins("http://s:1", async () => new Response("<html>"))).rejects.toThrow();
  });
});

describe("an imported set against the pins of the server it plays on", () => {
  test("a set exactly as pinned fits, every language shown", () => {
    expect(releaseFit(exact(), pins)).toEqual({ problems: [], languages: new Set(["English", "French", "German"]) });
  });

  test("a language not as pinned (the server rebuilt it after the set was imported), or absent, is shown in English; the set still fits", () => {
    const older = { ...exact(), [locPath("German")]: h("9") };
    delete older[locPath("French")];
    expect(releaseFit(older, pins)).toEqual({ problems: [], languages: new Set(["English"]) });
  });

  test("a language the release does not pin is not shown", () => {
    expect(releaseFit({ ...exact(), [locPath("Klingon")]: h("4") }, pins).languages.has("Klingon")).toBe(false);
  });

  test("the bundle list, the gamedata and English must be as pinned; the gamedata JSON when the set has it", () => {
    const cases: [string, Record<string, string>, RegExp][] = [
      ["another bundle list", { ...exact(), [METADATA_PATH]: h("f") }, /bundle list.*not the release's/],
      ["other gamedata", { ...exact(), [GAMEDATA_PATH]: h("f") }, /gamedata-static\.bin is not the release's/],
      ["other gamedata JSON", { ...exact(), [GAMEDATA_JSON_PATH]: h("f") }, /gamedata-static\.json is not the release's/],
      ["other English", { ...exact(), [locPath("English")]: h("f") }, /Loc_English\.txt is not the release's/],
    ];
    for (const [label, hashes, problem] of cases) expect(releaseFit(hashes, pins).problems.join("\n"), label).toMatch(problem);
    const noJson = exact();
    delete noJson[GAMEDATA_JSON_PATH];
    expect(releaseFit(noJson, pins).problems).toEqual([]);
    for (const path of [METADATA_PATH, GAMEDATA_PATH, locPath("English")]) {
      const without = exact();
      delete without[path];
      expect(releaseFit(without, pins).problems.join("\n"), path).toMatch(/missing/);
    }
  });

  test("a server serving another release does not fit", () => {
    expect(releaseFit(exact(), { ...pins, release: "v30" }).problems.join("\n")).toMatch(/v30/);
  });
});
