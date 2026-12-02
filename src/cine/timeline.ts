// Timeline playback on a camera rig (rig.ts): a director plays its timeline's tracks against the rig's object tree as
// the engine does. Each clip runs in its window (with its extrapolation before / after), weighted by its blend or ease
// in and out along its mix curves; its local time is the timeline's time from its start, scaled, from its clip-in.
// - activation: the bound object is active while a clip plays; after playback the track's post-playback state;
// - animation: the bound object's tree is posed by the clips' samples, blended by their weights;
// - camera shots: the two shots with weight tell the brain which cameras to blend and by how much (an override frame,
//   released when playback stops);
// - control: the clip's object is active while it plays;
// - markers and signals: emitted as playback passes their time;
// - audio and the game's own tracks: their clips are reported as they start and end (the caller plays them).
// Time comes from the caller (`update(dt)` / `evaluate(time)`); the director holds, loops or stops at its end.
import * as THREE from "three";
import type { ClipData } from "../unity/anim";
import type { DirectorData, TimelineClipData, TimelineMarkerData, TimelineTrackData } from "../content/cinematic";
import { CART_POSITION, LENS_FOV } from "./bindings";
import { evalKeys } from "./curve";
import type { CameraRig } from "./rig";
import { clamp01 } from "./math";

export const WrapMode = { Hold: 0, Loop: 1, None: 2 } as const;
const Extrapolation = { None: 0, Hold: 1, Loop: 2, PingPong: 3, Continue: 4 } as const;
const EPS = 1e-6;

/** the default mix curves (ease in-out), for clips that carry none */
const MIX_IN: readonly number[] = [0, 0, 0, 0, 1, 1, 0, 0];
const MIX_OUT: readonly number[] = [0, 1, 0, 0, 1, 0, 0, 0];

export interface TimelineHooks {
  /** a clip of an audio, control or game track started (`on`) or ended */
  clip?(track: TimelineTrackData, clip: TimelineClipData, on: boolean, localTime: number): void;
  /** a marker or signal was passed */
  marker?(track: TimelineTrackData, marker: TimelineMarkerData): void;
  /** playback reached the end (a director that does not loop) */
  ended?(): void;
}

/** the window a clip covers, its extrapolation included */
function window(c: TimelineClipData): [number, number] {
  const from = c.pre !== Extrapolation.None ? c.start - c.preTime : c.start;
  const to = c.post !== Extrapolation.None ? c.start + c.duration + c.postTime : c.start + c.duration;
  return [from, to];
}

function extrapolate(t: number, mode: number, duration: number): number {
  switch (mode) {
    case Extrapolation.Loop:
      return duration > 0 ? ((t % duration) + duration) % duration : 0;
    case Extrapolation.PingPong: {
      if (duration <= 0) return 0;
      const p = ((t % (duration * 2)) + duration * 2) % (duration * 2);
      return p > duration ? duration * 2 - p : p;
    }
    case Extrapolation.Continue:
      return t;
    default:
      return Math.min(Math.max(t, 0), duration);
  }
}

/** the clip's own time at timeline time `t` */
export function clipLocalTime(c: TimelineClipData, t: number): number {
  let local: number;
  if (t < c.start) local = extrapolate(t - c.start, c.pre, c.duration);
  else if (t > c.start + c.duration) local = extrapolate(t - c.start, c.post, c.duration);
  else local = t - c.start;
  return local * c.timeScale + c.clipIn;
}

/** the clip's weight at timeline time `t` (its mix in times its mix out; held outside its window) */
export function clipWeight(c: TimelineClipData, t: number): number {
  const at = Math.min(Math.max(t, c.start), c.start + c.duration);
  let w = 1;
  if (c.mixIn > EPS) w *= clamp01(evalKeys(c.mixInCurve.length >= 8 ? c.mixInCurve : MIX_IN, (at - c.start) / c.mixIn));
  if (c.mixOut > EPS) w *= clamp01(evalKeys(c.mixOutCurve.length >= 8 ? c.mixOutCurve : MIX_OUT, (at - (c.start + c.duration - c.mixOut)) / c.mixOut));
  return w;
}

const pa = new THREE.Vector3();
const pb = new THREE.Vector3();
const qa = new THREE.Quaternion();
const qb = new THREE.Quaternion();

/** a sampled track's value at clip time `t` (uniformly sampled, the last sample at the clip's end) into `out` */
function sample(clip: ClipData, values: Float32Array, size: number, t: number, out: number[]): void {
  const times = clip.times;
  const n = times.length;
  let i = 0;
  if (t <= 0 || n < 2) i = 0;
  else if (t >= times[n - 1]!) i = n - 1;
  else {
    const rate = 1 / Math.max(1e-6, times[1]! - times[0]!);
    i = Math.min(n - 2, Math.floor(t * rate));
    while (i > 0 && times[i]! > t) i--;
    while (i < n - 2 && times[i + 1]! <= t) i++;
  }
  if (i >= n - 1 || n < 2) {
    for (let k = 0; k < size; k++) out[k] = values[(n - 1) * size + k]!;
    return;
  }
  const t0 = times[i]!;
  const f = Math.min(1, Math.max(0, (t - t0) / (times[i + 1]! - t0)));
  if (size === 4) {
    qa.fromArray(values, i * 4).slerp(qb.fromArray(values, (i + 1) * 4), f);
    out[0] = qa.x;
    out[1] = qa.y;
    out[2] = qa.z;
    out[3] = qa.w;
    return;
  }
  for (let k = 0; k < size; k++) out[k] = values[i * size + k]! + (values[(i + 1) * size + k]! - values[i * size + k]!) * f;
}

const buf = [0, 0, 0, 0];

export class TimelinePlayer {
  /** seconds into the timeline */
  time = 0;
  playing = false;
  private overrideId = -1;
  private readonly clipOn: boolean[][];
  private lastTime = -1;
  private readonly firedOnce = new Set<TimelineMarkerData>();
  private ended = false;

  constructor(
    readonly director: DirectorData,
    readonly rig: CameraRig,
    readonly clips: readonly ClipData[],
    readonly hooks: TimelineHooks = {},
  ) {
    this.clipOn = (director.timeline?.tracks ?? []).map((t) => t.clips.map(() => false));
  }

  get duration(): number {
    return this.director.timeline?.duration ?? 0;
  }

  /** starts from the beginning */
  play(): void {
    this.time = 0;
    this.lastTime = -1;
    this.playing = true;
    this.ended = false;
    this.firedOnce.clear();
    this.evaluate(0, 0);
  }

  /** Lets `dt` seconds pass: wraps at the end by the director's wrap mode. */
  update(dt: number): void {
    if (!this.playing) return;
    let t = this.time + dt;
    const d = this.duration;
    if (t >= d) {
      if (this.director.wrap === WrapMode.Loop && d > 0) t %= d;
      else if (this.director.wrap === WrapMode.Hold) t = d;
      else {
        this.evaluate(d, dt);
        this.stop();
        if (!this.ended) {
          this.ended = true;
          this.hooks.ended?.();
        }
        return;
      }
    }
    this.evaluate(t, dt);
  }

  /** stops playback: camera frames released, activation tracks set to their post-playback state, clips ended */
  stop(): void {
    if (!this.playing) return;
    this.playing = false;
    if (this.overrideId >= 0) this.rig.brain.releaseOverride(this.overrideId);
    this.overrideId = -1;
    const tl = this.director.timeline;
    if (!tl) return;
    tl.tracks.forEach((track, ti) => {
      if (track.muted) return;
      if (track.kind === "activation" && track.node >= 0) {
        const s = track.postPlaybackState ?? 3;
        if (s === 0) this.rig.nodes[track.node]!.active = true;
        else if (s === 1) this.rig.nodes[track.node]!.active = false;
        else if (s === 2) this.rig.nodes[track.node]!.active = this.rig.data.nodes[track.node]!.active;
      }
      track.clips.forEach((c, ci) => {
        if (this.clipOn[ti]![ci]) {
          this.clipOn[ti]![ci] = false;
          this.hooks.clip?.(track, c, false, clipLocalTime(c, this.time));
        }
      });
    });
  }

  /** Puts everything where it is at `time` (`dt`: the step that led here, for the brain's override). */
  evaluate(time: number, dt: number): void {
    const tl = this.director.timeline;
    this.time = time;
    if (!tl) return;
    for (let ti = 0; ti < tl.tracks.length; ti++) {
      const track = tl.tracks[ti]!;
      if (track.muted) continue;
      switch (track.kind) {
        case "activation":
          if (track.node >= 0) this.rig.nodes[track.node]!.active = track.clips.some((c) => inWindow(c, time));
          break;
        case "animation":
          this.animate(track, time);
          break;
        case "cinemachine":
          this.shots(track, time, dt);
          break;
        case "control":
          for (const c of track.clips) if ((c.node ?? -1) >= 0) this.rig.nodes[c.node!]!.active = inWindow(c, time) ? c.fields?.active !== false : this.rig.nodes[c.node!]!.active;
          break;
        default:
          break;
      }
      // clips starting / ending, for the caller
      for (let ci = 0; ci < track.clips.length; ci++) {
        const c = track.clips[ci]!;
        const on = inWindow(c, time);
        if (on !== this.clipOn[ti]![ci]) {
          this.clipOn[ti]![ci] = on;
          if (track.kind !== "activation" && track.kind !== "animation" && track.kind !== "cinemachine") this.hooks.clip?.(track, c, on, clipLocalTime(c, time));
        }
      }
      for (const m of track.markers) {
        const passed = this.lastTime < m.time && m.time <= time;
        const retro = this.lastTime < 0 && m.retroactive && m.time < time;
        if ((passed || retro) && !(m.emitOnce && this.firedOnce.has(m))) {
          this.firedOnce.add(m);
          this.hooks.marker?.(track, m);
        }
      }
    }
    this.lastTime = time;
  }

  private animate(track: TimelineTrackData, time: number): void {
    // the clips playing now, by weight (the two strongest blend)
    let a: TimelineClipData | null = null;
    let wa = 0;
    let b: TimelineClipData | null = null;
    let wb = 0;
    for (const c of track.clips) {
      if (!inWindow(c, time) || (c.clip ?? -1) < 0) continue;
      const w = clipWeight(c, time);
      if (w > wa) {
        b = a;
        wb = wa;
        a = c;
        wa = w;
      } else if (w > wb) {
        b = c;
        wb = w;
      }
    }
    if (!a) {
      if (track.infinite !== undefined) this.pose(this.clips[track.infinite]!, time, 1);
      return;
    }
    if (b && wb > EPS) {
      // the second one first, then the first over it by its share
      this.pose(this.clips[b.clip!]!, clipLocalTime(b, time), 1);
      this.pose(this.clips[a.clip!]!, clipLocalTime(a, time), wa / (wa + wb));
    } else this.pose(this.clips[a.clip!]!, clipLocalTime(a, time), wa);
  }

  /** poses the rig by a clip at its time `t`, over what is there by weight `w` (clip data is mirrored: back to the engine's space) */
  private pose(clip: ClipData, t: number, w: number): void {
    const nodes = this.rig.nodes;
    for (const tr of clip.tracks) {
      const node = nodes[tr.node];
      if (!node) continue;
      switch (tr.property) {
        case "position":
          sample(clip, tr.values, 3, t, buf);
          node.position.lerp(pa.set(-buf[0]!, buf[1]!, buf[2]!), w);
          break;
        case "scale":
          sample(clip, tr.values, 3, t, buf);
          node.scale.lerp(pb.set(buf[0]!, buf[1]!, buf[2]!), w);
          break;
        case "quaternion":
          sample(clip, tr.values, 4, t, buf);
          node.rotation.slerp(qa.set(buf[0]!, -buf[1]!, -buf[2]!, buf[3]!), w);
          break;
        case "active":
          if (w >= 0.5) {
            sample(clip, tr.values, 1, t, buf);
            node.active = buf[0]! > 0.5;
          }
          break;
        case "float": {
          sample(clip, tr.values, 1, t, buf);
          const attr = tr.binding?.attribute;
          if (attr === CART_POSITION) {
            const cart = this.rig.carts.find((c) => c.transform === this.rig.poses[tr.node]);
            if (cart) cart.position += (buf[0]! - cart.position) * w;
          } else if (attr === LENS_FOV) {
            const lens = this.rig.lensOf(tr.node);
            if (lens) lens.fov += (buf[0]! - lens.fov) * w;
          }
          break;
        }
        default:
          break;
      }
    }
  }

  /** the camera track's mixer: the shots with weight become the brain's override frame */
  private shots(track: TimelineTrackData, time: number, dt: number): void {
    let n = 0;
    let camA = -1;
    let camB = -1;
    let wB = 0;
    let localA = 0;
    let localB = 0;
    let durA = 0;
    let durB = 0;
    for (const c of track.clips) {
      if ((c.camera ?? -1) < 0 || !inWindow(c, time)) continue;
      const w = clipWeight(c, time);
      if (w <= 0.0001) continue;
      camA = camB;
      localA = localB;
      durA = durB;
      camB = c.camera!;
      wB = w;
      localB = clipLocalTime(c, time);
      durB = c.duration;
      if (++n === 2) break;
    }
    if (!n) {
      if (this.overrideId >= 0) this.rig.brain.setOverride(this.overrideId, null, null, 0, dt);
      return;
    }
    let incomingIsB = wB >= 1 || localB < durB / 2;
    if (n === 2) incomingIsB = localB > localA ? true : localB < localA ? false : durB >= durA;
    const cams = this.rig.cameras;
    const a = incomingIsB ? camA : camB;
    const b = incomingIsB ? camB : camA;
    const weight = incomingIsB ? wB : 1 - wB;
    this.overrideId = this.rig.brain.setOverride(this.overrideId, a >= 0 ? cams[a]! : null, b >= 0 ? cams[b]! : null, weight, dt);
  }
}

function inWindow(c: TimelineClipData, t: number): boolean {
  const [from, to] = window(c);
  return t >= from && t < to + EPS;
}
