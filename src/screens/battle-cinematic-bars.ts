// The health bars around the battle's cinematics: every bar goes when a cinematic starts; when one ends they all come
// back (those a sequence hid as well) only if no other cinematic is waiting or playing: not when one follows at once
// (an encounter's entry before its boss cinematic), not while another one asked for meanwhile is still to end, and
// not after the battle's end cinematic.
export class CinematicBars {
  /** the bars are hidden by a cinematic */
  hidden = false;
  /** cinematics started and not yet ended */
  private playing = 0;

  constructor(
    /** every bar shown again (a sequence's hidden ones too) */
    private readonly showAll: () => void,
  ) {}

  started(): void {
    this.playing++;
    this.hidden = true;
  }

  /** `more`: another cinematic follows at once; `battleEnd`: the battle's end cinematic */
  ended(more: boolean, battleEnd: boolean): void {
    this.playing = Math.max(0, this.playing - 1);
    if (more || battleEnd || this.playing > 0) return;
    this.hidden = false;
    this.showAll();
  }
}
