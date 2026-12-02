// The battle's guide messages on screen (battle/battle-messages.ts decides which one shows): the guide's own views over
// the battle, as the guide draws them outside battles (guide-runner.ts):
//
// - a message bubble (ui_view_tutorialmessagebubbleview) with its text and CONTINUE: only that button takes a tap, and
//   it goes on;
// - a pointer (ui_view_tutorialpointatview) with its text in a bubble away from it, following its target every frame:
//   a control of the battle's views (a card of the hand, the spell, the auto or speed button, the turn order's button,
//   a unit's health bar or one of its status icons), or a unit on the battlefield.
//   - Pointing at a control that takes taps, only that control takes one: it does what it always does, and the guide
//     goes on. A control that takes none, or a message that may be tapped anywhere: any tap goes on (taking it).
//   - Pointing at a unit: the battlefield still takes taps (the HUD's controls do not), and a tap whose nearest unit
//     (within a short distance) is that unit goes on; the unit leaving the battle goes on too.
// - While a pausing message shows, the battle's time stops: at once, or slowing down to a stop over two seconds.
// - A message with seeker data shows the seeker (screens/seeker.ts) by the control its data names (looked up as it is
//   named, without the message's unit), or by the screen's centre; one without moves it away, and it goes when no
//   message is left.
import type { Loc } from "../content/loc";
import { pauseScale } from "../motion/recipes";
import { setActive, setText, type UiNode, type UiTree } from "../ui/tree";
import { within } from "../ui/hit";
import type { LaidOut } from "../ui/layout";
import { BattleMessageQueue, pointAtOf, type BattleMessageDef, type IncomingMessage } from "../battle/battle-messages";
import { aimPointer, BUBBLE, POINTER, PointerBounce } from "./guide-runner";
import { placeFrom } from "./battle-hud";
import { seekerTargetOf, type Seeker } from "./seeker";

/** the bubble's button text */
const CONTINUE_KEY = "TUTORIAL_MSG_BUBBLE_CONTINUE";

type At = { x: number; y: number };

/** what the battle screen gives the guide */
export interface BattleGuideHost {
  /** a control of the battle's views by the original's view name and its "*…" id (undefined: none) */
  control(view: string, id: string): UiNode | undefined;
  /** a living unit's point on screen (canvas pixels; null: not there) */
  unitAt(unit: number): At | null;
  autoBattle(): boolean;
}

/** what a tap did to the guide: "pass" the battle handles it as usual, "held" it goes no further */
export type GuideTap = "pass" | "held";

/** what the guide shows, for the end-to-end test */
export interface BattleGuideExposed {
  id: string;
  kind: "bubble" | "pointer";
  text: string;
  /** a pointer: what it points at ("unit:<id>" or the control's id) and whether it is drawn on it */
  target?: string;
  pointing?: boolean;
  /** the battle's time scale the guide asks (null: none) */
  timeScale: number | null;
  /** where a tap follows the message (CSS pixels): the bubble's button, the pointer's target */
  tapAt?: At;
}

/** a control takes taps: its own graphic is a raycast target, or it is a button */
export function takesTaps(n: UiNode): boolean {
  const graphic = n.components.find((c) => c.kind === "Image" || c.kind === "RawImage" || c.kind === "Text");
  if (graphic) return !!graphic.raycast;
  return n.components.some((c) => c.selectable !== undefined || /Button|Toggle/.test(c.type ?? ""));
}

interface Shown {
  def: BattleMessageDef;
  kind: "bubble" | "pointer";
  /** a pointer's target, and where it is looked up (each frame: a view may make its controls anew, as the hand does) */
  control?: UiNode;
  lookup?: { view: string; id: string };
  unit?: number;
  /** a pointer that goes on with any tap */
  anywhere: boolean;
  drawnAt: At | null;
}

export class BattleGuide {
  readonly queue: BattleMessageQueue;
  private shown: Shown | null = null;
  /** the pause asked: smooth, real seconds since it began */
  private pause: { smooth: boolean; t: number } | null = null;
  /** where the first smooth pause slowed down from (the battle's scale then; the game keeps it for later ones) */
  private rampFrom: number | null = null;
  /** the game's time scale now (the battle's speed), where the first smooth pause slows down from */
  speed = 1;
  private lastLaid: readonly (readonly LaidOut[])[] = [];
  /** the control the seeker stands by (null: the screen's centre) */
  private seekerTarget: UiNode | null = null;
  /** the pointer's bounce, playing while it shows */
  private readonly bounce: PointerBounce;

  constructor(
    private readonly trees: { pointer: UiTree; bubble: UiTree; seeker?: Seeker },
    defs: ReadonlyMap<bigint, BattleMessageDef>,
    private readonly loc: Pick<Loc, "t">,
    private readonly host: BattleGuideHost,
  ) {
    this.bounce = new PointerBounce(trees.pointer.root);
    this.queue = new BattleMessageQueue(defs, {
      autoBattle: () => host.autoBattle(),
      pause: (smooth) => {
        if (smooth && this.rampFrom === null) this.rampFrom = this.speed;
        this.pause = { smooth, t: 0 };
      },
      resume: () => {
        this.pause = null;
      },
      show: (def, unit) => this.show(def, unit),
      hide: () => {
        this.shown = null;
        this.trees.seeker?.hide();
      },
    });
  }

  /** the messages of an update the battle plays (shown by `deliver`, once the views are drawn for it) */
  receive(messages: readonly IncomingMessage[]): void {
    this.queue.arrive(messages);
  }

  /** the battle's views are drawn for the updates played: their messages show (`handComing`: they wait for the hand) */
  deliver(handComing: boolean): void {
    this.queue.deliver(handComing);
  }

  unitGone(unit: number): void {
    this.queue.unitGone(unit);
  }

  /** lets `realDt` real seconds pass (a smooth pause slows down) */
  tick(realDt: number): void {
    if (this.pause) this.pause.t += realDt;
  }

  /** the battle's time scale while a pause is asked (it replaces the battle speed's), null: none asked */
  get timeScale(): number | null {
    return this.pause ? pauseScale(this.pause.smooth, this.rampFrom ?? this.speed, this.pause.t) : null;
  }

  /** a message is on screen */
  get showing(): boolean {
    return this.shown !== null;
  }

  private show(def: BattleMessageDef, unit: number): boolean {
    const shown = this.showMessage(def, unit);
    if (shown) this.showSeeker(def);
    return shown;
  }

  private showSeeker(def: BattleMessageDef): void {
    const seeker = this.trees.seeker;
    if (!seeker) return;
    const s = def.seeker;
    if (!s) return seeker.hide();
    this.seekerTarget = s.view ? (this.host.control(s.view, s.pointAtId) ?? null) : null;
    seeker.show(s);
  }

  private showMessage(def: BattleMessageDef, unit: number): boolean {
    const t = (k: string) => (k ? this.loc.t(k) : "");
    if (def.type === "SIMPLE_MESSAGE") {
      const r = this.trees.bubble.root;
      setText(r.find(BUBBLE.message), t(def.body));
      setText(r.find(BUBBLE.okText), t(CONTINUE_KEY));
      this.shown = { def, kind: "bubble", anywhere: false, drawnAt: null };
      return true;
    }
    const at = pointAtOf(def, unit);
    let control: UiNode | undefined;
    if ("unit" in at) {
      if (!this.host.unitAt(at.unit)) return false;
    } else {
      control = this.host.control(at.view, at.id);
      if (!control) {
        console.warn(`battle message ${def.id}: no point-at "${at.id}" in ${at.view}`);
        return false;
      }
    }
    const anywhere = def.tapAnywhere || (control !== undefined && !takesTaps(control));
    const r = this.trees.pointer.root;
    setActive(r.find(POINTER.catcher), anywhere);
    setActive(r.find(POINTER.arrow), anywhere);
    setActive(r.find(POINTER.hand), !anywhere);
    setActive(r.find(POINTER.bubble), !!def.body);
    setText(r.find(POINTER.message), t(def.body));
    r.active = false; // drawn once placed on its target
    this.shown = { def, kind: "pointer", ...(control ? { control, lookup: at as { view: string; id: string } } : {}), ...("unit" in at ? { unit: at.unit } : {}), anywhere, drawnAt: null };
    return true;
  }

  /**
   * The guide's trees to draw over the battle this frame, its pointer placed on its target as `laid` (the last layout
   * of the screen's trees) drew it.
   */
  frame(laid: readonly (readonly LaidOut[])[]): UiTree[] {
    const seeker = this.trees.seeker;
    if (seeker?.shown) {
      seeker.follow(laid, this.seekerTarget ? seekerTargetOf(laid, this.seekerTarget) : null);
      return [...this.message(laid), seeker.tree];
    }
    return this.message(laid);
  }

  /** the battle went: the pointer's bounce stops */
  dispose(): void {
    this.bounce.show(false);
  }

  private message(laid: readonly (readonly LaidOut[])[]): UiTree[] {
    this.lastLaid = laid;
    const s = this.shown;
    this.bounce.show(s?.kind === "pointer" && this.trees.pointer.root.active);
    if (!s) return [];
    if (s.kind === "bubble") return [this.trees.bubble];
    const root = this.trees.pointer.root;
    if (s.lookup) s.control = this.host.control(s.lookup.view, s.lookup.id) ?? s.control;
    const at = s.unit !== undefined ? this.host.unitAt(s.unit) : s.control ? pivotOf(laid, s.control) : null;
    s.drawnAt = at;
    const canvas = root.find(POINTER.canvas);
    const size = laid.flat().find((l) => l.node === canvas)?.size;
    const local = at && placeFrom(laid)(canvas, at);
    // its target not drawn: hidden; the pointer not laid out yet: laid out this frame, placed on the next
    root.active = at !== null;
    this.bounce.show(root.active);
    if (!at || !local || !size) return [this.trees.pointer];
    aimPointer(root, local, size);
    return [this.trees.pointer];
  }

  /**
   * A tap on the battle's screen (`on`: the nodes it hit, top first): what the guide does with it. `field`: the tap is
   * on the battlefield (no card, no HUD control); `nearestUnit`: the unit the tap is on (the battle's unit tap).
   */
  tap(on: readonly UiNode[], field: boolean, nearestUnit: () => number | null): GuideTap {
    const s = this.shown;
    if (!s) return "pass";
    if (s.kind === "bubble") {
      if (within(this.trees.bubble.root.find(BUBBLE.ok), on)) this.queue.next();
      return "held";
    }
    if (s.anywhere) {
      this.queue.next();
      return "held";
    }
    if (s.control) {
      if (!within(s.control, on)) return "held";
      this.queue.next();
      return "pass";
    }
    // a unit: the battlefield takes the tap
    if (!field) return "held";
    if (nearestUnit() === s.unit) this.queue.next();
    return "pass";
  }

  /** a press may start (a card's or the battlefield's hold) where the guide lets taps through */
  pressAllowed(on: readonly UiNode[], field: boolean): boolean {
    const s = this.shown;
    if (!s) return true;
    if (s.kind === "bubble" || s.anywhere) return false;
    return s.control ? within(s.control, on) : field;
  }

  /** what the guide shows (`ratio`: canvas pixels per CSS pixel) */
  exposed(ratio: number): BattleGuideExposed | null {
    const s = this.shown;
    if (!s) return null;
    const text = s.def.body ? this.loc.t(s.def.body) : "";
    const css = (p: At | null | undefined) => (p ? { tapAt: { x: p.x / ratio, y: p.y / ratio } } : {});
    const base = { id: String(s.def.id), kind: s.kind, text, timeScale: this.timeScale };
    if (s.kind === "bubble") {
      const ok = this.lastLaid.flat().find((l) => l.node === this.trees.bubble.root.find(BUBBLE.ok));
      return { ...base, ...css(ok && { x: ok.rect.x + ok.rect.w / 2, y: ok.rect.y + ok.rect.h / 2 }) };
    }
    return { ...base, target: s.unit !== undefined ? `unit:${s.unit}` : s.def.pointAtId, pointing: s.drawnAt !== null && this.trees.pointer.root.active, ...css(s.control ? centreOf(this.lastLaid, s.control) : s.drawnAt) };
  }
}

/** the point a node's pivot is drawn at in `laid` (canvas pixels), null: not drawn */
export function pivotOf(laid: readonly (readonly LaidOut[])[], node: UiNode): At | null {
  for (const tree of laid)
    for (const l of tree) {
      if (l.node !== node) continue;
      if (l.alpha <= 0) return null;
      const p = node.rect?.pivot ?? { x: 0.5, y: 0.5 };
      const [a, b, c, d, e, f] = l.matrix;
      const x = p.x * l.size.w;
      const y = (1 - p.y) * l.size.h;
      return { x: a * x + c * y + e, y: b * x + d * y + f };
    }
  return null;
}

const centreOf = (laid: readonly (readonly LaidOut[])[], node: UiNode): At | null => {
  const l = laid.flat().find((x) => x.node === node);
  return l ? { x: l.rect.x + l.rect.w / 2, y: l.rect.y + l.rect.h / 2 } : null;
};
