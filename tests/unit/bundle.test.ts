import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { parseBundle } from "../../src/unity/bundle";
import { parseSerialized, readObject } from "../../src/unity/serialized";
import { makeBundle, makeSerialized, T, type SerializedSpec } from "../support/make-bundle";

const lzmaText = (JSON.parse(readFileSync(new URL("../fixtures/lzma-vectors.json", import.meta.url), "utf8")) as {
  lzma: { name: string; props: string; data: string; size: number }[];
}).lzma.find((v) => v.name === "text")!;
const b64 = (s: string) => new Uint8Array(Buffer.from(s, "base64"));

const gameObject = T.struct("GameObject", "Base", [
  T.vector("m_Component", T.struct("ComponentPair", "data", [T.pptr("component", "Component")])),
  T.u32("m_Layer"),
  T.string("m_Name"),
  T.u16("m_Tag"),
  T.bool("m_IsActive", true),
]);
const behaviour = T.struct("MonoBehaviour", "Base", [
  T.pptr("m_GameObject", "GameObject"),
  T.u8("m_Enabled", true),
  T.pptr("m_Script", "MonoScript"),
  T.string("m_Name"),
  T.vector("grid", T.vector("data", T.int("data"))),
  T.vector("labels", T.string("data")),
  T.vector("flags", T.bool("data")),
  T.vector("raw", T.u8("data")),
  T.float("weight"),
  T.i64("signed"),
  T.u64("unsigned"),
  T.double("ratio"),
  T.i16("short", true),
  T.map("lookup", T.string("first"), T.int("second")),
  T.pair("span", T.u8("first", true), T.string("second")),
  T.typeless("blob"),
  T.struct("Inner", "inner", [T.bool("on"), T.struct("Vector3f", "pos", [T.float("x"), T.float("y"), T.float("z")])]),
  T.int("tail"),
]);
const assetBundle = T.struct("AssetBundle", "Base", [
  T.string("m_Name"),
  T.vector("m_PreloadTable", T.pptr("data", "Object")),
  T.map("m_Container", T.string("first"), T.struct("AssetInfo", "second", [T.int("preloadIndex"), T.int("preloadSize"), T.pptr("asset", "Object")])),
  T.vector("m_Dependencies", T.string("data")),
]);

const goValue = { m_Component: [{ component: { fileId: 0, pathId: 7n } }, { component: { fileId: 1, pathId: -2n } }], m_Layer: 5, m_Name: "Root", m_Tag: 0, m_IsActive: true };
const mbValue = {
  m_GameObject: { fileId: 0, pathId: -1234567890123456789n },
  m_Enabled: 1,
  m_Script: { fileId: 2, pathId: 9007199254740993n },
  m_Name: "Héros ✦ panel",
  grid: [[1, 2, 3], [], [-4]],
  labels: ["a", "", "abcde"],
  flags: [true, false, true],
  raw: new Uint8Array([1, 2, 3, 250, 255]),
  weight: 0.5,
  signed: -5n,
  unsigned: 18446744073709551615n,
  ratio: Math.PI,
  short: -300,
  lookup: [["one", 1], ["two", 2]],
  span: [3, "to"],
  blob: new Uint8Array([9, 8, 7]),
  inner: { on: true, pos: { x: 1.5, y: -2, z: 0.25 } },
  tail: 0x12345678,
};
const abValue = {
  m_Name: "ui_view_test",
  m_PreloadTable: [{ fileId: 0, pathId: 7n }],
  m_Container: [["assets/ui/test.prefab", { preloadIndex: 0, preloadSize: 1, asset: { fileId: 0, pathId: 7n } }]],
  m_Dependencies: ["shared_a", "shared_b"],
};

function spec(version: 21 | 22, bigEndian = false): SerializedSpec {
  return {
    version,
    bigEndian,
    types: [{ classId: 1, root: gameObject }, { classId: 114, root: behaviour }, { classId: 142, root: assetBundle }],
    objects: [
      { pathId: 7n, type: 0, value: goValue },
      { pathId: -1234567890123456789n, type: 1, value: mbValue },
      { pathId: 1n, type: 2, value: abValue },
    ],
    externals: ["archive:/CAB-0A1B2C3D4E5F/CAB-0A1B2C3D4E5F", "Library/unity default resources"],
  };
}

function expectObjects(name: string, data: Uint8Array, version: number) {
  const sf = parseSerialized(name, data);
  expect(sf.version).toBe(version);
  expect(sf.externals).toEqual(["cab-0a1b2c3d4e5f", "unity default resources"]);
  expect([...sf.objects.keys()]).toEqual([7n, -1234567890123456789n, 1n]);
  const go = sf.objects.get(7n)!;
  expect(go.classId).toBe(1);
  expect(go.type).toBe("GameObject");
  expect(sf.objects.get(-1234567890123456789n)!.type).toBe("MonoBehaviour");
  expect(readObject(sf, 7n)).toEqual(goValue);
  const mb = readObject(sf, -1234567890123456789n);
  expect(mb).toEqual(mbValue);
  expect(mb.raw).toBeInstanceOf(Uint8Array);
  expect(mb.blob).toBeInstanceOf(Uint8Array);
  expect(readObject(sf, 1n)).toEqual(abValue);
  expect(() => readObject(sf, 99n)).toThrow(/99/);
}

describe("parseBundle", () => {
  test("format 8, LZ4 blocks and blocks info, padding at start, plus an LZMA block: files round-trip", () => {
    const serialized = makeSerialized(spec(22));
    const resS = new Uint8Array(10_000).map((_, i) => (i * 31) & 0xff);
    const bundle = makeBundle({
      files: [{ name: "CAB-0123", data: serialized }, { name: "CAB-0123.resS", data: resS, flags: 0 }],
      compression: 2,
      blockSize: 4096,
      infoCompression: 2,
      padAtStart: true,
      lzmaFile: { name: "CAB-0123.resource", props: b64(lzmaText.props), stream: b64(lzmaText.data), size: lzmaText.size },
    });
    const b = parseBundle(bundle);
    expect(b.unityVersion).toBe("2020.3.41f1");
    expect(b.files.map((f) => f.name)).toEqual(["CAB-0123", "CAB-0123.resS", "CAB-0123.resource"]);
    expect(b.files[0]!.data).toEqual(serialized);
    expect(b.files[0]!.flags).toBe(4);
    expect(b.files[1]!.data).toEqual(resS);
    expect(b.files[2]!.data.length).toBe(lzmaText.size);
    expectObjects("CAB-0123", b.files[0]!.data, 22);
  });

  test("format 7 (2019.4), stored blocks, blocks info at the end, serialized version 21", () => {
    const serialized = makeSerialized({ ...spec(21), unityVersion: "2019.4.34f1" });
    const b = parseBundle(makeBundle({ format: 7, files: [{ name: "CAB-old", data: serialized }], infoAtEnd: true, blockSize: 1000 }));
    expect(b.unityVersion).toBe("2019.4.34f1");
    expect(b.files[0]!.data).toEqual(serialized);
    expectObjects("CAB-old", b.files[0]!.data, 21);
  });

  test("a big-endian serialized file reads the same values", () => {
    expectObjects("be", makeSerialized(spec(22, true)), 22);
  });

  test("not a UnityFS bundle, encryption, and unknown compression are rejected", () => {
    const serialized = makeSerialized(spec(22));
    expect(() => parseBundle(new TextEncoder().encode("UnityWeb\0garbage"))).toThrow(/UnityFS/);
    // 0x200 is the encryption flag before 2020.3.34
    expect(() => parseBundle(makeBundle({ format: 7, files: [{ name: "x", data: serialized }], flagsOverride: 0x240 }))).toThrow(/encrypt/i);
    expect(() => parseBundle(makeBundle({ files: [{ name: "x", data: serialized }], flagsOverride: 0x1040 }))).toThrow(/encrypt/i);
    expect(() => parseBundle(makeBundle({ files: [{ name: "x", data: serialized }], flagsOverride: 0x44 }))).toThrow(/compression 4/);
  });

  test("a truncated bundle throws", () => {
    const bundle = makeBundle({ files: [{ name: "x", data: makeSerialized(spec(22)) }], compression: 2 });
    expect(() => parseBundle(bundle.subarray(0, bundle.length - 50))).toThrow();
  });
});

describe("parseSerialized", () => {
  test("rejects unsupported versions and sizes that do not match", () => {
    const data = makeSerialized(spec(22));
    const v17 = data.slice();
    new DataView(v17.buffer).setUint32(8, 17);
    expect(() => parseSerialized("x", v17)).toThrow(/version 17/);
    expect(() => parseSerialized("x", data.subarray(0, data.length - 1))).toThrow(/size/);
  });
});
