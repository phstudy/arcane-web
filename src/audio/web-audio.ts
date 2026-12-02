// The sound system's output in the browser (Web Audio): each voice is a buffer source through its own gain (volume)
// and stereo panner into its mixer group; a voice placed in the world also goes through a panner that turns it to
// where its object is seen from the listener, faded by its distance (rolloffGain), the two mixed by its 3D blend. Each mixer group is its effect chain in the mixer's order: its volume (a
// gain), sends that feed a duck's side chain, ducks (a gain turned down while their side chain is loud), a low pass
// filter, a compressor; then into its parent group, up to the master. The parameter values come from the mixer's
// state (mixer.ts: snapshots, transitions, the player's music and sound settings, the ducks). Clips decode once and
// stay while they fit a budget (the least recently used go first).
import type { AudioKey, AudioMixerData } from "../content/audio";
import { MixerState } from "./mixer";
import type { LoadedClip, Placement, Point, Voice } from "./system";

/** decoded clips kept (32-bit samples): a few minutes of music and the sounds around it */
const CLIP_BUDGET = 96 << 20;
/** a mixer volume at or below this is silence */
const SILENT_DB = -80;
/** a side chain this quiet counts as silence */
const FLOOR_DB = -120;

const gainOf = (db: number) => (db <= SILENT_DB ? 0 : 10 ** (db / 20));

/** a parameter-driven node: how it takes the mixer's values each tick */
type Bound = (state: MixerState) => void;

/** The mixer as Web Audio nodes, master first. */
export class MixerGraph {
  private readonly inputs: GainNode[];
  private readonly byKey = new Map<AudioKey, GainNode>();
  private readonly bound: Bound[] = [];
  /** each duck's side chain (by its effect index): what its sends feed, and a buffer to read its level */
  private readonly sideChains = new Map<number, { analyser: AnalyserNode; buf: Float32Array<ArrayBuffer> }>();
  readonly state: MixerState;

  constructor(
    ctx: BaseAudioContext,
    readonly data: AudioMixerData,
    out: AudioNode,
  ) {
    this.state = new MixerState(data);
    this.inputs = data.groups.map(() => ctx.createGain());
    data.groups.forEach((g, i) => g.key && this.byKey.set(g.key, this.inputs[i]!));
    data.effects.forEach((e, i) => {
      if (e.kind !== "duck") return;
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      this.sideChains.set(i, { analyser, buf: new Float32Array(analyser.fftSize) });
    });
    data.groups.forEach((g, gi) => {
      let at: AudioNode = this.inputs[gi]!;
      const chain = data.effects.map((e, i) => ({ e, i })).filter(({ e }) => e.group === gi);
      // a group without its own volume effect still has its volume
      if (!chain.some(({ e }) => e.kind === "volume")) chain.unshift({ e: { group: gi, kind: "volume", params: [], target: -1, level: -1 }, i: -1 });
      for (const { e, i } of chain) {
        if (e.kind === "volume") {
          const n = ctx.createGain();
          this.bound.push((s) => (n.gain.value = gainOf(s.value(g.volume))));
          at = at.connect(n);
        } else if (e.kind === "send") {
          const side = this.sideChains.get(e.target);
          if (!side) continue;
          const n = ctx.createGain();
          this.bound.push((s) => (n.gain.value = gainOf(s.value(e.level))));
          at.connect(n).connect(side.analyser);
        } else if (e.kind === "duck") {
          const n = ctx.createGain();
          this.bound.push((s) => (n.gain.value = gainOf(s.duckGain(i))));
          at = at.connect(n);
        } else if (e.kind === "lowpass") {
          const [cutoff, resonance] = e.params;
          const n = ctx.createBiquadFilter();
          n.type = "lowpass";
          this.bound.push((s) => {
            n.frequency.value = Math.min(s.value(cutoff!), ctx.sampleRate / 2);
            n.Q.value = Math.SQRT1_2 * Math.max(0.01, s.value(resonance!));
          });
          at = at.connect(n);
        } else if (e.kind === "compressor") {
          const [threshold, attack, release, makeUp] = e.params;
          const n = ctx.createDynamicsCompressor();
          n.ratio.value = 20;
          n.knee.value = 0;
          const gain = ctx.createGain();
          this.bound.push((s) => {
            n.threshold.value = Math.max(-100, Math.min(0, s.value(threshold!)));
            n.attack.value = Math.min(1, s.value(attack!) / 1000);
            n.release.value = Math.min(1, s.value(release!) / 1000);
            gain.gain.value = gainOf(s.value(makeUp!));
          });
          at = at.connect(n).connect(gain);
        }
      }
      at.connect(g.parent >= 0 ? this.inputs[g.parent]! : out);
    });
    this.apply();
  }

  private apply(): void {
    for (const b of this.bound) b(this.state);
  }

  /** the node a mixer group plays into (the master for none or an unknown one) */
  input(key: AudioKey | null): AudioNode {
    return (key && this.byKey.get(key)) || this.inputs[0]!;
  }

  /** sets an exposed volume parameter (dB), e.g. "music_vol" */
  setExposed(name: string, db: number): void {
    this.state.setExposed(name, db);
    this.apply();
  }

  /** moves to a snapshot over `seconds` */
  transitionTo(name: string, seconds: number): void {
    if (this.state.transitionTo(name, seconds)) this.apply();
  }

  /** Advances the transitions and ducks by `dt` seconds. */
  tick(dt: number): void {
    this.state.tick(dt, (i) => {
      const side = this.sideChains.get(i);
      if (!side) return FLOOR_DB;
      side.analyser.getFloatTimeDomainData(side.buf);
      let sum = 0;
      for (const v of side.buf) sum += v * v;
      const rms = Math.sqrt(sum / side.buf.length);
      return rms > 0 ? Math.max(FLOOR_DB, 20 * Math.log10(rms)) : FLOOR_DB;
    });
    this.apply();
  }
}

/**
 * How loud a placed sound is at distance `d` from the listener: full up to `min`, then by its rolloff (0 logarithmic:
 * min / d; 1 linear: down to silence at `max`; 2 custom: taken as logarithmic), no quieter past `max`.
 */
export function rolloffGain(rolloff: number, min: number, max: number, d: number): number {
  if (d <= min) return 1;
  if (rolloff === 1) return max > min ? Math.max(0, 1 - (Math.min(d, max) - min) / (max - min)) : 0;
  return min > 0 ? min / Math.min(d, Math.max(max, min)) : 0;
}

/** where the sounds are heard from: a point and its facing (the camera's) */
export class Listener {
  at: Point = [0, 0, 0];

  constructor(private readonly ctx: BaseAudioContext) {}

  /** the listener stands at `at`, looking along `forward` with `up` up */
  set(at: Point, forward: Point, up: Point): void {
    this.at = at;
    const l = this.ctx.listener;
    if (l.positionX) {
      l.positionX.value = at[0];
      l.positionY.value = at[1];
      l.positionZ.value = at[2];
      l.forwardX.value = forward[0];
      l.forwardY.value = forward[1];
      l.forwardZ.value = forward[2];
      l.upX.value = up[0];
      l.upY.value = up[1];
      l.upZ.value = up[2];
    } else {
      l.setPosition(...at);
      l.setOrientation(...forward, ...up);
    }
  }
}

/** A voice on a Web Audio context. */
export class WebVoice implements Voice {
  private source: AudioBufferSourceNode | null = null;
  private readonly gain: GainNode;
  private readonly panner: StereoPannerNode;
  /** the flat path's share (1 - blend) */
  private readonly flat: GainNode;
  /** the placed path: turned to the object, its share (blend) times its distance fade */
  private readonly spatial: PannerNode;
  private readonly placed: GainNode;
  private startedAt = 0;
  private offset = 0;
  private length = 0;
  private loop = false;
  private ended = true;
  private rate = 1;

  constructor(
    private readonly ctx: BaseAudioContext,
    private readonly route: (mixerGroup: AudioKey | null) => AudioNode,
    private readonly listener: Listener,
  ) {
    this.gain = ctx.createGain();
    this.panner = ctx.createStereoPanner();
    this.flat = ctx.createGain();
    this.spatial = ctx.createPanner();
    this.spatial.panningModel = "equalpower";
    this.spatial.rolloffFactor = 0; // the distance fade is rolloffGain's, on `placed`
    this.placed = ctx.createGain();
    this.placed.gain.value = 0;
    this.gain.connect(this.panner).connect(this.flat);
    this.gain.connect(this.spatial).connect(this.placed);
  }

  place(p: Placement | null): void {
    if (!p) {
      this.flat.gain.value = 1;
      this.placed.gain.value = 0;
      return;
    }
    const [x, y, z] = p.at;
    const [lx, ly, lz] = this.listener.at;
    this.spatial.positionX.value = x;
    this.spatial.positionY.value = y;
    this.spatial.positionZ.value = z;
    this.flat.gain.value = 1 - p.blend;
    this.placed.gain.value = p.blend * rolloffGain(p.rolloff, p.min, p.max, Math.hypot(x - lx, y - ly, z - lz));
  }

  start(clip: unknown, offset: number, loop: boolean, mixerGroup: AudioKey | null): void {
    this.stop();
    const buffer = clip as AudioBuffer;
    const s = this.ctx.createBufferSource();
    s.buffer = buffer;
    s.loop = loop;
    s.playbackRate.value = this.rate;
    s.connect(this.gain);
    const out = this.route(mixerGroup);
    this.flat.disconnect();
    this.flat.connect(out);
    this.placed.disconnect();
    this.placed.connect(out);
    this.length = buffer.duration;
    this.offset = Math.min(offset, Math.max(0, buffer.duration - 1e-3));
    this.loop = loop;
    this.ended = false;
    this.startedAt = this.ctx.currentTime;
    s.onended = () => {
      if (this.source === s) this.ended = true;
    };
    s.start(0, this.offset);
    this.source = s;
  }

  stop(): void {
    const s = this.source;
    this.source = null;
    this.ended = true;
    if (!s) return;
    s.onended = null;
    try {
      s.stop();
    } catch {
      // not started
    }
    s.disconnect();
  }

  get volume(): number {
    return this.gain.gain.value;
  }
  set volume(v: number) {
    this.gain.gain.value = v;
  }
  get pitch(): number {
    return this.rate;
  }
  set pitch(v: number) {
    this.rate = v;
    if (this.source) this.source.playbackRate.value = v;
  }
  get pan(): number {
    return this.panner.pan.value;
  }
  set pan(v: number) {
    this.panner.pan.value = v;
  }

  get time(): number {
    if (!this.length) return 0;
    const t = this.offset + (this.ctx.currentTime - this.startedAt) * this.rate;
    return this.loop ? t % this.length : Math.min(t, this.length);
  }

  get playing(): boolean {
    return !this.ended;
  }
}

/** Decoded clips by key, least recently used dropped past the budget. */
export class ClipCache {
  private readonly held = new Map<AudioKey, { clip: Promise<LoadedClip>; bytes: number }>();
  private bytes = 0;

  constructor(private readonly load: (key: AudioKey) => Promise<LoadedClip & { bytes: number }>) {}

  get(key: AudioKey): Promise<LoadedClip> {
    const h = this.held.get(key);
    if (h) {
      this.held.delete(key);
      this.held.set(key, h); // most recent last
      return h.clip;
    }
    const entry = { clip: this.load(key) as Promise<LoadedClip>, bytes: 0 };
    this.held.set(key, entry);
    entry.clip.then(
      (c) => {
        entry.bytes = (c as LoadedClip & { bytes: number }).bytes;
        this.bytes += entry.bytes;
        for (const [k, e] of this.held) {
          if (this.bytes <= CLIP_BUDGET || e === entry) break;
          this.held.delete(k);
          this.bytes -= e.bytes; // a voice playing it keeps its buffer
        }
      },
      () => this.held.get(key) === entry && this.held.delete(key),
    );
    return entry.clip;
  }
}
