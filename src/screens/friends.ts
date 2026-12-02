// The friends screen: the social section's tab column (FRIENDS selected; another tab opens its own screen: social.ts),
// the friend list with its FRIENDS / INVITES tabs, and the friend coins in the header, drawn on one canvas (bound by
// friends-bindings.ts). The list comes from the server when the screen opens. CLAIM and GIFT on a friend, CLAIM ALL and
// GIFT ALL claim or send the daily free gifts (one request however often tapped; claimed coins reach the player and the
// header); ACCEPT / REJECT / CANCEL answer invites; a tap on a row opens its options (PROFILE, REMOVE: a second tap
// confirms). The search field finds players by name or id (ADD sends a request); INVITE FRIENDS copies this player's
// invite link. Opened as the friendly brawl list (the column's SocialPvp tab) it lists the friends from
// social_pvp_challenges with FRIENDS / BRAWLS INVITES (the friends with a challenge open): CHALLENGE (pressable while
// the friend takes challenges) or the open challenge's buttons on each friend instead of the gifts; no gift buttons, no
// invite link. The row's gift pack button opens the friend gift pack's details for that friend
// (friend-gift-details.ts).
import { headerEnergyTaps } from "./header-energy";
import { refuse } from "./refusal";
import { ConfirmDialog } from "./confirm-dialog";
import { RpcFailed } from "../net/connection";
import { brawlLobbyScreen, challengeOf, modifyChallenge } from "./social-pvp";
import { create } from "@bufbuild/protobuf";
import type { Screen, Session } from "../app";
import {
  ResetMissedSocialPvpInvitesRequestSchema,
  ResetMissedSocialPvpInvitesResponseSchema,
  FindPlayersRequestSchema,
  FindPlayersResponseSchema,
  FriendsListInviteURLRequestSchema,
  FriendsListInviteURLResponseSchema,
  FriendsListModifyAction,
  FriendsListModifyRequestSchema,
  FriendsListModifyResponseSchema,
  FriendsListRequestSchema,
  FriendsListResponseSchema,
  FriendStatus,
  ResponseCode,
  SocialChallengesListRequestSchema,
  SocialChallengesListResponseSchema,
  SocialGrantItemAction,
  SocialGrantItemRequestSchema,
  SocialGrantItemResponseSchema,
  SocialPvpInviteActions,
  type SocialGrantItemResponse,
  type FindPlayerProfile,
  type Player,
} from "../gen/serverproto_pb";
import { formatTimeLeft } from "../ui/time-format";
import { VerticalScroll } from "../ui/scroll";
import { setActive, setText, textOf, type ImageRef, type UiNode, type UiTree } from "../ui/tree";
import { locateAvatars } from "./avatar";
import { openFriendGiftDetails } from "./friend-gift-details";
import { isInteractable } from "./button-state";
import {
  applyFriendsBindings,
  applySearchBindings,
  applySearchText,
  applySocialTabBindings,
  FRIENDS,
  FRIENDS_VIEW,
  friendsTexts,
  refreshGiftTimer,
  ROW,
  SOCIAL_TAB,
  SOCIAL_VIEW,
  socialTabs,
  FOUND,
  type FriendsModel,
  type SocialTab,
} from "./friends-bindings";
import { applyGiftAnswers, brawlRows, friendRows, rowsOf, type FriendRow, type FriendsTab, type GiftWay } from "./friends-data";
import { applyHudBindings, HUD_BACK, HUD_HOME, HUD_VIEW, refreshHudCounts } from "./home-bindings";
import { hudFor } from "./hud-config";
import { keepingContent, type Nav } from "./nav";
import { profileScreen } from "./profile";
import { socialTabScreen } from "./social";
import { claimOnce } from "./reward-claims";
import { editText, closeTextEntry } from "./text-input";
import { fetchMissingImages } from "./view-parts";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";
import { LIGHT_SCRIM, LIGHT_SCRIM_AT_ONCE, NO_SCRIM, read, sendOnce } from "../server-requests";
import type { Tween } from "../motion/tween";
import { serverNow } from "../net/server-clock";

declare global {
  interface Window {
    /** what the friends screen shows, on pages opened with ?e2e (read by the end-to-end test) */
    __arcaneFriends?: ReturnType<typeof friendsTexts> & { tab: FriendsTab; options: string[] | null; coins: string; dialog: string | null };
  }
}

export const FRIENDS_TABLES = ["inventoryItem", "constants"];
export const ACTION_POPUP_VIEW = "ui_view_genericactionpopupview";
const AP = "Pop Up Canvas/Popup";
export const ACTIONS = {
  close: "Pop Up Canvas/Close Handler",
  arrow: `${AP}/Arrow Safe Zone`,
  standard: `${AP}/Content/StandardButton`,
  action: `${AP}/Content/ActionButton`,
  negative: `${AP}/Content/NegativeButton`,
} as const;

export interface FriendsScene extends Scene {
  /** drawn in order: the tab column, the friend list, the header, the options popup (hidden while closed) */
  trees: [social: UiTree, friends: UiTree, hud: UiTree, actions: UiTree];
  model: FriendsModel;
  player: Player;
  avatars: Map<bigint, ImageRef>;
}

export interface FriendsOptions {
  load?: (session: Session, brawls: boolean) => Promise<FriendsScene>;
  /** the friendly brawl list (the social column's SocialPvp tab) */
  brawls?: boolean;
  /** the time in epoch seconds */
  now?: () => number;
  /** the screen a friend's PROFILE opens */
  profile?: (id: string) => (nav: Nav) => Screen;
  /** puts the invite link where the player can paste it */
  copy?: (text: string) => Promise<void>;
  tickMs?: number;
  /** a friend's invite link followed (a deep link): that friend is added by its token as the list opens */
  inviteLink?: { friendId: string; token: string };
}

/** the OK dialog's text for an invite link the server refused, by its response code (FRIEND_INVITE_ACCEPT_FAILURE: any other) */
export function inviteLinkFailureKey(code: number): string {
  switch (code) {
    case ResponseCode.REQUESTED_FRIEND_HAS_FULL_FRIEND_LIST:
      return "FRIENDS_LIST_FULL_ALERT";
    case ResponseCode.REQUESTED_FRIEND_SELF:
      return "FRIEND_ACCEPT_SELF_FAILURE";
    case ResponseCode.REQUESTED_FRIEND_HAS_PENDING_INVITE:
      return "FRIEND_ACCEPT_TOKEN_WITH_INVITE_FAILURE";
    case ResponseCode.REQUESTED_FRIENDSHIP_EXIST:
      return "FRIEND_EXISTS_FAILURE";
    case ResponseCode.PLAYER_HAS_FULL_FRIEND_LIST:
      return "FRIEND_LIST_FULL_ALERT";
    default:
      return "FRIEND_INVITE_ACCEPT_FAILURE";
  }
}

/**
 * Adds the friend of an invite link (friends_list_modify by token) before the list is read; resolves to the refusal's
 * text for the OK dialog, or null when the friend was added.
 */
export async function acceptInviteLink(session: Session, link: { friendId: string; token: string }): Promise<string | null> {
  try {
    await sendOnce(session, MODIFY_KEY(link.friendId), NO_SCRIM, (send) =>
      send.call("friends_list_modify", create(FriendsListModifyRequestSchema, { action: FriendsListModifyAction.FRIENDS_LIST_ADD_BY_TOKEN, id: link.friendId, token: link.token }), FriendsListModifyResponseSchema),
    );
    return null;
  } catch (e) {
    if (e instanceof RpcFailed) return session.loc.t(inviteLinkFailureKey(e.code));
    throw e;
  }
}


/** the list's friends: the friend list (with its gift day), or the friendly brawl list */
async function fetchRows(session: Session, brawls: boolean): Promise<{ rows: FriendRow[]; giftDayEnds: number; giftCount: number }> {
  if (brawls) return { rows: brawlRows((await read(session, "social_pvp_challenges", create(SocialChallengesListRequestSchema, {}), SocialChallengesListResponseSchema, LIGHT_SCRIM)).friends), giftDayEnds: 0, giftCount: 0 };
  const res = await read(session, "friends_list", create(FriendsListRequestSchema, {}), FriendsListResponseSchema, LIGHT_SCRIM);
  return { rows: friendRows(res.friends), giftDayEnds: Number(res.nextRefreshTimeStamp), giftCount: res.socialFreeGiftCount };
}

async function loadForSession(session: Session, brawls: boolean): Promise<FriendsScene> {
  const [gd, player, res, social, friends, hud, actions] = await Promise.all([
    session.gamedata(...FRIENDS_TABLES),
    session.player(),
    fetchRows(session, brawls),
    session.assets.prefab(SOCIAL_VIEW),
    session.assets.prefab(FRIENDS_VIEW),
    session.assets.prefab(HUD_VIEW),
    session.assets.prefab(ACTION_POPUP_VIEW),
  ]);
  const constants = gd.single("constants");
  const rows = res.rows;
  // the brawl list shows the default header (gold, gems), the friend list its friend coins
  const [avatars, header] = await Promise.all([locateAvatars(session.assets, gd, rows.map((r) => r.avatarId)), hudFor(session.assets, gd, player, !brawls ? "friends" : "social")]);
  const model: FriendsModel = {
    rows,
    tab: "friends",
    capacity: Number(constants.friendListSize ?? 50),
    giftDayEnds: res.giftDayEnds,
    giftCount: res.giftCount,
    brawls,
  };
  if (!brawls) session.badges.set("friends", rows); // the invites badges count the requests waiting
  applySocialTabBindings(social, player, brawls ? "socialPvp" : "friends");
  applyFriendsBindings(friends, model, serverNow(), session.loc, avatars);
  applySearchBindings(friends, null, { prev: false, next: false }, session.loc, avatars);
  applySearchText(friends, "");
  applyHudBindings(hud, player, header);
  setActive(actions.root, false);
  const trees: FriendsScene["trees"] = [social, friends, hud, actions];
  return { trees, images: await sceneImages(session.assets, trees), model, player, avatars };
}

const MODIFY_KEY = (id: string) => `friend ${id}`;

export function friendsScreen(nav: Nav, options: FriendsOptions = {}): Screen {
  const session = nav.session;
  const load = options.load ?? loadForSession;
  const brawls = options.brawls ?? false;
  /** the social column's tab this screen is */
  const ownTab: SocialTab = brawls ? "socialPvp" : "friends";
  const now = options.now ?? serverNow;
  const copy = options.copy ?? ((t: string) => navigator.clipboard.writeText(t));
  const view = new ViewCanvas<FriendsScene>("friends", "friends");
  // its header's friend coins go where the header sends them (their details)
  const stopHeaderTaps = headerEnergyTaps(nav, view);
  let scroll: VerticalScroll | undefined;
  let disposed = false;
  /** the row whose options are open, and whether REMOVE waits for its confirming tap */
  let options_: { row: FriendRow; confirming: boolean } | null = null;
  let search = { text: "", offset: 0n, pages: [] as bigint[], next: false, found: null as FindPlayerProfile[] | null };

  const publish = () => {
    const scene = view.scene;
    if (!scene || !exposeForTests()) return;
    const hudItem = scene.trees[2].root.find("Overlay Canvas/Grid Container").children[0];
    window.__arcaneFriends = {
      ...friendsTexts(scene.trees[1]),
      tab: scene.model.tab,
      options: options_ ? optionLabels(scene) : null,
      coins: hudItem ? textOf(hudItem.find("Label")) : "",
      dialog: dialog.texts()?.text ?? null,
    };
  };
  const optionLabels = (scene: FriendsScene) =>
    (["standard", "action", "negative"] as const).filter((b) => scene.trees[3].root.find(ACTIONS[b]).active).map((b) => b);
  const redraw = () => {
    view.draw();
    publish();
  };
  const rebind = (scene: FriendsScene) => {
    applyFriendsBindings(scene.trees[1], scene.model, now(), session.loc, scene.avatars);
    if (!brawls) session.badges.set("friends", scene.model.rows);
    applySocialTabBindings(scene.trees[0], scene.player, ownTab);
    refreshHudCounts(scene.trees[2], scene.player, counting);
  };
  const say = (text: string) => {
    if (text) refuse(nav.session.assets, view, text, "default");
  };
  const failed = (e: unknown) => {
    if (disposed) return;
    nav.log(e);
  };

  /** the header's counts count on the view, which publishes once a count ends (the test hook reads the label) */
  const counting = { play: (t: Tween) => view.play(t.onCompleted(() => publish())) };
  /** the header follows the player (claimed coins) */
  const stopListening = session.onPlayerChange(() => {
    const scene = view.scene;
    if (!scene || disposed) return;
    refreshHudCounts(scene.trees[2], scene.player, counting);
    redraw();
  });

  const gift = async (scene: FriendsScene, way: GiftWay, friend: FriendRow | null) => {
    const action =
      way === "send" ? (friend ? SocialGrantItemAction.SEND : SocialGrantItemAction.SEND_ALL) : friend ? SocialGrantItemAction.RECEIVE : SocialGrantItemAction.RECEIVE_ALL;
    let answers: SocialGrantItemResponse | undefined;
    try {
      const got = await claimOnce(
        session,
        `friend gift ${way} ${friend?.id ?? "all"}`,
        LIGHT_SCRIM_AT_ONCE,
        async (send) => (answers = await send.call("social_grant_item", create(SocialGrantItemRequestSchema, { action, friendId: friend?.id ?? "" }), SocialGrantItemResponseSchema)),
      );
      if (got === "busy" || !answers || disposed) return;
    } catch (e) {
      return failed(e);
    }
    const said = applyGiftAnswers(scene.model.rows, way, answers.status);
    if (said === "sent") say(session.loc.t("GIFT_SENT"));
    else if (said === "maxed") say(session.loc.t("GIFT_SOCIAL_MAXED"));
    else if (said === "failed") say(session.loc.t("RPC_ERROR_BAD_REQUEST"));
    else say("");
    rebind(scene);
    redraw();
  };

  const modify = async (scene: FriendsScene, row: FriendRow, action: FriendsListModifyAction) => {
    const key = MODIFY_KEY(row.id);
    try {
      await sendOnce(session, key, LIGHT_SCRIM_AT_ONCE, async (send) => {
        await send.call("friends_list_modify", create(FriendsListModifyRequestSchema, { action, id: row.id }), FriendsListModifyResponseSchema);
        if (disposed) return;
        if (action === FriendsListModifyAction.FRIENDS_LIST_ACCEPT_FRIEND_REQUEST) {
          row.status = FriendStatus.FRIEND;
          say(session.loc.t("FRIEND_ACCEPTED_ALERT", row.name));
        } else scene.model.rows = scene.model.rows.filter((r) => r !== row);
        scene.model.rows.sort((a, b) => (a.status !== b.status ? b.status - a.status : a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
        rebind(scene);
        redraw();
      });
    } catch (e) {
      failed(e);
    }
  };

  const refetch = async (scene: FriendsScene) => {
    const res = await fetchRows(session, brawls);
    if (disposed) return;
    scene.model.rows = res.rows;
    scene.model.giftDayEnds = res.giftDayEnds;
    const gd = await session.gamedata(...FRIENDS_TABLES);
    const missing = scene.model.rows.map((r) => r.avatarId).filter((id) => !scene.avatars.has(id));
    for (const [id, ref] of await locateAvatars(session.assets, gd, missing)) scene.avatars.set(id, ref);
    rebind(scene);
    await fetchMissingImages(session.assets, scene, [scene.trees[1]]);
    if (!disposed) redraw();
  };

  const runSearch = async (scene: FriendsScene, offset: bigint) => {
    const key = "friend search";
    const loading = scene.trees[1].root.find(FRIENDS.searchLoading);
    try {
      // one search at a time: the next page waits for this one
      const got = await sendOnce(session, key, LIGHT_SCRIM_AT_ONCE, async () => {
        setActive(loading, true);
        redraw();
        try {
          const res = await read(session, "find_player", create(FindPlayersRequestSchema, { searchQuery: search.text, offset }), FindPlayersResponseSchema, NO_SCRIM);
          if (disposed) return;
          search = { ...search, offset, next: res.hasNextPage, found: res.players };
          const gd = await session.gamedata(...FRIENDS_TABLES);
          const missing = res.players.flatMap((p) => (p.profile ? [p.profile.avatarId] : [])).filter((id) => !scene.avatars.has(id));
          for (const [id, ref] of await locateAvatars(session.assets, gd, missing)) scene.avatars.set(id, ref);
          applySearchBindings(scene.trees[1], res.players, { prev: search.pages.length > 0, next: res.hasNextPage }, session.loc, scene.avatars);
          await fetchMissingImages(session.assets, scene, [scene.trees[1]]);
        } finally {
          setActive(loading, false);
        }
      });
      if (got === "busy") return;
    } catch (e) {
      failed(e);
    }
    if (!disposed) redraw();
  };

  const addFriend = async (scene: FriendsScene, found: FindPlayerProfile) => {
    const id = found.profile?.id;
    if (!id) return;
    const key = MODIFY_KEY(id);
    try {
      await sendOnce(session, key, LIGHT_SCRIM_AT_ONCE, async (send) => {
        await send.call("friends_list_modify", create(FriendsListModifyRequestSchema, { action: FriendsListModifyAction.FRIENDS_LIST_ADD, id }), FriendsListModifyResponseSchema);
        if (disposed) return;
        found.status = FriendStatus.PENDING_FRIEND_ACCEPT;
        applySearchBindings(scene.trees[1], search.found, { prev: search.pages.length > 0, next: search.next }, session.loc, scene.avatars);
        say(session.loc.t("FRIEND_REQUEST_SENT_ALERT"));
        await refetch(scene);
      });
    } catch (e) {
      failed(e);
    }
  };

  const openOptions = (scene: FriendsScene, row: FriendRow) => {
    const actions = scene.trees[3];
    const root = actions.root;
    options_ = { row, confirming: false };
    setActive(root, true);
    setActive(root.find(ACTIONS.arrow), false);
    setActive(root.find(ACTIONS.standard), false); // club invites belong to the club section
    const profile = root.find(ACTIONS.action);
    setActive(profile, true);
    setText(profile.find("Text"), session.loc.t("FRIEND_PLAYER_PROFILE_BUTTON"));
    setActive(profile.find("Confirm text"), false);
    const remove = root.find(ACTIONS.negative);
    setActive(remove, row.status === FriendStatus.FRIEND);
    setText(remove.find("Text"), session.loc.t("FRIEND_DELETE"));
    setActive(remove.find("Text"), true);
    setActive(remove.find("Confirm text"), false);
    void fetchMissingImages(session.assets, scene, [actions]).then(() => !disposed && redraw());
    redraw();
  };
  const closeOptions = (scene: FriendsScene) => {
    options_ = null;
    setActive(scene.trees[3].root, false);
    redraw();
  };

  const showTab = (scene: FriendsScene, tab: FriendsTab) => {
    scene.model.tab = tab;
    scroll?.to(0);
    rebind(scene);
    redraw();
  };

  const scrollBy = (pixels: number) => {
    if (!options_ && scroll?.byPixels(pixels)) {
      view.invalidate();
      publish();
    }
  };

  let timer = 0;
  view.afterDraw = (laid) => scroll?.measure(laid[1]!);
  /** an invite link's refusal, said in the OK dialog once the list shows */
  let linkRefused: string | null = null;
  const loadList = async () => {
    if (options.inviteLink) linkRefused = await acceptInviteLink(session, options.inviteLink);
    return load(session, brawls);
  };
  /** the OK dialog (an invite link refused) */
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
  /**
   * Back: the friendly brawl list first tells the server the missed challenges it showed were seen (the friends with
   * missed challenges, at once under the light scrim); their badges go. A failure is logged and the list is left anyway.
   */
  const back = (scene: FriendsScene) => {
    const seen = brawls ? scene.model.rows.filter((r) => r.invitesMissed > 0) : [];
    if (!seen.length) return nav.back();
    void sendOnce(session, "missed brawl invites", LIGHT_SCRIM_AT_ONCE, async (send) => {
      await send.call("reset_missed_social_pvp_invites", create(ResetMissedSocialPvpInvitesRequestSchema, { playerIds: seen.map((r) => r.id) }), ResetMissedSocialPvpInvitesResponseSchema);
      for (const r of seen) r.invitesMissed = 0;
      session.badges.set("friends", scene.model.rows);
    })
      .catch((e: unknown) => nav.log(e))
      .finally(() => {
        if (!disposed) nav.back();
      });
  };
  view.run(loadList, brawls ? "the friendly brawl list" : "the friends", (e) => nav.log(e), (scene) => {
    if (linkRefused) void dialog.alert(linkRefused).catch((e: unknown) => nav.log(e));
    const f = scene.trees[1].root;
    scroll = new VerticalScroll(f.find(FRIENDS.viewport), f.find(FRIENDS.content));
    timer = window.setInterval(() => {
      if (!view.scene || disposed) return;
      refreshGiftTimer(view.scene.trees[1], view.scene.model, now(), session.loc);
      view.invalidate();
    }, options.tickMs ?? 1000);
    redraw();
  });

  /** a friendly brawl button: invite, accept or resume opens the challenge's lobby; cancel and reject list again */
  const brawl = async (_scene: FriendsScene, row: FriendRow, action: SocialPvpInviteActions) => {
    try {
      const res = await modifyChallenge(session, action, row.id, action === SocialPvpInviteActions.CHALLENGE_INVITE ? "" : row.challengeId);
      if (res === "busy" || disposed) return;
      if (action === SocialPvpInviteActions.CHALLENGE_CANCELED || action === SocialPvpInviteActions.CHALLENGE_REJECTED) return void nav.replace((n) => friendsScreen(n, { ...options, brawls: true }));
      nav.push(keepingContent((n) => brawlLobbyScreen(n, challengeOf(res, row.profile))));
    } catch (e) {
      nav.log(e);
    }
  };

  const tapRow = (scene: FriendsScene, on: UiNode[], rowNode: UiNode, row: FriendRow) => {
    const at = (p: string) => on.includes(rowNode.find(p)) && rowNode.find(p).active;
    if (brawls && at(ROW.challenge)) {
      // a friend who takes no challenges now: the original says so
      if (!isInteractable(rowNode.find(ROW.challenge))) return say(session.loc.t("SOCIAL_PVP_UNAVAILABLE_FOR_BATTLE"));
      return void brawl(scene, row, SocialPvpInviteActions.CHALLENGE_INVITE);
    }
    if (brawls && at(ROW.challengeAccept)) return void brawl(scene, row, SocialPvpInviteActions.CHALLENGE_ACCEPTED);
    if (brawls && at(ROW.challengeResume)) return void brawl(scene, row, SocialPvpInviteActions.CHALLENGE_RESUME);
    if (brawls && at(ROW.challengeCancel)) return void brawl(scene, row, SocialPvpInviteActions.CHALLENGE_CANCELED);
    if (brawls && at(ROW.challengeReject)) return void brawl(scene, row, SocialPvpInviteActions.CHALLENGE_REJECTED);
    if (at(ROW.claim)) {
      if (isInteractable(rowNode.find(ROW.claim))) void gift(scene, "claim", row);
    } else if (at(ROW.gift)) {
      if (isInteractable(rowNode.find(ROW.gift))) void gift(scene, "send", row);
    } else if (at(ROW.accept)) void modify(scene, row, FriendsListModifyAction.FRIENDS_LIST_ACCEPT_FRIEND_REQUEST);
    else if (at(ROW.reject)) void modify(scene, row, FriendsListModifyAction.FRIENDS_LIST_REJECT_FRIEND_REQUEST);
    else if (at(ROW.cancel)) void modify(scene, row, FriendsListModifyAction.FRIENDS_LIST_CANCEL_FRIEND_REQUEST);
    else if (at(ROW.giftPack)) void openFriendGiftDetails(nav, row).catch((e: unknown) => nav.log(e));
    else openOptions(scene, row);
  };

  view.onPointer({
    drag: (dy) => scrollBy(-dy),
    wheel: (dy) => scrollBy(dy),
    tap(x, y) {
      const scene = view.scene;
      if (!scene) return;
      if (dialog.tap(x, y)) return;
      const [social, friends, hud, actions] = scene.trees;
      if (options_) {
        const on = view.hitsIn(3, x, y);
        const opt = options_;
        if (on.includes(actions.root.find(ACTIONS.action))) {
          closeOptions(scene);
          const make = options.profile ?? ((id: string) => (n: Nav) => profileScreen(n, { id }));
          nav.push(make(opt.row.id));
        } else if (on.includes(actions.root.find(ACTIONS.negative))) {
          if (!opt.confirming) {
            opt.confirming = true;
            const remove = actions.root.find(ACTIONS.negative);
            setActive(remove.find("Text"), false);
            setActive(remove.find("Confirm text"), true);
            redraw();
          } else {
            closeOptions(scene);
            void modify(scene, opt.row, FriendsListModifyAction.FRIENDS_LIST_DELETE);
          }
        } else closeOptions(scene);
        return;
      }
      const onHud = view.hitsIn(2, x, y);
      if (onHud.includes(hud.root.find(HUD_BACK))) return back(scene);
      if (onHud.includes(hud.root.find(HUD_HOME))) return nav.home();
      const onTabs = view.hitsIn(0, x, y);
      for (const t of socialTabs(scene.player)) {
        if (t === ownTab || !onTabs.includes(social.root.find(SOCIAL_TAB[t as SocialTab].tab))) continue;
        const make = socialTabScreen(t);
        return make ? nav.replace(make) : nav.log(new Error("That part of the social section is not in this client yet."));
      }
      const on = view.hitsIn(1, x, y);
      const f = friends.root;
      const at = (p: string) => on.includes(f.find(p));
      if (at(FRIENDS.friendsTab)) return showTab(scene, "friends");
      if (brawls && at(FRIENDS.socialPvpTab)) return showTab(scene, "challenges");
      if (!brawls && at(FRIENDS.invitesTab)) return showTab(scene, scene.model.tab === "friends" ? "received" : scene.model.tab);
      if (!brawls && scene.model.tab !== "friends" && at(FRIENDS.receivedTab)) return showTab(scene, "received");
      if (!brawls && scene.model.tab !== "friends" && at(FRIENDS.sentTab)) return showTab(scene, "sent");
      if (!brawls && scene.model.tab === "friends" && at(FRIENDS.claimAll)) {
        if (!isInteractable(f.find(FRIENDS.claimAll))) return refuse(session.assets, view, session.loc.t("GIFT_SOCIAL_NOT_AVAILABLE"), "default");
        return void gift(scene, "claim", null);
      }
      if (!brawls && scene.model.tab === "friends" && at(FRIENDS.giftAll)) {
        if (!isInteractable(f.find(FRIENDS.giftAll))) return refuse(session.assets, view, session.loc.t("STORE_ALERT_PURCHASE_LIMITED_ON_COOLDOWN", formatTimeLeft(scene.model.giftDayEnds - now(), session.loc)), "default");
        return void gift(scene, "send", null);
      }
      if (!brawls && at(FRIENDS.invite)) {
        void read(session, "friends_list_invite_url", create(FriendsListInviteURLRequestSchema, {}), FriendsListInviteURLResponseSchema, LIGHT_SCRIM_AT_ONCE)
          .then((res) => copy(res.url).then(() => say(`Invite link copied: ${res.url}`)))
          .catch(failed);
        return;
      }
      if (at(FRIENDS.input)) {
        void editText(view.el, view.canvas, view.laid[1] ?? [], f.find(FRIENDS.input), { value: search.text, placeholder: textOf(f.find(FRIENDS.inputPlaceholder)) }).then((text) => {
          if (text === null || disposed) return;
          search = { text: text.trim(), offset: 0n, pages: [], next: false, found: null };
          applySearchText(friends, search.text);
          if (search.text) void runSearch(scene, 0n);
          else {
            applySearchBindings(friends, null, { prev: false, next: false }, session.loc, scene.avatars);
            redraw();
          }
        });
        return;
      }
      if (at(FRIENDS.next) && search.next && search.found) {
        search.pages.push(search.offset);
        return void runSearch(scene, search.offset + BigInt(search.found.length));
      }
      if (at(FRIENDS.prev) && search.pages.length) return void runSearch(scene, search.pages.pop()!);
      const results = f.find(FRIENDS.searchContent).children;
      const ri = results.findIndex((r) => on.includes(r));
      if (ri >= 0 && search.found?.[ri]) {
        if (on.includes(results[ri]!.find(FOUND.add)) && results[ri]!.find(FOUND.add).active) void addFriend(scene, search.found[ri]);
        return;
      }
      const shown = rowsOf(scene.model.rows, scene.model.tab);
      const rows = f.find(FRIENDS.content).children;
      const i = rows.findIndex((r) => on.includes(r));
      if (i >= 0 && shown[i]) tapRow(scene, on, rows[i]!, shown[i]);
    },
  });

  return {
    el: view.el,
    dispose() {
      disposed = true;
      clearInterval(timer);
      closeTextEntry();
      stopListening();
      stopHeaderTaps();
      view.dispose();
      delete window.__arcaneFriends;
    },
  };
}
