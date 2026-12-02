// The toasts over every screen (ui_view_toastview): the collection power toast, when the server raises the player's
// collection score (its push) and the feature is unlocked, and the contest points toast, when a change grants points
// in a contest still running (the delta's earned contest points). A toast slides down from the top, counts its value
// up while its "+difference" counts down to zero (the difference springs in, the labels turn from the filled colour to
// white and back), holds and slides out. A contest points toast hides its difference once counted and slides out
// at once, unless the points ranked the player up (contest-rank.ts): then the points fade, "RANKED UP" springs in,
// stays a moment, and the toast slides out. At most two show at once, side by side in the view's toast row; more wait
// in turn. A new power rise while a power toast shows folds into it. The sequences' timings are the toasts' own fields.
// Each toast is a copy of its prefab made as it shows, its labels in the language's font then (after a change of
// language the view takes its prefabs again in the new language).
import { cancelFrame, nextFrame } from "../frame-rate";
import { create } from "@bufbuild/protobuf";
import type { Session } from "../app";
import type { Assets } from "../content/assets";
import { featureId, featureUnlocked } from "../content/lockable-features";
import {
  GetCurrentLeaderboardChallengesRequestSchema,
  GetCurrentLeaderboardChallengesResponseSchema,
  type EarnedLeaderboardChallengePoints,
  type GetCurrentLeaderboardChallengesResponse,
  type LeaderboardChallengeDefinition,
  type LeaderboardChallengeIdentifier,
  type LeaderboardChallengeStatus,
} from "../gen/serverproto_pb";
import { hits, within } from "../ui/hit";
import { contestId } from "./leaderboard-data";
import { boardCache, rankedUp } from "./contest-rank";
import { NO_SCRIM, read } from "../server-requests";
import type { Loc } from "../content/loc";
import { Ease } from "../motion/ease";
import { LabelTally } from "../motion/label-tally";
import { motion as appMotion, motionNow, tickMotion } from "../motion/clock";
import { Sequence, tween, type Motion } from "../motion/tween";
import { anchoredPosition, color, groupAlpha, scale } from "../motion/ui";
import { renderRatio } from "../prefs";
import { drawTree, loadImages, textMeasurer, type Images } from "../ui/draw";
import { loadTreeFonts } from "../ui/font-store";
import { drawCanvas } from "../ui/gl/layer";
import { layoutTree, type LaidOut } from "../ui/layout";
import { loadTreeMaterials } from "../ui/materials";
import { grouped } from "../ui/number-format";
import { setActive, setText, textOf, type UiNode, type UiTree } from "../ui/tree";
import { serverNow } from "../net/server-clock";

export const TOAST_VIEW = "ui_view_toastview";
/** the row the toasts stand in */
export const TOAST_ROW = "Overlay Canvas/Toast Container";
/** at most this many toasts show at once */
export const MAX_TOASTS = 2;

/** a toast to show */
export type ToastRequest =
  | { kind: "power"; from: bigint; to: bigint }
  /** contest points: the contest, its name key, the player's points now, what was earned and whether that ranked them up */
  | { kind: "points"; contest: LeaderboardChallengeIdentifier; nameKey: string; points: bigint; earned: bigint; rankedUp: boolean };

/** the parts of a toast prefab (paths below its root) */
const PARTS = {
  power: { root: "Animation Container", title: "Animation Container/Title", current: "Animation Container/Current Power", diff: "Animation Container/Power Diff", plus: "Animation Container/Power Diff/+", name: null, group: null, rankUp: null, rankLabel: null },
  points: {
    root: "Container",
    title: null,
    current: "Container/Point Up Content/Current Power",
    diff: "Container/Point Up Content/Power Diff",
    plus: "Container/Point Up Content/Power Diff/+",
    name: "Container/Point Up Content/LC Name",
    group: "Container/Point Up Content",
    rankUp: "Container/Rank Up Mask/Scale Container",
    rankLabel: "Container/Rank Up Mask/Scale Container/Ranked Up",
  },
} as const;

/** the view field naming each toast prefab */
const PREFAB_FIELD = { power: "_serializedFields.PlayerCollectionPowerToast", points: "_serializedFields.LeaderboardChallengeToast" } as const;

/** A toast's timings (its fields). */
export interface ToastTiming {
  appear: number;
  tallyDelay: number;
  tally: number;
  tallyEndDelay: number;
  diffScale: number;
  diffFrom: number;
  diffTo: number;
  filled: [number, number, number, number];
  /** the contest toast's rank up: the points fade out, the rank up springs in, then stays */
  pointsFadeOut: number;
  rankUpIn: number;
  rankUpStay: number;
}

export function toastTiming(root: UiNode): ToastTiming {
  const c = root.components.find((x) => x.numberRefs?._appearDuration !== undefined);
  const n = (k: string, d: number) => c?.numberRefs?.[k] ?? d;
  const f = c?.colorRefs?._filledLabelColor;
  return {
    appear: n("_appearDuration", 0.6),
    tallyDelay: n("_tallyStartDelay", 0.5),
    tally: n("_tallyDuration", 0.5),
    tallyEndDelay: n("_tallyEndDelay", 0.7),
    diffScale: n("_diffScaleDuration", 0.2),
    diffFrom: n("_diffStartScale.x", 0.5),
    diffTo: n("_diffEndScale.x", 1),
    filled: f ? [f[0], f[1], f[2], f[3]] : [0.37, 0.98, 0.34, 1],
    pointsFadeOut: n("_pointsFadeOutTime", 0.5),
    rankUpIn: n("_rankUpDateInTime", 0.5),
    rankUpStay: n("_rankUpStayTime", 1),
  };
}

const WHITE = [1, 1, 1, 1];

/** how a toast ends after counting: the power toast holds (its end delay); the contest toast hides the difference and
 * slides out at once, or first shows its rank up (`rankUp`: the points' group and the rank up's content) */
export type ToastEnd = { kind: "hold" } | { kind: "points"; rankUp: { group: UiNode; content: UiNode } | null };

/**
 * A toast's whole play: placed above the top (its height) at once, the difference hidden at its start scale and
 * both difference labels in the filled colour, the value white; it slides down over its appear time (out cubic), the
 * difference shows and springs to its end scale (out elastic), after the tally delay both labels count (`count`)
 * over the tally time while the difference labels turn white and the value takes the filled colour; then it ends as
 * `end` says, slides back up (out cubic) and `done` runs.
 */
export function toastSequence(p: { root: UiNode; current: UiNode; diff: UiNode; plus: UiNode }, t: ToastTiming, height: number, count: () => void, done: () => void, end: ToastEnd = { kind: "hold" }): Sequence {
  const y = (to: number, s: number) => {
    const tw = tween(p.root, anchoredPosition, [0, to], s);
    tw.axis = 1;
    return tw;
  };
  const seq = new Sequence().setAutoKill(false);
  seq
    .insert(0, y(height, 0))
    .insertCallback(0, () => setActive(p.diff, false))
    .insert(0, tween(p.diff, scale, [t.diffFrom, t.diffFrom], 0))
    .insert(0, tween(p.diff, color, t.filled, 0))
    .insert(0, tween(p.plus, color, t.filled, 0))
    .insert(0, tween(p.current, color, WHITE, 0))
    .insert(0, y(0, t.appear).setEase(Ease.OutCubic))
    .appendCallback(() => setActive(p.diff, true))
    .append(tween(p.diff, scale, [t.diffTo, t.diffTo], t.diffScale).setEase(Ease.OutElastic))
    .appendInterval(t.tallyDelay)
    .appendCallback(count);
  const d = seq.duration;
  seq
    .insert(d, tween(p.diff, color, WHITE, t.tally))
    .insert(d, tween(p.plus, color, WHITE, t.tally))
    .insert(d, tween(p.current, color, t.filled, t.tally));
  let out = d + t.tally + t.tallyEndDelay;
  if (end.kind === "points") {
    out = d + t.tally;
    seq.insertCallback(out, () => setActive(p.diff, false));
    const r = end.rankUp;
    if (r) {
      seq
        .insert(out, tween(r.group, groupAlpha, [0], t.pointsFadeOut))
        .insert(out, tween(r.content, scale, [1, 1], t.rankUpIn).setEase(Ease.OutElastic))
        .insert(out + t.rankUpIn, tween(r.content, scale, [1, 1], t.rankUpStay));
      out += t.rankUpIn + t.rankUpStay;
    }
  }
  seq.insert(out, y(height, t.appear).setEase(Ease.OutCubic)).appendCallback(done);
  return seq.pause();
}

interface Shown {
  req: ToastRequest;
  node: UiNode;
  seq: Sequence;
  current: LabelTally;
  diff: LabelTally;
  /** its labels have started counting */
  counting: boolean;
}

/** The toasts' state: which show, which wait (tests drive it without drawing). */
export class ToastQueue {
  readonly shown: Shown[] = [];
  readonly waiting: ToastRequest[] = [];

  constructor(
    readonly view: UiTree,
    private readonly loc: Pick<Loc, "t">,
    private readonly motion: Motion = appMotion,
    private readonly changed: () => void = () => {},
  ) {}

  add(req: ToastRequest): void {
    if (req.kind === "power") {
      if (req.to <= req.from) return;
      // folds into the power toast showing: it counts on to the new value
      const on = this.shown.find((s) => s.req.kind === "power");
      if (on && on.req.kind === "power") {
        on.req = { kind: "power", from: on.req.from, to: req.to > on.req.to ? req.to : on.req.to };
        this.values(on);
        return;
      }
    }
    if (this.shown.length >= MAX_TOASTS) this.waiting.push(req);
    else this.spawn(req);
  }

  private prefab(kind: ToastRequest["kind"]): UiNode | undefined {
    const owner = (n: UiNode): UiNode | undefined => (n.components.some((c) => c.prefabRefs?.[PREFAB_FIELD[kind]]) ? n : n.children.map(owner).find(Boolean));
    const holder = owner(this.view.root);
    const key = holder?.components.find((c) => c.prefabRefs?.[PREFAB_FIELD[kind]])?.prefabRefs?.[PREFAB_FIELD[kind]];
    return key ? this.view.prefabs[key] : undefined;
  }

  private values(s: Shown): void {
    const r = s.req;
    const [from, to] = r.kind === "power" ? [r.from, r.to] : [r.points - r.earned, r.points];
    s.current.setValues(Number(from), Number(to));
    s.diff.setValues(Number(to - from), 0);
    if (s.counting) {
      // counting already: counts on to the new value
      s.current.tally();
      s.diff.tally();
    }
  }

  private spawn(req: ToastRequest): void {
    const proto = this.prefab(req.kind);
    if (!proto) return;
    const node = proto.clone();
    setActive(node, true);
    const parts = PARTS[req.kind];
    const at = (p: string) => node.find(p);
    if (parts.title) setText(at(parts.title), this.loc.t("PLAYER_POWER_COLLECTION_TITLE"));
    if (parts.name && req.kind === "points") setText(at(parts.name), this.loc.t(req.nameKey));
    if (parts.rankUp) at(parts.rankUp).scale.x = at(parts.rankUp).scale.y = 0;
    if (parts.rankLabel) setText(at(parts.rankLabel), this.loc.t("LC_RANK_UP"));
    const timing = toastTiming(node);
    const current = new LabelTally((n) => setText(at(parts.current), grouped(n)), this.motion);
    const diff = new LabelTally((n) => setText(at(parts.diff), grouped(n)), this.motion);
    current.setDuration(timing.tally);
    diff.setDuration(timing.tally);
    const root = at(parts.root);
    const s: Shown = { req, node, seq: null as unknown as Sequence, current, diff, counting: false };
    s.seq = this.motion.add(
      toastSequence({ root, current: at(parts.current), diff: at(parts.diff), plus: at(parts.plus) }, timing, root.rect?.sizeDelta.y ?? 0, () => {
        s.counting = true;
        current.tally();
        diff.tally();
      }, () => this.hidden(s), req.kind === "points" ? { kind: "points", rankUp: req.rankedUp && parts.group && parts.rankUp ? { group: at(parts.group), content: at(parts.rankUp) } : null } : { kind: "hold" }),
      "scaled",
    );
    this.values(s);
    this.shown.push(s);
    this.row().children.push(node);
    s.seq.restart();
    this.changed();
  }

  private row(): UiNode {
    return this.view.root.find(TOAST_ROW);
  }

  private hidden(s: Shown): void {
    const i = this.shown.indexOf(s);
    if (i >= 0) this.shown.splice(i, 1);
    const row = this.row();
    row.children = row.children.filter((c) => c !== s.node);
    s.seq.kill();
    s.current.dispose();
    s.diff.dispose();
    const next = this.waiting.shift();
    if (next) this.spawn(next);
    this.changed();
  }

  /** the contest of the contest points toast under a tap (the nodes under it), null: none */
  tapped(on: readonly UiNode[]): LeaderboardChallengeIdentifier | null {
    const s = this.shown.find((t) => t.req.kind === "points" && within(t.node, on));
    return s?.req.kind === "points" ? s.req.contest : null;
  }

  /** what the toasts show (tests, end-to-end hook): per toast its kind and its value label */
  texts(): { kind: ToastRequest["kind"]; value: string }[] {
    return this.shown.map((s) => ({ kind: s.req.kind, value: textOf(s.node.find(PARTS[s.req.kind].current)) }));
  }
}

declare global {
  interface Window {
    /** the toasts showing, on pages opened with ?e2e */
    __arcaneToasts?: ReturnType<ToastQueue["texts"]>;
    /** the contest points toasts' middles on the page, on pages opened with ?e2e */
    __arcaneContestToastsAt?: () => { x: number; y: number }[];
  }
}

/** The page's toast layer: an overlay canvas over the screens, drawn while a toast shows. */
export class Toasts {
  private queue: ToastQueue | null = null;
  private loading: Promise<ToastQueue | null> | null = null;
  private images: Images = new Map();
  private canvas: HTMLCanvasElement | null = null;
  private frame = 0;
  /** the toast view as last laid out (canvas pixels) */
  private laid: LaidOut[] = [];

  constructor(
    private readonly assets: Pick<Assets, "prefab" | "image" | "primaryFont">,
    private readonly loc: Pick<Loc, "t">,
    private readonly expose = false,
  ) {}

  async show(req: ToastRequest): Promise<void> {
    const q = await (this.loading ??= this.load().catch((e: unknown) => {
      this.loading = null;
      throw e;
    }));
    if (q) await this.wakeInLanguage(q);
    q?.add(req);
  }

  /** the primary font the toasts' prefabs took when they were made (null: none) */
  private prototypeFont: string | null = null;

  private async load(): Promise<ToastQueue | null> {
    this.prototypeFont = (await this.assets.primaryFont())?.font ?? null;
    const tree = await this.assets.prefab(TOAST_VIEW);
    await this.loadTree(tree);
    const q = new ToastQueue(tree, this.loc, appMotion, () => this.draw());
    this.queue = q;
    return q;
  }

  /** a toast view tree's fonts, materials and images (its prefabs' too) */
  private async loadTree(tree: UiTree): Promise<void> {
    await Promise.all([loadTreeFonts([tree]), loadTreeMaterials([tree])]);
    const all = [tree, ...Object.values(tree.prefabs).map((root) => ({ ...tree, root }))];
    for (const t of all) for (const [k, v] of await loadImages(this.assets, t)) {
      // a sprite already held stays (the copy just taken is let go)
      if (this.images.has(k)) v.close();
      else this.images.set(k, v);
    }
    await loadTreeFonts(all);
  }

  /**
   * A toast is a copy of its prefab made when it shows, its labels waking in the language's primary font: after a
   * change of language the view (which stays) takes its prefabs again as the new language has them.
   */
  private async wakeInLanguage(q: ToastQueue): Promise<void> {
    const font = (await this.assets.primaryFont())?.font ?? null;
    if (font === this.prototypeFont) return;
    this.prototypeFont = font;
    const fresh = await this.assets.prefab(TOAST_VIEW);
    await this.loadTree(fresh);
    Object.assign(q.view.prefabs, fresh.prefabs);
  }

  private draw(): void {
    if (this.frame) cancelFrame(this.frame);
    this.frame = 0;
    const q = this.queue;
    if (this.expose) window.__arcaneToasts = q?.texts() ?? [];
    if (!q?.shown.length) {
      this.canvas?.remove();
      return;
    }
    if (!this.canvas) {
      this.canvas = document.createElement("canvas");
      this.canvas.className = "toasts";
      this.canvas.setAttribute("aria-hidden", "true");
    }
    if (!this.canvas.isConnected) document.body.append(this.canvas);
    tickMotion();
    const ratio = renderRatio(window.devicePixelRatio);
    this.canvas.width = Math.round(window.innerWidth * ratio);
    this.canvas.height = Math.round(window.innerHeight * ratio);
    const screen = { w: this.canvas.width, h: this.canvas.height };
    const tree = q.view;
    drawCanvas(this.canvas, [0, 0, 0, 0], motionNow(), (batch) => {
      this.laid = layoutTree(tree, screen, textMeasurer());
      drawTree(batch, this.laid, this.images);
    });
    if (this.expose) window.__arcaneToasts = q.texts();
    this.frame = nextFrame(() => this.draw());
  }

  /** the contest of the contest points toast at page point (x, y), null: none there */
  contestAt(x: number, y: number): LeaderboardChallengeIdentifier | null {
    if (!this.queue?.shown.length) return null;
    const r = renderRatio(window.devicePixelRatio);
    return this.queue.tapped(hits(this.laid, x * r, y * r));
  }

  /** the middle of each contest points toast on the page, as last drawn (end-to-end hook) */
  contestToastsAt(): { x: number; y: number }[] {
    const q = this.queue;
    if (!q) return [];
    const r = renderRatio(window.devicePixelRatio);
    return q.shown.flatMap((s) => {
      const at = s.req.kind === "points" ? this.laid.find((l) => l.node === s.node.find("Container")) : undefined;
      return at ? [{ x: (at.rect.x + at.rect.w / 2) / r, y: (at.rect.y + at.rect.h / 2) / r }] : [];
    });
  }

  dispose(): void {
    if (this.frame) cancelFrame(this.frame);
    this.canvas?.remove();
    for (const img of this.images.values()) img.close();
    this.images.clear();
  }
}

/**
 * The contest points toasts for points earned: per contest still running (the earned points' contest and start, not
 * past its end), its name and the player's points now (their own standing, else their club's, else the board's), and
 * whether the points ranked them up (`ranked`, asked in the order the points came); a contest without a standing
 * shows none.
 */
export function contestToasts(
  res: Pick<GetCurrentLeaderboardChallengesResponse, "leaderboardChallenges" | "currentStatuses">,
  earned: readonly EarnedLeaderboardChallengePoints[],
  nowS: number,
  ranked: (def: LeaderboardChallengeDefinition, status: LeaderboardChallengeStatus | undefined, earned: bigint) => boolean = () => false,
): ToastRequest[] {
  return earned.flatMap((e) => {
    const def = res.leaderboardChallenges.find((d) => d.definitionId === e.challengeId && d.startTime === e.startTime);
    if (!def || nowS > Number(def.endTime)) return [];
    const st = res.currentStatuses.find((x) => x.challengeId === e.challengeId);
    const info = st?.personalScoreInfo ?? st?.clubScoreInfo ?? st?.globalScoreInfo;
    const rankedUp = ranked(def, st, e.earnedPoints);
    return info ? [{ kind: "points" as const, contest: contestId(def), nameKey: def.nameKey, points: BigInt(info.points), earned: e.earnedPoints, rankedUp }] : [];
  });
}

/** What a tap on a contest points toast does: opens the contest (not during a battle). */
export interface ToastTaps {
  openContest(id: LeaderboardChallengeIdentifier): void;
  /** a battle shows: a toast's tap does nothing */
  inBattle(): boolean;
}

/** Shows the session's toasts over every screen; a contest points toast's tap opens its contest; returns the stop. */
export function startToasts(session: Session, expose = false, now: () => number = serverNow, taps?: ToastTaps): () => void {
  const toasts = new Toasts(session.assets, session.loc, expose);
  // the toast takes the taps on it (its canvas takes none: the page's listeners hit-test it first)
  let pressed: LeaderboardChallengeIdentifier | null = null;
  const down = (e: PointerEvent) => {
    pressed = taps ? toasts.contestAt(e.clientX, e.clientY) : null;
    if (pressed) e.stopImmediatePropagation();
  };
  const up = (e: PointerEvent) => {
    const was = pressed;
    pressed = null;
    if (!was || !taps) return;
    e.stopImmediatePropagation();
    const at = toasts.contestAt(e.clientX, e.clientY);
    if (at && at.definitionId === was.definitionId && at.startTime === was.startTime && !taps.inBattle()) taps.openContest(was);
  };
  window.addEventListener("pointerdown", down, true);
  window.addEventListener("pointerup", up, true);
  if (expose) window.__arcaneContestToastsAt = () => toasts.contestToastsAt();
  const failed = (e: unknown) => console.warn("toast:", e);
  const stop = session.onToast((e) => {
    if (e.kind === "power") {
      if (featureUnlocked(e.player, featureId("PLAYER_COLLECTION_POWER"))) toasts.show({ kind: "power", from: e.from, to: e.to }).catch(failed);
      return;
    }
    void read(session, "get_current_leaderboard_challenges", create(GetCurrentLeaderboardChallengesRequestSchema, {}), GetCurrentLeaderboardChallengesResponseSchema, NO_SCRIM)
      .then(async (res) => {
        const player = await session.player();
        const who = { id: player.id, clubId: player.clubId };
        const ranked = (def: LeaderboardChallengeDefinition, st: LeaderboardChallengeStatus | undefined, earned: bigint) => rankedUp(boardCache(session), def, st, earned, who, now());
        for (const t of contestToasts(res, e.earned, now(), ranked)) toasts.show(t).catch(failed);
      })
      .catch(failed);
  });
  return () => {
    stop();
    window.removeEventListener("pointerdown", down, true);
    window.removeEventListener("pointerup", up, true);
    toasts.dispose();
  };
}
