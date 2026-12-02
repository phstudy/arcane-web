// The quest screen's LIFETIME tab (lifetime quests): the quest tabs with ui_view_achievementsview (bound by
// achievements-bindings.ts) and the currency header. A tap on a quest selects it (its rewards show on the right);
// CLAIM takes the selected quest's rewards once (the claimed quest leaves the list), GO follows its deep link. With
// no lifetime quest left the view says every one is complete. The list follows the player's quest pushes.
import { refuse } from "./refusal";
import { rewardDetailsTaps } from "./reward-details";
import { create } from "@bufbuild/protobuf";
import type { Screen, Session } from "../app";
import type { Gamedata } from "../content/gamedata";
import { ClaimActivityRequestSchema, ClaimActivityResponseSchema, type Player, type PlayerActivity } from "../gen/serverproto_pb";
import { VerticalScroll } from "../ui/scroll";
import type { ImageRef, UiTree } from "../ui/tree";
import { achievementTexts, ACHIEVEMENTS, ACHIEVEMENTS_VIEW, applyAchievementBindings, type AchievementRow } from "./achievements-bindings";
import { locateIcons } from "./bind";
import { followDeepLink } from "./deep-link";
import { applyHudBindings, HUD_BACK, HUD_HOME, HUD_VIEW } from "./home-bindings";
import { followHeader } from "./header-energy";
import { hudFor } from "./hud-config";
import type { Nav } from "./nav";
import { openQuestTab } from "./quest-tabs";
import { applyTabBindings, QuestTab, TAB_VIEW } from "./quests-bindings";
import { isComplete, lifetimeQuests } from "./quests-data";
import { claimOnce } from "./reward-claims";
import { rewardIcons, rewardsOf } from "./reward-items";
import { fetchMissingImages } from "./view-parts";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";
import { LIGHT_SCRIM } from "../server-requests";

declare global {
  interface Window {
    /** what the lifetime quests show, on pages opened with ?e2e (read by the end-to-end test) */
    __arcaneAchievements?: ReturnType<typeof achievementTexts>;
  }
}

export interface AchievementsScene extends Scene {
  /** drawn in order: the tabs (with the screen's background), the lifetime quests, the header */
  trees: [tabs: UiTree, achievements: UiTree, hud: UiTree];
  gd: Gamedata;
  player: Player;
  icons: Map<string, ImageRef>;
  rows: AchievementRow[];
}

export interface AchievementsOptions {
  load?: (session: Session) => Promise<AchievementsScene>;
  /** the achievement selected first (a deep link's parameter) */
  selected?: bigint;
}

export const achievementRows = (player: Player, gd: Gamedata): AchievementRow[] => lifetimeQuests(player).map((quest) => ({ quest, rewards: rewardsOf(quest.rewards, gd) }));

async function loadForSession(session: Session): Promise<AchievementsScene> {
  const [gd, player, tabs, view, hud] = await Promise.all([
    session.gamedata("inventoryItem"),
    session.player(),
    session.assets.prefab(TAB_VIEW),
    session.assets.prefab(ACHIEVEMENTS_VIEW),
    session.assets.prefab(HUD_VIEW),
  ]);
  applyTabBindings(tabs, QuestTab.Achievements);
  applyHudBindings(hud, player, await hudFor(session.assets, gd, player, "quests"));
  return { trees: [tabs, view, hud], images: new Map(), gd, player, icons: new Map(), rows: [] };
}

export function achievementsScreen(nav: Nav, options: AchievementsOptions = {}): Screen {
  const session = nav.session;
  const view = new ViewCanvas<AchievementsScene>("achievements", "achievements");
  rewardDetailsTaps(nav, view); // a reward list's item opens its details
  let scroll: VerticalScroll | undefined;
  /** the selected quest's definition id (the first quest when it is gone) */
  let selectedId: bigint | null = options.selected ?? null;
  let disposed = false;

  const selectedIndex = (rows: readonly AchievementRow[]) => Math.max(0, rows.findIndex((r) => r.quest.definitionId === selectedId));
  /** binds the view for the player now; images it newly needs are fetched before the draw */
  const rebind = async (scene: AchievementsScene) => {
    scene.rows = achievementRows(scene.player, scene.gd);
    const want = scene.rows.flatMap((r) => rewardIcons(r.rewards)).filter((i) => !scene.icons.has(i));
    for (const [k, v] of await locateIcons(session.assets, want)) scene.icons.set(k, v);
    const i = selectedIndex(scene.rows);
    selectedId = scene.rows[i]?.quest.definitionId ?? null;
    applyAchievementBindings(scene.trees[1], scene.rows, i, session.loc, scene.icons);
    await fetchMissingImages(session.assets, scene, [scene.trees[1]]);
    if (disposed) return;
    view.draw();
    if (exposeForTests()) window.__arcaneAchievements = achievementTexts(scene.trees[1]);
  };
  const failed = (e: unknown) => {
    if (disposed) return;
    nav.log(e);
  };
  const claim = async (quest: PlayerActivity) => {
    if (!isComplete(quest)) return refuse(nav.session.assets, view, session.loc.t("PLAYER_ACTIVITY_INCOMPLETE"), "default");
    try {
      await claimOnce(
        session,
        `quest ${quest.definitionId}`,
        LIGHT_SCRIM,
        (send) => send.call("claim_activity", create(ClaimActivityRequestSchema, { definitionId: quest.definitionId }), ClaimActivityResponseSchema),
        { claimedActivity: { id: quest.definitionId, at: quest.currentValue } },
      );
    } catch (e) {
      failed(e);
    }
  };

  const stopHud = followHeader(nav, view, () => {
    const scene = view.scene;
    if (scene && !disposed) rebind(scene).catch(failed);
  });
  const scrollBy = (pixels: number) => {
    if (scroll?.byPixels(pixels)) view.invalidate();
  };
  view.afterDraw = (laid) => scroll?.measure(laid[1]!);
  view.run(
    async () => {
      const scene = await (options.load ?? loadForSession)(session);
      scene.images = await sceneImages(session.assets, scene.trees);
      return scene;
    },
    "the lifetime quests",
    (e) => nav.log(e),
    (scene) => {
      const root = scene.trees[1].root;
      scroll = new VerticalScroll(root.find(ACHIEVEMENTS.viewport), root.find(ACHIEVEMENTS.content));
      return rebind(scene).catch(failed);
    },
  );
  view.onPointer({
    drag: (dy) => scrollBy(-dy),
    wheel: (dy) => scrollBy(dy),
    tap(x, y) {
      const scene = view.scene;
      if (!scene) return;
      const [tabs, achievements, hud] = scene.trees;
      const onHud = view.hitsIn(2, x, y);
      if (onHud.includes(hud.root.find(HUD_BACK))) return nav.back();
      if (onHud.includes(hud.root.find(HUD_HOME))) return nav.home();
      const on = view.hitsIn(1, x, y);
      const root = achievements.root;
      const sel = scene.rows[selectedIndex(scene.rows)]?.quest;
      if (sel && on.includes(root.find(ACHIEVEMENTS.claim)) && root.find(ACHIEVEMENTS.claim).active) return void claim(sel);
      if (sel && on.includes(root.find(ACHIEVEMENTS.go)) && root.find(ACHIEVEMENTS.go).active) {
        if (sel.deepLinkLocation && !followDeepLink(nav, Number(sel.deepLinkLocation), sel.deepLinkSublocation)) nav.log(new Error("That place is not in this client yet."));
        return;
      }
      const i = root.find(ACHIEVEMENTS.content).children.findIndex((row) => on.includes(row));
      const row = scene.rows[i];
      if (row) {
        selectedId = row.quest.definitionId;
        return void rebind(scene).catch(failed);
      }
      openQuestTab(nav, tabs, view.hitsIn(0, x, y), QuestTab.Achievements);
    },
  });
  return {
    el: view.el,
    dispose() {
      disposed = true;
      stopHud();
      view.dispose();
      delete window.__arcaneAchievements;
    },
  };
}
