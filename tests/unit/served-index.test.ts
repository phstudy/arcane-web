import { describe, expect, test } from "vitest";
import { fetchServedIndex } from "../../src/content/store";

const answer = (status: number, body?: unknown) => async () => new Response(body === undefined ? null : JSON.stringify(body), { status });
const HASH = "a".repeat(64);

describe("the content set the page's own server serves", () => {
  test("none: 204 (a server without the setting, or a request not from its computer), or 404 from an older server", async () => {
    expect(await fetchServedIndex(answer(204))).toBeUndefined();
    expect(await fetchServedIndex(answer(404))).toBeUndefined();
  });
  test("a set: its release and pinned hashes", async () => {
    expect(await fetchServedIndex(answer(200, { release: "v29", sha256: { "gamedata/gamedata-static.bin": HASH } }))).toEqual({ release: "v29", sha256: { "gamedata/gamedata-static.bin": HASH } });
  });
  test("a server that fails says so", async () => {
    await expect(fetchServedIndex(answer(500))).rejects.toThrow(/HTTP 500/);
  });
});
