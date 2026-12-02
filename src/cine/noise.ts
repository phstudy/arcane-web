// Noise profiles: per axis, a sum of channels, each Perlin noise (or a cosine when constant) at its frequency and
// amplitude. The engine's 2D Perlin noise (improved noise with Perlin's permutation, read along y = 0, in 0..1).
import type * as THREE from "three";

export interface NoiseChannel {
  frequency: number;
  amplitude: number;
  constant: boolean;
}
/** x, y, z channels of one layer */
export type NoiseLayer = [NoiseChannel, NoiseChannel, NoiseChannel];

export interface NoiseProfile {
  position: NoiseLayer[];
  orientation: NoiseLayer[];
}

const P = [
  151, 160, 137, 91, 90, 15, 131, 13, 201, 95, 96, 53, 194, 233, 7, 225, 140, 36, 103, 30, 69, 142, 8, 99, 37, 240, 21, 10, 23, 190, 6, 148, 247, 120, 234, 75, 0, 26,
  197, 62, 94, 252, 219, 203, 117, 35, 11, 32, 57, 177, 33, 88, 237, 149, 56, 87, 174, 20, 125, 136, 171, 168, 68, 175, 74, 165, 71, 134, 139, 48, 27, 166, 77, 146,
  158, 231, 83, 111, 229, 122, 60, 211, 133, 230, 220, 105, 92, 41, 55, 46, 245, 40, 244, 102, 143, 54, 65, 25, 63, 161, 1, 216, 80, 73, 209, 76, 132, 187, 208, 89,
  18, 169, 200, 196, 135, 130, 116, 188, 159, 86, 164, 100, 109, 198, 173, 186, 3, 64, 52, 217, 226, 250, 124, 123, 5, 202, 38, 147, 118, 126, 255, 82, 85, 212, 207,
  206, 59, 227, 47, 16, 58, 17, 182, 189, 28, 42, 223, 183, 170, 213, 119, 248, 152, 2, 44, 154, 163, 70, 221, 153, 101, 155, 167, 43, 172, 9, 129, 22, 39, 253, 19,
  98, 108, 110, 79, 113, 224, 232, 178, 185, 112, 104, 218, 246, 97, 228, 251, 34, 242, 193, 238, 210, 144, 12, 191, 179, 162, 241, 81, 51, 145, 235, 249, 14, 239,
  107, 49, 192, 214, 31, 181, 199, 106, 157, 184, 84, 204, 176, 115, 121, 50, 45, 127, 4, 150, 254, 138, 236, 205, 93, 222, 114, 67, 29, 24, 72, 243, 141, 128, 195,
  78, 66, 215, 61, 156, 180,
];
const PERM = new Uint8Array(512);
for (let i = 0; i < 512; i++) PERM[i] = P[i & 255]!;

const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
function grad(hash: number, x: number, y: number): number {
  const h = hash & 7;
  const u = h < 4 ? x : y;
  const v = h < 4 ? y : x;
  return ((h & 1) ? -u : u) + ((h & 2) ? -2 * v : 2 * v);
}

/** 2D Perlin noise in 0..1 */
export function perlin(x: number, y: number): number {
  const fx = Math.floor(x);
  const fy = Math.floor(y);
  const X = fx & 255;
  const Y = fy & 255;
  x -= fx;
  y -= fy;
  const u = fade(x);
  const v = fade(y);
  const a = PERM[X]! + Y;
  const b = PERM[X + 1]! + Y;
  const n0 = grad(PERM[a]!, x, y) + u * (grad(PERM[b]!, x - 1, y) - grad(PERM[a]!, x, y));
  const n1 = grad(PERM[a + 1]!, x, y - 1) + u * (grad(PERM[b + 1]!, x - 1, y - 1) - grad(PERM[a + 1]!, x, y - 1));
  const n = n0 + v * (n1 - n0);
  // |n| ≤ 2 in this gradient set: into 0..1
  return Math.min(1, Math.max(0, n * 0.25 + 0.5));
}

function channel(c: NoiseChannel, time: number, offset: number): number {
  const t = c.frequency * time + offset;
  if (c.constant) return Math.cos(t * 2 * Math.PI) * c.amplitude * 0.5;
  return (perlin(t, 0) - 0.5) * c.amplitude;
}

/** a profile part's value at `time` (per axis offsets) */
export function noiseAt(layers: NoiseLayer[], time: number, offsets: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
  out.set(0, 0, 0);
  for (const l of layers) {
    out.x += channel(l[0], time, offsets.x);
    out.y += channel(l[1], time, offsets.y);
    out.z += channel(l[2], time, offsets.z);
  }
  return out;
}

/** a profile from its serialized form (NoiseSettings) */
/** A noise profile asset's channels (its serialized fields m_Position / m_Orientation; each channel's Constant flag
 *  absent: off). */
export function noiseProfile(mb: Record<string, unknown>): NoiseProfile {
  const ch = (c: Record<string, unknown> | undefined): NoiseChannel => ({ frequency: Number(c?.Frequency ?? 0), amplitude: Number(c?.Amplitude ?? 0), constant: Boolean(c?.Constant) });
  const layers = (v: unknown): NoiseLayer[] => ((v ?? []) as Record<string, Record<string, unknown>>[]).map((l) => [ch(l.X), ch(l.Y), ch(l.Z)]);
  return { position: layers(mb.m_Position ?? mb.PositionNoise), orientation: layers(mb.m_Orientation ?? mb.OrientationNoise) };
}

/**
 * A virtual camera's noise as it runs outside a camera rig: its own time (advanced by the frequency gain) and random
 * offsets per axis, sampled as a position offset (the camera's local axes) and an orientation offset (degrees about
 * the camera's local x, y, z), both scaled by the amplitude gain.
 */
export class NoiseRun {
  private time = 0;
  private readonly offsets: THREE.Vector3;

  constructor(
    readonly profile: NoiseProfile,
    readonly amplitudeGain: number,
    readonly frequencyGain: number,
    offsets: THREE.Vector3,
  ) {
    this.offsets = offsets;
  }

  advance(dt: number): void {
    if (dt > 0) this.time += dt * this.frequencyGain;
  }

  position(out: THREE.Vector3): THREE.Vector3 {
    return noiseAt(this.profile.position, this.time, this.offsets, out).multiplyScalar(this.amplitudeGain);
  }

  orientation(out: THREE.Vector3): THREE.Vector3 {
    return noiseAt(this.profile.orientation, this.time, this.offsets, out).multiplyScalar(this.amplitudeGain);
  }
}
