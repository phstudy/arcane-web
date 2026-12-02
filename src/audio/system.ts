// The game's sound system, independent of how sound is output: clip groups pick their clip and play parameters, each
// play is an event (delay, fade in, play, fade out, or fade into the group's backup loop) on a voice, and the system
// keeps a fixed number of sound voices and two music voices, limits how many of one group play, lets a play take a
// lower-priority sound's voice, cross-fades the music and plays a music's backup loop. It runs on ticks (seconds since
// the last), so tests drive it with a fake clock and fake voices; web-audio.ts outputs it.
import type { AudioGroupData, AudioKey, CurveKeys } from "../content/audio";

/** a point in the world (the 3D scene's space) */
export type Point = readonly [number, number, number];

/** how a sound played from an object is placed: its clip group's 3D settings and where the object is */
export interface Placement {
  /** 0 flat … 1 fully placed */
  blend: number;
  /** 0 logarithmic, 1 linear, 2 custom (taken as logarithmic) */
  rolloff: number;
  min: number;
  max: number;
  at: Point;
}

/** What plays one clip: an output channel (the browser's: web-audio.ts). */
export interface Voice {
  /** starts `clip` at `offset` seconds, looping or not, into mixer group `mixerGroup` (null: the fallback group) */
  start(clip: unknown, offset: number, loop: boolean, mixerGroup: AudioKey | null): void;
  stop(): void;
  /** places the voice in the world (null: flat, as a sound without a source object plays) */
  place(placement: Placement | null): void;
  volume: number;
  pitch: number;
  pan: number;
  /** seconds into the clip now */
  readonly time: number;
  readonly playing: boolean;
}

/** A clip ready to play, with its length in seconds. */
export interface LoadedClip {
  clip: unknown;
  length: number;
}

export interface SystemOptions {
  /** a new voice (each event owns one for its life) */
  voice(): Voice;
  /** a clip group's data (cached by the caller or not: called once per group) */
  group(key: AudioKey): Promise<AudioGroupData>;
  /** a clip, loaded and decoded */
  clip(key: AudioKey): Promise<LoadedClip>;
  /** a number in [0, 1) */
  random?: () => number;
  /** sound voices (the device's real voices less the two music voices) */
  voices?: number;
  /** told when a group or clip could not be had */
  warn?: (msg: string) => void;
}

/** the original's real voices (its audio settings) less its two music sources */
export const SOUND_VOICES = 30;
const MUSIC_VOICES = 2;

/** An AnimationCurve's value at `t` (Hermite between keys, held outside them). */
export function evalCurve(keys: CurveKeys, t: number): number {
  const n = keys.length / 4;
  if (!n) return 1;
  if (t <= keys[0]!) return keys[1]!;
  const last = (n - 1) * 4;
  if (t >= keys[last]!) return keys[last + 1]!;
  let i = 0;
  while (i + 1 < n && keys[(i + 1) * 4]! < t) i++;
  const [t0, v0, , o0] = keys.slice(i * 4, i * 4 + 4) as [number, number, number, number];
  const [t1, v1, i1] = keys.slice(i * 4 + 4, i * 4 + 7) as [number, number, number];
  const dt = t1 - t0;
  if (dt <= 0) return v1;
  const s = (t - t0) / dt;
  const s2 = s * s;
  const s3 = s2 * s;
  return (2 * s3 - 3 * s2 + 1) * v0 + (s3 - 2 * s2 + s) * o0 * dt + (-2 * s3 + 3 * s2) * v1 + (s3 - s2) * i1 * dt;
}

/** a curve's length: its last key's time (no fade under two keys) */
export const curveLength = (keys: CurveKeys): number => (keys.length >= 8 ? keys[keys.length - 4]! : 0);

/** A clip group as it plays: its data and what it remembers between plays (the clips it just played, its place). */
export class ClipGroup {
  private readonly recent: number[] = [];
  private totalWeight = 0;
  private sequence = 0;
  private repeatLimit = 0;

  constructor(
    readonly key: AudioKey,
    readonly data: AudioGroupData,
    private readonly random: () => number,
  ) {}

  get loops(): boolean {
    return this.data.loop;
  }

  get hasBackupLoop(): boolean {
    return this.data.maxLoopCount >= 1 && this.data.backupLoop !== null;
  }

  /** before each play: the repeat limit (at most clips − 1) and the weight of the clips not just played */
  private prepare(): void {
    this.repeatLimit = Math.max(0, Math.min(this.data.randomRepeatLimit, this.data.clips.length - 1));
    this.totalWeight = this.data.clips.reduce((sum, c, i) => (this.recent.includes(i) ? sum : sum + c.weight), 0);
  }

  private range(min: number, max: number): number {
    return min + this.random() * (max - min);
  }

  /** the clip index of the next play (null: none) */
  pick(): number | null {
    this.prepare();
    const clips = this.data.clips;
    if (this.data.type === 1) {
      const i = this.sequence;
      this.sequence = (this.sequence + 1) % Math.max(1, clips.length);
      return i < clips.length ? i : null;
    }
    let i = 0;
    if (this.totalWeight > 0) {
      let r = this.range(0, this.totalWeight);
      for (i = 0; i < clips.length; i++) {
        if (this.recent.includes(i)) continue;
        r -= clips[i]!.weight;
        if (r <= 0) break;
      }
    }
    if (i >= clips.length) return null;
    if (this.repeatLimit >= 1) {
      this.recent.push(i);
      this.totalWeight -= clips[i]!.weight;
      if (this.recent.length === this.repeatLimit) this.totalWeight += clips[this.recent.shift()!]!.weight;
    }
    return i;
  }

  volume = () => this.range(...this.data.volume);
  pitch = () => this.range(...this.data.pitch);
  pan = () => this.range(...this.data.pan);
  delay = () => this.range(...this.data.delay);

  /** where in a clip of `length` seconds a play starts */
  startTime(length: number): number {
    if (this.data.startTimeType === 1) return this.range(0, length);
    if (this.data.startTimeType === 2 && this.data.startTimes.length) return this.data.startTimes[Math.floor(this.random() * this.data.startTimes.length)] ?? 0;
    return 0;
  }
}

export const enum State {
  Stopped,
  Delay,
  FadeIn,
  Playing,
  FadeOut,
  FadeOutIntoBackupLoop,
  /** waiting for its clip to load (the original has its clips loaded before it plays) */
  Loading,
}

/** One play of a clip group on a voice. */
export class AudioEvent {
  state = State.Stopped;
  group: ClipGroup | null = null;
  private timer = 0;
  private initialVolume = 1;
  private initialPitch = 1;
  private timeScale = 1;
  private fadeIn: CurveKeys = [];
  private fadeOut: CurveKeys = [];
  private fadeInDuration = 0;
  private fadeOutDuration = 0;
  private fadeOutToBackupDuration = 0;
  private clip: LoadedClip | null = null;
  private loop = false;
  private offset = 0;
  /** a newer play of this event: the older one's loading clip is dropped */
  private generation = 0;
  /** where the object the sound plays from is now (none: a flat sound) */
  private source: (() => Point | null) | null = null;

  constructor(readonly voice: Voice) {}

  get isFadingOut(): boolean {
    return this.state === State.FadeOut;
  }

  reset(): void {
    this.generation++;
    this.voice.stop();
    this.state = State.Stopped;
    this.group = null;
    this.clip = null;
    this.source = null;
  }

  /**
   * Plays `group` (its clip loaded by `load`); `fromBackupLoop`: fade in by the group's from-backup-loop curve;
   * `source`: where the object it plays from is (each tick: the sound follows it, placed by the group's 3D settings).
   */
  play(group: ClipGroup, load: (key: AudioKey) => Promise<LoadedClip>, warn: (m: string) => void, fromBackupLoop = false, source: (() => Point | null) | null = null): void {
    const gen = ++this.generation;
    this.voice.stop();
    this.group = group;
    this.source = group.data.spatialBlend > 0 ? source : null;
    this.place();
    const index = group.pick();
    const clipKey = index === null ? null : group.data.clips[index]!.clip;
    this.voice.volume = group.volume();
    this.voice.pitch = group.pitch();
    this.voice.pan = group.pan();
    this.loop = group.data.loop;
    if (!clipKey) {
      warn(`no clip could be set for clip group ${group.data.name}`);
      this.state = State.Stopped;
      return;
    }
    this.initialPitch = this.voice.pitch;
    this.timeScale = 1;
    this.fadeIn = fromBackupLoop ? group.data.fadeInFromBackupLoop : group.data.fadeIn;
    this.fadeInDuration = curveLength(this.fadeIn);
    this.fadeOut = group.data.fadeOut;
    this.fadeOutDuration = curveLength(this.fadeOut);
    if (group.hasBackupLoop) this.fadeOutToBackupDuration = curveLength(group.data.fadeOutToBackupLoop);
    const delay = group.delay();
    this.state = State.Loading;
    this.clip = null;
    load(clipKey).then(
      (clip) => {
        if (gen !== this.generation) return;
        this.clip = clip;
        this.offset = group.startTime(clip.length);
        if (delay > 0) {
          this.state = State.Delay;
          this.timer = delay;
        } else this.startFadeInAndPlay();
      },
      (e: unknown) => {
        if (gen !== this.generation) return;
        warn(`clip group ${group.data.name}: ${e instanceof Error ? e.message : String(e)}`);
        this.state = State.Stopped;
      },
    );
  }

  private startFadeInAndPlay(): void {
    this.timer = 0;
    this.initialVolume = this.voice.volume;
    if (this.fadeInDuration > 0) {
      this.state = State.FadeIn;
      this.voice.volume = evalCurve(this.fadeIn, 0) * this.initialVolume;
    } else this.state = State.Playing;
    if (!this.voice.playing && this.clip) this.voice.start(this.clip.clip, this.offset, this.loop, this.group?.data.mixerGroup ?? null);
  }

  startFadeOut(): void {
    if (this.state === State.Loading) {
      this.reset();
      return;
    }
    this.state = State.FadeOut;
    this.timer = 0;
    this.initialVolume = this.voice.volume;
  }

  private startFadeOutIntoBackupLoop(): void {
    this.fadeOut = this.group?.data.fadeOutToBackupLoop ?? [];
    this.fadeOutDuration = curveLength(this.fadeOut);
    this.state = State.FadeOutIntoBackupLoop;
    this.timer = 0;
    this.initialVolume = this.voice.volume;
  }

  /** the voice placed where its source object is now (flat without one, or once the object is gone) */
  private place(): void {
    const at = this.source?.() ?? null;
    const d = this.group?.data;
    this.voice.place(at && d ? { blend: d.spatialBlend, rolloff: d.rolloff, min: d.distance[0], max: d.distance[1], at } : null);
  }

  /** Advances `dt` seconds (`scaledDt` and `timeScale`: the game's time, for a group that follows it). */
  tick(dt: number, scaledDt = dt, timeScale = 1): void {
    if (this.state === State.Stopped || this.state === State.Loading || !this.group) return;
    if (this.source) this.place();
    if (this.group.data.timeScaled) {
      dt = scaledDt;
      if (this.timeScale !== timeScale) {
        this.voice.pitch = this.initialPitch * timeScale;
        this.timeScale = timeScale;
      }
    }
    const length = this.clip?.length ?? 0;
    switch (this.state) {
      case State.Delay:
        this.timer -= dt;
        if (this.timer < 0) this.startFadeInAndPlay();
        break;
      case State.FadeIn:
        this.timer += dt;
        this.voice.volume = evalCurve(this.fadeIn, this.timer) * this.initialVolume;
        if (this.timer > this.fadeInDuration) {
          this.state = State.Playing;
          this.timer = 0;
        }
        break;
      case State.Playing:
        if (this.loop) {
          if (!this.group.hasBackupLoop) break;
          this.timer += dt;
          const loops = Math.floor((this.timer + this.fadeInDuration) / length);
          if (loops === this.group.data.maxLoopCount - 1 && length - this.voice.time <= this.fadeOutToBackupDuration) this.startFadeOutIntoBackupLoop();
        } else if (this.fadeOutDuration > 0 && length - this.voice.time <= this.fadeOutDuration) this.startFadeOut();
        else if (!this.voice.playing) this.state = State.Stopped;
        break;
      case State.FadeOut:
      case State.FadeOutIntoBackupLoop:
        this.timer += dt;
        if (this.timer >= this.fadeOutDuration) {
          this.state = State.Stopped;
          this.voice.stop();
        } else this.voice.volume = evalCurve(this.fadeOut, this.timer) * this.initialVolume;
        break;
    }
  }
}

/** The sound and music voices and who plays on them. */
export class AudioSystem {
  private readonly free: AudioEvent[] = [];
  private readonly active: AudioEvent[] = [];
  private readonly freeMusic: AudioEvent[] = [];
  private readonly activeMusic: AudioEvent[] = [];
  private readonly groups = new Map<AudioKey, Promise<ClipGroup>>();
  private readonly random: () => number;
  private readonly warn: (msg: string) => void;
  /** the game's time scale, for groups that follow it */
  timeScale = 1;

  constructor(private readonly options: SystemOptions) {
    this.random = options.random ?? Math.random;
    this.warn = options.warn ?? ((m) => console.warn(m));
    for (let i = options.voices ?? SOUND_VOICES; i > 0; i--) this.free.push(new AudioEvent(options.voice()));
    for (let i = MUSIC_VOICES; i > 0; i--) this.freeMusic.push(new AudioEvent(options.voice()));
  }

  /** sounds and music playing (or waiting to) */
  get counts(): { sounds: number; music: number } {
    return { sounds: this.active.length, music: this.activeMusic.length };
  }

  /** the clip groups playing now, music first */
  get playing(): { key: AudioKey; name: string; music: boolean; state: State }[] {
    const row = (music: boolean) => (e: AudioEvent) => ({ key: e.group?.key ?? "", name: e.group?.data.name ?? "", music, state: e.state });
    return [...this.activeMusic.map(row(true)), ...this.active.map(row(false))];
  }

  /** A clip group, its data loaded once (a failed load is tried again next time). */
  group(key: AudioKey): Promise<ClipGroup> {
    let g = this.groups.get(key);
    if (!g) {
      g = this.options.group(key).then((data) => new ClipGroup(key, data, this.random));
      this.groups.set(key, g);
      g.catch(() => this.groups.delete(key));
    }
    return g;
  }

  private readonly load = (key: AudioKey) => this.options.clip(key);

  /** Plays a clip group as a sound (`source`: where the object it plays from is, for a group placed in the world). */
  async play(key: AudioKey, source: (() => Point | null) | null = null): Promise<void> {
    const group = await this.group(key).catch((e: unknown) => this.failed(key, e));
    if (group) this.playGroup(group, source);
  }

  private failed(key: AudioKey, e: unknown): null {
    this.warn(`clip group ${key}: ${e instanceof Error ? e.message : String(e)}`);
    return null;
  }

  private playGroup(group: ClipGroup, source: (() => Point | null) | null): void {
    if (this.limited(group)) return;
    if (!this.free.length && !this.evict(group)) return;
    const e = this.free.pop()!;
    this.active.push(e);
    e.play(group, this.load, this.warn, false, source);
  }

  /** over the group's play limit: drops the play (true), or stops the oldest of it to make room */
  private limited(group: ClipGroup): boolean {
    const limit = group.data.limitCount;
    if (limit < 1) return false;
    const same = this.active.filter((e) => e.group === group);
    if (same.length < limit) return false;
    if (group.data.limitType !== 1) return true;
    this.remove(this.active.indexOf(same[0]!));
    return false;
  }

  /** takes the voice of the oldest sound of no higher priority; false when there is none */
  private evict(group: ClipGroup): boolean {
    const i = this.active.findIndex((e) => (e.group?.data.priority ?? 0) <= group.data.priority);
    if (i < 0) return false;
    this.remove(i);
    return true;
  }

  private remove(i: number): void {
    const [e] = this.active.splice(i, 1);
    if (!e) return;
    e.reset();
    this.free.push(e);
  }

  /** Fades out the newest play of a clip group. */
  async stop(key: AudioKey): Promise<void> {
    const group = await this.group(key).catch(() => null);
    for (let i = this.active.length - 1; i >= 0; i--) {
      if (this.active[i]!.group !== group) continue;
      this.active[i]!.startFadeOut();
      return;
    }
  }

  /** Plays a clip group as the music: the music playing fades out, unless it is this group (or its backup loop). */
  async playMusic(key: AudioKey): Promise<void> {
    const group = await this.group(key).catch((e: unknown) => this.failed(key, e));
    if (!group) return;
    const backup = group.data.backupLoop;
    let found = false;
    for (const e of this.activeMusic) {
      if (e.group === group || (backup !== null && e.group?.key === backup)) {
        if (e.isFadingOut) e.play(group, this.load, this.warn);
        found = true;
      } else e.startFadeOut();
    }
    if (!found) this.startMusic(group, false);
  }

  private startMusic(group: ClipGroup, fromBackupLoop: boolean): void {
    if (!this.freeMusic.length) this.removeMusic(0);
    const e = this.freeMusic.pop();
    if (!e) return;
    this.activeMusic.push(e);
    e.play(group, this.load, this.warn, fromBackupLoop);
  }

  private removeMusic(i: number): void {
    const [e] = this.activeMusic.splice(i, 1);
    if (!e) return;
    e.reset();
    this.freeMusic.push(e);
  }

  /** Fades out all music. */
  stopMusic(): void {
    for (const e of this.activeMusic) e.startFadeOut();
  }

  /** Stops everything at once (the session ends). */
  stopAll(): void {
    while (this.active.length) this.remove(0);
    while (this.activeMusic.length) this.removeMusic(0);
  }

  /** Advances the plays by `dt` seconds of real time. */
  tick(dt: number): void {
    const scaled = dt * this.timeScale;
    for (let i = this.active.length - 1; i >= 0; i--) {
      const e = this.active[i]!;
      e.tick(dt, scaled, this.timeScale);
      if (e.state === State.Stopped) this.remove(i);
    }
    const toBackup: ClipGroup[] = [];
    for (let i = this.activeMusic.length - 1; i >= 0; i--) {
      const e = this.activeMusic[i]!;
      const was = e.state;
      e.tick(dt, scaled, this.timeScale);
      if (was !== State.FadeOutIntoBackupLoop && e.state === State.FadeOutIntoBackupLoop && e.group) toBackup.push(e.group);
      if (e.state === State.Stopped) this.removeMusic(i);
    }
    for (const g of toBackup) {
      const backup = g.data.backupLoop;
      if (backup)
        void this.group(backup)
          .then((b) => this.startMusic(b, true))
          .catch((e: unknown) => this.failed(backup, e));
    }
  }
}
