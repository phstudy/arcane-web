// A club's lobby (the social section's CLUB tab with a club, or a club tapped in the list): its name, avatar,
// description, policy, required level and members, the roster (leader first, then by role, then who joined first; the
// player's own row lit), and the buttons the player may use: FIND CLUB (the club list), JOIN / REQUEST TO JOIN / CANCEL
// without a club, the avatar opening the club's settings for its officers, INVITE FRIENDS (the friends tab), LEAVE
// CLUB (the confirm dialog says what leaving costs; its button leaves). A member tapped offers their profile and, in the
// player's own club, what the player's role allows on them (promote — a co-leader promoted takes the lead, so that is
// asked first —, demote, kick, SEND A GIFT: the store at the friend gift pack) or leaving on the player's own row. CLUB
// ADVENTURES opens the club's raids; join requests belong to another feature and say so. The roster's sort button opens the sort popup (the
// filter / sort view with its sort column alone): DEFAULT (by role) or a sort (donations, last login, collection
// score, join date, the members' club contributions), applied as it is tapped; the heading names the sort. INVITES
// (the club's officers) opens the club's join requests (club-invite-manage.ts).
import { refuse } from "./refusal";
import type { Screen, Session } from "../app";
import { followHeader } from "./header-energy";
import type { Gamedata } from "../content/gamedata";
import { ClubRole, type Club, type Player } from "../gen/serverproto_pb";
import { plainRichText } from "../ui/draw";
import { VerticalScroll } from "../ui/scroll";
import { formatTimeLeft } from "../ui/time-format";
import { setActive, type ImageRef, type UiTree } from "../ui/tree";
import { tappedOutside } from "../ui/hit";
import { create } from "@bufbuild/protobuf";
import { GetClubContributionsRequestSchema, GetClubContributionsResponseSchema, type ClubMemberContributor } from "../gen/serverproto_pb";
import { NO_SCRIM, read } from "../server-requests";
import { applyFilterSortBindings, FILTER_SORT_VIEW, filterSortTexts, optionAt, POPUP } from "./collection-bindings";
import { answerJoinRequest, answerRefusedText, applyJoinRequests, INVITE_MANAGE_VIEW, joinRequests, manageTap, manageTexts } from "./club-invite-manage";
import { ConfirmDialog } from "./confirm-dialog";
import { RpcFailed } from "../net/connection";
import { locateAvatars } from "./avatar";
import { isInteractable } from "./button-state";
import { cancelJoinRequest, changeMember, getClub, joinClub, leaveClub, updateClub, type MemberAction } from "./club-actions";
import { ClubForm } from "./club-form";
import { clubListScreen } from "./club-list";
import { clubDungeonScreen, clubDungeonUnlocked, fetchDungeonStatus } from "./club-dungeon";
import { hubDungeonButton } from "./club-dungeon-data";
import { ACTIONS, ACTIONS_VIEW, applyChoices, applyHubBindings, bindSortHeading, applyHubDungeon, hubDungeonButtonNode, AVATARS_VIEW, choiceTexts, formTexts, HUB, HUB_VIEW, hubTexts, SETTINGS_VIEW } from "./clubs-bindings";
import { clubConstants, hubButtons, joinLockedFor, leaveQuestion, memberChoices, nextLockDuration, ownedClubAvatars, rosterEntries, ROSTER_SORTS, rosterSortKey, sortRoster, type Choice, type ClubConstants, type MemberChoice, type RosterEntry } from "./clubs-data";
import type { Nav } from "./nav";
import { profileScreen } from "./profile";
import { raidSelectScreen } from "./raids";
import { loadSocialFrame, socialTabScreen, tapSocialFrame } from "./social";
import { closeTextEntry } from "./text-input";
import { fetchMissingImages } from "./view-parts";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";
import { serverNow } from "../net/server-clock";
import { openFriendGiftPack } from "./store-tab-ids";

declare global {
  interface Window {
    /** what the club lobby shows, on pages opened with ?e2e (read by the end-to-end test) */
    __arcaneClubHub?: ReturnType<typeof hubTexts> & { choices: string[] | null; settingsForm: ReturnType<typeof formTexts> | null; sort: string; sortPopup: ReturnType<typeof filterSortTexts> | null; joinRequests: ReturnType<typeof manageTexts> | null; dialog: string | null };
  }
}

const HUB_TABLES = ["constants", "inventoryItem"];
/** a rich text on the notice line (one line of page text) */
const oneLine = (text: string) => plainRichText(text).replace(/\s*\n\s*/g, " ").trim();

/** The social section's CLUB tab: the player's club's lobby, or the club list without a club. */
export function clubScreen(nav: Nav): Screen {
  // the player is fetched before any social screen shows (the home screen fetched it)
  nav.session.badges.sawFeature("CLUBS"); // newly unlocked clubs no longer badge
  const shown = nav.session.player().then((p) => (p.clubId ? clubHubScreen(nav, p.clubId) : clubListScreen(nav)));
  const el = document.createElement("div");
  el.className = "screen";
  let inner: Screen | undefined;
  let disposed = false;
  void shown.then(
    (s) => {
      if (disposed) return s.dispose();
      inner = s;
      el.replaceWith(s.el);
    },
    (e: unknown) => nav.log(e),
  );
  return {
    get el() {
      return inner?.el ?? el;
    },
    dispose() {
      disposed = true;
      inner?.dispose();
    },
  };
}

export interface ClubHubScene extends Scene {
  /** drawn in order: the tab column, the lobby, the header, the settings form, its avatar list, a member's choices,
   *  the roster's sort popup, the join requests */
  trees: [social: UiTree, hub: UiTree, hud: UiTree, form: UiTree, avatars: UiTree, actions: UiTree, sort: UiTree, requests: UiTree];
  player: Player;
  gd: Gamedata;
  k: ClubConstants;
  club: Club;
  roster: RosterEntry[];
  icons: { club?: ImageRef; avatars: Map<bigint, ImageRef> };
  form: ClubForm | null;
  /** the roster's sort (an index into ROSTER_SORTS; -1 by role) */
  sortMode: number;
  /** the members' contributions (the player's own club) */
  contributors: ClubMemberContributor[];
  /** the club dungeon's button */
  dungeon: { shown: boolean; attempts: number | null };
}

async function loadHub(session: Session, clubId: string): Promise<ClubHubScene> {
  const [frame, gd, club, hub, form, avatarsTree, actions, sortPopup, requests] = await Promise.all([
    loadSocialFrame(session, "club", "clubHub"),
    session.gamedata(...HUB_TABLES),
    getClub(session, clubId),
    session.assets.prefab(HUB_VIEW),
    session.assets.prefab(SETTINGS_VIEW),
    session.assets.prefab(AVATARS_VIEW),
    session.assets.prefab(ACTIONS_VIEW),
    session.assets.prefab(FILTER_SORT_VIEW),
    session.assets.prefab(INVITE_MANAGE_VIEW),
  ]);
  const player = frame.player;
  const owned = player.clubId === club.id ? ownedClubAvatars(player, gd) : [];
  const avatarIds = [club.settings?.avatarId ?? 0n, ...owned, ...club.roster.map((r) => r.player?.avatarId ?? 0n), ...club.invites.map((i) => i.playerAvatarId)];
  const avatars = await locateAvatars(session.assets, gd, avatarIds);
  setActive(form.root, false);
  setActive(avatarsTree.root, false);
  setActive(actions.root, false);
  setActive(sortPopup.root, false);
  setActive(requests.root, false);
  const k = clubConstants(gd);
  // the members' contributions: the sorts by contribution need them (the player's own club)
  const contributors = player.clubId === club.id ? (await read(session, "get_club_contributions", create(GetClubContributionsRequestSchema, { clubId: club.id }), GetClubContributionsResponseSchema, NO_SCRIM)).contributors : [];
  const trees: ClubHubScene["trees"] = [frame.social, hub, frame.hud, form, avatarsTree, actions, sortPopup, requests];
  // the club dungeon's button: the player's own club, the dungeon unlocked; its attempts from the dungeon's status
  const own = player.clubId === club.id;
  const unlocked = clubDungeonUnlocked(player);
  const status = own && unlocked ? await fetchDungeonStatus(session).catch(() => undefined) : undefined;
  const dungeon = hubDungeonButton(own, unlocked, status);
  const scene: ClubHubScene = { trees, images: new Map(), player, gd, k, club, roster: rosterEntries(club, player.id, contributors), icons: { club: avatars.get(club.settings?.avatarId ?? 0n), avatars }, form: null, sortMode: -1, contributors, dungeon };
  if (player.clubId === club.id && club.settings) scene.form = new ClubForm(form, avatarsTree, "settings", club.settings, k, { avatarIcons: avatars, owned, cost: null });
  scene.images = await sceneImages(session.assets, trees);
  return scene;
}

export interface ClubHubOptions {
  load?: (session: Session, clubId: string) => Promise<ClubHubScene>;
  /** the time in epoch seconds */
  now?: () => number;
}

export function clubHubScreen(nav: Nav, clubId: string, options: ClubHubOptions = {}): Screen {
  const session = nav.session;
  const load = options.load ?? loadHub;
  const now = options.now ?? serverNow;
  const view = new ViewCanvas<ClubHubScene>("club-hub", "club lobby");
  const stopHud = followHeader(nav, view);
  let scroll: VerticalScroll | undefined;
  let disposed = false;
  let choices: { member: RosterEntry; list: Choice<MemberChoice>[]; confirming: MemberChoice | null } | null = null;
  /** the leave button's question is out: a second tap leaves */
  let requested = false;

  const say = (text: string) => {
    if (text) refuse(nav.session.assets, view, text, "default");
  };
  const failed = (e: unknown) => {
    if (disposed) return;
    nav.log(e);
  };
  const publish = () => {
    const scene = view.scene;
    if (!scene || !exposeForTests()) return;
    window.__arcaneClubHub = { ...hubTexts(scene.trees[1]), choices: choices ? choiceTexts(scene.trees[5]) : null, settingsForm: scene.form?.open ? formTexts(scene.trees[3], false) : null, sort: rosterSortKey(scene.sortMode), sortPopup: scene.trees[6].root.active ? filterSortTexts(scene.trees[6]) : null, joinRequests: scene.trees[7].root.active ? manageTexts(scene.trees[7]) : null, dialog: dialog.texts()?.text ?? null };
  };
  const redraw = () => {
    view.draw();
    publish();
  };
  const own = (scene: ClubHubScene) => scene.player.clubId === scene.club.id;
  /** the OK dialog of a refused join request answer */
  const dialog = new ConfirmDialog(session.assets, session.loc, {
    get scene() {
      return view.scene;
    },
    invalidate: () => redraw(),
    hitsIn: (i, x, y) => view.hitsIn(i, x, y),
  });
  /** binds the join requests from the club now */
  const bindRequests = (scene: ClubHubScene) => applyJoinRequests(scene.trees[7], joinRequests(scene.club), scene.icons.avatars);
  const answer = async (scene: ClubHubScene, row: number, approve: boolean) => {
    const r = joinRequests(scene.club)[row];
    if (!r) return;
    try {
      if ((await answerJoinRequest(session, r, approve)) === "busy") return;
    } catch (e) {
      if (!(e instanceof RpcFailed)) return failed(e);
      void dialog.alert(answerRefusedText(e, approve, session.loc)).catch(failed);
    }
    await refresh(scene);
    if (disposed) return;
    bindRequests(scene);
    redraw();
  };
  const rebind = (scene: ClubHubScene) => {
    scene.roster = sortRoster(rosterEntries(scene.club, scene.player.id, scene.contributors), scene.sortMode);
    applyHubBindings(scene.trees[1], scene.club, scene.roster, hubButtons(scene.player, scene.club, requested), scene.k.maxRoster, session.loc, scene.icons);
    applyHubDungeon(scene.trees[1], scene.dungeon);
    bindSortHeading(scene.trees[1], scene.sortMode, session.loc);
  };
  /** the club as the server holds it now (after a change of role or members) */
  const refresh = async (scene: ClubHubScene, club?: Club | null) => {
    scene.club = club ?? (await getClub(session, clubId));
    const missing = scene.club.roster.map((r) => r.player?.avatarId ?? 0n).filter((id) => !scene.icons.avatars.has(id));
    for (const [id, ref] of await locateAvatars(session.assets, scene.gd, missing)) scene.icons.avatars.set(id, ref);
    if (disposed) return;
    rebind(scene);
    await fetchMissingImages(session.assets, scene, [scene.trees[1]]);
    if (!disposed) redraw();
  };

  const stopListening = session.onPlayerChange(() => {
    const scene = view.scene;
    if (!scene || disposed) return;
    rebind(scene); // a role the server changed (its push) changes the buttons
    redraw();
  });

  const openChoices = (scene: ClubHubScene, member: RosterEntry) => {
    const list = memberChoices(scene.player.clubRole, own(scene), member);
    if (list.length === 1) return nav.push((n) => profileScreen(n, { id: member.id }));
    choices = { member, list, confirming: null };
    setActive(scene.trees[5].root, true);
    applyChoices(scene.trees[5], list, null, session.loc);
    void fetchMissingImages(session.assets, scene, [scene.trees[5]]).then(() => !disposed && redraw());
    redraw();
  };
  const closeChoices = (scene: ClubHubScene) => {
    choices = null;
    setActive(scene.trees[5].root, false);
    redraw();
  };

  /** what leaving costs: the join lock it sets, or that the club disbands with its last member */
  const leaveQuestionText = (scene: ClubHubScene) =>
    oneLine(leaveQuestion((key, ...a) => session.loc.t(key, ...a), scene.roster.length, nextLockDuration(scene.player, scene.k, now()), (s) => formatTimeLeft(s, session.loc)));
  const leave = async () => {
    try {
      const got = await leaveClub(session);
      if (got === "busy" || disposed) return;
      nav.replace((n) => clubListScreen(n));
    } catch (e) {
      failed(e);
    }
  };
  /** the lobby's LEAVE: the confirm dialog says what leaving costs; its button leaves */
  const leaveButton = (scene: ClubHubScene) => {
    void dialog.ask({ text: leaveQuestionText(scene), button: session.loc.t("CLUB_ROSTER_LEAVE_BUTTON") }, () => void leave()).catch(failed);
  };

  const member = async (scene: ClubHubScene, action: MemberAction, m: RosterEntry) => {
    try {
      const club = await changeMember(session, action, m.id);
      if (club === "busy" || disposed) return;
      say("");
      await refresh(scene, club);
    } catch (e) {
      failed(e);
    }
  };

  const choose = (scene: ClubHubScene, act: MemberChoice) => {
    const c = choices!;
    // promoting a co-leader hands the lead over: asked first, like the choices that confirm
    const asks = act === "promote" && c.member.role === ClubRole.CO_LEADER_ROLE;
    const choice = c.list.find((x) => x.act === act)!;
    if ((choice.confirm || asks) && c.confirming !== act) {
      c.confirming = act;
      applyChoices(scene.trees[5], c.list, act, session.loc);
      if (asks) say(session.loc.t("CLUB_PROMOTE_LEADER_WARNING"));
      if (act === "leave") say(leaveQuestionText(scene));
      return redraw();
    }
    closeChoices(scene);
    if (act === "profile") return nav.push((n) => profileScreen(n, { id: c.member.id }));
    if (act === "gift") return void openFriendGiftPack(nav).catch((e: unknown) => nav.log(e));
    if (act === "leave") return void leave();
    void member(scene, act, c.member);
  };

  const join = async (scene: ClubHubScene) => {
    const lock = joinLockedFor(scene.player, scene.k, now());
    if (lock > 0) return say(session.loc.t("CLUB_JOIN_FAILED_JOINING_LOCKED", formatTimeLeft(lock, session.loc)));
    try {
      const got = await joinClub(session, scene.club);
      if (got === "busy" || disposed) return;
      if (got === "requested") requested = true;
      await refresh(scene);
    } catch (e) {
      failed(e);
    }
  };

  const saveSettings = async (scene: ClubHubScene, form: ClubForm) => {
    try {
      const got = await updateClub(session, scene.club.id, form.settings);
      if (got === "busy" || disposed) return;
      form.hide();
      scene.icons.club = scene.icons.avatars.get(form.settings.avatarId);
      await refresh(scene);
      if (!disposed) scene.form = new ClubForm(scene.trees[3], scene.trees[4], "settings", scene.club.settings!, scene.k, { avatarIcons: scene.icons.avatars, owned: ownedClubAvatars(scene.player, scene.gd), cost: null });
      redraw();
    } catch (e) {
      failed(e);
    }
  };

  const scrollBy = (pixels: number) => {
    if (!choices && !view.scene?.form?.open && scroll?.byPixels(pixels)) {
      view.invalidate();
      publish();
    }
  };
  view.afterDraw = (laid) => scroll?.measure(laid[1]!);
  view.run(() => load(session, clubId), "the club", (e) => nav.log(e), (scene) => {
    const h = scene.trees[1].root;
    scroll = new VerticalScroll(h.find(HUB.viewport), h.find(HUB.content));
    rebind(scene);
    redraw();
    void fetchMissingImages(session.assets, scene, [scene.trees[1]]).then(() => !disposed && redraw()); // the images the bindings put in
  });

  const formHost = { el: view.el, canvas: view.canvas, laid: () => view.laid[3] ?? [], redraw };

  view.onPointer({
    drag: (dy) => scrollBy(-dy),
    wheel: (dy) => scrollBy(dy),
    tap(x, y) {
      const scene = view.scene;
      if (!scene) return;
      const [social, hub, hudTree, , , actions, sortPopup, requestsPopup] = scene.trees;
      if (dialog.tap(x, y)) return;
      if (requestsPopup.root.active) {
        const t = manageTap(requestsPopup, view.hitsIn(7, x, y));
        if (t?.kind === "close") {
          setActive(requestsPopup.root, false);
          return redraw();
        }
        if (t) void answer(scene, t.row, t.kind === "approve").catch(failed);
        return;
      }
      // the sort popup: a sort applies as it is tapped; its outside or close button closes it
      if (sortPopup.root.active) {
        const on = view.hitsIn(6, x, y);
        const option = optionAt(sortPopup, on);
        if (option?.column === "sort" && option.index !== scene.sortMode) {
          scene.sortMode = option.index;
          applyFilterSortBindings(sortPopup, { filters: [], sorts: ROSTER_SORTS, filter: -1, sort: scene.sortMode }, session.loc);
          rebind(scene);
        } else if (tappedOutside(on, sortPopup.root.find(POPUP.scrim), sortPopup.root.find(POPUP.window)) || on.includes(sortPopup.root.find(POPUP.close))) setActive(sortPopup.root, false);
        return redraw();
      }
      if (choices) {
        const on = view.hitsIn(5, x, y);
        const i = actions.root.find(ACTIONS.content).children.findIndex((b) => on.includes(b));
        if (i >= 0) return choose(scene, choices.list[i]!.act);
        say("");
        return closeChoices(scene);
      }
      const form = scene.form;
      if (form?.open) {
        const got = form.tap(formHost, view.hitsIn(3, x, y), view.hitsIn(4, x, y));
        if (got === "cancel") {
          form.hide();
          redraw();
        } else if (got === "submit") void saveSettings(scene, form);
        return;
      }
      if (tapSocialFrame(nav, { social, hud: hudTree, player: scene.player }, "club", view.hitsIn(0, x, y), view.hitsIn(2, x, y))) return;
      const on = view.hitsIn(1, x, y);
      const h = hub.root;
      const at = (p: string) => on.includes(h.find(p)) && h.find(p).active;
      if (at(HUB.leave)) return leaveButton(scene);
      if (at(HUB.find)) return nav.push((n) => clubListScreen(n));
      if (at(HUB.join) || at(HUB.request)) return void join(scene);
      if (at(HUB.cancel)) {
        void cancelJoinRequest(session, scene.club.id)
          .then((got) => {
            if (got === "busy") return;
            requested = false;
            return refresh(scene);
          })
          .catch(failed);
        return;
      }
      if (at(HUB.settings) && isInteractable(h.find(HUB.settings)) && form) {
        form.show();
        void fetchMissingImages(session.assets, scene, [scene.trees[3], scene.trees[4]]).then(() => !disposed && redraw());
        return redraw();
      }
      if (at(HUB.invites)) {
        bindRequests(scene);
        setActive(requestsPopup.root, true);
        void fetchMissingImages(session.assets, scene, [requestsPopup]).then(() => !disposed && redraw());
        return redraw();
      }
      if (at(HUB.inviteFriends)) {
        const friends = socialTabScreen("friends");
        if (friends) nav.replace(friends);
        return;
      }
      if (at(HUB.battles)) return nav.push((n) => raidSelectScreen(n));
      const dungeonButton = hubDungeonButtonNode(scene.trees[1]);
      if (dungeonButton && on.includes(dungeonButton)) return nav.push(clubDungeonScreen);
      if (at(HUB.sort)) {
        setActive(scene.trees[6].root, true);
        applyFilterSortBindings(scene.trees[6], { filters: [], sorts: ROSTER_SORTS, filter: -1, sort: scene.sortMode }, session.loc);
        void fetchMissingImages(session.assets, scene, [scene.trees[6]]).then(() => !disposed && redraw());
        return redraw();
      }
      const rows = h.find(HUB.content).children;
      const i = rows.findIndex((r) => on.includes(r));
      const m = scene.roster[i];
      if (m) openChoices(scene, m);
    },
  });

  return {
    el: view.el,
    dispose() {
      disposed = true;
      closeTextEntry();
      stopListening();
      stopHud();
      view.dispose();
      delete window.__arcaneClubHub;
    },
  };
}
