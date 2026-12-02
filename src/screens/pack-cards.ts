// A pack opening's cards: copies of the view's card widget, each a tree on the view's 3D stage (under the cards' root)
// with the card's canvas drawn where the stage's camera sees the card. A card shows its back until revealed, then its
// front: the item's icon, name and count (an item), or the shards it grants (a unit's, a spell's or a skin's: the
// model they are for standing on the card, the frame effect of the largest count step the grant reaches, and once
// revealed the bar of the player's shards counting up from those owned before to the next step's need, or MAX); the
// helping hand points at it when the pack waits for a tap. Where a card stands: reset under the cards' root, then turned about the
// arc's centre (the view's world camera plus the view's arc offset: the cards stand on an arc around the camera, a row
// across the screen) by its share of the view's largest turn.
import * as THREE from "three";
import type { Matrix } from "../ui/layout";
import { refNode, setActive, setText, type ImageRef, type UiNode, type UiTree } from "../ui/tree";
import type { StageTree, ViewStage } from "../three/view-stage";
import { motion as appMotion } from "../motion/clock";
import { Ease } from "../motion/ease";
import { type Motion, Tween } from "../motion/tween";
import { tallyValue } from "../motion/hud-tally";
import { abbreviated } from "../ui/number-format";
import { showTexture } from "./bind";
import { emoteFrame, type EmoteClip } from "./battle-emotes";

/** the card widget's fields naming its parts */
const FIELD = {
  uiFront: "_uiFrontRoot",
  worldFront: "_worldFrontRoot",
  uiBack: "_uiBackRoot",
  worldBack: "_worldBackRoot",
  helpingHand: "_helpingHand",
  intro: "_introSequencer",
  reveal: "_revealSequencer",
  button: "_cardButton",
  itemRoot: "_itemRoot",
  itemIcon: "_itemIcon",
  name: "_nameLabel",
  count: "_countLabel",
  model: "_3dRoot",
  shardRoot: "_shardRoot",
  ownedShards: "_ownedShardRoot",
  shardIcon: "_shardIcons.0",
  shardCount: "_shardCount",
  flyTo: "_particleFlyToDestination",
  shardBar: "_shardProgressBar",
  shardFraction: "_shardProgressCountLabel",
  upgrade: "_upgradeIndicator",
} as const;

/** the card's own canvas, below the card's animated object (it moves with the card's clips) */
export const CARD_CANVAS = "PO_Card/translation/Offset Root/Canvas";
/** the view's object the cards hang under */
export const CARDS_ROOT = "World Space/Cards Root";

export type CardParts = { -readonly [K in keyof typeof FIELD]: UiNode | undefined };

export function cardParts(root: UiNode): CardParts {
  return Object.fromEntries(Object.entries(FIELD).map(([k, f]) => [k, refNode(root, root, f)])) as CardParts;
}

/** a card widget's number field (its intro wait per place, its reveal's duration, its shard count's timing) */
export function cardNumber(root: UiNode, field: "_introDelayS" | "_revealDurationS" | "_tallyDurationS" | "_tallyDelayS"): number {
  return root.components.find((c) => c.numberRefs?.[field] !== undefined)?.numberRefs?.[field] ?? 0;
}

/** what a card shows on its front */
export interface CardFace {
  /** "item": icon, name, count; "shards": the shards a unit, spell or skin card grants */
  kind: "item" | "shards";
  name: string;
  icon: ImageRef | undefined;
  count: bigint;
  /** an emote item's prefab ("bundle/asset"): its card plays the emote on the item's icon instead of showing a still */
  emote?: string;
}

/** the card's frame effects: each shown from its least count of the granted item up (the largest such step wins) */
export function rarityEffects(root: UiNode): { least: number; node: UiNode | undefined }[] {
  const nums = root.components.find((c) => c.numberRefs?.["_dropRarityEffects.0.MinItemCount"] !== undefined)?.numberRefs ?? {};
  const out: { least: number; node: UiNode | undefined }[] = [];
  for (let i = 0; nums[`_dropRarityEffects.${i}.MinItemCount`] !== undefined; i++) out.push({ least: nums[`_dropRarityEffects.${i}.MinItemCount`]!, node: refNode(root, root, `_dropRarityEffects.${i}.EffectInstance`) });
  return out;
}

/** the effect a grant of `count` shows: the one with the largest least count not above it */
export function rarityEffectFor(effects: readonly { least: number; node: UiNode | undefined }[], count: number): UiNode | undefined {
  let best: { least: number; node: UiNode | undefined } | undefined;
  for (const e of effects) if (e.least <= count && (!best || best.least < e.least)) best = e;
  return best?.node;
}

/** the player's shards on a shard card's bar: owned before the card, and its next step's need and all it can use */
export interface ShardProgress {
  before: number;
  granted: number;
  goal: number;
  max: number;
}

/** A value counted from one number to another over a while after a wait (the card's shard count and bar). */
class Count extends Tween {
  from = 0;
  to = 0;
  constructor(
    public show: (v: number) => void,
    ease: number,
  ) {
    super();
    this.setEase(ease).setAutoKill(false);
  }
  protected apply(): void {
    this.show(this.easeAt(this.position) * (this.to - this.from) + this.from);
  }
}

export class PackCard {
  readonly parts: CardParts;
  /** its canvas as a tree the 2D layer draws (its place on screen set each frame) */
  readonly canvasTree: UiTree & { toScreen?: Matrix };
  /** its tree on the stage (null until the stage has it) */
  tree: StageTree | null = null;
  /** where the deal put it (the stage's space): its intro moves it there */
  readonly place = new THREE.Vector3();
  /** its turn at the deal (Euler degrees, Unity's) */
  readonly turn = new THREE.Vector3();
  shown = false;
  /** the model standing on its front (a shard card's unit, spell or skin), when loaded */
  model: StageTree | null = null;
  private readonly effects: { least: number; node: UiNode | undefined }[];
  /** whether its shard bar counts once revealed (a shard card not at MAX) */
  private tallies = false;
  private readonly countTween: Count;
  private readonly barTween: Count;
  /** the emote an emote item's card plays on its icon, looping, and how long it has played */
  private emote: { clip: EmoteClip; t: number } | null = null;

  constructor(
    readonly root: UiNode,
    view: UiTree,
    clock: Motion = appMotion,
  ) {
    this.parts = cardParts(root);
    this.canvasTree = { bundle: view.bundle, path: view.path, root: root.find(CARD_CANVAS), prefabs: view.prefabs };
    this.effects = rarityEffects(root);
    // the count shows whole steps toward its end over the card's tally time; the bar fills evenly over the same time
    this.countTween = clock.add(new Count(() => {}, Ease.OutCirc).pause(), "scaled");
    this.barTween = clock.add(new Count((v) => this.setFill(v), Ease.Linear).pause(), "scaled");
  }

  /** where its 3D root is below the card (its model goes under it) */
  get modelPath(): string | null {
    return this.parts.model ? pathOf(this.root, this.parts.model) : null;
  }

  /** No frame effect shows (a new deal). */
  hideRarity(): void {
    for (const e of this.effects) if (e.node) this.switch(e.node, false);
  }

  /** The frame effect of a grant of `count` shows. */
  showRarity(count: number): void {
    const node = rarityEffectFor(this.effects, count);
    if (node) this.switch(node, true);
  }

  private setFill(v: number): void {
    const im = this.parts.shardBar?.component("Image");
    if (im) im.fillAmount = v;
  }

  /**
   * The player's shards as the card is revealed: from `before` owned to `before + granted` of the next step's need
   * (the bar and its "owned/need" count wait for `tally`), the upgrade mark on when the grant reaches the need; `max`
   * (the localized MAX) and a full bar when nothing more can be used.
   */
  setOwned(p: ShardProgress, max: string): void {
    const parts = this.parts;
    this.countTween.pause();
    this.barTween.pause();
    if (p.before >= p.max) {
      this.tallies = false;
      if (parts.shardFraction) setText(parts.shardFraction, max);
      this.setFill(1);
      if (parts.upgrade) setActive(parts.upgrade, false);
      return;
    }
    this.tallies = true;
    const after = p.before + p.granted;
    const label = parts.shardFraction;
    const show = (v: number) => {
      if (label) setText(label, `${abbreviated(v)}/${abbreviated(p.goal)}`);
    };
    show(p.before);
    // the count eases out (whole steps toward the end); the bar fills evenly from what was owned to what is now
    const c = this.countTween;
    c.from = 0;
    c.to = 1;
    c.show = (share) => show(tallyValue(p.before, after, share));
    const fill = p.goal > 0 ? p.before / p.goal : 0;
    this.setFill(fill);
    this.barTween.from = fill;
    this.barTween.to = p.goal > 0 ? after / p.goal : 0;
    if (parts.upgrade) setActive(parts.upgrade, after >= p.goal);
  }

  /** The shard count and bar run (after the card's tally wait, over its tally time), when the card counts. */
  tally(): void {
    if (!this.tallies) return;
    this.tallies = false;
    const delay = cardNumber(this.root, "_tallyDelayS");
    const seconds = cardNumber(this.root, "_tallyDurationS");
    for (const t of [this.countTween, this.barTween]) {
      t.duration = seconds;
      t.delay = delay;
      t.restart();
    }
  }

  /** Its back shows (dealt, not revealed) or its front (revealed), its model root with the front. */
  setFront(front: boolean): void {
    const p = this.parts;
    for (const [n, on] of [
      [p.uiFront, front],
      [p.uiBack, !front],
      [p.worldFront, front],
      [p.worldBack, !front],
      [p.model, front],
    ] as const)
      if (n) this.switch(n, on);
  }

  /** a node of the card switched, on the stage too when it is one of its objects */
  private switch(n: UiNode, on: boolean): void {
    setActive(n, on);
    const t = this.tree;
    if (!t || n.rect) return;
    const path = pathOf(this.root, n);
    const i = path === null ? -1 : t.find(path);
    if (i >= 0) t.node(i).setActive(on);
  }

  setHelpingHand(on: boolean): void {
    if (this.parts.helpingHand) setActive(this.parts.helpingHand, on);
  }

  /** What the card's front shows. */
  bindFace(face: CardFace): void {
    const p = this.parts;
    if (p.ownedShards) setActive(p.ownedShards, true);
    if (face.kind === "item") {
      if (p.shardRoot) setActive(p.shardRoot, false);
      if (p.itemRoot) setActive(p.itemRoot, true);
      this.emote = null;
      if (face.emote) {
        // the emote widget plays on the icon's own image once its clip is here: the icon is not shown
        if (p.itemIcon) setActive(p.itemIcon, true);
        const raw = p.itemIcon?.component("RawImage");
        if (raw) raw.texture = null;
      } else if (p.itemIcon) showTexture(p.itemIcon, face.icon);
      if (p.name) setText(p.name, face.name);
      if (p.count) setText(p.count, String(face.count));
    } else {
      if (p.itemRoot) setActive(p.itemRoot, false);
      if (p.shardRoot) setActive(p.shardRoot, true);
      if (p.shardIcon) showTexture(p.shardIcon, face.icon);
      if (p.shardCount) setText(p.shardCount, String(face.count));
    }
  }

  /** The emote an emote item's card plays (its frames loaded), from its start, looping; null for none. */
  playEmote(clip: EmoteClip | null): void {
    this.emote = clip && clip.frames.length ? { clip, t: 0 } : null;
    this.showEmoteFrame();
  }

  /** `dt` seconds passed (real time): the emote runs on and starts over when its clip ends */
  advance(dt: number): void {
    const e = this.emote;
    if (!e) return;
    e.t += dt;
    if (e.t >= e.clip.duration) e.t = 0;
    this.showEmoteFrame();
  }

  private showEmoteFrame(): void {
    const e = this.emote;
    const raw = this.parts.itemIcon?.component("RawImage");
    if (!e || !raw) return;
    const f = e.clip.frames[emoteFrame(e.clip, e.t)]!;
    if (raw.texture?.pathId !== f.pathId || raw.texture.bundle !== f.bundle) raw.texture = { bundle: f.bundle, pathId: f.pathId };
  }

  /**
   * The card stands under the cards' root reset, then turned `degrees` about the up axis through the arc's centre
   * `pivot` (in the cards' root's space, engine terms; the root is unturned and unscaled).
   */
  deal(pivot: THREE.Vector3, degrees: number): void {
    const t = this.tree;
    if (!t) return;
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), (degrees * Math.PI) / 180);
    t.rootRotation.copy(q);
    t.rootPosition.copy(pivot).sub(pivot.clone().applyQuaternion(q));
    t.rootScale.set(1, 1, 1);
    t.active = true;
    t.place();
    t.clientWorld(0, m).decompose(this.place, tmpQ, tmpS);
    const e = new THREE.Euler().setFromQuaternion(q, "YXZ");
    this.turn.set((e.x * 180) / Math.PI, (e.y * 180) / Math.PI, (e.z * 180) / Math.PI);
    this.shown = true;
  }

  hide(): void {
    this.shown = false;
    this.emote = null;
    this.countTween.pause();
    this.barTween.pause();
    if (this.tree) this.tree.active = false;
    this.canvasTree.toScreen = undefined;
  }

  /**
   * Where the stage's camera sees the card's canvas: its rect space (canvas units, y up, origin at its pivot) mapped to
   * the canvas's pixels by the plane's projection at its origin (an affine map: the card's own depth is small next to
   * its distance).
   */
  updateScreen(stage: ViewStage): void {
    const t = this.tree;
    const at = t ? t.find(CARD_CANVAS) : -1;
    if (!t || at < 0 || !this.shown || !t.rig.poses[at]!.active) {
      this.canvasTree.toScreen = undefined;
      return;
    }
    t.clientWorld(at, m);
    // a canvas point (x, y) in the engine is (−x, y) in the client's mirrored space
    const o = stage.toScreen(v.set(0, 0, 0).applyMatrix4(m), s0);
    const x = stage.toScreen(v.set(-1, 0, 0).applyMatrix4(m), s1);
    const y = stage.toScreen(v.set(0, 1, 0).applyMatrix4(m), s2);
    this.canvasTree.toScreen = [x.x - o.x, x.y - o.y, y.x - o.x, y.y - o.y, o.x, o.y];
  }
}

/**
 * The centre of the cards' arc in the cards' root's space (engine terms, as `PackCard.deal` takes it): the view's world
 * camera's position plus the view's arc offset (`offset` in the client's space), on the view's stage tree.
 */
export function arcPivot(view: StageTree, camera: number, cardsRoot: number, offset: THREE.Vector3): THREE.Vector3 {
  const at = new THREE.Vector3().setFromMatrixPosition(view.rig.worldMatrix(camera, m));
  // a client vector is mirrored on x in the engine
  at.add(v.set(-offset.x, offset.y, offset.z));
  return at.applyMatrix4(view.rig.worldMatrix(cardsRoot, m).invert());
}

/** the localization key of the text a shard card at MAX shows */
export const CARD_MAX_KEY = "ITEM_OWNED_MAX_SHORT";

const m = new THREE.Matrix4();
const v = new THREE.Vector3();
const tmpQ = new THREE.Quaternion();
const tmpS = new THREE.Vector3();
const s0 = new THREE.Vector2();
const s1 = new THREE.Vector2();
const s2 = new THREE.Vector2();

/** a node's path below `root`, null when it is not below it */
function pathOf(root: UiNode, target: UiNode): string | null {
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
