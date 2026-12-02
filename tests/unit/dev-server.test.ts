import { describe, expect, it } from "vitest";
import { createServer } from "vite";
import { devPort, treeCheckUrl, treeIdentity } from "../../tools/dev-server.ts";

describe("dev server per working tree", () => {
  it("takes a port fixed by the tree's folder, different trees apart, the env's when set", () => {
    expect(devPort("/a/tree", {})).toBe(devPort("/a/tree", {}));
    expect(devPort("/a/tree", {})).not.toBe(devPort("/another/tree", {}));
    expect(devPort("/a/tree", {})).toBeGreaterThanOrEqual(22000);
    expect(devPort("/a/tree", {})).toBeLessThan(23000);
    expect(devPort("/a/tree", { ARCANE_DEV_PORT: "5999" })).toBe(5999);
  });

  it("answers the tree check 200 for its own tree and 409 for another's", async () => {
    const server = await createServer({ configFile: false, logLevel: "silent", plugins: [treeIdentity("/my/tree")], server: { port: 0, host: "127.0.0.1" } });
    await server.listen();
    try {
      const address = server.httpServer!.address();
      const origin = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
      expect((await fetch(treeCheckUrl(origin, "/my/tree"))).status).toBe(200);
      expect((await fetch(treeCheckUrl(origin, "/other/tree"))).status).toBe(409);
    } finally {
      await server.close();
    }
  });
});
