// The title (the app package's TitleView, with its 3D stage) as the game shows it: over the screens from the moment the
// session begins while the first screen loads, or on its own when the settings play the intro again. A player who has
// not seen the intro watches the view's intro cinematic first (its objects show when its director starts; the game's
// time runs half again as fast while it plays; SKIP jumps to its end); otherwise the view starts at its final board,
// the case. The title is ready to open once the first screen says so (the home screen when its view and world are set
// up, a battle when its first unit comes on): TAP TO CONTINUE with the player's id in two halves and the key hovering.
// The tap opens it: after the view's case-open delay the key and the case play their opening clips, and when the
// case's clip has played and the view's hide delay has passed the title goes. Played from the settings, the intro
// opens the case by itself when it ends (or is skipped) and the game goes back home once the case is open.
//
// The stage films with whichever of its cameras the timeline leaves on (three/view-stage.ts: the board's camera takes
// its brain's live virtual camera). The view's own events play its sounds; its music plays on the view's own channel
// (one at a time, while the music setting is on) and stops when the title goes. Without the app package there is no
// title.
import { nextFrame } from "../frame-rate";
import type { Session } from "../app";
import { sound } from "../audio/sound";
import { TimelinePlayer } from "../cine/timeline";
import { motionNow } from "../motion/clock";
import { gameTime, TimeScalePriority } from "../motion/time-scale";
import { stopMainCamera } from "../three/main-camera";
import { readPrefs } from "../prefs";
import { fieldNode, pathBelow, refNode, setActive, setText, type SoundHook, type UiNode } from "../ui/tree";
import { MountedStage } from "./view-stage-mount";
import { exposeForTests, sceneImages, ViewCanvas, type Located, type Scene } from "./view-canvas";
import type { StageTree } from "../three/view-stage";
import type { UiClip } from "../content/ui-animation";

export const TITLE_VIEW = "ui_view_titleview/titleview";
/** the game's time scale while the intro cinematic plays (motion/time-scale.ts) */
export const INTRO_TIME_SCALE = 1.5;
/** where the player's having seen the intro is kept (per browser) */
const SEEN_KEY = "arcane.titleIntroSeen";
const F = "_serializedFields.";

/** how the title starts: the intro (first launch), the case at once (intro seen), the intro on its own (the settings) */
export type TitleStart = "intro" | "case" | "standalone";
export type TitlePhase = "intro" | "case" | "opening" | "opened" | "done";

/** what the title shows now, as its code sets it */
export interface TitleLook {
  introObjs: boolean;
  caseObjs: boolean;
  skip: boolean;
  loading: boolean;
  tap: boolean;
  keyVfx: boolean;
  key: boolean;
  playerId: boolean;
}

/**
 * The title's course (timing from the view's fields): the intro or the case at once; ready (the first screen) shows
 * the tap to continue and the hovering key; the opening after the case-open delay, the case's clip, the hide delay.
 */
export class TitleFlow {
  phase: TitlePhase;
  /** the game's time scale (the intro's while it plays) */
  timeScale = 1;
  /** when the tap came, when the opening clips started, when the case's clip ended (motion clock) */
  private tapAt = 0;
  private openedAt = 0;
  /** the opening clips started (the key and the case play their opening clips) */
  clipsStarted = false;
  /** the key's own clip was asked to play (ready: it hovers) */
  keyHover = false;
  /** as the view comes: both object lists off, the loading spinner on, the buttons off */
  readonly look: TitleLook = { introObjs: false, caseObjs: false, skip: false, loading: true, tap: false, keyVfx: false, key: false, playerId: true };

  constructor(
    private readonly timing: { caseOpenDelay: number; hideDelay: number; caseClip: number },
    readonly start: TitleStart,
  ) {
    if (start === "case") {
      this.phase = "case";
      this.preCase();
      return;
    }
    this.phase = "intro";
    this.timeScale = INTRO_TIME_SCALE;
    // the intro can be skipped (the tutorial's assets are in place); on its own the player's id is not shown
    this.look.skip = true;
    if (start === "standalone") this.look.playerId = false;
  }

  /** the intro's director started: its objects show, the case's go */
  introPlayed(): void {
    Object.assign(this.look, { introObjs: true, caseObjs: false });
  }

  /** the case's board: the intro's objects go, the case's show */
  private preCase(): void {
    Object.assign(this.look, { introObjs: false, caseObjs: true });
  }

  /** the intro's director stopped (its end, or a skip to it): on its own the case opens, else the case shows */
  introEnded(now: number): void {
    if (this.phase !== "intro") return;
    this.timeScale = 1;
    if (this.start === "standalone") return void this.open(now);
    this.phase = "case";
    this.preCase();
  }

  /** the first screen is ready (the title's launch only): the tap to continue and the key, hovering */
  ready(): void {
    if (this.start === "standalone") return;
    Object.assign(this.look, { loading: false, tap: true, keyVfx: true, key: true });
    this.keyHover = true;
  }

  /** a tap on TAP TO CONTINUE; false when it is not offered */
  tap(now: number): boolean {
    if (this.phase !== "case" || !this.look.tap || !this.look.caseObjs) return false;
    this.open(now);
    return true;
  }

  private open(now: number): void {
    this.phase = "opening";
    this.tapAt = now;
    Object.assign(this.look, { loading: false, tap: false, keyVfx: true, key: false });
  }

  /**
   * time passes: the opening clips start after the delay, the case is open after its clip; the title is done after
   * the hide delay (on its own: at once, the game going home)
   */
  update(now: number): void {
    if (this.phase === "opening" && !this.clipsStarted && now - this.tapAt >= this.timing.caseOpenDelay) {
      this.clipsStarted = true;
      Object.assign(this.look, { keyVfx: true, key: true });
    }
    if (this.phase === "opening" && this.clipsStarted && now - this.tapAt >= this.timing.caseOpenDelay + this.timing.caseClip) {
      this.phase = "opened";
      this.openedAt = now;
    }
    if (this.phase === "opened" && (this.start === "standalone" || now - this.openedAt >= this.timing.hideDelay)) this.phase = "done";
  }
}

/** a player id as the title shows it: its two halves apart */
export function prettyPlayerId(id: string): string {
  const half = Math.trunc(id.length / 2);
  return `${id.slice(0, half)} ${id.slice(half)}`;
}


/** a node's legacy Animation: its clips and the one it plays */
function animationOf(n: UiNode | undefined): { clips: UiClip[]; main: string; wrap: number } | null {
  for (const c of n?.components ?? []) if (c.kind === "Animation" && c.animation.kind === "animation") return c.animation;
  return null;
}

function readSeen(): boolean {
  try {
    return globalThis.localStorage?.getItem(SEEN_KEY) === "1";
  } catch {
    return false;
  }
}
function writeSeen(): void {
  try {
    globalThis.localStorage?.setItem(SEEN_KEY, "1");
  } catch {
    // not kept: the intro plays again next time
  }
}

/**
 * per session: the first screen said the title may open, and the title waiting for it; `opened`: the title of the
 * session's launch stands until it resolves (the case has opened, or there is no title after all)
 */
const readiness = new WeakMap<object, { ready: boolean; wake: (() => void) | null; opened: Promise<void> | null; open: () => void }>();
const readinessOf = (session: object) => {
  let r = readiness.get(session);
  if (!r) readiness.set(session, (r = { ready: false, wake: null, opened: null, open: () => {} }));
  return r;
};

/**
 * While the title of the session's launch stands: resolves once its case has opened (or when it shows no title after
 * all: no app package). Null when no title stands (never shown, or opened already). Home shows its view and its HUD
 * only then, with their title entry tweens, as the game's home does.
 */
export function titleOpening(session: object): Promise<void> | null {
  return readinessOf(session).opened;
}

/** the title of the session's launch stands from now on (titleOpening), until `caseOpened` */
function titleStands(session: object): void {
  const r = readinessOf(session);
  if (r.opened) return;
  r.opened = new Promise<void>((resolve) => {
    r.open = () => {
      r.opened = null;
      r.open = () => {};
      resolve();
    };
  });
}

/** the title's case has opened (or the title is not shown): whoever waits on titleOpening goes on */
const caseOpened = (session: object) => readinessOf(session).open();

/**
 * The first screen is ready for the title to open (the home screen once its view and world are set up, a battle once
 * its first unit comes on): the title's tap to continue shows. Later calls change nothing.
 */
export function titleReady(session: Session): void {
  const r = readinessOf(session);
  r.ready = true;
  r.wake?.();
}

const readyFor = (session: Session): Promise<void> => {
  const r = readinessOf(session);
  return r.ready ? Promise.resolve() : new Promise((resolve) => (r.wake = resolve));
};

/** The title over the page's screens for the session's launch; resolves when it is gone (at once without the app package). */
export function showTitle(session: Session, host: HTMLElement): Promise<void> {
  titleStands(session); // at once: the first screen starts under it
  return runTitle(session, host, readSeen() ? "case" : "intro");
}

/** The intro on its own (the settings): resolves once the case has opened (at once without the app package). */
export function playIntro(session: Session): Promise<void> {
  return runTitle(session, document.body, "standalone");
}

async function runTitle(session: Session, host: HTMLElement, start: TitleStart): Promise<void> {
  const assets = session.assets;
  if (!(await assets.hasPlayerData().catch(() => false))) return caseOpened(session);
  const view = new ViewCanvas<Scene>("title", "title", true);
  view.el.classList.add("title-overlay");
  host.append(view.el);
  let mount: MountedStage | null = null;
  let stop = false;
  /** the game's time scale the title asks for (0: none), and the stop of the scene's camera while it shows */
  let scaleRequest = 0;
  let releaseCamera: (() => void) | null = null;
  /** the view's music, on its own channel */
  let music: string | null = null;
  view.playSounds = (hooks: readonly SoundHook[], event: string) => {
    for (const h of hooks) {
      if (h.event !== event) continue;
      if (h.call !== "PlayMusic") {
        sound.hooks([h], event);
        continue;
      }
      if (!readPrefs().music) continue;
      if (music) sound.stop(music);
      music = h.group;
      sound.play(h.group);
    }
  };
  // on its own the game's music stops for the intro's
  if (start === "standalone") sound.stopMusic();
  try {
    const [tree, root] = await Promise.all([assets.playerPrefab(TITLE_VIEW), assets.playerPrefabRoot(TITLE_VIEW)]);
    const behaviour = tree.root.components.find((c) => c.type === "TitleViewMonoBehaviour");
    const num = (field: string, fallback: number) => behaviour?.numberRefs?.[F + field] ?? fallback;
    const node = (field: string) => fieldNode(tree.root, field);
    const list = (field: string): UiNode[] => {
      const out: UiNode[] = [];
      for (let i = 0; behaviour?.nodeRefs?.[`${F}${field}.${i}`]; i++) {
        const n = refNode(tree.root, tree.root, `${F}${field}.${i}`);
        if (n) out.push(n);
      }
      return out;
    };
    const keyNode = node("KeyAnimation");
    const caseNode = node("CaseOpeningAnimation");
    const keyAnim = animationOf(keyNode);
    const caseAnim = animationOf(caseNode);
    const caseClipName = behaviour?.clipRefs?.[`${F}CaseOpeningAnimationClip`];
    const keyClipName = behaviour?.clipRefs?.[`${F}KeyAnimationClip`];
    const caseClip = caseAnim?.clips.find((c) => c.name === caseClipName) ?? null;
    const keyClip = keyAnim?.clips.find((c) => c.name === keyClipName) ?? null;
    const flow = new TitleFlow({ caseOpenDelay: num("CaseOpenAnimationDelay", 1), hideDelay: num("HideAnimationCompletedDelay", 0.2), caseClip: caseClip?.duration ?? 0 }, start);

    // the scene's camera draws nothing while the title stands and the first screen's views show only once the case
    // has opened: the title's camera clears the whole screen to its colour
    mount = new MountedStage(assets, { bundle: root.bundle, prefab: root.prefab, tree, clearsScreen: true });
    view.underlay(mount.canvas);
    view.attachStage(tree, mount.binding);
    const images = await sceneImages(assets, [tree]);
    await mount.ready;
    // the view is loaded: the scene's main camera draws nothing until the case has opened
    releaseCamera = stopMainCamera();
    const stageTree = mount.view;
    const m = mount;
    const stagePath = (n: UiNode | undefined) => (n && stageTree ? stageTree.find(pathBelow(tree.root, n) ?? "\u0000") : -1);
    // the intro: the view's director on the stage's objects; its stop (its end) moves the title on
    const directorNode = stagePath(node("IntroCinematic"));
    const director = stageTree?.data.directors.find((d) => d.node === directorNode) ?? null;
    const intro = director && stageTree ? new TimelinePlayer(director, stageTree.rig, stageTree.data.clips, { ended: () => introEnded() }) : null;

    /** the intro's last frame, and the final board's animations stopped at their ends (its 2D ones too) */
    const toEnd = (st: StageTree | null) => {
      if (intro) {
        intro.stop();
        intro.evaluate(intro.duration, 0);
      }
      const board = node("FinalTimelineBoard");
      const seqs = view.sequencesOf(tree);
      const walk = (n: UiNode) => {
        const a = animationOf(n);
        const clip = a?.clips.find((c) => c.name === a.main);
        const at = stagePath(n);
        if (clip && st && at >= 0 && !n.rect) st.playLegacy(at, clip, false, clip.duration);
        if (clip && n.rect) seqs.animatorOn(n)?.sampleEnd();
        n.children.forEach(walk);
      };
      if (board) walk(board);
    };
    const introEnded = () => {
      if (flow.phase !== "intro") return;
      writeSeen();
      flow.introEnded(motionNow());
      apply();
    };
    const skip = () => {
      if (flow.phase !== "intro") return;
      // straight to the case's board, the director at its end: its stop follows
      toEnd(stageTree);
      introEnded();
    };
    const setStage = (n: UiNode | undefined, on: boolean) => {
      const at = stagePath(n);
      if (stageTree && at >= 0) stageTree.node(at).setActive(on);
    };
    const playClip = (n: UiNode | undefined, clip: UiClip | null | undefined, loop: boolean) => {
      const at = stagePath(n);
      if (stageTree && clip && at >= 0) stageTree.playLegacy(at, clip, loop);
    };
    let keyHovering = false;
    let clipsPlayed = false;
    const apply = () => {
      const l = flow.look;
      for (const n of list("IntroCinematicObjs")) setActive(n, l.introObjs);
      for (const n of list("CaseOpeningObjs")) setActive(n, l.caseObjs);
      const set = (field: string, on: boolean) => {
        const n = node(field);
        if (n) setActive(n, on);
      };
      set("SkipIntroCinematicButton", l.skip);
      set("LoadingContainer", l.loading);
      set("TapToContinueButton", l.tap);
      set("PlayerIdLabel", l.playerId);
      if (exposeForTests()) {
        const at = (field: string, on: boolean) => {
          const n = node(field);
          const path = on && n ? pathBelow(tree.root, n) : null;
          return path === null ? null : view.locate(0, path);
        };
        window.__arcaneTitle = () => ({ skip: at("SkipIntroCinematicButton", l.skip), tap: at("TapToContinueButton", l.tap) });
      }
      setStage(node("KeyVfx"), l.keyVfx);
      setStage(keyNode, l.key);
      // ready: the key plays its own clip (it hovers); the opening: the key's and the case's opening clips
      if (flow.keyHover && !keyHovering && keyAnim) {
        keyHovering = true;
        playClip(keyNode, keyAnim.clips.find((c) => c.name === keyAnim.main), keyAnim.wrap === 2);
      }
      if (flow.clipsStarted && !clipsPlayed) {
        clipsPlayed = true;
        playClip(keyNode, keyClip, false);
        playClip(caseNode, caseClip, false);
      }
      // the intro's time scale is the game's while it plays
      if (flow.timeScale !== 1 && !scaleRequest) scaleRequest = gameTime.begin(flow.timeScale, TimeScalePriority.Default);
      else if (flow.timeScale === 1 && scaleRequest) {
        gameTime.end(scaleRequest);
        scaleRequest = 0;
      }
      view.invalidate();
    };

    if (flow.phase === "case") {
      toEnd(stageTree);
      writeSeen();
    } else if (intro) {
      intro.play();
      flow.introPlayed();
    } else introEnded();
    apply();
    view.run(async () => ({ trees: [tree], images }), "the title", (e) => console.warn(e));

    if (start !== "standalone")
      void readyFor(session).then(async () => {
        const player = await session.player().catch(() => null);
        const label = node("PlayerIdLabel");
        if (label && player) setText(label, prettyPlayerId(player.id));
        flow.ready();
        apply();
      });

    view.onPointer({
      tap(x, y) {
        const on = view.hitsIn(0, x, y);
        const tapNode = node("TapToContinueButton");
        const skipNode = node("SkipIntroCinematicButton");
        if (skipNode && skipNode.active && on.some((n) => n === skipNode || pathBelow(skipNode, n) !== null)) return skip();
        if (tapNode && on.some((n) => n === tapNode || pathBelow(tapNode, n) !== null) && flow.tap(motionNow())) apply();
      },
    });

    // each frame: the intro plays (on the game's time, at its time scale), the course moves on, the stage draws
    let last: number | null = null;
    let stageNow = 0;
    await new Promise<void>((resolve) => {
      const frame = () => {
        if (stop) return resolve();
        const now = motionNow();
        const dt = last === null ? 0 : Math.max(0, now - last);
        last = now;
        stageNow += dt;
        if (flow.phase === "intro") intro?.update(dt);
        const before = flow.clipsStarted;
        flow.update(now);
        if (flow.clipsStarted !== before) apply();
        // the case has opened: the scene's camera draws again
        if (flow.phase === "opened" || flow.phase === "done") {
          releaseCamera?.();
          caseOpened(session); // the first screen shows its views
        }
        if (flow.phase === "done") return resolve();
        m.stage.resize(view.canvas.width, view.canvas.height);
        m.stage.update(stageNow);
        view.draw();
        nextFrame(frame);
      };
      nextFrame(frame);
    });
  } catch (e) {
    console.warn("title:", e);
  } finally {
    stop = true;
    caseOpened(session); // whatever ended the title (a failure too): the first screen shows
    releaseCamera?.();
    if (scaleRequest) gameTime.end(scaleRequest);
    if (music) sound.stop(music);
    mount?.dispose();
    view.dispose();
    view.el.remove();
    delete window.__arcaneTitle;
  }
}

declare global {
  interface Window {
    /** on pages opened with ?e2e, while the title shows: where its SKIP and its tap to continue are drawn, when they are on */
    __arcaneTitle?: () => { skip: Located | null; tap: Located | null };
  }
}
