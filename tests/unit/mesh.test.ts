import { describe, expect, test } from "vitest";
import { assetHandlers } from "../../src/content/handlers";
import { Transfer } from "../../src/content/rpc";
import { battlePrefab, detailPrefab, FALLBACK_UNIT, unitBundleOf } from "../../src/content/plain";
import { extractUnit, type UnitData } from "../../src/content/unit";
import { World } from "../../src/content/world";
import { decodeMesh } from "../../src/unity/mesh";
import { pathHash } from "../../src/unity/skeleton";
import { quadMesh, translation, unitBundle, type UnitSpec } from "../support/make-unit";

const ch = (stream: number, offset: number, format: number, dimension: number) => ({ stream, offset, format, dimension });

function halfFloat(v: number): number {
  const f = new Float32Array([v]);
  const i = new Uint32Array(f.buffer)[0]!;
  const e = ((i >> 23) & 0xff) - 127 + 15;
  return ((i >> 16) & 0x8000) | (e << 10) | ((i >> 13) & 0x3ff);
}

describe("decodeMesh", () => {
  test("streams on 16-byte boundaries, mixed formats, mirrored on x, v flipped, triangles rewound with the base vertex", () => {
    // stream 0: position f32×3 (12 bytes) × 3 vertices = 36 → stream 1 starts at 48: uv f16×2 + colour unorm8×4
    const data = new DataView(new ArrayBuffer(48 + 3 * 8));
    const pos = [
      [1, 2, 3],
      [4, 5, 6],
      [7, 8, 9],
    ];
    pos.forEach((p, v) => p.forEach((x, k) => data.setFloat32(v * 12 + k * 4, x, true)));
    [0.25, 0.5, 0.75].forEach((u, v) => {
      data.setUint16(48 + v * 8, halfFloat(u), true);
      data.setUint16(48 + v * 8 + 2, halfFloat(0.25), true);
      data.setUint32(48 + v * 8 + 4, 0xff00ff00, true); // r 0, g 255, b 0, a 255
    });
    const channels = Array.from({ length: 14 }, () => ch(0, 0, 0, 0));
    channels[0] = ch(0, 0, 0, 3);
    channels[4] = ch(1, 0, 1, 2);
    channels[5] = ch(1, 0, 1, 2); // the lightmap uv set, here reading the same bytes
    channels[3] = ch(1, 4, 2, 4);
    const mesh = {
      m_Name: "m",
      m_SubMeshes: [{ firstByte: 2, indexCount: 3, topology: 0, baseVertex: 1 }],
      m_BindPose: [translation(1, 2, 3)],
      m_BoneNameHashes: [5],
      m_RootBoneNameHash: 5,
      m_IndexFormat: 0,
      m_IndexBuffer: new Uint8Array(new Uint16Array([9, 0, 1, 0]).buffer),
      m_VertexData: { m_VertexCount: 3, m_Channels: channels, m_DataSize: new Uint8Array(data.buffer) },
      m_StreamData: { offset: 0n, size: 0, path: "" },
    };
    const m = decodeMesh(mesh);
    expect([...m.positions]).toEqual([-1, 2, 3, -4, 5, 6, -7, 8, 9]);
    expect([...m.uv!]).toEqual([0.25, 0.75, 0.5, 0.75, 0.75, 0.75]);
    expect([...m.uv2!]).toEqual([0.25, 0.75, 0.5, 0.75, 0.75, 0.75]);
    expect([...m.colors!.slice(0, 4)]).toEqual([0, 1, 0, 1]);
    expect([...m.indices]).toEqual([1, 1, 2]); // (0, 1, 0) + 1, wound (0, 2, 1)
    expect(m.groups).toEqual([{ start: 0, count: 3 }]);
    expect(m.skinIndices).toBeUndefined();
    // S·T(1, 2, 3)·S = T(-1, 2, 3), column-major
    expect([...m.bindPoses.slice(12, 15)]).toEqual([-1, 2, 3]);
    expect(m.boneHashes).toEqual([5]);
  });

  test("skin weights are normalized; blend indices alone mean one bone at full weight", () => {
    const skinned = decodeMesh(quadMesh("q", { skin: true, bones: [1, 2], bindPoses: [translation(0, 0, 0), translation(0, 0, 0)] }));
    expect([...skinned.skinIndices!]).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]);
    expect([...skinned.skinWeights!.slice(0, 4)]).toEqual([1, 0, 0, 0]);

    const one = quadMesh("q", { skin: true, bones: [1, 2], bindPoses: [] }) as { m_VertexData: { m_Channels: ReturnType<typeof ch>[] } };
    one.m_VertexData.m_Channels[12] = ch(0, 0, 0, 0);
    const m = decodeMesh(one as Record<string, unknown>);
    expect([...m.skinWeights!.slice(8, 12)]).toEqual([1, 0, 0, 0]);
    expect(m.skinIndices![8]).toBe(1);
  });

  test("vertex data in the bundle's resource file", () => {
    const q = quadMesh("q", { skin: false, bones: [], bindPoses: [] }) as Record<string, unknown> & { m_VertexData: { m_DataSize: Uint8Array } };
    const bytes = q.m_VertexData.m_DataSize;
    const res = new Uint8Array(100 + bytes.length);
    res.set(bytes, 100);
    q.m_VertexData.m_DataSize = new Uint8Array(0);
    q.m_StreamData = { offset: 100n, size: bytes.length, path: "archive:/CAB-x/CAB-x.resS" };
    const m = decodeMesh(q, (name) => (name === "archive:/CAB-x/CAB-x.resS" ? res : undefined));
    expect(m.positions[3]).toBe(-0.5);
    expect(() => decodeMesh(q)).toThrow(/resource file .* is not loaded/);
  });

  test("a bad index or short vertex data is an error, not garbage", () => {
    const q = quadMesh("q", { skin: false, bones: [], bindPoses: [] }) as Record<string, unknown>;
    expect(() => decodeMesh({ ...q, m_IndexBuffer: new Uint8Array(new Uint16Array([0, 1, 9, 0, 0, 0]).buffer) })).toThrow(/index 9 beyond 4 vertices/);
    const vd = q.m_VertexData as Record<string, unknown>;
    expect(() => decodeMesh({ ...q, m_VertexData: { ...vd, m_VertexCount: 40 } })).toThrow(/too short/);
  });
});

async function unitOf(spec: UnitSpec): Promise<UnitData> {
  const bundle = unitBundle(spec);
  const world = new World(async (name) => (name === "unit_test" ? bundle : null));
  return world.withBundle("unit_test", () => extractUnit(world, "unit_test/u_test"));
}

const named = (d: UnitData, name: string) => d.nodes.findIndex((n) => n.name === name);

describe("extractUnit", () => {
  for (const hierarchy of [false, true]) {
    test(`skinned body, rigid prop, hidden node and clip (${hierarchy ? "transform hierarchy" : "optimized avatar"})`, async () => {
      const d = await unitOf({ hierarchy });
      expect(d.name).toBe("u_test");
      const model = named(d, "model");
      const root = named(d, "e_root");
      const top = named(d, "e_top");
      expect(d.nodes[root]!.parent).toBe(model);
      expect(d.nodes[top]).toMatchObject({ parent: root, position: [-0, 1, 0] });
      expect(d.nodes[named(d, "hidden")]!.active).toBe(false);

      const body = d.meshes.find((m) => m.name === "body_geo")!;
      expect(body.skin!.bones).toEqual([root, top]);
      expect([...body.skin!.bindPoses.slice(28, 31)]).toEqual([-0, -1, 0]);
      // no bone weights: a rigid child of its bone, through its bind pose
      const prop = d.meshes.find((m) => m.name === "prop_geo")!;
      expect(prop.skin).toBeUndefined();
      expect(prop.node).toBe(top);
      expect([...prop.local!.slice(12, 15)]).toEqual([-0, -1, 0]);
      const hidden = d.meshes.find((m) => m.name === "hidden_geo")!;
      expect(hidden.node).toBe(named(d, "hidden"));

      expect(d.materials).toEqual([expect.objectContaining({ name: "test_mat", shader: 0, textures: { _MainTex: { texture: 0, st: [1, 1, 0, 0] } } })]);
      expect(d.textures[0]).toMatchObject({ name: "test_d", width: 4, height: 1 });

      const [clip, off] = d.clips;
      expect(clip).toMatchObject({ name: "combat_idle", duration: 1, loop: true });
      // on / off curves drive the GameObject (its node), also where its mesh rides on a bone
      expect(off!.tracks.map((t) => [t.node, t.property, [...t.values].every((v) => v === 0)])).toEqual([
        [named(d, "prop"), "active", true],
        [named(d, "body"), "enabled", true],
      ]);
      expect(prop.gameObject).toBe(named(d, "prop"));
      const track = (node: number, property: string) => clip!.tracks.find((t) => t.node === node && t.property === property)!;
      const pos = track(top, "position").values;
      expect([pos[0], pos[1], pos[2]]).toEqual([-0.25, 1, 0.25]); // streamed: y = 1 + t
      expect(pos[30 * 3 + 1]).toBeCloseTo(2, 5);
      expect(track(root, "scale").values[15 * 3]).toBeCloseTo(1.5, 5); // dense
      expect([...track(root, "quaternion").values.slice(0, 4)]).toEqual([0, -0, -0, 1]); // constant
    });
  }

  test("the prefab is the one the asset id names, also when its name does not follow the bundle's", async () => {
    const bundle = unitBundle({ hierarchy: false });
    const world = new World(async (name) => (name === "unit_test" ? bundle : null));
    const alt = await world.withBundle("unit_test", () => extractUnit(world, "unit_test/u_test_alt"));
    expect(alt.name).toBe("u_test_alt");
    expect(alt.meshes.map((m) => m.name)).toEqual(["hidden_geo"]);
    await expect(world.withBundle("unit_test", () => extractUnit(world, "unit_test/u_hr_test"))).rejects.toThrow("unit_test/u_hr_test: no such prefab in unit_test");
  });

  test("an empty asset id is the fallback model", async () => {
    const asked: string[] = [];
    const world = new World(async (name) => (asked.push(name), null));
    await expect(world.withBundle(unitBundleOf(""), () => extractUnit(world, ""))).rejects.toThrow();
    expect(asked).toEqual(["unit_fallback"]);
  });

  test("only meshes whose shaders have a program are kept; a unit with none fails", async () => {
    await expect(unitOf({ hierarchy: false, shaderName: "Particles/Additive" })).rejects.toThrow(/nothing to draw \(body: not drawn, no program to draw with \(Particles\/Additive\)/);
  });

  test("a submesh drawn with another shader is left out, the rest of its mesh stays", async () => {
    const d = await unitOf({ hierarchy: false, secondShader: "Studio/Unlit Reflective" });
    expect(d.meshes.find((m) => m.name === "body_geo")!.materials).toEqual([0, -1]);
    expect(d.skipped).toEqual(["body: submeshes not drawn, no program to draw with (Studio/Unlit Reflective)"]);
  });

  test("a material in an absent bundle leaves its mesh out, the rest stays", async () => {
    const d = await unitOf({ hierarchy: false, missingMaterial: true });
    expect(d.meshes.map((m) => m.name).sort()).toEqual(["hidden_geo", "prop_geo"]);
    expect(d.skipped).toEqual(["body: material not in the loaded bundles"]);
  });


  test("the worker's unit method transfers every array, each buffer once", async () => {
    const bundle = unitBundle({ hierarchy: false });
    const handlers = assetHandlers(new World(async (name) => (name === "unit_test" ? bundle : null)));
    const out = await handlers.unit("unit_test/u_test");
    expect(out).toBeInstanceOf(Transfer);
    const d = out.value;
    const buffers = new Set(out.transfer);
    expect(buffers.size).toBe(out.transfer.length);
    for (const m of d.meshes) expect(buffers.has(m.geometry.positions.buffer as ArrayBuffer)).toBe(true);
    expect(buffers.has(d.clips[0]!.times.buffer as ArrayBuffer)).toBe(true);
    // an RGBA32 texture as its GPU data (rows bottom first), its level moved
    expect(d.textures[0]!.gpu?.[0]?.format).toBe("rgba8");
    expect(buffers.has(d.textures[0]!.gpu![0]!.levels[0]!.buffer as ArrayBuffer)).toBe(true);
    expect(pathHash("e_root")).toBeGreaterThan(0);
  });
});

describe("which prefab a unit shows", () => {
  const unit = {
    prefab: "unit_hero/u_hr_hero",
    skins: [
      { skinItemId: 11, prefab: "unit_hero_gold/u_hr_hero_gold" },
      { skinItemId: 12, prefab: "" },
    ],
  };

  test("detail model: the displayed skin's prefab, else the unit's, else the fallback", () => {
    expect(detailPrefab(unit)).toBe("unit_hero/u_hr_hero");
    expect(detailPrefab(unit, 11n)).toBe("unit_hero_gold/u_hr_hero_gold");
    expect(detailPrefab(unit, 12n)).toBe("unit_hero/u_hr_hero"); // a skin without a prefab of its own
    expect(detailPrefab(unit, 99n)).toBe("unit_hero/u_hr_hero");
    expect(detailPrefab({ prefab: "" })).toBe(FALLBACK_UNIT);
  });

  test("battle model: the spawn's alternative prefab, else the battle's asset id, else the fallback", () => {
    const u = { assetId: "unit_hero_gold/u_hero_gold", altPrefabs: [{ id: 1, assetId: "unit_hero/u_hero_avatar" }] };
    expect(battlePrefab(u)).toBe("unit_hero_gold/u_hero_gold");
    expect(battlePrefab(u, 1)).toBe("unit_hero/u_hero_avatar");
    expect(battlePrefab(u, 2)).toBe("unit_hero_gold/u_hero_gold");
    expect(battlePrefab({ assetId: "", altPrefabs: [] })).toBe(FALLBACK_UNIT);
    expect(unitBundleOf("")).toBe("unit_fallback");
  });
});

describe("a unit model of the app package", () => {
  test("is read in the app package's player data (a `player:` file), not in the content set", async () => {
    const bundle = unitBundle({ hierarchy: false });
    const content = new World(async () => null);
    const player = new World(async (name) => (name === "player:unit_test" ? bundle : null));
    const handlers = assetHandlers(content, undefined, undefined, { player: async () => player });
    const got = await handlers.unit("player:unit_test/u_test");
    const data = (got instanceof Transfer ? got.value : got) as UnitData;
    expect(data.name).toBe("u_test");
  });
});
