// A legacy Animation's clip read into tracks (content/ui-animation.ts): every curve it holds, for the 2D layer and the
// 3D stages alike.
import { describe, expect, it } from "vitest";
import { legacyClip, type UiClip } from "../../src/content/ui-animation";
import { sampleTrack } from "../../src/motion/clip-track";
import { eulerToQuaternion } from "../../src/unity/anim";
import { materialPropertyHash } from "../../src/content/plain";

const v = (x: number, y: number, z: number, w = 0) => ({ x, y, z, w });
/** linear vector keys */
const vkeys = (a: ReturnType<typeof v>, b: ReturnType<typeof v>) => {
  const slope = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z, w: b.w - a.w };
  return [
    { time: 0, value: a, inSlope: slope, outSlope: slope },
    { time: 1, value: b, inSlope: slope, outSlope: slope },
  ];
};
const fkeys = (a: number, b: number) => [
  { time: 0, value: a, inSlope: b - a, outSlope: b - a },
  { time: 1, value: b, inSlope: b - a, outSlope: b - a },
];
const track = (c: UiClip, path: string, prop: string) => c.tracks.find((t) => t.path === path && t.prop === prop);
const at = (c: UiClip, path: string, prop: string, t: number) => sampleTrack(c, track(c, path, prop)!.values, t);

describe("legacy clip", () => {
  it("position and scale on all three axes", () => {
    const c = legacyClip({
      m_Name: "lift",
      m_PositionCurves: [{ path: "Box", curve: { m_Curve: vkeys(v(0, 0, 0), v(2, 4, 6)) } }],
      m_ScaleCurves: [{ path: "", curve: { m_Curve: vkeys(v(1, 1, 1), v(1, 2, 3)) } }],
    });
    expect(c.duration).toBe(1);
    expect(at(c, "Box", "position.z", 0.5)).toBeCloseTo(3);
    expect(at(c, "Box", "position.x", 1)).toBeCloseTo(2);
    expect(at(c, "", "scale.z", 1)).toBeCloseTo(3);
  });

  it("a quaternion rotation: its four channels normalized, and its turn about z for the 2D layer", () => {
    const h = Math.SQRT1_2;
    const c = legacyClip({ m_Name: "open", m_RotationCurves: [{ path: "Lid", curve: { m_Curve: vkeys(v(0, 0, 0, 1), v(h, 0, 0, h)) } }] });
    const q = ["x", "y", "z", "w"].map((a) => at(c, "Lid", `quaternion.${a}`, 1));
    expect(q[0]).toBeCloseTo(h);
    expect(q[3]).toBeCloseTo(h);
    // half way the channels are (0.35, 0, 0, 0.85) before normalizing
    const mid = ["x", "w"].map((a) => at(c, "Lid", `quaternion.${a}`, 0.5));
    expect(Math.hypot(...mid)).toBeCloseTo(1, 2);
    expect(at(c, "Lid", "rotation", 1)).toBeCloseTo(0);
  });

  it("Euler curves turn in Unity's order (z, x, y) and keep their keyed z for the 2D layer past half a turn", () => {
    const c = legacyClip({ m_Name: "spin", m_EulerCurves: [{ path: "", curve: { m_Curve: vkeys(v(0, 0, 0), v(30, 60, 360)), m_RotationOrder: 4 } }] });
    const q = ["x", "y", "z", "w"].map((a) => at(c, "", `quaternion.${a}`, 0.5));
    const want = eulerToQuaternion(15, 30, 180);
    const sign = Math.sign(q[3]! * want[3] + q[0]! * want[0]) || 1;
    q.forEach((x, i) => expect(x * sign).toBeCloseTo(want[i]!, 2));
    expect(at(c, "", "rotation", 0.75)).toBeCloseTo(270);
  });

  it("float curves: 2D properties (active, a label's font colour) and the floats the stages play (material floats and channels)", () => {
    const c = legacyClip({
      m_Name: "fx",
      m_FloatCurves: [
        { path: "Glow", classID: 1, attribute: "m_IsActive", curve: { m_Curve: fkeys(0, 1) } },
        { path: "Label", classID: 114, attribute: "m_fontColor.a", curve: { m_Curve: fkeys(0, 1) } },
        { path: "Glow", classID: 23, attribute: "material._TintColor.g", curve: { m_Curve: fkeys(0, 1) } },
        { path: "Smoke", classID: 198, attribute: "EmissionModule.enabled", curve: { m_Curve: fkeys(1, 0) } },
        { path: "Glow", classID: 23, attribute: "material._DissolveAmount", curve: { m_Curve: fkeys(0, 1) } },
      ],
    });
    expect(at(c, "Glow", "active", 0.25)).toBe(0);
    expect(at(c, "Glow", "active", 1)).toBe(1);
    expect(at(c, "Label", "color.a", 0.5)).toBeCloseTo(0.5);
    const floats = c.tracks.filter((t) => t.prop === "float").map((t) => [t.path, t.drive]);
    expect(floats).toEqual([
      ["Glow", { kind: "material", hash: materialPropertyHash("_TintColor"), channel: 1 }],
      ["Smoke", { kind: "emission" }],
      // a material float
      ["Glow", { kind: "material", hash: materialPropertyHash("_DissolveAmount"), channel: -1 }],
    ]);
  });
});
