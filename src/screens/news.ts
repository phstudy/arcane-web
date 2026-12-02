// The news (the inbox's NEWS): the server's news page in the player's language, shown in the in-app browser's place
// (ui_view_inappbrowserplaceholderview: the page fills its Browser Rect) under the header, which has only its back
// and home buttons. The page is the server's own (what runs now and next); back goes back, home goes home. Opening it
// clears the NEWS badge until the page changes again (its Last-Modified, badges/feeds.ts).
import type { Screen } from "../app";
import { readPrefs } from "../prefs";
import { setActive, type UiTree } from "../ui/tree";
import { applyHudBindings, HUD_BACK, HUD_HOME, HUD_VIEW } from "./home-bindings";
import { followHeader } from "./header-energy";
import { hudFor } from "./hud-config";
import type { Nav } from "./nav";
import { sceneImages, ViewCanvas, type Scene } from "./view-canvas";

export const BROWSER_VIEW = "ui_view_inappbrowserplaceholderview";
export const BROWSER = { rect: "Overlay Canvas/Safe Area/Browser Rect", message: "Overlay Canvas/Safe Area/Label" } as const;

/** The news page of a client language ("English", "PortugueseBrazilian": the server names its pages in camel case). */
export function newsUrl(server: string, language: string): string {
  const lang = language ? language[0]!.toLowerCase() + language.slice(1) : "english";
  return `${server.replace(/\/+$/, "")}/news/${lang}`;
}

/** The address whose Last-Modified says when the news page last changed (the NEWS badge's). */
export const newsLastModifiedUrl = (server: string): string => `${server.replace(/\/+$/, "")}/news`;

interface NewsScene extends Scene {
  /** drawn in order: the browser's placeholder, the header */
  trees: [browser: UiTree, hud: UiTree];
}

export function newsScreen(nav: Nav): Screen {
  const session = nav.session;
  const view = new ViewCanvas<NewsScene>("news", "news");
  const frame = document.createElement("iframe");
  frame.className = "news-page";
  frame.title = "News";
  frame.style.cssText = "position:absolute;border:0;background:#141a4a;display:none";
  frame.src = newsUrl(session.conn.server, readPrefs().language);
  view.el.style.position = "relative";
  const stopHud = followHeader(nav, view);
  session.badges.sawNews(); // opened: the NEWS badge clears until the page changes again
  view.el.append(frame);

  // the page fills the placeholder's browser rect wherever the layout put it
  view.afterDraw = (laid) => {
    const at = laid[0]?.find((l) => l.node.name === "Browser Rect");
    const c = view.canvas;
    if (!at || !c.width) return;
    const k = c.clientWidth / c.width;
    Object.assign(frame.style, { left: `${at.rect.x * k}px`, top: `${at.rect.y * k}px`, width: `${at.rect.w * k}px`, height: `${at.rect.h * k}px`, display: "block" });
  };
  view.run(
    async () => {
      const [browser, hud, gd, player] = await Promise.all([session.assets.prefab(BROWSER_VIEW), session.assets.prefab(HUD_VIEW), session.gamedata(), session.player()]);
      setActive(browser.root.find(BROWSER.message), false);
      applyHudBindings(hud, player, await hudFor(session.assets, gd, player, "news")); // back and home only
      const trees: NewsScene["trees"] = [browser, hud];
      return { trees, images: await sceneImages(session.assets, trees) };
    },
    "the news",
    (e) => nav.log(e),
  );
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
      frame.remove();
      stopHud();
      view.dispose();
    },
  };
}
