// A clip's tracks as their players read them (content/ui-animation.ts makes them): the 2D layer (motion/ui-animator.ts)
// and the views' 3D stages (three/view-stage.ts) sample a track the same way.
import type { UiAnimProp, UiClip } from "../content/ui-animation";

/** the properties the 2D layer applies (the others are the 3D stages') */
export const STAGE_ONLY: ReadonlySet<UiAnimProp> = new Set(["position.z", "scale.z", "quaternion.x", "quaternion.y", "quaternion.z", "quaternion.w", "float"]);

/** a clip's track value at `t` seconds (linear between samples, held outside): what every player of a UiClip reads */
export function sampleTrack(clip: Pick<UiClip, "times">, values: Float32Array, t: number): number {
  const times = clip.times;
  const last = times.length - 1;
  if (t <= 0 || last <= 0) return values[0] ?? 0;
  if (t >= times[last]!) return values[last] ?? 0;
  // samples are evenly spaced but for the last
  let i = Math.min(last - 1, Math.floor((t / times[last]!) * last));
  while (i < last - 1 && times[i + 1]! < t) i++;
  while (i > 0 && times[i]! > t) i--;
  const a = times[i]!;
  const b = times[i + 1]!;
  const f = b > a ? (t - a) / (b - a) : 0;
  return values[i]! + (values[i + 1]! - values[i]!) * f;
}
