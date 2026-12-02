// The player profile: the player's own (from the home screen's avatar) or another player's (a friend's PROFILE), the
// profile view (profile-bindings.ts) under the currency header, drawn on one canvas. The profile comes from the server
// (player_profile) when the screen opens; on another player's, ADD FRIEND sends a friend request (once). On the
// player's own, a tap on the avatar or the name opens the edit popup: the name (typed in a text box over the field),
// the avatar and frame (the talismans and frames owned); ACCEPT sends what changed (update_player_profile, once) and
// the session's player takes it, so every screen shows the new name and avatar. Below the profile its saved squads;
// on a friend's or club mate's, CHALLENGE on their tournament squad opens the challenge's squad select.
import { BENEFITS, badgeTap, benefitIcons, benefitsOf, type BadgeTap } from "./profile-benefits";
import { applyUpgradeBindings, UPGRADE, UPGRADE_VIEW, upgradeIcons } from "./passport-bindings";
import { PASSPORT_TABLES, type Season } from "./passport-data";
import { passportStoreTab } from "./passport-level-up";
import { vipStoreItem } from "./saved-squads";
import { currentSeason } from "./passport-season";
import { serverNow } from "../net/server-clock";
import { refuse } from "./refusal";
import { create } from "@bufbuild/protobuf";
import type { Screen, Session } from "../app";
import type { Gamedata } from "../content/gamedata";
import {
  FriendsListModifyAction,
  FriendsListModifyRequestSchema,
  FriendsListModifyResponseSchema,
  FriendsListRequestSchema,
  FriendsListResponseSchema,
  FriendStatus,
  PlayerProfileRequestSchema,
  PlayerProfileResponseSchema,
  UpdatePlayerProfileRequestSchema,
  SetActiveBenefitsAreVisibleRequestSchema,
  SetActiveBenefitsAreVisibleResponseSchema,
  UpdatePlayerProfileResponseSchema,
  type Player,
} from "../gen/serverproto_pb";
import { HorizontalScroll, VerticalScroll } from "../ui/scroll";
import { setActive, type ImageRef, type UiNode, type UiTree } from "../ui/tree";
import { tappedOutside, within } from "../ui/hit";
import { storeScreen } from "./store";
import { avatarIcon, frameIcon, locateAvatars } from "./avatar";
import { isInteractable } from "./button-state";
import { applyHudBindings, HUD_BACK, HUD_HOME, HUD_VIEW, refreshHudCounts } from "./home-bindings";
import { followHeader } from "./header-energy";
import { hudFor } from "./hud-config";
import type { Nav } from "./nav";
import {
  applyEditBindings,
  applyProfileBindings,
  profileIcons,
  applySquadBindings,
  challengeButton,
  challengeMode,
  deckIcons,
  profileDecks,
  squadTexts,
  EDIT,
  editChoices,
  editAcceptable,
  ownedChoices,
  PROFILE,
  PROFILE_EDIT_VIEW,
  PROFILE_TABLES,
  PROFILE_VIEW,
  profileTexts,
  type EditModel,
  type ProfileModel,
} from "./profile-bindings";
import { closeTextEntry, editText } from "./text-input";
import { filterUsername, USERNAME_MAX } from "./username";
import { playParticles } from "../ui/ui-particles";
import { locateIcons } from "./bind";
import { kothChallengeScreen } from "./koth-challenge";
import { rosterLook } from "./roster-bindings";
import { applyTrophyBindings, ownedTrophies, TROPHIES, TrophyFilms, type Trophy } from "./profile-trophies";
import { fetchMissingImages } from "./view-parts";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";
import { LIGHT_SCRIM_AT_ONCE, NO_SCRIM, read, sendOnce } from "../server-requests";
import { ConfirmDialog } from "./confirm-dialog";
import { RpcFailed } from "../net/connection";
import { ResponseCode } from "../gen/serverproto_pb";

declare global {
  interface Window {
    /** what the profile shows, on pages opened with ?e2e (read by the end-to-end test) */
    __arcaneProfile?: ReturnType<typeof profileTexts> & { squads: ReturnType<typeof squadTexts>; edit: { name: string; avatar: string; tab: string; choices: number; accept: boolean } | null; dialog: string | null };
  }
}

export interface ProfileScene extends Scene {
  /** drawn in order: the profile, the header, the edit popup (hidden while closed) */
  trees: [profile: UiTree, hud: UiTree, edit: UiTree];
  model: ProfileModel;
  gd: Gamedata;
  avatars: Map<bigint, ImageRef>;
  frames: Map<bigint, ImageRef>;
  /** the showcase's trophies and their list items */
  trophies: { list: Trophy[]; rows: UiNode[] };
  /** the passholder season running (the pass badge's upgrade preview), and the session's own player */
  season: Season | null;
  me: Player;
}

export interface ProfileOptions {
  /** another player's id; none: the player's own profile */
  id?: string;
  load?: (session: Session, id: string | undefined) => Promise<ProfileScene>;
}

async function loadForSession(session: Session, id: string | undefined): Promise<ProfileScene> {
  const me = await session.player();
  const own = !id || id === me.id;
  const [gd, res, friends, profile, hud, edit] = await Promise.all([
    session.gamedata(...PROFILE_TABLES, "constants"),
    read(session, "player_profile", create(PlayerProfileRequestSchema, { id: own ? "" : id, includePlayer: true }), PlayerProfileResponseSchema, NO_SCRIM),
    own ? Promise.resolve(null) : read(session, "friends_list", create(FriendsListRequestSchema, {}), FriendsListResponseSchema, NO_SCRIM),
    session.assets.prefab(PROFILE_VIEW),
    session.assets.prefab(HUD_VIEW),
    session.assets.prefab(PROFILE_EDIT_VIEW),
  ]);
  if (!res.player) throw new Error("the server sent no profile");
  // the player's own profile shows the session's player (its name and avatar as this session changed them)
  const player: Player = own ? me : res.player;
  const friend = friends?.friends.find((f) => f.profile?.id === player.id);
  const canAdd = !own && !friend;
  // a friend or a member of the player's club may be challenged
  const clubMate = player.clubId !== "" && player.clubId === me.clubId;
  const challenge = own ? null : challengeMode(player, friend?.status === FriendStatus.FRIEND || clubMate);
  const named = profileIcons(gd, player);
  // the VIP and passholder badges: the season running now (a failed season read shows no pass)
  const now = serverNow();
  const season = await currentSeason(session, now).then((s) => s.season, (e: unknown) => (console.warn("profile passholder season:", e), null));
  const benefits = benefitsOf(player, season, gd, now);
  const [avatars, frames, profileIconRefs] = await Promise.all([
    locateAvatars(session.assets, gd, own ? [player.avatarId, ...ownedChoices(gd, player, "avatars")] : [player.avatarId], avatarIcon),
    locateAvatars(session.assets, gd, own ? [player.profileFrameId, ...ownedChoices(gd, player, "frames")] : [player.profileFrameId], frameIcon),
    locateIcons(session.assets, [named.club, named.league, ...benefitIcons(benefits)].filter(Boolean)),
  ]);
  const model: ProfileModel = { player, stats: res.stats, own, canAdd, challenge, icons: profileIconRefs, benefits, now };
  applyProfileBindings(profile, model, gd, session.loc, avatars.get(player.avatarId), frames.get(player.profileFrameId));
  const decks = profileDecks(player, gd);
  const icons = await locateIcons(session.assets, deckIcons(decks.values()));
  applySquadBindings(profile, decks, challenge, player.pvpScore?.currentSeasonScore ?? 0n, session.loc, rosterLook(gd), icons);
  const list = ownedTrophies(gd, player);
  const rows = applyTrophyBindings(profile, list, session.loc);
  applyHudBindings(hud, me, await hudFor(session.assets, gd, me, "profile"));
  setActive(edit.root, false);
  const trees: ProfileScene["trees"] = [profile, hud, edit];
  return { trees, images: await sceneImages(session.assets, trees), model, gd, avatars, frames, trophies: { list, rows }, season, me };
}

export function profileScreen(nav: Nav, options: ProfileOptions = {}): Screen {
  const session = nav.session;
  const load = options.load ?? loadForSession;
  const view = new ViewCanvas<ProfileScene>("profile", "player profile");
  const stopHud = followHeader(nav, view);
  let scroll: VerticalScroll | undefined;
  /** the trophy showcase's row, scrolled sideways by a drag that starts on it */
  let trophyScroll: HorizontalScroll | undefined;
  let onTrophies = false;
  const films = new TrophyFilms(session.assets);
  let edit: EditModel | null = null;
  let disposed = false;
  /** the own badges' countdown while the profile shows */
  let benefitTimer: ReturnType<typeof setInterval> | undefined;
  /** the alert a name the server refuses shows */
  const dialog = new ConfirmDialog(session.assets, session.loc, {
    get scene() {
      return view.scene;
    },
    invalidate: () => {
      view.invalidate();
      publish();
    },
    hitsIn: (i, x, y) => view.hitsIn(i, x, y),
  });

  const publish = () => {
    const scene = view.scene;
    if (!scene || !exposeForTests()) return;
    window.__arcaneProfile = {
      ...profileTexts(scene.trees[0]),
      squads: squadTexts(scene.trees[0]),
      edit: edit
        ? {
            name: edit.name,
            avatar: String(edit.avatarId),
            tab: edit.tab,
            choices: editChoices(scene.trees[2], edit).length,
            accept: isInteractable(scene.trees[2].root.find(EDIT.accept)),
          }
        : null,
      dialog: dialog.texts()?.text ?? null,
    };
  };
  const redraw = () => {
    view.draw();
    publish();
  };
  const failed = (e: unknown) => {
    if (disposed) return;
    nav.log(e);
  };
  const rebindProfile = (scene: ProfileScene) => {
    const p = scene.model.player;
    scene.model.now = serverNow();
    applyProfileBindings(scene.trees[0], scene.model, scene.gd, session.loc, scene.avatars.get(p.avatarId), scene.frames.get(p.profileFrameId));
  };
  const rebindEdit = async (scene: ProfileScene) => {
    if (!edit) return;
    applyEditBindings(scene.trees[2], edit, scene.avatars, scene.frames);
    await fetchMissingImages(session.assets, scene, [scene.trees[2]]);
    if (!disposed) redraw();
  };

  /** the header and the player's own profile follow the session's player */
  const stopListening = session.onPlayerChange(() => {
    const scene = view.scene;
    if (!scene || disposed) return;
    void session.player().then((me) => {
      if (disposed) return;
      refreshHudCounts(scene.trees[1], me, view);
      if (scene.model.own) rebindProfile(scene);
      redraw();
    });
  });

  const openEdit = (scene: ProfileScene) => {
    const p = scene.model.player;
    edit = {
      name: p.username,
      avatarId: p.avatarId,
      frameId: p.profileFrameId,
      tab: "avatars",
      avatars: ownedChoices(scene.gd, p, "avatars"),
      frames: ownedChoices(scene.gd, p, "frames"),
      saved: { name: p.username, avatarId: p.avatarId, frameId: p.profileFrameId },
    };
    setActive(scene.trees[2].root, true);
    void rebindEdit(scene);
  };
  const closeEdit = (scene: ProfileScene) => {
    edit = null;
    closeTextEntry();
    setActive(scene.trees[2].root, false);
    redraw();
  };

  const accept = async (scene: ProfileScene, m: EditModel) => {
    if (!editAcceptable(m)) return;
    const key = "profile edit";
    const name = m.name;
    const p = scene.model.player;
    try {
      await sendOnce(session, key, LIGHT_SCRIM_AT_ONCE, async (send) => {
        await send.call(
          "update_player_profile",
          create(UpdatePlayerProfileRequestSchema, {
            newUsername: name !== m.saved.name ? name : "",
            newAvatarId: m.avatarId !== m.saved.avatarId ? m.avatarId : 0n,
            newFrameId: m.frameId !== m.saved.frameId ? m.frameId : 0n,
            showVipBg: p.showVipProfileBg,
          }),
          UpdatePlayerProfileResponseSchema,
        );
        await session.applyPlayer({ profile: { username: name, avatarId: m.avatarId, frameId: m.frameId } });
        if (disposed) return;
        closeEdit(scene);
        rebindProfile(scene);
        // a new avatar flashes
        if (m.avatarId !== m.saved.avatarId) playParticles(scene.trees[0].root.find(PROFILE.avatarFlash));
        redraw();
      });
    } catch (e) {
      // a name the server refuses: the alert asks for another; anything else as a failure
      if (e instanceof RpcFailed && e.code === ResponseCode.USERNAME_IS_RESTRICTED) void dialog.alert(session.loc.t("PROFANITY_FILTER_NAME_REJECTION")).catch((x: unknown) => nav.log(x));
      else failed(e);
    }
  };

  const addFriend = async (scene: ProfileScene) => {
    const id = scene.model.player.id;
    const key = `friend ${id}`;
    try {
      await sendOnce(session, key, LIGHT_SCRIM_AT_ONCE, async (send) => {
        await send.call("friends_list_modify", create(FriendsListModifyRequestSchema, { action: FriendsListModifyAction.FRIENDS_LIST_ADD, id }), FriendsListModifyResponseSchema);
        if (disposed) return;
        scene.model.canAdd = false;
        rebindProfile(scene);
        refuse(nav.session.assets, view, session.loc.t("FRIEND_REQUEST_SENT_ALERT"), "default");
        redraw();
      });
    } catch (e) {
      failed(e);
    }
  };

  /** the pass's upgrade preview over the profile (a pass badge's tap), while open */
  let upgrade: UiTree | null = null;
  const closeUpgrade = (scene: ProfileScene) => {
    const i = upgrade ? scene.trees.lastIndexOf(upgrade) : -1;
    if (i >= 0) scene.trees.splice(i, 1);
    upgrade = null;
    view.invalidate();
  };
  const tapBadge = async (scene: ProfileScene, t: BadgeTap) => {
    if (!t) return;
    try {
      if (t.kind === "vipStore") {
        const gd = await session.gamedata("vipPerks");
        return nav.push((n) => storeScreen(n, { item: vipStoreItem(gd) }));
      }
      if (upgrade || !scene.season) return;
      const season = scene.season;
      const [gd, tree] = await Promise.all([session.gamedata(...PASSPORT_TABLES), session.assets.prefab(UPGRADE_VIEW)]);
      const icons = await locateIcons(session.assets, upgradeIcons(season));
      applyUpgradeBindings(tree, season, t.platinum, Number(scene.me.level), gd, icons, session.loc);
      const images = await sceneImages(session.assets, [tree]);
      if (disposed || view.scene !== scene || upgrade) return void [...images.values()].forEach((i) => i.close());
      for (const [k, v] of images) if (!scene.images.has(k)) scene.images.set(k, v);
      scene.trees.push(tree);
      upgrade = tree;
      view.invalidate();
    } catch (e) {
      failed(e);
    }
  };
  /** the upgrade preview: BUY opens the store's passholder tab, its close button or the scrim close it */
  const tapUpgrade = (scene: ProfileScene, tree: UiTree, x: number, y: number) => {
    const on = view.hitsIn(scene.trees.indexOf(tree), x, y);
    const at = (p: string) => within(tree.root.find(p), on);
    if (tree.root.find(UPGRADE.buy).active && at(UPGRADE.buy)) {
      closeUpgrade(scene);
      return void passportStoreTab(session).then((id) => nav.push((n) => storeScreen(n, { tab: id })), failed);
    }
    if (at(UPGRADE.close) || tappedOutside(on, tree.root.find(UPGRADE.scrim), tree.root.find(UPGRADE.window))) closeUpgrade(scene);
  };

  /** the toggle under the player's own badges: whether other players see them */
  const toggleBenefits = async (scene: ProfileScene) => {
    const p = scene.model.player;
    const visible = !p.areActiveBenefitsVisible;
    try {
      await sendOnce(session, "benefits visible", LIGHT_SCRIM_AT_ONCE, async (send) => {
        await send.call("set_active_benefits_are_visible", create(SetActiveBenefitsAreVisibleRequestSchema, { areActiveBenefitsVisible: visible }), SetActiveBenefitsAreVisibleResponseSchema);
        p.areActiveBenefitsVisible = visible;
        if (disposed) return;
        rebindProfile(scene);
        redraw();
      });
    } catch (e) {
      failed(e);
    }
  };

  const scrollBy = (pixels: number) => {
    if (!edit && scroll?.byPixels(pixels)) {
      view.invalidate();
      publish();
    }
  };
  view.afterDraw = (laid) => {
    scroll?.measure(laid[0]!);
    trophyScroll?.measure(laid[0]!);
  };
  view.run(() => load(session, options.id), "the profile", (e) => nav.log(e), (scene) => {
    const r = scene.trees[0].root;
    scroll = new VerticalScroll(r.find(PROFILE.viewport), r.find(PROFILE.content));
    trophyScroll = new HorizontalScroll(r.find(TROPHIES.viewport), r.find(TROPHIES.content));
    void films.show(scene.trees[0], scene.trophies.list, scene.trophies.rows, () => !disposed && view.invalidate()).catch((e: unknown) => nav.log(e));
    // the own badges' times count down
    if (scene.model.own && (scene.model.benefits?.vipEnds != null || scene.model.benefits?.pass)) benefitTimer = setInterval(() => (rebindProfile(scene), redraw()), 1000);
    redraw();
  });
  view.onPointer({
    press(x, y) {
      const scene = view.scene;
      onTrophies = !!scene && !edit && view.hitsIn(0, x, y).includes(scene.trees[0].root.find(TROPHIES.viewport));
    },
    drag: (dy, dx) => {
      if (onTrophies && trophyScroll?.byPixels(-dx)) return view.invalidate();
      scrollBy(-dy);
    },
    wheel: (dy) => scrollBy(dy),
    tap(x, y) {
      const scene = view.scene;
      if (!scene) return;
      if (dialog.tap(x, y)) return;
      const [profile, hud, popup] = scene.trees;
      if (edit) {
        const m = edit;
        const on = view.hitsIn(2, x, y);
        const at = (p: string) => on.includes(popup.root.find(p));
        if (at(EDIT.accept)) return void accept(scene, m);
        if (at(EDIT.avatarTab)) {
          m.tab = "avatars";
          return void rebindEdit(scene);
        }
        if (at(EDIT.frameTab)) {
          m.tab = "frames";
          return void rebindEdit(scene);
        }
        if (at(EDIT.input)) {
          void editText(view.el, view.canvas, view.laid[2] ?? [], popup.root.find(EDIT.input), { value: m.name, maxLength: USERNAME_MAX, filter: filterUsername }).then((text) => {
            if (text === null || disposed || edit !== m) return;
            m.name = filterUsername(text);
            void rebindEdit(scene);
          });
          return;
        }
        const pick = editChoices(popup, m).find((c) => on.includes(c.node));
        if (pick) {
          if (m.tab === "avatars") m.avatarId = pick.id;
          else m.frameId = pick.id;
          return void rebindEdit(scene);
        }
        if (tappedOutside(on, popup.root.find(EDIT.scrim), popup.root.find(EDIT.panel))) closeEdit(scene);
        return;
      }
      if (upgrade) return tapUpgrade(scene, upgrade, x, y);
      const onHud = view.hitsIn(1, x, y);
      if (onHud.includes(hud.root.find(HUD_BACK))) return nav.back();
      if (onHud.includes(hud.root.find(HUD_HOME))) return nav.home();
      const on = view.hitsIn(0, x, y);
      const at = (p: string) => on.includes(profile.root.find(p));
      if (scene.model.own && (at(PROFILE.edit) || at(PROFILE.avatarButton))) return openEdit(scene);
      if (scene.model.own && at(`${BENEFITS.local}/${BENEFITS.toggle}`)) return void toggleBenefits(scene);
      const side = scene.model.own ? BENEFITS.local : BENEFITS.remote;
      const badge = at(`${side}/${BENEFITS.vip}`) ? "vip" : at(`${side}/${BENEFITS.passport}`) ? "passport" : null;
      if (badge) return void tapBadge(scene, badgeTap(badge, scene.me, scene.season));
      if (!scene.model.own && scene.model.canAdd && at(PROFILE.addFriend)) return void addFriend(scene);
      const challenge = challengeButton(profile);
      if (challenge && scene.model.challenge !== null && on.includes(challenge)) {
        const { player } = scene.model;
        const mode = scene.model.challenge;
        nav.push((n) => kothChallengeScreen(n, player, mode));
      }
    },
  });
  return {
    el: view.el,
    dispose() {
      disposed = true;
      clearInterval(benefitTimer);
      closeTextEntry();
      stopListening();
      stopHud();
      films.dispose();
      view.dispose();
      delete window.__arcaneProfile;
    },
  };
}
