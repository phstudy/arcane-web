// The verification CLI's quick-entry scenarios (tools/web/scenario.ts): it names a scenario and the server applies it.
import { describe, expect, test } from "vitest";
import { applyScenario, scenarios } from "../../tools/web/scenario";

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("web CLI scenarios", () => {
  test("applies a scenario to the page's account by its device id; says where the client goes next", async () => {
    const sent: { url: string; body: unknown }[] = [];
    const fetchFn = async (url: string, init?: RequestInit) => {
      sent.push({ url, body: JSON.parse(String(init?.body)) });
      return json(200, { applied: "ursula tier 6 won 1x", lands: "Club adventures → the raid", player: "4B0B" });
    };
    expect(await applyScenario("http://127.0.0.1:1", "anon-1", "raid-reward:raid=ursula", fetchFn)).toEqual({ applied: "ursula tier 6 won 1x", lands: "Club adventures → the raid" });
    expect(sent).toEqual([{ url: "http://127.0.0.1:1/scenarios/apply", body: { scenario: "raid-reward:raid=ursula", anon_id: "anon-1" } }]);
  });

  test("a refusal says the server's reason; a server without the route says how to start one with it", async () => {
    await expect(applyScenario("http://h", "a", "nope", async () => json(400, { error: "unknown scenario 'nope'" }))).rejects.toThrow("scenario nope: unknown scenario 'nope'");
    await expect(applyScenario("http://h", "a", "x", async () => new Response("", { status: 404 }))).rejects.toThrow(/ARCANE_SCENARIO_ROUTE/);
    await expect(scenarios("http://h", async () => new Response("", { status: 404 }))).rejects.toThrow(/no scenario route/);
  });

  test("lists the server's scenarios", async () => {
    const list = [{ name: "unit-star-up", doc: "d", lands: "Collection", params: { unit: "which unit" } }];
    expect(await scenarios("http://h", async () => json(200, list))).toEqual(list);
  });
});
