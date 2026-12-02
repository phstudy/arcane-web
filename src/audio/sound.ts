// The session's sound: the sound system (system.ts) on Web Audio (web-audio.ts), its clip groups, clips and mixer
// through the Assets API. A browser lets a page make sound only after the player's first gesture, so the audio
// context starts on the first press or key: until then sounds are dropped and the latest music waits to start. The
// settings' music and sound switches set the mixer's music and sound volumes. Screens and the UI ask for sounds by
// clip group key (`sound.play`, `sound.playMusic`) or run a component's sound hooks (`sound.hooks`).
import type { Assets } from "../content/assets";
import type { AudioKey } from "../content/audio";
import type { SoundHook } from "../ui/tree";
import { onPrefsChange, readPrefs, type Prefs } from "../prefs";
import { frameStep } from "../motion/clock";
import { gameTime } from "../motion/time-scale";
import { AudioSystem } from "./system";
import { ClipCache, Listener, MixerGraph, WebVoice } from "./web-audio";
import type { Point } from "./system";

/** how often the plays advance (fades, ends, loops) */
const TICK_MS = 25;
/** the mixer's volume parameters and their silence (the settings' switches off) */
const MUSIC_VOL = "music_vol";
const SFX_VOL = "sfx_vol";
const OFF_DB = -80;
/** plays the tests' log keeps */
const LOG_SIZE = 200;

declare global {
  interface Window {
    /** on pages opened with ?e2e: what the sound system does (tests listen to it) */
    __arcaneSound?: {
      /** the audio context runs (a gesture started it) */
      running(): boolean;
      /** the clip groups playing now: name, music or not */
      playing(): { name: string; music: boolean }[];
      /** the clip groups asked to play lately (names, the latest last), music marked "music:" */
      log(): Promise<string[]>;
      /** the loudest sample at the output over the last ~20 ms (0: silence) */
      level(): number;
    };
  }
}

class Sound {
  private assets: Assets | undefined;
  private ctx: AudioContext | undefined;
  /** where placed sounds are heard from (the 3D camera; set by the screen that has one) */
  private listener: Listener | undefined;
  private listenerPose: [Point, Point, Point] | null = null;
  private system: AudioSystem | undefined;
  private graph: MixerGraph | undefined;
  private master: GainNode | undefined;
  private analyser: AnalyserNode | undefined;
  private mixerLoad: Promise<void> | undefined;
  private clips: ClipCache | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;
  private last = 0;
  /** the music asked for before the context could start */
  private pendingMusic: AudioKey | null | undefined;
  private listening = false;
  /** the mixer snapshot asked for last (a mixer or system made later starts there) */
  private snapshot: string | null = null;
  /** the latest plays asked for (the tests' log) */
  private readonly log: { key: AudioKey; music: boolean }[] = [];

  constructor() {
    // from the page's start: the gesture that opens the session (e.g. Connect) is the one that starts the sound
    this.listen();
    gameTime.onChange(() => {
      if (this.system) this.system.timeScale = gameTime.value;
    });
  }

  /** Plays through `assets` (a new session's). */
  use(assets: Assets): void {
    if (this.assets !== assets) this.system?.stopAll();
    this.assets = assets;
    this.system = undefined;
    this.graph = undefined;
    this.mixerLoad = undefined;
    this.pendingMusic = undefined;
    this.listen();
    if (this.ctx) this.start();
  }

  /** Stops when `assets` (an ending session's) is the one in use. */
  release(assets: Assets): void {
    if (this.assets !== assets) return;
    this.system?.stopAll();
    this.system = undefined;
    this.assets = undefined;
    if (this.timer !== undefined) clearInterval(this.timer);
    this.timer = undefined;
  }

  private listen(): void {
    if (this.listening || typeof document === "undefined") return;
    this.listening = true;
    const unlock = () => {
      this.unlock();
      if (this.ctx?.state === "running") for (const t of ["pointerdown", "keydown", "touchend"]) document.removeEventListener(t, unlock, true);
    };
    for (const t of ["pointerdown", "keydown", "touchend"]) document.addEventListener(t, unlock, true);
    onPrefsChange((p) => this.applyPrefs(p));
    if (new URLSearchParams(location.search).has("e2e")) this.expose();
  }

  /** Starts the audio context (in a gesture). */
  private unlock(): void {
    if (!this.ctx) {
      const ctx = new AudioContext();
      this.ctx = ctx;
      this.analyser = ctx.createAnalyser();
      this.analyser.fftSize = 1024;
      this.analyser.connect(ctx.destination);
      this.master = ctx.createGain();
      this.master.connect(this.analyser);
      this.clips = new ClipCache(async (key) => {
        if (!this.assets) throw new Error("no session");
        const a = await this.assets.audioClip(key);
        const buffer = await ctx.decodeAudioData(a.data.buffer.slice(a.data.byteOffset, a.data.byteOffset + a.data.byteLength) as ArrayBuffer);
        return { clip: buffer, length: buffer.duration, bytes: buffer.length * buffer.numberOfChannels * 4 };
      });
      this.start();
    }
    if (this.ctx.state === "suspended") void this.ctx.resume();
  }

  private listenerOf(ctx: AudioContext): Listener {
    if (!this.listener) {
      this.listener = new Listener(ctx);
      if (this.listenerPose) this.listener.set(...this.listenerPose);
    }
    return this.listener;
  }

  private start(): void {
    const ctx = this.ctx;
    if (!ctx || !this.assets || this.system) return;
    const assets = this.assets;
    this.system = new AudioSystem({
      voice: () => new WebVoice(ctx, (g) => this.graph?.input(g) ?? this.master!, this.listenerOf(ctx)),
      group: async (key) => {
        const data = await assets.audioGroup(key);
        if (data.mixer) await this.mixer(data.mixer);
        return data;
      },
      clip: (key) => this.clips!.get(key),
    });
    this.system.timeScale = gameTime.value;
    this.last = performance.now();
    this.timer ??= setInterval(() => {
      const now = performance.now();
      const dt = frameStep((now - this.last) / 1000);
      this.system?.tick(dt);
      this.graph?.tick(dt);
      this.last = now;
    }, TICK_MS);
    if (this.pendingMusic) void this.system.playMusic(this.pendingMusic);
    this.pendingMusic = undefined;
  }

  private mixer(key: AudioKey): Promise<void> {
    this.mixerLoad ??= (async () => {
      const data = await this.assets!.audioMixer(key);
      if (!this.ctx || !this.master) return;
      this.graph = new MixerGraph(this.ctx, data, this.master);
      this.applyPrefs(readPrefs());
      if (this.snapshot) this.graph.transitionTo(this.snapshot, 0);
    })();
    this.mixerLoad.catch(() => (this.mixerLoad = undefined));
    return this.mixerLoad;
  }

  private applyPrefs(p: Pick<Prefs, "music" | "sfx">): void {
    this.graph?.setExposed(MUSIC_VOL, p.music ? 0 : OFF_DB);
    this.graph?.setExposed(SFX_VOL, p.sfx ? 0 : OFF_DB);
  }

  /**
   * Plays a clip group as a sound (none before the player's first gesture); `source`: where the object it plays from
   * is now (null once it is gone), for a group placed in the world.
   */
  play(key: AudioKey, source: (() => Point | null) | null = null): void {
    this.record(key, false);
    void this.system?.play(key, source);
  }

  /** Placed sounds are heard from `at`, facing `forward` with `up` up (the 3D camera, each frame). */
  hearFrom(at: Point, forward: Point, up: Point): void {
    this.listenerPose = [at, forward, up];
    this.listener?.set(at, forward, up);
  }

  /** Fades out the newest play of a clip group. */
  stop(key: AudioKey): void {
    void this.system?.stop(key);
  }

  /** Fades out the newest play of a clip group if the group loops (a sound action's exit). */
  stopLooping(key: AudioKey): void {
    const sys = this.system;
    if (sys) void sys.group(key).then(async (g) => (g.loops ? sys.stop(key) : undefined), () => {});
  }

  /** Plays a clip group as the music (from the player's first gesture on). */
  playMusic(key: AudioKey): void {
    this.record(key, true);
    if (this.system) void this.system.playMusic(key);
    else this.pendingMusic = key;
  }

  stopMusic(): void {
    if (this.system) this.system.stopMusic();
    else this.pendingMusic = null;
  }

  /** Moves the mixer to its snapshot `name` (Main, Paused, Muted, PostEnv) over `seconds`. */
  transitionTo(name: string, seconds: number): void {
    this.snapshot = name;
    this.graph?.transitionTo(name, seconds);
  }

  /** Runs the sound hooks of `event` (e.g. "m_OnClick") among `hooks` (all of them without an event). */
  hooks(hooks: readonly SoundHook[] | undefined, event?: string): void {
    for (const h of hooks ?? []) {
      if (event !== undefined && h.event !== event) continue;
      if (h.call === "PlayAudio") this.play(h.group);
      else if (h.call === "StopAudio") this.stop(h.group);
      else this.playMusic(h.group);
    }
  }

  /** Loads the clip groups (and mixer) of `keys` ahead, so their first play is not late (needs a started context). */
  preload(keys: Iterable<AudioKey>): void {
    const sys = this.system;
    if (!sys) return;
    for (const k of keys) void sys.group(k).catch(() => {});
  }

  private expose(): void {
    window.__arcaneSound = {
      running: () => this.ctx?.state === "running",
      playing: () => (this.system?.playing ?? []).map((p) => ({ name: p.name, music: p.music })),
      log: async () => {
        const assets = this.assets;
        if (!assets) return [];
        const name = (key: AudioKey) => assets.audioGroup(key).then((g) => g.name, () => key);
        return Promise.all(this.log.map(async (e) => `${e.music ? "music:" : ""}${await name(e.key)}`));
      },
      level: () => {
        const a = this.analyser;
        if (!a) return 0;
        const buf = new Float32Array(a.fftSize);
        a.getFloatTimeDomainData(buf);
        return buf.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
      },
    };
  }

  private record(key: AudioKey, music: boolean): void {
    this.log.push({ key, music });
    if (this.log.length > LOG_SIZE) this.log.shift();
  }
}

/** The page's sound (one session at a time uses it). */
export const sound = new Sound();
