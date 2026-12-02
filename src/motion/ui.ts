// What the tweens drive on a view's nodes, and the tween engine's shortcuts for them: a node's anchored position, local
// position, scale, rotation, a canvas group's alpha, a graphic's colour / alpha, an image's fill and a rect's height. The
// drawing reads those fields as it lays the views out, so a tween on a node shows on the next draw.
import type { UiComponent, UiNode } from "../ui/tree";
import { Ease, evaluate } from "./ease";
import { tween, type Channel, type Tweener } from "./tween";

type Graphic = Extract<UiComponent, { color: unknown }>;
/** the node's graphic: an image, raw image or label (the first enabled one) */
export const graphicOf = (n: UiNode): Graphic | undefined => n.components.find((c): c is Graphic => c.enabled && "color" in c && (c.kind === "Image" || c.kind === "RawImage" || c.kind === "Text"));

export const anchoredPosition: Channel<UiNode> = {
  size: 2,
  get: (n, o) => {
    o[0] = n.rect?.anchoredPosition.x ?? n.localPosition.x;
    o[1] = n.rect?.anchoredPosition.y ?? n.localPosition.y;
  },
  set: (n, v) => {
    const p = n.rect ? n.rect.anchoredPosition : n.localPosition;
    p.x = v[0]!;
    p.y = v[1]!;
  },
};
/** the anchored position's x alone (the engine's DOAnchorPosX) */
export const anchoredX: Channel<UiNode> = {
  size: 1,
  get: (n, o) => {
    o[0] = n.rect?.anchoredPosition.x ?? n.localPosition.x;
  },
  set: (n, v) => {
    (n.rect ? n.rect.anchoredPosition : n.localPosition).x = v[0]!;
  },
};
/** the anchored position's y alone (the engine's DOAnchorPosY) */
export const anchoredY: Channel<UiNode> = {
  size: 1,
  get: (n, o) => {
    o[0] = n.rect?.anchoredPosition.y ?? n.localPosition.y;
  },
  set: (n, v) => {
    (n.rect ? n.rect.anchoredPosition : n.localPosition).y = v[0]!;
  },
};
export const localPosition: Channel<UiNode> = {
  size: 2,
  get: (n, o) => {
    o[0] = n.localPosition.x;
    o[1] = n.localPosition.y;
  },
  set: (n, v) => {
    n.localPosition.x = v[0]!;
    n.localPosition.y = v[1]!;
  },
};
export const scale: Channel<UiNode> = {
  size: 2,
  get: (n, o) => {
    o[0] = n.scale.x;
    o[1] = n.scale.y;
  },
  set: (n, v) => {
    n.scale.x = v[0]!;
    n.scale.y = v[1]!;
  },
};
/** rotation about z, degrees counter-clockwise */
export const rotation: Channel<UiNode> = {
  size: 1,
  get: (n, o) => {
    o[0] = n.rotZ;
  },
  set: (n, v) => {
    n.rotZ = v[0]!;
  },
};
export const groupAlpha: Channel<UiNode> = {
  size: 1,
  get: (n, o) => {
    o[0] = n.component("CanvasGroup")?.alpha ?? 1;
  },
  set: (n, v) => {
    const g = n.component("CanvasGroup");
    if (g) g.alpha = v[0]!;
  },
};
export const color: Channel<UiNode> = {
  size: 4,
  get: (n, o) => {
    const c = graphicOf(n)?.color;
    for (let i = 0; i < 4; i++) o[i] = c ? c[i]! : 1;
  },
  set: (n, v) => {
    const c = graphicOf(n)?.color;
    if (c) for (let i = 0; i < 4; i++) c[i] = v[i]!;
  },
};
export const alpha: Channel<UiNode> = {
  size: 1,
  get: (n, o) => {
    o[0] = graphicOf(n)?.color[3] ?? 1;
  },
  set: (n, v) => {
    const c = graphicOf(n)?.color;
    if (c) c[3] = v[0]!;
  },
};
export const fill: Channel<UiNode> = {
  size: 1,
  get: (n, o) => {
    o[0] = n.component("Image")?.fillAmount ?? 1;
  },
  set: (n, v) => {
    const im = n.component("Image");
    if (im) im.fillAmount = v[0]!;
  },
};

/** a node's width (its rect's size along x) */
export const width: Channel<UiNode> = {
  size: 1,
  get: (n, o) => {
    o[0] = n.rect?.sizeDelta.x ?? 0;
  },
  set: (n, v) => {
    if (n.rect) n.rect.sizeDelta.x = v[0]!;
  },
};

/** a node's height (its rect's size along y) */
export const height: Channel<UiNode> = {
  size: 1,
  get: (n, o) => {
    o[0] = n.rect?.sizeDelta.y ?? 0;
  },
  set: (n, v) => {
    if (n.rect) n.rect.sizeDelta.y = v[0]!;
  },
};

/** A punch's path: the offsets from the start each leg ends at (the last one 0) and each leg's seconds. */
export interface PunchPath {
  to: Float64Array[];
  legs: Float64Array;
}

/** The engine's punch path for a punch by vector `by` over `duration`: `vibrato` swings a second, `elasticity` (0..1)
 *  how far each swings back; each swing is smaller, the last rests at the start. */
export function punchPath(by: ArrayLike<number>, duration: number, vibrato = 10, elasticity = 1): PunchPath {
  elasticity = Math.min(1, Math.max(0, elasticity));
  const n = by.length;
  let length = 0;
  for (let i = 0; i < n; i++) length += by[i]! ** 2;
  length = Math.sqrt(length);
  let strength = length;
  const count = Math.max(2, Math.trunc(vibrato * duration));
  const decay = strength / count;
  const legs = new Float64Array(count);
  let sum = 0;
  for (let i = 0; i < count; i++) sum += legs[i] = (duration * (i + 1)) / count;
  for (let i = 0; i < count; i++) legs[i] = (legs[i]! * duration) / sum;
  // the vector clamped to a length (pointing the same way)
  const clamped = (max: number, sign: number) => Float64Array.from({ length: n }, (_, i) => sign * by[i]! * (length > max ? max / length : 1));
  const to: Float64Array[] = [];
  for (let i = 0; i < count; i++) {
    if (i === count - 1) to.push(new Float64Array(n));
    else {
      to.push(i === 0 ? Float64Array.from(by) : i % 2 ? clamped(strength * elasticity, -1) : clamped(strength, 1));
      strength -= decay;
    }
  }
  return { to, legs };
}

/** The punch's offset on axis `axis` `t` seconds into it (each leg eased out, quad, as the engine's punch is). */
export function punchAt(path: PunchPath, t: number, axis = 0): number {
  if (t <= 0) return 0;
  let from = 0;
  for (let i = 0; i < path.legs.length; i++) {
    const leg = path.legs[i]!;
    const to = path.to[i]![axis]!;
    if (t < leg) return from + (to - from) * evaluate(Ease.OutQuad, t, leg);
    t -= leg;
    from = to;
  }
  return 0;
}

/** A punch tween of `channel` of `target` along the engine's punch path (not yet on a clock). */
export function punch<T>(target: T, channel: Channel<T>, by: ArrayLike<number>, duration: number, vibrato = 10, elasticity = 1): Tweener<T> {
  const { to, legs } = punchPath(Array.from({ length: channel.size }, (_, i) => by[i] ?? 0), duration, vibrato, elasticity);
  return tween(target, channel, new Float64Array(channel.size), duration).setPath(to, legs).setEase(Ease.OutQuad);
}
