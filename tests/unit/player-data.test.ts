// The app package's player data: files stored without typetrees read with trees taken from bundles (by layout hash)
// and with the written layouts of the scripts no bundle carries; loose files load with their references; the APK's
// data files are found and their split parts joined in order.
import { describe, expect, test } from "vitest";
import { harvestTypeTrees, playerTypeTrees, typesWanted, type TypeTreePool } from "../../src/content/player-types";
import { appPackageTypes, harvestOrder, hashOf, isAppPackage, playerFiles, PLAYER_BUNDLE } from "../../src/content/player-import";
import { crc32 } from "node:zlib";
import { ZipWriter } from "../../tools/web-pack/zip-writer";
import { World, type LooseFiles } from "../../src/content/world";
import type { ZipEntry } from "../../src/content/zip";
import { makeBundle, makeSerialized, T, type NodeSpec } from "../support/make-bundle";

const thing = T.struct("Thing", "Base", [T.string("m_Name"), T.int("count"), T.pptr("link", "Thing")]);
const script = T.struct("MonoScript", "Base", [T.string("m_ClassName")]);
// what the written layout of a backdrop scrim view reads
const pptr = (name: string, target: string) => T.pptr(name, target);
const scrimBehaviour: NodeSpec = T.struct("MonoBehaviour", "Base", [
  pptr("m_GameObject", "GameObject"),
  T.bool("m_Enabled", true),
  pptr("m_Script", "MonoScript"),
  T.string("m_Name"),
  T.struct("SerializedFields", "_serializedFields", [
    pptr("MainCanvas", "$Canvas"),
    T.vector("AutoLocalizedFields", T.struct("AutoLocalizedLabel", "data", [pptr("Label", "$Label"), T.string("LocKey")])),
    T.vector("FontsForBundledFallbackInjection", pptr("data", "$TMP_FontAsset")),
    T.float("ScrimRevealDelay"),
    T.float("RevealDuration"),
    pptr("CanvasGroup", "$CanvasGroup"),
    T.float("HideDuration"),
  ]),
]);
const hashA = new Uint8Array(16).fill(0xa1);
const hashS = new Uint8Array(16).fill(0x51);
const hashM = new Uint8Array(16).fill(0x77);
const none = { fileId: 0, pathId: 0n };

/** a player data file: a thing and a scrim behaviour, stored without typetrees; its script lives in "scripts" */
const dataFile = makeSerialized({
  typeTrees: false,
  externals: ["scripts"],
  scriptTypes: [{ fileId: 1, pathId: 5n }],
  types: [
    { classId: 1, root: thing, hash: hashA },
    { classId: 114, root: scrimBehaviour, hash: hashM },
  ],
  objects: [
    { pathId: 1n, type: 0, value: { m_Name: "a", count: 7, link: { fileId: 0, pathId: 1n } } },
    {
      pathId: 2n,
      type: 1,
      value: {
        m_GameObject: none,
        m_Enabled: 1,
        m_Script: { fileId: 1, pathId: 5n },
        m_Name: "",
        _serializedFields: { MainCanvas: none, AutoLocalizedFields: [], FontsForBundledFallbackInjection: [], ScrimRevealDelay: 0.25, RevealDuration: 0.5, CanvasGroup: none, HideDuration: 0.75 },
      },
    },
  ],
});
/** the scripts file, stored without typetrees too */
const scriptsFile = makeSerialized({ typeTrees: false, types: [{ classId: 115, root: script, hash: hashS }], objects: [{ pathId: 5n, type: 0, value: { m_ClassName: "BackdropScrimViewMonoBehaviour" } }] });
/** a content bundle storing the thing's and the script's types with their trees */
const contentBundle = makeBundle({
  files: [
    {
      name: "CAB-content",
      data: makeSerialized({
        types: [
          { classId: 1, root: thing, hash: hashA },
          { classId: 115, root: script, hash: hashS },
        ],
        objects: [],
      }),
    },
  ],
});

async function* bundles(...list: Uint8Array[]): AsyncGenerator<Uint8Array> {
  for (const b of list) yield b;
}

describe("player data typetrees", () => {
  test("the types a treeless file uses are wanted; harvesting takes their trees from bundles by layout hash", async () => {
    const wanted = typesWanted([
      { name: "data", data: dataFile },
      { name: "scripts", data: scriptsFile },
    ]);
    expect([...wanted].sort()).toEqual([`114:${"77".repeat(16)}`, `115:${"51".repeat(16)}`, `1:${"a1".repeat(16)}`]);
    const pool: TypeTreePool = {};
    const missing = await harvestTypeTrees(wanted, bundles(new Uint8Array([1, 2, 3]), contentBundle), pool);
    // the behaviour's layout is in no bundle: the written one reads it
    expect([...missing]).toEqual([`114:${"77".repeat(16)}`]);
    expect(Object.keys(pool).length).toBe(2);
  });

  test("a World over loose files reads them with the pool's trees and the written script layouts", async () => {
    const pool: TypeTreePool = {};
    await harvestTypeTrees(typesWanted([{ name: "data", data: dataFile }, { name: "scripts", data: scriptsFile }]), bundles(contentBundle), pool);
    const files: Record<string, Uint8Array> = { data: dataFile, scripts: scriptsFile };
    const world = new World(
      async (name): Promise<LooseFiles | null> => {
        const file = name.slice(PLAYER_BUNDLE.length);
        return files[file] ? { serialized: { name: file, data: files[file] }, resources: [], depPrefix: PLAYER_BUNDLE } : null;
      },
      { typeTrees: playerTypeTrees(pool) },
    );
    await world.withBundle(`${PLAYER_BUNDLE}data`, () => {
      expect(world.readIn(`${PLAYER_BUNDLE}data`, 1n)).toEqual({ m_Name: "a", count: 7, link: { fileId: 0, pathId: 1n } });
      const fields = world.readIn(`${PLAYER_BUNDLE}data`, 2n)._serializedFields as Record<string, number>;
      expect(fields.ScrimRevealDelay).toBe(0.25);
      expect(fields.HideDuration).toBe(0.75);
      // the reference resolves to the loose file loaded as its dependency
      expect(world.bundles).toEqual([`${PLAYER_BUNDLE}scripts`, `${PLAYER_BUNDLE}data`]);
    });
  });

  test("an object whose type has no tree anywhere says so", async () => {
    const world = new World(async () => ({ serialized: { name: "scripts", data: scriptsFile }, resources: [], depPrefix: null }), { typeTrees: playerTypeTrees({}) });
    await world.withBundle("player:scripts", () => expect(() => world.readIn("player:scripts", 5n)).toThrow("has no typetree"));
  });
});

const entry = (name: string, size = 1): ZipEntry => ({ name, method: 0, compressedSize: size, size, crc32: 0, localHeaderOffset: 0 });

describe("app package files", () => {
  test("the data folder's files and its Resources folder's, split parts joined in order; the runtime's files left out", () => {
    const entries = [
      entry("assets/bin/Data/globalgamemanagers"),
      entry("assets/bin/Data/sharedassets0.assets.split10"),
      entry("assets/bin/Data/sharedassets0.assets.split2"),
      entry("assets/bin/Data/sharedassets0.assets.split0"),
      entry("assets/bin/Data/Resources/unity_builtin_extra"),
      entry("assets/bin/Data/0123abcd.resource"),
      entry("assets/bin/Data/Managed/Metadata/global-metadata.dat"),
      entry("assets/bin/Data/boot.config"),
      entry("assets/bin/Data/ScriptingAssemblies.json"),
      entry("assets/bundles/ui_fonts"),
      entry("lib/arm64-v8a/libmain.so"),
    ];
    expect(isAppPackage(entries)).toBe(true);
    expect(isAppPackage(entries.slice(1))).toBe(false);
    const files = playerFiles(entries);
    expect(files.map((f) => f.name)).toEqual(["0123abcd.resource", "globalgamemanagers", "sharedassets0.assets", "unity_builtin_extra"]);
    expect(files[2]!.parts.map((p) => p.name)).toEqual([
      "assets/bin/Data/sharedassets0.assets.split0",
      "assets/bin/Data/sharedassets0.assets.split2",
      "assets/bin/Data/sharedassets0.assets.split10",
    ]);
  });

  test("typetrees are taken from the known bundles first, then the small ones by size", async () => {
    const sizes = new Map([["big", 1 << 30], ["b", 20], ["a", 20], ["c", 10], ["ui_fonts", 5 << 20]]);
    const order: string[] = [];
    for await (const _ of harvestOrder({ sizes, read: async (n) => (order.push(n), new Uint8Array()) })) void _;
    expect(order).toEqual(["ui_fonts", "c", "a", "b"]);
  });

  test("an app package's wanted types are read from its serialized files (split ones joined), with its settings file's sha256", async () => {
    const parts: Uint8Array[] = [];
    const zip = new ZipWriter(async (c) => void parts.push(c.slice()));
    const add = (name: string, body: Uint8Array) => zip.add({ name, size: body.length, crc32: crc32(body), method: 0, body });
    await add("assets/bin/Data/globalgamemanagers", scriptsFile);
    await add("assets/bin/Data/sharedassets0.assets.split0", dataFile.subarray(0, 40));
    await add("assets/bin/Data/sharedassets0.assets.split1", dataFile.subarray(40));
    await add("assets/bin/Data/sharedassets0.assets.resS", new Uint8Array([1, 2]));
    await zip.finish();
    const types = await appPackageTypes(new Blob(parts as Uint8Array<ArrayBuffer>[]));
    expect(types!.managersSha256).toBe(hashOf(scriptsFile));
    expect([...types!.wanted].sort()).toEqual([...typesWanted([{ name: "data", data: dataFile }, { name: "scripts", data: scriptsFile }])].sort());
    const other: Uint8Array[] = [];
    const set = new ZipWriter(async (c) => void other.push(c.slice()));
    await set.add({ name: "asset_bundle_metadata.json", size: 2, crc32: crc32(new Uint8Array([123, 125])), method: 0, body: new Uint8Array([123, 125]) });
    await set.finish();
    expect(await appPackageTypes(new Blob(other as Uint8Array<ArrayBuffer>[]))).toBeNull();
  });
});
