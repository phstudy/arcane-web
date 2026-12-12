// The battle's visual effects as plain data (worker side). The battle server names an effect by id; gamedata's
// abilityEffect table gives its asset ("<bundle>/<prefab>"); the prefab holds a sequencer: a shared sequence of
// actions (trigger an animation, turn toward something, run up to a target, jump back, …) plus the values of the
// sequence's bindings. Here each action becomes its kind (script name), when it plays and its fields, with every bound
// field resolved: to a runtime role (the caster, the target, the target position, the visual's duration, …), or to the
// prefab's value, or to the field's own fallback. A unit prefab an action turns a unit into is its unit asset id
// ("<bundle>/<prefab>"), not an effect object.
//
// Positions and offsets are given in three.js space (x mirrored, see unity/skeleton.ts).
import { mirrorPosition, type Vec3 } from "../unity/skeleton";
import type { SerializedFile } from "../unity/serialized";
import { PREFAB_FIELDS } from "./plain";
import type { PPtr, World } from "./world";

/** what the battle fills in when it plays a sequence, by the runtime binding's place in the sequencer's list (a unit's
 *  own sequences, e.g. its death, bind the unit first: it plays as the caster) */
export type BoundRole = "caster" | "target" | "targetPos" | "duration" | "groundPlane" | "originPos";
const RUNTIME_ROLES: (BoundRole | null)[] = ["caster", "target", "targetPos", "duration", null, "groundPlane", "originPos"];

export type BoundValue = number | string | boolean | Vec3 | [number, number, number, number] | null;
/**
 * a bound field's value: a runtime role, a constant, an effect object the sequence makes for its play (by its place
 * in VisualSequence.objects), or a sub-object (by its id) of what another binding gives (e.g. the caster's "geo");
 * in a view: a node of the view (the sequencer component's field path whose node reference names it) or a runtime
 * binding the view's code fills in (by its name: "view", "card", …)
 */
export type Bound = { role: BoundRole } | { value: BoundValue } | { object: number } | { sub: Bound; id: string } | { node: string } | { runtime: string };
/** an animation curve field: its keys (time, value, in slope, out slope) in turn */
export type CurveField = { curve: number[] };
export type FieldValue = Bound | CurveField | number | string | boolean;

export interface VisualAction {
  /** the action's script name */
  kind: string;
  /** 0 at the start, 1 at `time`, 2 at the end, 3 `time` before the end */
  mode: number;
  time: number;
  fields: Record<string, FieldValue>;
}

export interface VisualSequence {
  /** the sequence's name */
  name: string;
  /** seconds the actions keep running after the end */
  exitDuration: number;
  /** the effect objects a play makes (each once, shared by the actions naming it): their GameObjects' keys
   *  "<bundle>:<path id>" (Assets.effectObject) */
  objects?: string[];
  actions: VisualAction[];
}

type Rec = Record<string, unknown>;
interface At {
  sf: SerializedFile;
  pathId: bigint;
  obj: Rec;
}

/**
 * A unit prefab's asset id: "<bundle>/<prefab>" by its bundle's container (as gamedata names units, and as they are
 * baked ahead), else "<bundle>/@<path id>".
 */
function unitAssetId(world: World, at: { sf: SerializedFile; pathId: bigint }): string {
  const bundle = world.bundleOf(at.sf);
  for (const sf of world.filesOf(bundle)) {
    for (const o of sf.objects.values()) {
      if (o.classId !== ASSET_BUNDLE) continue;
      for (const [path, info] of world.read(sf, o.pathId).m_Container as [string, { asset: PPtr }][]) {
        if (!path.endsWith(".prefab")) continue;
        const r = world.resolve(sf, info.asset);
        if (r && r.sf === at.sf && r.pathId === at.pathId) return `${bundle}/${path.slice(path.lastIndexOf("/") + 1, -".prefab".length)}`;
      }
    }
  }
  return `${bundle}/@${at.pathId}`;
}

/** binding value types */
const GAME_OBJECT = 1;
const ASSET_BUNDLE = 142;
const VT = { float: 0, string: 1, gameObject: 2, vector3: 3, subObject: 4, object: 7, color: 8, bool: 9 } as const;

const finite = (v: number) => (Number.isFinite(v) ? v : 0);
const isVec = (v: unknown): v is { x: number; y: number; z: number } => !!v && typeof v === "object" && "x" in v && "y" in v && "z" in v && !("w" in v);
const isColor = (v: unknown): v is { r: number; g: number; b: number; a: number } => !!v && typeof v === "object" && "r" in v && "g" in v && "b" in v && "a" in v;
const plain = (v: unknown): BoundValue => {
  if (isVec(v)) return mirrorPosition(v);
  if (isColor(v)) return [v.r, v.g, v.b, v.a];
  if (typeof v === "number" || typeof v === "string" || typeof v === "boolean") return v;
  if (typeof v === "bigint") return Number(v);
  return null;
};

/** The sequences of effect assets ("<bundle>/<prefab>"); null for an asset that is not there or has no sequence. */
export async function extractVisuals(world: World, assetIds: string[]): Promise<Record<string, VisualSequence | null>> {
  const out: Record<string, VisualSequence | null> = {};
  const byBundle = new Map<string, string[]>();
  for (const id of assetIds) {
    const slash = id.indexOf("/");
    if (slash < 0) {
      out[id] = null;
      continue;
    }
    const b = id.slice(0, slash);
    byBundle.set(b, [...(byBundle.get(b) ?? []), id]);
  }
  for (const [bundle, ids] of byBundle) {
    try {
      await world.withBundle(bundle, () => {
        for (const id of ids) {
          try {
            out[id] = visualOf(world, bundle, id.slice(bundle.length + 1));
          } catch {
            out[id] = null;
          }
        }
      });
    } catch {
      for (const id of ids) out[id] = null;
    }
  }
  return out;
}

function visualOf(world: World, bundle: string, name: string): VisualSequence | null {
  const found = world.named(bundle, name);
  const go = world.locate(found.bundle, found.pathId);
  const comps = (world.read(go.sf, go.pathId).m_Component as { component: PPtr }[] | undefined) ?? [];
  for (const c of comps) {
    const r = world.resolve(go.sf, c.component);
    const obj = r ? world.read(r.sf, r.pathId) : null;
    if (r && obj && obj._sequence !== undefined) return unitSequence(world, { ...r, obj });
  }
  return null;
}

/** a unit sequencer's sequence: it binds the unit first, which plays as the caster */
function unitSequence(world: World, sequencer: { sf: SerializedFile; pathId: bigint; obj: Rec }): VisualSequence | null {
  const roles = new Map<number, Bound>();
  ((sequencer.obj._runtimeBindings as unknown[] | undefined) ?? []).forEach((_, i) => {
    const role = RUNTIME_ROLES[i];
    if (role) roles.set(i, { role });
  });
  return readSequence(world, sequencer, { runtime: roles });
}

/** the unit visuals a battle plays from a unit's visual references: its boss intro (a boss cinematic's unit track plays
 *  it on the unit) and its victory (its celebration when its side wins) */
export const UNIT_VISUALS = { bossIntro: "_bossIntroVisual", victory: "_victoryVisual" } as const;
export type UnitVisualKind = keyof typeof UNIT_VISUALS;

/**
 * A unit visual's sequence of a unit prefab ("<bundle>/<prefab>"): the sequencer its visual references component names
 * for `kind`. Null for a unit without one.
 */
export function extractUnitVisual(world: World, assetId: string, kind: UnitVisualKind): VisualSequence | null {
  const slash = assetId.indexOf("/");
  if (slash < 0) return null;
  const found = world.named(assetId.slice(0, slash), assetId.slice(slash + 1));
  const go = world.locate(found.bundle, found.pathId);
  for (const c of (world.read(go.sf, go.pathId).m_Component as { component: PPtr }[] | undefined) ?? []) {
    const r = world.resolve(go.sf, c.component);
    const refs = r ? world.read(r.sf, r.pathId) : null;
    const pptr = refs?.[UNIT_VISUALS[kind]] as PPtr | undefined;
    if (!r || !pptr) continue;
    const at = pptr.pathId !== 0n ? world.resolve(r.sf, pptr) : null;
    return at ? unitSequence(world, { ...at, obj: world.read(at.sf, at.pathId) }) : null;
  }
  return null;
}

/** a view sequencer's runtime bindings by its class: the view's own, then the class's (the original's enums) */
export const VIEW_RUNTIME: Readonly<Record<string, readonly string[]>> = {
  ViewSequencer: [],
  RaidRewardsChestOpenSequencer: [],
  ClubDungeonDoorSelectViewSequencer: ["door", "doorOriginalPos", "centerPos", "continueButton", "fullscreenInput"],
  PackOpeningCardSequencer: ["card", "cardPos", "cardRotation", "sorcererHands"],
};

/**
 * A view's sequencer component (worker side, read with its prefab): its sequence with each binding to an object of
 * the view as a node (the component's field path naming it, settled into a node reference by the prefab reader), the
 * view runtime binding as "view" and the class's runtime bindings by name.
 */
export function viewSequence(world: World, sequencer: { sf: SerializedFile; pathId: bigint; obj: Rec }, cls: string): VisualSequence | null {
  const names = VIEW_RUNTIME[cls];
  if (!names) return null;
  const runtime = new Map<string, Bound>();
  const defKeyOf = (pptr: PPtr | undefined) => {
    const r = pptr && pptr.pathId !== 0n ? world.resolve(sequencer.sf, pptr) : null;
    return r ? `${r.sf.name}:${r.pathId}` : null;
  };
  for (const rb of (sequencer.obj._viewRuntimeBindings as { Definition: PPtr }[] | undefined) ?? []) {
    const k = defKeyOf(rb.Definition);
    if (k) runtime.set(k, { runtime: "view" });
  }
  ((sequencer.obj._runtimeBindings as { Definition: PPtr }[] | undefined) ?? []).forEach((rb, i) => {
    const k = defKeyOf(rb.Definition);
    const name = names[i];
    if (k && name) runtime.set(k, { runtime: name });
  });
  return readSequence(world, sequencer, {
    runtimeByDef: runtime,
    local: (b, i) => {
      const v = b._objectValue as PPtr | undefined;
      const r = v && v.pathId !== 0n ? world.resolve(sequencer.sf, v) : null;
      return r && r.sf === sequencer.sf && !b._instantiateObj ? { node: `_bindings.${i}._objectValue` } : null;
    },
  });
}

interface ReadOptions {
  /** runtime bindings by their place in the sequencer's runtime list */
  runtime?: ReadonlyMap<number, Bound>;
  /** runtime bindings by their definition's key */
  runtimeByDef?: ReadonlyMap<string, Bound>;
  /** a GameObject binding (`i`: its place in the sequencer's bindings) that names an object of the same prefab */
  local?: (b: Rec, i: number) => Bound | null;
}

/** A sequencer component's sequence: its actions with every bound field resolved (see Bound). */
export function readSequence(world: World, sequencer: { sf: SerializedFile; pathId: bigint; obj: Rec }, opts: ReadOptions): VisualSequence | null {
  const at = (sf: SerializedFile, pptr: PPtr | undefined): At | null => {
    const r = pptr ? world.resolve(sf, pptr) : null;
    return r ? { ...r, obj: world.read(r.sf, r.pathId) } : null;
  };
  const seq = at(sequencer.sf, sequencer.obj._sequence as PPtr);
  if (!seq) return null;
  const key = (r: { sf: SerializedFile; pathId: bigint }) => `${r.sf.name}:${r.pathId}`;
  const defKey = (sf: SerializedFile, pptr: PPtr | undefined) => {
    const r = pptr && pptr.pathId !== 0n ? world.resolve(sf, pptr) : null;
    return r ? key(r) : null;
  };
  /** a clip group a field names (a sound action's), as its key "<bundle>:<path id>" (Assets.audioGroup) */
  const clipGroupKey = (sf: SerializedFile, v: unknown): string | null => {
    const r = v && typeof v === "object" && "pathId" in v && (v as PPtr).pathId !== 0n ? world.resolve(sf, v as PPtr) : null;
    if (!r) return null;
    const o = world.read(r.sf, r.pathId);
    return Array.isArray(o._clips) && o._params ? `${world.bundleOf(r.sf)}:${r.pathId}` : null;
  };
  const roles = new Map<string, Bound>(opts.runtimeByDef);
  ((sequencer.obj._runtimeBindings as { Definition: PPtr }[] | undefined) ?? []).forEach((rb, i) => {
    const k = defKey(sequencer.sf, rb.Definition);
    const role = opts.runtime?.get(i);
    if (k && role) roles.set(k, role);
  });
  const bindings = new Map<string, { b: Rec; i: number }>();
  ((sequencer.obj._bindings as Rec[] | undefined) ?? []).forEach((b, i) => {
    const k = defKey(sequencer.sf, b._bindingDef as PPtr);
    if (k) bindings.set(k, { b, i });
  });
  const defs = new Map<string, Rec>();
  const defOf = (sf: SerializedFile, pptr: PPtr): { k: string; def: Rec } | null => {
    const r = world.resolve(sf, pptr);
    if (!r) return null;
    const k = key(r);
    if (!defs.has(k)) defs.set(k, world.read(r.sf, r.pathId));
    return { k, def: defs.get(k)! };
  };
  const objects: string[] = [];
  const objectSlot = new Map<string, number>();
  /** the slot of the GameObject a binding holds (made once per play, shared by its actions) */
  const objectOf = (b: Rec): Bound | null => {
    const v = b._objectValue as PPtr | undefined;
    const r = v && v.pathId !== 0n ? world.resolve(sequencer.sf, v) : null;
    if (!r || r.sf.objects.get(r.pathId)?.classId !== GAME_OBJECT) return null;
    const k = `${world.bundleOf(r.sf)}:${r.pathId}`;
    let slot = objectSlot.get(k);
    if (slot === undefined) {
      slot = objects.length;
      objects.push(k);
      objectSlot.set(k, slot);
    }
    return { object: slot };
  };
  /** the unit prefab a binding holds, as a unit asset id (null: none) */
  const prefabOf = (b: Rec): Bound | null => {
    const v = b._objectValue as PPtr | undefined;
    const r = v && v.pathId !== 0n ? world.resolve(sequencer.sf, v) : null;
    return r && r.sf.objects.get(r.pathId)?.classId === GAME_OBJECT ? { value: unitAssetId(world, r) } : null;
  };
  const resolve = (sf: SerializedFile, pptr: PPtr, fallback: unknown, depth = 0, prefab = false): Bound => {
    const d = defOf(sf, pptr);
    if (!d) return { value: plain(fallback) };
    const role = roles.get(d.k);
    if (role) return role;
    const found = bindings.get(d.k);
    if (found) {
      const b = found.b;
      const via = b._bindingDefValue as PPtr | undefined;
      // a sub-object: the object the other binding gives, or the one its sub-object references name by this id
      if (Number(d.def._valueType) === VT.subObject && via && via.pathId !== 0n && depth < 4) return { sub: resolve(sequencer.sf, via, null, depth + 1), id: String(b._stringValue ?? "") };
      if (via && via.pathId !== 0n && depth < 4) return resolve(sequencer.sf, via, fallback, depth + 1, prefab);
      if (prefab) return prefabOf(b) ?? { value: null };
      // an asset (a clip group, as its key); an empty slot plays nothing
      if (Number(d.def._valueType) === VT.object) return { value: clipGroupKey(sequencer.sf, b._objectValue) };
      switch (Number(d.def._valueType)) {
        case VT.float:
          return { value: Number(b._floatValue) };
        case VT.string:
        case VT.subObject:
          return { value: String(b._stringValue ?? "") };
        case VT.gameObject:
          return opts.local?.(b, found.i) ?? objectOf(b) ?? { value: plain(fallback) };
        case VT.vector3:
          return { value: plain(b._vector3Value) };
        case VT.color:
          return { value: plain(b._colorValue) };
        case VT.bool:
          return { value: !!b._boolValue };
        default:
          return { value: Number(b._intValue ?? 0) };
      }
    }
    return { value: plain(fallback) };
  };
  const actions: VisualAction[] = [];
  for (const pptr of (seq.obj._actions as PPtr[] | undefined) ?? []) {
    const a = at(seq.sf, pptr);
    if (!a) continue;
    const kind = world.scriptName(a.sf, a.obj) ?? "";
    const fields: Record<string, FieldValue> = {};
    for (const [k, v] of Object.entries(a.obj)) {
      if (k.startsWith("m_") || k === "_playMode" || k === "_playTime") continue;
      if (v && typeof v === "object" && "_bindingDefinition" in v) {
        const f = v as { _bindingDefinition: PPtr; _fallbackValue?: unknown };
        const fallback = clipGroupKey(a.sf, f._fallbackValue) ?? f._fallbackValue;
        fields[k] = f._bindingDefinition.pathId === 0n ? { value: plain(fallback) } : resolve(a.sf, f._bindingDefinition, fallback, 0, PREFAB_FIELDS[kind]?.includes(k) ?? false);
      } else if (v && typeof v === "object" && Array.isArray((v as { m_Curve?: unknown }).m_Curve)) {
        const keys = (v as { m_Curve: { time: number; value: number; inSlope: number; outSlope: number }[] }).m_Curve;
        fields[k] = { curve: keys.flatMap((key) => [key.time, key.value, finite(key.inSlope), finite(key.outSlope)]) };
      } else if (typeof v === "number" || typeof v === "string" || typeof v === "boolean") fields[k] = v;
    }
    actions.push({ kind, mode: Number(a.obj._playMode ?? 0), time: Number(a.obj._playTime ?? 0), fields });
  }
  return { name: String(seq.obj.m_Name ?? ""), exitDuration: Number(sequencer.obj._exitDuration ?? 0), objects, actions };
}
