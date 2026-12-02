// The passholder screen while no season runs (ui_view_passportseasonpreviewview, with the HUD): the next season to come
// (the earliest to begin) or none. With none, only the no-season part shows. With one that has not begun, the
// no-season part takes its picture, heading (hidden when it has none) and text, and its countdown counts to the
// season's start; those parts stay as the view keeps them (hidden), so the page shows its title and its countdown
// prefix. (A season running, shown by the passholder screen itself, would fill the preview part: its name, dates,
// description, picture, call to action and PURCHASE.) Paths start below the view's root and were read from the v29
// prefab.
import type { Screen } from "../app";
import type { Loc } from "../content/loc";
import { formatTimeLeft } from "../ui/time-format";
import { setActive, setText, textOf, type ImageRef, type UiTree } from "../ui/tree";
import { locateIcons, showTexture } from "./bind";
import { applyHudBindings, HUD_BACK, HUD_HOME, HUD_VIEW } from "./home-bindings";
import { followHeader } from "./header-energy";
import { nextSeason } from "./home-passport";
import { hudFor } from "./hud-config";
import type { Nav } from "./nav";
import { PASSPORT_TABLES, type Season } from "./passport-data";
import { seasonWindows } from "./passport-season";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";
import { serverNow } from "../net/server-clock";

declare global {
  interface Window {
    /** the passholder screen without a season, on pages opened with ?e2e */
    __arcanePassportPreview?: { active: boolean; none: boolean; next: number | null; timer: string };
  }
}

export const PREVIEW_VIEW = "ui_view_passportseasonpreviewview";
const O = "Overlay Canvas";
const NP = `${O}/No Preview Container`;
export const PREVIEW = {
  active: `${O}/Active Preview Container`,
  none: NP,
  image: `${NP}/bg`,
  heading: `${NP}/heading`,
  description: `${NP}/desc/text`,
  timer: `${NP}/timer layout/Timer`,
} as const;

/** Fills the view for the next season (null: none to come) at `now`. */
export function applyPreview(view: UiTree, next: Season | null, icons: ReadonlyMap<string, ImageRef>, loc: Pick<Loc, "t">, now: number): void {
  const root = view.root;
  setActive(root.find(PREVIEW.active), false);
  setActive(root.find(PREVIEW.none), true);
  if (!next) return;
  setText(root.find(PREVIEW.timer), formatTimeLeft(Math.max(0, next.begin - now), loc));
  showTexture(root.find(PREVIEW.image), icons.get(next.inactiveBg));
  setText(root.find(PREVIEW.description), next.inactiveDesc ? loc.t(next.inactiveDesc) : "");
  if (!next.inactiveHeading) setActive(root.find(PREVIEW.heading), false);
  else setText(root.find(PREVIEW.heading), loc.t(next.inactiveHeading));
}

interface PreviewScene extends Scene {
  trees: [UiTree, UiTree];
  next: Season | null;
  icons: Map<string, ImageRef>;
}

export function passportPreviewScreen(nav: Nav): Screen {
  const session = nav.session;
  const now = serverNow;
  const view = new ViewCanvas<PreviewScene>("passport-preview", "passholder season");
  const stopHud = followHeader(nav, view);
  const bind = (scene: PreviewScene) => {
    applyPreview(scene.trees[0], scene.next, scene.icons, session.loc, now());
    const root = scene.trees[0].root;
    if (exposeForTests()) window.__arcanePassportPreview = { active: root.find(PREVIEW.active).active, none: root.find(PREVIEW.none).active, next: scene.next?.id ?? null, timer: textOf(root.find(PREVIEW.timer)) };
    view.invalidate();
  };
  view.run(
    async () => {
      const [gd, windows, player, tree, hud] = await Promise.all([session.gamedata(...PASSPORT_TABLES), seasonWindows(session).catch(() => []), session.player(), session.assets.prefab(PREVIEW_VIEW), session.assets.prefab(HUD_VIEW)]);
      const next = nextSeason(gd.table("passportSeason"), windows, now());
      applyHudBindings(hud, player, await hudFor(session.assets, gd, player, "passport"));
      const icons = await locateIcons(session.assets, next?.inactiveBg ? [next.inactiveBg] : []);
      const scene: PreviewScene = { trees: [tree, hud], images: new Map(), next, icons };
      applyPreview(tree, next, icons, session.loc, now());
      scene.images = await sceneImages(session.assets, [tree, hud]);
      return scene;
    },
    "the passholder season",
    (e) => nav.log(e),
    (scene) => bind(scene),
  );
  const tick = window.setInterval(() => view.scene && bind(view.scene), 1000);
  view.onPointer({
    tap(x, y) {
      const scene = view.scene;
      if (!scene) return;
      const on = view.hitsIn(1, x, y);
      if (on.includes(scene.trees[1].root.find(HUD_BACK))) return nav.back();
      if (on.includes(scene.trees[1].root.find(HUD_HOME))) return nav.home();
    },
  });
  return {
    el: view.el,
    dispose() {
      clearInterval(tick);
      stopHud();
      view.dispose();
      delete window.__arcanePassportPreview;
    },
  };
}
