// The popup a promotion (one star more) opens over the unit details: the new level, the power before and now, the
// stars up to the new rarity, offense / defense / health before and now (the "now" value and its caret only where the
// stat went up; a "no stat changed" line when none did) and CONTINUE. Its sequence counts the power and stats up from
// before to now with its intro clip, and the new star grows in by the view's star timing (playCelebration). Paths start below the popup's root and were read from the v29 prefab.
import type { Loc } from "../content/loc";
import type { Unit } from "../gen/serverproto_pb";
import { grouped } from "../ui/number-format";
import { setActive, setText, type UiNode, type UiTree } from "../ui/tree";
import type { ViewSequences } from "./view-sequencer";
import { newStarSequence, starTiming } from "../motion/celebration-star";
import { motion } from "../motion/clock";
import type { Sequence } from "../motion/tween";

export const CELEBRATION_VIEW = "ui_view_unitpromotioncelebrationview";

const P = "Overlay Canvas/Parent Container";
export const CELEBRATION = {
  level: `${P}/Level Label`,
  oldPower: `${P}/Power Parent/Unit Power (Old)`,
  power: `${P}/Power Parent/Unit Power`,
  noChange: `${P}/No Stat Changed`,
  rows: { offense: `${P}/Stats Window/Offense Row`, defense: `${P}/Stats Window/Defense Row`, health: `${P}/Stats Window/Health Row` },
  /** the stars, by rarity: star i shows from rarity i + 1 */
  stars: ["Star Container/Star", ...[1, 2, 3, 4, 5, 6].map((i) => `Star Container (${i})/Star ${i}`)].map((p) => `${P}/Rarity Container/${p}`),
  continue: `${P}/Continue Button`,
} as const;

const STATS = ["offense", "defense", "health"] as const;

/** the celebration's sequencer (on the prefab's root): the stars' clip and the "now" labels counting up */
export const CELEBRATION_SEQUENCER = "UnitPromotionCelebrationView";

/**
 * Plays the celebration as the original does once its data is set: the power and the stats that went up count from
 * before to now (the sequence's tallies, grouped as the labels show them). `starShown`: called as the new star shows.
 */
export function playCelebration(seqs: ViewSequences, view: UiTree, before: Unit, after: Unit, root: UiNode = view.root, starShown: () => void = () => {}): Sequence | null {
  const at = (p: string) => view.root.find(p);
  seqs.setTally(at(CELEBRATION.power), Number(before.powerRating), Number(after.powerRating), grouped);
  // only a stat that went up shows its "now" value (bindCelebration hides the others' label): only those count
  for (const stat of STATS) if (after[stat] > before[stat]) seqs.setTally(at(CELEBRATION.rows[stat]).find("Now"), Number(before[stat]), Number(after[stat]), grouped);
  const holder = seqs.sequencers(CELEBRATION_SEQUENCER)[0];
  if (holder) seqs.play(holder);
  // the stars below the new one show; the new one grows in by the view's star timing
  const newest = Number(after.rarity) - 1;
  const star = CELEBRATION.stars[newest];
  const timing = starTiming(root);
  if (!star || !timing) return null;
  CELEBRATION.stars.forEach((p, i) => setActive(at(p), i < newest));
  const node = at(star);
  return motion.add(
    newStarSequence(node, timing, (on) => {
      setActive(node, on);
      starShown();
    }),
    "scaled",
  );
}

export function bindCelebration(view: UiTree, before: Unit, after: Unit, loc: Loc): void {
  const at = (p: string) => view.root.find(p);
  setText(at(CELEBRATION.level), loc.t("UNIT_DETAILS_LEVEL", Number(after.level)));
  setText(at(CELEBRATION.oldPower), grouped(before.powerRating));
  setText(at(CELEBRATION.power), grouped(after.powerRating));
  CELEBRATION.stars.forEach((p, i) => setActive(at(p), i < Number(after.rarity)));
  for (const stat of STATS) {
    const row = at(CELEBRATION.rows[stat]);
    const up = after[stat] > before[stat];
    setText(row.find("Before"), grouped(before[stat]));
    setText(row.find("Now"), grouped(after[stat]));
    const now = row.find("Now").component("Text");
    if (now) now.enabled = up;
    const caret = row.find("Carat").component("Image");
    if (caret) caret.enabled = up;
  }
  setActive(at(CELEBRATION.noChange), STATS.every((s) => after[s] === before[s]));
}

/** What the popup shows, read back (the test hook and the end-to-end test). */
export function celebrationTexts(view: UiTree) {
  const t = (p: string) => view.root.find(p).component("Text")?.text ?? "";
  return { level: t(CELEBRATION.level), power: [t(CELEBRATION.oldPower), t(CELEBRATION.power)], stars: CELEBRATION.stars.filter((p) => view.root.find(p).active).length };
}
