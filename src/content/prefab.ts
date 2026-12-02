// A uGUI prefab extracted from a loaded bundle as a UiTree (src/ui/tree.ts), in the asset worker: GameObjects with their
// RectTransforms and the components the drawing and layout need, read by their typetree fields (custom subclasses of
// Image, Text or the layout groups are found by their fields, not their class names).

import type { FontFace } from "../ui/text-layout";
import { tinted, UiNode, type ImageRef, type Padding, type PrefabTween, type PressSquish, type RectData, type Rgba, type SpriteRef, type UiComponent, type UiOf, type UiTree, type V2 } from "../ui/tree";
import type { SerializedFile } from "../unity/serialized";
import type { PPtr, Resolved, World } from "./world";
import { readParticles } from "./particles";
import { soundHooks } from "./audio";
import { viewSequence, VIEW_RUNTIME } from "./visuals";
import { readUiAnimation, readUiAnimator } from "./ui-animation";
import { builtinMeshName } from "./builtin-meshes";

/** the components that name an object's parts by id (a sequence's sub-object bindings) */
const SUB_OBJECT_REFS = new Set(["SubObjectRefComponent", "UnitSubObjectRefComponent"]);

/**
 * A Selectable's colour tint (uGUI ColorBlock, transition 1): its target graphic is drawn in the graphic's colour times
 * the normal colour (times the multiplier) while interactable, times the disabled colour while not. Other transitions
 * (sprite swap, animation, none) do not tint.
 */
export function selectableTint(t: Record<string, unknown>): { target: unknown; normal: Rgba; disabled: Rgba; interactable: boolean } | null {
  const colors = t.m_Colors as Record<string, unknown> | undefined;
  if (t.m_Transition !== 1 || !colors || !("m_TargetGraphic" in t)) return null;
  const mult = typeof colors.m_ColorMultiplier === "number" ? colors.m_ColorMultiplier : 1;
  const scaled = (v: unknown): Rgba => {
    const c = rgba(v);
    return [c[0] * mult, c[1] * mult, c[2] * mult, c[3] * mult];
  };
  return { target: t.m_TargetGraphic, normal: scaled(colors.m_NormalColor), disabled: scaled(colors.m_DisabledColor), interactable: t.m_Interactable !== 0 && t.m_Interactable !== false };
}

/**
 * A Selectable's sprite swap (uGUI transition 2): its target graphic (an Image) shows the swap's disabled sprite while
 * the control is not interactable (Image.overrideSprite), its own sprite otherwise; its colour is left alone. Null for
 * another transition or a swap without a disabled sprite.
 */
export function selectableSwap(t: Record<string, unknown>): { target: unknown; disabled: unknown; interactable: boolean } | null {
  const state = t.m_SpriteState as Record<string, unknown> | undefined;
  const disabled = state?.m_DisabledSprite as { pathId?: bigint } | undefined;
  if (t.m_Transition !== 2 || !("m_TargetGraphic" in t) || !disabled || !disabled.pathId) return null;
  return { target: t.m_TargetGraphic, disabled, interactable: t.m_Interactable !== 0 && t.m_Interactable !== false };
}

const GAME_OBJECT = 1;
const TRANSFORM = 4;
const MONO_BEHAVIOUR = 114;
const MATERIAL = 21;
const ASSET_BUNDLE = 142;
const CANVAS = 223;
const RECT_TRANSFORM = 224;
const CANVAS_GROUP = 225;
const ANIMATOR = 95;
const ANIMATION = 111;
const ANIMATION_CLIP = 74;
const BOX_COLLIDER_2D = 61;
const FORCE_FIELD = 330;
const SPRITE = 213;
const RENDER_TEXTURE = 84;
const PARTICLE_SYSTEM_RENDERER = 199;

type Obj = Record<string, unknown>;
const isPPtr = (v: unknown): v is PPtr => typeof v === "object" && v !== null && "pathId" in v && "fileId" in v && typeof (v as PPtr).pathId === "bigint";
const v2 = (v: unknown): V2 => {
  const o = v as V2;
  return { x: o.x, y: o.y };
};
const rgba = (v: unknown): Rgba => {
  const c = v as { r: number; g: number; b: number; a: number };
  return [c.r, c.g, c.b, c.a];
};
const isColor = (v: unknown): boolean =>
  typeof v === "object" && v !== null && !Array.isArray(v) && Object.keys(v).length === 4 && ["r", "g", "b", "a"].every((k) => typeof (v as Obj)[k] === "number");
const num = (v: unknown, fallback = 0): number => (typeof v === "number" ? v : typeof v === "boolean" ? Number(v) : fallback);
const bool = (v: unknown, fallback = false): boolean => (v === undefined ? fallback : Boolean(v));
/** the first of several field names the object has (built-in fields and a custom class's own) */
const field = (t: Obj, ...names: string[]): unknown => t[names.find((n) => n in t) ?? names[0]!];
const padding = (v: unknown): Padding => {
  const p = v as { m_Left: number; m_Right: number; m_Top: number; m_Bottom: number };
  return { left: p.m_Left, right: p.m_Right, top: p.m_Top, bottom: p.m_Bottom };
};
/** TextAlignmentOptions.Converted: the label's alignment is in its horizontal and vertical fields */
interface Quat {
  x: number;
  y: number;
  z: number;
  w: number;
}

/**
 * A node's rotation as the flat canvas shows it (seen straight on, depth dropped): a turn about z and a scale per axis.
 * A half turn about y (or x) mirrors the node: its rect then extends the other way from its pivot and its image is
 * flipped; a partial turn about them foreshortens it.
 */
export function planarRotation(q: Quat): { rotZ: number; sx: number; sy: number } {
  const { x, y, z, w } = q;
  const m00 = 1 - 2 * (y * y + z * z);
  const m10 = 2 * (x * y + z * w);
  const m01 = 2 * (x * y - z * w);
  const m11 = 1 - 2 * (x * x + z * z);
  // a mirror is put on x: the x axis's column negated, the turn read from it
  const flip = m00 * m11 - m01 * m10 < 0 ? -1 : 1;
  const sx = flip * Math.hypot(m00, m10);
  const rotZ = Math.hypot(m00, m10) > 1e-6 ? (Math.atan2(flip * m10, flip * m00) * 180) / Math.PI : 0;
  const sy = Math.hypot(m01, m11);
  const r = (v: number) => Math.round(v * 1e6) / 1e6 + 0;
  return { rotZ: r(rotZ), sx: r(sx), sy: r(sy) };
}

const ALIGNMENT_CONVERTED = 65535;

/**
 * A TMP label's alignment as TextMeshPro reads it: a label saved before the split alignment fields keeps the combined
 * one (m_textAlignment, horizontal in the low byte, vertical in the high byte), which wins and is converted when the
 * label loads; once converted it reads 65535 and the split fields hold the alignment.
 */
export function tmpAlignment(t: Record<string, unknown>): { halign: number; valign: number } {
  const combined = num(t.m_textAlignment, ALIGNMENT_CONVERTED);
  if (combined !== ALIGNMENT_CONVERTED) return { halign: combined & 0xff, valign: combined & 0xff00 };
  return { halign: num(t.m_HorizontalAlignment, 1), valign: num(t.m_VerticalAlignment, 256) };
}

/** legacy Text's TextAnchor (0..8) as TMP alignments */
const anchorAlign = (a: number) => ({ halign: [1, 2, 4][a % 3]!, valign: [256, 512, 1024][Math.floor(a / 3)]! });

/**
 * The pivot a press-scale component drives (it scales its button about that point), recognised by its fields: the
 * centre, or its override value; on its own RectTransform, or on its override transform. Driven RectTransform values
 * are stored as 0 in the bundles (like a root canvas's), so the drawing needs the driven value back; with the stored 0
 * the buttons land off by half their size (measured against the original home screen).
 */
/**
 * The viewport a ScrollRect drives (uGUI ScrollRect.SetLayoutHorizontal): with a scrollbar set and in "auto hide and
 * expand viewport" mode the scroll rect stretches its viewport over itself (anchors 0..1, at its pivot's place). A viewport
 * saved as a zero rect (anchored at a point, no size) takes the full rect; one saved already stretched keeps its saved
 * size, which leaves room for a scrollbar the content needed when the view was saved.
 */
export function expandedViewport(t: Record<string, unknown>): { viewport: unknown } | null {
  if (!("m_Viewport" in t) || !bool(t.m_Enabled, true)) return null;
  const set = (v: unknown) => isPPtr(v) && v.pathId !== 0n;
  const h = set(t.m_HorizontalScrollbar) && t.m_HorizontalScrollbarVisibility === 2;
  const v = set(t.m_VerticalScrollbar) && t.m_VerticalScrollbarVisibility === 2;
  return h || v ? { viewport: t.m_Viewport } : null;
}

/** A viewport's RectTransform as an expanding scroll rect drives it (see expandedViewport). */
export function expandViewport(r: RectData): void {
  const zero = r.anchorMin.x === r.anchorMax.x && r.anchorMin.y === r.anchorMax.y && r.sizeDelta.x === 0 && r.sizeDelta.y === 0;
  r.anchorMin = { x: 0, y: 0 };
  r.anchorMax = { x: 1, y: 1 };
  r.anchoredPosition = { x: 0, y: 0 };
  if (zero) r.sizeDelta = { x: 0, y: 0 };
}

/** A TMP font asset's face metrics in ems (its values over its point size), with its characters' advances. */
export function readFace(a: Record<string, unknown>): FontFace | null {
  const fi = a.m_FaceInfo as Obj | undefined;
  const point = num(fi?.m_PointSize);
  if (!fi || !point) return null;
  const scale = num(fi.m_Scale, 1) || 1;
  const em = (v: unknown) => (num(v) * scale) / point;
  const face: FontFace = { line: em(fi.m_LineHeight), ascent: em(fi.m_AscentLine), descent: em(fi.m_DescentLine), cap: em(fi.m_CapLine) };
  const glyphs = new Map<number, Obj>();
  for (const g of (a.m_GlyphTable as Obj[] | undefined) ?? []) glyphs.set(num(g.m_Index), g);
  const advances: Record<number, number> = {};
  for (const c of (a.m_CharacterTable as Obj[] | undefined) ?? []) {
    const g = glyphs.get(num(c.m_GlyphIndex));
    const m = g?.m_Metrics as Obj | undefined;
    if (m) advances[num(c.m_Unicode)] = em(num(m.m_HorizontalAdvance) * num(g!.m_Scale, 1) * num(c.m_Scale, 1));
  }
  if (Object.keys(advances).length) face.advances = advances;
  return face;
}

/** a TMP label's vertex colour gradient: top left, top right, bottom left, bottom right */
function vertexGradient(g: unknown): [Rgba, Rgba, Rgba, Rgba] {
  const o = (g as Obj | undefined) ?? {};
  return [rgba(o.topLeft), rgba(o.topRight), rgba(o.bottomLeft), rgba(o.bottomRight)];
}

function drivenPivot(t: Obj): { pivot: V2; target: unknown } | null {
  if (!("_overridePivotValue" in t) || !bool(t.m_Enabled, true)) return null;
  return { pivot: bool(t._overridePivot) ? v2(t._overridePivotValue) : { x: 0.5, y: 0.5 }, target: bool(t._overrideTransform) ? t._overrideTransformValue : null };
}

const objKey = (at: Resolved) => `${at.sf.name}:${at.pathId}`;

/** the field of a view's serialized fields listing the labels the view localizes when it initializes */
const LOCALIZED_FIELDS = "AutoLocalizedFields";
/** the field of a view's serialized fields listing the font assets whose labels take the language's primary font */
const INJECT_FONTS = "FontsForBundledFallbackInjection";
interface LocalizedEntry {
  Label: unknown;
  LocKey: unknown;
}
/** A view behaviour's serialized-fields struct (the one holding the localized-fields list), or null for any other behaviour. */
function viewFields(t: Obj): Obj | null {
  for (const [k, v] of Object.entries(t)) {
    if (k.startsWith("m_") || !v || typeof v !== "object") continue;
    if (Array.isArray((v as Obj)[LOCALIZED_FIELDS])) return v as Obj;
  }
  return null;
}

/** A view behaviour's localized-fields list (in its serialized-fields struct), or null for any other behaviour. */
function localizedFields(t: Obj): LocalizedEntry[] | null {
  const fields = viewFields(t);
  return fields ? (fields[LOCALIZED_FIELDS] as LocalizedEntry[]) : null;
}

class Extractor {
  readonly prefabs: Record<string, UiNode> = {};
  private readonly pending: Resolved[] = [];
  /**
   * fields pointing at a GameObject of the same file: another prefab of the bundle (a view's own list item or tab) or
   * a node of the prefab itself; told apart once the prefab is extracted (`settleLocalRefs`)
   */
  private local: { refs: Record<string, string>; path: string; go: Resolved; comp?: UiComponent }[] = [];
  /** nodes by their transform, and pivots driven onto transforms, for the prefab being extracted */
  private readonly nodes = new Map<string, UiNode>();
  private readonly driven: [string, V2][] = [];
  /** viewports an expanding scroll rect drives, for the prefab being extracted */
  private readonly viewports: string[] = [];
  /** components by their object, and the localized-fields lists of views, for the prefab being extracted */
  private readonly components = new Map<string, UiComponent>();
  private readonly localized: { sf: SerializedFile; view: string; entries: LocalizedEntry[] }[] = [];
  /** the font assets a view of the prefab lists for the primary font */
  readonly injectFonts = new Set<string>();
  /** a view's serialized fields that point at an object of the prefab: the field's name and that object */
  private readonly fieldTargets: { field: string; at: Resolved }[] = [];
  /** the colour tints of the prefab's buttons, by their target graphic */
  private readonly tints: { target: string; by: string; normal: Rgba; disabled: Rgba; interactable: boolean }[] = [];
  private readonly swaps: { target: string; by: string; disabled: SpriteRef | null; interactable: boolean }[] = [];

  constructor(private readonly world: World) {}

  private resolve(sf: SerializedFile, pptr: unknown): Resolved | null {
    return isPPtr(pptr) ? this.world.resolve(sf, pptr) : null;
  }
  private read(at: Resolved): Obj {
    return this.world.read(at.sf, at.pathId);
  }
  private classOf(at: Resolved): number {
    return at.sf.objects.get(at.pathId)!.classId;
  }
  private prefabKey(at: Resolved): string {
    return `${this.world.bundleOf(at.sf)}:${at.pathId}`;
  }
  private name(sf: SerializedFile, pptr: unknown): string | null {
    const at = this.resolve(sf, pptr);
    return at ? String(this.read(at).m_Name) : null;
  }

  /** font assets' face metrics, by asset (one object shared by every label of the asset) */
  private readonly faces = new Map<string, FontFace | null>();

  /**
   * A TMP font asset's face metrics in ems: its line height, ascender, descender and cap line over its point size,
   * and each character's advance from its glyph table.
   */
  private faceOf(sf: SerializedFile, pptr: unknown): { face?: FontFace } {
    const at = this.resolve(sf, pptr);
    if (!at) return {};
    const key = objKey(at);
    let face = this.faces.get(key);
    if (face === undefined) {
      face = readFace(this.read(at));
      this.faces.set(key, face);
    }
    return face ? { face } : {};
  }

  /**
   * A UI particle graphic: its particle system (billboards, or the built-in quad mesh) with its renderer's material
   * (drawn with its own shader); null when the system is drawn otherwise.
   */
  private uiParticles(sf: SerializedFile, t: Obj): Omit<Extract<UiComponent, { kind: "Particles" }>, "type" | "enabled"> | null {
    const psAt = this.resolve(sf, t._particleSystem);
    if (!psAt) return null;
    const ps = this.read(psAt);
    const goAt = this.resolve(psAt.sf, ps.m_GameObject);
    if (!goAt) return null;
    let renderer: { obj: Obj; at: Resolved } | null = null;
    for (const { component } of this.read(goAt).m_Component as { component: PPtr }[]) {
      const at = this.resolve(goAt.sf, component);
      if (at && this.classOf(at) === PARTICLE_SYSTEM_RENDERER) renderer = { obj: this.read(at), at };
    }
    // the graphic draws the system itself (it turns the renderer off at run time): the renderer's own switch does not count
    if (!renderer) return null;
    // the built-in quad: a mesh the content set does not hold (Unity's default resources)
    const mesh = renderer.obj.m_Mesh as PPtr | undefined;
    const quadMesh = !!mesh && builtinMeshName(renderer.at.sf, mesh) === "quad";
    const name = String(this.read(goAt).m_Name);
    const system = readParticles(name, ps, renderer.obj, new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]), 0, { quadMesh, modules: true });
    if (typeof system === "string") return null;
    const materials = renderer.obj.m_Materials as unknown[] | undefined;
    const material = this.refOf("materialRef", renderer.at.sf, materials?.[0]).materialRef;
    if (!material) return null;
    // trails draw with the renderer's second material
    const trail = system.trails ? this.refOf("materialRef", renderer.at.sf, materials?.[system.trails.material]).materialRef : undefined;
    return { kind: "Particles", system, scale: num(t._scale, 1), materialRef: material, ...(trail ? { trailMaterialRef: trail } : {}), color: rgba(t.m_Color) };
  }

  /** a label's vertex gradient: its colour gradient preset's (a TMP colour gradient asset) when it names one, else its own */
  private labelGradient(sf: SerializedFile, t: Obj): [Rgba, Rgba, Rgba, Rgba] {
    const preset = this.resolve(sf, t.m_fontColorGradientPreset);
    return vertexGradient(preset ? this.read(preset) : t.m_fontColorGradient);
  }

  /** a font asset's, material's or font's key ("<bundle>:<path id>": Assets.fontAsset / uiMaterial / fontFile) as field `name` */
  private refOf<K extends "fontRef" | "materialRef" | "spriteRef">(name: K, sf: SerializedFile, pptr: unknown): Partial<Record<K, string>> {
    const at = this.resolve(sf, pptr);
    return at ? ({ [name]: `${this.world.bundleOf(at.sf)}:${at.pathId}` } as Record<K, string>) : {};
  }

  private sprite(sf: SerializedFile, pptr: unknown): SpriteRef | null {
    const at = this.resolve(sf, pptr);
    if (!at) return null;
    const s = this.read(at);
    const rect = (s.m_Rect ?? (s.m_RD as Obj | undefined)?.textureRect) as { width: number; height: number };
    const b = s.m_Border as { x: number; y: number; z: number; w: number };
    return { bundle: this.world.bundleOf(at.sf), pathId: at.pathId, w: rect.width, h: rect.height, border: [b.x, b.y, b.z, b.w], ppu: num(s.m_PixelsToUnits, 100), name: String(s.m_Name ?? "") };
  }

  private texture(sf: SerializedFile, pptr: unknown): ImageRef | null {
    const at = this.resolve(sf, pptr);
    return at ? { bundle: this.world.bundleOf(at.sf), pathId: at.pathId } : null;
  }

  /**
   * A component's fields of its own class (not m_*) that point at a Sprite, or at a GameObject or component of another
   * file's prefab, and its Color fields; for a component the drawing does not know (`numbers`), its number fields too
   * (a custom layout group's spacing). A field pointing at a ScriptableObject (e.g. a sprite sheet lookup) is followed
   * into that object's own fields.
   */
  private refs(
    sf: SerializedFile,
    t: Obj,
    numbers = false,
  ): { prefabRefs?: Record<string, string>; spriteRefs?: Record<string, SpriteRef>; materialRefs?: Record<string, string>; colorRefs?: Record<string, Rgba>; numberRefs?: Record<string, number>; idRefs?: Record<string, string>; clipRefs?: Record<string, string> } {
    const refs: Record<string, string> = {};
    const clips: Record<string, string> = {};
    const materials: Record<string, string> = {};
    const sprites: Record<string, SpriteRef> = {};
    const colors: Record<string, Rgba> = {};
    const nums: Record<string, number> = {};
    const ids: Record<string, string> = {};
    const walk = (v: unknown, path: string, depth: number, from: SerializedFile) => {
      if (isPPtr(v)) {
        let at = this.resolve(from, v);
        if (at && this.classOf(at) === SPRITE) {
          sprites[path] = this.sprite(from, v)!;
          return;
        }
        if (!at) return;
        const cls = this.classOf(at);
        if (cls === MATERIAL) {
          materials[path] = `${this.world.bundleOf(at.sf)}:${at.pathId}`;
          return;
        }
        if (cls === ANIMATION_CLIP) {
          clips[path] = String(this.read(at).m_Name ?? "");
          return;
        }
        if (cls === MONO_BEHAVIOUR) {
          const mb = this.read(at);
          if (!isPPtr(mb.m_GameObject) || mb.m_GameObject.pathId === 0n) {
            // a ScriptableObject: its fields, not a prefab
            if (depth < 4) for (const [k, x] of Object.entries(mb)) if (!k.startsWith("m_")) walk(x, `${path}.${k}`, depth + 1, at.sf);
            return;
          }
        }
        // a component (a behaviour, a transform, a canvas group: the views' tweens fade groups) names its GameObject
        if (cls === MONO_BEHAVIOUR || cls === RECT_TRANSFORM || cls === TRANSFORM || cls === CANVAS_GROUP) at = this.resolve(at.sf, this.read(at).m_GameObject);
        if (!at || this.classOf(at) !== GAME_OBJECT) return;
        refs[path] = this.prefabKey(at);
        if (at.sf === sf) this.local.push({ refs, path, go: at });
        else this.pending.push(at);
      } else if (isColor(v)) colors[path] = rgba(v);
      else if (numbers && typeof v === "number" && from === sf) nums[path] = v;
      else if (numbers && typeof v === "bigint" && from === sf) ids[path] = String(v);
      else if (depth < 4 && Array.isArray(v)) v.forEach((x, i) => walk(x, `${path}.${i}`, depth + 1, from));
      else if (depth < 4 && v && typeof v === "object" && !(v instanceof Uint8Array))
        for (const [k, x] of Object.entries(v)) walk(x, `${path}.${k}`, depth + 1, from);
    };
    for (const [k, v] of Object.entries(t)) if (!k.startsWith("m_")) walk(v, k, 0, sf);
    return {
      ...(Object.keys(refs).length ? { prefabRefs: refs } : {}),
      ...(Object.keys(sprites).length ? { spriteRefs: sprites } : {}),
      ...(Object.keys(materials).length ? { materialRefs: materials } : {}),
      ...(Object.keys(colors).length ? { colorRefs: colors } : {}),
      ...(Object.keys(nums).length ? { numberRefs: nums } : {}),
      ...(Object.keys(ids).length ? { idRefs: ids } : {}),
      ...(Object.keys(clips).length ? { clipRefs: clips } : {}),
    };
  }

  /** a component as the tree reads it (also a 3D scene's TMP label: textOf) */
  component(at: Resolved): UiComponent | null {
    const t = this.read(at);
    const sf = at.sf;
    const cls = this.classOf(at);
    const enabled = bool(t.m_Enabled, true);
    if (cls === CANVAS) {
      // render mode 1: screen space, filmed by a camera at its plane distance
      const camera = num(t.m_RenderMode) === 1;
      const out: UiComponent = { kind: "Canvas", type: "Canvas", enabled, sortingOrder: num(t.m_SortingOrder), overrideSorting: bool(t.m_OverrideSorting), ...(camera ? { planeDistance: num(t.m_PlaneDistance, 100) } : {}) };
      if (camera) this.canvasCamera(sf, t, out);
      return out;
    }
    if (cls === CANVAS_GROUP) return { kind: "CanvasGroup", type: "CanvasGroup", enabled, alpha: num(t.m_Alpha, 1), ignoreParentGroups: bool(t.m_IgnoreParentGroups), ...(bool(t.m_BlocksRaycasts, true) ? {} : { blocksRaycasts: false as const }) };
    if (cls === ANIMATOR || cls === ANIMATION) {
      const animation = cls === ANIMATOR ? readUiAnimator(this.world, { ...at, obj: t }) : readUiAnimation(this.world, { sf, obj: t });
      return animation ? { kind: "Animation", type: cls === ANIMATOR ? "Animator" : "Animation", enabled, animation } : null;
    }
    if (cls === FORCE_FIELD) {
      // a particle force field (a fly-up's attractor): its parameters, curves as their constants
      const f = (t.m_Parameters ?? {}) as Obj;
      const c = (v: unknown) => num((v as { scalar?: unknown } | undefined)?.scalar);
      return { kind: "ForceField", type: "ParticleSystemForceField", enabled, shape: num(f.m_Shape), startRange: num(f.m_StartRange), endRange: num(f.m_EndRange), length: num(f.m_Length), gravity: c(f.m_GravityCurve), gravityFocus: num(f.m_GravityFocus), drag: c(f.m_DragCurve) };
    }
    if (cls === BOX_COLLIDER_2D) {
      const size = t.m_Size as { x: number; y: number } | undefined;
      const offset = t.m_Offset as { x: number; y: number } | undefined;
      return { kind: "Collider2D", type: "BoxCollider2D", enabled, size: { x: size?.x ?? 1, y: size?.y ?? 1 }, offset: { x: offset?.x ?? 0, y: offset?.y ?? 0 } };
    }
    if (cls !== MONO_BEHAVIOUR) return null;
    const type = this.world.scriptName(sf, t) ?? "?";
    const base = { type, enabled };
    const c = this.behaviour(sf, t, type, base);
    const entries = localizedFields(t);
    if (entries) this.localized.push({ sf, view: type, entries });
    for (const [field, v] of Object.entries(viewFields(t) ?? {})) {
      const target = this.resolve(sf, v);
      if (target && target.sf === sf) this.fieldTargets.push({ field, at: target });
    }
    for (const f of (viewFields(t)?.[INJECT_FONTS] as unknown[] | undefined) ?? []) {
      const key = this.refOf("fontRef", sf, f).fontRef;
      if (key) this.injectFonts.add(key);
    }
    const from = this.local.length;
    const sounds = soundHooks(this.world, sf, t);
    const sequence = t._sequence !== undefined && VIEW_RUNTIME[type] ? viewSequence(this.world, { sf, pathId: at.pathId, obj: t }, type) : null;
    const subIds = SUB_OBJECT_REFS.has(type) && Array.isArray(t._references) ? (t._references as { Id?: unknown }[]).map((r) => String(r.Id ?? "")) : null;
    // the UI particle graphic's raycast target is always off whatever is serialized (its setter does nothing): a
    // node's particles never cover the button under them
    const out = { ...c, ...this.refs(sf, t, c.kind === "Other"), ...(subIds ? { subObjectIds: subIds } : {}), ...(sounds.length ? { sounds } : {}), ...(bool(t.m_RaycastTarget) && c.kind !== "Particles" ? { raycast: true as const } : {}), ...(bool(t._allowInputOnDisable) ? { tapsWhenOff: true as const } : {}), ...(sequence ? { sequence } : {}) } as UiComponent;
    // a text input field: its text and placeholder labels, as node references
    if (out.kind === "Other" && "m_TextComponent" in t && "m_GlobalFontAsset" in t) this.inputLabels(sf, t, out);
    for (const l of this.local.slice(from)) l.comp = out;
    return out;
  }

  /** A screen space camera canvas's camera, a node of the same prefab: the canvas's node reference "m_Camera" (none: no camera set). */
  private canvasCamera(sf: SerializedFile, t: Obj, c: UiComponent): void {
    const at = this.resolve(sf, t.m_Camera);
    const go = at && this.classOf(at) !== GAME_OBJECT ? this.resolve(at.sf, this.read(at).m_GameObject) : at;
    if (!go || go.sf !== sf || this.classOf(go) !== GAME_OBJECT) return;
    const refs = (c.prefabRefs ??= {});
    refs.m_Camera = this.prefabKey(go);
    this.local.push({ refs, path: "m_Camera", go, comp: c });
  }

  /** A text input field's text and placeholder labels (their GameObjects, same-file references on `c`), its font asset and its character limit. */
  private inputLabels(sf: SerializedFile, t: Obj, c: UiOf<"Other">): void {
    for (const field of ["m_TextComponent", "m_Placeholder"]) {
      const at = this.resolve(sf, t[field]);
      const go = at && this.classOf(at) !== GAME_OBJECT ? this.resolve(at.sf, this.read(at).m_GameObject) : at;
      if (!go || go.sf !== sf || this.classOf(go) !== GAME_OBJECT) continue;
      const refs = (c.prefabRefs ??= {});
      refs[field] = this.prefabKey(go);
      this.local.push({ refs, path: field, go });
    }
    const font = this.refOf("fontRef", sf, t.m_GlobalFontAsset).fontRef;
    if (font) c.inputFontRef = font;
    const limit = num(t.m_CharacterLimit);
    if (limit > 0) c.characterLimit = limit;
  }

  private behaviour(sf: SerializedFile, t: Obj, type: string, base: { type: string; enabled: boolean }): UiComponent {
    if ("_particleSystem" in t && "_scale" in t) {
      const p = this.uiParticles(sf, t);
      if (p) return { ...base, ...p };
    }
    if ("m_Sprite" in t)
      return {
        ...base,
        kind: "Image",
        sprite: this.sprite(sf, t.m_Sprite),
        color: rgba(t.m_Color),
        imageType: num(t.m_Type),
        fillMethod: num(t.m_FillMethod),
        fillAmount: num(t.m_FillAmount, 1),
        fillOrigin: num(t.m_FillOrigin),
        fillClockwise: bool(t.m_FillClockwise, true),
        preserveAspect: bool(t.m_PreserveAspect),
        fillCenter: bool(t.m_FillCenter, true),
        ppuMul: num(t.m_PixelsPerUnitMultiplier, 1) || 1,
        slicedFill: type === "SlicedFilledImage",
        ...this.refOf("materialRef", sf, t.m_Material),
      };
    if ("m_Texture" in t && "m_UVRect" in t) {
      const uv = t.m_UVRect as { x: number; y: number; width: number; height: number };
      const tex = this.resolve(sf, t.m_Texture);
      // a render texture is what a 3D camera draws at run time (a trophy, a shard): no image to load
      const target = tex !== null && this.classOf(tex) === RENDER_TEXTURE;
      const texture = target ? null : this.texture(sf, t.m_Texture);
      return { ...base, kind: "RawImage", texture, ...(target ? { renderTarget: true as const, renderTexture: String(this.read(tex).m_Name ?? "") } : {}), color: rgba(t.m_Color), uvRect: { x: uv.x, y: uv.y, w: uv.width, h: uv.height }, ...this.refOf("materialRef", sf, t.m_Material) };
    }
    if ("m_text" in t) {
      const m = t.m_margin as { x: number; y: number; z: number; w: number };
      return {
        ...base,
        kind: "Text",
        text: String(t.m_text),
        font: this.name(sf, t.m_fontAsset),
        ...this.refOf("fontRef", sf, t.m_fontAsset),
        ...this.refOf("spriteRef", sf, t.m_spriteAsset),
        ...this.faceOf(sf, t.m_fontAsset),
        ...(num(t.m_overflowMode) ? { overflow: num(t.m_overflowMode) } : {}),
        material: this.name(sf, t.m_sharedMaterial),
        ...this.refOf("materialRef", sf, t.m_sharedMaterial),
        ...(bool(t.m_enableVertexGradient) ? { gradient: this.labelGradient(sf, t) } : {}),
        ...(bool(t.m_enableExtraPadding) ? { extraPadding: true as const } : {}),
        size: num(t.m_fontSize),
        autoSize: bool(t.m_enableAutoSizing),
        sizeMin: num(t.m_fontSizeMin),
        sizeMax: num(t.m_fontSizeMax),
        color: rgba(t.m_fontColor),
        ...tmpAlignment(t),
        style: num(t.m_fontStyle),
        spacing: num(t.m_characterSpacing),
        ...(num(t.m_wordSpacing) ? { wordSpacing: num(t.m_wordSpacing) } : {}),
        lineSpacing: num(t.m_lineSpacing),
        wrap: bool(t.m_enableWordWrapping, true),
        margin: [m.x, m.y, m.z, m.w],
      };
    }
    if ("m_Text" in t && "m_FontData" in t) {
      const f = t.m_FontData as Obj;
      const size = num(f.m_FontSize);
      return {
        ...base,
        kind: "Text",
        text: String(t.m_Text),
        font: this.name(sf, f.m_Font),
        ...this.refOf("fontRef", sf, f.m_Font),
        material: null,
        size,
        legacy: true,
        ...(bool(f.m_RichText, true) ? {} : { plainText: true as const }),
        autoSize: bool(f.m_BestFit),
        sizeMin: num(f.m_MinSize, size),
        sizeMax: num(f.m_MaxSize, size),
        color: rgba(t.m_Color),
        ...anchorAlign(num(f.m_Alignment)),
        style: num(f.m_FontStyle) & 3,
        spacing: 0,
        lineSpacing: 0,
        wrap: num(f.m_HorizontalOverflow) === 0,
        margin: [0, 0, 0, 0],
      };
    }
    if ("animationType" in t && "targetType" in t && "endValueV3" in t) return { ...base, kind: "Tween", ...prefabTween(t) };
    if ("_scaleDown" in t && "_overridePressScale" in t) return { ...base, kind: "Squish", ...pressSquish(t) };
    if ("m_Alpha" in t && "m_BlocksRaycasts" in t) return { ...base, kind: "CanvasGroup", alpha: num(t.m_Alpha, 1), ignoreParentGroups: bool(t.m_IgnoreParentGroups) };
    if ("m_ShowMaskGraphic" in t || type === "RectMask2D" || type === "Mask")
    {
      const soft = t.m_Softness as { x: number; y: number } | undefined;
      return { ...base, kind: "Mask", rect2d: !("m_ShowMaskGraphic" in t), showGraphic: bool(t.m_ShowMaskGraphic, true), ...(soft && (soft.x || soft.y) ? { softness: [num(soft.x), num(soft.y)] as [number, number] } : {}) };
    }
    if ("m_ChildAlignment" in t && ("m_CellSize" in t || "_cellSize" in t))
      return {
        ...base,
        kind: "GridLayout",
        padding: padding(t.m_Padding),
        cellSize: v2(field(t, "m_CellSize", "_cellSize")),
        spacing: v2(field(t, "m_Spacing", "_spacing")),
        startCorner: num(field(t, "m_StartCorner", "_startCorner")),
        startAxis: num(field(t, "m_StartAxis", "_startAxis")),
        constraint: num(field(t, "m_Constraint", "_constraint")),
        constraintCount: num(field(t, "m_ConstraintCount", "_constraintCount"), 2),
        childAlignment: num(t.m_ChildAlignment),
        ...(bool(t._cellSizeIsListItemSize) ? { cellIsItemSize: true } : {}),
        ...(bool(t._centerAlignIncompleteAxis) ? { centerIncomplete: true } : {}),
      };
    // a linear group: Unity's own, or a list's own vertical / horizontal group; another custom layout group (its own
    // placement rule) is left to the screen that knows it
    if ("m_ChildAlignment" in t && ("m_ChildControlWidth" in t || /Vertical|Horizontal/.test(type))) {
      // a list's own (wrapped) group places its items at their own size, `_spacing` apart; with its auto-expand flag on,
      // the items span the list across (a vertical list's items take its width)
      const builtIn = "m_ChildControlWidth" in t;
      const vertical = type.includes("Vertical");
      const across = !builtIn && bool(t._autoExpandListItemDimensions);
      return {
        ...base,
        kind: "LinearLayout",
        vertical,
        padding: padding(t.m_Padding),
        spacing: num(field(t, "m_Spacing", "_spacing")),
        childAlignment: num(t.m_ChildAlignment),
        controlW: builtIn ? bool(t.m_ChildControlWidth, true) : across && vertical,
        controlH: builtIn ? bool(t.m_ChildControlHeight, true) : across && !vertical,
        expandW: builtIn ? bool(t.m_ChildForceExpandWidth, true) : across && vertical,
        expandH: builtIn ? bool(t.m_ChildForceExpandHeight, true) : across && !vertical,
        reverse: bool(t.m_ReverseArrangement),
      };
    }
    if ("m_AspectMode" in t && "m_AspectRatio" in t) return { ...base, kind: "Aspect", mode: num(t.m_AspectMode), ratio: num(t.m_AspectRatio, 1) };
    if ("m_HorizontalFit" in t) return { ...base, kind: "Fitter", h: num(t.m_HorizontalFit), v: num(t.m_VerticalFit) };
    if ("m_ReferenceResolution" in t)
      return {
        ...base,
        kind: "Scaler",
        mode: num(t.m_UiScaleMode),
        ref: v2(t.m_ReferenceResolution),
        match: num(t.m_MatchWidthOrHeight),
        screenMatchMode: num(t.m_ScreenMatchMode),
        scaleFactor: num(t.m_ScaleFactor, 1),
        refPpu: num(t.m_ReferencePixelsPerUnit, 100),
      };
    if ("m_IgnoreLayout" in t)
      return {
        ...base,
        kind: "LayoutElement",
        ignore: bool(t.m_IgnoreLayout),
        minW: num(t.m_MinWidth, -1),
        minH: num(t.m_MinHeight, -1),
        prefW: num(t.m_PreferredWidth, -1),
        prefH: num(t.m_PreferredHeight, -1),
        flexW: num(t.m_FlexibleWidth, -1),
        flexH: num(t.m_FlexibleHeight, -1),
      };
    return {
      ...base,
      kind: "Other",
      ...("m_ChildAlignment" in t && "m_Padding" in t ? { padding: padding(t.m_Padding) } : {}),
      // a scroll rect's motion after a drag
      ...("m_Inertia" in t && "m_DecelerationRate" in t && "m_Content" in t
        ? { scroll: { inertia: bool(t.m_Inertia), decelerationRate: num(t.m_DecelerationRate, 0.135), elasticity: num(t.m_Elasticity, 0.1), movementType: num(t.m_MovementType, 1), horizontal: bool(t.m_Horizontal) } }
        : {}),
      // a mesh effect's own material (an animated gradient's)
      ...("_material" in t ? this.refOf("materialRef", sf, t._material) : {}),
    };
  }

  /** The node of a Transform / RectTransform and its children. */
  node(tr: Resolved): UiNode {
    const t = this.read(tr);
    const goAt = this.resolve(tr.sf, t.m_GameObject);
    if (!goAt) throw new Error(`${tr.sf.name}: transform ${tr.pathId} has no GameObject`);
    const go = this.read(goAt);
    const flat = planarRotation(t.m_LocalRotation as Quat);
    const components: UiComponent[] = [];
    for (const { component } of go.m_Component as { component: PPtr }[]) {
      const at = this.resolve(goAt.sf, component);
      if (!at || (at.sf === tr.sf && at.pathId === tr.pathId)) continue;
      const c = this.component(at);
      if (c) {
        components.push(c);
        this.components.set(objKey(at), c);
      }
      const tint = this.classOf(at) === MONO_BEHAVIOUR ? selectableTint(this.read(at)) : null;
      const target = tint ? this.resolve(at.sf, tint.target) : null;
      if (c && tint && target) {
        c.selectable = objKey(at);
        this.tints.push({ target: objKey(target), by: c.selectable, normal: tint.normal, disabled: tint.disabled, interactable: tint.interactable });
      }
      const swap = this.classOf(at) === MONO_BEHAVIOUR ? selectableSwap(this.read(at)) : null;
      const swapped = swap ? this.resolve(at.sf, swap.target) : null;
      if (c && swap && swapped) {
        c.selectable = objKey(at);
        this.swaps.push({ target: objKey(swapped), by: c.selectable, disabled: this.sprite(at.sf, swap.disabled), interactable: swap.interactable });
      }
      const ex = this.classOf(at) === MONO_BEHAVIOUR ? expandedViewport(this.read(at)) : null;
      const vp = ex ? this.resolve(at.sf, ex.viewport) : null;
      if (vp) this.viewports.push(objKey(vp));
      const d = this.classOf(at) === MONO_BEHAVIOUR ? drivenPivot(this.read(at)) : null;
      if (d) {
        const target = d.target ? this.resolve(at.sf, d.target) : tr;
        if (target) this.driven.push([objKey(target), d.pivot]);
      }
    }
    const children: UiNode[] = [];
    for (const ch of t.m_Children as PPtr[]) {
      const at = this.resolve(tr.sf, ch);
      if (at) children.push(this.node(at));
    }
    const rect: RectData | null =
      "m_AnchorMin" in t
        ? { anchorMin: v2(t.m_AnchorMin), anchorMax: v2(t.m_AnchorMax), pivot: v2(t.m_Pivot), anchoredPosition: v2(t.m_AnchoredPosition), sizeDelta: v2(t.m_SizeDelta) }
        : null;
    const node = new UiNode({
      name: String(go.m_Name),
      active: bool(go.m_IsActive, true),
      rect,
      components,
      children,
      localPosition: v2(t.m_LocalPosition),
      localZ: Number((t.m_LocalPosition as { z?: number } | undefined)?.z ?? 0),
      scale: (({ x, y }) => ({ x: x * flat.sx, y: y * flat.sy }))(v2(t.m_LocalScale)),
      rotZ: flat.rotZ,
    });
    this.nodes.set(objKey(tr), node);
    return node;
  }

  private transformOf(goAt: Resolved): Resolved | null {
    for (const { component } of this.read(goAt).m_Component as { component: PPtr }[]) {
      const at = this.resolve(goAt.sf, component);
      if (at && (this.classOf(at) === RECT_TRANSFORM || this.classOf(at) === TRANSFORM)) return at;
    }
    return null;
  }

  /** The node tree of a GameObject (its transform's). */
  prefab(goAt: Resolved): UiNode {
    const tr = this.transformOf(goAt);
    if (!tr) throw new Error(`${goAt.sf.name}: GameObject ${goAt.pathId} has no transform`);
    const root = this.node(tr);
    for (const [key, pivot] of this.driven.splice(0)) {
      const rect = this.nodes.get(key)?.rect;
      if (rect) rect.pivot = pivot;
    }
    for (const key of this.viewports.splice(0)) {
      const rect = this.nodes.get(key)?.rect;
      if (rect) expandViewport(rect);
    }
    this.settleTints();
    this.settleFieldIds();
    this.settleLocalized();
    this.settleLocalRefs();
    return root;
  }

  /** Draws each tinted graphic of the prefab in its button's state colour (a target outside the prefab is left). */
  private settleTints(): void {
    for (const t of this.tints.splice(0)) {
      const c = this.components.get(t.target);
      if (!c || (c.kind !== "Image" && c.kind !== "RawImage" && c.kind !== "Text")) continue;
      c.tint = { base: c.color, normal: t.normal, disabled: t.disabled, by: t.by, on: t.interactable };
      c.color = tinted(c.color, t.interactable ? t.normal : t.disabled);
    }
    for (const t of this.swaps.splice(0)) {
      const c = this.components.get(t.target);
      if (!c || c.kind !== "Image" || !t.disabled) continue;
      c.swap = { normal: c.sprite, disabled: t.disabled, by: t.by, on: t.interactable };
      if (!t.interactable) c.sprite = t.disabled;
    }
  }

  /**
   * Gives each label a view's localized-fields list names its Loc key. An entry without a key, or naming no label of
   * the prefab, is skipped with a warning (the view shows that label's prefab text).
   */
  private settleLocalized(): void {
    for (const { sf, view, entries } of this.localized.splice(0)) {
      for (const [i, e] of entries.entries()) {
        const at = this.resolve(sf, e.Label);
        const c = at ? this.components.get(objKey(at)) : undefined;
        const key = typeof e.LocKey === "string" ? e.LocKey : "";
        if (c?.kind === "Text" && key) c.locKey = key;
        else
          console.warn(
            `${this.world.bundleOf(sf)} (${view}): localized field ${i} ${!key ? "has no Loc key" : c ? `names a ${c.kind}, not a label` : "names no label of the prefab"} (key "${key}")`,
          );
      }
    }
    this.components.clear();
  }

  /**
   * Names each node a view's serialized field points at (the field names a guide step uses to point at it): a field
   * may name the node's GameObject, its transform or any of its components (a canvas group too).
   */
  private settleFieldIds(): void {
    for (const { field, at } of this.fieldTargets.splice(0)) {
      const cls = this.classOf(at);
      // a component of any kind (a behaviour, a transform, a canvas group, …): its GameObject
      const owner = cls === GAME_OBJECT ? null : this.read(at).m_GameObject;
      const go = cls === GAME_OBJECT ? at : isPPtr(owner) ? this.resolve(at.sf, owner) : null;
      const tr = go && this.classOf(go) === GAME_OBJECT ? this.transformOf(go) : null;
      const node = tr ? this.nodes.get(objKey(tr)) : undefined;
      if (node) (node.fieldIds ??= []).push(field);
    }
  }

  /**
   * Same-file GameObject references: one to a node already extracted is no prefab reference but a node reference (the
   * component's `nodeRefs`, the node carrying the same id among its `refIds`); any other is another prefab.
   */
  private settleLocalRefs(): void {
    for (const { refs, path, go, comp } of this.local.splice(0)) {
      const tr = this.transformOf(go);
      const node = tr ? this.nodes.get(objKey(tr)) : undefined;
      if (!node) {
        this.pending.push(go);
        continue;
      }
      delete refs[path];
      if (comp && !Object.keys(refs).length) delete comp.prefabRefs;
      const id = `#${objKey(tr!)}`;
      if (comp) (comp.nodeRefs ??= {})[path] = id;
      if (!node.refIds?.includes(id)) (node.refIds ??= []).push(id);
    }
  }

  /** Extracts the prefabs the extracted nodes referenced, and those they reference in turn. */
  drain(): void {
    for (let at = this.pending.pop(); at; at = this.pending.pop()) {
      const key = this.prefabKey(at);
      if (key in this.prefabs) continue;
      this.prefabs[key] = this.prefab(at);
    }
  }
}

/** a container path's file name without its extension ("assets/…/world.prefab" → "world") */
const prefabName = (path: string) => path.slice(path.lastIndexOf("/") + 1).replace(/\.prefab$/, "");

/**
 * A GameObject in a loaded bundle's container as a UiTree, with every prefab its components reference: the one whose
 * container path names `name` (a bundle holding several, e.g. a campaign's world and its background), else the first.
 */
const v3 = (v: unknown): [number, number, number] => {
  const o = (v ?? {}) as { x?: number; y?: number; z?: number };
  return [num(o.x), num(o.y), num(o.z)];
};

/** The tween engine's component's fields: what the tween animates, its timing and its end value. */
export function prefabTween(t: Record<string, unknown>): PrefabTween {
  const keys = ((t.easeCurve as { m_Curve?: unknown[] } | undefined)?.m_Curve ?? []) as { time: number; value: number; inSlope: number; outSlope: number }[];
  return {
    animation: num(t.animationType),
    targetType: num(t.targetType),
    duration: num(t.duration),
    delay: num(t.delay),
    ease: num(t.easeType),
    curve: keys.flatMap((k) => [num(k.time), num(k.value), Number.isFinite(k.inSlope) ? k.inSlope : 0, Number.isFinite(k.outSlope) ? k.outSlope : 0]),
    loops: num(t.loops, 1),
    loopType: num(t.loopType),
    relative: bool(t.isRelative),
    isFrom: bool(t.isFrom),
    autoPlay: bool(t.autoPlay, true),
    autoKill: bool(t.autoKill, true),
    independentUpdate: bool(t.isIndependentUpdate),
    id: typeof t.id === "string" ? t.id : "",
    endV3: v3(t.endValueV3),
    endFloat: num(t.endValueFloat),
    endColor: rgba(t.endValueColor),
    optionalBool0: bool(t.optionalBool0),
    optionalInt0: num(t.optionalInt0),
    optionalFloat0: num(t.optionalFloat0),
    rotateMode: num(t.optionalRotationMode),
  };
}

/** The press feedback component's fields (the scales it sets when the prefab overrides them; its pivot is set at extraction). */
export function pressSquish(t: Record<string, unknown>): PressSquish {
  return {
    scaleDown: bool(t._scaleDown),
    ...(bool(t._overridePressScale) ? { pressScale: v3(t._overridePressScaleValue) } : {}),
    ...(bool(t._overrideSelectedScale) ? { selectedScale: v3(t._overrideSelectedScaleValue) } : {}),
    ...(bool(t._overrideTransform) ? { overrideTarget: true as const } : {}),
  };
}

/** A TextMeshPro label component (a UI one or a 3D scene's) as a UI tree reads it; null for any other component. */
export function textOf(world: World, at: Resolved): UiOf<"Text"> | null {
  const c = new Extractor(world).component(at);
  return c?.kind === "Text" ? c : null;
}

export function extractPrefab(world: World, bundle: string, name?: string): UiTree {
  for (const sf of world.filesOf(bundle)) {
    for (const obj of sf.objects.values()) {
      if (obj.classId !== ASSET_BUNDLE) continue;
      const container = world.read(sf, obj.pathId).m_Container as [string, { asset: PPtr }][];
      for (const [path, info] of container) {
        if (name !== undefined && prefabName(path) !== name.toLowerCase()) continue;
        const at = world.resolve(sf, info.asset);
        if (!at || at.sf.objects.get(at.pathId)!.classId !== GAME_OBJECT) continue;
        return extractPrefabAt(world, bundle, path, at);
      }
    }
  }
  throw new Error(name === undefined ? `${bundle}: no prefab in the container` : `${bundle}: no prefab "${name}" in the container`);
}

/** The prefab whose root GameObject is `at` (e.g. one the player data's Resources table names), as a node tree. */
export function extractPrefabAt(world: World, bundle: string, path: string, at: Resolved): UiTree {
  const ex = new Extractor(world);
  const root = ex.prefab(at);
  const injectFonts = [...ex.injectFonts];
  ex.drain();
  return { bundle, path, root, prefabs: ex.prefabs, ...(injectFonts.length ? { injectFonts } : {}) };
}
