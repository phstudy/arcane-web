// A victory view's fireworks: while a result view that names a firework sound is shown, the sound plays each time its
// play time runs out (the view's own fields: the clip group and the seconds between plays), the first after one
// play time from when the view shows.
import type { UiTree } from "../ui/tree";

const FIELDS = "_serializedFields";
const PLAY_TIME = `${FIELDS}.FireworkAudioPlayTimeS`;
/** the view field naming the firework clip group */
export const FIREWORK_FIELD = "FireworkAudio";

/** seconds between a view's firework sounds (null: the view has none) */
export function fireworkPlayTime(tree: UiTree): number | null {
  for (const c of tree.root.components) {
    const t = c.numberRefs?.[PLAY_TIME];
    if (t !== undefined) return t;
  }
  return null;
}

export class Fireworks {
  private shown: { bundle: string; every: number; left: number }[] = [];

  /** `play(bundle)` plays that view's firework sound */
  constructor(private readonly play: (bundle: string) => void) {}

  /** the result views shown now: those with fireworks start their countdown */
  show(trees: readonly UiTree[]): void {
    this.shown = trees.flatMap((t) => {
      const every = fireworkPlayTime(t);
      return every !== null && every > 0 ? [{ bundle: t.bundle, every, left: every }] : [];
    });
  }

  /** `dt` seconds passed */
  tick(dt: number): void {
    for (const s of this.shown) {
      s.left -= dt;
      if (s.left > 0) continue;
      this.play(s.bundle);
      s.left = s.every;
    }
  }

  stop(): void {
    this.shown = [];
  }
}
