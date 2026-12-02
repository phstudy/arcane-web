// A model's material property stack, as the original's: values set over the materials' own at run time, each setter
// holding its own entry by id. A property shows its newest entry (an entry set again shows only while it is the newest);
// ending an entry shows the next newest, or each material's own value when none is left. Every material of the model
// whose program reads the property takes the value.
import * as THREE from "three";
import { materialPropertyHash } from "../content/plain";

/** what a sequence's material actions need of an object's materials */
export interface MaterialAccess {
  /** the property's shown value: the newest entry, else the first reading material's own (0 when none reads it) */
  getFloat(name: string): number;
  getColor(name: string, out: THREE.Vector4): THREE.Vector4;
  /** sets entry `id` (0: a new entry) and returns its id */
  setFloat(id: number, name: string, v: number): number;
  setColor(id: number, name: string, r: number, g: number, b: number, a: number): number;
  /** ends entry `id` of the property */
  end(id: number, name: string): void;
}

interface Slot {
  uniform: THREE.IUniform;
  own: number | THREE.Vector4;
}
interface Entry {
  id: number;
  value: number | THREE.Vector4;
}

let nextId = 1;

export class MaterialPropertyStack implements MaterialAccess {
  private readonly slots = new Map<string, Slot[]>();
  private readonly stacks = new Map<string, Entry[]>();

  /** `includes`: the meshes whose materials it sets (every mesh under `root` by default) */
  constructor(
    private readonly root: THREE.Object3D,
    private readonly includes: (mesh: THREE.Object3D) => boolean = () => true,
  ) {}

  getFloat(name: string): number {
    const top = this.stacks.get(name)?.at(-1)?.value;
    if (typeof top === "number") return top;
    const own = this.slotsOf(name)[0]?.own;
    return typeof own === "number" ? own : 0;
  }

  getColor(name: string, out: THREE.Vector4): THREE.Vector4 {
    const top = this.stacks.get(name)?.at(-1)?.value;
    if (top instanceof THREE.Vector4) return out.copy(top);
    const own = this.slotsOf(name)[0]?.own;
    return own instanceof THREE.Vector4 ? out.copy(own) : out.set(0, 0, 0, 0);
  }

  setFloat(id: number, name: string, v: number): number {
    return this.set(id, name, (e) => (e.value = v), () => v);
  }

  setColor(id: number, name: string, r: number, g: number, b: number, a: number): number {
    return this.set(
      id,
      name,
      (e) => (e.value instanceof THREE.Vector4 ? e.value.set(r, g, b, a) : (e.value = new THREE.Vector4(r, g, b, a))),
      () => new THREE.Vector4(r, g, b, a),
    );
  }

  end(id: number, name: string): void {
    const stack = this.stacks.get(name);
    const i = stack ? stack.findIndex((e) => e.id === id) : -1;
    if (!stack || i < 0) return;
    stack.splice(i, 1);
    this.apply(name);
  }

  private set(id: number, name: string, update: (e: Entry) => void, make: () => number | THREE.Vector4): number {
    let stack = this.stacks.get(name);
    if (!stack) this.stacks.set(name, (stack = []));
    const e = id > 0 ? stack.find((x) => x.id === id) : undefined;
    if (e) {
      update(e);
      if (stack.at(-1) === e) this.apply(name);
      return id;
    }
    const entry = { id: nextId++, value: make() };
    stack.push(entry);
    this.apply(name);
    return entry.id;
  }

  private apply(name: string): void {
    const top = this.stacks.get(name)?.at(-1)?.value;
    for (const s of this.slotsOf(name)) {
      const v = top ?? s.own;
      if (typeof s.own === "number") s.uniform.value = typeof v === "number" ? v : v.x;
      else (s.uniform.value as THREE.Vector4).copy(v instanceof THREE.Vector4 ? v : s.own);
    }
  }

  /** the uniforms of the model's materials that read the property, with their own values (found once) */
  private slotsOf(name: string): Slot[] {
    let list = this.slots.get(name);
    if (list) return list;
    list = [];
    this.root.traverse((o) => {
      if (!this.includes(o)) return;
      const mats = (o as THREE.Mesh).material;
      for (const m of Array.isArray(mats) ? mats : mats ? [mats] : []) {
        const u = (m as THREE.ShaderMaterial).uniforms?.[name];
        if (!u) continue;
        if (typeof u.value === "number") list!.push({ uniform: u, own: u.value });
        else if (u.value instanceof THREE.Vector4) list!.push({ uniform: u, own: u.value.clone() });
      }
    });
    this.slots.set(name, list);
    return list;
  }
}

const stacks = new WeakMap<THREE.Object3D, MaterialPropertyStack>();

/**
 * The material property stack of an object (made the first time it is asked for). A unit's is made with its own
 * renderers (Unit.stackIncludes); another object's takes every mesh under it.
 */
export function materialStackOf(o: THREE.Object3D, includes?: (mesh: THREE.Object3D) => boolean): MaterialPropertyStack {
  let s = stacks.get(o);
  if (!s) stacks.set(o, (s = new MaterialPropertyStack(o, includes)));
  return s;
}

/** names of material properties by their name hash (as the clips name them) */
const propertyNames = new Map<number, string>();

/** the name of the material property with name hash `hash` among the uniforms of the materials of `objects` */
function propertyName(objects: () => readonly THREE.Object3D[], hash: number): string | undefined {
  const known = propertyNames.get(hash);
  if (known !== undefined) return known;
  let found: string | undefined;
  for (const o of objects())
    o.traverse((x) => {
      const m = (x as THREE.Mesh).material;
      for (const mat of Array.isArray(m) ? m : m ? [m] : [])
        for (const name of Object.keys((mat as THREE.ShaderMaterial).uniforms ?? {})) if (!found && materialPropertyHash(name) === hash) found = name;
    });
  if (found !== undefined) propertyNames.set(hash, found);
  return found;
}

/**
 * The material values an animation clip drives on one renderer, through its material property stack: one entry per
 * property (a colour's channels set into the one entry), so a sequence's material action stacks over the clip's and
 * ends back at it. A property is named by its name hash, found among the materials of `objects` (a hash none of them
 * reads drives nothing).
 */
export class ClipMaterialValues {
  private readonly entries = new Map<string, { id: number; color: THREE.Vector4 | null }>();
  private readonly missing = new Set<number>();

  constructor(
    private readonly stack: MaterialAccess,
    private readonly objects: () => readonly THREE.Object3D[],
  ) {}

  /** the clip's value of property `hash`: a float (`channel` -1) or a colour's / vector's channel */
  set(hash: number, channel: number, value: number): void {
    if (this.missing.has(hash)) return;
    const name = propertyName(this.objects, hash);
    if (name === undefined) return void this.missing.add(hash);
    let entry = this.entries.get(name);
    if (channel < 0) {
      const id = this.stack.setFloat(entry?.id ?? 0, name, value);
      if (!entry) this.entries.set(name, { id, color: null });
      return;
    }
    if (!entry) this.entries.set(name, (entry = { id: 0, color: this.stack.getColor(name, new THREE.Vector4()) }));
    const c = (entry.color ??= this.stack.getColor(name, new THREE.Vector4()));
    c.setComponent(channel, value);
    entry.id = this.stack.setColor(entry.id, name, c.x, c.y, c.z, c.w);
  }
}
