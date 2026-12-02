import { describe, expect, test } from "vitest";
import { bindingCurves, clipCurves, eulerToQuaternion, MATERIAL_BINDING, RENDERER_BINDING, materialProperty, materialPropertyHash, resampleClip, streamedCurves } from "../../src/unity/anim";
import { boneIndex, pathHash, skeletonFromAvatar } from "../../src/unity/skeleton";
import { none, streamedWords } from "../support/make-unit";

/** attribute hashes of GameObject.m_IsActive and Renderer.m_Enabled: CRC-32 of the property name */
const ACTIVE = pathHash("m_IsActive");
const ENABLED = pathHash("m_Enabled");
const bind = (path: number, attribute: number, typeID = 4, isPPtrCurve = 0) => ({ path, attribute, script: none, typeID, customType: 0, isPPtrCurve });

function clip(opts: {
  streamed?: number[];
  streamedCount?: number;
  dense?: { frames: number; curves: number; rate: number; begin: number; samples: number[] };
  constant?: number[];
  bindings: ReturnType<typeof bind>[];
  start?: number;
  stop: number;
  loop?: boolean;
}): Record<string, unknown> {
  const d = opts.dense ?? { frames: 0, curves: 0, rate: 30, begin: 0, samples: [] };
  return {
    m_Name: "clip",
    m_MuscleClip: {
      m_Clip: {
        data: {
          m_StreamedClip: { data: opts.streamed ?? [], curveCount: opts.streamedCount ?? 0 },
          m_DenseClip: { m_FrameCount: d.frames, m_CurveCount: d.curves, m_SampleRate: d.rate, m_BeginTime: d.begin, m_SampleArray: d.samples },
          m_ConstantClip: { data: opts.constant ?? [] },
        },
      },
      m_StartTime: opts.start ?? 0,
      m_StopTime: opts.stop,
      m_LoopTime: opts.loop ?? true,
    },
    m_ClipBindingConstant: { genericBindings: opts.bindings },
  };
}

describe("curves", () => {
  test("a streamed curve evaluates each key's cubic from its time until the next key; the -inf frame holds its value", () => {
    const words = streamedWords([
      { time: -Infinity, keys: [{ curve: 0, coeff: [9, 9, 9, 5] }] },
      { time: 0, keys: [{ curve: 0, coeff: [1, 2, 3, 4] }] },
      { time: 1, keys: [{ curve: 0, coeff: [0, 0, -1, 10] }] },
      { time: Infinity, keys: [{ curve: 0, coeff: [0, 0, 0, 77] }] },
    ]);
    const c = streamedCurves(words).get(0)!;
    expect(c(-0.5)).toBe(5);
    expect(c(0)).toBeCloseTo(4);
    expect(c(0.5)).toBeCloseTo(1 * 0.125 + 2 * 0.25 + 3 * 0.5 + 4);
    expect(c(1.5)).toBeCloseTo(9.5);
  });

  test("streamed, dense and constant curves are numbered one after the other; dense samples interpolate linearly", () => {
    const words = streamedWords([{ time: 0, keys: [{ curve: 0, coeff: [0, 0, 0, 1] }] }]);
    const curves = clipCurves(
      clip({ streamed: words, streamedCount: 1, dense: { frames: 3, curves: 2, rate: 10, begin: 0.1, samples: [0, 10, 1, 20, 2, 30] }, constant: [7], bindings: [], stop: 1 }),
    );
    expect([...curves.keys()].sort()).toEqual([0, 1, 2, 3]);
    expect(curves.get(1)!(0.15)).toBeCloseTo(0.5);
    expect(curves.get(2)!(0.25)).toBeCloseTo(25);
    expect(curves.get(2)!(5)).toBeCloseTo(30); // clamped after the last frame
    expect(curves.get(2)!(0)).toBeCloseTo(10); // and before the first
    expect(curves.get(3)!(0.3)).toBe(7);
  });

  test("bindings take 3 curves (position, scale, euler), 4 (rotation) or 1 (others, a PPtr curve too: it is left out)", () => {
    const b = bindingCurves(clip({ bindings: [bind(1, 1), bind(1, 2), bind(2, 0, 137), bind(3, 0, 212, 1), bind(1, 3), bind(1, 4)], stop: 1 }));
    expect(b.map((x) => [x.first, x.count])).toEqual([
      [0, 3],
      [3, 4],
      [7, 1],
      [9, 3],
      [12, 3],
    ]);
  });
});

describe("resampleClip", () => {
  const top = pathHash("root/top");
  const nodeOf = (h: number) => (h === top ? 7 : undefined);

  test("samples at 30 per second from start to stop inclusive, mirrored on x; other bindings are skipped", () => {
    const words = streamedWords([{ time: 0.5, keys: [0, 1, 2].map((c) => ({ curve: c, coeff: [0, 0, c === 0 ? 2 : 0, c] as [number, number, number, number] })) }]);
    const out = resampleClip(clip({ streamed: words, streamedCount: 3, constant: [3], bindings: [bind(top, 1), bind(pathHash("nope"), 0, 137)], start: 0.5, stop: 1.5 }), nodeOf);
    expect(out.duration).toBe(1);
    expect(out.times.length).toBe(31);
    expect(out.times[30]).toBeCloseTo(1);
    expect(out.skipped).toBe(1);
    expect(out.tracks).toHaveLength(1);
    const t = out.tracks[0]!;
    expect(t).toMatchObject({ node: 7, property: "position" });
    // x = 2 t (from the clip's start), mirrored
    expect(t.values[15 * 3]).toBeCloseTo(-1, 5);
    expect([t.values[15 * 3 + 1], t.values[15 * 3 + 2]]).toEqual([1, 2]);
  });

  test("a clip shorter than a frame still has two samples", () => {
    const out = resampleClip(clip({ constant: [1, 1, 1], bindings: [bind(top, 3)], stop: 0 }), nodeOf);
    expect([...out.times]).toEqual([0, expect.closeTo(1 / 30, 6)]);
    expect([...out.tracks[0]!.values]).toEqual([1, 1, 1, 1, 1, 1]);
  });

  test("quaternions are mirrored, normalized and kept in one hemisphere; euler angles become quaternions", () => {
    const dense = { frames: 2, curves: 4, rate: 1, begin: 0, samples: [0, 0, 0, 2, 0, 0, 0, -1] };
    const out = resampleClip(clip({ dense, constant: [90, 0, 0], bindings: [bind(top, 2), bind(top, 4)], stop: 1 }), nodeOf, { rate: 1 });
    const q = out.tracks[0]!;
    expect(q.property).toBe("quaternion");
    expect([...q.values.slice(0, 4)]).toEqual([0, -0, -0, 1]);
    // (0, 0, 0, -1) is the same rotation: flipped next to (0, 0, 0, 1)
    expect([...q.values.slice(4, 8)]).toEqual([-0, 0, 0, 1]);
    const e = out.tracks[1]!;
    const s = Math.SQRT1_2;
    expect(e.values[0]).toBeCloseTo(s, 5);
    expect(e.values[3]).toBeCloseTo(s, 5);
  });

  test("GameObject active and renderer enabled curves become on / off tracks of their GameObject; other components' are skipped", () => {
    const prop = pathHash("prop");
    const words = streamedWords([
      { time: -Infinity, keys: [{ curve: 0, coeff: [0, 0, 0, 1] }] },
      { time: 0.5, keys: [{ curve: 0, coeff: [0, 0, 0, 0] }] },
    ]);
    const bindings = [bind(prop, ACTIVE, 1), bind(prop, ENABLED, 25), bind(prop, ENABLED, 137), bind(prop, ENABLED, 96), bind(prop, ENABLED, 20)];
    const out = resampleClip(clip({ streamed: words, streamedCount: 1, constant: [0, 1, 0, 0], bindings, stop: 1 }), nodeOf, { rate: 4, gameObjectOf: (h) => (h === prop ? 3 : undefined) });
    expect(out.tracks.map((t) => [t.node, t.property])).toEqual([
      [3, "active"],
      [3, "enabled"],
      [3, "enabled"],
    ]);
    expect([...out.tracks[0]!.values]).toEqual([1, 1, 0, 0, 0]);
    expect([...out.tracks[1]!.values]).toEqual([0, 0, 0, 0, 0]);
    expect([...out.tracks[2]!.values]).toEqual([1, 1, 1, 1, 1]);
    expect(out.skipped).toBe(2); // a trail's and a camera's enabled flag: nothing the unit draws
  });

  test("asked for, other floats become float tracks with what they drive: a material colour's channel, a particle module, a script field", () => {
    const vfx = pathHash("vfx");
    const tintA = (materialPropertyHash("_TintColor") | (7 << 28)) >>> 0;
    const emission = pathHash("EmissionModule.enabled");
    const bindings = [
      { ...bind(vfx, tintA, 199), customType: MATERIAL_BINDING },
      { ...bind(vfx, emission, 198), customType: 27 },
      { ...bind(vfx, pathHash("_amount"), 114), script: { fileId: 0, pathId: 42n } },
      bind(vfx, ACTIVE, 1),
    ];
    const out = resampleClip(clip({ constant: [0.25, 1, 3, 1], bindings, stop: 1 }), nodeOf, { rate: 2, gameObjectOf: (h) => (h === vfx ? 5 : undefined), floats: true });
    expect(out.tracks.map((t) => [t.node, t.property, t.values[0], t.binding])).toEqual([
      [5, "float", 0.25, { typeID: 199, customType: MATERIAL_BINDING, attribute: tintA }],
      [5, "float", 1, { typeID: 198, customType: 27, attribute: emission }],
      [5, "float", 3, { typeID: 114, customType: 0, attribute: pathHash("_amount"), script: "42" }],
      [5, "active", 1, undefined],
    ]);
    expect(materialProperty(tintA)).toEqual({ hash: materialPropertyHash("_TintColor"), channel: 3 });
    // not asked for: skipped as before
    expect(resampleClip(clip({ constant: [0.25, 1, 3, 1], bindings, stop: 1 }), nodeOf, { gameObjectOf: () => 5 }).skipped).toBe(3);
  });

  test("a renderer's material reference curve is a material track of its slot: the caller's material per sample", () => {
    const geo = pathHash("node/geo");
    const pptr = (slot: number, typeID = 23) => ({ ...bind(geo, slot, typeID, 1), customType: RENDERER_BINDING });
    // a flag curve, then two material curves (slot 0 steps from mapping entry 0 to 1 at 0.5 s; slot 1 holds entry 2)
    const words = streamedWords([
      { time: -Infinity, keys: [{ curve: 0, coeff: [0, 0, 0, 1] }, { curve: 1, coeff: [0, 0, 0, 0] }] },
      { time: 0.5, keys: [{ curve: 1, coeff: [0, 0, 0, 1] }] },
    ]);
    const bindings = [bind(geo, ACTIVE, 1), pptr(0), pptr(1), pptr(0, 212)];
    const c = clip({ streamed: words, streamedCount: 2, constant: [2, 0], bindings, stop: 1 });
    const mapped = [10, 11, -5];
    const out = resampleClip(c, nodeOf, { rate: 4, gameObjectOf: () => 7, materialOf: (i) => (mapped[i]! >= 0 ? mapped[i] : undefined) });
    const mats = out.tracks.filter((t) => t.property === "material");
    expect(mats.map((t) => [t.node, t.slot, [...t.values]])).toEqual([
      [7, 0, [10, 10, 11, 11, 11]],
      [7, 1, [-1, -1, -1, -1, -1]],
    ]);
    // a sprite renderer's reference curve (another kind) and any without materialOf are skipped
    expect(out.skipped).toBe(1);
    expect(resampleClip(c, nodeOf, { rate: 4, gameObjectOf: () => 7 }).tracks.filter((t) => t.property === "material")).toEqual([]);
  });

  test("an on / off curve of a GameObject the prefab does not have is skipped", () => {
    const out = resampleClip(clip({ constant: [1], bindings: [bind(pathHash("gone"), ACTIVE, 1)], stop: 1 }), nodeOf, { gameObjectOf: () => undefined });
    expect(out.tracks).toEqual([]);
    expect(out.skipped).toBe(1);
  });

  test("euler order is Z, then X, then Y", () => {
    const [x, y, z, w] = eulerToQuaternion(90, 90, 0);
    // q = qY(90) · qX(90)
    expect([x, y, z, w].map((v) => Number(v.toFixed(4)))).toEqual([0.5, 0.5, -0.5, 0.5]);
  });
});

describe("skeletons", () => {
  test("path hashes are CRC-32 of the path", () => {
    expect(pathHash("")).toBe(0);
    expect(pathHash("123456789")).toBe(0xcbf43926);
  });

  test("an avatar's bones with their default pose, mirrored", () => {
    const avatar = {
      m_Name: "a",
      m_Avatar: {
        m_AvatarSkeleton: { data: { m_Node: [{ m_ParentId: -1 }, { m_ParentId: 0 }], m_ID: [0, pathHash("hips")] } },
        m_DefaultPose: {
          data: {
            m_X: [
              { t: { x: 0, y: 0, z: 0 }, q: { x: 0, y: 0, z: 0, w: 1 }, s: { x: 1, y: 1, z: 1 } },
              { t: { x: 1, y: 2, z: 3 }, q: { x: 0.1, y: 0.2, z: 0.3, w: 0.9 }, s: { x: 2, y: 2, z: 2 } },
            ],
          },
        },
      },
      m_TOS: [
        [0, ""],
        [pathHash("hips"), "hips"],
      ],
    };
    const nodes = skeletonFromAvatar(avatar, "model");
    expect(nodes[0]).toMatchObject({ name: "model", path: "", parent: -1 });
    expect(nodes[1]).toMatchObject({ name: "hips", path: "hips", parent: 0, position: [-1, 2, 3], quaternion: [0.1, -0.2, -0.3, 0.9], scale: [2, 2, 2] });
  });

  test("bone lookup answers for path suffixes too, full paths first", () => {
    const index = boneIndex(["", "rig", "rig/hips", "hips"]);
    expect(index.get(pathHash("rig/hips"))).toBe(2);
    expect(index.get(pathHash("hips"))).toBe(3);
  });
});
