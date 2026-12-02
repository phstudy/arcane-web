// A battle's sound: once its arena is loaded, the environment's music plays (replacing the menu's) and its ambience
// layers play as sounds; they stop when the battle screen goes. The battle's speed and pause reach the clip groups
// that follow the game's time through the game's time scale (motion/time-scale.ts). The mixer moves to its Paused snapshot while the menu
// pauses the battle and back to Main when it closes (0.4 s each), to PostEnv over 3 s once the battle has ended
// (the environment's music and ambience fade, the result's own sounds stay), and back to Main as the battle leaves.
import type { AudioKey } from "../content/audio";

/** what the battle asks of the page's sound (sound.ts) */
export interface BattleSoundOut {
  playMusic(key: AudioKey): void;
  stopMusic(): void;
  play(key: AudioKey): void;
  stop(key: AudioKey): void;
  transitionTo(snapshot: string, seconds: number): void;
}

export const MENU_SNAPSHOT_S = 0.4;
export const END_SNAPSHOT_S = 3;

export class BattleAudio {
  private music: AudioKey | null = null;
  private ambience: AudioKey[] = [];
  private paused = false;
  private ended = false;
  private started = false;

  constructor(private readonly out: BattleSoundOut) {}

  /** The arena is loaded: its music and ambience start. */
  start(audio: { music: AudioKey | null; ambience: readonly AudioKey[] } | undefined): void {
    if (this.started) return;
    this.started = true;
    this.music = audio?.music ?? null;
    this.ambience = [...(audio?.ambience ?? [])];
    if (this.music) this.out.playMusic(this.music);
    for (const k of this.ambience) this.out.play(k);
  }

  /** Each frame: whether the battle is paused (the menu in a mode that pauses), whether it ended. */
  update(paused: boolean, ended: boolean): void {
    if (paused !== this.paused) {
      this.paused = paused;
      if (!this.ended) this.out.transitionTo(paused ? "Paused" : "Main", MENU_SNAPSHOT_S);
    }
    if (ended && !this.ended) {
      this.ended = true;
      this.out.transitionTo("PostEnv", END_SNAPSHOT_S);
    }
  }

  /** The battle screen goes: its music and ambience stop, the mixer goes back. */
  stop(): void {
    if (this.started) {
      if (this.music) this.out.stopMusic();
      for (const k of this.ambience) this.out.stop(k);
    }
    this.started = false;
    this.out.transitionTo("Main", MENU_SNAPSHOT_S);
  }
}
