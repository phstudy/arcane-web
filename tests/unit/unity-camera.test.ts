// The camera as the render pipeline draws it (src/three/unity-camera.ts) and the passes it draws with
// (src/three/unity-material.ts): the shader's shadow caster and depth passes kept beside its forward passes, the
// shadow keywords from the main light, the cascade's sphere around the view. Synthetic shaders only.
import { describe, expect, test } from "vitest";
import * as THREE from "three";
import { defaultTextures, setCameraPasses, unityMaterials, UnityEnv, type UnityMaterialInput } from "../../src/three/unity-material";
import { frustumSphere, UnityCamera } from "../../src/three/unity-camera";
import { SCENE_PIPELINE } from "../../src/three/pipeline-assets";
import type { UnityPost } from "../../src/three/unity-post";
import { parseShader, type UnityShader } from "../../src/unity/shader";
import { PROGRAM, shaderObject } from "../support/make-shader";

const base = parseShader(shaderObject(), () => false)!;
const state = base.passes[0]!.state;

function shader(modes: string[], code = PROGRAM("plain")): UnityShader {
  return { ...base, passes: modes.map((lightMode, i) => ({ name: `p${i}`, lightMode, state, variants: [{ keywords: [], code: 0 }] })), codes: [code] };
}
const input = (s: UnityShader): UnityMaterialInput => ({ shader: s, keywords: [], floats: {}, colors: {}, textures: {}, queue: -1 });
const light = (extra: object = {}) => ({ type: 1, color: [1, 1, 1] as const, position: [0, 0, 0] as const, forward: [0, -1, 0] as const, range: 5, spotAngle: 30, innerSpotAngle: null, cullingMask: -1, ...extra });
const shadows = { type: 1, strength: 0.8, bias: 0.05, normalBias: 0.4, nearPlane: 0.2, pipelineBias: true };

describe("the camera's passes", () => {
  test("shadow caster and depth passes beside the forward ones (light modes compared without case)", () => {
    const own = unityMaterials(input(shader(["UniversalForward", "SHADOWCASTER", "DepthOnly", "Meta"])), new UnityEnv(), defaultTextures(), null, new Map())!;
    expect(own.passes.map((p) => p.pass)).toEqual([0]);
    expect(own.shadow?.name).toBe("Test/Shader/p1");
    expect(own.depth?.name).toBe("Test/Shader/p2");
    const mesh = new THREE.Mesh();
    setCameraPasses(mesh, own, 0);
    expect(mesh.userData.cameraPasses).toEqual({ shadow: null, depth: own.depth });
    setCameraPasses(mesh, own, 2);
    expect(mesh.userData.cameraPasses.shadow).toBe(own.shadow);
    expect(own.shadow!.side).toBe(THREE.DoubleSide);
  });

  test("the main light's shadows turn the shadow keyword on; a subtractive mixed light the subtractive mixing", () => {
    const env = new UnityEnv();
    env.setLights([light()]);
    expect(env.keywords.has("_MAIN_LIGHT_SHADOWS")).toBe(false);
    env.setLights([light({ shadows })]);
    expect(env.mainShadows).toEqual(shadows);
    expect(env.keywords.has("_MAIN_LIGHT_SHADOWS")).toBe(true);
    expect(env.keywords.has("_MIXED_LIGHTING_SUBTRACTIVE")).toBe(false);
    env.setLights([light({ shadows, mixed: 2 })]);
    expect([...env.keywords].filter((k) => k !== "_ADDITIONAL_LIGHTS").sort()).toEqual(["LIGHTMAP_SHADOW_MIXING", "_MAIN_LIGHT_SHADOWS", "_MIXED_LIGHTING_SUBTRACTIVE"]);
    expect(env.lightDirection.toArray()).toEqual([-0, 1, -0]);
  });

  test("the main light lights an object when the scene has no additional lights (unity_LightData.z), and not one outside its mask", () => {
    const code = PROGRAM("lit").replace("UNITY_LOCATION(0) uniform mediump sampler2D _MainTex;", "UNITY_LOCATION(0) uniform mediump sampler2D _MainTex;\nuniform mediump vec4 unity_LightData;").replace("texture(_MainTex, vs_TEXCOORD0.xy)", "texture(_MainTex, vs_TEXCOORD0.xy) * unity_LightData.z");
    const lightData = (mask: number, layer: number) => {
      const env = new UnityEnv();
      env.setLights([light({ cullingMask: mask })]);
      const own = unityMaterials(input(shader(["UniversalForward"], code)), env, defaultTextures(), null, new Map())!;
      const mesh = new THREE.Mesh(new THREE.BufferGeometry(), own.passes[0]!.material);
      mesh.userData.layer = layer;
      own.bind(mesh, new THREE.PerspectiveCamera());
      return (own.passes[0]!.material.uniforms.unity_LightData!.value as THREE.Vector4).toArray();
    };
    expect(lightData(-1, 0)).toEqual([0, 0, 1, 0]);
    expect(lightData(1 << 3, 0)[2]).toBe(0);
    expect(lightData(1 << 3, 3)[2]).toBe(1);
  });

  test("a sprite program's renderer colour multiplies by white and its sprite is not flipped (not zero: nothing would draw)", () => {
    const code = PROGRAM("sprite").replace("UNITY_LOCATION(0) uniform mediump sampler2D _MainTex;", "UNITY_LOCATION(0) uniform mediump sampler2D _MainTex;\nuniform mediump vec4 _RendererColor;\nuniform mediump vec2 _Flip;").replace("texture(_MainTex, vs_TEXCOORD0.xy)", "texture(_MainTex, vs_TEXCOORD0.xy * _Flip) * _RendererColor");
    const own = unityMaterials(input(shader(["UniversalForward"], code)), new UnityEnv(), defaultTextures(), null, new Map())!;
    const u = own.passes[0]!.material.uniforms;
    expect((u._RendererColor!.value as THREE.Vector4).toArray()).toEqual([1, 1, 1, 1]);
    expect((u._Flip!.value as THREE.Vector2).toArray()).toEqual([1, 1]);
  });

  test("a program reading the camera's depth texture asks the camera for it and samples it unflipped", () => {
    const code = PROGRAM("depth").replace("UNITY_LOCATION(0) uniform mediump sampler2D _MainTex;", "UNITY_LOCATION(0) uniform mediump sampler2D _MainTex;\nuniform highp sampler2D _CameraDepthTexture;").replace("texture(_MainTex, vs_TEXCOORD0.xy)", "texture(_MainTex, vs_TEXCOORD0.xy) * texture(_CameraDepthTexture, vec2(0.5)).x");
    const env = new UnityEnv();
    const own = unityMaterials(input(shader(["UniversalForward"], code)), env, defaultTextures(), null, new Map())!;
    expect(env.readsDepth).toBe(true);
    expect(own.passes[0]!.material.fragmentShader).toContain("texture(_CameraDepthTexture, vec2(0.5))");
    const depth = new THREE.Texture();
    env.depthTexture = depth;
    expect(own.passes[0]!.material.uniforms._CameraDepthTexture!.value).toBe(depth);
  });

  test("the cascade's sphere holds the view's slice up to the shadow distance", () => {
    const cam = new THREE.PerspectiveCamera(90, 2, 1, 1000);
    cam.position.set(3, 2, 1);
    cam.updateMatrixWorld();
    const s = frustumSphere(cam, 10, new THREE.Sphere());
    const corners = [-1, 1].flatMap((x) => [-1, 1].flatMap((y) => [1, 10].map((z) => new THREE.Vector3(x * z * 2, y * z, -z).add(cam.position))));
    for (const c of corners) expect(c.distanceTo(s.center)).toBeLessThanOrEqual(s.radius + 1e-6);
    // the far corners are on it (the tightest sphere centred on the view axis)
    expect(corners[1]!.distanceTo(s.center)).toBeCloseTo(s.radius, 5);
    expect(s.center.x).toBeCloseTo(3);
    expect(s.center.y).toBeCloseTo(2);
  });

  test("a directional lightmap turns its keyword on and gives the program its direction texture", () => {
    const code = PROGRAM("lm").replace("UNITY_LOCATION(0) uniform mediump sampler2D _MainTex;", "UNITY_LOCATION(0) uniform mediump sampler2D _MainTex;\nuniform mediump sampler2D unity_LightmapInd;").replace("texture(_MainTex, vs_TEXCOORD0.xy)", "texture(_MainTex, vs_TEXCOORD0.xy) * texture(unity_LightmapInd, vec2(0.5))");
    const s = { ...shader(["UniversalForward"], code), passes: [{ name: "p", lightMode: "UniversalForward", state, variants: [{ keywords: ["LIGHTMAP_ON"], code: 0 }, { keywords: ["DIRLIGHTMAP_COMBINED", "LIGHTMAP_ON"], code: 1 }] }], codes: [PROGRAM("plain"), code] };
    const lm = new THREE.Texture();
    const dir = new THREE.Texture();
    const plain = unityMaterials(input(s), new UnityEnv(), defaultTextures(), { texture: lm, st: [1, 1, 0, 0] }, new Map())!;
    expect(plain.passes[0]!.material.fragmentShader).not.toContain("unity_LightmapInd");
    const own = unityMaterials(input(s), new UnityEnv(), defaultTextures(), { texture: lm, st: [1, 1, 0, 0], direction: dir }, new Map())!;
    expect(own.passes[0]!.material.uniforms.unity_LightmapInd!.value).toBe(dir);
  });

  test("the transparent objects are drawn over the opaque ones, not over a cleared target (a colour background clears even without autoClear)", () => {
    // what each draw of the scene would clear: three.js clears on autoClear or on a colour background
    const draws: { visible: string[]; clears: boolean }[] = [];
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0, 0, 0);
    const opaque = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial());
    opaque.name = "opaque";
    const glass = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ transparent: true }));
    glass.name = "glass";
    scene.add(opaque, glass);
    const target = new THREE.WebGLRenderTarget(4, 4, { depthTexture: new THREE.DepthTexture(4, 4) });
    let ratio = 1;
    const renderer = {
      autoClear: true,
      getPixelRatio: () => ratio,
      setPixelRatio: (r: number) => void (ratio = r),
      setRenderTarget: () => undefined,
      initRenderTarget: () => undefined,
      copyTextureToTexture: () => undefined,
      getDrawingBufferSize: (v: THREE.Vector2) => v.set(4, 4),
      setTransparentSort: () => undefined,
      render(s: THREE.Scene) {
        draws.push({ visible: s.children.filter((o) => o.visible).map((o) => o.name), clears: this.autoClear || (s.background as THREE.Color | null)?.isColor === true });
      },
    };
    const post = { begin: () => target, needsDepth: true, finish: () => undefined } as unknown as UnityPost;
    new UnityCamera(renderer as unknown as THREE.WebGLRenderer, () => ({ ...SCENE_PIPELINE, shadows: null })).render(scene, new THREE.PerspectiveCamera(), null, post);
    expect(draws).toEqual([
      { visible: ["opaque"], clears: true },
      { visible: ["glass"], clears: false },
    ]);
    expect(scene.background).toBeInstanceOf(THREE.Color);
    expect(renderer.autoClear).toBe(true);
  });
});
