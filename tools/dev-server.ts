// The dev server's port and identity for one working tree. Several checkouts of this repository (worktrees, other
// people's runs) can be open on one machine; each one's dev server takes a port derived from its own folder, and
// answers /__arcane_tree with that folder, so the browser tests only ever reuse a server running this tree's code.
import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { join } from "node:path";
import type { Plugin } from "vite";

/** this working tree's folder (symlinks resolved, so two spellings of one folder agree) */
export const TREE = realpathSync(join(import.meta.dirname, ".."));

/** the first and the count of the ports dev servers take (above the e2e servers' 18xxx-21xxx) */
const BASE = 22000;
const SPAN = 1000;

/** the dev server's port for the tree at `tree`: ARCANE_DEV_PORT, or one fixed by the tree's folder */
export function devPort(tree: string = TREE, env: Record<string, string | undefined> = process.env): number {
  if (env.ARCANE_DEV_PORT) return Number(env.ARCANE_DEV_PORT);
  return BASE + (createHash("sha256").update(tree).digest().readUInt32BE(0) % SPAN);
}

/** the address that answers 200 only from a dev server of the tree at `tree` (and 409 from another tree's) */
export function treeCheckUrl(origin: string, tree: string = TREE): string {
  return `${origin}/__arcane_tree?root=${encodeURIComponent(tree)}`;
}

/** dev server only: /__arcane_tree answers whether the asked folder is the tree it serves */
export function treeIdentity(tree: string = TREE): Plugin {
  return {
    name: "arcane-tree-identity",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use("/__arcane_tree", (req, res) => {
        const asked = new URL(req.url ?? "/", "http://x").searchParams.get("root");
        // 409, not 404: a test runner that finds another tree's server here must not take it as its own
        res.statusCode = asked === tree ? 200 : 409;
        res.setHeader("Content-Type", "text/plain");
        res.end(tree);
      });
    },
  };
}
