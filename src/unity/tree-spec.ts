// Type trees written by hand, for the few types a serialized file stored without type trees uses and no file at hand
// carries a tree for: nested fields in the engine's own shapes (a string or a vector is a wrapper around an array of
// its items; a PPtr is a file id and a path id; a field followed by alignment carries the align flag), made into a tree
// the reader reads like a stored one.
import { treeFromFlat, type FlatNode, type TypeTreeNode } from "./typetree";

const ALIGN = 0x4000;

export interface FieldSpec {
  type: string;
  name: string;
  /** typeFlags 1: the node is an array (size, data) */
  array?: boolean;
  /** the value is followed by alignment to 4 bytes */
  align?: boolean;
  children?: FieldSpec[];
}

const leaf =
  (type: string) =>
  (name: string, align = false): FieldSpec => ({ type, name, align });
const arrayOf = (data: FieldSpec, align = false): FieldSpec => ({ type: "Array", name: "Array", array: true, align, children: [{ type: "int", name: "size" }, { ...data, name: "data" }] });

/** field builders in the engine's shapes */
export const F = {
  int: leaf("int"),
  float: leaf("float"),
  /** a bool as stored: one byte, aligned after it */
  bool: (name: string): FieldSpec => ({ type: "bool", name, align: true }),
  u8: leaf("UInt8"),
  i64: leaf("SInt64"),
  string: (name: string): FieldSpec => ({ type: "string", name, children: [arrayOf({ type: "char", name: "data" }, true)] }),
  pptr: (name: string, target: string): FieldSpec => ({ type: `PPtr<${target}>`, name, children: [F.int("m_FileID"), F.i64("m_PathID")] }),
  vector: (name: string, data: FieldSpec): FieldSpec => ({ type: "vector", name, children: [arrayOf(data, true)] }),
  struct: (type: string, name: string, children: FieldSpec[]): FieldSpec => ({ type, name, children }),
  vec2: (name: string): FieldSpec => ({ type: "Vector2f", name, children: [F.float("x"), F.float("y")] }),
  pair: (name: string, first: FieldSpec, second: FieldSpec): FieldSpec => ({ type: "pair", name, children: [{ ...first, name: "first" }, { ...second, name: "second" }] }),
};

/** A root type (`Base`) with its fields, as a type tree. */
export function treeOf(type: string, fields: readonly FieldSpec[]): TypeTreeNode {
  const flat: FlatNode[] = [[0, type, "Base", 0, 0]];
  const walk = (f: FieldSpec, level: number) => {
    flat.push([level, f.type, f.name, f.array ? 1 : 0, f.align ? ALIGN : 0]);
    for (const c of f.children ?? []) walk(c, level + 1);
  };
  for (const f of fields) walk(f, 1);
  return treeFromFlat(flat);
}
