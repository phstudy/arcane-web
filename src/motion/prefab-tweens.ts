// The tweens a view's prefab sets up on its nodes (the tween engine's component, read as `Tween` components): each
// is made when its node is first shown, as the component makes its tween when its object wakes, and plays on the
// motion clock when it auto-plays (a paused one waits for a screen to play it by id). A tween whose node left the
// view or was hidden is killed, and made again when the node shows again.
import type { PrefabTween, UiNode, UiOf, UiTree } from "../ui/tree";
import { curveEase } from "./ease";
import { type LoopTypeId, type Motion, tween, type Tweener } from "./tween";
import { alpha, anchoredPosition, color, groupAlpha, localPosition, punch, rotation, scale } from "./ui";

/** what the component animates (its animation type) */
const Anim = { Move: 1, LocalMove: 2, Rotate: 3, LocalRotate: 4, Scale: 5, Color: 6, Fade: 7, PunchScale: 11 } as const;
/** which component it animates */
const Target = { CanvasGroup: 2, RectTransform: 5 } as const;

/** The tween a prefab tween component makes on its node (not yet on a clock), or null for an animation this client does
 *  not play (none in the content set: shakes, text, camera and light tweens). */
export function makePrefabTween(node: UiNode, c: PrefabTween): Tweener<UiNode> | null {
  let t: Tweener<UiNode>;
  switch (c.animation) {
    case Anim.Move:
    case Anim.LocalMove:
      t = tween(node, c.animation === Anim.Move && c.targetType !== Target.RectTransform ? localPosition : anchoredPosition, [c.endV3[0], c.endV3[1]], c.duration);
      break;
    case Anim.Rotate:
    case Anim.LocalRotate:
      t = tween(node, rotation, [c.endV3[2]], c.duration);
      // the fast rotation mode takes the short way round to an absolute angle
      t.shortestAngle = c.rotateMode === 0;
      break;
    case Anim.Scale:
      t = tween(node, scale, c.optionalBool0 ? [c.endFloat, c.endFloat] : [c.endV3[0], c.endV3[1]], c.duration);
      break;
    case Anim.Color:
      t = tween(node, color, c.endColor, c.duration);
      break;
    case Anim.Fade:
      t = tween(node, c.targetType === Target.CanvasGroup ? groupAlpha : alpha, [c.endFloat], c.duration);
      break;
    case Anim.PunchScale:
      t = punch(node, scale, [c.endV3[0], c.endV3[1]], c.duration, c.optionalInt0, c.optionalFloat0);
      break;
    default:
      return null;
  }
  t.setDelay(c.delay).setLoops(c.loops, c.loopType as LoopTypeId).setAutoKill(c.autoKill).setTarget(node);
  if (c.id) t.setId(c.id);
  if (c.curve.length && c.ease === 37) t.setCustomEase(curveEase(Float32Array.from(c.curve)));
  else t.setEase(c.ease);
  if (c.isFrom) t.from(c.relative);
  else t.setRelative(c.relative);
  if (!c.autoPlay) t.pause();
  return t;
}

interface Entry {
  tween: Tweener<UiNode>;
  /** the walk that last saw its node shown */
  seen: number;
}

/** A view's prefab tweens, made as their nodes show (`update` once a frame, before drawing). */
export class PrefabTweens {
  private readonly made = new Map<UiOf<"Tween">, Entry>();
  /** components whose tween plays from its start at the next update (made first if it is not yet) */
  private readonly restarts = new Set<UiOf<"Tween">>();
  private walk = 0;

  constructor(
    private readonly motion: Motion,
    private readonly tree: UiTree,
  ) {}

  /** Makes the tweens of nodes shown since the last update; kills those whose node is no longer shown. True while
   *  one of them plays (the view moves). */
  update(): boolean {
    this.playing = false;
    this.visit(this.tree.root, ++this.walk);
    this.made.forEach(this.sweep);
    return this.playing;
  }

  private playing = false;

  /** kills a tween its node was not shown for in this walk (a bound method: no allocation per frame) */
  private readonly sweep = (e: Entry, c: UiOf<"Tween">): void => {
    if (e.seen === this.walk) {
      if (e.tween.isPlaying && !e.tween.killed) this.playing = true;
      return;
    }
    e.tween.kill();
    this.made.delete(c);
  };

  private visit(n: UiNode, walk: number): void {
    if (!n.active) return;
    for (const c of n.components) {
      if (c.kind !== "Tween" || !c.enabled) continue;
      let e = this.made.get(c);
      if (e && !e.tween.killed) e.seen = walk;
      else if (!e) {
        const t = makePrefabTween(n, c);
        if (!t) continue;
        this.motion.add(t, c.independentUpdate ? "unscaled" : "scaled");
        this.made.set(c, (e = { tween: t, seen: walk }));
      } else e.seen = walk; // done and gone (auto-killed): not made again while its node stays shown
      if (this.restarts.delete(c) && !e.tween.killed) {
        e.tween.restart();
        this.playing = true;
      }
    }
    for (const ch of n.children) this.visit(ch, walk);
  }

  /** Plays the tweens of `node`'s own tween components from their start at the next update, as a view restarts a
   *  tween it holds (one that does not play by itself); a component not made yet is made then. */
  restart(node: UiNode): void {
    for (const c of node.components) if (c.kind === "Tween" && c.enabled) this.restarts.add(c);
  }

  /** the tweens made with id `id` (a screen plays a paused one, or restarts one) */
  byId(id: string): Tweener<UiNode>[] {
    return [...this.made.values()].filter((e) => e.tween.id === id).map((e) => e.tween);
  }

  /** kills every tween made (the view left) */
  dispose(): void {
    for (const e of this.made.values()) e.tween.kill();
    this.made.clear();
    this.restarts.clear();
  }
}
