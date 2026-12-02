import { describe, expect, test } from "vitest";
import { extractArena } from "../../src/content/arena";
import { World } from "../../src/content/world";
import { makeBundle, makeSerialized, T } from "../support/make-bundle";

// A scene's global unit rim comes from its GlobalRimLight component: the colour of the light on the same GameObject
// (not scaled by its intensity), the direction it points and the component's own min / max. That light lights
// nothing itself, so it is not the scene's main light. A scene without the component has no rim.

const v3 = (name: string) => T.struct("Vector3f", name, [T.float("x"), T.float("y"), T.float("z")]);
const q4 = (name: string) => T.struct("Quaternionf", name, [T.float("x"), T.float("y"), T.float("z"), T.float("w")]);
const rgba = (name: string) => T.struct("ColorRGBA", name, [T.float("r"), T.float("g"), T.float("b"), T.float("a")]);

const TYPES = [
  { classId: 1, root: T.struct("GameObject", "Base", [T.vector("m_Component", T.struct("ComponentPair", "data", [T.pptr("component", "Component")])), T.string("m_Name"), T.bool("m_IsActive", true)]) },
  {
    classId: 4,
    root: T.struct("Transform", "Base", [T.pptr("m_GameObject", "GameObject"), q4("m_LocalRotation"), v3("m_LocalPosition"), v3("m_LocalScale"), T.vector("m_Children", T.pptr("data", "Transform")), T.pptr("m_Father", "Transform")]),
  },
  { classId: 108, root: T.struct("Light", "Base", [T.pptr("m_GameObject", "GameObject"), T.u8("m_Enabled", true), T.int("m_Type"), rgba("m_Color"), T.float("m_Intensity"),
    T.struct("ShadowSettings", "m_Shadows", [T.int("m_Type"), T.float("m_Strength"), T.float("m_Bias"), T.float("m_NormalBias"), T.float("m_NearPlane")]),
    T.struct("LightBakingOutput", "m_BakingOutput", [T.struct("LightmapBakeMode", "lightmapBakeMode", [T.int("lightmapBakeType"), T.int("mixedLightingMode")])])]) },
  { classId: 115, root: T.struct("MonoScript", "Base", [T.string("m_ClassName")]) },
  { classId: 114, root: T.struct("MonoBehaviour", "Base", [T.pptr("m_GameObject", "GameObject"), T.u8("m_Enabled", true), T.pptr("m_Script", "MonoScript"), T.float("_rimMin"), T.float("_rimMax")]) },
];
const p = (pathId: bigint) => ({ fileId: 0, pathId });
const SHADOWS = (type: number) => ({ m_Type: type, m_Strength: 0.8, m_Bias: 0.05, m_NormalBias: 0.4, m_NearPlane: 0.2 });
const ONE = { x: 1, y: 1, z: 1 };
const ZERO = { x: 0, y: 0, z: 0 };
/** 90° about x: the light's forward (+z) turns to -y (pointing down) */
const DOWN = { x: Math.SQRT1_2, y: 0, z: 0, w: Math.SQRT1_2 };
/** 90° about y: forward turns to +x */
const RIGHT = { x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 };

function scene(opts: { rim: boolean; rimEnabled?: boolean }): Uint8Array {
  const objects: { pathId: bigint; type: number; value: Record<string, unknown> }[] = [
    { pathId: 1n, type: 3, value: { m_ClassName: "GlobalRimLight" } },
    // the main light: white at intensity 2, pointing down
    { pathId: 10n, type: 0, value: { m_Component: [{ component: p(20n) }, { component: p(30n) }], m_Name: "Directional Light", m_IsActive: true } },
    { pathId: 20n, type: 1, value: { m_GameObject: p(10n), m_LocalRotation: DOWN, m_LocalPosition: ZERO, m_LocalScale: ONE, m_Children: [], m_Father: p(0n) } },
    // hard shadows at 0.8, a mixed light baked subtractively
    { pathId: 30n, type: 2, value: { m_GameObject: p(10n), m_Enabled: 1, m_Type: 1, m_Color: { r: 1, g: 1, b: 1, a: 1 }, m_Intensity: 2, m_Shadows: SHADOWS(1), m_BakingOutput: { lightmapBakeMode: { lightmapBakeType: 1, mixedLightingMode: 2 } } } },
  ];
  if (opts.rim) {
    // listed first, so a reader taking the first directional light would take it
    objects.unshift(
      { pathId: 11n, type: 0, value: { m_Component: [{ component: p(21n) }, { component: p(31n) }, { component: p(41n) }], m_Name: "Rim", m_IsActive: true } },
      { pathId: 21n, type: 1, value: { m_GameObject: p(11n), m_LocalRotation: RIGHT, m_LocalPosition: ZERO, m_LocalScale: ONE, m_Children: [], m_Father: p(0n) } },
      { pathId: 31n, type: 2, value: { m_GameObject: p(11n), m_Enabled: 1, m_Type: 1, m_Color: { r: 0.1, g: 0.2, b: 0.3, a: 1 }, m_Intensity: 1.5, m_Shadows: SHADOWS(0), m_BakingOutput: { lightmapBakeMode: { lightmapBakeType: 4, mixedLightingMode: 2 } } } },
      { pathId: 41n, type: 4, value: { m_GameObject: p(11n), m_Enabled: opts.rimEnabled === false ? 0 : 1, m_Script: p(1n), _rimMin: 0.5, _rimMax: 1 } },
    );
  }
  const sf = makeSerialized({ types: TYPES, objects });
  return makeBundle({ files: [{ name: "CAB-scene", data: sf }] });
}

async function arenaOf(bytes: Uint8Array) {
  const world = new World(async (n) => (n === "env_test" ? bytes : null));
  return world.withBundle("env_test", () => extractArena(world, "env_test"));
}

describe("arena lighting", () => {
  test("the GlobalRimLight's light: its colour without intensity, its forward (mirrored on x), its min / max; not the main light", async () => {
    const a = await arenaOf(scene({ rim: true }));
    expect(a.rim).not.toBeNull();
    expect(a.rim!.color).toEqual([expect.closeTo(0.1, 6), expect.closeTo(0.2, 6), expect.closeTo(0.3, 6), 1]);
    expect(a.rim!.dir.map((v) => Number(v.toFixed(5)) + 0)).toEqual([-1, 0, 0]); // Unity +x, mirrored
    expect([a.rim!.min, a.rim!.max]).toEqual([0.5, 1]);
    // the scene's realtime lights: the main light only (the rim's light lights nothing), in the original's space
    expect(a.lights.map((l) => l.color)).toEqual([[2, 2, 2]]);
    expect(a.lights[0]!.forward.map((v) => Number(v.toFixed(5)) + 0)).toEqual([0, -1, 0]); // shining down
    // its shadows (the pipeline's biases: no per-light override) and its subtractive mixed lighting
    expect(a.lights[0]!.shadows).toEqual({ type: 1, strength: expect.closeTo(0.8, 6), bias: expect.closeTo(0.05, 6), normalBias: expect.closeTo(0.4, 6), nearPlane: expect.closeTo(0.2, 6), pipelineBias: true });
    expect(a.lights[0]!.mixed).toBe(2);
  });

  test("no GlobalRimLight, or a disabled one: no rim, and its light is an ordinary light", async () => {
    expect((await arenaOf(scene({ rim: false }))).rim).toBeNull();
    const off = await arenaOf(scene({ rim: true, rimEnabled: false }));
    expect(off.rim).toBeNull();
    expect(off.lights[0]!.color).toEqual([expect.closeTo(0.15, 6), expect.closeTo(0.3, 6), expect.closeTo(0.45, 6)]);
    // no shadows, realtime
    expect(off.lights[0]!.shadows).toBeNull();
    expect(off.lights[0]!.mixed).toBeUndefined();
  });
});
