import { describe, expect, test } from "vitest";
import { World } from "../../src/content/world";
import { makeBundle, makeSerialized, T } from "../support/make-bundle";

const assetBundle = T.struct("AssetBundle", "Base", [T.string("m_Name"), T.vector("m_Dependencies", T.string("data"))]);
const thing = T.struct("Thing", "Base", [T.string("m_Name"), T.pptr("link", "Thing")]);
const behaviour = T.struct("MonoBehaviour", "Base", [T.pptr("m_Script", "MonoScript"), T.string("m_Name")]);
const script = T.struct("MonoScript", "Base", [T.string("m_ClassName")]);
const types = [
  { classId: 142, root: assetBundle },
  { classId: 1, root: thing },
  { classId: 114, root: behaviour },
  { classId: 115, root: script },
];
const none = { fileId: 0, pathId: 0n };

interface Part {
  cab: string;
  deps?: string[];
  externals?: string[];
  things?: { id: bigint; name: string; link?: { fileId: number; pathId: bigint } }[];
  extra?: { name: string; data: Uint8Array }[];
  more?: { id: bigint; type: number; value: Record<string, unknown> }[];
}
function bundle(p: Part): Uint8Array {
  const sf = makeSerialized({
    types,
    externals: p.externals,
    objects: [
      { pathId: 1n, type: 0, value: { m_Name: p.cab, m_Dependencies: p.deps ?? [] } },
      ...(p.things ?? []).map((t) => ({ pathId: t.id, type: 1, value: { m_Name: t.name, link: t.link ?? none } })),
      ...(p.more ?? []).map((m) => ({ pathId: m.id, type: m.type, value: m.value })),
    ],
  });
  return makeBundle({ files: [{ name: p.cab, data: sf }, ...(p.extra ?? []).map((e) => ({ name: e.name, data: e.data, flags: 0 }))] });
}

function setup(parts: Record<string, Part>) {
  const loads: string[] = [];
  const bytes = Object.fromEntries(Object.entries(parts).map(([n, p]) => [n, bundle(p)]));
  const world = new World(async (name) => {
    loads.push(name);
    const b = bytes[name];
    return b ?? null;
  });
  return { world, loads };
}

describe("World", () => {
  test("loads a bundle's dependencies first, each bundle once", async () => {
    const { world, loads } = setup({
      top: { cab: "CAB-top", deps: ["mid", "base"] },
      mid: { cab: "CAB-mid", deps: ["base"] },
      base: { cab: "CAB-base" },
    });
    await world.loadBundle("top");
    await world.loadBundle("mid");
    expect(world.bundles).toEqual(["base", "mid", "top"]);
    expect(loads.sort()).toEqual(["base", "mid", "top"]);
  });

  test("a dependency cycle does not loop", async () => {
    const { world, loads } = setup({ a: { cab: "CAB-a", deps: ["b"] }, b: { cab: "CAB-b", deps: ["a"] } });
    await world.loadBundle("a");
    expect(loads.sort()).toEqual(["a", "b"]);
  });

  test("a PPtr into another bundle resolves through the externals", async () => {
    const { world } = setup({
      ui: {
        cab: "CAB-ui",
        deps: ["shared"],
        externals: ["archive:/CAB-Shared/CAB-Shared"],
        things: [{ id: 5n, name: "button", link: { fileId: 1, pathId: 9n } }],
      },
      shared: { cab: "CAB-shared", things: [{ id: 9n, name: "frame" }] },
    });
    await world.loadBundle("ui");
    const sf = world.file("CAB-ui")!;
    const target = world.resolve(sf, (world.read(sf, 5n) as { link: { fileId: number; pathId: bigint } }).link)!;
    expect(target.sf.name).toBe("CAB-shared");
    expect(world.read(target.sf, target.pathId)).toMatchObject({ m_Name: "frame" });
    expect(world.resolve(sf, { fileId: 0, pathId: 5n })).toEqual({ sf, pathId: 5n });
    expect(world.resolve(sf, none)).toBeNull();
    expect([...world.missing]).toEqual([]);
  });

  test("a PPtr into a bundle outside the set is null and lists the CAB", async () => {
    const { world } = setup({
      ui: { cab: "CAB-ui", externals: ["archive:/CAB-gone/CAB-gone"], things: [{ id: 5n, name: "x", link: { fileId: 1, pathId: 3n } }] },
    });
    await world.loadBundle("ui");
    const sf = world.file("CAB-ui")!;
    expect(world.resolve(sf, { fileId: 1, pathId: 3n })).toBeNull();
    expect(world.resolve(sf, { fileId: 1, pathId: 4n })).toBeNull();
    expect([...world.missing]).toEqual(["cab-gone"]);
  });

  test("reads are cached: one parse per object", async () => {
    const { world } = setup({ ui: { cab: "CAB-ui", things: [{ id: 5n, name: "x" }] } });
    await world.loadBundle("ui");
    const sf = world.file("CAB-ui")!;
    const a = world.read(sf, 5n);
    expect(world.read(sf, 5n)).toBe(a);
    expect(world.parses).toBe(1);
  });

  test("scriptName follows m_Script to the MonoScript's class name", async () => {
    const { world } = setup({
      ui: {
        cab: "CAB-ui",
        more: [
          { id: 7n, type: 3, value: { m_ClassName: "UIButton" } },
          { id: 8n, type: 2, value: { m_Script: { fileId: 0, pathId: 7n }, m_Name: "b" } },
        ],
      },
    });
    await world.loadBundle("ui");
    const sf = world.file("CAB-ui")!;
    expect(world.scriptName(sf, world.read(sf, 8n))).toBe("UIButton");
  });

  test("resource files stay reachable by name; read(bundle, pathId) finds the object", async () => {
    const res = new Uint8Array([1, 2, 3]);
    const { world } = setup({ tex: { cab: "CAB-tex", things: [{ id: 5n, name: "t" }], extra: [{ name: "CAB-tex.resS", data: res }] } });
    await world.loadBundle("tex");
    expect([...world.resource("cab-tex.ress")!]).toEqual([1, 2, 3]);
    expect(world.resource("nope")).toBeUndefined();
    expect(world.readIn("tex", 5n)).toMatchObject({ m_Name: "t" });
    expect(() => world.readIn("tex", 99n)).toThrow(/no object 99/);
  });

  test("a bundle name that is a dotfile is refused", async () => {
    const { world } = setup({});
    await expect(world.loadBundle(".crc_cache.json")).rejects.toThrow(/not a bundle/);
  });

  test("a dependency absent from the set does not fail its dependent", async () => {
    const { world } = setup({
      ui: {
        cab: "CAB-ui",
        deps: ["gone", "shared"],
        externals: ["archive:/CAB-gone/CAB-gone"],
        things: [{ id: 5n, name: "x", link: { fileId: 1, pathId: 3n } }],
      },
      shared: { cab: "CAB-shared" },
    });
    await world.loadBundle("ui");
    expect([...world.missingBundles]).toEqual(["gone"]);
    expect(world.bundles).toEqual(["shared", "ui"]);
    const sf = world.file("CAB-ui")!;
    expect(world.read(sf, 5n)).toMatchObject({ m_Name: "x" });
    expect(world.resolve(sf, { fileId: 1, pathId: 3n })).toBeNull();
    expect([...world.missing]).toEqual(["cab-gone"]);
  });

  test("a requested bundle that is absent, or a present one that is corrupt, still rejects", async () => {
    const world = new World(async (n) => (n === "bad" ? new Uint8Array(10) : null));
    await expect(world.loadBundle("nothere")).rejects.toThrow(/not in the content set/);
    await expect(world.loadBundle("bad")).rejects.toThrow();
  });
});

describe("World.named", () => {
  const withContainer = T.struct("AssetBundle", "Base", [
    T.string("m_Name"),
    T.vector("m_Dependencies", T.string("data")),
    T.map("m_Container", T.string("first"), T.struct("AssetInfo", "second", [T.int("preloadIndex"), T.int("preloadSize"), T.pptr("asset", "Object")])),
  ]);
  const at = (pathId: bigint) => ({ preloadIndex: 0, preloadSize: 1, asset: { fileId: 0, pathId } });

  test("finds an asset by the file name of its container path, without extension, in any case", async () => {
    const sf = makeSerialized({
      types: [{ classId: 142, root: withContainer }, ...types.slice(1)],
      objects: [
        {
          pathId: 1n,
          type: 0,
          value: {
            m_Name: "icons",
            m_Dependencies: [],
            m_Container: [
              ["assets/icons/currency/grind.png", at(7n)],
              ["assets/icons/currency/premium.png", at(8n)],
            ],
          },
        },
        { pathId: 7n, type: 1, value: { m_Name: "grind", link: none } },
        { pathId: 8n, type: 1, value: { m_Name: "premium", link: none } },
      ],
    });
    const bytes = makeBundle({ files: [{ name: "CAB-icons", data: sf }] });
    const world = new World(async (n) => (n === "icons" ? bytes : null));
    await world.loadBundle("icons");
    expect(world.named("icons", "premium")).toEqual({ bundle: "icons", pathId: 8n });
    expect(world.named("icons", "Grind")).toEqual({ bundle: "icons", pathId: 7n });
    expect(() => world.named("icons", "nope")).toThrow(/icons: no asset named nope/);
  });
});

/** lets pending promise chains run (event-loop turns, no wall-clock wait) */
const settle = async () => {
  for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r));
};

describe("World loading order", () => {
  test("concurrent loads of two bundles that depend on each other both settle", async () => {
    const { world } = setup({ a: { cab: "CAB-a", deps: ["b"] }, b: { cab: "CAB-b", deps: ["a"] } });
    const done: string[] = [];
    void world.loadBundle("a").then(() => done.push("a"));
    void world.loadBundle("b").then(() => done.push("b"));
    await settle();
    expect(done.sort()).toEqual(["a", "b"]);
    expect([...world.bundles].sort()).toEqual(["a", "b"]);
  });
});

describe("World memory", () => {
  const parts = (): Record<string, Part> => ({
    a: { cab: "CAB-a", deps: ["base"], externals: ["archive:/CAB-base/CAB-base"], things: [{ id: 5n, name: "a5", link: { fileId: 1, pathId: 9n } }] },
    base: { cab: "CAB-base", things: [{ id: 9n, name: "frame" }] },
    b: { cab: "CAB-b", things: [{ id: 6n, name: "b6" }] },
    c: { cab: "CAB-c", things: [{ id: 7n, name: "c7" }] },
  });
  function capped(maxBytes: number) {
    const loads: string[] = [];
    const bytes = Object.fromEntries(Object.entries(parts()).map(([n, p]) => [n, bundle(p)]));
    const world = new World(
      async (name) => {
        loads.push(name);
        return bytes[name] ?? null;
      },
      { maxBytes },
    );
    return { world, loads };
  }
  async function sizeOf(name: string): Promise<number> {
    const { world } = capped(Infinity);
    await world.loadBundle(name);
    return world.bytesHeld;
  }

  test("bundles beyond the cap are released, least recently used first, and come back on the next use", async () => {
    const { world, loads } = capped(Math.max(await sizeOf("b"), await sizeOf("c")));
    await world.loadBundle("b");
    await world.loadBundle("c");
    expect(world.bundles).toEqual(["c"]);
    expect(world.file("CAB-b")).toBeUndefined();
    const read = await world.withBundle("b", () => world.readIn("b", 6n));
    expect(read).toMatchObject({ m_Name: "b6" });
    expect(loads).toEqual(["b", "c", "b"]);
  });

  test("the cap counts the bundle bytes, the parsed objects and what is derived from them", async () => {
    const { world } = capped(Infinity);
    await world.loadBundle("b");
    const loaded = world.bytesHeld;
    expect(loaded).toBeGreaterThan(0);
    const sf = world.file("CAB-b")!;
    world.read(sf, 6n);
    const parsed = world.bytesHeld;
    expect(parsed).toBeGreaterThan(loaded);
    let made = 0;
    const big = world.derive(sf, "x", () => (made++, new Uint8Array(1000)), (v) => v.byteLength);
    expect(world.derive(sf, "x", () => (made++, new Uint8Array(1000)), (v) => v.byteLength)).toBe(big);
    expect(made).toBe(1);
    expect(world.bytesHeld).toBe(parsed + 1000);
  });

  test("a value derived from a whole bundle is made once while it stays loaded and counted in its bytes", async () => {
    const { world } = capped(Infinity);
    await world.loadBundle("b");
    const before = world.bytesHeld;
    let made = 0;
    const make = () => (made++, new Uint8Array(500));
    const first = world.deriveBundle("b", "scene", make, (v) => v.byteLength);
    expect(world.deriveBundle("b", "scene", make, (v) => v.byteLength)).toBe(first);
    expect(made).toBe(1);
    expect(world.bytesHeld).toBe(before + 500);
    // a bundle that is not loaded keeps nothing
    world.deriveBundle("zz", "scene", make, (v) => v.byteLength);
    world.deriveBundle("zz", "scene", make, (v) => v.byteLength);
    expect(made).toBe(3);
  });

  test("a bundle in use, with its dependencies, is never released", async () => {
    const { world } = capped(Math.max(await sizeOf("b"), await sizeOf("c")));
    await world.withBundle("a", async () => {
      await world.loadBundle("b");
      await world.loadBundle("c");
      // b and c are not in use: over the cap they go, a and base stay
      expect(world.bundles).toEqual(["base", "a"]);
      const sf = world.file("CAB-a")!;
      expect(world.resolve(sf, { fileId: 1, pathId: 9n })).not.toBeNull();
    });
    await world.loadBundle("b");
    expect(world.bundles).toEqual(["b"]);
  });

  test("a dependency released on its own is loaded again when its dependent is used", async () => {
    const [a, base, b] = [await sizeOf("a"), await sizeOf("base"), await sizeOf("b")];
    // a with base is bigger than base alone; room for a and b, not for base besides
    const { world, loads } = capped(a - base + b);
    await world.loadBundle("a");
    await world.loadBundle("b");
    expect(world.bundles).toEqual(["a", "b"]);
    const target = await world.withBundle("a", () => {
      const sf = world.file("CAB-a")!;
      const at = world.resolve(sf, { fileId: 1, pathId: 9n });
      return at && world.read(at.sf, at.pathId);
    });
    expect(target).toMatchObject({ m_Name: "frame" });
    expect(loads).toEqual(["a", "base", "b", "base"]);
    expect([...world.missing]).toEqual([]);
  });
});

describe("scene bundles", () => {
  const sceneAb = T.struct("AssetBundle", "Base", [T.string("m_Name"), T.vector("m_Dependencies", T.string("data")), T.bool("m_IsStreamedSceneAssetBundle")], true);
  const manifestType = T.struct("AssetBundleManifest", "Base", [
    T.string("m_Name"),
    T.map("AssetBundleNames", T.int("first"), T.string("second")),
    T.map("AssetBundleInfos", T.int("first"), T.struct("AssetBundleInfo", "second", [T.vector("AssetBundleDependencies", T.int("data"))])),
  ]);
  const one = (cab: string, classId: number, root: ReturnType<typeof T.struct>, value: Record<string, unknown>) =>
    makeBundle({ files: [{ name: cab, data: makeSerialized({ types: [{ classId, root }], objects: [{ pathId: 1n, type: 0, value }] }) }] });

  test("a scene bundle's dependencies come from the manifest, read once", async () => {
    const bytes: Record<string, Uint8Array> = {
      env_a: one("BuildPlayer-env_a", 142, sceneAb, { m_Name: "env_a", m_Dependencies: [], m_IsStreamedSceneAssetBundle: true }),
      env_b: one("BuildPlayer-env_b", 142, sceneAb, { m_Name: "env_b", m_Dependencies: [], m_IsStreamedSceneAssetBundle: true }),
      manifest: one("CAB-manifest", 290, manifestType, {
        m_Name: "AssetBundleManifest",
        AssetBundleNames: [[0, "env_a"], [1, "shared_tex"], [2, "env_b"]],
        AssetBundleInfos: [[0, { AssetBundleDependencies: [1] }], [1, { AssetBundleDependencies: [] }], [2, { AssetBundleDependencies: [1] }]],
      }),
      shared_tex: bundle({ cab: "CAB-tex" }),
    };
    const loads: string[] = [];
    const world = new World(async (name) => (loads.push(name), bytes[name] ?? null));
    await world.loadBundle("env_a");
    await world.loadBundle("env_b");
    expect(world.bundles).toEqual(["shared_tex", "env_a", "env_b"]);
    expect(loads).toEqual(["env_a", "manifest", "shared_tex", "env_b"]);
  });

  test("an ordinary bundle without dependencies never reads the manifest", async () => {
    const { world, loads } = setup({ ui: { cab: "CAB-ui" } });
    await world.loadBundle("ui");
    expect(loads).toEqual(["ui"]);
  });
});
