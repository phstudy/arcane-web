// The campaign selector (home BATTLE opens it) and a campaign's map, drawn on one canvas each under the currency header.
// Selector: a tab per campaign group, a card per campaign (the cards scroll: drag, wheel); an open campaign's card
// opens its map. Map: the campaign's
// world scrolls sideways (drag, wheel) with a tile on each battle; the map buttons scroll to their map, an open tile
// opens the node's details. The header's back / home buttons go back / home.
import { answerPointAt } from "./guide-targets";
import { furthestInstantBattle } from "./guide-conditions";
import type { Screen, Session } from "../app";
import type { Assets } from "../content/assets";
import type { Gamedata } from "../content/gamedata";
import type { Loc } from "../content/loc";
import { create } from "@bufbuild/protobuf";
import { CampaignDetailRequestSchema, CampaignDetailResponseSchema, type BattleNode, type BonusLootData, type Player } from "../gen/serverproto_pb";
import { bonusLootDetailsPopup, bonusLootShown } from "./bonus-loot-details";
import { featureId, featureUnlocked } from "../content/lockable-features";
import { BONUS_INFO } from "./campaign-bindings";
import { VerticalScroll } from "../ui/scroll";
import { worldScroll, type WorldScroll } from "./campaign-scroll";
import { imageKey, refNode, setActive, textOf, type UiNode, type UiTree } from "../ui/tree";
import { locateIcons } from "./bind";
import {
  applyCampaignBindings,
  applySelectorBindings,
  CAMPAIGN_VIEW,
  campaignTexts,
  mapStartOffset,
  markerName,
  SELECTOR,
  SELECTOR_VIEW,
  selectorIcons,
  SUPPORT,
  selectorTexts,
  TILE,
  tileOf,
  VIEW,
  WORLD,
  type SelectorData,
} from "./campaign-bindings";
import { ConfirmDialog } from "./confirm-dialog";
import { energySupportType, SupportWidget } from "./club-support";
import { headerEnergy } from "./header-energy";
import { clubScreen } from "./club-hub";
import { refuse } from "./refusal";
import { CAMPAIGN_TABLES, campaignCards, campaignGroups, campaignHud, campaignMaps, campaignSupportRequest, campaignRow, eliteCampaignOf, selectorEnergies, starTotals, type CampaignCard, type CampaignMap, type Ident, type MapNode } from "./campaign-data";
import { markerNode, newStars, nodeAt, openedMap, readLastBattle, StarReveal, TILE_GLOW } from "./campaign-marker";
import { rafTicker } from "./tween";
import { applyChestInfoBindings, applyChooseBindings, blockedFrom, campaignChests, CHEST, chestInfoTexts, chestItems, chestMarker, chestTexts, chestTileOf, CHOOSE, CHOOSE_VIEW, chooseAt, INFO_VIEW as CHEST_INFO_VIEW, rewardChoice, type Chest } from "./campaign-chests";
import { claimOnce } from "./reward-claims";
import { ClaimActivityRequestSchema, ClaimActivityResponseSchema, HomeBattleSelectRequestSchema, HomeBattleSelectResponseSchema } from "../gen/serverproto_pb";
import { packOpeningScreen } from "./pack-opening";
import { tappedOutside } from "../ui/hit";
import { applyHudBindings, HUD_BACK, HUD_HOME, HUD_VIEW } from "./home-bindings";
import { followHeader } from "./header-energy";
import { hudFor } from "./hud-config";
import { popupView, type Nav, type ScreenFactory } from "./nav";
import { nodeDetailsScreen } from "./node-details";
import { applyInfoBindings, applyRequirementsBindings, campaignInfo, INFO_VIEW, infoTexts, REQUIREMENTS, REQUIREMENTS_VIEW } from "./campaign-popups";
import { entryRequirements, requirementsText } from "./campaign-requirements";
import { PopupLayer } from "./popup-layer";
import { CampaignBackdropWorld } from "../three/campaign-backdrop-world";
import { postPrograms } from "../three/unity-post";
import { loadMapModels, mapFrame, type MapModels } from "./campaign-map-3d";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";
import { LIGHT_SCRIM, NO_SCRIM, read } from "../server-requests";
import { storeState } from "./store-state";
import { attemptInfo } from "./campaign-attempts";
import { isVip } from "./unit-upgrades";
import { serverNow } from "../net/server-clock";

declare global {
  interface Window {
    /** what the campaign screens show, on pages opened with ?e2e (read by the end-to-end test) */
    __arcaneCampaigns?: ReturnType<typeof selectorTexts>;
    __arcaneCampaign?: ReturnType<typeof campaignTexts> & { scroll: number; chests: ReturnType<typeof chestTexts>; choose: boolean; marker: string | null; revealing: boolean };
    /** the campaign popup open (entry requirements or info), on pages opened with ?e2e */
    __arcaneCampaignPopup?: { kind: "requirements"; text: string } | ({ kind: "info" } & ReturnType<typeof infoTexts>) | { kind: "chest"; rows: string[] } | null;
  }
}

/** the header's back / home buttons: true when the tap was on one (and it acted) */
function hudTap(nav: Nav, view: ViewCanvas<Scene>, hudIndex: number, hud: UiTree, x: number, y: number): boolean {
  const on = view.hitsIn(hudIndex, x, y);
  if (on.includes(hud.root.find(HUD_BACK))) return nav.back(), true;
  if (on.includes(hud.root.find(HUD_HOME))) return nav.home(), true;
  return false;
}

// ---- selector ----------------------------------------------------------------------------------------------------

export interface SelectorScene extends Scene {
  trees: [selector: UiTree, hud: UiTree];
  groups: number[];
  cards: CampaignCard[];
}

/** Loads the selector for a group (the first group when none is given). */
export async function loadSelector(assets: Pick<Assets, "prefab" | "image" | "named">, loc: Loc, gd: Gamedata, player: Player, group?: number, bonus: ReadonlySet<number> = new Set()): Promise<SelectorScene> {
  const groups = campaignGroups(gd);
  const g = group ?? groups[0]?.id ?? 0;
  const cards = campaignCards(gd, player, g).map((c) => ({ ...c, bonus: bonus.has(c.id) }));
  const items = gd.byId("inventoryItem");
  const data: SelectorData = {
    groups,
    cards,
    totals: starTotals(gd, player),
    starIcon: (c) => String(items.get(Number(campaignRow(gd, c.id).starType))?.icon ?? ""),
    itemIcon: (id) => (items.get(id)?.icon as string | undefined) ?? undefined,
  };
  const [view, hud] = await Promise.all([assets.prefab(SELECTOR_VIEW), assets.prefab(HUD_VIEW)]);
  const [icons, header] = await Promise.all([locateIcons(assets, selectorIcons(data)), hudFor(assets, gd, player, "campaigns", { energies: selectorEnergies(gd, cards) })]);
  applySelectorBindings(view, data, loc, icons, g);
  applyHudBindings(hud, player, header);
  return { trees: [view, hud], images: await sceneImages(assets, [view, hud]), groups: groups.map((x) => x.id), cards };
}

/** The entry requirements popup of a locked campaign. */
async function requirementsPopup(session: Session, campaignId: number): Promise<{ tree: UiTree; images: Scene["images"] }> {
  const [gd, player, tree] = await Promise.all([session.gamedata(...CAMPAIGN_TABLES, "lockableFeatures"), session.player(), session.assets.prefab(REQUIREMENTS_VIEW)]);
  applyRequirementsBindings(tree, requirementsText(entryRequirements(gd, session.loc, player, campaignId), session.loc));
  return { tree, images: await sceneImages(session.assets, [tree]) };
}

/**
 * A locked campaign's entry requirements as a popup over whatever screen shows (a campaign deep link to a campaign the
 * player cannot enter yet); a tap anywhere closes it, as the selector's popup closes.
 */
export const campaignRequirementsPopup = (campaignId: number) =>
  popupView((nav: Nav): Screen => {
    const view = new ViewCanvas<Scene & { trees: [UiTree] }>("campaign-requirements", "campaign entry requirements", true);
    view.run(
      async () => {
        const { tree, images } = await requirementsPopup(nav.session, campaignId);
        if (exposeForTests()) window.__arcaneCampaignPopup = { kind: "requirements", text: textOf(tree.root.find(REQUIREMENTS.text)) };
        return { trees: [tree] as [UiTree], images };
      },
      "the campaign's entry requirements",
      (e) => nav.log(e),
    );
    view.onPointer({ tap: () => void (view.scene && nav.back()) });
    return {
      el: view.el,
      dispose() {
        view.dispose();
        delete window.__arcaneCampaignPopup;
      },
    };
  });

/** The info popup of a campaign. */
async function infoPopup(session: Session, campaignId: number): Promise<{ tree: UiTree; images: Scene["images"] }> {
  const [gd, tree] = await Promise.all([session.gamedata(...CAMPAIGN_TABLES), session.assets.prefab(INFO_VIEW)]);
  const info = campaignInfo(gd, session.loc, campaignId);
  applyInfoBindings(tree, info, await locateIcons(session.assets, info.icons.map((i) => i.image)));
  return { tree, images: await sceneImages(session.assets, [tree]) };
}

/** Opens a popup on `layer` once it is loaded (a load that fails is logged; nothing opens). */
function openPopup(nav: Nav, layer: PopupLayer, load: Promise<{ tree: UiTree; images: Scene["images"] }>, publish: (tree: UiTree) => void): void {
  load.then(
    ({ tree, images }) => {
      layer.open(tree, images);
      publish(tree);
    },
    (e) => nav.log(e),
  );
}

export interface SelectorOptions {
  group?: number;
  load?: (session: Session, group?: number) => Promise<SelectorScene>;
  /** the screen an open campaign's card opens */
  campaign?: (campaignId: number) => ScreenFactory;
}

async function selectorForSession(session: Session, group?: number): Promise<SelectorScene> {
  const [gd, player, select] = await Promise.all([
    session.gamedata(...CAMPAIGN_TABLES),
    session.player(),
    read(session, "home_battle_select", create(HomeBattleSelectRequestSchema, {}), HomeBattleSelectResponseSchema, NO_SCRIM),
  ]);
  // the campaigns with a bonus loot running wear its banner
  return loadSelector(session.assets, session.loc, gd, player, group, new Set(select.bonusLootGameModeIds.map(Number)));
}

export function campaignSelectorScreen(nav: Nav, options: SelectorOptions = {}): Screen {
  const load = options.load ?? selectorForSession;
  const campaign = options.campaign ?? ((id: number) => (n: Nav) => campaignMapScreen(n, id));
  const view = new ViewCanvas<SelectorScene>("campaigns", "campaigns");
  const stopHud = followHeader(nav, view);
  const popup = new PopupLayer(view);
  // an energy in the header: its refresh popup (its dialogs above it)
  const dialog = new ConfirmDialog(nav.session.assets, nav.session.loc, {
    get scene() {
      return view.scene;
    },
    invalidate: () => view.invalidate(),
    hitsIn: (i, x, y) => view.hitsIn(i, x, y),
  });
  const energy = headerEnergy(nav, view, dialog).popup;
  let scroll: VerticalScroll | undefined;
  const scrollBy = (pixels: number) => {
    if (scroll?.byPixels(pixels)) {
      view.el.dataset.scroll = String(scroll.offset);
      view.invalidate();
    }
  };
  view.afterDraw = (laid) => scroll?.measure(laid[0]!);
  view.run(() => load(nav.session, options.group), "the campaigns", (e) => nav.log(e), (scene) => {
    const root = scene.trees[0].root;
    scroll = new VerticalScroll(root.find(`${SELECTOR.cards}/Viewport`), root.find(`${SELECTOR.cards}/Viewport/Content`));
    view.draw(); // measures the range
    view.el.dataset.scroll = "0";
    if (exposeForTests()) window.__arcaneCampaigns = selectorTexts(scene.trees[0]);
  });
  view.onPointer({
    drag: (dy) => scrollBy(-dy),
    wheel: (dy) => scrollBy(dy),
    tap(x, y) {
      const scene = view.scene;
      if (!scene) return;
      if (dialog.tap(x, y) || energy.tap(x, y)) return;
      if (popup.tap(popup.tree ? view.hitsIn(scene.trees.lastIndexOf(popup.tree), x, y) : [])) {
        if (exposeForTests()) window.__arcaneCampaignPopup = null;
        return;
      }
      const [selector, hud] = scene.trees;
      if (hudTap(nav, view as ViewCanvas<Scene>, 1, hud, x, y)) return;
      const on = view.hitsIn(0, x, y);
      const tab = selector.root.find(`${SELECTOR.tabs}/Viewport/Content`).children.findIndex((t) => on.includes(t));
      const group = scene.groups[tab];
      if (group !== undefined && group !== (options.group ?? scene.groups[0])) return nav.replace((n) => campaignSelectorScreen(n, { ...options, group }));
      const i = selector.root.find(`${SELECTOR.cards}/Viewport/Content`).children.findIndex((c) => on.includes(c));
      const card = scene.cards[i];
      if (card?.unlocked) nav.push(campaign(card.id));
      else if (card)
        openPopup(nav, popup, requirementsPopup(nav.session, card.id), (tree) => {
          if (exposeForTests()) window.__arcaneCampaignPopup = { kind: "requirements", text: textOf(tree.root.find(REQUIREMENTS.text)) };
        });
    },
  });
  return {
    el: view.el,
    dispose() {
      energy.close();
      stopHud();
      view.dispose();
      delete window.__arcaneCampaigns;
      delete window.__arcaneCampaignPopup;
    },
  };
}

// ---- a campaign's map --------------------------------------------------------------------------------------------

export interface MapScene extends Scene {
  /** drawn in order: the world (tiles), the campaign view over it, the header */
  trees: [world: UiTree, campaign: UiTree, hud: UiTree];
  /** the world view's prefab: its bundle and name (its 3D parts are read from it) */
  worldAsset: { bundle: string; prefab: string | undefined };
  maps: CampaignMap[];
  /** the Elite campaign's maps on the Elite path (none while it has no open battle) */
  elite: CampaignMap[];
  /** the reward chests on both paths */
  chests: Chest[];
  /** the map it opens on */
  selected: number;
  /** the battle the player marker stands over (null: none) */
  marker: MapNode | null;
  /** the stars battles just earned, appearing one by one (null: none new) */
  reveal: StarReveal | null;
  /** the furthest battle each path can win instantly (a guide step points at it; null: none) */
  furthestInstant: { normal: Ident | null; hard: Ident | null };
  /** the bonus loot running in the campaign (its info button's details) */
  bonusLoot: readonly BonusLootData[];
  /** the campaign's store tabs the store has now (the store button's store; none: no button) */
  storeTabs: readonly bigint[];
}

/** the battles of the maps after a chest waiting to be claimed stay locked */
const behindChests = (maps: CampaignMap[], chests: readonly Chest[]): CampaignMap[] => {
  const from = blockedFrom(chests);
  return maps.map((m) => (m.index < from ? m : { ...m, unlocked: false, nodes: m.nodes.map((n) => ({ ...n, unlocked: false })) }));
};

/**
 * `previews`: the server's node previews by map (battle 0 of each node), for the boss markers; `elitePreviews` the
 * Elite campaign's; `at`: the address the map opens at (else the battle played last there); `bonusLoot`: the bonus loot
 * running in the campaign (campaign_detail)
 */
export async function loadCampaignMap(
  assets: Pick<Assets, "prefab" | "image" | "named">,
  loc: Loc,
  gd: Gamedata,
  player: Player,
  campaignId: number,
  previews: Previews = [],
  now = serverNow(),
  elitePreviews: Previews = [],
  at?: Ident,
  bonusLoot: readonly BonusLootData[] = [],
  storeTabs: readonly bigint[] = [],
): Promise<MapScene> {
  const c = campaignRow(gd, campaignId);
  const vip = isVip(player, now);
  const [bundle, prefab] = String(c.worldAsset ?? "").split("/") as [string, string | undefined];
  const attempts = (ident: Ident) => attemptInfo(gd, player, ident, vip, now)?.remaining ?? null;
  const normalChests = campaignChests(gd, player, campaignId);
  const maps = behindChests(campaignMaps(gd, player, campaignId, previews, attempts), normalChests);
  const eliteRow = eliteCampaignOf(gd, campaignId);
  const eliteChests = eliteRow ? campaignChests(gd, player, Number(eliteRow.id), true) : [];
  const eliteMaps = eliteRow ? behindChests(campaignMaps(gd, player, Number(eliteRow.id), elitePreviews, attempts), eliteChests).map((m) => ({ ...m, nodes: m.nodes.map((n) => ({ ...n, elite: true })) })) : [];
  const elite = eliteMaps.some((m) => m.nodes.some((n) => n.unlocked)) ? eliteMaps : [];
  const chests = [...normalChests, ...(elite.length ? eliteChests : [])];
  const items = gd.byId("inventoryItem");
  const starIcon = String(items.get(Number(c.starType))?.icon ?? "");
  const [world, campaign, hud] = await Promise.all([assets.prefab(bundle, prefab), assets.prefab(CAMPAIGN_VIEW), assets.prefab(HUD_VIEW)]);
  const [icons, header] = await Promise.all([locateIcons(assets, [starIcon, ...chests.map((ch) => ch.rewardAsset)].filter(Boolean)), hudFor(assets, gd, player, "campaignMap", campaignHud(gd, campaignId))]);
  applyCampaignBindings(campaign, world, { nameKey: String(c.nameKey ?? ""), maps, starIcon, elite, chests, supportRequest: campaignSupportRequest(gd, campaignId), bonusLoot: bonusLootShown(bonusLoot, featureUnlocked(player, featureId("BONUS_LOOT_UI")), now), storeTabs }, loc, icons);
  applyHudBindings(hud, player, header);
  const marker = (at && nodeAt(maps, at)) ?? markerNode(maps, readLastBattle(player.id, campaignId));
  const grown = newStars(player.id, campaignId, [...maps, ...elite].flatMap((m) => m.nodes));
  const reveal = grown.length ? new StarReveal(grown.map((n) => ({ tile: tileOf(world, n.ident, n.elite), stars: n.stars }))) : null;
  const furthestInstant = { normal: furthestInstantBattle(gd, player, campaignId, now), hard: eliteRow ? furthestInstantBattle(gd, player, Number(eliteRow.id), now) : null };
  return { trees: [world, campaign, hud], worldAsset: { bundle, prefab }, images: await sceneImages(assets, [world, campaign, hud]), maps, elite, chests, selected: openedMap(maps, marker, at), marker, reveal, furthestInstant, bonusLoot, storeTabs };
}

export interface MapOptions {
  load?: (session: Session, campaignId: number, at?: Ident) => Promise<MapScene>;
  /** the battle the map opens at (a deep link's address): the player marker on its node, its map shown */
  address?: Ident;
  /** the address's node details open at once (a deep link naming a node) */
  details?: boolean;
  /** the screen an open tile opens (the node's details) */
  node?: (ident: Ident) => ScreenFactory;
  /** frame scheduler for the new stars: calls back with the seconds since the last frame; returns a stop function */
  ticker?: (frame: (dt: number) => void) => () => void;
}

/** a campaign's node previews: battle 0 of each node, by map */
export type Previews = readonly (readonly (BattleNode | undefined)[] | undefined)[];

/**
 * The server's node previews of a campaign's maps and of its Elite campaign's (campaign_detail, asked once as the map
 * opens, as the original does): battle 0 of each node; without an answer the tiles show no boss marker.
 */
async function campaignPreviews(session: Session, campaignId: number): Promise<{ normal: Previews; elite: Previews; bonusLoot: BonusLootData[] }> {
  try {
    const res = await read(session, "campaign_detail", create(CampaignDetailRequestSchema, { campaignId: BigInt(campaignId) }), CampaignDetailResponseSchema, NO_SCRIM);
    const of = (maps: typeof res.normalMaps) => maps.map((m) => m.nodes.map((n) => n.battles[0]));
    return { normal: of(res.normalMaps), elite: of(res.hardMaps), bonusLoot: res.bonusLootData };
  } catch (e) {
    console.warn(`campaign ${campaignId} details:`, e);
    return { normal: [], elite: [], bonusLoot: [] };
  }
}

/** The store tabs of the campaign and of its Elite campaign that the store has now (the store button's). */
export async function campaignStoreTabs(session: Session, gd: Gamedata, campaignId: number): Promise<bigint[]> {
  const elite = eliteCampaignOf(gd, campaignId);
  const tabs = [campaignRow(gd, campaignId), elite].flatMap((row) => ((row?.storeTabs ?? []) as readonly (number | bigint)[]).map((id) => BigInt(id)));
  if (!tabs.length) return [];
  const store = await storeState(session).get(NO_SCRIM).catch(() => null);
  return [...new Set(tabs)].filter((id) => store?.tabs.some((t) => t.id === id));
}

async function mapForSession(session: Session, campaignId: number, at?: Ident): Promise<MapScene> {
  const [gd, player, previews] = await Promise.all([session.gamedata(...CAMPAIGN_TABLES), session.player(), campaignPreviews(session, campaignId)]);
  const storeTabs = await campaignStoreTabs(session, gd, campaignId);
  return loadCampaignMap(session.assets, session.loc, gd, player, campaignId, previews.normal, serverNow(), previews.elite, at, previews.bonusLoot, storeTabs);
}

export function campaignMapScreen(nav: Nav, campaignId: number, options: MapOptions = {}): Screen {
  const load = options.load ?? mapForSession;
  const node = options.node ?? ((ident: Ident) => popupView((n: Nav) => nodeDetailsScreen(n, ident)));
  const view = new ViewCanvas<MapScene>("campaign", "campaign map", true);
  // the campaign's 3D backdrop behind the map, its camera following the map's scroll, its effects (the lightning path,
  // the mist) moving on every frame
  const backdropCanvas = document.createElement("canvas");
  backdropCanvas.className = "world";
  backdropCanvas.setAttribute("aria-label", "campaign backdrop");
  view.underlay(backdropCanvas);
  const backdrop = new CampaignBackdropWorld(backdropCanvas);
  /** the backdrop's clock (seconds since it showed) */
  let backdropTime = 0;
  let stopBackdrop: (() => void) | null = null;
  /** the map's paths and tile models (loaded after the map shows) */
  let mapModels: MapModels | null = null;
  /** the battle whose details are open over the map: its tile shows selected */
  let selectedTile: Ident | null = null;
  /** its platform glow, hidden while it is selected, and whether it showed before */
  let selectedGlow: UiNode | null = null;
  let selectedGlowWas = false;
  const drawBackdrop = () => {
    backdrop.setScroll(scroll && scroll.range > 0 ? scroll.offset / scroll.range : 0);
    backdrop.render(backdropTime);
  };
  const ticker = options.ticker ?? rafTicker;
  let stopReveal: (() => void) | null = null;
  let disposed = false;
  nav.session.badges.sawCampaign(campaignId); // the campaign is no longer new
  const stopHud = followHeader(nav, view);
  const popup = new PopupLayer(view);
  // the club support button (energy from the club) and the dialog offering to join a club
  const confirm = new ConfirmDialog(nav.session.assets, nav.session.loc, {
    get scene() {
      return view.scene;
    },
    invalidate: () => view.invalidate(),
    hitsIn: (i, x, y) => view.hitsIn(i, x, y),
  });
  // an energy in the header: its refresh popup (its dialogs on the same dialog)
  const energy = headerEnergy(nav, view, confirm).popup;
  let support: SupportWidget | null = null;
  let scroll: WorldScroll | undefined;
  const publish = () => {
    const scene = view.scene;
    view.el.dataset.scroll = String(scroll?.offset ?? 0);
    if (scene && exposeForTests()) window.__arcaneCampaign = { ...campaignTexts(scene.trees[1], scene.trees[0]), scroll: scroll?.offset ?? 0, chests: chestTexts(scene.trees[0], WORLD.content, scene.chests), choose: choose !== null, marker: scene.marker ? markerName(scene.marker.ident, scene.marker.elite) : null, revealing: !!scene.reveal && !scene.reveal.done };
  };
  const session = nav.session;
  /** the choose-reward popup of a claimable chest while open */
  let choose: { tree: UiTree; chest: Chest } | null = null;
  const closeChoose = () => {
    const scene = view.scene;
    const i = choose && scene ? scene.trees.lastIndexOf(choose.tree) : -1;
    if (i >= 0) scene!.trees.splice(i, 1);
    choose = null;
    view.invalidate();
    publish();
  };
  const chestTap = async (chest: Chest) => {
    const [gd, player] = await Promise.all([session.gamedata(...CAMPAIGN_TABLES), session.player()]);
    const activity = player.activities.find((a) => a.definitionId === chest.activityId);
    if (!activity) return; // claimed: nothing left to show
    if (chest.state === "claimable") {
      const tree = await session.assets.prefab(CHOOSE_VIEW);
      applyChooseBindings(tree, activity, session.loc);
      const scene = view.scene;
      if (!scene) return;
      for (const [k, v] of await sceneImages(session.assets, [tree])) if (!scene.images.has(k)) scene.images.set(k, v);
      scene.trees.push(tree);
      choose = { tree, chest };
      view.invalidate();
      publish();
      return;
    }
    const items = chestItems(gd, activity);
    const tree = await session.assets.prefab(CHEST_INFO_VIEW);
    const icons = await locateIcons(session.assets, items.map((i) => i.icon));
    applyChestInfoBindings(tree, items, session.loc, icons);
    const images = await sceneImages(session.assets, [tree]);
    for (const ref of icons.values()) images.set(imageKey(ref), await session.assets.image(ref.bundle, ref.pathId));
    popup.open(tree, images);
    if (exposeForTests()) window.__arcaneCampaignPopup = { kind: "chest", rows: chestInfoTexts(tree) };
  };
  /** CLAIM on an option: claim_activity with the choice, once; then the granted items */
  const claimChest = async (option: number) => {
    if (!choose) return;
    const { chest } = choose;
    const player = await session.player();
    const activity = player.activities.find((a) => a.definitionId === chest.activityId);
    if (!activity) return closeChoose();
    try {
      const got = await claimOnce(
        session,
        `chest ${chest.activityId}`,
        LIGHT_SCRIM,
        (send) => send.call("claim_activity", create(ClaimActivityRequestSchema, { definitionId: chest.activityId, rewardChoice: rewardChoice(activity, option) }), ClaimActivityResponseSchema),
        { claimedActivity: { id: chest.activityId, at: activity.currentValue } },
      );
      if (got === "busy") return;
      closeChoose();
      // the map again with the chest claimed (and the maps behind it open), under the granted items
      nav.replace((n) => campaignMapScreen(n, campaignId, options));
      nav.push((n) => packOpeningScreen(n, { granted: got, again: 0n }));
    } catch (e) {
      nav.log(e);
    }
  };
  const scrollBy = (pixels: number) => {
    if (scroll?.byPixels(pixels)) {
      publish();
      view.invalidate();
    }
  };
  view.afterDraw = (laid) => {
    scroll?.measure(laid[0]!);
    backdrop.resize(view.canvas.width, view.canvas.height);
    const scene = view.scene;
    if (scene && mapModels) backdrop.setFrame(mapFrame(mapModels, scene.trees[0], scene.maps, scene.elite, scene.chests, laid[0]!, { width: view.canvas.width, height: view.canvas.height }, selectedTile));
    drawBackdrop();
  };
  void session.gamedata(...CAMPAIGN_TABLES).then(async (gd) => {
    const path = String(campaignRow(gd, campaignId).defaultBackgroundScenePath ?? "");
    if (!path.includes("/")) return;
    const [data, post] = await Promise.all([session.assets.campaignBackdrop(path.slice(0, path.indexOf("/"))), postPrograms(session.assets)]);
    if (disposed) return;
    backdrop.show(data, post);
    backdrop.resize(view.canvas.width, view.canvas.height);
    drawBackdrop();
    stopBackdrop = ticker((dt) => {
      backdropTime += dt;
      drawBackdrop();
    });
  }).catch((e: unknown) => console.warn("campaign backdrop:", e));
  view.run(() => load(nav.session, campaignId, options.address), "the campaign", (e) => nav.log(e), (scene) => {
    const world = scene.trees[0];
    const { bundle, prefab } = scene.worldAsset;
    if (prefab)
      void loadMapModels(nav.session.assets, world, bundle, prefab)
        .then((m) => {
          if (disposed) return;
          mapModels = m;
          backdrop.showMap(m.lines, m.models, m.vfx);
          view.invalidate();
        })
        .catch((e: unknown) => console.warn("campaign map 3D parts:", e));
    if (scene.trees[1].root.find(SUPPORT.root).active)
      void session
        .gamedata(...CAMPAIGN_TABLES)
        .then((gd) => {
          if (disposed) return;
          support = new SupportWidget(session, energySupportType(campaignSupportRequest(gd, campaignId) ?? ""), () => view.scene?.trees[1].root.find(SUPPORT.root) ?? null, {
            invalidate: () => {
              view.invalidate();
              publish();
            },
            refuse: (t) => refuse(session.assets, view, t, "default"),
            offerClubs: (t, b) => void confirm.ask({ text: t, button: b }, () => nav.push((n) => clubScreen(n))).catch((e: unknown) => nav.log(e)),
            log: (e) => nav.log(e),
          });
          return support.load();
        })
        .catch((e: unknown) => nav.log(e));
    scroll = worldScroll(world);
    // a guide step points at a map's reward chest (the normal path's, else the Elite's) or at a battle's tile (the
    // furthest one won instantly, or one by its address), the world scrolled to it
    answerPointAt(scene.trees[1], "CampaignView", (t) => {
      const show = (marker: string) => {
        const x = (name: string) => world.root.find(`${WORLD.content}/${name}`).rect?.anchoredPosition.x ?? 0;
        if (scroll?.to(x(marker) - x("1-1") - scroll.axis.viewSize / 2)) view.invalidate();
      };
      if (t.kind === "reward") {
        const chest = scene.chests.find((c) => c.mapIndex === t.map && !c.elite) ?? scene.chests.find((c) => c.mapIndex === t.map);
        const tile = chest && chestTileOf(world, WORLD.content, chest);
        if (!chest || !tile) return undefined;
        show(chestMarker(chest));
        return tile.find(CHEST.button);
      }
      const hard = t.kind === "furthestInstantWin" ? t.hard : false;
      const ident = t.kind === "furthestInstantWin" ? (hard ? scene.furthestInstant.hard : scene.furthestInstant.normal) : { campaignId: Number(t.campaign), mapIndex: t.chapter, nodeIndex: t.x, battleIndex: t.y };
      if (!ident) return undefined;
      const marker = markerName(ident, hard);
      const tile = world.root.find(`${WORLD.content}/${marker}`).children[0];
      if (!tile) return undefined;
      show(marker);
      return refNode(tile, tile, t.field) ?? tile.find(TILE.button);
    });
    view.draw(); // measures the range
    scroll.to(mapStartOffset(world, scene.selected));
    view.draw();
    publish();
    // a deep link naming a node: its details open at once
    if (options.details && options.address) nav.push(node(options.address));
    const reveal = scene.reveal;
    if (reveal && !reveal.done) {
      stopReveal = ticker(() => {
        reveal.advance();
        reveal.apply();
        view.invalidate();
        if (reveal.done) {
          publish();
          stopReveal?.();
          stopReveal = null;
        }
      });
    }
  });
  view.onPointer({
    drag: (_dy, dx) => scrollBy(-dx), // the world follows the pointer
    wheel: (dy) => scrollBy(dy),
    tap(x, y) {
      const scene = view.scene;
      if (!scene) return;
      if (confirm.tap(x, y) || energy.tap(x, y)) return;
      if (popup.tap(popup.tree ? view.hitsIn(scene.trees.lastIndexOf(popup.tree), x, y) : [])) {
        if (exposeForTests()) window.__arcaneCampaignPopup = null;
        return;
      }
      if (choose) {
        const on = view.hitsIn(scene.trees.length - 1, x, y);
        const i = chooseAt(choose.tree, on);
        if (i >= 0) void claimChest(i);
        else if (tappedOutside(on, choose.tree.root.find(CHOOSE.scrim), choose.tree.root.find(CHOOSE.options))) closeChoose();
        return;
      }
      const [world, campaign, hud] = scene.trees;
      if (hudTap(nav, view as ViewCanvas<Scene>, 2, hud, x, y)) return;
      const onView = view.hitsIn(1, x, y);
      if (support?.tap(onView)) return;
      if (onView.includes(campaign.root.find(VIEW.info)))
        return openPopup(nav, popup, infoPopup(nav.session, campaignId), (tree) => {
          if (exposeForTests()) window.__arcaneCampaignPopup = { kind: "info", ...infoTexts(tree) };
        });
      // the book: the collection; the card pack (shown for a campaign with a store tab): the campaign's store
      if (onView.includes(campaign.root.find(VIEW.roster))) return void import("./roster").then(({ rosterScreen }) => nav.push((n) => rosterScreen(n)));
      if (campaign.root.find(VIEW.store).active && onView.includes(campaign.root.find(VIEW.store))) {
        const tabs = scene.storeTabs;
        return void import("./store").then(({ storeScreen }) => nav.push((n) => storeScreen(n, { only: { tabs, title: "CAMPAIGN_STORE_TITLE" } })));
      }
      // the bonus loot info button: the bonus loot running here
      if (campaign.root.find(BONUS_INFO).active && onView.includes(campaign.root.find(BONUS_INFO))) return nav.push(bonusLootDetailsPopup(scene.bonusLoot));
      const m = campaign.root.find(VIEW.mapButtons).children.findIndex((b) => onView.includes(b));
      if (m >= 0) {
        if (scene.maps[m]?.unlocked && scroll?.to(mapStartOffset(world, m))) {
          publish();
          view.invalidate();
        }
        return;
      }
      const onWorld = view.hitsIn(0, x, y);
      for (const map of [...scene.maps, ...scene.elite])
        // a closed battle opens its details too: its BATTLE says it is not open yet
        for (const n of map.nodes)
          if (onWorld.includes(tileOf(world, n.ident, n.elite).find(TILE.button))) {
            selectedTile = n.ident;
            // a selected tile shows its effect, not its platform glow
            selectedGlow = tileOf(world, n.ident, n.elite).find(TILE_GLOW);
            selectedGlowWas = selectedGlow.active;
            setActive(selectedGlow, false);
            return nav.push(node(n.ident));
          }
      for (const ch of scene.chests) {
        const tile = chestTileOf(world, WORLD.content, ch);
        if (tile && onWorld.includes(tile.find(CHEST.button))) return void chestTap(ch).catch((e: unknown) => nav.log(e));
      }
    },
  });
  return {
    globalBackdrop: false, // its game state shows no global backdrop
    el: view.el,
    /** a battle's details over the map: the map's selector goes (as the original's map does while a battle is
     *  selected), and the details draw the header */
    covered(on) {
      const scene = view.scene;
      if (!scene) return;
      if (!on) {
        if (selectedGlow) setActive(selectedGlow, selectedGlowWas);
        selectedGlow = null;
        selectedTile = null;
      }
      setActive(scene.trees[1].root.find(VIEW.mapSelector), !on);
      setActive(scene.trees[2].root, !on);
      view.invalidate();
    },
    dispose() {
      disposed = true;
      energy.close();
      support?.stop();
      stopBackdrop?.();
      backdrop.dispose();
      stopHud();
      stopReveal?.();
      view.dispose();
      delete window.__arcaneCampaign;
      delete window.__arcaneCampaignPopup;
    },
  };
}
