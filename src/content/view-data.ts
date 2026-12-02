// A view's serialized-field object as plain data: the table a view names in its serialized fields (e.g. the battle
// health bars' buff icon table, a ScriptableObject in a shared bundle), read with every reference in it resolved to the
// bundle that holds the target. The view's prefab (prefab.ts) carries the table's sprites and colours but not its
// numbers or strings; screens that need the rows read them here.
import type { PPtr, World } from "./world";
import type { SerializedFile } from "../unity/serialized";

const MONO_BEHAVIOUR = 114;
/** the field of a view data object that says where the object itself is (a DataRef) */
export const OBJECT_AT = "__at";
/** the field of a view data answer that holds a plain value (a number, a struct of numbers) the view itself holds */
export const PLAIN_VALUE = "__value";

/** where a reference in the data points (null: nothing, or a bundle that is not part of the set) */
export interface DataRef {
  bundle: string;
  pathId: bigint;
}

const isPPtr = (v: unknown): v is PPtr => typeof v === "object" && v !== null && "pathId" in v && "fileId" in v && typeof (v as PPtr).pathId === "bigint";

/**
 * The object the view behaviour of `bundle` names in its serialized field `field`; null when the field is empty. A field
 * that holds a plain value comes back as { [PLAIN_VALUE]: value }.
 */
export function extractViewData(world: World, bundle: string, field: string): Record<string, unknown> | null {
  for (const sf of world.filesOf(bundle)) {
    for (const obj of sf.objects.values()) {
      if (obj.classId !== MONO_BEHAVIOUR) continue;
      const fields = world.read(sf, obj.pathId)._serializedFields;
      if (!fields || typeof fields !== "object" || !(field in fields)) continue;
      const v = (fields as Record<string, unknown>)[field];
      if (!isPPtr(v)) return { [PLAIN_VALUE]: v }; // a number or a struct of numbers the view holds itself
      const at = world.resolve(sf, v);
      if (!at) return null;
      // where the object itself is (e.g. a clip group the view plays: its audio key)
      return { ...(resolved(world, at.sf, world.read(at.sf, at.pathId)) as Record<string, unknown>), [OBJECT_AT]: { bundle: world.bundleOf(at.sf), pathId: at.pathId } satisfies DataRef };
    }
  }
  throw new Error(`${bundle}: no view with a serialized field ${field}`);
}

function resolved(world: World, sf: SerializedFile, v: unknown): unknown {
  if (isPPtr(v)) {
    const at = world.resolve(sf, v);
    return at ? ({ bundle: world.bundleOf(at.sf), pathId: at.pathId } satisfies DataRef) : null;
  }
  if (Array.isArray(v)) return v.map((x) => resolved(world, sf, x));
  if (v && typeof v === "object" && !(v instanceof Uint8Array)) {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) if (!k.startsWith("m_") || k === "m_Name") out[k] = resolved(world, sf, x);
    return out;
  }
  return v;
}
