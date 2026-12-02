// A campaign node's details under the currency header: its possible enemies and rewards from the server's node
// preview (campaign_map_detail), BATTLE opens the squad select, AUTO-WIN the auto-win popup over the details
// (instant-battle.ts: its runs go out once through the session's request lock and change the player through the
// session). The header's back button, or a tap outside the panel, goes back to the map; a tap outside the popup's
// window, or its close button, closes the popup.
import { rewardDetailsTaps } from "./reward-details";
import { create } from "@bufbuild/protobuf";
import type { Screen, Session } from "../app";
import type { Assets } from "../content/assets";
import type { Gamedata } from "../content/gamedata";
import type { Loc } from "../content/loc";
import { ClubSupportRequestType, CampaignMapDetailRequestSchema, CampaignMapDetailResponseSchema, type BattleNode, type Player, type PlayerLevelUp } from "../gen/serverproto_pb";
import type { ImageRef, UiTree } from "../ui/tree";
import { locateIcons } from "./bind";
import { battleRow, CAMPAIGN_TABLES, campaignHud, type Ident } from "./campaign-data";
import { featureId, featureUnlocked } from "../content/lockable-features";
import { applyAutoWinButton, AUTO_WIN, autoWinTap, autoWinUsable, entryCost, INSTANT_FEATURE, NODE_LOCKED } from "./instant-battle";
import { campaignInstant, InstantBattlePopup } from "./instant-battle-popup";
import { ATTEMPT_TABLES, AttemptRefreshPopup, attemptsOf, buyAttemptRefresh, vipState } from "./attempt-refresh-popup";
import { applyAttemptBindings, ATTEMPTS, attemptTexts } from "./campaign-attempts";
import { levelUpScreen } from "./level-up";
import { vipStoreItem } from "./saved-squads";
import { storeScreen } from "./store";
import { plainText } from "./squad-bindings";
import { setInteractable } from "./button-state";
import { applyHudBindings, HUD_BACK, HUD_HOME, HUD_VIEW } from "./home-bindings";
import { followHeader } from "./header-energy";
import { hudFor } from "./hud-config";
import { keepingContent, type Nav, type ScreenFactory } from "./nav";
import { applyNodeDetailsBindings, DETAILS, DETAILS_VIEW, enemyCards, nodeDetailsData, nodeDetailsTexts, nodePanel, type NodeDetailsData } from "./node-details-bindings";
import { rosterLook, type RosterLook } from "./roster-bindings";
import { EnemyHold } from "./mini-unit-details";
import { squadSelectScreen } from "./squad-select";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";
import { NO_SCRIM, read } from "../server-requests";
import { refuse } from "./refusal";
import { SupportWidget } from "./club-support";
import { ConfirmDialog } from "./confirm-dialog";
import { clubScreen } from "./club-hub";
import { serverNow } from "../net/server-clock";

declare global {
  interface Window {
    /** what the node details show, on pages opened with ?e2e */
    __arcaneNode?: ReturnType<typeof nodeDetailsTexts> & { autoWin?: { usable: boolean; cost: string; itemId: number } };
    /** the node's daily attempts (attempt-limited nodes) and the refresh popup while open, on pages opened with ?e2e */
    __arcaneAttempts?: ReturnType<typeof attemptTexts> & { refreshPopup: { cost: string } | null; clubSupport: { shown: boolean; dialog: string | null } };
  }
}

export interface NodeScene extends Scene {
  /** the details, the header, and the enemy's mini details while a long press holds them */
  trees: [details: UiTree, hud: UiTree, ...over: UiTree[]];
  /** the enemies the cards show, with what bound them (the mini details bind the same card) */
  enemies?: { data: NodeDetailsData; icons: ReadonlyMap<string, ImageRef>; look: RosterLook };
  /** the battle is open (it has a progress entry); a closed one's BATTLE and AUTO-WIN say so */
  open?: boolean;
  /** the node's AUTO-WIN (campaign nodes with an entry cost) */
  autoWin?: { stars: number; unlocked: boolean; cost: { itemId: number; count: number }; costIcon: string };
}

/** The node's stars and whether it is open (a battle with a progress entry). */
function progressOf(player: Player, ident: Ident): { stars: number; unlocked: boolean } {
  const p = player.campaignProgress.find((c) => {
    const i = c.campaignIdentifier;
    return Number(i?.campaignId) === ident.campaignId && Number(i?.mapIndex) === ident.mapIndex && Number(i?.nodeIndex) === ident.nodeIndex && Number(i?.battleIndex) === ident.battleIndex;
  });
  return { stars: Number(p?.starLevel ?? 0n), unlocked: !!p };
}


export async function loadNodeDetails(assets: Pick<Assets, "prefab" | "image" | "named">, loc: Loc, gd: Gamedata, player: Player, node: BattleNode, ident?: Ident, now = serverNow()): Promise<NodeScene> {
  const data = nodeDetailsData(node, gd);
  const cost = ident ? entryCost(battleRow(gd, ident)) : null;
  const costIcon = cost ? String(gd.byId("inventoryItem").get(cost.itemId)?.icon ?? "") : "";
  const [view, hud] = await Promise.all([assets.prefab(DETAILS_VIEW), assets.prefab(HUD_VIEW)]);
  const [icons, header] = await Promise.all([locateIcons(assets, [...data.enemies.map((e) => e.portrait), ...(data.boss ? [data.boss.portrait] : []), ...data.rewards.map((r) => r.icon), ...(costIcon ? [costIcon] : [])]), hudFor(assets, gd, player, "campaignMap", ident ? campaignHud(gd, ident.campaignId) : {})]);
  const restriction = Number(node.battleRestriction) || (ident ? Number(battleRow(gd, ident).battleRestriction ?? 0) : 0);
  const look = rosterLook(gd);
  applyNodeDetailsBindings(view, data, loc, look, icons, nodePanel(gd, loc, player, node, restriction));
  let autoWin: NodeScene["autoWin"];
  if (ident && cost) {
    const at = progressOf(player, ident);
    autoWin = { ...at, cost, costIcon };
    applyAutoWinButton(view, { usable: autoWinUsable(at.stars, at.unlocked), locked: !featureUnlocked(player, featureId(INSTANT_FEATURE)), cost: String(cost.count), costIcon }, loc, icons);
  }
  applyAttemptBindings(view, attemptsOf(gd, player, ident, now), vipState(player, now), loc, now);
  const open = ident ? progressOf(player, ident).unlocked : true;
  setInteractable(view.root.find(DETAILS.battle), open);
  applyHudBindings(hud, player, header);
  return { trees: [view, hud], images: await sceneImages(assets, [view, hud]), open, enemies: { data, icons, look }, ...(autoWin ? { autoWin } : {}) };
}

/** The node's preview from the server (its map's, as the original asks for it). */
export async function fetchNode(session: Session, ident: Ident): Promise<BattleNode> {
  const res = await read(session, "campaign_map_detail",
    create(CampaignMapDetailRequestSchema, { campaignIdentifier: { campaignId: BigInt(ident.campaignId), mapIndex: BigInt(ident.mapIndex) } }),
    CampaignMapDetailResponseSchema,
    NO_SCRIM,
  );
  const node = res.nodes[ident.nodeIndex]?.battles[ident.battleIndex];
  if (!node) throw new Error(`the server sent no preview for node ${ident.nodeIndex} of map ${ident.mapIndex}`);
  return node;
}

const NODE_TABLES = ATTEMPT_TABLES;

export interface NodeOptions {
  load?: (session: Session, ident: Ident) => Promise<NodeScene>;
  /** the time in epoch seconds (daily attempts) */
  now?: () => number;
  /** the screen BATTLE opens */
  squad?: (ident: Ident) => ScreenFactory;
}

async function nodeForSession(session: Session, ident: Ident): Promise<NodeScene> {
  const [gd, player, node] = await Promise.all([session.gamedata(...NODE_TABLES), session.player(), fetchNode(session, ident)]);
  return loadNodeDetails(session.assets, session.loc, gd, player, node, ident);
}

export function nodeDetailsScreen(nav: Nav, ident: Ident, options: NodeOptions = {}): Screen {
  const load = options.load ?? nodeForSession;
  const now = options.now ?? serverNow;
  const squad = options.squad ?? ((i: Ident) => keepingContent((n: Nav) => squadSelectScreen(n, i)));
  const view = new ViewCanvas<NodeScene>("node-details", "node details", true); // drawn over the campaign map
  rewardDetailsTaps(nav, view); // a reward list's item opens its details
  const stopHud = followHeader(nav, view);
  const session = nav.session;
  const publish = () => {
    const scene = view.scene;
    if (!scene || !exposeForTests()) return;
    window.__arcaneNode = { ...nodeDetailsTexts(scene.trees[0]), ...(scene.autoWin ? { autoWin: { usable: autoWinUsable(scene.autoWin.stars, scene.autoWin.unlocked), cost: String(scene.autoWin.cost.count), itemId: scene.autoWin.cost.itemId } } : {}) };
    window.__arcaneInstant = instant?.texts() ?? undefined;
    window.__arcaneAttempts = {
      ...attemptTexts(scene.trees[0]),
      refreshPopup: refresh.texts(),
      clubSupport: { shown: scene.trees[0].root.find(ATTEMPTS.clubSupport).active, dialog: confirm.texts()?.text ?? null },
    };
  };
  const refreshHost = {
    get scene() {
      return view.scene;
    },
    invalidate: () => {
      view.invalidate();
      publish();
    },
    hitsIn: (i: number, x: number, y: number) => view.hitsIn(i, x, y),
    notice: (t: string) => refuse(nav.session.assets, view, t, "default"),
    log: (e: unknown) => nav.log(e),
    vipStore: () => toVipStore(),
    refreshed: async () => {
      await bindAttempts();
      await instant?.bind();
    },
  };
  const refresh = new AttemptRefreshPopup(session, refreshHost, ident, now);
  /** binds the details' attempts from the player now */
  const bindAttempts = async () => {
    const scene = view.scene;
    if (!scene) return;
    const [gd, player] = await Promise.all([session.gamedata(...NODE_TABLES), session.player()]);
    const t = now();
    applyAttemptBindings(scene.trees[0], attemptsOf(gd, player, ident, t), vipState(player, t), session.loc, t);
    view.invalidate();
    publish();
  };
  const openRefresh = () => void refresh.open().then(publish, (e: unknown) => nav.log(e));
  // the club support button beside REFRESH ATTEMPTS: an answered request refreshes the attempts for free
  const confirm = new ConfirmDialog(session.assets, session.loc, {
    get scene() {
      return view.scene;
    },
    invalidate: () => {
      view.invalidate();
      publish();
    },
    hitsIn: (i, x, y) => view.hitsIn(i, x, y),
  });
  const support = new SupportWidget(session, ClubSupportRequestType.CLUB_SUPPORT_REQUEST_CAMPAIGN_ATTEMPT_LIMIT, () => view.scene?.trees[0].root.find(ATTEMPTS.clubSupport) ?? null, {
    invalidate: () => view.invalidate(),
    refuse: (t) => refuse(session.assets, view, t, "default"),
    offerClubs: (t, b) => void confirm.ask({ text: t, button: b }, () => nav.push((n) => clubScreen(n))).catch((e: unknown) => nav.log(e)),
    claim: async () => {
      if ((await buyAttemptRefresh(session, ident, true)) === "busy") throw new Error("a refresh is already out");
      await bindAttempts();
    },
    log: (e) => nav.log(e),
  });
  const toVipStore = () => void session.gamedata("vipPerks").then((gd) => nav.push((n) => storeScreen(n, { item: vipStoreItem(gd) })));
  /** the auto-win popup (made once the node is loaded: it needs the node's entry cost) */
  let instant: InstantBattlePopup | null = null;
  const instantHost = {
    get scene() {
      return view.scene;
    },
    invalidate: () => view.invalidate(),
    hitsIn: (i: number, x: number, y: number) => view.hitsIn(i, x, y),
    notice: (t: string) => refuse(nav.session.assets, view, t, "default"),
    log: (e: unknown) => nav.log(e),
    // the run levelled the player up: the level-up popup over the rewards (CONTINUE comes back to them)
    levelUp: (up: PlayerLevelUp, from: number) => nav.push((n) => levelUpScreen(n, up, from)),
    changed: () => publish(),
  };
  const openInstant = (autoWin: NonNullable<NodeScene["autoWin"]>) => {
    instant ??= new InstantBattlePopup(session, instantHost, campaignInstant(session, ident, autoWin.cost, autoWin.costIcon, openRefresh, now));
    void instant.open().catch((e: unknown) => nav.log(e));
  };
  view.run(() => load(nav.session, ident), "the node", (e) => nav.log(e), (scene) => {
    publish();
    if (scene.trees[0].root.find(ATTEMPTS.clubSupport).active) void support.load().catch((e: unknown) => nav.log(e));
  });
  // a long press on an enemy card holds its mini details open
  const hold = new EnemyHold(
    session,
    {
      get scene() {
        return view.scene;
      },
      invalidate: () => view.invalidate(),
      draw: () => view.draw(),
      play: (t) => view.play(t),
      hitsIn: (i, x, y) => view.hitsIn(i, x, y),
      cards: () => {
        const s = view.scene;
        return s?.enemies ? { tree: 0, cards: enemyCards(s.trees[0], s.enemies.data) } : null;
      },
    },
    () => view.scene!.enemies!.look,
    () => view.scene?.enemies?.icons ?? new Map(),
  );
  view.onPointer({
    press: (x, y) => hold.press(x, y),
    release: () => hold.release(),
    tap(x, y) {
      const scene = view.scene;
      if (!scene || hold.tookTap) return;
      if (confirm.tap(x, y)) return;
      if (refresh.tap(x, y)) return publish();
      if (instant?.tap(x, y)) return;
      const [details, hud] = scene.trees;
      const onHud = view.hitsIn(1, x, y);
      if (onHud.includes(hud.root.find(HUD_BACK))) return nav.back();
      if (onHud.includes(hud.root.find(HUD_HOME))) return nav.home();
      const on = view.hitsIn(0, x, y);
      if (details.root.find(ATTEMPTS.refreshRoot).active && support.tap(on)) return;
      if (details.root.find(ATTEMPTS.refreshRoot).active && on.includes(details.root.find(ATTEMPTS.refresh))) return openRefresh();
      if (details.root.find(ATTEMPTS.root).active && on.includes(details.root.find(ATTEMPTS.vip)) && details.root.find(ATTEMPTS.vipLock).active) return toVipStore();
      if (on.includes(details.root.find(DETAILS.battle))) {
        if (scene.open === false) return refuse(session.assets, view, plainText(session.loc.t(NODE_LOCKED)));
        return nav.push(squad(ident));
      }
      if (scene.autoWin && on.includes(details.root.find(AUTO_WIN.button))) {
        const stars = scene.autoWin.stars;
        void Promise.all([session.gamedata(...CAMPAIGN_TABLES, "lockableFeatures"), session.player()]).then(([gd, player]) => {
          const did = autoWinTap(gd, player, stars, scene.open !== false);
          if (did.kind === "alert") refuse(session.assets, view, plainText(session.loc.t(did.key)));
          else openInstant(scene.autoWin!);
        });
        return;
      }
      if (!on.includes(details.root.find(DETAILS.panel))) nav.back(); // outside the panel
    },
  });
  return {
    el: view.el,
    dispose() {
      hold.dispose();
      support.stop();
      stopHud();
      view.dispose();
      delete window.__arcaneNode;
      delete window.__arcaneInstant;
      delete window.__arcaneAttempts;
    },
  };
}
