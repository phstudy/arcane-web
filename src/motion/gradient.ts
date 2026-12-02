// A colour gradient as a prefab stores one in a component's fields (up to 8 colour keys and 8 alpha keys, key times
// in 1/65535), evaluated as the engine does (blended between keys, or fixed: each key's colour up to its time), and the
// tween engine's gradient colour tween: a graphic's colour runs along the gradient over the tween.
import type { Rgba, UiComponent, UiNode } from "../ui/tree";
import { Ease } from "./ease";
import { tween, type Channel, type Tweener } from "./tween";
import { graphicOf } from "./ui";

export interface Gradient {
  /** (time, r, g, b) per colour key */
  colors: Float64Array;
  /** (time, a) per alpha key */
  alphas: Float64Array;
  fixed: boolean;
}

/** The gradient a component's field `field` holds (from its colour and number fields), or null when it has none. */
export function gradientField(c: Pick<UiComponent, "colorRefs" | "numberRefs">, field: string): Gradient | null {
  const nums = c.numberRefs ?? {};
  const cols = c.colorRefs ?? {};
  const nc = nums[`${field}.m_NumColorKeys`];
  const na = nums[`${field}.m_NumAlphaKeys`];
  if (nc === undefined || na === undefined) return null;
  const key = (i: number): Rgba => cols[`${field}.key${i}`] ?? [1, 1, 1, 1];
  const colors = new Float64Array(nc * 4);
  for (let i = 0; i < nc; i++) colors.set([(nums[`${field}.ctime${i}`] ?? 0) / 65535, key(i)[0], key(i)[1], key(i)[2]], i * 4);
  const alphas = new Float64Array(na * 2);
  for (let i = 0; i < na; i++) alphas.set([(nums[`${field}.atime${i}`] ?? 0) / 65535, key(i)[3]], i * 2);
  return { colors, alphas, fixed: nums[`${field}.m_Mode`] === 1 };
}

/** one channel of keys `k` (stride `n`, value at offset `at`) at time `t` */
function keyed(k: Float64Array, n: number, at: number, t: number, fixed: boolean): number {
  const count = k.length / n;
  if (t <= k[0]!) return k[at]!;
  for (let i = 1; i < count; i++) {
    const t1 = k[i * n]!;
    if (t > t1) continue;
    if (fixed) return k[i * n + at]!;
    const t0 = k[(i - 1) * n]!;
    const u = t1 > t0 ? (t - t0) / (t1 - t0) : 1;
    return k[(i - 1) * n + at]! + (k[i * n + at]! - k[(i - 1) * n + at]!) * u;
  }
  return k[(count - 1) * n + at]!;
}

/** The gradient's colour at `t` (0..1) into `out`. */
export function evalGradient(g: Gradient, t: number, out: Rgba | Float64Array): void {
  out[0] = keyed(g.colors, 4, 1, t, g.fixed);
  out[1] = keyed(g.colors, 4, 2, t, g.fixed);
  out[2] = keyed(g.colors, 4, 3, t, g.fixed);
  out[3] = keyed(g.alphas, 2, 1, t, g.fixed);
}

/** A tween of a node's graphic colour along `g` over `duration` (not yet on a clock). */
export function gradientColor(node: UiNode, g: Gradient, duration: number): Tweener<UiNode> {
  const at = { t: 0 };
  const channel: Channel<UiNode> = {
    size: 1,
    get: (_n, o) => {
      o[0] = 0;
    },
    set: (n, v) => {
      at.t = v[0]!;
      const c = graphicOf(n)?.color;
      if (c) evalGradient(g, at.t, c);
    },
  };
  return tween(node, channel, [1], duration).setEase(Ease.Linear);
}
