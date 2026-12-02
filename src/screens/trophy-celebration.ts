// The trophy celebration popup (ui_view_profiletrophycelebrationview): a trophy just earned, over the screen that
// earned it. The view's 3D world (the sorcerer, the space ambience, the card effects and the trophy's badge) is played
// by its director and filmed by its camera into the render texture its full-screen RawImage shows; the trophy's model
// stands on the badge, scaled by the view's trophy scale. The popup's own canvas (title, text, CONTINUE) is
// transparent until the director has played, then fades in over the view's UI-in duration (real time). CONTINUE or a
// tap on the scrim closes it.
//
// Shown for each trophy a battle's rewards or an event group's activation grant (one after another, each when the one
// before closed): `celebrateTrophies`.
import type { Screen } from "../app";
import type { Gamedata } from "../content/gamedata";
import type { InventoryDelta } from "../gen/serverproto_pb";
import { motion, motionNow, frameStep } from "../motion/clock";
import { groupAlpha } from "../motion/ui";
import { TimelinePlayer } from "../cine/timeline";
import { WrapMode } from "../cine/timeline";
import type { LiveImage } from "../ui/gl/renderer";
import { showRenderTexture, type RenderTextureSource } from "../ui/render-texture";
import { pathBelow, refNode, setActive, type UiNode, type UiTree } from "../ui/tree";
import { within } from "../ui/hit";
import { popupView, type Nav } from "./nav";
import { grantedTrophies, type Trophy } from "./profile-trophies";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";
import { MountedStage } from "./view-stage-mount";

export const TROPHY_CELEBRATION_VIEW = "ui_view_profiletrophycelebrationview";
const PREFAB = "profiletrophycelebrationview";
export const CELEBRATION = {
  ui: "Overlay Canvas",
  scrim: "Overlay Canvas/Scrim",
  continue: "Overlay Canvas/Continue Button",
  film: "Overlay Canvas_TrophyVfx",
  filmImage: "Overlay Canvas_TrophyVfx/RawImage_vfxCam",
  camera: "vfx_PlayerTrophy/Camera",
  /** a world-space canvas of the 3D world (drawn by the film, not as a 2D canvas) */
  worldCanvas: "vfx_PlayerTrophy/World_Space_Canvas_02",
};
const F = "_serializedFields.";

declare global {
  interface Window {
    /** the trophy celebration shown, on pages opened with ?e2e */
    __arcaneTrophyCelebration?: { trophy: string; uiAlpha: number };
  }
}

/**
 * The popup's canvas order: the view's main canvas takes the view's place among the screen's views, above the film's
 * canvas (whose own order is fixed), so the film draws first and the title and CONTINUE over it.
 */
export function orderCelebrationCanvases(view: UiTree): void {
  const root = view.root;
  const film = root.find(CELEBRATION.film);
  root.children = [film, ...root.children.filter((c) => c !== film)];
  setActive(root.find(CELEBRATION.worldCanvas), false);
}

/** whether a tap on these nodes closes the popup (its close handlers: the scrim and CONTINUE) */
export function celebrationCloses(view: UiTree, on: readonly UiNode[]): boolean {
  const root = view.root;
  return [CELEBRATION.continue, CELEBRATION.scrim].some((p) => {
    const n = root.find(p);
    return n.active && within(n, on as UiNode[]);
  });
}

/** The view's 3D world as a render texture: stepped and filmed when its RawImage is drawn, at the image's pixel size. */
class StageFilm implements RenderTextureSource {
  readonly image: LiveImage;
  rect = { x: 0, y: 0, w: 1, h: 1 };
  private last = Number.NaN;
  /** the size the RawImage is drawn at (pixels) */
  size = { w: 1, h: 1 };

  constructor(
    private readonly mount: MountedStage,
    private readonly step: (dt: number) => void,
  ) {
    this.image = { canvas: mount.canvas, width: 1, height: 1, version: 0 };
  }

  refresh(): void {
    const now = motionNow();
    if (now === this.last) return;
    const dt = Number.isNaN(this.last) ? 0 : frameStep(now - this.last);
    this.last = now;
    this.step(dt);
    const { w, h } = this.size;
    this.mount.stage.resize(w, h);
    const img = this.image as { width: number; height: number; version: number };
    img.width = w;
    img.height = h;
    this.rect = { x: 0, y: 0, w, h };
    this.mount.stage.update(now);
    img.version++;
  }
}

interface CelebrationScene extends Scene {
  trees: [UiTree];
}

/** The celebration of `trophy`; `closed` runs once it closes (the next celebration, or what waited for it). */
export function trophyCelebrationScreen(nav: Nav, trophy: Trophy, closed: () => void = () => {}): Screen {
  const session = nav.session;
  const view = new ViewCanvas<CelebrationScene>("trophy-celebration", "trophy celebration", true);
  let mount: MountedStage | null = null;
  let film: StageFilm | null = null;
  let disposed = false;
  let done = false;
  let uiGroup: UiNode | null = null;
  const close = () => {
    if (done) return;
    done = true;
    nav.back();
    closed();
  };
  const publish = () => {
    if (!exposeForTests()) return;
    window.__arcaneTrophyCelebration = { trophy: String(trophy.id), uiAlpha: uiGroup?.component("CanvasGroup")?.alpha ?? 1 };
  };

  view.run(
    async () => {
      const tree = await session.assets.prefab(TROPHY_CELEBRATION_VIEW);
      orderCelebrationCanvases(tree);
      return { trees: [tree] as [UiTree], images: await sceneImages(session.assets, [tree]) };
    },
    "the trophy celebration",
    (e) => nav.log(e),
    async (scene) => {
      const tree = scene.trees[0];
      const behaviour = tree.root.components.find((c) => c.numberRefs?.[`${F}TrophyScale`] !== undefined);
      const scale = behaviour?.numberRefs?.[`${F}TrophyScale`] ?? 1;
      const uiIn = behaviour?.numberRefs?.[`${F}UiInDuration`] ?? 0.5;
      const field = (name: string) => refNode(tree.root, tree.root, `${F}${name}`);
      uiGroup = field("CanvasGroup") ?? null;
      const trophyRoot = field("TrophyRoot");
      const directorNode = field("SorcererAnim");
      publish();
      const m = new MountedStage(session.assets, { bundle: TROPHY_CELEBRATION_VIEW, prefab: PREFAB, tree, camera: CELEBRATION.camera });
      mount = m;
      view.attachStage(tree, m.binding);
      await m.ready;
      if (disposed) return;
      const stageTree = m.view;
      const at = (n: UiNode | undefined) => (n && stageTree ? stageTree.find(pathBelow(tree.root, n) ?? "\u0000") : -1);
      const dNode = at(directorNode);
      const director = stageTree?.data.directors.find((d) => d.node === dNode) ?? null;
      // the director holds its last frame; once it has played the popup's canvas fades in
      const player = director && stageTree ? new TimelinePlayer({ ...director, wrap: WrapMode.Hold }, stageTree.rig, stageTree.data.clips) : null;
      player?.play();
      let shown = false;
      const showUi = () => {
        if (shown || !uiGroup) return;
        shown = true;
        motion.to(uiGroup, groupAlpha, [1], uiIn, "unscaled");
        view.invalidate();
      };
      if (!player) showUi();
      film = new StageFilm(m, (dt) => {
        player?.update(dt);
        if (player && player.time >= player.duration) showUi();
        publish();
      });
      showRenderTexture(tree.root.find(CELEBRATION.filmImage), film);
      const path = trophyRoot ? pathBelow(tree.root, trophyRoot) : null;
      if (trophy.model && path !== null) await m.addPrefabCopy(trophy.model, path, { position: [0, 0, 0], euler: [0, 0, 0], scale: [scale, scale, scale] });
      view.invalidate();
    },
  );
  view.afterDraw = (laid) => {
    const scene = view.scene;
    if (!film || !scene) return;
    const img = scene.trees[0].root.find(CELEBRATION.filmImage);
    const o = laid[0]?.find((l) => l.node === img);
    if (o) film.size = { w: Math.max(1, Math.round(o.rect.w)), h: Math.max(1, Math.round(o.rect.h)) };
  };
  view.onPointer({
    tap(x, y) {
      const scene = view.scene;
      if (scene && celebrationCloses(scene.trees[0], view.hitsIn(0, x, y))) close();
    },
  });
  return {
    el: view.el,
    dispose() {
      disposed = true;
      mount?.dispose();
      view.dispose();
      delete window.__arcaneTrophyCelebration;
    },
  };
}

/**
 * Celebrates each trophy `delta` grants, one popup after another (each when the one before closed); resolves once the
 * last closed (at once when there is none).
 */
export function celebrateTrophies(nav: Nav, gd: Gamedata, delta: Pick<InventoryDelta, "items"> | undefined, only: "first" | "all" = "all"): Promise<void> {
  const list = grantedTrophies(gd, delta);
  const queue = only === "first" ? list.slice(0, 1) : list;
  return new Promise((resolve) => {
    const next = () => {
      const t = queue.shift();
      if (!t) return resolve();
      nav.push(popupView((n) => trophyCelebrationScreen(n, t, next)));
    };
    next();
  });
}

