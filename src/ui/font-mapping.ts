// The language's primary font (content/font-mapping.ts) put on a view's labels as the game does when a view loads: every
// label of the game's own label class, and every text input field's text and placeholder (unless the field's own font
// is already the primary one), switch to the primary font; so do the view's other texts whose font its serialized
// fields list. A label switching fonts keeps its look: its new material is the primary font's own with the old
// material's settings copied over, all but those tied to the font's atlas (the preset copy TMP makes).
import type { PrimaryFont } from "../content/font-mapping";
import type { UiMaterialData } from "../content/ui-material";
import type { UiNode, UiOf, UiTree } from "./tree";

/** the game's label class (a TMP label that checks its font when it wakes) */
const LABEL = "Label";

/** the material settings a preset copy keeps from the font's own material (they belong to its atlas) */
const ATLAS_FLOATS = ["_GradientScale", "_TextureWidth", "_TextureHeight", "_WeightNormal", "_WeightBold"] as const;

/** the key of material `source`'s settings copied onto font material `dest` (FontStore composes it: presetCopy) */
export const presetKey = (source: string, dest: string): string => `${source}>${dest}`;

/** a preset key's two materials; null for a plain material key */
export function presetParts(key: string): { source: string; dest: string } | null {
  const at = key.indexOf(">");
  return at < 0 ? null : { source: key.slice(0, at), dest: key.slice(at + 1) };
}

/**
 * Material `dest` (a font's own) with `source`'s settings: its floats, colours, textures and keywords, except the
 * atlas texture and the atlas floats, which stay `dest`'s. A material without a gradient scale (not an SDF one) on
 * either side copies nothing. The shader stays `dest`'s; where the two shaders differ, `dest`'s keywords stay too
 * (only its own keywords' programs were read).
 */
export function presetCopy(source: UiMaterialData, dest: UiMaterialData): UiMaterialData {
  if (source.floats._GradientScale === undefined || dest.floats._GradientScale === undefined) return dest;
  const floats = { ...source.floats };
  for (const k of ATLAS_FLOATS) {
    if (dest.floats[k] !== undefined) floats[k] = dest.floats[k];
    else delete floats[k];
  }
  const textures = { ...source.textures };
  if (dest.textures._MainTex) textures._MainTex = dest.textures._MainTex;
  const sameShader = (source.shader?.name ?? null) === (dest.shader?.name ?? null);
  return {
    ...dest,
    name: `${source.name} (${dest.name})`,
    shader: sameShader ? source.shader : dest.shader,
    keywords: sameShader ? source.keywords : dest.keywords,
    floats,
    colors: { ...source.colors },
    textures,
  };
}

/** Puts the primary font on a label (a legacy text is left: it draws with a font file, not a font asset). */
function swapFont(c: UiOf<"Text">, primary: PrimaryFont): void {
  if (c.legacy || c.fontRef === primary.font) return;
  c.fontRef = primary.font;
  c.font = primary.name;
  if (primary.face) c.face = primary.face;
  else delete c.face;
  const old = c.materialRef;
  if (old && primary.material) {
    c.materialRef = presetKey(old, primary.material);
    c.material = `${c.material ?? ""} (${primary.name})`;
  } else if (primary.material) {
    c.materialRef = primary.material;
    c.material = null;
  }
}

function walk(n: UiNode, fn: (n: UiNode) => void): void {
  fn(n);
  for (const c of n.children) walk(c, fn);
}

/** a tree's labels as the game wakes them: its own label class, and input fields' text and placeholder */
function mapNode(root: UiNode, primary: PrimaryFont, listed: ReadonlySet<string> | null): void {
  const inputs: UiNode[] = [];
  const byId = new Map<string, UiNode>();
  walk(root, (n) => {
    for (const id of n.refIds ?? []) byId.set(id, n);
    for (const c of n.components) {
      if (c.kind === "Text" && (c.type === LABEL || (listed && c.fontRef && listed.has(c.fontRef)))) swapFont(c, primary);
      if (c.kind === "Other" && c.nodeRefs && (c.nodeRefs.m_TextComponent || c.nodeRefs.m_Placeholder)) inputs.push(n);
    }
  });
  for (const n of inputs) {
    for (const c of n.components) {
      if (c.kind !== "Other" || c.inputFontRef === primary.font) continue;
      for (const field of ["m_TextComponent", "m_Placeholder"]) {
        const id = c.nodeRefs?.[field];
        const target = id ? byId.get(id) : undefined;
        for (const t of target?.components ?? []) if (t.kind === "Text") swapFont(t, primary);
      }
    }
  }
}

/**
 * Puts the language's primary font (null: the language has none) on the view's labels; returns the tree. The view's
 * own nodes also switch the texts whose font its list names; a prefab it references (copied in later) only its labels.
 */
export function mapViewFonts(tree: UiTree, primary: PrimaryFont | null): UiTree {
  if (!primary) return tree;
  mapNode(tree.root, primary, tree.injectFonts?.length ? new Set(tree.injectFonts) : null);
  for (const p of Object.values(tree.prefabs)) mapNode(p, primary, null);
  return tree;
}
