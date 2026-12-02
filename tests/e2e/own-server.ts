// A spec's own arcane-server (tools/e2e-server.sh) for what the shared one cannot give it, e.g. a calendar that starts
// at a pinned game date: started on a fixed port (the browser keeps a content set per origin) with the spec's settings,
// stopped when the spec is done.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { createInterface } from "node:readline";

export interface OwnServer {
  /** the client's /play/ address */
  url: string;
  stop(): Promise<void>;
}

/**
 * Starts tools/e2e-server.sh on `port` (its battle server on the next one) with `env` over this process's, and
 * resolves once it serves. `served`: the server hands its content set to this computer's browser
 * (ARCANE_LOCAL_WEB_CONTENT), so a profile with no set for the port's origin plays without an import; it serves the
 * client already built in dist/ (the run's build), not a new build that would replace the files under other specs.
 */
export async function startOwnServer(port: number, env: Record<string, string>, { served = true }: { served?: boolean } = {}): Promise<OwnServer> {
  if (served && !existsSync(resolve("dist/index.html"))) throw new Error("no built client in dist/: run `npm run build` first (the end-to-end run's server serves it too)");
  const child = spawn(resolve("tools/e2e-server.sh"), {
    env: { ...process.env, ...env, ARCANE_PORT: String(port), ...(served ? { ARCANE_LOCAL_WEB_CONTENT: "1", ARCANE_E2E_NO_BUILD: "1" } : {}) },
    stdio: ["ignore", "pipe", "inherit"],
  });
  const exited = new Promise<void>((done) => child.once("exit", () => done()));
  const stop = async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
    await exited;
  };
  try {
    const url = await new Promise<string>((done, fail) => {
      createInterface({ input: child.stdout! }).on("line", (line) => line.startsWith("URL ") && done(line.slice(4).trim()));
      void exited.then(() => fail(new Error(`tools/e2e-server.sh exited (${child.exitCode}) before printing its URL`)));
    });
    return { url, stop };
  } catch (e) {
    await stop();
    throw e;
  }
}
