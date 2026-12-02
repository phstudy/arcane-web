// The seeker: the guide's flame (ui_view_seekerview), standing by what a guide message points at. The flame is a 2D
// sprite rig (ui_seeker/seeker, played by its Animator on real time) filmed by the view's own orthographic camera into
// a render texture its Raw Image shows; the view places it by the message's seeker data:
//
// - the point-at proxy takes the target's place and size (no target: the screen's centre), the positioner sits on the
//   proxy at the data's anchor, with its pivot, moved by its offset (canvas units);
// - shown: the image root comes on, scaled from 0.1 to 1 (the view's appear duration, delay and ease, real time), the
//   flame takes the data's animation trigger ("idle" without one) and the appear particles play; the flame shows once
//   its model loaded. Shown again elsewhere while showing: the disappear particles play where it stood, then it
//   appears at the new place;
// - hidden: the image root goes off, the disappear particles play where it stood, and the view goes after the view's
//   hide delay (unless shown again meanwhile).
import * as THREE from "three";
import type { Assets } from "../content/assets";
import type { SeekerPlace } from "../battle/battle-messages";
import { motion, motionNow, realNow, frameStep } from "../motion/clock";
import { scale as scaleChannel } from "../motion/ui";
import type { Sequence, Tweener } from "../motion/tween";
import { buildUnit, type Unit } from "../three/unit";
import { ModelAnimator } from "../three/model-animator";
import { RenderTextures, type FilmedView } from "../three/render-textures";
import { UnityEnv } from "../three/unity-material";
import { showRenderTexture } from "../ui/render-texture";
import type { LaidOut } from "../ui/layout";
import { setActive, type UiNode, type UiTree } from "../ui/tree";
import { placeFrom } from "./battle-hud";

export const SEEKER_VIEW = "ui_view_seekerview";
/** the flame's model */
export const SEEKER_MODEL = "ui_seeker/seeker";
const SEEKER_PREFAB = "seekerview";
/** the flame's trigger when the data names none */
export const SEEKER_DEFAULT_ANIMATION = "idle";
/** the flame's render texture's size (pixels) */
export const SEEKER_TEXTURE_SIZE = 512;
/** the image root's scale an appearance starts from */
export const SEEKER_APPEAR_FROM = 0.1;

const F = "_serializedFields.";
const O = "Overlay Canvas";
export const SEEKER = {
  canvas: O,
  proxy: `${O}/Point At Proxy`,
  positioner: `${O}/Point At Proxy/Seeker Positioner`,
  imageRoot: `${O}/Point At Proxy/Seeker Positioner/Seeker Image Root`,
  image: `${O}/Point At Proxy/Seeker Positioner/Seeker Image Root/Raw Image`,
  appear: `${O}/Point At Proxy/Seeker Positioner/vfx_ui_seeker_apprear_01`,
  disappear: `${O}/vfx_ui_seeker_disappear_01`,
};

/** the view's timing fields */
export interface SeekerTiming {
  hideDelay: number;
  appearDuration: number;
  appearDelay: number;
  appearEase: number;
}

export function seekerTiming(tree: UiTree): SeekerTiming {
  const b = tree.root.components.find((c) => c.numberRefs?.[`${F}DisappearHideDelayS`] !== undefined)?.numberRefs ?? {};
  return { hideDelay: b[`${F}DisappearHideDelayS`] ?? 2, appearDuration: b[`${F}SeekerAppearTweenDurationS`] ?? 0.35, appearDelay: b[`${F}SeekerAppearTweenDelayS`] ?? 0.2, appearEase: b[`${F}SeekerAppearEase`] ?? 15 };
}

/** a seeker's target as the screen draws it: the point (canvas pixels) and its size (canvas units) */
export interface SeekerTarget {
  at: { x: number; y: number };
  size: { w: number; h: number };
}

/** the target as a screen's layout drew `node` (its pivot and size), null: not drawn */
export function seekerTargetOf(laid: readonly (readonly LaidOut[])[], node: UiNode): SeekerTarget | null {
  for (const tree of laid)
    for (const l of tree) {
      if (l.node !== node) continue;
      if (l.alpha <= 0) return null;
      const p = node.rect?.pivot ?? { x: 0.5, y: 0.5 };
      const [a, b, c, d, e, f] = l.matrix;
      const x = p.x * l.size.w;
      const y = (1 - p.y) * l.size.h;
      return { at: { x: a * x + c * y + e, y: b * x + d * y + f }, size: { w: node.rect?.sizeDelta.x ?? l.size.w, h: node.rect?.sizeDelta.y ?? l.size.h } };
    }
  return null;
}

/** Puts the positioner on the proxy by `place`: its anchor (both corners), pivot and offset. */
export function placeSeeker(tree: UiTree, place: Pick<SeekerPlace, "anchor" | "pivot" | "offset">): void {
  const n = tree.root.find(SEEKER.positioner);
  if (n.rect) n.rect = { ...n.rect, anchorMin: { ...place.anchor }, anchorMax: { ...place.anchor }, pivot: { ...place.pivot }, anchoredPosition: { ...place.offset } };
}

/** The proxy takes the target's place (`local`: canvas units from the canvas's centre) and size; none: the centre. */
export function placeProxy(tree: UiTree, local: { x: number; y: number } | null, size: { w: number; h: number } | null): void {
  const n = tree.root.find(SEEKER.proxy);
  if (!n.rect) return;
  n.rect = { ...n.rect, anchorMin: { x: 0.5, y: 0.5 }, anchorMax: { x: 0.5, y: 0.5 }, anchoredPosition: local ?? { x: 0, y: 0 }, ...(size ? { sizeDelta: { x: size.w, y: size.h } } : {}) };
}

/** Plays the particle systems below `node` from now (their node comes on). */
function playParticles(node: UiNode, now: number): void {
  setActive(node, true);
  const walk = (n: UiNode) => {
    for (const c of n.components) if (c.kind === "Particles") Object.assign(c, { playedAt: now, stoppedAt: undefined });
    n.children.forEach(walk);
  };
  walk(node);
}

/** a camera of the engine looks along its +z, three's along its -z */
const HALF_TURN = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);

/** The flame filmed by the view's camera: the model under the camera at its prefab's own place. */
class FlameFilm implements FilmedView {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.OrthographicCamera;
  readonly env = new UnityEnv();
  readonly background = [0, 0, 0, 0] as const;
  private unit: Unit | null = null;
  private anim: ModelAnimator | null = null;
  private last = Number.NaN;
  private trigger = "";

  constructor(size: number, near: number, far: number) {
    this.camera = new THREE.OrthographicCamera(-size, size, size, -size, near, far);
    this.camera.quaternion.copy(HALF_TURN);
    this.camera.updateMatrixWorld();
  }

  setModel(unit: Unit): void {
    this.unit = unit;
    this.anim = new ModelAnimator(unit, SEEKER_DEFAULT_ANIMATION);
    this.scene.add(unit.object3d);
    if (this.trigger) this.anim.setTrigger(this.trigger);
  }

  setTrigger(name: string): void {
    this.trigger = name;
    this.anim?.setTrigger(name);
  }

  step(now: number): void {
    const dt = Number.isNaN(this.last) ? 0 : frameStep(now - this.last);
    this.last = now;
    this.env.deltaTime = Math.max(1e-4, dt);
    this.env.time = now;
    this.anim?.update(dt);
  }

  dispose(): void {
    this.unit?.dispose();
  }
}

/** The seeker over a screen: its view's tree (drawn by the screen over its own) and the flame filmed into it. */
export class Seeker {
  readonly timing: SeekerTiming;
  private readonly film = new FlameFilm(10, 0.3, 25);
  private loaded = false;
  private place: SeekerPlace | null = null;
  /** the view is drawn (it stays a while after the flame went, while the disappear particles play) */
  private visible = false;
  private appear: Tweener<UiNode> | null = null;
  private hiding: Sequence | null = null;
  private disposed = false;

  constructor(
    readonly tree: UiTree,
    assets: Pick<Assets, "unit" | "prefabPart">,
    /** something changed that the screen should draw */
    private readonly changed: () => void,
    /** where the flame is filmed (one texture of the view's render texture size, on real time) */
    private readonly textures = new RenderTextures(realNow, { w: SEEKER_TEXTURE_SIZE, h: SEEKER_TEXTURE_SIZE }, 1),
  ) {
    this.timing = seekerTiming(tree);
    const root = tree.root;
    root.active = false;
    setActive(root.find(SEEKER.imageRoot), false);
    const group = root.find(SEEKER.imageRoot).component("CanvasGroup");
    if (group) group.alpha = 0;
    setActive(root.find(SEEKER.appear), false);
    setActive(root.find(SEEKER.disappear), false);
    void (async () => {
      const [part, data] = await Promise.all([assets.prefabPart(SEEKER_VIEW, SEEKER_PREFAB, "Camera").catch(() => null), assets.unit(SEEKER_MODEL)]);
      if (this.disposed) return;
      const cam = part?.cameras[0];
      if (cam?.orthographicSize != null) {
        const s = cam.orthographicSize;
        Object.assign(this.film.camera, { left: -s, right: s, top: s, bottom: -s, near: cam.near, far: cam.far });
        this.film.camera.updateProjectionMatrix();
      }
      // under the camera, at the prefab's own place (in front of the camera, below its middle)
      this.film.setModel(buildUnit(data, this.film.env));
      this.loaded = true;
      if (group) group.alpha = 1;
      this.changed();
    })().catch((e: unknown) => console.warn("seeker:", e));
    showRenderTexture(root.find(SEEKER.image), this.textures.add(this.film));
  }

  /** whether the screen draws the view now */
  get shown(): boolean {
    return this.visible;
  }

  /** Shows the flame by `place` (its target is placed each frame by `follow`). */
  show(place: SeekerPlace): void {
    const root = this.tree.root;
    const imageRoot = root.find(SEEKER.imageRoot);
    const was = imageRoot.active;
    this.hiding?.kill();
    this.hiding = null;
    this.place = place;
    this.visible = true;
    root.active = true;
    if (was) this.playDisappear();
    setActive(imageRoot, true);
    placeSeeker(this.tree, place);
    // the appearance: from a tenth of its size, the trigger, the appear particles
    imageRoot.scale = { x: SEEKER_APPEAR_FROM, y: SEEKER_APPEAR_FROM };
    this.appear?.kill();
    this.appear = motion.to(imageRoot, scaleChannel, [1, 1], this.timing.appearDuration, "unscaled").setDelay(this.timing.appearDelay).setEase(this.timing.appearEase);
    this.film.setTrigger(place.animation || SEEKER_DEFAULT_ANIMATION);
    playParticles(root.find(SEEKER.appear), motionNow());
    this.changed();
  }

  /** The flame goes: the disappear particles where it stood, the view after the hide delay. */
  hide(): void {
    const imageRoot = this.tree.root.find(SEEKER.imageRoot);
    this.place = null;
    if (!this.visible) return;
    if (!imageRoot.active) return;
    setActive(imageRoot, false);
    this.appear?.kill();
    this.playDisappear();
    this.hiding?.kill();
    this.hiding = motion.sequence("unscaled").appendInterval(this.timing.hideDelay).appendCallback(() => {
      if (imageRoot.active) return;
      this.visible = false;
      this.tree.root.active = false;
      this.changed();
    });
    this.changed();
  }

  /** the disappear particles play where the appear particles are (where the flame stood) */
  private playDisappear(): void {
    const to = this.tree.root.find(SEEKER.disappear);
    const at = this.standing;
    if (at && to.rect) to.rect = { ...to.rect, anchorMin: { x: 0.5, y: 0.5 }, anchorMax: { x: 0.5, y: 0.5 }, anchoredPosition: at };
    playParticles(to, motionNow());
  }

  /** where the flame stands (canvas units from the canvas's centre), as last laid out */
  private standing: { x: number; y: number } | null = null;

  /**
   * Follows the target as the screen drew it this frame (`laid`: the screen's layouts, the seeker's own among them;
   * null: no target, the screen's centre); notes where the flame stands.
   */
  follow(laid: readonly (readonly LaidOut[])[], target: SeekerTarget | null): void {
    if (!this.place) return;
    const canvas = this.tree.root.find(SEEKER.canvas);
    const local = target ? placeFrom(laid)(canvas, target.at) : null;
    placeProxy(this.tree, local, target ? target.size : null);
    const appear = seekerTargetOf(laid, this.tree.root.find(SEEKER.appear));
    if (appear) this.standing = placeFrom(laid)(canvas, appear.at);
  }

  get modelLoaded(): boolean {
    return this.loaded;
  }

  dispose(): void {
    this.disposed = true;
    this.appear?.kill();
    this.hiding?.kill();
    this.film.dispose();
    this.textures.dispose();
  }
}
