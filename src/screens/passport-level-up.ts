// The passholder tier-reached popup (ui_view_passportseasonlevelupview), shown for the tiers the server just paid (the
// session's pending passholder level up): the tier reached, the rewards received, and, without a pass, what that pass
// would have paid by now with its UPGRADE (which opens the store's passholder tab). CONTINUE or a tap outside closes
// it. Shown by the passholder screens after a tier, the home screen when one is pending, and the pack opening after a
// pass or booster bought in the store. Without an active season (or with the feature locked) it closes at once,
// leaving nothing pending.
import type { Screen, Session } from "../app";
import type { Gamedata, Row } from "../content/gamedata";
import type { PassportSeasonLevelUp } from "../gen/serverproto_pb";
import type { ImageRef, UiTree } from "../ui/tree";
import { locateIcons } from "./bind";
import type { Nav } from "./nav";
import { applyLevelUpBindings, itemIcon, itemRewards, LEVEL_UP, LEVEL_UP_VIEW, type LevelUpData } from "./passport-bindings";
import { hasGold, hasPlatinum, itemSortOrder, levelOf, levelTable, missedRewards, passportUnlocked, seasonXp, type Season } from "./passport-data";
import { currentSeason } from "./passport-season";
import { rewardIcons, rewardsOf } from "./reward-items";
import { storeScreen } from "./store";
import { tappedCloseHandler, within } from "../ui/hit";
import { isInteractable } from "./button-state";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";
import { refuse } from "./refusal";
import { storeTabId } from "./store-tab-ids";
import { serverNow } from "../net/server-clock";

declare global {
  interface Window {
    /** what the passholder level-up popup shows, on pages opened with ?e2e */
    __arcanePassportLevelUp?: { tier: number; received: number; missedGold: number | null; missedPlatinum: number | null };
  }
}

interface LevelUpScene extends Scene {
  trees: [UiTree];
  season: Season;
}

export interface PassportLevelUpOptions {
  /** a pass bought later paid the tiers already reached (the title says so) */
  backfill?: boolean;
  now?: () => number;
  /** the level up to show, already taken from the session (else the session's pending one is taken here) */
  levelUp?: PassportSeasonLevelUp;
}

/** What the popup shows for a level up of `season`, from the player now. */
export async function levelUpData(session: Session, season: Season, gd: Gamedata, up: PassportSeasonLevelUp, backfill: boolean): Promise<LevelUpData> {
  const player = await session.player();
  const level = levelOf(levelTable(gd), seasonXp(player, season));
  const gold = hasGold(player, season);
  const platinum = hasPlatinum(player, season);
  const order = ((gd.single("constants").itemSortOrder as Row[] | undefined) ?? []).map((o) => ({ itemId: Number(o.itemId ?? 0), itemType: String(o.itemType ?? "") }));
  const items = gd.byId("inventoryItem");
  const sortOf = (id: number) => itemSortOrder(order, id, String(items.get(id)?.type ?? ""));
  const missed = (track: "premium" | "platinum") => {
    const m = missedRewards(season, level, track, sortOf);
    return m ? itemRewards(m, gd) : null;
  };
  return {
    season,
    level,
    backfill,
    gold,
    platinum,
    playerLevel: Number(player.level),
    received: rewardsOf(up.inventoryDelta?.items.filter((i) => i.count > 0n) ?? [], gd),
    missedGold: gold ? null : missed("premium"),
    missedPlatinum: platinum || !season.platinumItem ? null : missed("platinum"),
  };
}

/** Takes the session's pending passholder level up and shows it; nothing pending: goes back. */
export function passportLevelUpScreen(nav: Nav, options: PassportLevelUpOptions = {}): Screen {
  const session = nav.session;
  const now = options.now ?? serverNow;
  const view = new ViewCanvas<LevelUpScene>("passport-level-up", "passholder tier reached");
  const up = options.levelUp ?? session.takePassportLevelUp();
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    nav.back();
  };
  view.run(
    async () => {
      const player = await session.player();
      const { season, gd } = await currentSeason(session, now());
      if (!up || !season || !passportUnlocked(player)) throw new Error("no passholder tier to show");
      const tree = await session.assets.prefab(LEVEL_UP_VIEW);
      const data = await levelUpData(session, season, gd, up, !!options.backfill);
      const icons: Map<string, ImageRef> = await locateIcons(session.assets, [
        ...rewardIcons([...data.received, ...(data.missedGold ?? []), ...(data.missedPlatinum ?? [])]),
        itemIcon(gd, season.passportItem),
        itemIcon(gd, season.platinumItem),
      ]);
      applyLevelUpBindings(tree, data, gd, icons, session.loc);
      if (exposeForTests())
        window.__arcanePassportLevelUp = { tier: data.level, received: data.received.length, missedGold: data.missedGold?.length ?? null, missedPlatinum: data.missedPlatinum?.length ?? null };
      return { trees: [tree], images: await sceneImages(session.assets, [tree]), season };
    },
    "the passholder tier",
    (e) => {
      nav.log(e);
      close(); // nothing to show: the popup closes as the original's does
    },
  );
  view.onPointer({
    tap(x, y) {
      const scene = view.scene;
      if (!scene) return;
      const root = scene.trees[0].root;
      const on = view.hits(x, y);
      const tab = (n: Nav) => storeScreen(n, { tab: undefined });
      for (const p of [LEVEL_UP.gold, LEVEL_UP.platinum]) {
        const b = root.find(p);
        if (b.active && within(b, on)) {
          // the Platinum upgrade below the season's player level refuses, saying the level it needs
          if (!isInteractable(b)) return p === LEVEL_UP.platinum ? refuse(session.assets, view, session.loc.t("PASSPORT_SEASON_PLATINUM_LEVEL_REQUIREMENT", scene.season.platinumLevel)) : undefined;
          return void passportStoreTab(session).then((id) => nav.replace((n) => storeScreen(n, { tab: id })), () => nav.replace(tab));
        }
      }
      if (tappedCloseHandler(scene.trees[0], on)) close();
    },
  });
  return {
    el: view.el,
    dispose() {
      view.dispose();
      delete window.__arcanePassportLevelUp;
    },
  };
}

/** the store's passholder tab (constants.storeTabs.passportTab) */
export const passportStoreTab = (session: Pick<Session, "gamedata">): Promise<bigint> => storeTabId(session, "passportTab");
