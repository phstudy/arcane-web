import { pngImages } from "../../src/content/bake/image";
import { deflateSync, inflateSync } from "node:zlib";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BakedCache } from "../../src/content/bake/cache";
import { describe, expect, test } from "vitest";
import { Assets, type WorkerPort } from "../../src/content/assets";
import { assetHandlers } from "../../src/content/handlers";
import { serve, type Request } from "../../src/content/rpc";
import type { World } from "../../src/content/world";
import { Gamedata, GamedataHost, type GamedataSource } from "../../src/content/gamedata";
import { Loc, parseLoc } from "../../src/content/loc";

const RAW = {
  unit: [
    { id: 1, nameKey: "A_NAME" },
    { id: 2, nameKey: "B_NAME" },
    { nameKey: "NO_ID" },
  ],
  constants: [{ maxLevel: 60 }],
  lone: { x: 1 },
  empty: [],
};

const blob = (o: unknown) => new Blob([JSON.stringify(o)]);
const loc = new Loc(parseLoc("A_NAME|Alpha\n"));

describe("GamedataHost (worker side)", () => {
  test("parses the JSON once, on the first request, and answers the named tables", async () => {
    let reads = 0;
    const host = new GamedataHost(async (path) => {
      reads++;
      expect(path).toBe("gamedata/gamedata-static.json");
      return blob(RAW);
    });
    expect(reads).toBe(0);
    expect(await host.tables(["unit", "constants"])).toEqual({ unit: RAW.unit, constants: RAW.constants });
    await host.tables(["lone"]);
    expect(reads).toBe(1);
  });

  test("a table the data lacks is left out", async () => {
    const host = new GamedataHost(async () => blob(RAW));
    expect(await host.tables(["nope"])).toEqual({});
  });
});

describe("GamedataHost failures and wiring", () => {
  test("a failed read is retried by the next request", async () => {
    let reads = 0;
    const host = new GamedataHost(async () => {
      if (reads++ === 0) throw new Error("disk");
      return blob(RAW);
    });
    await expect(host.tables(["unit"])).rejects.toThrow("disk");
    expect(await host.tables(["constants"])).toEqual({ constants: RAW.constants });
    expect(reads).toBe(2);
  });

  test("bad JSON is retried too", async () => {
    let reads = 0;
    const host = new GamedataHost(async () => (reads++ === 0 ? new Blob(["{nope"]) : blob(RAW)));
    await expect(host.tables(["unit"])).rejects.toThrow();
    expect((await host.tables(["unit"])).unit).toEqual(RAW.unit);
  });

  test("with baked results: the tables are baked one by one on the first read and read without the JSON after", async () => {
    const files = new Map<string, Uint8Array>();
    const store = { get: async (p: string) => files.get(p) ?? null, put: async (p: string, d: Uint8Array) => void files.set(p, d) };
    const zlib = { deflate: async (d: Uint8Array) => new Uint8Array(deflateSync(d)), inflate: async (d: Uint8Array) => new Uint8Array(inflateSync(d)) };
    const first = new BakedCache(store, pngImages(zlib));
    expect((await new GamedataHost(async () => blob(RAW), first).tables(["unit", "nope"])).unit).toEqual(RAW.unit);
    await first.flush();
    let reads = 0;
    const host = new GamedataHost(async () => (reads++, blob(RAW)), new BakedCache(store, pngImages(zlib)));
    expect(await host.tables(["unit", "nope"])).toEqual({ unit: RAW.unit });
    expect(reads).toBe(0);
  });

  test("Assets.tables reaches the host through the worker handler", async () => {
    const handlers = assetHandlers({} as World, undefined, new GamedataHost(async () => blob(RAW)));
    const port: WorkerPort = {
      onmessage: null,
      postMessage(msg) {
        void serve(handlers, { postMessage: (m) => port.onmessage?.({ data: m } as MessageEvent) })(msg as Request);
      },
    };
    const gd = await Gamedata.load(new Assets(port), loc, ["unit"]);
    expect(gd.byId("unit").get(1)?.nameKey).toBe("A_NAME");
  });
});

describe("Gamedata", () => {
  const source: GamedataSource = { tables: async (names) => Object.fromEntries(names.filter((n) => n in RAW).map((n) => [n, RAW[n as keyof typeof RAW]])) };

  test("table / single / byId mirror arcane-server", async () => {
    const gd = await Gamedata.load(source, loc, ["unit", "constants", "lone", "empty", "missing"]);
    expect(gd.table("unit")).toHaveLength(3);
    expect(gd.table("lone")).toEqual([{ x: 1 }]); // a lone struct reads as a one-row table
    expect(gd.table("missing")).toEqual([]);
    expect(gd.single("constants")).toEqual({ maxLevel: 60 });
    expect(gd.single("lone")).toEqual({ x: 1 });
    expect(gd.single("empty")).toEqual({});
    expect(gd.single("missing")).toEqual({});
    const units = gd.byId("unit");
    expect([...units.keys()]).toEqual([1, 2]); // rows without an id are skipped
    expect(units.get(2)?.nameKey).toBe("B_NAME");
    expect(gd.byId("unit")).toBe(units); // built once
  });

  test("a table is fetched once; use() adds more; reading an unloaded table fails loudly", async () => {
    const asked: string[][] = [];
    const gd = await Gamedata.load({ tables: async (n) => (asked.push(n), source.tables(n)) }, loc, ["unit"]);
    await gd.use("unit", "constants");
    await gd.use("unit");
    expect(asked).toEqual([["unit"], ["constants"]]);
    expect(() => gd.table("lone")).toThrow(/not loaded/);
  });

  test("locText reads through the Loc", async () => {
    const gd = await Gamedata.load(source, loc);
    expect(gd.locText("A_NAME")).toBe("Alpha");
    expect(gd.locText("OTHER")).toBe("OTHER");
  });
});

const dir = process.env.ARCANE_CONTENT_DIR;
describe.skipIf(!dir)("real gamedata (ARCANE_CONTENT_DIR)", () => {
  test("unit, campaign and constants load; a unit's name key resolves to English", async () => {
    const host = new GamedataHost(async (p) => new Blob([readFileSync(join(dir!, p))]));
    const english = parseLoc(readFileSync(join(dir!, "localization/Loc_English.txt"), "utf8"));
    const gd = await Gamedata.load(host, new Loc(english), ["unit", "campaign", "constants"]);
    expect(gd.table("unit").length).toBeGreaterThan(100);
    expect(gd.table("campaign").length).toBeGreaterThan(0);
    expect(Object.keys(gd.single("constants")).length).toBeGreaterThan(10);
    const unit = gd.table("unit")[0]!;
    const name = gd.locText(unit.nameKey as string);
    expect(name).not.toBe(unit.nameKey);
    expect(name.length).toBeGreaterThan(0);
  });
});
