// The battle HUD's openings and how it leaves the screen while a cinematic plays, as the battle views do. Each view
// that slides in has its own opening, made once its view loads (paused, kept, on real time) and played as the view
// shows: the auto battle buttons come in from 300 to the left and the turn order from 600 to the left (0.33 s,
// out-sine), the hand's card tray from 600 below after 0.25 s (0.75 s, out-cubic). When a cinematic starts the HUD
// goes: the auto buttons and the turn order play their openings backwards (sliding out; the turn order's current-unit
// highlight off at once), the hand goes at once, the boss and expedition views and the flying texts with it (the
// texts on screen cleared, none new); when the cinematics end with the HUD to show again (battle-cinematic-bars.ts
// says when) the openings play forward, the hand shows and plays its opening from the start.
import { Ease } from "../motion/ease";
import { tween, type Motion, type Sequence } from "../motion/tween";
import { anchoredX, anchoredY } from "../motion/ui";
import { fieldNode, setActive, type UiNode, type UiTree } from "../ui/tree";

/** an opening: the view's field naming the node it moves, the axis, how far off it starts, when and how it comes */
interface Opening {
  field: string;
  axis: "x" | "y";
  offset: number;
  at: number;
  duration: number;
  ease: number;
}

/** the views' openings (their fields and numbers) */
export const OPENINGS = {
  auto: { field: "ButtonContainer", axis: "x", offset: -300, at: 0, duration: 0.33, ease: Ease.OutSine },
  turn: { field: "NextUnitsRoot", axis: "x", offset: -600, at: 0, duration: 0.33, ease: Ease.OutSine },
  hand: { field: "CardTray", axis: "y", offset: -600, at: 0.25, duration: 0.75, ease: Ease.OutCubic },
} as const satisfies Record<string, Opening>;

/** the hand view's spell tray: put 300 below as the view loads, it comes up over 0.12 s (out-sine) when shown */
export const SPELL_TRAY = { field: "SpellTrayRoot", offset: -300, duration: 0.12, ease: Ease.OutSine } as const;

/** the turn order view's field naming its current unit's highlight */
const CURRENT_UNIT_HIGHLIGHT = "CurrentUnitHighlight";

/** A view's opening as a paused, kept sequence on real time: put off at once, then back where the prefab has it. */
function opening(motion: Motion, root: UiNode, o: Opening): Sequence | null {
  const node = fieldNode(root, o.field);
  if (!node) return null;
  const channel = o.axis === "x" ? anchoredX : anchoredY;
  const from = node.rect?.anchoredPosition[o.axis] ?? node.localPosition[o.axis];
  return motion
    .sequence("unscaled")
    .setAutoKill(false)
    .pause()
    .insert(0, tween(node, channel, [from + o.offset], 0))
    .insert(o.at, tween(node, channel, [from], o.duration).setEase(o.ease));
}

export class HudOpening {
  private readonly auto: Sequence | null;
  private readonly turn: Sequence | null;
  private readonly hand: Sequence | null;
  private readonly highlight: UiNode | undefined;
  /** the highlight's state when the HUD went (it comes back as it was) */
  private highlightWas = false;
  private readonly tray: Sequence | null;
  /** the HUD is shown (not gone for a cinematic) */
  shown = true;
  /** the spell tray is up */
  trayShown = false;

  constructor(
    private readonly motion: Motion,
    trees: { auto: UiTree; turn: UiTree; hand: UiTree },
  ) {
    this.auto = opening(motion, trees.auto.root, OPENINGS.auto);
    this.turn = opening(motion, trees.turn.root, OPENINGS.turn);
    this.hand = opening(motion, trees.hand.root, OPENINGS.hand);
    this.highlight = fieldNode(trees.turn.root, CURRENT_UNIT_HIGHLIGHT);
    const tray = fieldNode(trees.hand.root, SPELL_TRAY.field);
    if (tray) {
      const pos = tray.rect ? tray.rect.anchoredPosition : tray.localPosition;
      const y = pos.y;
      pos.y = y + SPELL_TRAY.offset;
      this.tray = motion.sequence("unscaled").setAutoKill(false).pause().insert(0, tween(tray, anchoredY, [y], SPELL_TRAY.duration).setEase(SPELL_TRAY.ease));
    } else this.tray = null;
  }

  /**
   * The spell tray comes up: as a charge update leaves the spell charged to its cost (whoever's turn it is). It stays
   * up until the hand is next hidden (`hideSpellTray`).
   */
  showSpellTray(): void {
    if (this.trayShown) return;
    this.trayShown = true;
    this.tray?.playForward();
  }

  /** the hand is hidden (not the player's turn, auto battle, the battle busy): the spell tray goes down with it */
  hideSpellTray(): void {
    if (!this.trayShown) return;
    this.trayShown = false;
    this.tray?.playBackwards();
  }

  /** the views show (once loaded): their openings play */
  open(): void {
    this.auto?.playForward();
    this.turn?.playForward();
    this.hand?.restart();
  }

  /** a cinematic started (`show` false) or the cinematics ended with the HUD to show again (`show` true) */
  show(show: boolean): void {
    if (show === this.shown) return;
    this.shown = show;
    if (show) {
      this.auto?.playForward();
      this.turn?.playForward();
      if (this.highlight) setActive(this.highlight, this.highlightWas);
      // the hand's view shows again: its opening from the start
      this.hand?.restart();
      return;
    }
    this.auto?.playBackwards();
    this.turn?.playBackwards();
    if (this.highlight) {
      this.highlightWas = this.highlight.active;
      setActive(this.highlight, false);
    }
    // the hand's view hides (not drawn while the HUD is gone): its opening waits for it to show again
    this.hand?.pause();
  }

  /** the HUD's tweens go (the battle leaves) */
  dispose(): void {
    for (const s of [this.auto, this.turn, this.hand, this.tray]) s?.kill();
  }
}
