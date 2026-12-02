// `npm run web -- <command>`: the verification CLI (tools/web/cli.ts). Node cannot run the sources it imports as they
// are (extensionless imports, enums), so they load through Vite's module runner, as the tests load them.
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("..", import.meta.url));
const { module } = await runnerImport(fileURLToPath(new URL("web/cli.ts", import.meta.url)), { root, configFile: false, logLevel: "error" });
// exit at once: the browser connection would keep the process alive, and the browser and server run on without it
process.exit(await module.main(process.argv.slice(2)));
