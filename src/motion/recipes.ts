// Sequences the original builds in its code (not in prefab data) for its views, with its timings and eases. Screens
// bind them to their views' nodes; the durations live here, not in the screens.
import type { UiNode } from "../ui/tree";
import { Ease, evaluate } from "./ease";
import { LoopType, Sequence, tween, type Channel, type Tweener } from "./tween";
import { alpha, anchoredPosition, anchoredY, groupAlpha, height, punch, scale, width } from "./ui";

/** the flying alert's rise (canvas units) and its timings */
const ALERT_RISE = 70;
const ALERT_RISE_S = 1.4;
const ALERT_FADE_AT_S = 0.8;
const ALERT_FADE_S = 0.6;

/**
 * The flying alert (why a card was not cast): its group shows at once, rises to 70 units above its start over 1.4 s
 * (out cubic) and fades out from 0.8 s over 0.6 s (the default ease). Kept and paused: restart it to show an alert.
 */
export function flyingAlert(group: UiNode): Sequence {
  const rise = tween(group, anchoredPosition, [0, ALERT_RISE], ALERT_RISE_S).setEase(Ease.OutCubic);
  // the rise moves only y: x stays where the group is
  rise.axis = 1;
  return new Sequence()
    .setAutoKill(false)
    .insert(0, tween(group, groupAlpha, [1], 0))
    .insert(ALERT_FADE_AT_S, tween(group, groupAlpha, [0], ALERT_FADE_S))
    .insert(0, rise)
    .pause();
}

/** the alert text view's own timing fields: seconds before the fade, seconds of the fade, units risen a second */
export interface AlertTextTiming {
  fadeOutDelay: number;
  fadeOutDuration: number;
  moveSpeed: number;
}

/**
 * The alert text (a short line over the screen): its canvas group shows at once and fades out after the view's fade
 * delay over its fade duration (the default ease), while its root rises to (delay + duration) × speed over the same
 * time (out cubic). Kept and paused: restart it to show an alert.
 */
export function alertTextSequence(group: UiNode, root: UiNode, t: AlertTextTiming): Sequence {
  const total = t.fadeOutDelay + t.fadeOutDuration;
  const rise = tween(root, anchoredPosition, [0, total * t.moveSpeed], total).setEase(Ease.OutCubic);
  rise.axis = 1;
  return new Sequence()
    .setAutoKill(false)
    .insert(0, tween(group, groupAlpha, [1], 0))
    .insert(t.fadeOutDelay, tween(group, groupAlpha, [0], t.fadeOutDuration))
    .insert(0, rise)
    .pause();
}

/** a raid enemy card's status label timing (its RaidEnemyInfo's fields) */
export interface EnemyStatusTiming {
  fadeOutDelay: number;
  fadeOutDuration: number;
  /** the anchored y it rises to */
  moveToY: number;
}

/**
 * A raid enemy card's status (DEFEATED) when the card is tapped: shown at once, faded out after its delay over its
 * duration, while it rises to its y over the whole time (out cubic). Kept to be restarted; paused until then.
 */
export function enemyStatusSequence(label: UiNode, t: EnemyStatusTiming): Sequence {
  const total = t.fadeOutDelay + t.fadeOutDuration;
  return new Sequence()
    .setAutoKill(false)
    .insert(0, tween(label, alpha, [1], 0))
    .insert(t.fadeOutDelay, tween(label, alpha, [0], t.fadeOutDuration))
    .insert(0, tween(label, anchoredY, [t.moveToY], total).setEase(Ease.OutCubic))
    .pause();
}

/** when each star of a campaign battle's new count shows (1st, 2nd, 3rd), and its scale punch */
const STAR_AT = [0.5, 0.8, 1.1];
const STAR_PUNCH = { by: 2, duration: 0.3, vibrato: 10, elasticity: 0.5 };

/**
 * A campaign battle's new stars appearing: star i shows at its time (0.5, 0.8, 1.1 s) and punches its scale (2, 0.3 s,
 * vibrato 10, elasticity 0.5). `show` turns a star on.
 */
export function starReveal(stars: readonly UiNode[], show: (star: UiNode) => void): Sequence {
  const s = new Sequence();
  stars.forEach((star, i) => {
    const at = STAR_AT[Math.min(i, STAR_AT.length - 1)]!;
    s.insertCallback(at, () => show(star)).insert(at, punch(star, scale, [STAR_PUNCH.by, STAR_PUNCH.by], STAR_PUNCH.duration, STAR_PUNCH.vibrato, STAR_PUNCH.elasticity));
  });
  return s;
}

/** the battle activity toast's fly-out: from and to (anchored x, canvas units), its timings */
const TOAST_FROM_X = 650;
const TOAST_TO_X = 42;
const TOAST_IN_S = 0.5;
const TOAST_HOLD_S = 3.5;
const TOAST_FADE_S = 1;

/**
 * The battle activity toast flying in: its root jumps to x 650 and slides to 42 over 0.5 s while its group fades in
 * (out cubic), holds, and fades out over 1 s from 3.5 s (linear). Kept and paused: restart it to show a toast.
 */
export function activityToastFlyOut(root: UiNode, group: UiNode): Sequence {
  const jump = tween(root, anchoredPosition, [TOAST_FROM_X, 0], 0);
  const slide = tween(root, anchoredPosition, [TOAST_TO_X, 0], TOAST_IN_S).setEase(Ease.OutCubic);
  jump.axis = 0;
  slide.axis = 0;
  return new Sequence()
    .setAutoKill(false)
    .insert(0, jump)
    .insert(0, slide)
    .insert(0, tween(group, groupAlpha, [0], 0))
    .insert(0, tween(group, groupAlpha, [1], TOAST_IN_S).setEase(Ease.OutCubic))
    .insert(TOAST_HOLD_S, tween(group, groupAlpha, [0], TOAST_FADE_S).setEase(Ease.Linear))
    .pause();
}

/** the high score toast's reveal: from 1 s the name fades out over 0.75 s while "new high score" springs to full size over 0.6 s */
const NEW_SCORE_AT_S = 1;
const NAME_FADE_S = 0.75;
const NEW_SCORE_GROW_S = 0.6;

/**
 * The activity toast's new high score: at 1 s the activity name fades out over 0.75 s and the new-score label scales
 * to 1 over 0.6 s (out elastic), from where the caller put it (scale 0). Kept and paused: restart it on each score.
 */
export function newHighScore(name: UiNode, newScore: UiNode): Sequence {
  return new Sequence()
    .setAutoKill(false)
    .insert(NEW_SCORE_AT_S, tween(name, alpha, [0], NAME_FADE_S))
    .insert(NEW_SCORE_AT_S, tween(newScore, scale, [1, 1], NEW_SCORE_GROW_S).setEase(Ease.OutElastic))
    .pause();
}

/** the friendly brawl invite banner's own fields: its box's closed and open heights, its slide time, its hold */
export interface InviteBannerTiming {
  closed: number;
  open: number;
  slide: number;
  hold: number;
}

/**
 * the banner view's three parts: the invite's box and the friend-online box open by their height, the in-battle
 * indicator by its width; each has its own closed / open sizes among the view's fields
 */
export type BannerPart = "invite" | "online" | "inBattle";
const BANNER_SIZE_FIELDS: Record<BannerPart, string> = { invite: "MessageBoxHeight", online: "PlayerOnlineHeight", inBattle: "InGameMessageWidth" };

/** the banner view's timing fields for one of its parts (on its root's view component), null when it has none */
export function inviteBannerTiming(view: UiNode, part: BannerPart = "invite"): InviteBannerTiming | null {
  const n = view.components.find((c) => c.numberRefs?.["_serializedFields.MessageDisplayDuration"] !== undefined)?.numberRefs;
  if (!n) return null;
  const f = (k: string) => n[`_serializedFields.${k}`] ?? 0;
  const size = BANNER_SIZE_FIELDS[part];
  return { closed: f(`${size}.min`), open: f(`${size}.max`), slide: f("duration"), hold: f("MessageDisplayDuration") };
}

/** the size a banner part opens by */
const bannerChannel = (part: BannerPart) => (part === "inBattle" ? width : height);

/**
 * A banner part: it opens (its height, or the in-battle indicator's width, to its open size over the slide time, the
 * default ease), holds, closes the same way after the hold, and the banner ends a hold and a slide after that (the
 * original's timeline: the closing starts at the hold, the end comes a hold plus a slide later).
 */
export function inviteBannerSequence(box: UiNode, t: InviteBannerTiming, part: BannerPart = "invite"): Sequence {
  const size = bannerChannel(part);
  return new Sequence()
    .insert(0, tween(box, size, [t.open], t.slide))
    .insert(t.hold, tween(box, size, [t.closed], t.slide))
    .insertCallback(t.hold + t.hold + t.slide, () => {});
}

/** The invite banner dismissed: its box closes over the slide time. */
export function inviteBannerClose(box: UiNode, t: InviteBannerTiming): Tweener<UiNode> {
  return tween(box, height, [t.closed], t.slide);
}

/** seconds a battle guide message's smooth pause takes to slow the battle down to a stop */
export const PAUSE_RAMP_S = 2;

/**
 * The battle's time scale a guide message's pause asks `t` real seconds after it began: 0 at once, or (smooth) from
 * `from` down to 0 over PAUSE_RAMP_S (out quad).
 */
export function pauseScale(smooth: boolean, from: number, t: number): number {
  if (!smooth) return 0;
  return from * (1 - evaluate(Ease.OutQuad, Math.min(t, PAUSE_RAMP_S), PAUSE_RAMP_S));
}

/** the tower's progression chest: its rewards (the pack opening) follow this long after its opening starts (seconds) */
export const TOWER_CHEST_REWARDS_S = 2;

/** the store card's bundle description icon pulse: a punch to 1.5× scale over 1 s (no vibrato) after 4 s, for ever */
export const MAGIC_LEAP_PULSE = { delay: 4, by: 0.5, duration: 1, vibrato: 0, elasticity: 1 } as const;

/** The bundle description icon's pulse (kept and looping; its loop is `MAGIC_LEAP_PULSE.delay + duration` long). */
export function magicLeapPulse(icon: UiNode): Sequence {
  const p = MAGIC_LEAP_PULSE;
  return new Sequence()
    .setAutoKill(false)
    .append(punch(icon, scale, [p.by, p.by], p.duration, p.vibrato, p.elasticity).setDelay(p.delay))
    .setLoops(-1);
}

/** the store view's page row scroll to a page: half a second, by the wrapped scroll rect's smooth step */
const PAGE_SCROLL_S = 0.5;
/** the events list scrolled to a group (a deep link to a group that needs activating), as the original times it */
export const EVENT_GROUP_SCROLL_S = 0.6;

/** Mathf.SmoothStep's curve, as the wrapped scroll rect's auto scroller moves by it */
const smoothStep = (t: number, d: number): number => {
  const x = Math.min(1, Math.max(0, d > 0 ? t / d : 1));
  return x * x * (3 - 2 * x);
};

/** A scroll rect's offset (canvas units) as a tween value. */
export interface OffsetScroll {
  readonly offset: number;
  to(offset: number): boolean;
}

const SCROLL_OFFSET: Channel<OffsetScroll> = {
  size: 1,
  get: (s, out) => void (out[0] = s.offset),
  set: (s, v) => void s.to(v[0]!),
};

/**
 * A wrapped scroll rect scrolling to an index (the store's page row to the page shown,
 * half a second): from where it stands to offset `to` in `seconds`, by the smooth step.
 */
export function scrollToIndex(scroll: OffsetScroll, to: number, seconds = PAGE_SCROLL_S): Tweener<OffsetScroll> {
  return tween(scroll, SCROLL_OFFSET, [to], seconds).setCustomEase(smoothStep);
}

/** the stamp card panel's timings (seconds): a stamp landing; between stamps; a new card's slot coming in (times its place) */
const STAMP_S = 0.23;
const STAMP_GAP_S = 0.4;
const SLOT_IN_S = 0.13;
/** after an "added" line; after a special slot's reward is added; per stamped slot for the bar; per slot left before folding */
const STAMP_ALERT_S = 1.2;
const STAMP_SLOT_REWARD_S = 1.3;
const STAMP_PER_STAMPED_S = 0.2;
const STAMP_PER_LEFT_S = 0.15;
/** the bar and the count run to a new amount */
export const STAMP_PROGRESS_S = 0.5;

/** What the stamp card's reward sequence does at each step (the panel binds them). */
export interface StampCardSteps {
  /** the card bound; the panel unfolds when it shows something new */
  init(): void;
  /** the panel's slide time (the view's field) */
  slide: number;
  /** slots `from`..`to` are stamped now (to < from: none) */
  from: number;
  to: number;
  /** the slots stamped after it, and the slots left after the last stamped now */
  stamped: number;
  left: number;
  stampAt(slot: number, duration: number, delay: number): void;
  /** the "added" lines: a special slot's reward, the cumulative reward, the chest (each only when there is one) */
  slotAlert: (() => void) | null;
  addSlotReward(): void;
  tally(): void;
  cumulativeAlert: (() => void) | null;
  addCumulative(): void;
  chestAlert: (() => void) | null;
  openChest(): void;
  fold(): void;
}

/**
 * The stamp card's reward sequence as the original's store plays it: init (and unfold), after the slide the stamps
 * land one after the other, a special slot's reward said and added, the bar and the count run, the cumulative reward
 * said and added, a full card's chest said and opened, then (a beat per slot left) the panel folds.
 */
export function stampCardSequence(s: StampCardSteps): Sequence {
  const seq = new Sequence().appendCallback(() => s.init());
  seq.appendInterval(s.slide);
  seq.appendCallback(() => {
    for (let i = s.from, delay = 0; i <= s.to; i++, delay += STAMP_S) s.stampAt(i, STAMP_S, delay);
  });
  seq.appendInterval(Math.abs((s.to - s.from) * STAMP_GAP_S));
  if (s.slotAlert) seq.appendCallback(s.slotAlert).appendInterval(STAMP_ALERT_S);
  seq.appendCallback(() => s.addSlotReward());
  seq.appendInterval(s.slotAlert ? STAMP_SLOT_REWARD_S : 0);
  seq.appendCallback(() => s.tally());
  seq.appendInterval(s.stamped * STAMP_PER_STAMPED_S);
  if (s.cumulativeAlert) seq.appendCallback(s.cumulativeAlert).appendInterval(STAMP_ALERT_S);
  seq.appendCallback(() => s.addCumulative());
  seq.appendInterval(s.cumulativeAlert ? STAMP_ALERT_S : 0);
  if (s.chestAlert) seq.appendCallback(s.chestAlert).appendInterval(STAMP_ALERT_S);
  seq.appendCallback(() => s.openChest());
  seq.appendInterval(s.left * STAMP_PER_LEFT_S);
  seq.appendCallback(() => s.fold());
  return seq;
}

/** A stamp landing on its slot: from large and clear it shrinks to its size (in circ) and shows, after `delay`. */
export function stampLanding(stamp: UiNode, duration: number, delay: number): Sequence {
  return new Sequence().insert(delay, tween(stamp, scale, [1, 1], duration).setEase(Ease.InCirc)).insert(delay, tween(stamp, alpha, [1], 0));
}

/** the scale a stamp waits at before it lands */
export const STAMP_WAIT_SCALE = 2.5;

/** A new card's slot `index` scaling in (in circ), each a beat after the one before. */
export function stampSlotIn(slot: UiNode, index: number): Tweener<UiNode> {
  return tween(slot, scale, [1, 1], SLOT_IN_S).setEase(Ease.InCirc).setDelay(SLOT_IN_S * (index + 1));
}

/** one of a view's title entry tweens (its prefab's TitleTweens entry): the canvas groups it brings in, and how */
export interface TitleTween {
  duration: number;
  startAlpha: number;
  startScale: number;
  delay: number;
  extraRandomDelay: number;
  ease: number;
  groups: readonly UiNode[];
}

/** A view's title entry tweens as its prefab sets them (fields under `prefix`, e.g. "_serializedFields.TitleTweens"). */
export function titleTweensOf(root: UiNode, prefix: string, nodeAt: (key: string) => UiNode | null): TitleTween[] {
  const c = root.components.find((x) => x.numberRefs?.[`${prefix}.0.Duration`] !== undefined);
  const out: TitleTween[] = [];
  for (let i = 0; c?.numberRefs?.[`${prefix}.${i}.Duration`] !== undefined; i++) {
    const n = (field: string) => c.numberRefs?.[`${prefix}.${i}.${field}`] ?? 0;
    const groups: UiNode[] = [];
    for (let j = 0; c.nodeRefs?.[`${prefix}.${i}.UiElements.${j}`]; j++) {
      const g = nodeAt(`${prefix}.${i}.UiElements.${j}`);
      if (g) groups.push(g);
    }
    out.push({ duration: n("Duration"), startAlpha: n("StartAlpha"), startScale: n("StartScale"), delay: n("Delay"), extraRandomDelay: n("ExtraRandomDelay"), ease: n("Ease"), groups });
  }
  return out;
}

/**
 * A view's entry once the title's case has opened: each canvas group of each entry comes in on a sequence of its own,
 * eased by the entry's ease, from its start alpha and start scale (both at once, over the entry's duration, the
 * default ease) to how it stands, starting at a random point between the entry's delay and that delay plus its extra
 * random delay. `last`: the random start drawn last (0: none), which the game waits before its next step (the chat
 * preview), whatever the entries' lengths.
 */
export function titleEntry(tweens: readonly TitleTween[], random: () => number = Math.random): { sequences: Sequence[]; last: number } {
  const sequences: Sequence[] = [];
  let last = 0;
  for (const t of tweens)
    for (const g of t.groups) {
      last = t.delay + random() * t.extraRandomDelay;
      sequences.push(
        new Sequence()
          .setEase(t.ease)
          .insert(last, tween(g, groupAlpha, [t.startAlpha], t.duration).from())
          .insert(last, tween(g, scale, [t.startScale, t.startScale], t.duration).from()),
      );
    }
  return { sequences, last };
}

/** the guide pointer's bounce: where its tween root goes (canvas units, the pointer's own axes: -x is away from its
 *  target) and the seconds each way */
export const POINTER_BOUNCE_TO = { x: -150, y: 0 } as const;
export const POINTER_BOUNCE_S = 0.75;

/**
 * The guide pointer's bounce: its tween root goes from where it stands to POINTER_BOUNCE_TO (out quad) and back (the
 * ease run backwards), endlessly. Put it on the motion clock on real time while the pointer shows.
 */
export function pointerBounce(tweenRoot: UiNode): Tweener<UiNode> {
  return tween(tweenRoot, anchoredPosition, [POINTER_BOUNCE_TO.x, POINTER_BOUNCE_TO.y], POINTER_BOUNCE_S).setEase(Ease.OutQuad).setLoops(-1, LoopType.Yoyo);
}
