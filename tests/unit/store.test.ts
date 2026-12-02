import { describe, expect, test } from "vitest";
import { bundleSource } from "../../src/content/store";

const fails = (name: string) => async (): Promise<Blob> => {
  throw new DOMException("no", name);
};

describe("bundleSource", () => {
  test("reads a bundle from assets/<name> of the set", async () => {
    const paths: string[] = [];
    const source = bundleSource(async (path) => (paths.push(path), new Blob([new Uint8Array([1, 2])])));
    expect([...(await source("ui_x"))!]).toEqual([1, 2]);
    expect(paths).toEqual(["assets/ui_x"]);
  });

  test("a bundle the set lacks is null, whether OPFS says NotFoundError or TypeMismatchError", async () => {
    expect(await bundleSource(fails("NotFoundError"))("x")).toBeNull();
    expect(await bundleSource(fails("TypeMismatchError"))("x")).toBeNull();
  });

  test("any other failure rejects", async () => {
    await expect(bundleSource(fails("NotReadableError"))("x")).rejects.toThrow("no");
  });
});
