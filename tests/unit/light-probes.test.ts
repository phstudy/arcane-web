// Light probes: a renderer's light blended from the probes at its bounds centre (inside a tetrahedron by barycentric
// weights, outside the hull in the cell its hull triangle sweeps along the hull rays), the constants the programs read,
// and those constants turned into a view's own frame (a view instantiated turned reads the world's light by its normals).
import { describe, expect, test } from "vitest";
import * as THREE from "three";
import type { LightProbeSet } from "../../src/content/light-probes";
import { cubicRoots, probeConstants, probeLightAt, shConstants } from "../../src/three/light-probes";
import { defaultTextures, unityMaterials, UnityEnv, type UnityMaterialInput } from "../../src/three/unity-material";
import { parseShader, type UnityShader } from "../../src/unity/shader";
import { PROGRAM, shaderObject } from "../support/make-shader";

const base = parseShader(shaderObject(), () => false)!;
const shader = (code: string): UnityShader => ({ ...base, passes: [{ name: "p0", lightMode: "UniversalForward", state: base.passes[0]!.state, variants: [{ keywords: [], code: 0 }] }], codes: [code] });
const input = (s: UnityShader): UnityMaterialInput => ({ shader: s, keywords: [], floats: {}, colors: {}, textures: {}, queue: -1 });

/** one tetrahedron (0,0,0) (1,0,0) (0,1,0) (0,0,1), its four faces as outer cells, rays pointing away from its centre */
function tetraSet(): LightProbeSet {
  const pos = [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1];
  const c = 0.25;
  const rays = [0, 1, 2, 3].flatMap((i) => {
    const v = new THREE.Vector3(pos[i * 3]! - c, pos[i * 3 + 1]! - c, pos[i * 3 + 2]! - c).normalize();
    return [v.x, v.y, v.z];
  });
  // probe i: a flat light of i + 1 in red (coefficient 0 of the red channel)
  const coefficients = new Float32Array(4 * 27);
  for (let i = 0; i < 4; i++) coefficients[i * 27] = i + 1;
  return {
    positions: new Float32Array(pos),
    coefficients,
    tetrahedra: new Int32Array([0, 1, 2, 3, 1, 2, 3, -1, 0, 2, 3, -1, 0, 1, 3, -1, 0, 1, 2, -1]),
    hullRays: new Float32Array(rays),
  };
}

describe("light probes", () => {
  test("inside: the corners blended by barycentric weights", () => {
    const out = new Float32Array(27);
    expect(probeLightAt(tetraSet(), [0.25, 0.25, 0.25], out)).toBe(true);
    expect(out[0]).toBeCloseTo((1 + 2 + 3 + 4) / 4, 5);
    probeLightAt(tetraSet(), [0, 0, 0], out);
    expect(out[0]).toBeCloseTo(1, 5);
    probeLightAt(tetraSet(), [0.5, 0, 0.5], out);
    expect(out[0]).toBeCloseTo((2 + 4) / 2, 5);
  });

  test("outside: the hull face's probes, carried out along the hull rays", () => {
    const out = new Float32Array(27);
    // far beyond the face x = 0 (probes 0, 2, 3): only those light it
    expect(probeLightAt(tetraSet(), [-50, 0.3, 0.3], out)).toBe(true);
    expect(out[0]).toBeGreaterThanOrEqual(1);
    expect(out[0]).toBeLessThanOrEqual(4);
    // straight below the corner (0,0,0) along y: its own light, wherever far
    probeLightAt(tetraSet(), [0.05, -400, 0.05], out);
    expect(out[0]).toBeGreaterThan(0.99);
    expect(out[0]).toBeLessThan(3);
  });

  test("cubic roots", () => {
    const r = cubicRoots(1, -6, 11, -6).sort((a, b) => a - b);
    expect(r.map((x) => Number(x.toFixed(6)))).toEqual([1, 2, 3]);
    expect(cubicRoots(0, 1, -3, 2).sort()).toEqual([1, 2]);
    expect(cubicRoots(0, 0, 2, -4)).toEqual([2]);
  });

  test("the constants: a view turned half about y reads at its normal n what the world has at the turned normal", () => {
    // a probe set whose light is linear in z (red = 1 + 0.5 z): coefficient 0 = 1, coefficient 2 (z) = 0.5
    const set = tetraSet();
    set.coefficients.fill(0);
    for (let i = 0; i < 4; i++) {
      set.coefficients[i * 27] = 1;
      set.coefficients[i * 27 + 2] = 0.5;
      set.coefficients[i * 27 + 4] = 0.2; // xy
    }
    const evalRed = (c: THREE.Vector4[], n: THREE.Vector3) => c[0]!.dot(new THREE.Vector4(n.x, n.y, n.z, 1)) + c[3]!.dot(new THREE.Vector4(n.x * n.y, n.y * n.z, n.z * n.z, n.z * n.x)) + c[6]!.x * (n.x * n.x - n.y * n.y);
    const world = Array.from({ length: 7 }, () => new THREE.Vector4());
    const turned = Array.from({ length: 7 }, () => new THREE.Vector4());
    const inside = new THREE.Vector3(0.25, 0.25, 0.25);
    expect(probeConstants({ set, frame: null }, inside, world)).toBe(true);
    const turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), (160 * Math.PI) / 180);
    // the view stands at the point's place turned: its own origin is the world's `inside`
    const frame = new THREE.Matrix4().compose(inside, turn, new THREE.Vector3(1, 1, 1));
    expect(probeConstants({ set, frame }, new THREE.Vector3(0, 0, 0), turned)).toBe(true);
    for (const n of [new THREE.Vector3(0, 0, -1), new THREE.Vector3(1, 0, 0), new THREE.Vector3(0.3, 0.8, 0.5).normalize()]) {
      expect(evalRed(turned, n)).toBeCloseTo(evalRed(world, n.clone().applyQuaternion(turn)), 5);
    }
    // the near face of a card facing the view's camera (-z) reads the world's +z side nearly
    expect(evalRed(turned, new THREE.Vector3(0, 0, -1))).toBeGreaterThan(evalRed(world, new THREE.Vector3(0, 0, -1)));
  });

  test("shConstants lays the coefficients out as the programs read them", () => {
    const out = Array.from({ length: 7 }, () => new THREE.Vector4());
    const sh = Array.from({ length: 27 }, (_, i) => i);
    shConstants(sh, out);
    expect(out[0]!.toArray()).toEqual([3, 1, 2, 0 - 6]);
    expect(out[3]!.toArray()).toEqual([4, 5, 18, 7]);
    expect(out[6]!.toArray()).toEqual([8, 17, 26, 1]);
  });
});

describe("a renderer's ambient", () => {
  test("a renderer blending the probes reads them at its place; the others the scene's ambient", () => {
    const code = PROGRAM("lit").replace("UNITY_LOCATION(0) uniform mediump sampler2D _MainTex;", "UNITY_LOCATION(0) uniform mediump sampler2D _MainTex;\nuniform mediump vec4 unity_SHAr;").replace("texture(_MainTex, vs_TEXCOORD0.xy)", "texture(_MainTex, vs_TEXCOORD0.xy) * unity_SHAr.w");
    const env = new UnityEnv();
    env.setFlatAmbient([0, 0, 0], 0);
    env.probes = { set: tetraSet(), frame: null };
    const shar = (probes: boolean, at: [number, number, number]) => {
      const own = unityMaterials(input(shader(code)), env, defaultTextures(), null, new Map())!;
      const mesh = new THREE.Mesh(new THREE.BufferGeometry(), own.passes[0]!.material);
      if (probes) mesh.userData.lightProbes = true;
      // three's space mirrors the engine's x
      mesh.position.set(-at[0], at[1], at[2]);
      mesh.updateMatrixWorld();
      own.bind(mesh, new THREE.PerspectiveCamera());
      return (own.passes[0]!.material.uniforms.unity_SHAr!.value as THREE.Vector4).w;
    };
    expect(shar(false, [0.25, 0.25, 0.25])).toBe(0);
    expect(shar(true, [0.25, 0.25, 0.25])).toBeCloseTo(2.5, 4);
    expect(shar(true, [1, 0, 0])).toBeCloseTo(2, 4);
    env.probes = null;
    expect(shar(true, [1, 0, 0])).toBe(0);
  });
});
