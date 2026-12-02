import { describe, expect, test } from "vitest";
import { Loc, parseLoc, servedLoc } from "../../src/content/loc";

describe("Loc", () => {
  const english = parseLoc("hello|Hello\nempty|English text\nname|{0} and {1}\n");

  test("a key the language lacks, or holds empty, comes from English (as the server reads it)", () => {
    const french = new Loc(parseLoc("hello|Bonjour\nempty|\n"), english);
    expect(french.t("hello")).toBe("Bonjour");
    expect(french.t("empty")).toBe("English text");
    expect(french.t("name", "a", 2)).toBe("a and 2");
    expect(french.t("nope")).toBe("nope");
  });

  test("a placeholder's number format: digits with fixed and optional decimals, group separators; a text as it is", () => {
    const loc = new Loc(parseLoc("p|{0:0}% COMPLETE\nd|{0:0.00} / {1:0.#} / {2:0.#}\nn|{0:N0} and {1:N1}\ns|{0:0}\n"));
    expect(loc.t("p", 3)).toBe("3% COMPLETE");
    expect(loc.t("d", 1.5, 2.04, 2.25)).toBe("1.50 / 2 / 2.3");
    expect(loc.t("n", 12345, 2.25)).toBe("12,345 and 2.3");
    expect(loc.t("s", "x")).toBe("x");
    const more = new Loc(parseLoc("p|{0:P0} more\nw|{0:00}:{1:00}\nn|{0:N1}\n"));
    expect(more.t("p", 0.25)).toBe("25% more");
    expect(more.t("w", 5, 30)).toBe("05:30");
    expect(more.t("n", -0.04)).toBe("0.0");
  });
});

describe("Loc.switchTo", () => {
  const files: Record<string, string> = {
    "localization/Loc_English.txt": "hello|Hello\nonly|English only\n",
    "localization/Loc_French.txt": "hello|Bonjour\n",
  };
  const read = async (path: string) => {
    const f = files[path];
    if (f === undefined) throw new Error(`no ${path}`);
    return new Blob([f]);
  };

  test("the same Loc object shows another language afterwards (English behind it), and knows which it shows", async () => {
    const loc = await Loc.load(read, "English");
    expect(loc.language).toBe("English");
    expect(loc.t("hello")).toBe("Hello");
    await loc.switchTo("French");
    expect(loc.language).toBe("French");
    expect(loc.t("hello")).toBe("Bonjour");
    expect(loc.t("only")).toBe("English only");
    await loc.switchTo("English");
    expect(loc.t("hello")).toBe("Hello");
  });

  test("a language the set lacks leaves the Loc as it was and throws", async () => {
    const loc = await Loc.load(read, "French");
    await expect(loc.switchTo("German")).rejects.toThrow();
    expect(loc.language).toBe("French");
    expect(loc.t("hello")).toBe("Bonjour");
  });

  test("a language the server's release does not take from this set reads as English, as the server serves it", async () => {
    const shown = servedLoc(read, new Set(["English"]));
    const loc = await Loc.load(shown, "French");
    expect(loc.language).toBe("French"); // the player's choice stays: the server's own file shows once imported
    expect(loc.t("hello")).toBe("Hello");
    await loc.switchTo("German"); // absent from the set too: English, as the server serves it
    expect(loc.t("hello")).toBe("Hello");
    const both = await Loc.load(servedLoc(read, new Set(["English", "French"])), "French");
    expect(both.t("hello")).toBe("Bonjour");
    expect(await (await shown("asset_bundle_metadata.json").catch((e: Error) => new Blob([e.message]))).text()).toMatch(/asset_bundle_metadata/); // other files as they are
  });

  test("a Loc made from maps cannot switch (it has no files to read)", async () => {
    await expect(new Loc(new Map()).switchTo("French")).rejects.toThrow(/no localization files/);
  });
});
