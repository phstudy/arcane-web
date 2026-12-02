// The turn timer's fuses (the turn order view's "Turn Fuse Root"): in battles whose turns expire (the battle server
// names each turn's duration), a fuse burns down over a turn's last seconds — the player's fuse on the player's own
// turns, the opponent's on the other side's. It appears once the turn has run a moment, burns from the view's
// activation time on (or the whole turn when it is shorter) and always keeps a sliver unburnt.
import type { UiNode, UiTree } from "../ui/tree";

const ROOT = "Overlay Canvas/Turn Fuse Root";
export const FUSE = {
  root: ROOT,
  player: `${ROOT}/Player Turn Fuse Root`,
  opponent: `${ROOT}/Opponent Turn Fuse Root`,
  /** below each fuse root: the burning part, slid out as it burns */
  fuse: "Fuse",
} as const;

export interface FuseSettings {
  /** the fuse burns over the turn's last this many seconds */
  activateSecondsLeft: number;
  /** it shows once the turn has run this long */
  delayShowS: number;
  /** the share always left unburnt */
  minFill: number;
  /** taken off the turn's duration (the server's expiry arrives a little late) */
  fudgeS: number;
}

/** the view's settings (its serialized fields), with the v29 prefab's values when one is missing */
export function fuseSettings(view: UiTree): FuseSettings {
  const n = view.root.components.find((c) => c.numberRefs?.["_serializedFields.TurnFuseActivateSecondsLeft"] !== undefined)?.numberRefs ?? {};
  return {
    activateSecondsLeft: n["_serializedFields.TurnFuseActivateSecondsLeft"] ?? 60,
    delayShowS: n["_serializedFields.TurnFuseDelayShowDurationS"] ?? 0.5,
    minFill: n["_serializedFields.TurnFuseMinFill"] ?? 0.01,
    fudgeS: n["_serializedFields.TurnExpiredVisualFudgeFactorS"] ?? 0.33,
  };
}

/** One turn's timer: started by the turn, run down in real time. */
export class TurnTimer {
  private duration = 0;
  private left = 0;
  /** the turn is the local player's */
  mine = false;

  constructor(private readonly s: FuseSettings) {}

  /** a turn started that expires in `expiresS` seconds (0: it does not expire) */
  start(expiresS: number, mine: boolean): void {
    this.duration = expiresS > this.s.fudgeS ? expiresS - this.s.fudgeS : expiresS;
    this.left = this.duration;
    this.mine = mine;
  }

  /** no turn runs (the battle ended) */
  stop(): void {
    this.duration = 0;
    this.left = 0;
  }

  advance(dt: number): void {
    if (this.duration > 0) this.left -= dt;
  }

  /** how much of the fuse burnt, 0 … 1 − minFill */
  burnt(): number {
    if (this.duration <= 0) return 0;
    const over = Math.min(this.duration, this.s.activateSecondsLeft);
    return Math.min(Math.max(1 - this.left / over, 0), 1 - this.s.minFill);
  }

  /** the fuse shows: an expiring turn in its last seconds, after its first moment */
  shown(): boolean {
    return this.duration > 0 && this.left <= this.s.activateSecondsLeft && this.duration - this.left > this.s.delayShowS;
  }
}

/** The fuses of the turn order view (nodes looked up once); `apply` binds a frame. */
export class FuseView {
  private readonly player: UiNode;
  private readonly opponent: UiNode;
  private readonly playerFuse: UiNode;
  private readonly opponentFuse: UiNode;

  constructor(view: UiTree) {
    this.player = view.root.find(FUSE.player);
    this.opponent = view.root.find(FUSE.opponent);
    this.playerFuse = this.player.find(FUSE.fuse);
    this.opponentFuse = this.opponent.find(FUSE.fuse);
  }

  /** `widthOf` gives a fuse's laid width (its full length) */
  apply(t: TurnTimer, widthOf: (n: UiNode) => number | undefined): void {
    const shown = t.shown();
    this.player.active = shown && t.mine;
    this.opponent.active = shown && !t.mine;
    if (!shown) return;
    const fuse = t.mine ? this.playerFuse : this.opponentFuse;
    const w = widthOf(fuse);
    if (fuse.rect && w !== undefined) fuse.rect.anchoredPosition.x = -w * t.burnt();
  }
}

/** the view has the fuses (a stripped-down view, e.g. a test's, may not) */
export function hasFuses(view: UiTree): boolean {
  try {
    view.root.find(FUSE.player).find(FUSE.fuse);
    view.root.find(FUSE.opponent).find(FUSE.fuse);
    return true;
  } catch {
    return false;
  }
}
