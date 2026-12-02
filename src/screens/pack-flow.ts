// What a pack opening shows when, as the original's pack opening view runs it: the units a purchase upgraded first,
// then its Sorcery Surge progress, then its items dealt as cards a group at a time (fanned out along an arc, each card
// waiting its turn before its intro), each revealed by a tap (or by itself, when the pack says so), CONTINUE dealing
// the next group, SKIP ALL or the last group's CONTINUE showing the summary, and CONTINUE on the summary leaving. The
// helping hand points at the unrevealed cards after a while without a tap.
//
// The flow owns the order and the taps; the screen (pack-opening.ts) draws: it binds and places the cards, plays the
// view's and the cards' sequences (whose progress the flow watches) and shows what `ui` says. Time comes from
// `update(dt)`, so a test drives it with a fake clock.

/** a sequence the screen started, as the flow watches it */
export interface Playing {
  readonly done: boolean;
  /** past its duration: its exit has begun */
  readonly exiting: boolean;
}

export interface PackFlowConfig {
  /** cards at once (the view's field) */
  maxCards: number;
  /** degrees the outermost card of a full group is turned about the arc's centre (the view's field) */
  maxCardRotation: number;
  /** seconds without a tap before the helping hand shows (the view's field) */
  helpingHandDelay: number;
  /** a card's wait per place in the deal, seconds (the card's field) */
  introDelay: number;
  /** 0 the player taps each card, 1 the cards reveal by themselves, 2 straight to the summary */
  initialState: number;
  /** items dealt as cards and listed in the summary */
  items: number;
  /** units the purchase upgraded (their list shows first) */
  unitsUpgraded: number;
  /** Sorcery Surge progress lines (their panel shows before the cards) */
  hyperdriveLines: number;
}

export interface PackFlowPorts {
  /** a card shows item `item` (its index), turned `rotation` degrees about the arc's centre */
  showCard(slot: number, item: number, rotation: number): void;
  hideCard(slot: number): void;
  /** plays a card's sequence; its intro stands still for `hold` seconds once started */
  playCard(slot: number, which: "intro" | "reveal", hold: number): Playing | null;
  /** plays one of the view's sequences */
  playView(which: "handsIntro" | "nextGroup" | "allItems" | "exit"): Playing | null;
  /** a card's reveal ended: its front shows; its item flies to the counters */
  revealed(slot: number): void;
  /** the summary lists the items (their reveals one after another unless `skipReveal`) */
  showSummary(skipReveal: boolean): void;
  /** the upgraded units' list shows (their reveals one after another) */
  showUnitsUpgraded(): void;
  /** CONTINUE on the last page: the pack opening leaves */
  finish(): void;
}

/** what the view shows, for the screen to apply */
export interface PackFlowUi {
  fastForward: boolean;
  fastForwardInteractable: boolean;
  continue: boolean;
  /** "revealed / total" over the cards, when the items need more than one group */
  groupLabel: { revealed: number; total: number } | null;
  summary: boolean;
  units: boolean;
  hyperdrive: boolean;
  /** each Sorcery Surge line's opacity */
  lineAlpha: number[];
  /** the helping hand on each card */
  helpingHand: boolean[];
  /** each card shown (dealt and not hidden) */
  cards: boolean[];
}

/** seconds before the units' list or the Sorcery Surge panel shows (the original's constant) */
export const PAGE_DELAY = 1.7;
/** the Sorcery Surge lines: one more every this many seconds, each fading in over LINE_FADE */
export const LINE_STEP = 0.3;
export const LINE_FADE = 0.5;

interface Card {
  item: number;
  /** seconds the intro still waits */
  wait: number;
  intro: Playing | null;
  introWasPlaying: boolean;
  reveal: Playing | null;
  revealWasExiting: boolean;
  /** it reveals by itself once its intro ends */
  revealAuto: boolean;
  interactable: boolean;
  /** revealed: its front shows */
  front: boolean;
}

export class PackFlow {
  readonly ui: PackFlowUi;
  private readonly cards: (Card | null)[];
  private next = 0;
  private revealedCount = 0;
  private helpingHandCooldown = 0;
  private hyperdriveShown = false;
  private readonly timers: { left: number; run: () => void }[] = [];
  private handsIntro: Playing | null = null;
  private exit: Playing | null = null;
  private exitWasPlaying = false;
  private readonly fades: { line: number; wait: number; t: number }[] = [];

  constructor(
    private readonly config: PackFlowConfig,
    private readonly ports: PackFlowPorts,
  ) {
    const slots = Math.min(config.items, config.maxCards);
    this.cards = Array.from({ length: slots }, () => null);
    this.ui = {
      fastForward: true,
      fastForwardInteractable: false,
      continue: false,
      groupLabel: null,
      summary: false,
      units: false,
      hyperdrive: false,
      lineAlpha: Array.from({ length: config.hyperdriveLines }, () => 0),
      helpingHand: this.cards.map(() => false),
      cards: this.cards.map(() => false),
    };
  }

  /** the number of card widgets the deal uses */
  get slots(): number {
    return this.cards.length;
  }

  /** The pack opens: the summary at once (asked for, or nothing to deal), else the intro of the first page. */
  start(): void {
    const c = this.config;
    const deal = c.initialState === 2 ? c.unitsUpgraded > 0 : c.items > 0 || c.unitsUpgraded > 0;
    if (!deal) return this.showSummary(true);
    if (c.unitsUpgraded > 0) {
      this.ui.fastForward = false;
      this.later(PAGE_DELAY, () => {
        this.ui.units = true;
        this.ports.showUnitsUpgraded();
        this.ui.continue = true;
      });
    } else if (c.hyperdriveLines > 0) this.showHyperdrive();
    else {
      this.showNextCards();
      this.setGroupLabel();
    }
    this.handsIntro = this.ports.playView("handsIntro");
    if (!this.handsIntro) this.ui.fastForwardInteractable = true;
  }

  private later(seconds: number, run: () => void): void {
    if (seconds <= 0) run();
    else this.timers.push({ left: seconds, run });
  }

  private get allShown(): boolean {
    return this.ui.summary;
  }

  private showNextCards(): void {
    this.ui.hyperdrive = false;
    this.ui.units = false;
    const rem = this.config.items - this.next;
    if (rem <= 0) {
      this.showSummary(false);
      this.ui.groupLabel = null;
      return;
    }
    const max = this.config.maxCards;
    const k = Math.min(rem, max);
    const half = (k - 1) / 2;
    const halfMax = (max - 1) / 2;
    this.cards.forEach((_, i) => {
      if (i >= k) return this.hideCard(i);
      const t = halfMax > 0 ? (i - half) / halfMax : 0;
      const delayOffset = k === 1 ? 0 : ((t + 1) / 2) * (max - 1);
      this.showCard(i, this.next, t * this.config.maxCardRotation, delayOffset);
      this.next++;
    });
    this.helpingHandCooldown = this.config.helpingHandDelay;
    this.ports.playView("nextGroup");
  }

  private showCard(slot: number, item: number, rotation: number, delayOffset: number): void {
    this.ports.showCard(slot, item, rotation);
    const wait = this.config.introDelay * delayOffset;
    const card: Card = { item, wait, intro: null, introWasPlaying: false, reveal: null, revealWasExiting: false, revealAuto: this.config.initialState === 1, interactable: false, front: false };
    this.cards[slot] = card;
    this.ui.cards[slot] = true;
    this.ui.helpingHand[slot] = false;
    card.intro = this.ports.playCard(slot, "intro", wait);
    card.introWasPlaying = !!card.intro && !card.intro.done;
    if (!card.intro) this.introEnded(card, slot);
  }

  private hideCard(slot: number): void {
    this.cards[slot] = null;
    this.ui.cards[slot] = false;
    this.ui.helpingHand[slot] = false;
    this.ports.hideCard(slot);
  }

  private introEnded(card: Card, slot: number): void {
    card.interactable = true;
    if (card.revealAuto) this.playReveal(slot);
    card.revealAuto = false;
  }

  /** a card's reveal: only while it can be tapped */
  private playReveal(slot: number): void {
    const card = this.cards[slot];
    if (!card || !card.interactable) return;
    this.ui.helpingHand[slot] = false;
    card.interactable = false;
    card.reveal = this.ports.playCard(slot, "reveal", 0);
    card.revealWasExiting = false;
    this.revealedCount++;
    this.setGroupLabel();
    if (!card.reveal) this.revealFinished(slot);
  }

  private revealFinished(slot: number): void {
    const card = this.cards[slot];
    if (!card || card.front) return;
    card.front = true;
    this.ports.revealed(slot);
    const all = this.cards.every((c) => !c || c.front);
    if (all) {
      this.ui.continue = true;
      this.ui.fastForward = this.next < this.config.items;
    } else this.helpingHandCooldown = this.config.helpingHandDelay;
  }

  private setGroupLabel(): void {
    const total = this.config.items;
    this.ui.groupLabel = total > this.config.maxCards ? { revealed: this.revealedCount, total } : null;
  }

  private showSummary(skipReveal: boolean): void {
    this.cards.forEach((c, i) => c && this.hideCard(i));
    this.ports.playView("allItems");
    this.ui.summary = true;
    this.ui.continue = true;
    this.ui.fastForward = false;
    this.ui.groupLabel = null;
    this.ui.units = false;
    this.ui.hyperdrive = false;
    this.ports.showSummary(skipReveal);
  }

  private showHyperdrive(): void {
    this.hyperdriveShown = true;
    this.ui.units = false;
    this.ui.fastForward = false;
    this.ui.continue = false;
    this.ports.playView("nextGroup");
    this.ui.hyperdrive = true;
    const n = this.config.hyperdriveLines;
    this.later(PAGE_DELAY, () => {
      for (let i = 0; i < n; i++) this.fades.push({ line: i, wait: i * LINE_STEP, t: 0 });
      this.later(n * LINE_STEP, () => (this.ui.continue = true));
    });
  }

  // ---- taps -----------------------------------------------------------------------------------------------------

  tapCard(slot: number): void {
    this.playReveal(slot);
  }

  /** SKIP ALL */
  tapFastForward(): void {
    if (!this.ui.fastForward || !this.ui.fastForwardInteractable) return;
    this.showSummary(false);
  }

  tapContinue(): void {
    if (!this.ui.continue) return;
    if (!this.hyperdriveShown && this.config.hyperdriveLines > 0) return this.showHyperdrive();
    if (this.allShown || this.config.items < 1) {
      this.ui.continue = false;
      this.exit = this.ports.playView("exit");
      this.exitWasPlaying = !!this.exit && !this.exit.done;
      if (!this.exitWasPlaying) this.ports.finish();
      return;
    }
    this.ui.continue = false;
    this.ui.fastForward = true;
    this.showNextCards();
    this.setGroupLabel();
  }

  // ---- time -----------------------------------------------------------------------------------------------------

  /** `dt` seconds pass (after the screen's sequences stepped) */
  update(dt: number): void {
    // fades started by a timer this frame begin next frame
    for (let i = 0; i < this.fades.length; i++) {
      const f = this.fades[i]!;
      if (f.wait > 0) {
        f.wait -= dt;
        if (f.wait > 0) continue;
        f.t = -f.wait;
        f.wait = 0;
      } else f.t += dt;
      this.ui.lineAlpha[f.line] = Math.min(1, f.t / LINE_FADE);
      if (f.t >= LINE_FADE) this.fades.splice(i--, 1);
    }
    for (let i = 0; i < this.timers.length; i++) {
      const t = this.timers[i]!;
      t.left -= dt;
      if (t.left > 0) continue;
      this.timers.splice(i--, 1);
      t.run();
    }
    if (this.handsIntro?.done) {
      this.handsIntro = null;
      this.ui.fastForwardInteractable = true;
    }
    this.cards.forEach((card, slot) => {
      if (!card) return;
      if (card.wait > 0) card.wait = Math.max(0, card.wait - dt);
      if (card.wait === 0 && card.introWasPlaying && card.intro?.done) {
        card.introWasPlaying = false;
        this.introEnded(card, slot);
      }
      if (card.reveal && !card.revealWasExiting && card.reveal.exiting) {
        card.revealWasExiting = true;
        this.revealFinished(slot);
      }
    });
    if (this.helpingHandCooldown > 0 && !this.allShown) {
      this.helpingHandCooldown -= dt;
      if (this.helpingHandCooldown <= 0)
        this.cards.forEach((c, slot) => {
          if (c && !c.front && (!c.reveal || c.reveal.done)) this.ui.helpingHand[slot] = true;
        });
    }
    if (this.exitWasPlaying && this.exit?.done) {
      this.exitWasPlaying = false;
      this.ports.finish();
    }
  }

  /** the item a card shows (null: not dealt) */
  itemOf(slot: number): number | null {
    return this.cards[slot]?.item ?? null;
  }

  /** whether a card has been revealed */
  isFront(slot: number): boolean {
    return this.cards[slot]?.front ?? false;
  }
}
