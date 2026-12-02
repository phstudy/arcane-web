// The guide on screen: a session's Guide (guide.ts) fed with the views each 2D screen draws, its steps drawn over that
// screen from the original's views, and the taps a step holds back:
//
// - a message bubble (ui_view_tutorialmessagebubbleview): the text and OK; only OK goes on, nothing else takes a tap;
// - a pointer (ui_view_tutorialpointatview) at the node of the view's field the step names, with its text in a bubble
//   placed away from it: only that node takes a tap (it does what it always does, and the guide goes on); a step that
//   may be tapped anywhere shows the arrow and goes on with any tap (taking it);
// - a dialog (ui_view_tutorialdialogview) with its title and text: OK goes on, a two-button dialog's CANCEL ends the
//   group.
//
// A pointer holds taps back only while its node is drawn on screen: the node is looked for again in every layout (a
// list rebuilt, a node hidden or scrolled away), and while none of the view's drawn nodes is the one the step names
// (an id a view answers itself, "*…", is asked of the screen that bound it: guide-targets.ts) the pointer is hidden and every tap goes
// through.
// Nothing is held back while a step's views load.
//
// A step with seeker data shows the seeker (screens/seeker.ts) over the screen, by the node of the view its data names
// (by the view's field; none, or one not drawn: the screen's centre); a step without moves it away.
import { create } from "@bufbuild/protobuf";
import type { Session } from "../app";
import { DismissContextualMessageRequestSchema, DismissContextualMessageResponseSchema, StampStatuRequestSchema, StampStatusResponseSchema, type Player } from "../gen/serverproto_pb";
import { NO_SCRIM, read, sendOnce } from "../server-requests";
import { storeState } from "./store-state";
import { hits, within } from "../ui/hit";
import type { LaidOut, Rect } from "../ui/layout";
import { fieldNode, setActive, setText, type UiNode, type UiTree } from "../ui/tree";
import { placeFrom } from "./battle-hud";
import { followDeepLink } from "./deep-link";
import { CONDITION_TABLES, passesCondition, type GuideFacts } from "./guide-conditions";
import { servedStampsOf, showStamps } from "./stamps-data";
import { currentSeason } from "./passport-season";
import { fetchExpeditionStatus } from "./expedition-status";
import { applyDialogBindings, DIALOG, DIALOG_VIEW } from "./guide-dialog";
import { deepLinkValue, GUIDE_TABLES, guideGroups, type GuideMessage } from "./guide-data";
import { Guide, type GuideStep } from "./guide";
import { pointAtOf } from "./guide-targets";
import { setCanvasGuide, type CanvasGuide, type GuidedCanvas } from "./guide-hooks";
import type { Nav } from "./nav";
import { exposeForTests, sceneImages, type Scene } from "./view-canvas";
import { Seeker, SEEKER_VIEW, seekerTargetOf } from "./seeker";
import type { SeekerPlace } from "../battle/battle-messages";
import { serverNow } from "../net/server-clock";
import { motion } from "../motion/clock";
import { pointerBounce } from "../motion/recipes";
import type { Tweener } from "../motion/tween";

/** what the guide shows, for the end-to-end test (pages opened with ?e2e) */
export interface GuideExposed {
  group: string;
  index: number;
  view: string;
  kind: "bubble" | "pointer" | "dialog";
  /** the step's tree among the shown screen's trees (for __arcaneLocate) */
  tree: number;
  text: string;
  /** a pointer's text bubble and the screen, as last drawn (canvas pixels) */
  bubble?: Rect;
  screen?: Rect;
  /** a pointer: whether its node is drawn (taps are held back) */
  pointing?: boolean;
  /** the seeker stands by the step (shown, its flame's model loaded) */
  seeker: boolean;
}

declare global {
  interface Window {
    __arcaneGuide?: GuideExposed | null;
  }
}

export const BUBBLE_VIEW = "ui_view_tutorialmessagebubbleview";
export const POINTER_VIEW = "ui_view_tutorialpointatview";

const O = "Overlay Canvas";
export const BUBBLE = {
  message: `${O}/Info Bubble/Message`,
  ok: `${O}/Info Bubble/Button Holder/ActionButton`,
  okText: `${O}/Info Bubble/Button Holder/ActionButton/Text`,
} as const;
export const POINTER = {
  canvas: O,
  catcher: `${O}/Click Catcher`,
  bubble: `${O}/Info Bubble`,
  message: `${O}/Info Bubble/Message`,
  pointer: `${O}/Pointer`,
  tween: `${O}/Pointer/Tween Root`,
  arrow: `${O}/Pointer/Tween Root/Arrow`,
  hand: `${O}/Pointer/Tween Root/Tap Hand`,
} as const;

/** how far beyond the pointer the pointer's text bubble sits (canvas units) */
const BUBBLE_GAP = 150;
/** The pointer's bounce on a pointer view (`root`): playing while the pointer shows, back at its start once hidden. */
export class PointerBounce {
  private tween: Tweener<UiNode> | null = null;
  private readonly node: UiNode;
  private readonly start: V2;

  constructor(root: UiNode) {
    this.node = root.find(POINTER.tween);
    this.start = { ...(this.node.rect?.anchoredPosition ?? { x: 0, y: 0 }) };
  }

  /** whether it plays (the pointer shows) */
  get playing(): boolean {
    return this.tween !== null;
  }

  show(on: boolean): void {
    if (on === this.playing) return;
    if (on) {
      this.tween = motion.add(pointerBounce(this.node), "unscaled");
      return;
    }
    this.tween?.kill();
    this.tween = null;
    if (this.node.rect) this.node.rect = { ...this.node.rect, anchoredPosition: { ...this.start } };
  }
}

type V2 = { x: number; y: number };

/** the angle (degrees counter-clockwise) the pointer turns to at `local` (canvas units from the canvas centre, y up) */
export const pointerAngle = (local: V2): number => (Math.atan2(local.y, local.x) * 180) / Math.PI;

/**
 * Where a pointer's text bubble goes for a pointer at `local` (canvas units from the centre, y up) on a canvas of
 * `size`: in the middle fifth both ways it hangs from the centre by its top-left corner; else it is anchored at the
 * pointer's place, its pivot on the side towards the edge the pointer is near (centred in the middle fifth of an
 * axis), pushed back towards the centre by the pointer's size and BUBBLE_GAP.
 */
export function bubblePlacement(local: V2, size: { w: number; h: number }, pointerSize: number): { anchor: V2; pivot: V2; position: V2 } {
  const f = { x: (local.x + size.w / 2) / size.w, y: (local.y + size.h / 2) / size.h };
  const side = (v: number) => (v >= 0.6 ? 1 : v <= 0.4 ? 0 : 0.5);
  const pivot = { x: side(f.x), y: side(f.y) };
  if (pivot.x === 0.5 && pivot.y === 0.5) return { anchor: { x: 0.5, y: 0.5 }, pivot: { x: 0, y: 1 }, position: { x: 0, y: 0 } };
  const len = Math.hypot(local.x, local.y) || 1;
  const away = pointerSize + BUBBLE_GAP;
  return { anchor: f, pivot, position: { x: (-local.x / len) * away, y: (-local.y / len) * away } };
}

/**
 * Puts a pointer view's pointer at `local` (canvas units from its canvas's centre, y up) on a canvas of `size`, turned
 * towards it from the centre, and its text bubble away from it (bubblePlacement).
 */
export function aimPointer(root: UiNode, local: V2, size: { w: number; h: number }): void {
  const pointer = root.find(POINTER.pointer);
  if (pointer.rect) pointer.rect = { ...pointer.rect, anchorMin: { x: 0.5, y: 0.5 }, anchorMax: { x: 0.5, y: 0.5 }, anchoredPosition: local };
  pointer.rotZ = pointerAngle(local);
  const bubble = root.find(POINTER.bubble);
  const tween = root.find(POINTER.tween);
  const dim = (tween.rect?.sizeDelta.x ?? 0) * tween.scale.x; // the pointer's own width (scaled), as the original measures it
  const b = bubblePlacement(local, size, dim);
  if (bubble.rect) bubble.rect = { ...bubble.rect, anchorMin: b.anchor, anchorMax: b.anchor, pivot: b.pivot, anchoredPosition: b.position };
}

/** the node of `tree` a view field named `id` points at */
export function pointAtNode(tree: UiTree, id: string): UiNode | undefined {
  return id ? fieldNode(tree.root, id) : undefined;
}

/**
 * The node a step points at in the view `tree`: a field of the view, else, for an id the view answers itself ("*…",
 * guide-targets.ts), what the screen that bound the tree answers for it. That node is named by the id from then on, so
 * every layout finds it drawn (or not) as it finds a field's node.
 */
export function stepTarget(tree: UiTree, id: string): UiNode | undefined {
  const field = pointAtNode(tree, id);
  if (field || !id.startsWith("*")) return field;
  const node = pointAtOf(tree, id);
  if (node && !node.fieldIds?.includes(id)) (node.fieldIds ??= []).push(id);
  return node;
}


type OverlayKind = "bubble" | "pointer" | "dialog";

const kindOf = (m: GuideMessage): OverlayKind => (m.type === "POINT_AT" ? "pointer" : m.type === "SIMPLE_MESSAGE" ? "bubble" : "dialog");

interface Overlay {
  step: GuideStep;
  canvas: GuidedCanvas;
  tree: UiTree;
  kind: OverlayKind;
  /** a pointer's node, as drawn in the last layout (none: not drawn, taps go through) */
  target?: UiNode;
  /** the pointer's place (canvas pixels) it was last set to */
  at?: V2;
  /** a pointer's bounce */
  bounce?: PointerBounce;
}

/**
 * The node a pointer step points at in the last layout of `laid` (the step's view's tree): a drawn node named by the
 * view field `id` whose centre lies on the view (inactive nodes, list templates and nodes scrolled away are not drawn
 * or not on it), with its centre in canvas pixels.
 */
export function drawnTarget(laid: readonly LaidOut[], id: string): { node: UiNode; at: V2 } | null {
  const view = laid[0]?.rect;
  if (!id || !view) return null;
  for (const l of laid) {
    if (!l.node.fieldIds?.includes(id) || l.alpha <= 0) continue;
    const [a, b, c, d, e, f] = l.matrix;
    const at = { x: a * (l.size.w / 2) + c * (l.size.h / 2) + e, y: b * (l.size.w / 2) + d * (l.size.h / 2) + f };
    if (at.x >= view.x && at.y >= view.y && at.x <= view.x + view.w && at.y <= view.y + view.h) return { node: l.node, at };
  }
  return null;
}

/**
 * How far (canvas units, y up) a box drawn at `box` (pixels, `scale` pixels per unit) must move to lie inside `bounds`
 * (pixels); 0, 0 when it already does (a box larger than the bounds keeps its top-left inside).
 */
export function clampShift(box: Rect, bounds: Rect, scale: number): V2 {
  const axis = (lo: number, len: number, blo: number, blen: number) => (lo < blo ? blo - lo : lo + len > blo + blen ? Math.max(blo + blen - (lo + len), blo - lo) : 0);
  const dx = axis(box.x, box.w, bounds.x, bounds.w);
  const dy = axis(box.y, box.h, bounds.y, bounds.h);
  return { x: dx / (scale || 1), y: -dy / (scale || 1) };
}

/** The session's guide on screen (one per session: set as the canvases' guide until the next session's). */
export class GuideRunner implements CanvasGuide {
  private guide: Guide | null = null;
  private canvas: GuidedCanvas | null = null;
  private overlay: Overlay | null = null;
  /** the step being loaded onto the screen */
  private loading: GuideStep | null = null;
  /** the step whose view or pointed-at node was not there yet (looked for again at each draw) */
  private waiting: GuideStep | null = null;
  /** the trees (and whether each was shown) the guide was last told about, to tell it only of changes */
  private seenTrees: UiTree[] = [];
  private seenActive: boolean[] = [];
  private stopped = false;
  private readonly stops: (() => void)[] = [];
  /** the seeker over the guided canvas (its view among the canvas's trees), and the node it stands by */
  private seeker: { canvas: GuidedCanvas; seeker: Seeker; place: SeekerPlace | null } | null = null;
  private seekerLoading: { canvas: GuidedCanvas; done: Promise<GuideRunner["seeker"]> } | null = null;

  constructor(
    private readonly nav: Nav,
    /** loads a step's view (its prefab bound, with its images): the guide's views through the session's assets */
    private readonly loadStep: (step: GuideStep) => Promise<{ tree: UiTree; images: Scene["images"] }> = (step) => this.load(step),
  ) {}

  /** the Guide (once the session's gamedata and player are in) */
  get state(): Guide | null {
    return this.guide;
  }

  /**
   * What the conditions of the player's groups read beyond the player, each asked only when a group waits on it, as
   * the game's home fetch has them: the passholder season active now, whether the club is on an expedition, the
   * store's tabs, and the stamp status (asked only while the stamps feature shows).
   */
  private async facts(session: Session, player: Player, conditions: ReadonlySet<string>): Promise<Omit<GuideFacts, "now">> {
    const out: Omit<GuideFacts, "now"> = {};
    if (conditions.has("MAGIC_LEAP_AVAILABLE") || conditions.has("HYPER_DRIVE_BUNDLE_AVAILABLE")) {
      const store = await storeState(session).get(NO_SCRIM).catch(() => null);
      if (store) out.storeTabTypes = new Set(store.tabs.map((t) => t.itemSize));
    }
    if (conditions.has("STAMPS_AVAILABLE")) out.stampsShown = showStamps(await servedStampsOf(session).catch(() => null));
    if (out.stampsShown) {
      out.stampReward = await read(session, "stamp_status", create(StampStatuRequestSchema, {}), StampStatusResponseSchema, NO_SCRIM).then(
        () => true,
        () => false,
      );
    }
    const now = serverNow();
    if (conditions.has("PASSPORT_SEASON_ACTIVE")) {
      const s = await currentSeason(session, now).catch(() => null);
      if (s) out.activePassportSeason = s.season ? BigInt(s.season.id) : null;
    }
    if ((conditions.has("PLAYER_IN_ACTIVE_EXPEDITION") || conditions.has("PLAYER_NOT_IN_ACTIVE_EXPEDITION")) && player.clubId === "") out.inActiveExpedition = false;
    else if (conditions.has("PLAYER_IN_ACTIVE_EXPEDITION") || conditions.has("PLAYER_NOT_IN_ACTIVE_EXPEDITION")) {
      const status = await fetchExpeditionStatus(session).then((s) => ({ s }), () => null);
      if (status) out.inActiveExpedition = !!status.s?.started;
    }
    return out;
  }

  /** Loads what the guide needs and starts it; it then follows the session's player. */
  async start(): Promise<void> {
    const session = this.nav.session;
    const [gd, player] = await Promise.all([session.gamedata(...GUIDE_TABLES, ...CONDITION_TABLES), session.player()]);
    if (this.stopped) return;
    const groups = guideGroups(gd);
    const facts = await this.facts(session, player, new Set([...groups.values()].filter((g) => player.unlockedContextualMessageGroupIds.includes(g.id)).map((g) => g.condition)));
    if (this.stopped) return;
    const guide = new Guide({
      groups,
      unlocked: () => player.unlockedContextualMessageGroupIds,
      passes: (g) => passesCondition(g, player, gd, { ...facts, now: serverNow() }),
      dismiss: (g) => this.dismiss(session, g.id),
      deepLink: (m) => this.follow(m),
    });
    this.guide = guide;
    this.stops.push(
      guide.onChange(() => this.show()),
      session.onPlayerChange(() => guide.pushesApplied()),
    );
    if (this.canvas) this.drawn(this.canvas);
    guide.pushesApplied();
  }

  stop(): void {
    this.stopped = true;
    for (const s of this.stops.splice(0)) s();
    this.remove();
    this.dropSeeker();
  }

  private async dismiss(session: Session, id: bigint): Promise<void> {
    const got = await sendOnce(session, `guide ${id}`, NO_SCRIM, (send) => send.call("dismiss_contextual_message", create(DismissContextualMessageRequestSchema, { messageGroupId: id }), DismissContextualMessageResponseSchema));
    if (got === "busy") throw new Error(`guide group ${id} is being dismissed already`); // not done: the guide must not move on
    await session.applyPlayer({ guideGroups: { unlocked: [], completed: [id] } });
  }

  private follow(m: GuideMessage): void {
    const where = deepLinkValue(m.deepLink);
    if (where === undefined || !followDeepLink(this.nav, where, m.deepLinkSub)) console.warn(`guide: no screen for deep link ${m.deepLink} ${m.deepLinkSub}`);
  }

  // --- the canvases -------------------------------------------------------------------------------------------

  drawn(canvas: GuidedCanvas): void {
    const moved = this.canvas !== canvas;
    this.canvas = canvas;
    const own = this.overlay?.canvas === canvas ? this.overlay.tree : null;
    const changed = this.viewsChanged(canvas.scene?.trees ?? [], own); // (always: it keeps the trees seen up to date)
    if (moved || changed) {
      this.guide?.setViews(this.seenTrees.filter((t, i) => this.seenActive[i]).map((t) => t.root.name));
    }
    if (this.waiting && this.waiting === this.guide?.step && !this.overlay && !this.loading) this.present(this.waiting, false);
    if (this.seeker?.canvas === canvas) this.followSeeker(canvas);
    const o = this.overlay;
    if (o?.canvas === canvas && o.kind === "pointer") this.place(o);
    if (o?.canvas === canvas && o.kind === "pointer" && o.target) this.clampBubble(o);
    if (o?.canvas === canvas && exposing()) window.__arcaneGuide = this.exposed();
  }

  /** whether the canvas's trees (but the guide's own) or which of them are shown changed since the last draw (no allocation when not) */
  private viewsChanged(trees: readonly UiTree[], own: UiTree | null): boolean {
    let n = 0;
    let changed = false;
    const seeker = this.seeker?.seeker.tree;
    for (const t of trees) {
      if (t === own || t === seeker) continue;
      if (this.seenTrees[n] !== t || this.seenActive[n] !== t.root.active) changed = true;
      n++;
    }
    if (!changed && n === this.seenTrees.length) return false;
    this.seenTrees = trees.filter((t) => t !== own && t !== seeker);
    this.seenActive = this.seenTrees.map((t) => t.root.active);
    return true;
  }

  left(canvas: GuidedCanvas): void {
    if (this.canvas !== canvas) return;
    this.canvas = null;
    this.seenTrees = [];
    this.seenActive = [];
    if (this.overlay?.canvas === canvas) {
      this.overlay.bounce?.show(false);
      this.overlay = null; // its trees and images go with the screen
    }
    if (this.seeker?.canvas === canvas) this.dropSeeker();
    this.loading = null;
    this.guide?.setViews([]);
  }

  tap(canvas: GuidedCanvas, x: number, y: number): boolean {
    const o = this.overlay;
    if (!o || o.canvas !== canvas) return false;
    const on = [...canvas.laid].reverse().flatMap((l) => hits(l, x, y));
    if (o.kind === "dialog") {
      if (within(o.tree.root.find(DIALOG.confirm), on)) this.guide?.next();
      else if (o.step.message.type === "DIALOG_TWO_BUTTON" && within(o.tree.root.find(DIALOG.cancel), on)) this.guide?.cancel();
      return true;
    }
    if (o.kind === "bubble") {
      if (within(o.tree.root.find(BUBBLE.ok), on)) this.guide?.next();
      return true;
    }
    if (!o.target) return false; // its node is not drawn: nothing is held back
    if (o.step.message.tapAnywhere) {
      this.guide?.next();
      return true;
    }
    if (within(o.target, on)) {
      this.guide?.next();
      return false; // the pointed-at button does what it always does
    }
    return true;
  }

  // --- drawing ------------------------------------------------------------------------------------------------

  private show(): void {
    const step = this.guide?.step ?? null;
    if (this.overlay?.step === step) return;
    this.remove();
    this.showSeeker(step);
    this.waiting = null;
    if (step) this.present(step, true);
  }

  /**
   * Shows the step's message over its view once the view and, for a pointer, the node it points at are there; until
   * then the step waits and each draw looks again (a screen may answer for its own ids only once it has laid out).
   */
  private present(step: GuideStep, first: boolean): void {
    const canvas = this.canvas;
    this.waiting = step;
    if (!canvas?.scene) return;
    const viewTree = canvas.scene.trees.find((t) => t.root.name === step.view);
    if (!viewTree) return;
    if (step.message.type === "POINT_AT" && !stepTarget(viewTree, step.message.pointAtId)) {
      if (first) console.warn(`guide: ${step.view} names no node "${step.message.pointAtId}" (group ${step.group.id})`);
      return;
    }
    this.waiting = null;
    this.loading = step;
    void this.loadStep(step).then(
      (loaded) => {
        if (this.loading !== step) return void freeImages(loaded.images);
        this.loading = null;
        const scene = this.canvas === canvas ? canvas.scene : undefined;
        if (!scene || this.guide?.step !== step) return void freeImages(loaded.images);
        for (const [k, v] of loaded.images) {
          if (scene.images.has(k)) v.close();
          else scene.images.set(k, v);
        }
        // the seeker stands over the step's message (it comes after it, as the game draws it over the
        // dialog's scrim): the message goes below a seeker already on the canvas
        const seekerAt = this.seeker?.canvas === canvas ? scene.trees.indexOf(this.seeker.seeker.tree) : -1;
        if (seekerAt >= 0) scene.trees.splice(seekerAt, 0, loaded.tree);
        else scene.trees.push(loaded.tree);
        loaded.tree.root.active = kindOf(step.message) !== "pointer"; // a pointer shows once its node is found drawn
        const kind = kindOf(step.message);
        this.overlay = { step, canvas, tree: loaded.tree, kind, ...(kind === "pointer" ? { bounce: new PointerBounce(loaded.tree.root) } : {}) };
        if (exposing()) window.__arcaneGuide = this.exposed();
        canvas.invalidate();
      },
      (e: unknown) => {
        if (this.loading === step) this.loading = null;
        this.nav.log(e);
      },
    );
  }

  private async load(step: GuideStep): Promise<{ tree: UiTree; images: Scene["images"] }> {
    const session = this.nav.session;
    const m = step.message;
    const t = (key: string) => (key ? session.loc.t(key) : "");
    const kind = kindOf(m);
    const tree = await session.assets.prefab(kind === "pointer" ? POINTER_VIEW : kind === "dialog" ? DIALOG_VIEW : BUBBLE_VIEW);
    const root = tree.root;
    if (kind === "dialog") {
      applyDialogBindings(tree, { title: t(m.title), text: t(m.body), confirm: t("DIALOG_OK"), cancel: m.type === "DIALOG_TWO_BUTTON" ? t("DIALOG_CANCEL") : "" });
    } else if (kind === "pointer") {
      setActive(root.find(POINTER.catcher), m.tapAnywhere);
      setActive(root.find(POINTER.arrow), m.tapAnywhere);
      setActive(root.find(POINTER.hand), !m.tapAnywhere);
      setActive(root.find(POINTER.bubble), !!m.body);
      setText(root.find(POINTER.message), t(m.body));
    } else {
      setText(root.find(BUBBLE.message), t(m.body));
      setText(root.find(BUBBLE.okText), t("DIALOG_OK"));
    }
    return { tree, images: await sceneImages(session.assets, [tree]) };
  }

  /**
   * Finds the pointer's node in the last layout and puts the pointer on it (its bubble away from it), or hides the
   * pointer while the node is not drawn; draws again when that changed.
   */
  private place(o: Overlay): void {
    const scene = o.canvas.scene;
    const root = o.tree.root;
    const view = scene ? scene.trees.findIndex((t) => t.root.name === o.step.view) : -1;
    // the view's own layout first; a view may answer with a node of a tree drawn under it (the campaign map's tiles)
    const id = o.step.message.pointAtId;
    const found = view < 0 ? null : (drawnTarget(o.canvas.laid[view] ?? [], id) ?? o.canvas.laid.reduce<ReturnType<typeof drawnTarget>>((hit, l, i) => hit ?? (i === view ? null : drawnTarget(l, id)), null));
    if (!found) {
      o.bounce?.show(false);
      if (o.target || root.active) {
        o.target = undefined;
        o.at = undefined;
        root.active = false;
        o.canvas.invalidate();
      }
      return;
    }
    o.target = found.node;
    const at = found.at;
    const canvasNode = root.find(POINTER.canvas);
    const local = placeFrom(o.canvas.laid)(canvasNode, at);
    const size = o.canvas.laid[scene!.trees.indexOf(o.tree)]?.find((l) => l.node === canvasNode)?.size;
    o.bounce?.show(true);
    if (!root.active) {
      root.active = true; // laid out on the next draw, then placed
      o.canvas.invalidate();
      return;
    }
    if (!local || !size) return;
    if (o.at && Math.abs(o.at.x - at.x) < 0.5 && Math.abs(o.at.y - at.y) < 0.5) return;
    o.at = at;
    aimPointer(root, local, size);
    o.canvas.invalidate();
  }

  /** moves the pointer's text bubble back inside the screen when its last layout put part of it outside */
  private clampBubble(o: Overlay): void {
    const i = o.canvas.scene?.trees.indexOf(o.tree) ?? -1;
    const laid = o.canvas.laid[i];
    const bubble = o.tree.root.find(POINTER.bubble);
    const box = laid?.find((l) => l.node === bubble);
    const bounds = laid?.find((l) => l.node === o.tree.root.find(POINTER.canvas));
    if (!box || !bounds || !bubble.rect || !bubble.active) return;
    const shift = clampShift(box.rect, bounds.rect, box.size.w ? box.rect.w / box.size.w : 1);
    if (Math.abs(shift.x) < 0.5 && Math.abs(shift.y) < 0.5) return;
    const p = bubble.rect.anchoredPosition;
    bubble.rect = { ...bubble.rect, anchoredPosition: { x: p.x + shift.x, y: p.y + shift.y } };
    o.canvas.invalidate();
  }

  // --- the seeker -------------------------------------------------------------------------------------------

  /** the seeker by the step's seeker data: shown (its view loaded onto the canvas the first time), or gone */
  private showSeeker(step: GuideStep | null): void {
    const place = step?.message.seeker;
    if (!place) {
      if (this.seeker) this.seeker.place = null;
      this.seeker?.seeker.hide();
      return;
    }
    const canvas = this.canvas;
    if (!canvas?.scene) return;
    void this.seekerOn(canvas).then(
      (s) => {
        if (!s || this.guide?.step !== step) return;
        s.place = place;
        // an id its view resolves itself is asked of the screen once
        const tree = place.view ? canvas.scene?.trees.find((t) => t.root.name === place.view) : undefined;
        if (tree) stepTarget(tree, place.pointAtId);
        s.seeker.show(place);
        canvas.invalidate();
      },
      (e: unknown) => this.nav.log(e),
    );
  }

  /** the seeker on `canvas`: its view loaded (once) among the canvas's trees */
  private seekerOn(canvas: GuidedCanvas): Promise<GuideRunner["seeker"]> {
    if (this.seeker?.canvas === canvas) return Promise.resolve(this.seeker);
    if (this.seekerLoading?.canvas === canvas) return this.seekerLoading.done;
    this.dropSeeker();
    const session = this.nav.session;
    const done = (async () => {
      const tree = await session.assets.prefab(SEEKER_VIEW);
      const images = await sceneImages(session.assets, [tree]);
      const scene = this.canvas === canvas && !this.stopped ? canvas.scene : undefined;
      if (!scene) {
        freeImages(images);
        return null;
      }
      for (const [k, v] of images) {
        if (scene.images.has(k)) v.close();
        else scene.images.set(k, v);
      }
      scene.trees.push(tree);
      this.seeker = { canvas, seeker: new Seeker(tree, session.assets, () => canvas.invalidate()), place: null };
      return this.seeker;
    })();
    this.seekerLoading = { canvas, done };
    void done.finally(() => {
      if (this.seekerLoading?.done === done) this.seekerLoading = null;
    });
    return done;
  }

  /** the seeker follows the node its data names, as the canvas drew it */
  private followSeeker(canvas: GuidedCanvas): void {
    const s = this.seeker;
    if (!s?.seeker.shown || !s.place) return;
    const trees = canvas.scene?.trees ?? [];
    const view = s.place.view ? trees.findIndex((t) => t.root.name === s.place!.view) : -1;
    const found = view >= 0 ? drawnTarget(canvas.laid[view] ?? [], s.place.pointAtId) : null;
    s.seeker.follow(canvas.laid, found ? seekerTargetOf(canvas.laid, found.node) : null);
  }

  private dropSeeker(): void {
    const s = this.seeker;
    this.seeker = null;
    this.seekerLoading = null;
    if (!s) return;
    s.seeker.dispose();
    const trees = s.canvas.scene?.trees;
    const i = trees ? trees.indexOf(s.seeker.tree) : -1;
    if (i >= 0) trees!.splice(i, 1);
  }

  private exposed(): GuideExposed | null {
    const o = this.overlay;
    if (!o) return null;
    const m = o.step.message;
    const tree = o.canvas.scene?.trees.indexOf(o.tree) ?? -1;
    const laid = o.canvas.laid[tree];
    const rectOf = (path: string) => laid?.find((l) => l.node === o.tree.root.find(path))?.rect;
    const pointer = o.kind === "pointer" ? { bubble: rectOf(POINTER.bubble), screen: rectOf(POINTER.canvas), pointing: !!o.target } : {};
    const seeker = !!this.seeker && this.seeker.seeker.shown && this.seeker.seeker.modelLoaded;
    return { group: String(o.step.group.id), index: o.step.index, view: o.step.view, kind: o.kind, tree, text: m.body ? this.nav.session.loc.t(m.body) : "", seeker, ...pointer };
  }

  private remove(): void {
    if (exposing()) window.__arcaneGuide = null;
    this.loading = null;
    const o = this.overlay;
    this.overlay = null;
    o?.bounce?.show(false);
    if (!o?.canvas.scene) return;
    const i = o.canvas.scene.trees.indexOf(o.tree);
    if (i >= 0) o.canvas.scene.trees.splice(i, 1);
    o.canvas.invalidate();
  }
}

const freeImages = (images: Scene["images"]) => {
  for (const img of images.values()) img.close();
};

/** pages opened with ?e2e expose the guide's step (never outside a page) */
const exposing = (): boolean => typeof location !== "undefined" && exposeForTests();

let running: GuideRunner | null = null;

/** A guide message (a pointer, a message bubble or a guide dialog) is on screen now: screens hold their own popups. */
export const guideMessageShowing = (): boolean => (running?.state?.step ?? null) !== null;

/** Starts the guide of the session `nav` runs in (the previous session's stops). */
export function startGuide(nav: Nav): GuideRunner {
  running?.stop();
  const r = new GuideRunner(nav);
  running = r;
  setCanvasGuide(r);
  r.start().catch((e: unknown) => nav.log(e));
  return r;
}
