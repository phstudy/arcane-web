// A view's 3D stage (three/view-stage.ts): its object tree placed from the prefab, a prefab copy under one of its
// objects, an animated model whose bones and switches go onto the tree, and the view's sequences moving, switching and
// triggering the stage's objects through the stage binding (screens/view-stage-binding.ts).
import * as THREE from "three";
import { describe, expect, test } from "vitest";
import type { ArenaData } from "../../src/content/arena";
import type { ControllerData } from "../../src/content/animator";
import type { CinematicData, RigNode } from "../../src/content/cinematic";
import type { VisualSequence } from "../../src/content/visuals";
import { ViewSequences } from "../../src/screens/view-sequencer";
import { StageBinding } from "../../src/screens/view-stage-binding";
import { clearsScreenProblem, filmingCamera, screenClear, StageTree, type ViewStage } from "../../src/three/view-stage";
import { nameSubObjects } from "../../src/screens/view-stage-mount";
import type { Unit } from "../../src/three/unit";
import { UnityEnv } from "../../src/three/unity-material";
import { build, other } from "../support/ui-tree";
import { UiNode } from "../../src/ui/tree";
import { legacyClip } from "../../src/content/ui-animation";
import { materialPropertyHash } from "../../src/unity/anim";

const SCENE = { name: "s", geometries: [], meshes: [], materials: [], textures: [], lightmaps: [], rim: null, lights: [], particles: [], cameras: [], lines: [], shaders: [], post: null, skipped: [], camera: null, environment: {} } as unknown as ArenaData;

const node = (name: string, parent: number, position: [number, number, number] = [0, 0, 0], active = true): RigNode => ({ name, key: `f:${name}`, parent, position, rotation: [0, 0, 0, 1], scale: [1, 1, 1], active });
const cinematic = (nodes: RigNode[]): CinematicData => ({ rig: { nodes, cameras: [], groups: [], paths: [], carts: [], brain: null }, directors: [], clips: [], components: [], scene: SCENE }) as unknown as CinematicData;

/** a view: World Space/Hands (an animated model with a bone "Wrist" and an effect "Glow" under it), World Space/Cards */
const VIEW = cinematic([node("View", -1), node("World Space", 0, [0, 10, 0]), node("Hands", 1, [1, 0, 0]), node("Wrist", 2, [0, 1, 0]), node("Glow", 3, [0, 0, 0], false), node("Cards", 1, [0, 0, 5])]);
const CARD = cinematic([node("Card", -1, [0, 0, 0]), node("Face", 0, [0, 0, 1])]);

const world = (t: StageTree, i: number) => new THREE.Vector3().setFromMatrixPosition(t.rig.worldMatrix(i, new THREE.Matrix4()));

/** the hands' model: its nodes n0 (Hands), n1 (Wrist), n2 (Glow) with the tree's keys; a clip moves the wrist and shows the glow */
function hands(): Unit {
  const root = new THREE.Group();
  const [h, w, g] = ["n0", "n1", "n2"].map((n) => Object.assign(new THREE.Bone(), { name: n }));
  root.add(h!);
  h!.add(w!);
  w!.add(g!);
  h!.position.set(-1, 0, 0); // client space: x mirrored
  w!.position.set(0, 1, 0);
  g!.visible = false;
  root.userData.nodeKeys = ["f:Hands", "f:Wrist", "f:Glow"];
  const clip = new THREE.AnimationClip("tap", 1, [new THREE.VectorKeyframeTrack("n1.position", [0, 1], [0, 1, 0, 0, 3, 0]), new THREE.BooleanKeyframeTrack("n2.visible", [0, 0.5], [false, true])]);
  const idle = new THREE.AnimationClip("idle", 1, [new THREE.VectorKeyframeTrack("n1.position", [0, 1], [0, 1, 0, 0, 1, 0])]);
  idle.userData.loop = true;
  const controller: ControllerData = {
    name: "hands",
    params: [{ name: "Tap", type: "trigger", value: 0 }],
    layers: [{ name: "Base Layer", machine: 0, weight: 1 }],
    machines: [
      {
        states: [
          { name: "idle", path: "Base Layer.idle", speed: 1, motion: { kind: "clip", clip: 0 }, transitions: [{ to: 1, conditions: [{ mode: 1, param: 0, threshold: 0 }], duration: 0, fixed: true, exitTime: 0, hasExitTime: false, offset: 0, canSelf: false }], behaviours: [] },
          { name: "tap", path: "Base Layer.tap", speed: 1, motion: { kind: "clip", clip: 1 }, transitions: [], behaviours: [] },
        ],
        any: [],
        selectors: [],
        defaultState: 0,
      },
    ],
    clips: ["idle", "tap"],
  } as unknown as ControllerData;
  return { object3d: root, mixer: new THREE.AnimationMixer(root), clips: new Map([["idle", idle], ["tap", clip]]), controller, dispose() {} };
}

describe("a copy that follows only its parent's position", () => {
  test("it stands at the parent's point with its own rotation and scale, not the parent's scale", () => {
    const env = new UnityEnv();
    const canvasNode = { ...node("Canvas", 0, [0, 0, 2.5]), scale: [0.004, 0.004, 0.004] as [number, number, number] };
    const view = new StageTree(cinematic([node("View", -1), canvasNode]), env, null);
    const map = new StageTree(cinematic([{ ...node("Map", -1), scale: [2, 2, 2] as [number, number, number] }, node("Node", 0, [0, 1, 0])]), env, { tree: view, node: 1 });
    map.followsPosition = true;
    map.rootPosition.set(0, 500, 0);
    map.place();
    // 500 canvas units up = 2 units at the canvas's scale; the map keeps its scale 2 (its node 1 unit up stands 2 up)
    expect(world(map, 0).toArray()).toEqual([0, 2, 2.5]);
    expect(world(map, 1).y).toBeCloseTo(4, 6);
  });
});

describe("view stage", () => {
  test("a view's tree is placed from the prefab; a copy hangs under one of its objects", () => {
    const env = new UnityEnv();
    const view = new StageTree(VIEW, env, null);
    expect(world(view, 3).toArray()).toEqual([1, 11, 0]);
    const card = new StageTree(CARD, env, { tree: view, node: view.find("World Space/Cards") });
    card.rootPosition.set(2, 0, 0);
    card.place();
    expect(world(card, 1).toArray()).toEqual([2, 10, 6]);
  });

  test("a model's bones and switches go onto the tree; a trigger reaches its controller", () => {
    const view = new StageTree(VIEW, new UnityEnv(), null);
    const holder = view.addModel("World Space/Hands", hands());
    view.step(0);
    expect(world(view, 3).toArray()).toEqual([1, 11, 0]);
    // the model stands under its parent object (client space: x mirrored)
    const at = new THREE.Vector3().setFromMatrixPosition(holder.matrix);
    expect(at.distanceTo(new THREE.Vector3(0, 10, 0))).toBeCloseTo(0);
    expect(view.rig.poses[4]!.active).toBe(false);
    view.node(view.find("World Space/Hands")).animator!.setTrigger("Tap");
    view.step(0); // the trigger takes the controller to its tap state
    view.step(0.75);
    expect(world(view, 3).y).toBeCloseTo(10 + 2.5);
    expect(view.rig.poses[4]!.active).toBe(true);
  });

  test("a view switching off an object of an animated model keeps it off: the model's step does not switch it back", () => {
    const view = new StageTree(VIEW, new UnityEnv(), null);
    view.addModel("World Space/Hands", hands());
    view.step(0);
    view.node(view.find("World Space/Hands/Wrist")).setActive(false);
    view.step(0.1);
    expect(view.rig.nodes[3]!.active).toBe(false);
    expect(view.rig.poses[3]!.active).toBe(false);
    view.node(view.find("World Space/Hands/Wrist")).setActive(true);
    view.step(0.1);
    expect(view.rig.poses[3]!.active).toBe(true);
  });

  test("the view's sequences move and switch its world space objects and trigger its models", () => {
    const view = new StageTree(VIEW, new UnityEnv(), null);
    view.addModel("World Space/Hands", hands());
    view.step(0);
    const stage = { readHanded: () => view.readHanded(), writeHanded: () => view.writeHanded() } as unknown as ViewStage;
    const binding = new StageBinding(stage);
    const sequence: VisualSequence = {
      name: "next",
      exitDuration: 0,
      actions: [
        { kind: "TriggerAnimationAction", mode: 0, time: 0, fields: { _gameObject: { node: "_bindings.0._objectValue" }, _triggerName: { value: "Tap" } } },
        { kind: "SetActiveAction", mode: 0, time: 0, fields: { _gameObject: { node: "_bindings.1._objectValue" }, _active: 0 } },
        { kind: "MoveToPosAction", mode: 0, time: 0, fields: { _gameObject: { node: "_bindings.1._objectValue" }, _target: { value: [0, 0, 0] }, _duration: { value: 1 }, _worldPosOffset: { value: [0, 0, 0] }, _rotateToTarget: 0, _worldSpace: 1 } },
      ],
    };
    const root = build("View", {
      Sequencer: [other("ViewSequencer", { nodeRefs: { "_bindings.0._objectValue": "#hands", "_bindings.1._objectValue": "#cards" }, sequence })],
    });
    // the world space objects: plain transforms (no rect)
    const plain = (name: string, children: UiNode[] = [], refIds?: string[]) => Object.assign(new UiNode({ name, active: true, rect: null, components: [], children }), refIds ? { refIds } : {});
    root.children.push(plain("World Space", [plain("Hands", [], ["#hands"]), plain("Cards", [], ["#cards"])]));
    binding.map(root, view);
    const vs = new ViewSequences(root);
    vs.attachStage(binding);
    vs.play(root.find("Sequencer"));
    vs.update(1);
    view.step(0);
    // switched off on the stage, moved to the stage's origin
    expect(view.rig.nodes[5]!.active).toBe(false);
    expect(world(view, 5).length()).toBeCloseTo(0);
    expect(view.models[0]!.anim.state).toBe("tap");
  });

  test("a sequence reaches an object's parts by the ids its sub-object reference component names them", () => {
    // World Space names its parts: "animator" the hands' model, "fx" the cards
    const view = new StageTree(VIEW, new UnityEnv(), null);
    view.addModel("World Space/Hands", hands());
    view.step(0);
    const plain = (name: string, children: UiNode[] = [], refIds?: string[]) => Object.assign(new UiNode({ name, active: true, rect: null, components: [], children }), refIds ? { refIds } : {});
    const root = plain("View", [
      plain("World Space", [plain("Hands", [], ["#hands"]), plain("Cards", [], ["#cards"])]),
    ]);
    root.children[0]!.components.push(other("SubObjectRefComponent", { subObjectIds: ["animator", "fx"], nodeRefs: { "_references.0.Object": "#hands", "_references.1.Object": "#cards" } }));
    nameSubObjects(view, root);
    const door = view.node(view.find("World Space"));
    const sequence: VisualSequence = {
      name: "try",
      exitDuration: 0,
      actions: [
        { kind: "TriggerAnimationAction", mode: 0, time: 0, fields: { _gameObject: { sub: { runtime: "door" }, id: "animator" }, _triggerName: { value: "Tap" } } },
        { kind: "SetActiveAction", mode: 0, time: 0, fields: { _gameObject: { sub: { runtime: "door" }, id: "fx" }, _active: 0 } },
      ],
    };
    const stage = { readHanded: () => view.readHanded(), writeHanded: () => view.writeHanded() } as unknown as ViewStage;
    const binding = new StageBinding(stage);
    const holder = build("Holder", {});
    holder.components.push(other("ClubDungeonDoorSelectViewSequencer", { sequence }));
    const vs = new ViewSequences(holder);
    vs.attachStage(binding);
    vs.play(holder, { door });
    vs.update(1);
    view.step(0);
    expect(view.rig.nodes[view.find("World Space/Cards")]!.active).toBe(false);
    expect(view.rig.nodes[view.find("World Space")]!.active).toBe(true);
    expect(view.models[0]!.anim.state).toBe("tap");
  });
});

describe("view stage mount", () => {
  test("the view's animated models are its plain transforms with an Animator; its sequences' effect prefabs are listed once", async () => {
    const { animatedPaths, sequenceObjects } = await import("../../src/screens/view-stage-mount");
    const animator = { kind: "Animation", enabled: true, animation: { kind: "animator", controller: { name: "c" }, clips: [] } } as never;
    const seq = (objects: string[]) => ({ kind: "Other", enabled: true, sequence: { name: "s", exitDuration: 0, actions: [], objects } }) as never;
    const plain = (name: string, components: never[] = [], children: UiNode[] = []) => new UiNode({ name, active: true, rect: null, components, children });
    const root = build("View", { "Overlay Canvas/Panel": [animator] });
    root.children.push(plain("World Space", [], [plain("Hands", [], [plain("hands", [animator])])]));
    root.children.push(plain("Intro", [seq(["b:1", "b:2"])]), plain("Next", [seq(["b:2"])]));
    // the 2D panel's animator stays the 2D layer's
    expect(animatedPaths(root)).toEqual(["World Space/Hands/hands"]);
    expect(sequenceObjects(root)).toEqual(["b:1", "b:2"]);
  });

  test("an object's legacy Animation plays on the stage: its clip's channels on its local placement, once or looping", async () => {
    const { legacyAnimations } = await import("../../src/screens/view-stage-mount");
    const clip = { name: "bob", duration: 1, loop: false, times: Float32Array.from({ length: 31 }, (_, i) => i / 30), tracks: [{ path: "", prop: "position.y" as const, values: Float32Array.from({ length: 31 }, (_, i) => i / 30) }] };
    const anim = (wrap: number, auto = true) => ({ kind: "Animation", enabled: true, animation: { kind: "animation", clips: [clip], main: "bob", auto, wrap } }) as never;
    const plain = (name: string, components: never[] = [], children: UiNode[] = []) => new UiNode({ name, active: true, rect: null, components, children });
    const root = build("View", { "Overlay Canvas/Panel": [anim(2)] });
    root.children.push(plain("World Space", [], [plain("Hands", [anim(2)]), plain("Cards", [anim(0, false)])]));
    // the 2D panel's and the one that does not play by itself are not the stage's
    expect(legacyAnimations(root).map((l) => [l.path, l.loop])).toEqual([["World Space/Hands", true]]);
    const view = new StageTree(VIEW, new UnityEnv(), null);
    const hands = view.find("World Space/Hands");
    view.addLegacy(hands, clip, true);
    view.step(0.5);
    expect(view.rig.nodes[hands]!.position.y).toBeCloseTo(0.5);
    view.step(0.7);
    // looping: 1.2 s is 0.2 s into the clip
    expect(view.rig.nodes[hands]!.position.y).toBeCloseTo(0.2);
  });

  test("a legacy clip drives every channel on the stage: depth, the full rotation, scale on z, switches and floats", () => {
        const h = Math.SQRT1_2;
    const lin = (a: number[], b: number[]) => {
      const o = (x: number[]) => ({ x: x[0]!, y: x[1]!, z: x[2]!, w: x[3] ?? 0 });
      const s = o(b.map((x, i) => x - a[i]!));
      return { m_Curve: [{ time: 0, value: o(a), inSlope: s, outSlope: s }, { time: 1, value: o(b), inSlope: s, outSlope: s }] };
    };
    const clip = legacyClip({
      m_Name: "open",
      m_PositionCurves: [{ path: "Wrist", curve: lin([0, 1, 0], [0, 1, 4]) }],
      m_RotationCurves: [{ path: "Wrist", curve: lin([0, 0, 0, 1], [h, 0, 0, h]) }],
      m_ScaleCurves: [{ path: "", curve: lin([1, 1, 1], [1, 1, 2]) }],
      m_FloatCurves: [
        { path: "Wrist/Glow", classID: 1, attribute: "m_IsActive", curve: { m_Curve: [{ time: 0, value: 0, inSlope: 0, outSlope: 0 }, { time: 1, value: 1, inSlope: 0, outSlope: 0 }] } },
        { path: "Wrist/Glow", classID: 198, attribute: "EmissionModule.enabled", curve: { m_Curve: [{ time: 0, value: 1, inSlope: 0, outSlope: 0 }] } },
      ],
    });
    const view = new StageTree(VIEW, new UnityEnv(), null);
    const driven: unknown[] = [];
    (view.visuals as unknown as { drive: (...a: unknown[]) => void }).drive = (...a) => driven.push(a);
    const handsNode = view.find("World Space/Hands");
    view.playLegacy(handsNode, clip, false, 1);
    view.step(0, 3);
    const wrist = view.rig.nodes[view.find("World Space/Hands/Wrist")]!;
    expect(wrist.position.z).toBeCloseTo(4);
    expect(wrist.rotation.x).toBeCloseTo(h);
    expect(wrist.rotation.w).toBeCloseTo(h);
    expect(view.rig.nodes[handsNode]!.scale.z).toBeCloseTo(2);
    expect(view.rig.nodes[view.find("World Space/Hands/Wrist/Glow")]!.active).toBe(true);
    expect(driven).toEqual([[view.find("World Space/Hands/Wrist/Glow"), { kind: "emission" }, 1, 3]]);
  });

  test("a legacy Animation that plays by itself starts again each time its object comes on", () => {
    const n = 31;
    const clip = { name: "bob", duration: 1, loop: false, times: Float32Array.from({ length: n }, (_, i) => i / 30), tracks: [{ path: "", prop: "position.y" as const, values: Float32Array.from({ length: n }, (_, i) => i / 30) }] };
    const view = new StageTree(VIEW, new UnityEnv(), null);
    const cards = view.find("World Space/Cards");
    view.rig.nodes[cards]!.active = false;
    view.place();
    view.addLegacy(cards, clip, false);
    view.step(0.6);
    // off: it waits
    expect(view.rig.nodes[cards]!.position.y).toBe(0);
    view.rig.nodes[cards]!.active = true;
    view.place();
    view.step(0.25);
    expect(view.rig.nodes[cards]!.position.y).toBeCloseTo(0);
    view.step(0.25);
    expect(view.rig.nodes[cards]!.position.y).toBeCloseTo(0.25);
  });

  test("the camera that films: on an active object, the highest depth", () => {
    const cams = [{ node: 1, depth: -1 }, { node: 2, depth: 0 }, { node: 3, depth: 0 }];
    expect(filmingCamera(cams, (n) => n !== 3)).toEqual({ node: 2, depth: 0 });
    expect(filmingCamera(cams, () => true)).toEqual({ node: 3, depth: 0 });
    expect(filmingCamera(cams, (n) => n === 1)).toEqual({ node: 1, depth: -1 });
    expect(filmingCamera(cams, () => false)).toBeUndefined();
  });

  test("a stage that is all the screen shows clears to its filming camera's solid colour, opaque; otherwise it lets through what is behind", () => {
    const solid = { node: 1, depth: 0, clearColor: [0.1, 0.2, 0.3, 0] as [number, number, number, number] };
    // the camera's colour, its alpha ignored: the screen shows the colour itself
    expect(screenClear(solid, true)).toEqual([0.1, 0.2, 0.3]);
    // a camera that clears depth only (or nothing) leaves what was drawn before it
    expect(screenClear({ clearColor: null }, true)).toBeNull();
    expect(screenClear(undefined, true)).toBeNull();
    // a stage over other screens' views shows them through
    expect(screenClear(solid, false)).toBeNull();
  });

  test("a stage clears the screen exactly when its view's camera filming the screen clears to a solid colour (the raid rewards' World Camera: black)", () => {
    const black = { name: "World Camera", clearColor: [0, 0, 0, 1] as [number, number, number, number] };
    expect(clearsScreenProblem([black], false)).toMatch(/World Camera clears the screen.*mount the stage with clearsScreen/);
    expect(clearsScreenProblem([black], true)).toBeNull();
    // one filming into a render texture clears only the texture; one clearing depth only clears nothing
    expect(clearsScreenProblem([{ ...black, target: 0 }, { name: "Camera", clearColor: null }], false)).toBeNull();
    expect(clearsScreenProblem([{ name: "Camera", clearColor: null }], true)).toMatch(/without clearsScreen/);
  });

  test("a model's Animator waits while its object is off and starts over from its default state when it comes on", () => {
    const view = new StageTree(VIEW, new UnityEnv(), null);
    view.addModel("World Space/Hands", hands());
    const model = view.modelAt(view.find("World Space/Hands"))!;
    view.step(0.1);
    model.anim.setTrigger("Tap");
    view.step(0.1);
    expect(model.anim.state).toBe("tap");
    view.node(view.find("World Space/Hands")).setActive(false);
    view.step(0.1);
    view.step(0.1);
    expect(model.anim.state).toBe("tap");
    view.node(view.find("World Space/Hands")).setActive(true);
    view.step(0.1);
    view.step(0.1);
    expect(model.anim.state).toBe("idle");
  });

  test("the floats a model's clips drive go onto the tree's particle systems and materials", () => {
    const view = new StageTree(VIEW, new UnityEnv(), null);
    const unit = hands();
    const glow = unit.object3d.getObjectByName("n2")!;
    glow.userData.f = 0;
    unit.floats = [{ object: glow, key: "f", node: 2, drive: { kind: "emission" } }];
    view.addModel("World Space/Hands", unit);
    const driven: unknown[] = [];
    (view.visuals as unknown as { drive: (...a: unknown[]) => void }).drive = (...a) => driven.push(a);
    view.step(0.1, 7);
    // the glow's object of the tree, what it drives, the value the clip set, the stage's clock
    expect(driven).toEqual([[view.find("World Space/Hands/Wrist/Glow"), { kind: "emission" }, 0, 7]]);
  });

  test("clips set a material's floats and colour channels through the renderer's property stack, a camera's field of view and a lens", () => {
    const view = new StageTree(VIEW, new UnityEnv(), null);
    const cards = view.find("World Space/Cards");
    // a mesh the cards' renderer draws, its material with a float and a colour property
    const mat = new THREE.ShaderMaterial({ uniforms: { _DissolveAmount: { value: 0 }, _TintColor: { value: new THREE.Vector4(1, 1, 1, 1) } } });
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), mat);
    view.visuals.arena.object3d.add(mesh);
    const visuals = view.visuals as unknown as { parts: { object: THREE.Object3D; node: number }[]; drawnBy: Map<THREE.Object3D, number> };
    visuals.parts.push({ object: mesh, node: cards });
    visuals.drawnBy.set(mesh, cards);
    const n = 31;
    const ramp = Float32Array.from({ length: n }, (_, i) => i / 30);
    const clip = {
      name: "dissolve",
      duration: 1,
      loop: false,
      times: ramp,
      tracks: [
        { path: "", prop: "float" as const, values: ramp, drive: { kind: "material" as const, hash: materialPropertyHash("_DissolveAmount"), channel: -1 } },
        { path: "", prop: "float" as const, values: ramp, drive: { kind: "material" as const, hash: materialPropertyHash("_TintColor"), channel: 3 } },
        { path: "", prop: "float" as const, values: ramp.map((x) => 30 + 10 * x), drive: { kind: "cameraFov" as const } },
      ],
    };
    view.playLegacy(cards, clip, false, 0);
    view.step(0.5);
    expect(mat.uniforms._DissolveAmount!.value).toBeCloseTo(0.5);
    expect((mat.uniforms._TintColor!.value as THREE.Vector4).toArray()).toEqual([1, 1, 1, expect.closeTo(0.5)]);
    expect(view.fovOf(cards)).toBeCloseTo(35);
    // a sequence's material action stacks over the clip on the same renderer, and ends back at the clip's value
    const stack = view.node(cards).materials;
    const id = stack.setFloat(0, "_DissolveAmount", 2);
    view.step(0.25);
    expect(mat.uniforms._DissolveAmount!.value).toBe(2);
    stack.end(id, "_DissolveAmount");
    expect(mat.uniforms._DissolveAmount!.value).toBeCloseTo(0.75);
  });
  test("a model's clips set the material values of a renderer the model draws itself through that renderer's stack, which sequences share", () => {
    const view = new StageTree(VIEW, new UnityEnv(), null);
    const unit = hands();
    const wrist = unit.object3d.getObjectByName("n1")!;
    // the wrist's renderer (holder r1), drawn by the model
    const mat = new THREE.ShaderMaterial({ uniforms: { _Alpha: { value: 1 }, _TintColor: { value: new THREE.Vector4(1, 1, 1, 1) } } });
    const holder = Object.assign(new THREE.Group(), { name: "r1" });
    holder.add(new THREE.Mesh(new THREE.BufferGeometry(), mat));
    wrist.add(holder);
    wrist.userData.a = 0.25;
    wrist.userData.c = 0.5;
    unit.floats = [
      { object: wrist, key: "a", node: 1, drive: { kind: "material", hash: materialPropertyHash("_Alpha"), channel: -1 } },
      { object: wrist, key: "c", node: 1, drive: { kind: "material", hash: materialPropertyHash("_TintColor"), channel: 0 } },
    ];
    view.addModel("World Space/Hands", unit);
    view.step(0.1, 0);
    expect(mat.uniforms._Alpha!.value).toBe(0.25);
    expect((mat.uniforms._TintColor!.value as THREE.Vector4).toArray()).toEqual([0.5, 1, 1, 1]);
    // a sequence's material action on the wrist stacks over the clip's and ends back at it
    const stack = view.node(view.find("World Space/Hands/Wrist")).materials;
    const id = stack.setFloat(0, "_Alpha", 0.9);
    view.step(0.1, 0);
    expect(mat.uniforms._Alpha!.value).toBe(0.9);
    stack.end(id, "_Alpha");
    expect(mat.uniforms._Alpha!.value).toBe(0.25);
  });
});
