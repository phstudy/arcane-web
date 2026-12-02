// The battle camera's shake: one shared offset every battle camera adds to its position after its body stage, driven
// by three prepared shakes (low, medium, high: duration, strength, vibrato), each a tween path of ever smaller
// random swings that ends back at rest. A critical hit plays the low one; a sequence's camera shake plays the one it
// names. A shake does not interrupt a stronger one still playing; otherwise the playing one is rewound and the new
// one restarts.
import * as THREE from "three";
import { Stage, type CineCamera, type CineExtension, type StageId } from "./camera";
import type { CameraState } from "./state";
import type { Motion, Tweener, Channel } from "../motion/tween";
import { Tweener as TweenerClass } from "../motion/tween";

export const ShakeIntensity = { Low: 0, Medium: 1, High: 2 } as const;

/** duration (s), strength (each axis), vibrato (swings a second) of the three shakes */
export const SHAKES: readonly { duration: number; strength: number; vibrato: number }[] = [
  { duration: 0.2, strength: 0.15, vibrato: 30 },
  { duration: 0.4, strength: 0.3, vibrato: 40 },
  { duration: 0.8, strength: 0.5, vibrato: 30 },
];
/** how far each swing's direction may wander from the opposite of the last (degrees) */
const RANDOMNESS = 90;

/** A shake's path: offsets each swing ends at (the last at rest) and each swing's seconds (longer as it fades). */
export function shakePath(strength: THREE.Vector3, duration: number, vibrato: number, randomness: number, random: () => number): { to: Float64Array[]; legs: Float64Array } {
  const s = strength.clone();
  let magnitude = s.length();
  const count = Math.max(2, Math.trunc(vibrato * duration));
  const decay = magnitude / count;
  const legs = new Float64Array(count);
  let sum = 0;
  for (let i = 0; i < count; i++) sum += legs[i] = duration * ((i + 1) / count);
  for (let i = 0; i < count; i++) legs[i] = (legs[i]! * duration) / sum;
  const range = (min: number, max: number) => min + (max - min) * random();
  let ang = range(0, 360);
  const to: Float64Array[] = [];
  const v = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const clampAxis = (vec: THREE.Vector3, max: number, axis: "x" | "y" | "z") => {
    const len = vec.length();
    return len > max && len > 0 ? (vec[axis] * max) / len : vec[axis];
  };
  for (let i = 0; i < count; i++) {
    if (i === count - 1) {
      to.push(new Float64Array(3));
      continue;
    }
    if (i > 0) ang = ang - 180 + range(-randomness, randomness);
    q.setFromAxisAngle(up, (range(-randomness, randomness) * Math.PI) / 180);
    v.set(magnitude * Math.cos((ang * Math.PI) / 180), magnitude * Math.sin((ang * Math.PI) / 180), 0).applyQuaternion(q);
    const x = clampAxis(v, s.x, "x");
    const y = clampAxis(v, s.y, "y");
    const z = clampAxis(v, s.z, "z");
    v.set(x, y, z);
    if (v.lengthSq() > 0) v.normalize().multiplyScalar(magnitude);
    to.push(Float64Array.of(v.x, v.y, v.z));
    magnitude -= decay;
    if (s.length() > magnitude) s.setLength(Math.max(0, magnitude));
  }
  return { to, legs };
}

const offsetChannel: Channel<THREE.Vector3> = {
  size: 3,
  get: (t, out) => {
    out[0] = t.x;
    out[1] = t.y;
    out[2] = t.z;
  },
  set: (t, v) => {
    t.set(v[0]!, v[1]!, v[2]!);
  },
};

export class BattleShake {
  /** the offset the battle cameras add (engine space) */
  readonly offset = new THREE.Vector3();
  private readonly tweens: Tweener<THREE.Vector3>[];
  private current = 0;

  constructor(motion: Motion, random: () => number = Math.random) {
    this.tweens = SHAKES.map((d) => {
      const p = shakePath(new THREE.Vector3(d.strength, d.strength, d.strength), d.duration, d.vibrato, RANDOMNESS, random);
      const t = new TweenerClass(this.offset, offsetChannel, [0, 0, 0], d.duration).setPath(p.to, p.legs).setAutoKill(false);
      t.pause();
      return motion.add(t, "scaled");
    });
  }

  /** plays a shake (unless a stronger one is still playing) */
  shake(intensity: number): void {
    if (intensity > ShakeIntensity.High || intensity < 0) return;
    const cur = this.tweens[this.current];
    if (intensity < this.current && cur?.isPlaying) return;
    if (cur) {
      cur.goto(0, false);
    }
    this.tweens[intensity]!.restart();
    this.current = intensity;
  }

  /** a unit took damage: a critical hit shakes low */
  damage(isCrit: boolean): void {
    if (isCrit) this.shake(ShakeIntensity.Low);
  }

  dispose(): void {
    for (const t of this.tweens) t.kill();
    this.offset.set(0, 0, 0);
  }
}

/** The extension on the battle cameras: adds the shared shake offset after the body stage. */
export class ShakeExtension implements CineExtension {
  constructor(private readonly source: { readonly offset: THREE.Vector3 }) {}
  postStage(_vcam: CineCamera, stage: StageId, state: CameraState): void {
    if (stage === Stage.Body) state.rawPosition.add(this.source.offset);
  }
}
