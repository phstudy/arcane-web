// The alert text (ui_view_alerttextview): a short line over the screen that says what just happened (a player blocked,
// a friend request sent). It shows at once in its default look (its backgrounds on, the default label), rises and
// fades out as the view's own timing fields say (src/motion/recipes.ts alertTextSequence); a new alert restarts it. The battle look (the other
// label, no backgrounds) is the battle's own. A screen hosts it with AlertTextLayer: the view drawn over its others.
// Paths start below the view's root and were read from the v29 prefab.
import { nextFrame } from "../frame-rate";
import type { Assets } from "../content/assets";
import { alertTextSequence } from "../motion/recipes";
import { playViewSound } from "../audio/view-sound";
import { motion as appMotion, tickMotion } from "../motion/clock";
import type { Motion, Sequence } from "../motion/tween";
import { fieldNode, setActive, setText, textOf, type UiNode, type UiTree } from "../ui/tree";
import { sceneImages, type Scene, type ViewCanvas } from "./view-canvas";

export const ALERT_TEXT_VIEW = "ui_view_alerttextview";
const R = "Overlay Canvas/Text Root";
export const ALERT_TEXT = {
  root: R,
  backgrounds: [`${R}/BG`, `${R}/BG (1)`],
  label: `${R}/Default Style Label`,
  battleLabel: `${R}/Battle Style Label`,
} as const;

const FIELDS = "_serializedFields";

/** the node a view field names, or the one at `path` */
function fieldOrPath(root: UiNode, field: string, path: string): UiNode {
  return fieldNode(root, field) ?? root.find(path);
}

/**
 * The sound an alert plays (the view's fields): the default one, none, the battle's final encounter sting, or the
 * negative one (an action refused: not enough of something, a squad that breaks a rule, ...).
 */
export type AlertAudio = "default" | "none" | "finalEncounter" | "negative";
export const ALERT_AUDIO_FIELD: Record<AlertAudio, string | null> = { default: "DefaultAudio", none: null, finalEncounter: "BattleFinalEncounterAudio", negative: "NegativeAudio" };

/** The alert view: `show` starts an alert (its sequence on `motion`), `apply` binds the frame. */
export class AlertText {
  private readonly seq: Sequence;
  private text = "";

  constructor(
    readonly tree: UiTree,
    motion: Motion,
  ) {
    setActive(tree.root.find(ALERT_TEXT.battleLabel), false);
    const behaviour = tree.root.components.find((c) => c.numberRefs?.[`${FIELDS}.MoveSpeed`] !== undefined);
    const n = behaviour?.numberRefs ?? {};
    const timing = { fadeOutDelay: n[`${FIELDS}.FadeOutDelay`] ?? 0, fadeOutDuration: n[`${FIELDS}.FadeOutDuration`] ?? 0, moveSpeed: n[`${FIELDS}.MoveSpeed`] ?? 0 };
    const root = fieldOrPath(tree.root, "AlertRootRect", ALERT_TEXT.root);
    this.seq = motion.add(alertTextSequence(fieldOrPath(tree.root, "CanvasGroup", ALERT_TEXT.root), root, timing), "scaled");
    this.apply();
  }

  /** an alert is on screen */
  get shown(): boolean {
    return this.seq.isPlaying;
  }

  show(text: string): void {
    this.text = text;
    this.seq.restart();
  }

  apply(): void {
    const root = this.tree.root.find(ALERT_TEXT.root);
    setActive(root, this.shown);
    if (!this.shown) return;
    for (const p of ALERT_TEXT.backgrounds) setActive(this.tree.root.find(p), true);
    setText(this.tree.root.find(ALERT_TEXT.label), this.text);
  }

  /** what the alert says while shown (null: none) */
  texts(): string | null {
    return this.shown ? textOf(this.tree.root.find(ALERT_TEXT.label)) : null;
  }
}

/** the clock and frame scheduler the layer runs on (tests drive both) */
export interface AlertClock {
  frame(fn: () => void): void;
  /** the motion clock the alert's sequence runs on, and its tick (advances it to now) */
  motion: Motion;
  tick(): void;
}

const browserClock: AlertClock = { frame: (fn) => void nextFrame(fn), motion: appMotion, tick: tickMotion };

/**
 * An alert text over a screen's views: loaded on its first alert, its tree drawn on top of the screen's trees while
 * an alert shows (it takes no input).
 */
export class AlertTextLayer {
  private alert: AlertText | null = null;
  private loading: Promise<AlertText | null> | null = null;
  private running = false;
  private disposed = false;

  constructor(
    private readonly assets: Pick<Assets, "prefab" | "image">,
    private readonly view: Pick<ViewCanvas<Scene>, "scene" | "invalidate">,
    private readonly clock: AlertClock = browserClock,
    /** the images of the alert's view (tests give none) */
    private readonly images: (tree: UiTree) => Promise<Scene["images"]> = (tree) => sceneImages(assets, [tree]),
    /** plays an alert's sound (the view's field naming it) */
    private readonly play: (field: string) => void = (field) => "viewData" in assets && playViewSound(assets as Assets, ALERT_TEXT_VIEW, field),
  ) {}

  /** what the alert says while shown */
  get text(): string | null {
    return this.alert?.texts() ?? null;
  }

  async show(text: string, audio: AlertAudio = "default"): Promise<void> {
    const loading = (this.loading ??= this.load());
    const alert = await loading.catch((e: unknown) => {
      this.loading = null;
      throw e;
    });
    if (!alert) this.loading = null; // the view was not ready: the next alert loads it again
    if (!alert || this.disposed) return;
    const scene = this.view.scene;
    if (!scene) return;
    if (!scene.trees.includes(alert.tree)) scene.trees.push(alert.tree);
    else scene.trees.push(...scene.trees.splice(scene.trees.indexOf(alert.tree), 1)); // on top of popups opened since
    alert.show(text);
    const field = ALERT_AUDIO_FIELD[audio];
    if (field) this.play(field);
    alert.apply();
    this.view.invalidate();
    if (!this.running) {
      this.running = true;
      this.clock.frame(this.tick);
    }
  }

  dispose(): void {
    this.disposed = true;
  }

  private readonly tick = () => {
    const alert = this.alert;
    if (!alert || this.disposed) return void (this.running = false);
    this.clock.tick();
    alert.apply();
    this.view.invalidate();
    if (alert.shown) this.clock.frame(this.tick);
    else {
      this.running = false;
      const scene = this.view.scene;
      if (scene) scene.trees = scene.trees.filter((t) => t !== alert.tree);
    }
  };

  private async load(): Promise<AlertText | null> {
    const tree = await this.assets.prefab(ALERT_TEXT_VIEW);
    const scene = this.view.scene;
    if (!scene || this.disposed) return null;
    for (const [k, v] of await this.images(tree)) if (!scene.images.has(k)) scene.images.set(k, v);
    return (this.alert = new AlertText(tree, this.clock.motion));
  }
}
