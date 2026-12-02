// Quick-entry scenarios for the verification CLI: the server's own named states that land an account right before a
// screen that takes long play to reach (a raid's pending chest, an expedition's floor chest or treasure room, a unit
// ready to star up). The server keeps the one list of them (its scenario route, on a test server: tools/e2e-server.sh
// turns it on). The CLI only names one and asks the server to apply it.

/** a scenario as the server lists it */
export interface ScenarioInfo {
  name: string;
  doc: string;
  /** where the client goes next to see it */
  lands: string;
  params: Record<string, string>;
}

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/** what the CLI says when the server has no scenario route */
const NO_ROUTE = "the server has no scenario route: start it with the route on (tools/e2e-server.sh sets ARCANE_SCENARIO_ROUTE=1 on a loopback server) on a server version that has scenarios";

/** The scenarios the server at `origin` offers. */
export async function scenarios(origin: string, fetchFn: Fetch = fetch): Promise<ScenarioInfo[]> {
  const r = await fetchFn(`${origin}/scenarios`);
  if (r.status === 404 || r.status === 405) throw new Error(NO_ROUTE);
  if (!r.ok) throw new Error(`scenarios: ${r.status} ${await r.text()}`);
  const body = (await r.json()) as { scenarios?: ScenarioInfo[] } | ScenarioInfo[];
  return Array.isArray(body) ? body : (body.scenarios ?? []);
}

/**
 * Applies scenario `spec` ("name[:key=value,...]") to the account of device id `anonId` on the server at `origin`
 * (before the client opens the screen it is for); what the server says the client should do next.
 */
export async function applyScenario(origin: string, anonId: string, spec: string, fetchFn: Fetch = fetch): Promise<{ applied: string; lands: string }> {
  const r = await fetchFn(`${origin}/scenarios/apply`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ scenario: spec, anon_id: anonId }) });
  if (r.status === 404 || r.status === 405) throw new Error(NO_ROUTE);
  const body = (await r.json().catch(() => ({}))) as { applied?: string; lands?: string; error?: string };
  if (!r.ok) throw new Error(`scenario ${spec}: ${body.error ?? `${r.status}`}`);
  return { applied: String(body.applied ?? spec), lands: String(body.lands ?? "") };
}
