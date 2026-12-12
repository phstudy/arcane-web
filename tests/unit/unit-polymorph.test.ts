// A unit taking another form in battle (a visual's polymorph actions), end to end over synthetic data: the sequence's
// unit prefab binding read as the prefab (not an effect object to spawn), the forms' own effects loaded with the
// battle's, every polymorph action kind reaching the unit, and the unit's form swapped and swapped back with what its
// sequences act on following it.
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { SequencePlayer, type Actor, type EffectHost } from "../../src/battle/sequence";
import { readSequence, type VisualAction, type VisualSequence } from "../../src/content/visuals";
import { gatherVisuals } from "../../src/battle/unit-forms";
import { sequenceForms } from "../../src/content/plain";
import type { SerializedFile } from "../../src/unity/serialized";
import type { PPtr, World } from "../../src/content/world";
import type { Unit } from "../../src/three/unit";
import { formActor, formChanges, unitForm, type ActingUnit } from "../../src/three/unit-form";

// --- a polymorph sequencer in a synthetic world: the effect's file, and the form's prefab in another bundle's file ---

const GAME_OBJECT = 1;
const MONO_BEHAVIOUR = 114;
const ASSET_BUNDLE = 142;
const VT_GAME_OBJECT = 2;
const FORM_PATH_ID = -77n; // path ids are signed

function file(name: string, objects: [bigint, number][]): SerializedFile {
  return { name, objects: new Map(objects.map(([pathId, classId]) => [pathId, { pathId, classId }])) } as unknown as SerializedFile;
}

function polymorphWorld(kind: string, fields: Record<string, bigint>) {
  const effect = file("cab-effect", [
    [1n, MONO_BEHAVIOUR],
    [10n, MONO_BEHAVIOUR],
    [20n, MONO_BEHAVIOUR],
    [21n, MONO_BEHAVIOUR],
    [30n, MONO_BEHAVIOUR],
  ]);
  // the form's bundle names its prefab in its container (as gamedata names units)
  const form = file("cab-form", [
    [FORM_PATH_ID, GAME_OBJECT],
    [2n, ASSET_BUNDLE],
  ]);
  const ptr = (pathId: bigint, fileId = 0): PPtr => ({ fileId, pathId });
  const records = new Map<string, Record<string, unknown>>([
    ["cab-effect:10", { m_Name: "polymorph_seq", _actions: [ptr(30n)] }],
    ["cab-effect:20", { _valueType: VT_GAME_OBJECT }],
    ["cab-effect:21", { _valueType: VT_GAME_OBJECT }],
    ["cab-form:2", { m_Container: [["assets/units/form/u_form_icon.png", { asset: ptr(9n) }], ["assets/units/form/u_form.prefab", { asset: ptr(FORM_PATH_ID) }]] }],
    ["cab-effect:30", { _playMode: 0, _playTime: 0, ...Object.fromEntries(Object.entries(fields).map(([k, def]) => [k, { _bindingDefinition: ptr(def) }])) }],
  ]);
  const sequencer = {
    _sequence: ptr(10n),
    _exitDuration: 0,
    // runtime binding 1: the visual's target (the unit it plays on)
    _runtimeBindings: [{ Definition: ptr(0n) }, { Definition: ptr(20n) }],
    _bindings: [
      { _bindingDef: ptr(20n), _bindingDefValue: ptr(0n), _objectValue: ptr(0n), _instantiateObj: 0 },
      // the form: a unit prefab of another bundle, marked to be instantiated as a GameObject binding is
      { _bindingDef: ptr(21n), _bindingDefValue: ptr(0n), _objectValue: ptr(FORM_PATH_ID, 1), _instantiateObj: 1 },
    ],
  };
  const world = {
    resolve: (sf: SerializedFile, p: PPtr) => (p.pathId === 0n ? null : { sf: p.fileId === 1 ? form : sf, pathId: p.pathId }),
    read: (sf: SerializedFile, pathId: bigint) => records.get(`${sf.name}:${pathId}`) ?? {},
    scriptName: (_sf: SerializedFile, obj: Record<string, unknown>) => (obj === records.get("cab-effect:30") ? kind : undefined),
    bundleOf: (sf: SerializedFile) => (sf === form ? "unit_form" : "unit_effect"),
    filesOf: (bundle: string) => (bundle === "unit_form" ? [form] : [effect]),
  } as unknown as World;
  return readSequence(world, { sf: effect, pathId: 1n, obj: sequencer }, { runtime: new Map([[1, { role: "target" as const }]]) })!;
}

describe("a polymorph sequence's form", () => {
  it("is the unit prefab itself (its asset id by its bundle's container), never an effect object the play spawns", () => {
    const seq = polymorphWorld("PolymorphAction", { _target: 20n, _polymorphUnitPrefab: 21n });
    expect(seq.actions[0]!.fields._target).toEqual({ role: "target" });
    expect(seq.actions[0]!.fields._polymorphUnitPrefab).toEqual({ value: "unit_form/u_form" });
    expect(seq.objects).toEqual([]);
    expect(sequenceForms(seq)).toEqual(["unit_form/u_form"]);
  });

  it("is loaded with its bundle's effects, round by round, each form once", async () => {
    const poly = (form: string): VisualSequence => ({ name: "polymorph_seq", exitDuration: 0, actions: [{ kind: "PolymorphAction", mode: 0, time: 0, fields: { _polymorphUnitPrefab: { value: form } } }] });
    const plain: VisualSequence = { name: "basic_attack_seq", exitDuration: 0, actions: [] };
    const library: Record<string, VisualSequence> = {
      "unit_queen/e_basic": plain,
      "unit_queen/e_polymorph_hag": poly("unit_hag/@5"),
      "unit_hag/e_hag_basic": plain,
      "unit_hag/e_hag_curse": poly("unit_frog/@-6"),
      "unit_frog/e_frog_basic": plain,
      "unit_frog/e_frog_back": poly("unit_hag/@5"),
    };
    const byBundle = (b: string) => Object.keys(library).filter((a) => a.startsWith(`${b}/`));
    const fetched: string[][] = [];
    const got = await gatherVisuals(byBundle("unit_queen"), byBundle, async (assets) => {
      fetched.push(assets);
      return Object.fromEntries(assets.map((a) => [a, library[a] ?? null]));
    }, new Set(["unit_queen"]));
    expect(got.forms).toEqual(["unit_hag/@5", "unit_frog/@-6"]);
    expect(Object.keys(got.sequences).sort()).toEqual(Object.keys(library).sort());
    expect(fetched.flat().length).toBe(Object.keys(library).length); // each effect fetched once
  });
});

// --- the forms on the scene's side: fake models (an object, a mixer, no controller) ---

function model(name: string): Unit & { disposed: boolean } {
  const object3d = new THREE.Group();
  object3d.name = name;
  object3d.add(new THREE.Mesh(new THREE.BoxGeometry(1, 2, 1)));
  const m = {
    object3d,
    mixer: new THREE.AnimationMixer(object3d),
    clips: new Map<string, THREE.AnimationClip>(),
    disposed: false,
    dispose() {
      m.disposed = true;
    },
  };
  return m;
}

/** a unit in a scene as the battle scene keeps it, its actor's form changes as the battle scene makes them */
function sceneUnit(scene: THREE.Scene, own: Unit, prefab: string, forms: Map<string, () => Unit>, x = 0) {
  const at = new THREE.Vector3(x, 0, 0);
  own.object3d.position.copy(at);
  scene.add(own.object3d);
  type U = ActingUnit & { actor: Actor };
  const u: U = { form: unitForm(own, prefab, at), own: null, sim: at, dyingFor: null, actor: null as unknown as Actor };
  const units = (scene.userData.units ??= []) as U[];
  units.push(u);
  u.actor = formActor(u, formChanges(u, { units: () => units, model: (p) => forms.get(p)?.() ?? null, leave: () => {}, enter: () => {} }));
  return u;
}

const act = (kind: string, fields: VisualAction["fields"]): VisualAction => ({ kind, mode: 0, time: 0, fields });
const seq = (...actions: VisualAction[]): VisualSequence => ({ name: "s", exitDuration: 0, objects: [], actions });
const noHost: EffectHost = { spawn: () => null, cameraShake: () => {}, abilityCamera: () => null, flyingText: () => {} };

describe("every polymorph action kind changes the unit's form for good", () => {
  const cases: { kind: string; fields: VisualAction["fields"]; changes: "caster" | "target"; to: string }[] = [
    // a unit turns itself or another into a unit prefab (a hero's second form, a curse's frog)
    { kind: "PolymorphAction", fields: { _target: { role: "target" }, _polymorphUnitPrefab: { value: "unit_hag/@5" } }, changes: "target", to: "hag" },
    // the caster becomes a copy of the target's form
    { kind: "PolymorphIntoTargetAction", fields: { _caster: { role: "caster" }, _target: { role: "target" } }, changes: "caster", to: "frog" },
  ];
  for (const c of cases) {
    it(`${c.kind}: the ${c.changes} shows the new form where it stood, its actor following; PolymorphEndAction brings its own back`, () => {
      const scene = new THREE.Scene();
      const forms = new Map<string, () => Unit>([
        ["unit_hag/@5", () => model("hag")],
        ["unit_frog/u_frog", () => model("frog")],
      ]);
      const caster = sceneUnit(scene, model("queen"), "unit_queen/u_queen", forms, 1);
      const target = sceneUnit(scene, model(c.changes === "target" ? "queen2" : "frog"), c.changes === "target" ? "unit_queen/u_queen" : "unit_frog/u_frog", forms, 3);
      const changed = c.changes === "caster" ? caster : target;
      const own = changed.form.model;
      own.object3d.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), 1);

      const p = new SequencePlayer(seq(act(c.kind, c.fields)), { host: noHost, caster: caster.actor, target: target.actor, targetPos: null, originPos: null, duration: 0.5 });
      expect(changed.form.model.object3d.name).toBe(c.to);
      const shown = changed.form.model.object3d;
      expect(shown.parent).toBe(scene);
      expect(own.object3d.parent).toBeNull(); // put away, not drawn
      expect(shown.position.toArray()).toEqual(own.object3d.position.toArray());
      expect(shown.quaternion.angleTo(own.object3d.quaternion)).toBeLessThan(1e-6);
      expect(changed.actor.object3d).toBe(shown); // a sequence still playing on it acts on the new form
      // the sequence's end does not undo it
      p.tick(1);
      expect(p.done).toBe(true);
      expect(changed.form.model.object3d.name).toBe(c.to);

      // the form moves and grows; going back puts the unit's own model there
      shown.position.set(5, 0, 2);
      shown.scale.setScalar(1.5);
      const taken = changed.form.model as ReturnType<typeof model>;
      new SequencePlayer(seq(act("PolymorphEndAction", { _target: { role: "caster" } })), { host: noHost, caster: changed.actor, target: null, targetPos: null, originPos: null, duration: 0 });
      expect(changed.form.model).toBe(own);
      expect(changed.own).toBeNull();
      expect(own.object3d.parent).toBe(scene);
      expect(own.object3d.position.toArray()).toEqual([5, 0, 2]);
      expect(own.object3d.scale.x).toBe(1.5);
      expect(taken.disposed).toBe(true);
      expect(shown.parent).toBeNull();
      expect(changed.actor.object3d).toBe(own.object3d);
    });
  }

  it("a second form ends the first (its own comes back underneath), and a dying unit keeps its form", () => {
    const scene = new THREE.Scene();
    const made: ReturnType<typeof model>[] = [];
    const forms = new Map<string, () => Unit>([
      ["unit_hag/@5", () => (made.push(model("hag")), made.at(-1)!)],
      ["unit_frog/@-6", () => (made.push(model("frog")), made.at(-1)!)],
    ]);
    const own = model("queen");
    const u = sceneUnit(scene, own, "unit_queen/u_queen", forms);
    u.actor.polymorph!("unit_hag/@5");
    u.actor.polymorph!("unit_frog/@-6");
    expect(u.form.model.object3d.name).toBe("frog");
    expect(u.own?.model).toBe(own);
    expect(made[0]!.disposed).toBe(true);
    expect(scene.children.map((o) => o.name)).toEqual(["frog"]);
    u.actor.polymorphEnd!();
    u.dyingFor = 0;
    u.actor.polymorph!("unit_hag/@5");
    expect(u.form.model).toBe(own);
  });
});
