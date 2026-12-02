// A uGUI prefab as plain data: GameObjects with their RectTransforms and the components the drawing and layout need.
// Extracted in the asset worker (src/content/prefab.ts); crosses to the main thread by structured clone (`hydrateTree`).

import type { FontFace } from "./text-layout";
import type { ArenaParticles, ParticleRun } from "../content/particles";
import type { VisualSequence } from "../content/visuals";
import type { UiAnimation } from "../content/ui-animation";

export interface V2 {
  x: number;
  y: number;
}
/** r, g, b, a in 0..1 */
export type Rgba = [number, number, number, number];

export interface RectData {
  anchorMin: V2;
  anchorMax: V2;
  pivot: V2;
  anchoredPosition: V2;
  sizeDelta: V2;
}

/** A Sprite or a Texture2D, as `Assets.image(bundle, pathId)` fetches it. */
export interface ImageRef {
  bundle: string;
  pathId: bigint;
}
export interface SpriteRef extends ImageRef {
  /** size in pixels */
  w: number;
  h: number;
  /** 9-slice border in pixels: left, bottom, right, top */
  border: [number, number, number, number];
  /** pixels per unit */
  ppu: number;
  /** the Sprite's name (a sprite sheet lookup finds its sprites by name) */
  name?: string;
}
export interface Padding {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

interface Base {
  /** class name: the script's for a MonoBehaviour */
  type: string;
  enabled: boolean;
  /** custom components: their fields that point at another prefab (field path → key in `UiTree.prefabs`) */
  prefabRefs?: Record<string, string>;
  /** custom components: their fields that point at a node of the same view (field path → the id that node carries
   *  among its `refIds`; find it with refNode) */
  nodeRefs?: Record<string, string>;
  /** custom components: their fields that point at a Sprite (field path → the sprite), e.g. a widget's filled star */
  spriteRefs?: Record<string, SpriteRef>;
  /** a view sequencer: its sequence (screens/view-sequencer.ts plays it) */
  sequence?: VisualSequence;
  /** a sub-object reference component: the id of each of its references, in order (reference i's object is its
   *  `nodeRefs` "_references.<i>.Object"); a sequence names an object's part by such an id */
  subObjectIds?: string[];
  /** custom components: their fields that point at a Material (field path → its key, for Assets.uiMaterial), e.g. a
   *  flying text's material per text type */
  materialRefs?: Record<string, string>;
  /** custom components: their Color fields (field path → the colour), e.g. a gear slot state's colours */
  colorRefs?: Record<string, Rgba>;
  /** components the drawing does not know: their number fields (field path → value), e.g. a custom list's spacing */
  numberRefs?: Record<string, number>;
  /** components the drawing does not know: their 64-bit integer fields as decimal text (field path → value), e.g. a
   *  widget's definition id */
  idRefs?: Record<string, string>;
  /** its fields naming an animation clip: the clip's name (field path → name), the name a legacy Animation plays it by */
  clipRefs?: Record<string, string>;
  /**
   * a graphic a button (any Selectable with a colour tint) tints: its own colour (`base`) and the button's normal and
   * disabled colours (multiplier applied); `color` holds base × the state's colour (see selectableTint, src/content/prefab.ts)
   */
  tint?: {
    base: Rgba;
    normal: Rgba;
    disabled: Rgba;
    /** the control whose tint this is (its `selectable` id) */
    by: string;
    /** the state `color` is drawn in: interactable (normal) or not (disabled) */
    on: boolean;
  };
  /**
   * an Image a button with a sprite swap swaps (uGUI transition 2): its own sprite (`normal`) and the button's disabled
   * sprite, shown while the button is not interactable (`on` false); its colour is not tinted
   */
  swap?: { normal: SpriteRef | null; disabled: SpriteRef; by: string; on: boolean };
  /** a control with a colour tint or a sprite swap (a Selectable): the id its target graphic's `tint.by` / `swap.by` names */
  selectable?: string;
  /**
   * a button that still takes taps while it is drawn non-interactable (its click runs, sound and all; the screen's
   * handler says why it refuses)
   */
  tapsWhenOff?: true;
  /** the sounds its events play (a button's click, an object's enable / disable / start), in the prefab's order */
  sounds?: SoundHook[];
  /** a graphic that takes the pointer (its raycast target is on): what a press lands on (ui/hit.ts raycast) */
  raycast?: true;
  /**
   * a graphic's material property values set at run time (what the game's scripts and animations set on its material:
   * a float, or a colour / vector), over its material's own. Replace the object to change them: the drawing keeps the
   * material it made for this object.
   */
  materialProps?: Readonly<Record<string, number | Rgba>>;
}

/**
 * The event of a sound a component's own code plays when it is clicked (a list item's click sound): the click of the
 * control its `button` field names, or a tap on its own object when it names none.
 */
export const CODE_CLICK = "click";

/** A sound an event of a component plays: a persistent call of the view's sound methods with a clip group. */
export interface SoundHook {
  /** the event field, e.g. "m_OnClick", "_enabledEvent"; CODE_CLICK: the component's code plays it on a click */
  event: string;
  /** CODE_CLICK only: the component's field naming the button whose click plays it (its `nodeRefs` key) */
  button?: string;
  /** play the group as a sound, stop it, or play it as the music */
  call: "PlayAudio" | "StopAudio" | "PlayMusic";
  /** the clip group's key (Assets.audioGroup) */
  group: string;
}

/** a colour times another, each channel at most 1 (as the UI shader draws it) */
export const tinted = (c: Rgba, by: Rgba): Rgba => [Math.min(1, c[0] * by[0]), Math.min(1, c[1] * by[1]), Math.min(1, c[2] * by[2]), Math.min(1, c[3] * by[3])];

export type UiComponent = Base &
  (
    | {
        kind: "Canvas";
        sortingOrder: number;
        overrideSorting: boolean;
        /** a screen space camera canvas: how far in front of its camera its plane stands (world units) */
        planeDistance?: number;
      }
    | {
        kind: "Image";
        sprite: SpriteRef | null;
        color: Rgba;
        /** 0 simple, 1 sliced, 2 tiled, 3 filled */
        imageType: number;
        /** 0 horizontal, 1 vertical, 2 radial 90, 3 radial 180, 4 radial 360 */
        fillMethod: number;
        fillAmount: number;
        fillOrigin: number;
        fillClockwise: boolean;
        preserveAspect: boolean;
        fillCenter: boolean;
        ppuMul: number;
        /** filled, but drawn 9-sliced (a custom image class) */
        slicedFill: boolean;
        /** its material's key (Assets.uiMaterial); none: the canvas's default material */
        materialRef?: string;
      }
    | {
        kind: "RawImage";
        texture: ImageRef | null;
        /** its texture is a render texture (a 3D camera's target at run time): there is no image to load, it draws nothing */
        renderTarget?: true;
        /** that render texture's name (a scene's camera filming into the same texture names it alike) */
        renderTexture?: string;
        color: Rgba;
        uvRect: { x: number; y: number; w: number; h: number };
        /** its material's key (Assets.uiMaterial); none: the canvas's default material */
        materialRef?: string;
      }
    | {
        kind: "Text";
        text: string;
        /**
         * the Loc key the view's localized-fields list gives this label: the view shows the key's text from the moment
         * it initializes (`localizeView`); the prefab's own text is an editor placeholder
         */
        locKey?: string;
        /** font asset name, e.g. "Titillium-Black SDF" */
        font: string | null;
        material: string | null;
        /** the font asset's key (a legacy text's: its font's), for Assets.fontAsset / fontFile */
        fontRef?: string;
        /** the label's own sprite asset's key (its <sprite> tags draw from it), for Assets.spriteAsset */
        spriteRef?: string;
        /** the material's key, for Assets.uiMaterial */
        materialRef?: string;
        /** a vertex colour gradient over each character: top left, top right, bottom left, bottom right */
        gradient?: [Rgba, Rgba, Rgba, Rgba];
        /** TMP's extra padding: the characters' quads reach the whole gradient */
        extraPadding?: true;
        size: number;
        autoSize: boolean;
        sizeMin: number;
        sizeMax: number;
        /** a legacy uGUI text (best fit), not a TextMeshPro label: its preferred size is at its own size; it reads uGUI's rich text */
        legacy?: true;
        /** a legacy text with rich text off: its tags are text */
        plainText?: true;
        color: Rgba;
        /** TMP: 1 left, 2 center, 4 right, 8 justified */
        halign: number;
        /** TMP: 256 top, 512 middle, 1024 bottom */
        valign: number;
        /** TMP bits: 1 bold, 2 italic, 4 underline, 8 lower case, 16 upper case, 32 small caps */
        style: number;
        /** extra space between characters, in 1/100 em */
        spacing: number;
        /** extra space on each space character, in 1/100 em, when not 0 */
        wordSpacing?: number;
        lineSpacing: number;
        wrap: boolean;
        /** left, top, right, bottom */
        margin: [number, number, number, number];
        /** the font asset's face metrics in ems (none: a label without a TMP font asset) */
        face?: FontFace;
        /** TMP overflow mode (0 overflow, 1 ellipsis, 2 masking, 3 truncate, …), when not 0 */
        overflow?: number;
      }
    | {
        /** a particle system drawn on the canvas (a UI particle graphic): see ui/ui-particles.ts */
        kind: "Particles";
        system: ArenaParticles;
        /** canvas units per particle unit */
        scale: number;
        /** its renderer's material's key (Assets.uiMaterial) */
        materialRef: string;
        /** its renderer's trail material's key (a system with trails) */
        trailMaterialRef?: string;
        /** the graphic's colour */
        color: Rgba;
        /** when a sequence last played it (motion clock seconds): its system starts over then */
        playedAt?: number;
        /** when a sequence stopped it (motion clock seconds): no particle is born from then, those alive live out */
        stoppedAt?: number;
        /** what its script set up for this play (a fly-up's bursts, force field and trigger: screens/particle-flyup.ts) */
        run?: ParticleRun;
        /** the texture its script put on its material for this play (a fly-up's item icon), over the material's own */
        texture?: ImageRef;
      }
    | {
        kind: "ForceField";
        /** 0 sphere, 1 hemisphere, 2 cylinder, 3 box */
        shape: number;
        startRange: number;
        endRange: number;
        length: number;
        gravity: number;
        gravityFocus: number;
        drag: number;
      }
    | { kind: "Collider2D"; /** a box's size and offset (its object's units) */ size: V2; offset: V2 }
    | { kind: "Animation"; /** an Animator's controller and clips, or a legacy Animation's (motion/ui-animator.ts runs it) */ animation: UiAnimation }
    | { kind: "CanvasGroup"; alpha: number; ignoreParentGroups: boolean; /** false: the graphics below it take no pointer */ blocksRaycasts?: false }
    | { kind: "Mask"; rect2d: boolean; showGraphic: boolean; /** a RectMask2D's soft edge in canvas units (x, y), when not 0 */ softness?: [number, number] }
    | {
        kind: "LinearLayout";
        vertical: boolean;
        padding: Padding;
        spacing: number;
        /** 0..8: upper/middle/lower × left/center/right */
        childAlignment: number;
        controlW: boolean;
        controlH: boolean;
        expandW: boolean;
        expandH: boolean;
        reverse: boolean;
      }
    | {
        kind: "GridLayout";
        padding: Padding;
        cellSize: V2;
        spacing: V2;
        /** 0 upper left, 1 upper right, 2 lower left, 3 lower right */
        startCorner: number;
        /** 0 horizontal, 1 vertical */
        startAxis: number;
        /** 0 flexible, 1 fixed column count, 2 fixed row count */
        constraint: number;
        constraintCount: number;
        childAlignment: number;
        /** a list's own grid whose cells take its list item's size (the item's rect), not `cellSize` */
        cellIsItemSize?: boolean;
        /** a list's own wrapped grid: an incomplete row is centred on its own items, not aligned as a full row */
        centerIncomplete?: boolean;
      }
    /** AspectRatioFitter: mode 0 none, 1 width controls height, 2 height controls width, 3 fit in parent, 4 envelope parent */
    | { kind: "Aspect"; mode: number; ratio: number }
    /** ContentSizeFitter: 0 unconstrained, 1 min size, 2 preferred size */
    | { kind: "Fitter"; h: number; v: number }
    /** sizes below 0 are unset */
    | { kind: "LayoutElement"; ignore: boolean; minW: number; minH: number; prefW: number; prefH: number; flexW: number; flexH: number }
    /** CanvasScaler: mode 0 constant pixel size, 1 scale with screen size; screenMatchMode 0 match, 1 expand, 2 shrink */
    | { kind: "Scaler"; mode: number; ref: V2; match: number; screenMatchMode: number; scaleFactor: number; refPpu: number }
    | ({ kind: "Tween" } & PrefabTween)
    | ({ kind: "Squish" } & PressSquish)
    /** another component; a layout group of a custom class keeps its padding (its own rule lays the children out) */
    | {
        kind: "Other";
        padding?: Padding;
        /** a scroll rect's motion after a drag (ui/scroll-inertia.ts) */
        scroll?: ScrollMotion;
        /** a text input field: its own font asset's key (its text and placeholder labels are its `nodeRefs` "m_TextComponent", "m_Placeholder") */
        inputFontRef?: string;
        /** a text input field: the most characters it takes, as the prefab sets it (none: no limit) */
        characterLimit?: number;
        /** a mesh effect's own material (Assets.uiMaterial key), e.g. an animated gradient's */
        materialRef?: string;
      }
  );
/** How a scroll rect moves its content after a drag: on with `inertia`, its speed kept at `decelerationRate` per
 *  second; `movementType` 0 unrestricted, 1 elastic, 2 clamped; `elasticity` the elastic spring's time. `horizontal`:
 *  it scrolls sideways (a pooled list's scroll axis: ui/layout.ts sizes its content along it). */
export interface ScrollMotion {
  inertia: boolean;
  decelerationRate: number;
  elasticity: number;
  movementType: number;
  horizontal: boolean;
}

/**
 * A tween set up on a node in the prefab (the tween engine's component): what it animates (`animation`: 1 move,
 * 2 local move, 3 rotate, 4 local rotate, 5 scale, 6 colour, 7 fade, 11 punch scale, …) on which of the node's
 * components (`targetType`: 2 canvas group, 3 image, 5 rect transform, 11 transform, …) and how. Played by
 * src/motion/prefab-tweens.ts.
 */
export interface PrefabTween {
  animation: number;
  targetType: number;
  duration: number;
  delay: number;
  /** the ease id (src/motion/ease.ts); 37 plays `curve` */
  ease: number;
  /** keys of (time, value, in slope, out slope) */
  curve: number[];
  loops: number;
  loopType: number;
  relative: boolean;
  isFrom: boolean;
  autoPlay: boolean;
  autoKill: boolean;
  /** it runs on real time, whatever the game's time scale (the component's time-scale independent update) */
  independentUpdate: boolean;
  id: string;
  endV3: [number, number, number];
  endFloat: number;
  endColor: Rgba;
  /** the component's option fields: a uniform scale (bool 0), a punch's vibrato (int 0) and elasticity (float 0), the rotation mode */
  optionalBool0: boolean;
  optionalInt0: number;
  optionalFloat0: number;
  rotateMode: number;
}

/** A node's press feedback (scales it while pressed or selected): played by src/motion/squish.ts. */
export interface PressSquish {
  scaleDown: boolean;
  /** the press scale, when the prefab sets its own */
  pressScale?: [number, number, number];
  /** the selected scale, when the prefab sets its own */
  selectedScale?: [number, number, number];
  /** it scales another node (its `nodeRefs` "_overrideTransformValue") */
  overrideTarget?: true;
}

export type UiKind = UiComponent["kind"];
export type UiOf<K extends UiKind> = Extract<UiComponent, { kind: K }>;
export type UiText = UiOf<"Text">;

export interface UiNodeInit {
  name: string;
  active: boolean;
  /** null for a plain Transform */
  rect: RectData | null;
  components: UiComponent[];
  children: UiNode[];
  localPosition?: V2;
  /** its local position's z (toward the camera's back: a part of a canvas a camera films nearer or farther than the
   *  canvas's plane, layout.ts CanvasDepth) */
  localZ?: number;
  scale?: V2;
  /** rotation about z, degrees counter-clockwise */
  rotZ?: number;
  /** the names of the view's serialized fields that point at this node (a guide step points at a node by them) */
  fieldIds?: string[];
  /** the ids component fields of the same view point at this node by (`nodeRefs`) */
  refIds?: string[];
}

/**
 * The node at `segs` below `node`. A node's own name may hold "/" (prefabs name nodes like "Player/Club"): the longest
 * name that matches comes first, a shorter one when the rest of the path is not under it.
 */
function findIn(node: UiNode, segs: readonly string[]): UiNode | undefined {
  if (!segs.length) return node;
  for (let k = segs.length; k >= 1; k--) {
    const name = k === 1 ? segs[0]! : segs.slice(0, k).join("/");
    for (const c of node.children) {
      if (c.name !== name) continue;
      const hit = findIn(c, segs.slice(k));
      if (hit) return hit;
    }
  }
  return undefined;
}

/** each node's parent, as last linked (kept outside the node so a clone or a copy to the worker does not carry it) */
const parents = new WeakMap<UiNode, UiNode>();

/**
 * Links `n`'s children to it (and theirs, all the way down). The layout links every node it places on each draw, so a
 * screen that swaps a node's children (list items built per entry) is linked again before anything is tapped.
 */
export function linkChildren(n: UiNode, deep = true): void {
  for (const c of n.children) {
    parents.set(c, n);
    if (deep) linkChildren(c);
  }
}

export class UiNode {
  name: string;
  active: boolean;
  rect: RectData | null;
  components: UiComponent[];
  children: UiNode[];
  localPosition: V2;
  localZ: number;
  scale: V2;
  rotZ: number;
  fieldIds?: string[];
  refIds?: string[];

  constructor(init: UiNodeInit) {
    this.name = init.name;
    this.active = init.active;
    this.rect = init.rect;
    this.components = init.components;
    this.children = init.children;
    this.localPosition = init.localPosition ?? { x: 0, y: 0 };
    this.localZ = init.localZ ?? 0;
    this.scale = init.scale ?? { x: 1, y: 1 };
    this.rotZ = init.rotZ ?? 0;
    if (init.fieldIds) this.fieldIds = init.fieldIds;
    if (init.refIds) this.refIds = init.refIds;
    linkChildren(this, false);
  }

  /** the node this one was last linked under (see linkChildren): null for a root, or a node not linked yet */
  get parent(): UiNode | null {
    return parents.get(this) ?? null;
  }

  /** A descendant by child names separated by "/", e.g. "Header/Title"; throws when the prefab has no such node. */
  find(path: string): UiNode {
    const segs = path.split("/");
    const found = findIn(this, segs);
    if (found) return found;
    // the deepest part that exists, for the message
    let at: UiNode = this;
    const seen: string[] = [];
    for (const name of segs) {
      const next = at.children.find((c) => c.name === name);
      if (!next) break;
      seen.push(name);
      at = next;
    }
    throw new Error(`${this.name}: no child "${segs[seen.length]}" under ${seen.length ? seen.join("/") : this.name}`);
  }

  /** The first enabled component of a kind. */
  component<K extends UiKind>(kind: K): UiOf<K> | undefined {
    return this.components.find((c): c is UiOf<K> => c.kind === kind && c.enabled);
  }

  /** A deep copy (e.g. one list item per entry from a referenced prefab). */
  clone(): UiNode {
    return hydrateNode(structuredClone(this));
  }
}

function textComponent(node: UiNode): UiText {
  const t = node.component("Text");
  if (!t) throw new Error(`${node.name} has no text`);
  return t;
}
export const textOf = (node: UiNode): string => textComponent(node).text;
export function setText(node: UiNode, s: string): void {
  textComponent(node).text = s;
}
export function setActive(node: UiNode, active: boolean): void {
  node.active = active;
}

export interface UiTree {
  bundle: string;
  /** the prefab's path in the bundle's container */
  path: string;
  root: UiNode;
  /** prefabs that components reference (list items etc.), by "<bundle>:<GameObject pathId>" */
  prefabs: Record<string, UiNode>;
  /** the font assets (keys) whose labels the view switches to the language's primary font (ui/font-mapping.ts) */
  injectFonts?: string[];
}

function hydrateNode(n: UiNode): UiNode {
  Object.setPrototypeOf(n, UiNode.prototype);
  for (const c of n.children) hydrateNode(c);
  linkChildren(n, false);
  return n;
}
/**
 * Puts a view's "Overlay Canvas" after its other root children: a screen-space overlay canvas draws over what the view's
 * camera films (the backdrop under "World") whatever their order in the prefab, as the engine draws them. Every view
 * gets it as it loads (Assets.prefab).
 */
export function overlayOnTop(root: UiNode, overlay = "Overlay Canvas"): void {
  if (!root.children.some((c) => c.name === overlay)) return;
  root.children = [...root.children.filter((c) => c.name !== overlay), ...root.children.filter((c) => c.name === overlay)];
}

/** Restores the UiNode methods of a tree that crossed a structured clone. */
export function hydrateTree(tree: UiTree): UiTree {
  hydrateNode(tree.root);
  for (const p of Object.values(tree.prefabs)) hydrateNode(p);
  return tree;
}

export const imageKey = (ref: ImageRef): string => `${ref.bundle}:${ref.pathId}`;

/** Every Sprite and Texture2D the tree and its referenced prefabs draw, once each. */
export function imageRefs(tree: UiTree): ImageRef[] {
  const out = new Map<string, ImageRef>();
  const walk = (n: UiNode) => {
    for (const c of n.components) {
      const ref = c.kind === "Image" ? c.sprite : c.kind === "RawImage" ? c.texture : c.kind === "Particles" ? (c.texture ?? null) : null;
      for (const r of [ref, ...Object.values(c.spriteRefs ?? {})]) if (r) out.set(imageKey(r), { bundle: r.bundle, pathId: r.pathId });
    }
    n.children.forEach(walk);
  };
  walk(tree.root);
  Object.values(tree.prefabs).forEach(walk);
  return [...out.values()];
}

/** The materials (Assets.uiMaterial keys) of a tree's images and particle graphics (its referenced prefabs' too); labels' load with their fonts. */
export function materialRefs(tree: UiTree): Set<string> {
  const out = new Set<string>();
  const walk = (n: UiNode) => {
    for (const c of n.components) {
      if ((c.kind === "Image" || c.kind === "RawImage" || c.kind === "Particles") && c.materialRef) out.add(c.materialRef);
      if (c.kind === "Particles" && c.trailMaterialRef) out.add(c.trailMaterialRef);
    }
    n.children.forEach(walk);
  };
  walk(tree.root);
  Object.values(tree.prefabs).forEach(walk);
  return out;
}

/** a node's path below `root` ("A/B"; "" for the root itself), or null when it is not below it */
export function pathBelow(root: UiNode, target: UiNode): string | null {
  const walk = (n: UiNode, path: string): string | null => {
    if (n === target) return path;
    for (const c of n.children) {
      const hit = walk(c, path ? `${path}/${c.name}` : c.name);
      if (hit !== null) return hit;
    }
    return null;
  };
  return walk(root, "");
}

/** The node of `root`'s tree a field of its view names (the node's `fieldIds`), if any. */
export function fieldNode(root: UiNode, field: string): UiNode | undefined {
  if (root.fieldIds?.includes(field)) return root;
  for (const c of root.children) {
    const hit = fieldNode(c, field);
    if (hit) return hit;
  }
  return undefined;
}

/** The node of `root`'s tree a component of `node` points at by `field` (its nodeRefs), if any. */
export function refNode(root: UiNode, node: UiNode, field: string): UiNode | undefined {
  const id = node.components.find((c) => c.nodeRefs?.[field])?.nodeRefs?.[field];
  if (!id) return undefined;
  const walk = (n: UiNode): UiNode | undefined => (n.refIds?.includes(id) ? n : n.children.map(walk).find(Boolean));
  return walk(root);
}
