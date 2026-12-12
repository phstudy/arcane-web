// A battle unit's form: the model it shows and what goes with it (the animator over the model's controller and clips,
// the clip actions, the material values its clips drive, its material property stack with the entries set in it, its
// height). A unit takes another form as the game does: while alive, after ending any form it already took, its own
// form is put away (out of the scene, kept) and the new model stands where the old one stood, turned its way, with a
// new animator and material stack of its own; going back puts its own model where the taken one stands (place,
// rotation and scale), its animator starting over, and lets the taken one go.
import * as THREE from "three";
import { Animator } from "../battle/animator";
import type { Actor } from "../battle/sequence";
import { materialStackOf, type MaterialPropertyStack } from "./material-stack";
import { ModelClipMaterials } from "./model-clip-materials";
import type { Unit } from "./unit";

export interface UnitForm {
  model: Unit;
  /** the unit prefab it was built from ("<bundle>/<prefab>" or "<bundle>/@<path id>"; "": none known) */
  prefab: string;
  animator: Animator | null;
  /** the model's clip actions by controller clip index */
  actions: Map<number, THREE.AnimationAction>;
  /** the material values its clips drive, set on its renderers after each pose */
  clipMaterials: ModelClipMaterials;
  /** its material property stack, the hit reaction's and the casting highlight's entries in it (0: none) */
  materials: MaterialPropertyStack;
  hitEntries: number[];
  castEntries: number[];
  /** model height in the bind pose */
  height: number;
}

/** a unit that may show another form than its own */
export interface FormedUnit {
  form: UnitForm;
  /** its own form while it shows another (null: it shows its own) */
  own: UnitForm | null;
}

/** a battle unit as its sequences act on it */
export interface ActingUnit extends FormedUnit {
  /** where the battle has it (scene space) */
  sim: THREE.Vector3;
  /** dying: only the death trigger reaches it; null: alive */
  dyingFor: number | null;
}

/**
 * The actor a unit's sequences name. What it names follows the unit's form: a sequence still playing on it reaches
 * the model it shows now. Its form changes go to `forms`.
 */
export function formActor(u: ActingUnit, forms: Required<Pick<Actor, "polymorph" | "polymorphEnd">>): Actor {
  return {
    get object3d() {
      return u.form.model.object3d;
    },
    get animator() {
      return u.form.animator;
    },
    alive: () => u.dyingFor === null,
    dead: () => u.dyingFor !== null,
    simPosition: () => u.sim.clone(),
    get subObject() {
      return u.form.model.refs?.subObject;
    },
    get hitPosition() {
      return u.form.model.refs?.hitPosition;
    },
    get materials() {
      return u.form.materials;
    },
    polymorph: (form) => forms.polymorph(form),
    polymorphEnd: () => forms.polymorphEnd(),
  };
}

/** what a unit's form change needs of the battle scene */
export interface FormScene<U extends ActingUnit & { actor: Actor }> {
  /** the battle's units (another unit's form is copied from the one whose actor is named) */
  units(): Iterable<U>;
  /** the model of a unit prefab a unit may take as its form; null: none (the unit keeps its form) */
  model(prefab: string): Unit | null;
  /** before the form the unit shows changes, and after */
  leave(u: U): void;
  enter(u: U): void;
}

/**
 * A unit's form changes: only a living unit (not dying) takes a form, a unit prefab's or a copy of another unit's as
 * it is now (built from the prefab that unit's form came from); going back does nothing when it shows its own.
 */
export function formChanges<U extends ActingUnit & { actor: Actor }>(u: U, scene: FormScene<U>): Required<Pick<Actor, "polymorph" | "polymorphEnd">> {
  return {
    polymorph(form) {
      if (u.dyingFor !== null) return;
      let prefab = "";
      if (typeof form === "string") prefab = form;
      else for (const o of scene.units()) if (o.actor === form) prefab = o.form.prefab;
      const model = prefab ? scene.model(prefab) : null;
      if (!model) return;
      scene.leave(u);
      takeForm(u, unitForm(model, prefab, u.sim));
      scene.enter(u);
    },
    polymorphEnd() {
      if (!u.own) return;
      scene.leave(u);
      endForm(u);
      scene.enter(u);
    },
  };
}

/** The form of `model` (built from `prefab`), its height measured standing at `at`. */
export function unitForm(model: Unit, prefab: string, at: THREE.Vector3): UnitForm {
  const o = model.object3d;
  const placed = o.position.clone();
  o.position.copy(at);
  o.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(o);
  o.position.copy(placed);
  o.updateMatrixWorld(true);
  return {
    model,
    prefab,
    animator: model.controller ? animatorOf(model) : null,
    actions: new Map(),
    clipMaterials: new ModelClipMaterials(model),
    materials: materialStackOf(o, model.stackIncludes),
    hitEntries: [0, 0, 0],
    castEntries: [0, 0],
    height: Number.isFinite(box.max.y) && box.max.y > at.y + 0.2 ? box.max.y - at.y : 2,
  };
}

/** `u` shows `next` in place of the form it shows (a form it already took ends first). */
export function takeForm(u: FormedUnit, next: UnitForm): void {
  endForm(u);
  const from = u.form.model.object3d;
  const to = next.model.object3d;
  to.position.copy(from.position);
  to.quaternion.copy(from.quaternion);
  to.visible = from.visible;
  from.parent?.add(to);
  from.removeFromParent();
  u.own = u.form;
  u.form = next;
}

/** `u` shows its own form again (nothing when it shows it already); the form it took goes. */
export function endForm(u: FormedUnit): void {
  const own = u.own;
  if (!own) return;
  const taken = u.form;
  const from = taken.model.object3d;
  const to = own.model.object3d;
  to.position.copy(from.position);
  to.quaternion.copy(from.quaternion);
  to.scale.copy(from.scale);
  to.visible = from.visible;
  from.parent?.add(to);
  // its animator starts over, as one does when its object is switched on again
  own.animator = own.model.controller ? animatorOf(own.model) : null;
  u.form = own;
  u.own = null;
  disposeForm(taken);
}

/** Lets a form's model go (out of the scene, its GPU resources freed). */
export function disposeForm(f: UnitForm): void {
  f.model.object3d.removeFromParent(); // whatever the model's own dispose does
  f.model.dispose();
}

/** a unit's animator over its controller and the model's clips */
function animatorOf(model: Unit): Animator {
  const c = model.controller!;
  const clip = (i: number) => model.clips.get(c.clips[i] ?? "");
  return new Animator(
    c,
    (i) => clip(i)?.duration ?? 0,
    (i) => clip(i)?.userData.loop === true,
  );
}
