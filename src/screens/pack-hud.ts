// The pack opening's own counters (its HUD items along the top): a revealed currency, energy, training material or
// battle ticket flies to the counter showing that item (a free one takes it), which shows the count owned before and
// slides in from above (the view's appear offset and time, easing out), stays a while and slides back out; the view's
// tally wait after it has slid in, its label counts up to the new count over the view's tally time (with the item's
// own rise). Another fly-up to a counter on show keeps it in view for its whole stay again; one to a counter that has
// gone slides it in again. Before the first fly-up every counter waits out of view.
import type { UiNode, UiOf, UiTree } from "../ui/tree";
import { refNode, setText } from "../ui/tree";
import { pullTowardY } from "../ui/layout";
import { Ease } from "../motion/ease";
import { motion as appMotion } from "../motion/clock";
import { HudTally, tallyParams } from "../motion/hud-tally";
import { type Channel, type Motion, Sequence, tween } from "../motion/tween";
import { abbreviated } from "../ui/number-format";

/** the view's counter timings */
export interface PackHudTimes {
  /** seconds a slide in or out takes */
  appear: number;
  /** the local y a counter slides out to (and in from) */
  offsetY: number;
  /** seconds it stays in view */
  stay: number;
  /** seconds after it has slid in before it counts */
  tallyDelay: number;
  /** seconds its count takes */
  tally: number;
}

const FIELD = "_serializedFields.";

export function packHudTimes(view: UiTree): PackHudTimes {
  const n = view.root.components.find((c) => c.numberRefs?.[`${FIELD}HudItemAppearDuration`] !== undefined)?.numberRefs ?? {};
  const f = (k: string) => n[`${FIELD}${k}`] ?? 0;
  return { appear: f("HudItemAppearDuration"), offsetY: f("HudItemAppearYOffset"), stay: f("HudItemStayDuration"), tallyDelay: f("HudItemTallyStartDelay"), tally: f("HudItemTallyDuration") };
}

/**
 * How many fly-ups the pack opening view keeps, as the original's view makes them: its own fly-up and copies
 * of it up to its card slots plus its counters (MaxCards + HudItems.Count in all); a fly-up starts on the first one not
 * playing.
 */
export function packFlyupCount(view: UiTree): number {
  const maxCards = view.root.components.find((c) => c.numberRefs?.[`${FIELD}MaxCards`] !== undefined)?.numberRefs?.[`${FIELD}MaxCards`] ?? 0;
  return Math.max(1, maxCards + packHudNodes(view).length);
}

/** the view's counters, in its list's order */
export function packHudNodes(view: UiTree): UiNode[] {
  const out: UiNode[] = [];
  for (let i = 0; ; i++) {
    const n = refNode(view.root, view.root, `${FIELD}HudItems.${i}`);
    if (!n) return out;
    out.push(n);
  }
}

export class PackHudItem {
  /** the item it shows (null: free) */
  itemId: bigint | null = null;
  private readonly seq: Sequence;
  private readonly tally: HudTally;
  private readonly slide = { share: 1 };
  private next: { from: number; to: number } | null = null;

  constructor(
    readonly node: UiNode,
    private readonly times: PackHudTimes,
    clock: Motion = appMotion,
  ) {
    const label = node.find("Label");
    const component = node.components.find((c): c is UiOf<"Other"> => c.kind === "Other" && c.type === "HudItemComponent");
    this.tally = new HudTally(label, (v) => setText(label, abbreviated(v)), tallyParams(component), clock);
    const offset = times.offsetY;
    const slide: Channel<{ share: number }> = {
      size: 1,
      get: (o, out) => {
        out[0] = o.share;
      },
      set: (o, v) => {
        o.share = v[0]!;
        pullTowardY(node, { y: offset, share: o.share });
      },
    };
    // out of view until it first slides in (the slide in starts where its slide out ends)
    pullTowardY(node, { y: offset, share: 1 });
    this.seq = clock.add(
      new Sequence()
        .setAutoKill(false)
        .append(tween(this.slide, slide, [0], times.appear).setEase(Ease.OutQuint))
        .appendInterval(times.stay)
        .append(tween(this.slide, slide, [1], times.appear).setEase(Ease.OutQuint))
        .insertCallback(times.appear + times.tallyDelay, () => this.count())
        .pause(),
      "scaled",
    );
  }

  /** whether it is sliding or in view */
  get playing(): boolean {
    return this.seq.isPlaying && !this.seq.isComplete;
  }

  /**
   * Item `itemId` flies to it: its label shows `from` (the count owned before) and counts to `to` once it has slid
   * in; on show, it stays its whole stay again, else it slides in again.
   */
  fly(itemId: bigint, from: number, to: number): void {
    this.itemId = itemId;
    setText(this.node.find("Label"), abbreviated(from));
    this.next = { from, to };
    if (this.playing) this.seq.goto(this.times.appear, true);
    else {
      this.slide.share = 1;
      this.seq.restart();
    }
  }

  /** its label counts as the view's tally starts (a fly-up whose counter was already in view counts at once) */
  private count(): void {
    const n = this.next;
    if (!n) return;
    this.next = null;
    this.tally.countBetween(n.from, n.to, this.times.tally);
  }

  /** the slide ends where it is (CONTINUE: the next group) */
  complete(): void {
    this.seq.complete();
  }

  dispose(): void {
    this.seq.kill();
    this.tally.dispose();
    pullTowardY(this.node, null);
  }
}
