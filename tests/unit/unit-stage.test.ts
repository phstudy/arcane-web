import { describe, expect, test } from "vitest";
import { extractUnitStage } from "../../src/content/unit-stage";
import { World } from "../../src/content/world";
import { makeBundle, makeSerialized, T } from "../support/make-bundle";

// The detail model's stage values come from the components on its prefab's root: its offset under the marker, the
// store camera's poses and the three lights.

const v3 = (name: string) => T.struct("Vector3f", name, [T.float("x"), T.float("y"), T.float("z")]);
const rgba = (name: string) => T.struct("ColorRGBA", name, [T.float("r"), T.float("g"), T.float("b"), T.float("a")]);
const mbBase = [T.pptr("m_GameObject", "GameObject"), T.u8("m_Enabled", true), T.pptr("m_Script", "MonoScript"), T.string("m_Name")];
const tr = (name: string) => T.struct("T", name, [v3("pos"), v3("rotation"), v3("scale")]);
const lightSpec = (name: string, extra: ReturnType<typeof T.float>[] = []) => T.struct("L", name, [tr("transform"), rgba("color"), T.float("intensity"), ...extra]);

const TYPES = [
  { classId: 142, root: T.struct("AssetBundle", "Base", [T.string("m_Name"), T.vector("m_Dependencies", T.string("data")), T.map("m_Container", T.string("first"), T.struct("AssetInfo", "second", [T.pptr("asset", "Object")]))]) },
  { classId: 1, root: T.struct("GameObject", "Base", [T.vector("m_Component", T.struct("ComponentPair", "data", [T.pptr("component", "Component")])), T.string("m_Name"), T.bool("m_IsActive", true)]) },
  { classId: 115, root: T.struct("MonoScript", "Base", [T.string("m_ClassName")]) },
  { classId: 114, root: T.struct("MonoBehaviour", "Base", [...mbBase, v3("Position"), v3("Rotation"), v3("Scale")]) },
  {
    classId: 114,
    root: T.struct("MonoBehaviour", "Base", [
      ...mbBase,
      T.struct("P", "properties", [
        T.struct("G", "GearViewSetting", [T.struct("C", "camSetup", [tr("transform"), T.float("fov")])]),
        T.struct("S", "SorcererViewSetting", [T.struct("C", "camSetup", [tr("transform"), T.float("fov")])]),
        v3("StoreStartPos"),
        T.float("StoreStartFov"),
        v3("StoreTargetPos"),
        T.float("StoreTargetFov"),
        v3("TargetAngle"),
        T.struct("LS", "lightSetup", [lightSpec("directionalLight"), lightSpec("pointLight", [T.float("range")]), lightSpec("spotLight", [T.float("range"), T.float("innerSpotAngle"), T.float("spotAngle")])]),
      ]),
    ]),
  },
];
const p = (pathId: bigint) => ({ fileId: 0, pathId });
const xyz = (x: number, y: number, z: number) => ({ x, y, z });
const light = (i: number) => ({ transform: { pos: xyz(i, 2, 3), rotation: xyz(45, 50, 186), scale: xyz(1, 1, 1) }, color: { r: 0.5, g: 0.25, b: 1, a: 1 }, intensity: i });

function bundle() {
  const sf = makeSerialized({
    types: TYPES,
    objects: [
      { pathId: 1n, type: 0, value: { m_Name: "unit_hero", m_Dependencies: [], m_Container: [["assets/units/u_hero.prefab", { asset: p(20n) }], ["assets/units/u_hr_hero.prefab", { asset: p(10n) }]] } },
      { pathId: 2n, type: 2, value: { m_ClassName: "UnitDetailsModelTransformOffset" } },
      { pathId: 3n, type: 2, value: { m_ClassName: "UnitStoreCineCameraTransform" } },
      { pathId: 4n, type: 2, value: { m_ClassName: "SquadSelectModelTransformOffset" } },
      { pathId: 5n, type: 2, value: { m_ClassName: "UnitGearModelTransformOffset" } },
      { pathId: 10n, type: 1, value: { m_Component: [{ component: p(13n) }, { component: p(11n) }, { component: p(12n) }, { component: p(14n) }], m_Name: "u_hr_hero", m_IsActive: true } },
      { pathId: 14n, type: 3, value: { m_GameObject: p(10n), m_Enabled: 1, m_Script: p(5n), m_Name: "", Position: xyz(0.19, -0.2, 0.38), Rotation: xyz(0, 347.5, 0), Scale: xyz(1, 1, 1) } },
      { pathId: 11n, type: 3, value: { m_GameObject: p(10n), m_Enabled: 1, m_Script: p(2n), m_Name: "", Position: xyz(0.1, 0, 0), Rotation: xyz(0, 11, 0), Scale: xyz(1.1, 1.1, 1.1) } },
      // another screen's offset on the same root: not the details'
      { pathId: 13n, type: 3, value: { m_GameObject: p(10n), m_Enabled: 1, m_Script: p(4n), m_Name: "", Position: xyz(9, 9, 9), Rotation: xyz(9, 9, 9), Scale: xyz(9, 9, 9) } },
      {
        pathId: 12n,
        type: 4,
        value: {
          m_GameObject: p(10n),
          m_Enabled: 1,
          m_Script: p(3n),
          m_Name: "",
          properties: {
            GearViewSetting: { camSetup: { transform: { pos: xyz(0.29, 0, -0.69), rotation: xyz(0, 0, 0), scale: xyz(0, 0, 0) }, fov: 60 } },
            SorcererViewSetting: { camSetup: { transform: { pos: xyz(0.35, 0, -0.69), rotation: xyz(1, 2, 3), scale: xyz(0, 0, 0) }, fov: 55 } },
            StoreStartPos: xyz(0, -0.13, -0.2),
            StoreStartFov: 60,
            StoreTargetPos: xyz(0, 0.25, 0.63),
            StoreTargetFov: 50,
            TargetAngle: xyz(0, 0, 0),
            lightSetup: { directionalLight: light(1), pointLight: { ...light(2), range: 5 }, spotLight: { ...light(3), range: 4.5, innerSpotAngle: 67, spotAngle: 86 } },
          },
        },
      },
      { pathId: 20n, type: 1, value: { m_Component: [], m_Name: "u_hero", m_IsActive: true } },
    ],
  });
  return makeBundle({ files: [{ name: "CAB-hero", data: sf }] });
}

describe("extractUnitStage", () => {
  test("the named prefab's details offset, store camera poses and lights", async () => {
    const bytes = bundle();
    const world = new World(async (n) => (n === "unit_hero" ? bytes : null));
    await world.loadBundle("unit_hero");
    const s = extractUnitStage(world, "unit_hero", "u_hr_hero");
    expect(s.offset).toEqual({ position: [expect.closeTo(0.1), 0, 0], euler: [0, 11, 0], scale: [expect.closeTo(1.1), expect.closeTo(1.1), expect.closeTo(1.1)] });
    expect(s.camera).toMatchObject({ startFov: 60, targetFov: 50, targetEuler: [0, 0, 0] });
    expect(s.camera.targetPos[2]).toBeCloseTo(0.63);
    expect(s.lights!.directional).toMatchObject({ position: [1, 2, 3], euler: [45, 50, 186], intensity: 1 });
    expect(s.lights!.spot).toMatchObject({ intensity: 3, range: 4.5, innerAngle: 67, angle: 86 });
    expect(s.lights!.point.range).toBe(5);
    // the gear view's turn of the model and the gear / sorcerer stone views' cameras for it
    expect(s.gearOffset!.euler[1]).toBeCloseTo(347.5);
    expect(s.viewCameras!.gear).toEqual({ position: [expect.closeTo(0.29), 0, expect.closeTo(-0.69)], euler: [0, 0, 0], fov: 60 });
    expect(s.viewCameras!.sorcerer).toEqual({ position: [expect.closeTo(0.35), 0, expect.closeTo(-0.69)], euler: [1, 2, 3], fov: 55 });
  });

  test("a prefab without stage components keeps the neutral values; a missing prefab fails", async () => {
    const bytes = bundle();
    const world = new World(async (n) => (n === "unit_hero" ? bytes : null));
    await world.loadBundle("unit_hero");
    const neutral = extractUnitStage(world, "unit_hero", "u_hero");
    expect(neutral).toMatchObject({ offset: { position: [0, 0, 0], scale: [1, 1, 1] }, camera: { startFov: 60, targetFov: 50 }, lights: null });
    expect(neutral.gearOffset).toBeUndefined();
    expect(neutral.viewCameras).toBeUndefined();
    expect(() => extractUnitStage(world, "unit_hero", "u_hr_other")).toThrow('no prefab "u_hr_other"');
  });
});
