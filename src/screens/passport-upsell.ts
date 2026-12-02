// The passholder upsell (ui_view_passportseasonupsellview): a popup a placement shows near a season's end to a player
// who could still take more of it. A placement named among the gamedata's upsell placements shows it while a season
// runs, unless the player has Gold and Platinum is out of reach (the season has none, the player has it, or the
// player's level is below its requirement); the player's passholder tier must be at least the gamedata's, the season's
// end within its last days, and the popup not shown within its frequency (kept per account in the browser). It shows
// the time left, what Gold and Platinum would have paid up to the tier reached (each with its UPGRADE, only while that
// pass is not owned and would pay something), the passes' icons. Each UPGRADE opens the store's passholder tab;
// Platinum below its player level refuses, naming the level. A pass's icon opens how the passholder works; a tap on the
// scrim closes the popup. Paths start below the view's root and were read from the v29 prefab.
import type { Screen } from "../app";
import type { Gamedata, Row } from "../content/gamedata";
import type { Loc } from "../content/loc";
import type { Player } from "../gen/serverproto_pb";
import { tappedOutside, within } from "../ui/hit";
import { formatTimeLeft } from "../ui/time-format";
import { setActive, setText, textOf, type ImageRef, type UiTree } from "../ui/tree";
import { locateIcons, showTexture } from "./bind";
import { isInteractable, setInteractable } from "./button-state";
import { popupView, type Nav } from "./nav";
import { INFO, INFO_VIEW, itemIcon, itemRewards } from "./passport-bindings";
import { hasGold, hasPlatinum, itemSortOrder, levelOf, levelTable, missedRewards, seasonXp, type Season } from "./passport-data";
import { passportStoreTab } from "./passport-level-up";
import { currentSeason } from "./passport-season";
import { refuse } from "./refusal";
import { bindRewardList, rewardIcons, type Reward } from "./reward-items";
import { storeScreen } from "./store";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";
import { serverNow } from "../net/server-clock";

declare global {
  interface Window {
    /** the passholder upsell, on pages opened with ?e2e */
    __arcaneUpsell?: { gold: number | null; platinum: number | null; time: string; info: boolean };
  }
}

export const UPSELL_VIEW = "ui_view_passportseasonupsellview";
const O = "Overlay Canvas";
const R = `${O}/Rewards Parent`;
const GOLD = `${R}/Missing Gold Rewards Scroll View Canvas`;
const PLAT = `${R}/Missing Platinum Rewards Scroll View Canvas (1)`;
export const UPSELL = {
  scrim: `${O}/Scrim`,
  buttons: `${O}/Continue Button Container`,
  time: `${O}/Time Remaining/time`,
  gold: `${O}/Continue Button Container/Upgrade Gold Button`,
  goldIcon: `${O}/Continue Button Container/Upgrade Gold Button/Icon`,
  platinum: `${O}/Continue Button Container/Upgrade Platinum Button`,
  platinumText: `${O}/Continue Button Container/Upgrade Platinum Button/Text`,
  platinumIcon: `${O}/Continue Button Container/Upgrade Platinum Button/Icon`,
  missedGold: GOLD,
  missedGoldInfo: `${GOLD}/Gold Icon`,
  missedGoldList: `${GOLD}/Scroll View`,
  missedPlatinum: PLAT,
  missedPlatinumInfo: `${PLAT}/Platinum Icon`,
  missedPlatinumList: `${PLAT}/Scroll View`,
} as const;

const KEY = "arcane.passportUpsellSeen";

function storage(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

/** when the account last saw the upsell (epoch seconds), or null */
export function upsellSeen(account: string, store: Storage | undefined = storage()): number | null {
  try {
    const v = Number(store?.getItem(`${KEY}.${account}`) ?? NaN);
    return Number.isFinite(v) ? v : null;
  } catch {
    return null;
  }
}

export function markUpsellSeen(account: string, now: number, store: Storage | undefined = storage()): void {
  try {
    store?.setItem(`${KEY}.${account}`, String(now));
  } catch {
    // nothing kept
  }
}

export interface UpsellFacts {
  /** the season running now, or null */
  season: Season | null;
  gold: boolean;
  platinum: boolean;
  /** the player's level */
  playerLevel: number;
  /** the player's passholder tier */
  tier: number;
  /** when the account last saw the upsell, or null */
  seen: number | null;
  constants: Record<string, unknown>;
  /** epoch seconds */
  now: number;
}

/** The upsell shows at `placement`. */
export function shouldShowUpsell(placement: string, f: UpsellFacts): boolean {
  const s = f.season;
  if (!s) return false;
  const triggers = (f.constants.passportSeasonUpsellVgpPlacementTriggers as unknown[] | undefined) ?? [];
  if (!triggers.includes(placement)) return false;
  const platinumOutOfReach = !s.platinumItem || f.platinum || f.playerLevel < s.platinumLevel;
  if (f.gold && platinumOutOfReach) return false;
  if (f.tier < Number(f.constants.passportSeasonUpsellPassportLevelRequirement ?? 0)) return false;
  if (s.end - f.now > Number(f.constants.passportSeasonUpsellShowDaysFromEnd ?? 0) * 86400) return false;
  if (f.seen !== null && f.now - f.seen < Number(f.constants.passportSeasonUpsellShowFrequencySeconds ?? 0)) return false;
  return true;
}

/** The facts of the upsell for the session's player now. */
export async function upsellFacts(nav: Nav, player: Player, now: number): Promise<UpsellFacts> {
  const [{ season, gd }, constants] = await Promise.all([
    // seasons that cannot be read: no upsell
    currentSeason(nav.session, now).catch(() => ({ season: null, gd: null })),
    nav.session.gamedata("constants"),
  ]);
  return {
    season,
    gold: !!season && hasGold(player, season),
    platinum: !!season && hasPlatinum(player, season),
    playerLevel: Number(player.level),
    tier: season && gd ? levelOf(levelTable(gd), seasonXp(player, season)) : -1,
    seen: upsellSeen(String(player.id)),
    constants: constants.single("constants"),
    now,
  };
}

export interface UpsellData {
  season: Season;
  /** what Gold would have paid (null: Gold owned, or nothing) */
  missedGold: Reward[] | null;
  missedPlatinum: Reward[] | null;
  playerLevel: number;
}

export function upsellData(season: Season, player: Player, gd: Gamedata): UpsellData {
  const tier = levelOf(levelTable(gd), seasonXp(player, season));
  const order = ((gd.single("constants").itemSortOrder as Row[] | undefined) ?? []).map((o) => ({ itemId: Number(o.itemId ?? 0), itemType: String(o.itemType ?? "") }));
  const items = gd.byId("inventoryItem");
  const sortOf = (id: number) => itemSortOrder(order, id, String(items.get(id)?.type ?? ""));
  const missed = (track: "premium" | "platinum") => {
    const m = missedRewards(season, tier, track, sortOf);
    return m ? itemRewards(m, gd) : null;
  };
  return {
    season,
    missedGold: hasGold(player, season) ? null : missed("premium"),
    missedPlatinum: hasPlatinum(player, season) ? null : missed("platinum"),
    playerLevel: Number(player.level),
  };
}

export function applyUpsell(view: UiTree, d: UpsellData, gd: Gamedata, icons: ReadonlyMap<string, ImageRef>, loc: Pick<Loc, "t">, now: number): void {
  const root = view.root;
  const gold = icons.get(itemIcon(gd, d.season.passportItem));
  for (const p of [UPSELL.goldIcon, UPSELL.missedGoldInfo]) showTexture(root.find(p), gold);
  if (d.season.platinumItem) for (const p of [UPSELL.platinumIcon, UPSELL.missedPlatinumInfo]) showTexture(root.find(p), icons.get(itemIcon(gd, d.season.platinumItem)));
  const reached = d.playerLevel >= d.season.platinumLevel;
  setInteractable(root.find(UPSELL.platinum), reached);
  if (!reached) setText(root.find(UPSELL.platinumText), loc.t("PASSPORT_SEASON_PLATINUM_LEVEL_REQUIREMENT", d.season.platinumLevel));
  setText(root.find(UPSELL.time), formatTimeLeft(Math.max(0, d.season.end - now), loc));
  setActive(root.find(UPSELL.missedGold), !!d.missedGold);
  setActive(root.find(UPSELL.gold), !!d.missedGold);
  setActive(root.find(UPSELL.missedPlatinum), !!d.missedPlatinum);
  setActive(root.find(UPSELL.platinum), !!d.missedPlatinum);
  bindRewardList(view, UPSELL.missedGoldList, d.missedGold ?? [], icons);
  bindRewardList(view, UPSELL.missedPlatinumList, d.missedPlatinum ?? [], icons);
}

interface UpsellScene extends Scene {
  trees: [UiTree, UiTree];
  data: UpsellData;
  gd: Gamedata;
  icons: Map<string, ImageRef>;
}

/** The upsell popup; showing it counts as seen for the account. */
export const passportUpsellPopup = popupView((nav: Nav): Screen => {
  const session = nav.session;
  const now = serverNow;
  const view = new ViewCanvas<UpsellScene>("passport-upsell", "passholder upsell", true);
  let info = false;
  const publish = (scene: UpsellScene) => {
    if (exposeForTests()) window.__arcaneUpsell = { gold: scene.data.missedGold?.length ?? null, platinum: scene.data.missedPlatinum?.length ?? null, time: textOf(scene.trees[0].root.find(UPSELL.time)), info };
  };
  const redraw = (scene: UpsellScene) => {
    applyUpsell(scene.trees[0], scene.data, scene.gd, scene.icons, session.loc, now());
    setActive(scene.trees[1].root, info);
    publish(scene);
    view.invalidate();
  };
  view.run(
    async () => {
      const [player, { season, gd }, tree, infoTree] = await Promise.all([session.player(), currentSeason(session, now()), session.assets.prefab(UPSELL_VIEW), session.assets.prefab(INFO_VIEW)]);
      if (!season) throw new Error("no passholder season runs now");
      markUpsellSeen(String(player.id), now());
      const data = upsellData(season, player, gd);
      const icons = await locateIcons(session.assets, [...rewardIcons([...(data.missedGold ?? []), ...(data.missedPlatinum ?? [])]), itemIcon(gd, season.passportItem), itemIcon(gd, season.platinumItem)]);
      const scene = { trees: [tree, infoTree] as [UiTree, UiTree], images: new Map(), data, gd, icons };
      applyUpsell(tree, data, gd, icons, session.loc, now());
      setActive(infoTree.root, false);
      scene.images = await sceneImages(session.assets, [tree, infoTree]);
      return scene;
    },
    "the passholder upsell",
    (e) => {
      nav.log(e);
      nav.back(); // no season: the popup closes, as the original's does
    },
    (scene) => redraw(scene),
  );
  const tick = window.setInterval(() => view.scene && redraw(view.scene), 1000);
  view.onPointer({
    tap(x, y) {
      const scene = view.scene;
      if (!scene) return;
      if (info) {
        const root = scene.trees[1].root;
        const on = view.hitsIn(1, x, y);
        if (within(root.find(INFO.ok), on) || tappedOutside(on, root.find(INFO.scrim), root.find(INFO.window))) {
          info = false;
          redraw(scene);
        }
        return;
      }
      const root = scene.trees[0].root;
      const on = view.hitsIn(0, x, y);
      const at = (p: string) => root.find(p).active && within(root.find(p), on);
      if (at(UPSELL.gold) || at(UPSELL.platinum)) {
        if (at(UPSELL.platinum) && !isInteractable(root.find(UPSELL.platinum))) return refuse(session.assets, view, session.loc.t("PASSPORT_SEASON_PLATINUM_LEVEL_REQUIREMENT", scene.data.season.platinumLevel));
        return void passportStoreTab(session).then((id) => nav.replace((n) => storeScreen(n, { tab: id })), (e: unknown) => nav.log(e));
      }
      if (at(UPSELL.missedGoldInfo) || at(UPSELL.missedPlatinumInfo)) {
        info = true;
        return redraw(scene);
      }
      // the scrim closes it: a tap on neither its buttons nor its rewards
      if (tappedOutside(on, root.find(UPSELL.scrim), root.find(UPSELL.buttons), root.find(R))) nav.back();
    },
  });
  return {
    el: view.el,
    dispose() {
      clearInterval(tick);
      view.dispose();
      delete window.__arcaneUpsell;
    },
  };
});
