// A view's animation components run on its nodes (content/ui-animation.ts reads them): an Animator through the same
// state machine as the units' (battle/animator.ts: triggers, states, crossfades, layers), a legacy Animation playing
// its clip once (or looping, by its wrap mode). Each frame the clips the animator poses are sampled and their values
// blended by weight onto the nodes: scale, local position (a rect node moves its anchored position by as much as the
// clip moves its local position from the prefab's), turn about z, active flag, anchored position, size, a graphic's
// colour and a canvas group's alpha. A flag takes the value of the clip weighing most.
//
// Animators step on the app's motion clock (ViewCanvas updates them with its frame's seconds), only while their node
// is active in the tree. Each time the node comes on, an Animation that plays automatically starts its clip again and
// an Animator starts over from its controller's default state (unless it keeps its state while off). Unity's docs:
// Animation.playAutomatically "Should the default animation clip (the Animation.clip property) automatically start
// playing on startup?" and the manual's Animation component "Play Automatically: Enable this option to play animation
// automatically when the game starts" (scripting reference and manual, Animation); Animator.keepAnimatorStateOnDisable
// "Set to false to clear the current state of the Animator controller. The default value is false." (scripting
// reference, Animator). The docs do not say in so many words that an Animation's startup comes again with each
// enable; it is taken to (as the 3D stages play them, three/view-stage.ts).
import { Animator } from "../battle/animator";
import type { UiAnimation, UiAnimProp, UiClip } from "../content/ui-animation";
import { sampleTrack, STAGE_ONLY } from "./clip-track";
import { setActive, type UiComponent, type UiNode } from "../ui/tree";

interface Bound {
  node: UiNode;
  prop: UiAnimProp;
  /** the prefab's value, which a local position track moves the anchored position from */
  base: number;
  /** the anchored position the prefab had (for local position tracks) */
  baseAnchored: number;
  sum: number;
  weight: number;
  flagWeight: number;
  flag: number;
  /** the value last written (NaN: none yet) */
  last: number;
}

const graphicOf = (n: UiNode): UiComponent | undefined => n.components.find((c) => c.kind === "Image" || c.kind === "RawImage" || c.kind === "Text");

function read(n: UiNode, prop: UiAnimProp): number {
  const r = n.rect;
  switch (prop) {
    case "scale.x":
      return n.scale.x;
    case "scale.y":
      return n.scale.y;
    case "position.x":
      return n.localPosition.x;
    case "position.y":
      return n.localPosition.y;
    case "rotation":
      return n.rotZ ?? 0;
    case "active":
      return n.active ? 1 : 0;
    case "anchoredPosition.x":
      return r?.anchoredPosition.x ?? 0;
    case "anchoredPosition.y":
      return r?.anchoredPosition.y ?? 0;
    case "sizeDelta.x":
      return r?.sizeDelta.x ?? 0;
    case "sizeDelta.y":
      return r?.sizeDelta.y ?? 0;
    case "alpha": {
      const g = n.component("CanvasGroup");
      return g ? g.alpha : 1;
    }
    default: {
      const c = graphicOf(n) as { color?: number[] } | undefined;
      return c?.color?.["rgba".indexOf(prop.slice(-1))] ?? 1;
    }
  }
}

function write(b: Bound, v: number): void {
  const n = b.node;
  const r = n.rect;
  switch (b.prop) {
    case "scale.x":
      n.scale.x = v;
      return;
    case "scale.y":
      n.scale.y = v;
      return;
    case "position.x":
    case "position.y": {
      const axis = b.prop === "position.x" ? "x" : "y";
      if (r) r.anchoredPosition = { ...r.anchoredPosition, [axis]: b.baseAnchored + (v - b.base) };
      else n.localPosition = { ...n.localPosition, [axis]: v };
      return;
    }
    case "rotation":
      n.rotZ = v;
      return;
    case "active":
      setActive(n, v > 0.5);
      return;
    case "anchoredPosition.x":
      if (r) r.anchoredPosition = { ...r.anchoredPosition, x: v };
      return;
    case "anchoredPosition.y":
      if (r) r.anchoredPosition = { ...r.anchoredPosition, y: v };
      return;
    case "sizeDelta.x":
      if (r) r.sizeDelta = { ...r.sizeDelta, x: v };
      return;
    case "sizeDelta.y":
      if (r) r.sizeDelta = { ...r.sizeDelta, y: v };
      return;
    case "alpha": {
      const g = n.component("CanvasGroup");
      if (g) g.alpha = v;
      return;
    }
    default: {
      const c = graphicOf(n) as { color?: number[] } | undefined;
      if (c?.color) c.color[("rgba" as string).indexOf(b.prop.slice(-1))] = v;
    }
  }
}

function findOrNull(node: UiNode, path: string): UiNode | null {
  try {
    return node.find(path);
  } catch {
    return null;
  }
}

export class UiAnimator {
  private readonly bound = new Map<string, Bound>();
  /** per clip, per track: its binding */
  private readonly targets: (Bound | null)[][];
  private readonly animator: Animator | null;
  /** a legacy Animation's clip playing and its time; null: not playing */
  private playing: { clip: number; time: number } | null = null;
  /** its node was active in the tree when last stepped */
  private on: boolean;

  constructor(
    /** the node holding the animation component */
    readonly node: UiNode,
    private readonly data: UiAnimation,
    /** the nodes above it, up to the view's root (default: as last linked) */
    private readonly above: readonly UiNode[] = ancestors(node),
  ) {
    this.targets = data.clips.map((clip) =>
      clip.tracks.map((t) => {
        // a clip's depth, 3D turn and stage floats are the 3D stages' (three/view-stage.ts)
        if (STAGE_ONLY.has(t.prop)) return null;
        const n = t.path ? findOrNull(node, t.path) : node;
        // a path the prefab does not hold (a clip made for an older layout) drives nothing, as in the engine
        if (!n) return null;
        const key = `${t.path}|${t.prop}`;
        let b = this.bound.get(key);
        if (!b) {
          const base = read(n, t.prop);
          const axis = t.prop === "position.x" ? "x" : "y";
          b = { node: n, prop: t.prop, base, baseAnchored: n.rect?.anchoredPosition[axis] ?? 0, sum: 0, weight: 0, flagWeight: 0, flag: 0, last: Number.NaN };
          this.bound.set(key, b);
        }
        return b;
      }),
    );
    const controller = data.kind === "animator" ? data.controller : null;
    this.animator = controller
      ? new Animator(
          controller,
          (i) => this.clipOf(i)?.duration ?? 0,
          (i) => this.clipOf(i)?.loop ?? false,
        )
      : null;
    this.on = this.activeInTree();
    if (this.on) this.enabled();
  }

  /** it steps on real time (an Animator in the unscaled update mode); a legacy Animation always on the game's time */
  get unscaled(): boolean {
    return this.data.kind === "animator" && this.data.unscaled;
  }

  /** its node and every node above it are active */
  private activeInTree(): boolean {
    return this.node.active && this.above.every((n) => n.active);
  }

  /** its node came on: an automatic Animation plays from the start, an Animator starts over (unless it keeps its state) */
  private enabled(): void {
    if (this.data.kind === "animation") {
      if (this.data.auto) this.play();
    } else if (!this.data.controller?.keepState && this.animator) {
      this.animator.reset();
      this.moved = true;
    }
  }

  /** the clip a controller's clip index names */
  private clipOf(i: number): UiClip | undefined {
    const name = this.animator?.clipName(i) ?? (this.data.kind === "animator" ? this.data.controller?.clips[i] : undefined);
    return this.data.clips.find((c) => c.name === name);
  }

  /** the last update wrote a value it had not written before (or something was asked of it since) */
  private moved = true;

  /**
   * whether it wants frames: a legacy clip while it plays, an animator while its last step changed what it puts on the
   * nodes (one resting in a state whose sampled values no longer change asks for none until it is triggered)
   */
  get busy(): boolean {
    if (!this.on) return false;
    return this.playing !== null || (this.animator !== null && this.moved);
  }

  /** An animator trigger (an animator without the parameter ignores it). */
  setTrigger(name: string): void {
    this.animator?.setTrigger(name);
    this.moved = true;
  }

  /** A legacy Animation plays its clip from the start. */
  play(): void {
    if (this.data.kind !== "animation") return;
    const i = this.data.clips.findIndex((c) => c.name === (this.data as { main: string }).main);
    if (i >= 0) this.playing = { clip: i, time: 0 };
    this.moved = true;
  }

  /** A legacy Animation stops with its clip put at its end (sampled at its length). */
  sampleEnd(): void {
    if (this.data.kind !== "animation") return;
    const main = this.data.main;
    const i = this.data.clips.findIndex((c) => c.name === main);
    if (i < 0) return;
    this.playing = { clip: i, time: this.data.clips[i]!.duration };
    this.step(0);
    this.playing = null;
  }

  /**
   * Lets `dt` seconds pass and puts the clips' values on the nodes, while its node is active in the tree (it waits
   * while off; the frame it comes on again it starts as above, at its start).
   */
  update(dt: number): void {
    const on = this.activeInTree();
    const came = on && !this.on;
    this.on = on;
    if (!on) return;
    if (came) this.enabled();
    this.step(came ? 0 : dt);
  }

  private step(dt: number): void {
    for (const b of this.bound.values()) {
      b.sum = 0;
      b.weight = 0;
      b.flagWeight = 0;
    }
    if (this.animator) {
      this.animator.update(dt);
      for (const p of this.animator.pose()) {
        const clip = this.clipOf(p.clip);
        if (clip) this.add(this.data.clips.indexOf(clip), p.time, p.weight);
      }
    } else if (this.playing) {
      const clip = this.data.clips[this.playing.clip]!;
      this.playing.time += dt;
      const loop = this.data.kind === "animation" && this.data.wrap === 2;
      const t = loop && clip.duration > 0 ? this.playing.time % clip.duration : Math.min(this.playing.time, clip.duration);
      this.add(this.playing.clip, t, 1);
      if (!loop && this.playing.time >= clip.duration) this.playing = null;
    }
    let moved = false;
    for (const b of this.bound.values()) {
      const v = b.prop === "active" ? (b.flagWeight > 0 ? b.flag : null) : b.weight > 0 ? b.sum / b.weight : null;
      if (v === null) continue;
      if (v !== b.last) {
        b.last = v;
        moved = true;
      }
      write(b, v);
    }
    this.moved = moved;
  }

  private add(clipIndex: number, t: number, weight: number): void {
    const clip = this.data.clips[clipIndex];
    const targets = this.targets[clipIndex];
    if (!clip || !targets) return;
    clip.tracks.forEach((track, k) => {
      const b = targets[k];
      if (!b) return;
      const v = sampleTrack(clip, track.values, t);
      if (b.prop === "active") {
        if (weight > b.flagWeight) {
          b.flagWeight = weight;
          b.flag = v;
        }
      } else {
        b.sum += v * weight;
        b.weight += weight;
      }
    });
  }
}

/** the nodes above `node`, as last linked */
function ancestors(node: UiNode): UiNode[] {
  const out: UiNode[] = [];
  for (let n = node.parent; n; n = n.parent) out.push(n);
  return out;
}

/** The animation components of a view's nodes, each run as a UiAnimator. */
export function uiAnimators(root: UiNode): UiAnimator[] {
  const out: UiAnimator[] = [];
  const walk = (n: UiNode, above: UiNode[]) => {
    // an animator on a plain transform animates a 3D model of the view's world space: the view's stage plays it
    // (three/view-stage.ts), not the 2D layer
    for (const c of n.components) if (c.kind === "Animation" && c.enabled && n.rect) out.push(new UiAnimator(n, c.animation, above));
    for (const ch of n.children) walk(ch, [n, ...above]);
  };
  walk(root, []);
  return out;
}
