// The club war (club conquest): the war view (club_war, get_club) over the war map's 3D scene
// (three/club-war-world.ts) with an overlay per base; a base opens its popup (club_war_node_detail): its defenses,
// BATTLE on a defense of an attackable enemy base (the squad select of the attack: club_war_battle_start through the
// remote battle route, club_war_battle_result at its end, then back on the map), TARGET BASE (club_war_set_node_target)
// and CAPTURE for an empty enemy base (club_war_capture_undefended_node). SET DEFENSES lists the club's defenses
// (club_war_club_defenses), REWARDS the last war's chests (club_war_rewards), REWARDS INFO the reward tiers
// (club_war_tiered_rewards: the club's tier first in view, each place's chest opens what it may hold), MEMBERS the registered members; REGISTER / unregister (club_war_register_member,
// club_war_unregister_member). SET DEFENSES manages the player's defenses: a new one or an edited one through the squad
// select (club_war_make_defense), REMOVE one not on a base (club_war_delete_defense, after a confirmation); a base of
// the club's own takes a defense off (club_war_unset_defense) and fills an empty place (ASSIGN: the defenses list, then
// club_war_set_defense; a rebuilding base's CREATE NEW: a new squad set on it). REWARDS opens a chest
// (club_war_open_reward: the pack opening of what it held) and shows an opened chest's items.
import { bindLockableFeatures } from "./lockable-features";
import { clubAvatars, clubWarResult } from "./club-war-result";
import { frameIcon, locateAvatars } from "./avatar";
import { create } from "@bufbuild/protobuf";
import type { Screen, Session } from "../app";
import type { ClubWarSceneData } from "../content/club-war-scene";
import type { Gamedata } from "../content/gamedata";
import {
  ClubWarCaptureUndefendedNodeRequestSchema,
  ClubWarDeleteDefenseRequestSchema,
  ClubWarDeleteDefenseResponseSchema,
  ClubWarOpenRewardRequestSchema,
  ClubWarOpenRewardResponseSchema,
  ClubWarSetDefenseRequestSchema,
  ClubWarSetDefenseResponseSchema,
  ClubWarUnsetDefenseRequestSchema,
  ClubWarUnsetDefenseResponseSchema,
  type ClubWarReward,
  ClubWarCaptureUndefendedNodeResponseSchema,
  ClubWarClubDefensesRequestSchema,
  ClubWarClubDefensesResponseSchema,
  ClubWarNodeDetailRequestSchema,
  ClubWarNodeDetailResponseSchema,
  ClubWarRegisterMemberRequestSchema,
  ClubWarRegisterMemberResponseSchema,
  ClubWarRequestSchema,
  ClubWarResponseSchema,
  ClubWarRewardsRequestSchema,
  ClubWarRewardsResponseSchema,
  ClubWarSetNodeTargetRequestSchema,
  ClubWarSetNodeTargetResponseSchema,
  ClubWarTierRewardsRequestSchema,
  ClubWarTierRewardsResponseSchema,
  ClubWarUnregisterMemberRequestSchema,
  ClubWarUnregisterMemberResponseSchema,
  ClubRole,
  type Club,
  type ClubWar,
  type ClubWarNodeDetailResponse,
  type ClubWarSquad,
} from "../gen/serverproto_pb";
import { ClubWarWorld } from "../three/club-war-world";
import { formatTimeLeft } from "../ui/time-format";
import type { ImageRef, UiTree } from "../ui/tree";
import { tappedOutside } from "../ui/hit";
import { VerticalScroll } from "../ui/scroll";
import { lootTableInfoPopup, warChestTitle } from "./loot-table-info";
import { locateIcons } from "./bind";
import { CAMPAIGN_TABLES } from "./campaign-data";
import { getClub } from "./club-actions";
import {
  applyChestBindings,
  applyMembersBindings,
  applyNodeBindings,
  applyRewardsBindings,
  applyRosterBindings,
  applyTiersBindings,
  applyWarBindings,
  currentTier,
  rewardTiers,
  type RewardTier,
  CHEST,
  CHEST_VIEW,
  chestTexts,
  defenseRows,
  emptyRows,
  ROSTER,
  rowActionAt,
  MEMBER_GIFT,
  MEMBERS,
  MEMBERS_VIEW,
  REGISTER,
  REGISTER_VIEW,
  registerTexts,
  membersTexts,
  NODE,
  NODE_VIEW,
  nodeTexts,
  OVERLAY,
  POPUP_SCRIM,
  POPUP_WINDOW,
  REWARDS,
  REWARDS_VIEW,
  rewardsTexts,
  ROSTER_VIEW,
  rosterTexts,
  SQUAD_BATTLE,
  TIER_CHEST,
  TIER_PLACES,
  TIERS,
  TIERS_VIEW,
  tiersTexts,
  WAR,
  WAR_VIEW,
  warTexts,
} from "./club-war-bindings";
import {
  allowViewAllSquads,
  canAttack,
  canEditDefenses,
  canMoveSquad,
  canRemoveDefenses,
  canTargetBase,
  chestOpened,
  chestRefusal,
  chestState,
  clubWarDefenseTarget,
  clubWarTarget,
  createRefusal,
  defenseRefusal,
  defenderCount,
  defenseButton,
  GM_CLUB_WAR_DEFENSE,
  ownBaseSlots,
  phaseHeaderKey,
  phaseType,
  membersNeededText,
  rosterLists,
  rosterRows,
  teamOf,
  warDef,
  warEdges,
  baseOwners,
  openingBase,
  type ChestState,
  type RosterLists,
  type WarDef,
} from "./club-war-data";
import { ConfirmDialog } from "./confirm-dialog";
import { refuse } from "./refusal";
import { claimOnce } from "./reward-claims";
import { packOpeningScreen } from "./pack-opening";
import { rewardIcons, rewardsOf } from "./reward-items";
import { rewardDetailsTaps } from "./reward-details";
import type { Squad } from "./squad-target";
import { applyHudBindings, HUD_BACK, HUD_HOME, HUD_VIEW } from "./home-bindings";
import { followHeader } from "./header-energy";
import { hudFor } from "./hud-config";
import { keepingContent, type Nav, type ScreenFactory } from "./nav";
import { openExchange } from "./store";
import { openFriendGiftPack } from "./store-tab-ids";
import { rosterCards, rosterLook, type RosterCard } from "./roster-bindings";
import { squadScreen } from "./squad-select";
import { fetchMissingImages } from "./view-parts";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";
import { LIGHT_SCRIM, NO_SCRIM, read, sendOnce } from "../server-requests";
import { serverNow } from "../net/server-clock";

declare global {
  interface Window {
    /** what the club war screen shows, on pages opened with ?e2e (read by the end-to-end test) */
    __arcaneClubWar?: { texts: Record<string, unknown>; notice: string; bases: { id: string; x: number; y: number }[]; attackable: string[] };
  }
}

const TABLES = [...CAMPAIGN_TABLES, "clubWar"];
const now = serverNow;

/** the popups, by their place among the screen's trees */
const POPUP = { node: 2, roster: 3, rewards: 4, tiers: 5, members: 6, chest: 7, register: 8 } as const;
type Popup = keyof typeof POPUP;

interface WarScene extends Scene {
  trees: [war: UiTree, hud: UiTree, node: UiTree, roster: UiTree, rewards: UiTree, tiers: UiTree, members: UiTree, chest: UiTree, register: UiTree, ...dialog: UiTree[]];
  gd: Gamedata;
  def: WarDef;
  war: ClubWar;
  club: Club;
  team: number;
  world: ClubWarSceneData | null;
  icons: Map<string, ImageRef>;
  /** the clubs' avatar images by avatar item */
  avatars: Map<bigint, ImageRef>;
}

async function fetchWar(session: Session): Promise<ClubWar> {
  const war = (await read(session, "club_war", create(ClubWarRequestSchema, {}), ClubWarResponseSchema, NO_SCRIM)).war;
  if (!war) throw new Error("the server sent no club war");
  return war;
}

/** a squad's units as cards in its order, with their kept health */
function squadCards(gd: Gamedata, s: ClubWarSquad): RosterCard[] {
  return s.units.flatMap((u) => {
    const card = rosterCards([u], gd)[0];
    if (!card) return [];
    const st = s.unitStates.find((x) => x.definitionId === u.definitionId);
    return [{ ...card, ...(st ? { health: st.isAlive ? st.healthPercent : 0 } : {}) }];
  });
}

/**
 * What the war shows again when the player comes back to it from a screen it opened (the squad select of a defense,
 * a chest's pack opening): the popup that was open, and the alert of a defense the server refused.
 */
export interface WarResume {
  roster?: { allClub: boolean; mode: "edit" | "assign"; node: string | null };
  node?: string;
  rewards?: boolean;
  alert?: () => string | null;
}

export function clubWarScreen(nav: Nav, resume: WarResume = {}): Screen {
  const session = nav.session;
  const view = new ViewCanvas<WarScene>("club-war", "club conquest", true);
  const stopHud = followHeader(nav, view);
  const worldCanvas = document.createElement("canvas");
  worldCanvas.className = "world";
  worldCanvas.setAttribute("aria-label", "club war map");
  view.underlay(worldCanvas);
  const world = new ClubWarWorld(worldCanvas);
  let disposed = false;
  let notice = "";
  let popup: Popup | null = null;
  /** the base whose popup is open, with its details */
  let node: { id: string; detail: ClubWarNodeDetailResponse } | null = null;
  let busy = false;
  /** SET DEFENSES as it shows: the whole club's defenses or the player's, editing them or picking one for a base */
  let roster: { allClub: boolean; mode: "edit" | "assign"; node: string | null; lists: RosterLists; rows: ReturnType<typeof rosterRows>; squads: ClubWarSquad[] } | null = null;
  /** the last war's chests as REWARDS shows them, and what a tap on an unopened one does */
  let chests: { list: ClubWarReward[]; place: number; state: ChestState } | null = null;
  /** the base popup's rows: its defenses, then its empty places */
  let nodeRows: { squadId: string | null }[] = [];
  const dialog = new ConfirmDialog(session.assets, session.loc, {
    get scene() {
      return view.scene;
    },
    invalidate: () => frame(),
    hitsIn: (i, x, y) => view.hitsIn(i, x, y),
  });
  const stopRewardTaps = rewardDetailsTaps(nav, view);

  /** the bases' places on the page (CSS pixels), for the end-to-end test */
  const basesOnPage = () => {
    const scene = view.scene;
    if (!scene) return [];
    const rect = view.canvas.getBoundingClientRect();
    const k = view.canvas.width ? rect.width / view.canvas.width : 1;
    return scene.def.nodes.flatMap((n) => {
      const p = world.project(n.id);
      return p ? [{ id: n.id, x: rect.left + p.x * k, y: rect.top + p.y * k }] : [];
    });
  };
  const publish = () => {
    const scene = view.scene;
    if (!scene || !exposeForTests()) return;
    const t = scene.trees;
    const texts: Record<string, unknown> = {
      ...warTexts(t[0]),
      popup,
      node: popup === "node" ? nodeTexts(t[2]) : null,
      roster: popup === "roster" ? rosterTexts(t[3]) : null,
      rewards: popup === "rewards" ? rewardsTexts(t[4]) : null,
      tiers: popup === "tiers" ? tiersTexts(t[5]) : null,
      members: popup === "members" ? membersTexts(t[6]) : null,
      chest: popup === "chest" ? chestTexts(t[7]) : null,
      register: popup === "register" ? registerTexts(t[8]) : null,
      dialog: dialog.texts()?.text ?? null,
    };
    const attackable = scene.def.nodes.filter((n) => canAttack(scene.def, scene.war, scene.team, n.id, now())).map((n) => n.id);
    window.__arcaneClubWar = { texts, notice, bases: basesOnPage(), attackable };
  };
  const say = (text: string) => {
    notice = text;
    if (text) refuse(nav.session.assets, view, text, "default");
    publish();
  };
  const failed = (e: unknown) => {
    nav.log(e);
  };

  /** the bases' overlay places for the camera now (from the last layout of the view) */
  const places = (scene: WarScene) => {
    const container = scene.trees[0].root.find(WAR.overlays);
    const laid = view.laid[0]?.find((l) => l.node === container);
    return scene.def.nodes.map((n) => {
      const p = world.project(n.id);
      if (!p || !laid) return null;
      const [a, , , d, e, f] = laid.matrix;
      return { x: (p.x - e) / a, y: (p.y - f) / d };
    });
  };

  const bindWar = (scene: WarScene) => {
    const { war, def } = scene;
    const type = phaseType(def, war.phase);
    const at = places(scene);
    const clubs = [...war.clubs].sort((a, b) => Number(a.gdTeamId - b.gdTeamId));
    applyWarBindings(
      scene.trees[0],
      {
        phase: session.loc.t(phaseHeaderKey(type)),
        timer: formatTimeLeft(Number(war.phaseEndTime) - now(), session.loc),
        clubs,
        registered: registeredMe(scene),
        registration: type === "REGISTRATION",
        matchmaking: type === "MATCHMAKING",
        members: `${war.registeredPlayerIds.length}/${scene.club.roster.length}`,
        power: String(war.totalClubPowerScore),
        avatars: scene.avatars,
        threshold: def.threshold,
        bases: def.nodes.map((n, i) => {
          const s = war.nodes.find((x) => x.gdNodeId === n.id);
          const c = defenderCount(s);
          return { id: n.id, home: n.home, at: at[i] ?? null, standing: c.standing, total: c.total, mutator: !!s?.hasMutator };
        }),
      },
      session.loc,
    );
  };
  let myId = "";
  const registeredMe = (scene: WarScene) => scene.war.registeredPlayerIds.includes(myId);

  const frame = () => {
    const scene = view.scene;
    if (!scene || disposed) return;
    world.render();
    bindWar(scene);
    view.draw();
    publish();
  };

  const load = async (): Promise<WarScene> => {
    const [gd, player, war] = await Promise.all([session.gamedata(...TABLES), session.player(), fetchWar(session)]);
    myId = player.id;
    const def = warDef(gd, war.definitionId);
    if (!def) throw new Error(`no club war definition ${war.definitionId}`);
    const [club, v, hud, nodeV, rosterV, rewardsV, tiersV, membersV, chestV, registerV, data] = await Promise.all([
      getClub(session, player.clubId),
      session.assets.prefab(WAR_VIEW),
      session.assets.prefab(HUD_VIEW),
      session.assets.prefab(NODE_VIEW),
      session.assets.prefab(ROSTER_VIEW),
      session.assets.prefab(REWARDS_VIEW),
      session.assets.prefab(TIERS_VIEW),
      session.assets.prefab(MEMBERS_VIEW),
      session.assets.prefab(CHEST_VIEW),
      session.assets.prefab(REGISTER_VIEW),
      session.assets.clubWarScene(def.scene.split("/")[0] ?? def.scene).catch((e: unknown) => {
        console.warn(`club war scene ${def.scene}:`, e);
        return null;
      }),
    ]);
    applyHudBindings(hud, player, await hudFor(session.assets, gd, player, "clubWar"));
    bindLockableFeatures(v, player);
    for (const p of [nodeV, rosterV, rewardsV, tiersV, membersV, chestV, registerV]) p.root.active = false;
    const avatars = await clubAvatars(session.assets, gd, war.clubs.map((c) => c.club?.settings?.avatarId ?? 0n));
    const scene: WarScene = { trees: [v, hud, nodeV, rosterV, rewardsV, tiersV, membersV, chestV, registerV], images: new Map(), gd, def, war, club, team: teamOf(war, club.id), world: data, icons: new Map(), avatars };
    bindWar(scene);
    scene.images = await sceneImages(session.assets, scene.trees);
    return scene;
  };

  const showScene = (scene: WarScene) => {
    if (scene.world) {
      world.show(scene.world);
      world.setEdges(warEdges(scene.def, scene.war));
      world.setTeams(baseOwners(scene.war));
      const base = openingBase(scene.def, scene.war, scene.team);
      if (base) world.focus(base);
    }
    world.resize(view.canvas.width, view.canvas.height);
    frame();
    frame(); // twice: the overlays need the view's layout
  };
  // the reward tiers' list: its tiers (as shown, highest first), its scroll, the row it opens at (the club's tier)
  let tiers: RewardTier[] = [];
  let tiersScroll: VerticalScroll | undefined;
  let tiersScrollTo: number | null = null;
  view.afterDraw = (laid) => {
    world.resize(view.canvas.width, view.canvas.height);
    const scene = view.scene;
    const l = laid[POPUP.tiers];
    if (popup !== "tiers" || !scene || !l) return;
    tiersScroll?.measure(l);
    if (tiersScrollTo === null) return;
    const root = scene.trees[POPUP.tiers].root;
    const at = l.find((x) => x.node === root.find(TIERS.content).children[tiersScrollTo!]);
    const vp = l.find((x) => x.node === root.find(TIERS.viewport));
    tiersScrollTo = null;
    if (at && vp && tiersScroll?.by((at.rect.y - vp.rect.y) / vp.scale)) frame();
  };
  view.run(load, "the club conquest", (e) => nav.log(e), (scene) => {
    showScene(scene);
    const alert = resume.alert?.();
    const back = resume.roster ? showRoster(scene, resume.roster) : resume.node ? showNode(scene, resume.node) : resume.rewards ? showRewards(scene) : null;
    if (back || alert)
      void (async () => {
        await back;
        if (alert) await dialog.alert(session.loc.t(alert));
      })().catch(failed);
  });

  const reloadWar = async (scene: WarScene) => {
    scene.war = await fetchWar(session);
    scene.team = teamOf(scene.war, scene.club.id);
    world.setEdges(warEdges(scene.def, scene.war));
    world.setTeams(baseOwners(scene.war));
  };

  const open = async (scene: WarScene, which: Popup | null) => {
    popup = which;
    // an opened chest's popup shows over the rewards
    for (const [k, i] of Object.entries(POPUP)) scene.trees[i].root.active = k === which || (which === "chest" && k === "rewards");
    if (which) await fetchMissingImages(session.assets, scene, [scene.trees[POPUP[which]]]);
    frame();
  };

  const showNode = async (scene: WarScene, id: string) => {
    const detail = await read(session, "club_war_node_detail", create(ClubWarNodeDetailRequestSchema, { nodeId: id }), ClubWarNodeDetailResponseSchema, LIGHT_SCRIM);
    if (disposed) return;
    node = { id, detail };
    const n = scene.def.nodes.find((x) => x.id === id);
    const summary = scene.war.nodes.find((x) => x.gdNodeId === id);
    const own = Number(detail.ownerTeamId) === scene.team;
    const attackable = canAttack(scene.def, scene.war, scene.team, id, now());
    const c = defenderCount(summary);
    const player = await session.player();
    const type = phaseType(scene.def, scene.war.phase);
    const rebuilding = Number(summary?.rebuildFinishTime ?? 0n) > now();
    const slots = ownBaseSlots(detail.defenses.filter((d) => d.squad).length, scene.def.maxDefenders.get(id) ?? 0, {
      canRemove: canRemoveDefenses(own, scene.war, myId, type),
      canEdit: canEditDefenses(own, scene.war, myId, type, rebuilding),
      battleRebuilding: type === "BATTLE" && rebuilding,
    });
    const rows = [
      ...defenseRows(
        detail.defenses,
        (s) => squadCards(scene.gd, s),
        (d) => {
          const b = defenseButton(own, attackable, d);
          return b.battle ? { enabled: b.enabled } : null;
        },
        (d) => (own && slots.removable && d.squad && canMoveSquad(player.clubRole, d.squad, myId) ? ["remove"] : []),
      ),
      ...(own ? emptyRows(slots.empty, slots.emptyActions) : []),
    ];
    nodeRows = rows.map((r) => ({ squadId: r.squad?.id ?? null }));
    const portraits = rows.flatMap((r) => r.cards.map((x) => x.portrait));
    for (const [k, val] of await locateIcons(session.assets, portraits.filter((p) => p.includes("/")))) scene.icons.set(k, val);
    const rebuildLeft = Number(detail.rebuildFinishTime) - now();
    applyNodeBindings(
      scene.trees[POPUP.node],
      {
        id,
        home: !!n?.home,
        standing: c.standing,
        total: c.total,
        rows,
        target: canTargetBase(player.clubRole, scene.war, detail) ? { targeted: scene.war.nodeTarget === id } : null,
        rebuilding: rebuildLeft > 0 ? formatTimeLeft(rebuildLeft, session.loc) : null,
        mutatorTexts: detail.mutatorDescKeys,
        capture: attackable && detail.defenses.every((d) => d.squad?.dead !== false),
      },
      session.loc,
      rosterLook(scene.gd),
      scene.icons,
    );
    await open(scene, "node");
  };

  const act = (scene: WarScene, run: () => Promise<void>) => {
    if (busy) return;
    busy = true;
    run()
      .catch(failed)
      .finally(() => {
        busy = false;
        if (!disposed && view.scene === scene) frame();
      });
  };

  /** a base rebuilding now */
  const rebuildingNow = (scene: WarScene, id: string) => Number(scene.war.nodes.find((x) => x.gdNodeId === id)?.rebuildFinishTime ?? 0n) > now();

  /** binds SET DEFENSES from the club's defenses as the server holds them */
  const bindRoster = async (scene: WarScene) => {
    if (!roster) return;
    const r = roster;
    const createAllowed = createRefusal(r.lists, scene.def, r.node !== null && rebuildingNow(scene, r.node)) === null;
    const player = await session.player();
    r.rows = rosterRows(r.lists, scene.def, { allClub: r.allClub, mode: r.mode, me: myId, role: player.clubRole, createAllowed });
    const rows = r.rows.map((x) => (x.squad ? { squad: x.squad, cards: squadCards(scene.gd, x.squad), battle: null, underAttack: false, actions: x.actions } : emptyRows(1, x.actions)[0]!));
    for (const [k, val] of await locateIcons(session.assets, rows.flatMap((x) => x.cards.map((c) => c.portrait)).filter((p) => p.includes("/")))) scene.icons.set(k, val);
    const type = phaseType(scene.def, scene.war.phase);
    const header = session.loc.t(r.allClub ? "CLUB_WAR_ROSTER_CLUB_HEADER" : "CLUB_WAR_ROSTER_LOCAL_PLAYER_HEADER", r.lists.mine.length, scene.def.maxCommitted);
    applyRosterBindings(scene.trees[POPUP.roster], { rows, header, filter: allowViewAllSquads(type) ? r.allClub : null }, session.loc, rosterLook(scene.gd), scene.icons);
  };

  /** opens SET DEFENSES (the player's defenses to edit, or the defenses that may go on base `node`) */
  const showRoster = async (scene: WarScene, ctx: { allClub: boolean; mode: "edit" | "assign"; node: string | null }) => {
    const res = await read(session, "club_war_club_defenses", create(ClubWarClubDefensesRequestSchema, {}), ClubWarClubDefensesResponseSchema, LIGHT_SCRIM);
    if (disposed) return;
    roster = { ...ctx, lists: rosterLists(res.defenses, myId), rows: [], squads: [...res.defenses] };
    await bindRoster(scene);
    await open(scene, "roster");
  };

  /**
   * The squad select for a defense: `squad` edited (null: a new one); `rebuildOn`: a base's new squad, set on it at once.
   * Back on the map, the war and the open list show what the server holds; a refusal says why.
   */
  const editDefense = async (scene: WarScene, squad: ClubWarSquad | null, rebuildOn: string | null) => {
    const player = await session.player();
    const others = (roster?.squads ?? []).filter((x) => x.profile?.id === myId && x.id !== squad?.id);
    const prefill: Squad | null = squad ? { units: squad.units.map((u) => u.definitionId), spells: squad.spells.map((x) => x.definitionId), leader: squad.leaderUnitId } : null;
    const target = clubWarDefenseTarget(
      {
        squadId: squad?.id ?? "",
        squad: prefill,
        kept: player.squadSelections.some((x) => x.gameMode === GM_CLUB_WAR_DEFENSE && x.slot === 0n),
        nodeId: rebuildOn,
        used: { units: new Set(others.flatMap((x) => x.units.map((u) => u.definitionId))), spells: new Set(others.flatMap((x) => x.spells.map((u) => u.definitionId))) },
        owned: { units: player.unitInventory.map((u) => u.definitionId), spells: player.spellInventory.map((x) => x.definitionId) },
      },
      (refusal) => {
        refused = refusal;
        nav.back();
      },
    );
    // back from the squad select, the war shows the list or the base it came from again
    let refused: string | null = null;
    const r = roster;
    const again: WarResume = { alert: () => refused, ...(popup === "roster" && r ? { roster: { allClub: r.allClub, mode: r.mode, node: r.node } } : popup === "node" && node ? { node: node.id } : {}) };
    nav.remember((n) => clubWarScreen(n, again));
    nav.push(keepingContent((n) => squadScreen(n, () => target)));
  };

  const tapRoster = (scene: WarScene, on: ReturnType<typeof view.hitsIn>) => {
    const t = scene.trees[POPUP.roster].root;
    if (!roster) return;
    const r = roster;
    if (on.includes(t.find(ROSTER.checkbox)) && t.find(ROSTER.filter).active) {
      r.allClub = !r.allClub;
      return act(scene, async () => {
        await bindRoster(scene);
        await open(scene, "roster");
      });
    }
    const items = t.find(ROSTER.content).children;
    for (const [i, item] of items.entries()) {
      const action = rowActionAt(item, on);
      const row = r.rows[i];
      if (!action || !row) continue;
      const squad = row.squad;
      if (action === "edit") {
        if (!squad) {
          const refusal = createRefusal(r.lists, scene.def, r.node !== null && rebuildingNow(scene, r.node));
          if (refusal) return refuse(session.assets, view, session.loc.t(refusal), "default");
        }
        return act(scene, () => editDefense(scene, squad, null));
      }
      if (action === "remove" && squad) {
        return void dialog
          .ask({ text: session.loc.t("CLUB_WAR_SQUAD_REMOVE_TEXT"), button: session.loc.t("CLUB_WAR_SQUAD_REMOVE_CONFIRM") }, () =>
            act(scene, async () => {
              try {
                if ((await sendOnce(session, `club war delete ${squad.id}`, LIGHT_SCRIM, (send) => send.call("club_war_delete_defense", create(ClubWarDeleteDefenseRequestSchema, { squadId: squad.id }), ClubWarDeleteDefenseResponseSchema))) === "busy") return;
              } catch (e) {
                nav.log(e);
                await dialog.alert(session.loc.t(defenseRefusal(e)));
              }
              await showRoster(scene, r);
            }),
          )
          .catch(failed);
      }
      if (action === "assign" && squad && r.node) {
        const nodeId = r.node;
        return act(scene, async () => {
          try {
            const sent = await sendOnce(session, `club war set ${squad.id}`, LIGHT_SCRIM, (send) =>
              send.call(
                "club_war_set_defense",
                create(ClubWarSetDefenseRequestSchema, { gdNodeId: nodeId, squadId: squad.id, unitIds: squad.units.map((u) => u.definitionId), spellIds: squad.spells.map((x) => x.definitionId), leaderUnitId: squad.leaderUnitId }),
                ClubWarSetDefenseResponseSchema,
              ),
            );
            if (sent === "busy") return;
          } catch (e) {
            nav.log(e);
            return refuse(session.assets, view, session.loc.t("RPC_ERROR_CLUB_WAR_DEFENSE_NOT_AVAILABLE"), "default");
          }
          await reloadWar(scene);
          await showNode(scene, nodeId);
        });
      }
      return;
    }
  };

  /** the chests' image prefabs by the image the server names ("<bundle>/<asset>"; one that is no prefab: none) */
  const chestPrefabs = new Map<string, UiTree | null>();
  const loadChestPrefabs = async (list: readonly ClubWarReward[]) => {
    const wanted = [...new Set(list.map((c) => c.image))].filter((i) => i && !chestPrefabs.has(i));
    await Promise.all(
      wanted.map(async (image) => {
        const at = image.indexOf("/");
        const tree = at > 0 ? await session.assets.prefab(image.slice(0, at), image.slice(at + 1)).catch((e: unknown) => (console.warn(`club war chest ${image}:`, e), null)) : null;
        chestPrefabs.set(image, tree);
      }),
    );
  };

  /** REWARDS: the last war's chests as the server holds them */
  const showRewards = async (scene: WarScene) => {
    const res = await read(session, "club_war_rewards", create(ClubWarRewardsRequestSchema, {}), ClubWarRewardsResponseSchema, LIGHT_SCRIM);
    if (disposed) return;
    chests = { list: [...res.clubWarRewards], place: Number(res.place), state: chestState(res.clubWarRewards, res.isPlayerEligible, myId) };
    await loadChestPrefabs(chests.list);
    if (disposed) return;
    applyRewardsBindings(scene.trees[POPUP.rewards], chests.place, chests.list, session.loc, chestPrefabs);
    await open(scene, "rewards");
  };

  /** a chest of REWARDS tapped: an opened one shows what it held; an unopened one opens when the player may open one */
  const tapChest = (scene: WarScene, i: number) => {
    const c = chests?.list[i];
    if (!c || !chests) return;
    const list = chests;
    if (chestOpened(c)) return act(scene, () => showChest(scene, c));
    const refusal = chestRefusal(list.state);
    if (refusal) return refuse(session.assets, view, session.loc.t(refusal), "default");
    act(scene, async () => {
      let opened: ClubWarReward | undefined;
      const got = await claimOnce(session, `club war chest ${c.id}`, LIGHT_SCRIM, async (send) => {
        const res = await send.call("club_war_open_reward", create(ClubWarOpenRewardRequestSchema, { id: c.id }), ClubWarOpenRewardResponseSchema);
        opened = res.reward;
        return res;
      });
      if (got === "busy" || disposed) return;
      if (opened) list.list[i] = opened;
      list.state = "opened";
      await loadChestPrefabs(list.list);
      if (disposed) return;
      applyRewardsBindings(scene.trees[POPUP.rewards], list.place, list.list, session.loc, chestPrefabs);
      await fetchMissingImages(session.assets, scene, [scene.trees[POPUP.rewards]]);
      frame();
      // the pack opening of what it held; back from it, the rewards again
      nav.remember((n) => clubWarScreen(n, { rewards: true }));
      nav.push((n) => packOpeningScreen(n, { granted: got, again: 0n }));
    });
  };

  const showChest = async (scene: WarScene, c: ClubWarReward) => {
    const rewards = rewardsOf(c.items, scene.gd);
    for (const [k, val] of await locateIcons(session.assets, rewardIcons(rewards))) scene.icons.set(k, val);
    await loadChestPrefabs([c]);
    applyChestBindings(scene.trees[POPUP.chest], c, rewards, session.loc, scene.icons, chestPrefabs);
    await open(scene, "chest");
  };

  const tapNode = (scene: WarScene, on: ReturnType<typeof view.hitsIn>) => {
    const t = scene.trees[POPUP.node].root;
    if (on.includes(t.find(NODE.close))) return void open(scene, null);
    if (!node) return;
    const id = node.id;
    if (on.includes(t.find(NODE.target)) && t.find(NODE.target).active) {
      const next = scene.war.nodeTarget === id ? "" : id;
      return act(scene, async () => {
        if ((await sendOnce(session, `club war target ${id}`, LIGHT_SCRIM, (send) => send.call("club_war_set_node_target", create(ClubWarSetNodeTargetRequestSchema, { gdNodeId: next }), ClubWarSetNodeTargetResponseSchema))) === "busy") return;
        await reloadWar(scene);
        await showNode(scene, id);
      });
    }
    if (on.includes(t.find(NODE.capture)) && t.find(NODE.capture).active) {
      return act(scene, async () => {
        if ((await sendOnce(session, `club war capture ${id}`, LIGHT_SCRIM, (send) => send.call("club_war_capture_undefended_node", create(ClubWarCaptureUndefendedNodeRequestSchema, { gdNodeId: id }), ClubWarCaptureUndefendedNodeResponseSchema))) === "busy") return;
        await reloadWar(scene);
        await open(scene, null);
      });
    }
    const rows = t.find(NODE.content).children;
    // a defense's or an empty place's button on the club's own base
    for (const [r, item] of rows.entries()) {
      const action = rowActionAt(item, on);
      if (!action) continue;
      const squadId = nodeRows[r]?.squadId ?? null;
      if (action === "remove" && squadId) {
        return act(scene, async () => {
          if ((await sendOnce(session, `club war unset ${squadId}`, LIGHT_SCRIM, (send) => send.call("club_war_unset_defense", create(ClubWarUnsetDefenseRequestSchema, { squadId }), ClubWarUnsetDefenseResponseSchema))) === "busy") return;
          await reloadWar(scene);
          await showNode(scene, id);
        });
      }
      if (action === "assign") {
        return act(scene, async () => {
          const player = await session.player();
          await showRoster(scene, { allClub: player.clubRole >= ClubRole.CO_LEADER_ROLE, mode: "assign", node: id });
        });
      }
      if (action === "rebuild") return act(scene, () => editDefense(scene, null, id));
      return;
    }
    const i = rows.findIndex((r) => on.includes(r.find(SQUAD_BATTLE)) && r.find(SQUAD_BATTLE).active);
    if (i < 0) return;
    const defense = node.detail.defenses.filter((d) => d.squad)[i];
    if (!defense?.squad) return;
    if (!canAttack(scene.def, scene.war, scene.team, id, now()) || defense.squad.dead) {
      const key = defense.squad.dead ? "CLUB_WAR_ATTACK_ALREADY_DEFEATED" : Number(scene.war.nodes.find((x) => x.gdNodeId === id)?.rebuildFinishTime ?? 0n) > now() ? "CLUB_WAR_ATTACK_REBUILDING_NODE" : "CLUB_WAR_ATTACK_NO_ADJACENT_NODE_OWNED";
      return say(session.loc.t(key));
    }
    const war = scene.war;
    const defenseId = defense.squad.id;
    const threshold = scene.def.threshold;
    nav.push(keepingContent((n) => squadScreen(n, () => clubWarTarget(id, defenseId, war, (s, end) => clubWarResult(s, end, war, threshold)))));
  };

  const tapButtons = (scene: WarScene, at: (p: string) => boolean) => {
    if (at(WAR.roster)) {
      // in matchmaking the defenses cannot be edited
      if (phaseType(scene.def, scene.war.phase) === "MATCHMAKING") return refuse(session.assets, view, session.loc.t("CLUB_WAR_UNABLE_TO_EDIT_SQUADS"), "default");
      return act(scene, () => showRoster(scene, { allClub: false, mode: "edit", node: null }));
    }
    if (at(WAR.rewards)) {
      return act(scene, () => showRewards(scene));
    }
    if (at(WAR.tiers)) {
      return act(scene, async () => {
        const res = await read(session, "club_war_tiered_rewards", create(ClubWarTierRewardsRequestSchema, {}), ClubWarTierRewardsResponseSchema, LIGHT_SCRIM);
        tiers = rewardTiers(res.clubWarRankRewards);
        const tree = scene.trees[POPUP.tiers];
        applyTiersBindings(tree, tiers, scene.war.totalClubPowerScore, session.loc);
        // the list opens at the club's tier
        tiersScroll = new VerticalScroll(tree.root.find(TIERS.viewport), tree.root.find(TIERS.content));
        tiersScrollTo = currentTier(tiers, scene.war.totalClubPowerScore);
        await open(scene, "tiers");
      });
    }
    if (at(WAR.members)) {
      return act(scene, async () => {
        const ids = new Set(scene.war.registeredPlayerIds);
        const me = (await session.player()).id;
        const members = scene.club.roster.flatMap((r) => (r.player && ids.has(r.player.id) ? [{ profile: { ...r.player, clubName: r.player.clubName || scene.club.name }, own: r.player.id === me }] : []));
        const [avatars, frames] = await Promise.all([
          locateAvatars(session.assets, scene.gd, members.map((m) => m.profile.avatarId)),
          locateAvatars(session.assets, scene.gd, members.flatMap((m) => (m.profile.frameId ? [m.profile.frameId] : [])), frameIcon),
        ]);
        const needed = membersNeededText(scene.def, scene.war.phase, scene.war.registeredPlayerIds.length, session.loc);
        applyMembersBindings(scene.trees[POPUP.members], members, needed, { avatars, frames });
        await open(scene, "members");
      });
    }
    // REGISTER asks first in its popup (whose showing clears the registration badge: the phase's end is remembered as
    // seen); the popup's own REGISTER registers
    if (at(WAR.register) && scene.trees[0].root.find(WAR.register).active) {
      session.badges.sawClubWarRegistration();
      return act(scene, () => open(scene, "register"));
    }
    if (at(WAR.unregister) && scene.trees[0].root.find(WAR.unregister).active) {
      return act(scene, async () => {
        if ((await sendOnce(session, "club war registration", LIGHT_SCRIM, (send) => send.call("club_war_unregister_member", create(ClubWarUnregisterMemberRequestSchema, {}), ClubWarUnregisterMemberResponseSchema))) === "busy") return;
        await reloadWar(scene);
      });
    }
    if (at(WAR.shipment)) return openExchange(nav, "club");
    if (at(WAR.info)) nav.log(new Error("That is not in this client yet."));
  };

  view.onPointer({
    wheel(dy) {
      if (popup === "tiers" && tiersScroll?.byPixels(dy)) frame();
    },
    drag(dy, dx) {
      if (popup === "tiers" && tiersScroll?.byPixels(-dy)) return frame();
      if (popup) return;
      world.pan(dx, dy);
      frame();
    },
    tap(x, y) {
      const scene = view.scene;
      if (!scene) return;
      if (dialog.tap(x, y)) return;
      if (popup) {
        const t = scene.trees[POPUP[popup]].root;
        const on = view.hitsIn(POPUP[popup], x, y);
        if (popup === "node") return tapNode(scene, on);
        // a popup closes on a tap outside its window, and on its close button where it has one; an opened chest's
        // popup goes back to the rewards
        const close = { roster: ROSTER.close, rewards: REWARDS.close, tiers: TIERS.close, members: MEMBERS.close, chest: CHEST.close, register: REGISTER.close }[popup];
        const windowPath = popup === "chest" ? CHEST.window : POPUP_WINDOW[popup];
        const scrim = popup === "chest" ? CHEST.scrim : POPUP_SCRIM;
        if (tappedOutside(on, t.find(scrim), t.find(windowPath)) || on.includes(t.find(close))) return void open(scene, popup === "chest" ? "rewards" : null);
        if (popup === "roster") return tapRoster(scene, on);
        if (popup === "register" && on.includes(t.find(REGISTER.register)))
          // the popup closes as the request goes out
          return act(scene, async () => {
            await open(scene, null);
            if ((await sendOnce(session, "club war registration", LIGHT_SCRIM, (send) => send.call("club_war_register_member", create(ClubWarRegisterMemberRequestSchema, {}), ClubWarRegisterMemberResponseSchema))) === "busy") return;
            await reloadWar(scene);
          });
        // a tier's place chest: what that place's chest of the tier may hold
        if (popup === "tiers") {
          const rows = t.find(TIERS.content).children;
          const i = rows.findIndex((r) => on.includes(r));
          const place = i >= 0 ? TIER_PLACES.findIndex((p) => rows[i]!.find(p).active && on.includes(rows[i]!.find(p).find(TIER_CHEST))) : -1;
          const tier = tiers[i];
          if (place < 0 || !tier) return;
          return nav.push(lootTableInfoPopup({ title: warChestTitle(place + 1, tier.nameKey, session.loc), items: tier.places[place]!, rank: place + 1 }));
        }
        if (popup === "rewards") {
          const i = t.find(REWARDS.content).children.findIndex((c) => on.includes(c));
          if (i >= 0) tapChest(scene, i);
        }
        // a registered member's GIFT GEMS: the store at the friend gift pack
        if (popup === "members" && t.find(MEMBERS.content).children.some((row) => row.find(MEMBER_GIFT).active && on.includes(row.find(MEMBER_GIFT)))) return void openFriendGiftPack(nav).catch(failed);
        return;
      }
      const hud = scene.trees[1].root;
      const onHud = view.hitsIn(1, x, y);
      if (onHud.includes(hud.find(HUD_BACK))) return nav.back();
      if (onHud.includes(hud.find(HUD_HOME))) return nav.home();
      const on = view.hitsIn(0, x, y);
      const war = scene.trees[0].root;
      // the view's buttons are drawn over the bases' overlays: they take the tap first
      const buttons = [WAR.roster, WAR.rewards, WAR.tiers, WAR.members, WAR.register, WAR.unregister, WAR.shipment, WAR.info];
      if (buttons.some((p) => war.find(p).active && on.includes(war.find(p)))) return tapButtons(scene, (p) => on.includes(war.find(p)));
      const base = war.find(WAR.overlays).children.find((c) => c.active && c.name !== "Node Overlay Archetype" && on.includes(c.find(OVERLAY.button)));
      if (base) return act(scene, () => showNode(scene, base.name));
    },
  });
  return {
    globalBackdrop: false, // its game state shows no global backdrop
    el: view.el,
    dispose() {
      disposed = true;
      world.dispose();
      stopRewardTaps();
      dialog.close();
      stopHud();
      view.dispose();
      delete window.__arcaneClubWar;
    },
  };
}

/** the club war, as the home tile opens it */
export const clubWar: ScreenFactory = (n) => clubWarScreen(n);
