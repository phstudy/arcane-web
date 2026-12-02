// The social section's CHAT tab (club-chat-bindings.ts): the player's channels (GLOBAL, BRAWLS INVITES while Friendly
// Brawls are unlocked, the club's channel and its system channel), the selected channel's messages as the session holds
// them (the club's history the player fetch brought, refreshed when the player's club changed, and the server's chat
// pushes, which arrive while the screen shows and scroll it to the newest), and the message field: Enter sends the
// text to the selected channel (send_message; the server echoes it back as a push). The emote toggle opens the
// player's emotes; one tapped is sent as an emote message. SEND BRAWLS INVITE posts an open Friendly Brawls challenge
// (to the club's channel, or the global and the brawls invites channels); another player's post's CHALLENGE invites
// them through the post and opens the friendly brawl lobby (a refusal is said in the OK dialog). MANAGE opens the blocked players (UNBLOCK); a tap on another
// player's avatar offers their profile, adding them as a friend, blocking (their messages go) and reporting them, and
// a club invite. The chat opens on the channel asked for (the chat preview's), else the one shown last.
import { refuse } from "./refusal";
import { create } from "@bufbuild/protobuf";
import { followHeader } from "./header-energy";
import type { Screen, Session } from "../app";
import type { Gamedata } from "../content/gamedata";
import {
  BlockChatUserRequestSchema,
  BlockChatUserResponseSchema,
  type ChatChannelType,
  ChatMessageResponseSchema,
  ChatMessageSchema,
  ChatMessageType,
  ChatReportRequestSchema,
  ChatReportResponseSchema,
  ChatSystemMessageType,
  ClubInviteRequestSchema,
  ClubInviteResponseSchema,
  FriendsListModifyAction,
  FriendsListModifyRequestSchema,
  FriendsListModifyResponseSchema,
  FriendsListRequestSchema,
  FriendsListResponseSchema,
  FriendStatus,
  GetBlockedChatUsersRequestSchema,
  GetBlockedChatUsersResponseSchema,
  SocialPvpOpenChallengeRequestSchema,
  SocialPvpOpenChallengeResponseSchema,
  UnblockChatUserRequestSchema,
  UnblockChatUserResponseSchema,
  type ChatMessage,
  type Player,
  type PlayerProfileSimple,
} from "../gen/serverproto_pb";
import { tappedOutside, within } from "../ui/hit";
import { UpwardScroll } from "../ui/scroll";
import type { ImageRef, UiTree } from "../ui/tree";
import { locateAvatars } from "./avatar";
import { brawlsKillSwitch, chatChannels, emoteMessage, emoteOf, inviteChannels, locateEmotes, openingChannel, ownedEmotes, playerChoices, type ListedChannel, type PlayerAct } from "./chat-data";
import { applyBlockedBindings, BLOCKED, blockedTexts, CHAT_SETTINGS_VIEW, SETTINGS } from "./chat-settings-bindings";
import { applyChatBindings, CHAT, CHAT_VIEW, chatTexts, MESSAGE } from "./club-chat-bindings";
import { ACTIONS, ACTIONS_VIEW, applyChoices, choiceTexts } from "./clubs-bindings";
import { friendlyBrawlsUnlocked, type Choice } from "./clubs-data";
import { AlertTextLayer } from "./alert-text";
import { ConfirmDialog } from "./confirm-dialog";
import { challengeFromChat } from "./social-pvp";
import type { Nav } from "./nav";
import { profileScreen } from "./profile";
import { loadSocialFrame, tapSocialFrame } from "./social";
import { closeTextEntry, editText } from "./text-input";
import { fetchMissingImages } from "./view-parts";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";
import { LIGHT_SCRIM, LIGHT_SCRIM_AT_ONCE, NO_SCRIM, read, sendEach, sendOnce } from "../server-requests";
import { DeepLink, followDeepLink } from "./deep-link";

declare global {
  interface Window {
    /** what the chat shows, on pages opened with ?e2e (read by the end-to-end test) */
    __arcaneClubChat?: ReturnType<typeof chatTexts> & { selected: string; blocked: ReturnType<typeof blockedTexts> | null; menu: string[] | null; alert: string | null; dialog: string | null };
  }
}

export interface ClubChatScene extends Scene {
  /** the tab column, the chat, the header; then the open popup (MANAGE or a player's choices) */
  trees: UiTree[];
  player: Player;
  gd: Gamedata;
  channels: ListedChannel[];
  avatars: Map<bigint, ImageRef>;
  /** emote pictures by emote item id */
  emotes: Map<bigint, ImageRef>;
  /** the player's emotes (the keyboard), item ids */
  owned: bigint[];
}

export interface ClubChatOptions {
  load?: (session: Session) => Promise<ClubChatScene>;
  timeZone?: string;
  /** the channel type the chat opens on (the chat preview's) */
  channel?: ChatChannelType;
}

async function loadForSession(session: Session): Promise<ClubChatScene> {
  const [frame, gd, chat] = await Promise.all([loadSocialFrame(session, "chat", "social"), session.gamedata("inventoryItem", "constants"), session.assets.prefab(CHAT_VIEW)]);
  const channels = chatChannels(frame.player, session.loc, brawlsKillSwitch(gd));
  const held = channels.flatMap((c) => session.chat.channel(c.type, c.name));
  const owned = ownedEmotes(gd, frame.player).map((r) => BigInt(r.id as number | bigint));
  const [avatars, emotes] = await Promise.all([
    locateAvatars(session.assets, gd, [frame.player.clubAvatarId, ...held.map((m) => m.avatarId)]),
    locateEmotes(session.assets, gd, [...owned, ...held.flatMap((m) => emoteOf(m.message) ?? [])]),
  ]);
  const trees: UiTree[] = [frame.social, chat, frame.hud];
  return { trees, images: await sceneImages(session.assets, trees), player: frame.player, gd, channels, avatars, emotes, owned };
}

export function clubChatScreen(nav: Nav, options: ClubChatOptions = {}): Screen {
  const session = nav.session;
  const view = new ViewCanvas<ClubChatScene>("club-chat", "chat");
  const stopHud = followHeader(nav, view);
  const alerts = new AlertTextLayer(session.assets, view as unknown as ViewCanvas<Scene>);
  let scroll: UpwardScroll | undefined;
  let disposed = false;
  let selected = 0;
  let draft = "";
  let keyboard = false;
  /** the open popup: the blocked players (MANAGE) or a player's choices */
  let popup: { kind: "blocked"; tree: UiTree; players: PlayerProfileSimple[] } | { kind: "menu"; tree: UiTree; msg: ChatMessage; choices: Choice<PlayerAct>[] } | null = null;
  /** after a rebind the feed shows its newest message (at its bottom) */
  let toEnd = true;

  const say = (text: string) => {
    if (text) refuse(nav.session.assets, view, text, "default");
  };
  /** the OK dialog (a refused challenge) */
  const dialog = new ConfirmDialog(session.assets, session.loc, {
    get scene() {
      return view.scene;
    },
    invalidate: () => {
      view.invalidate();
      redraw();
    },
    hitsIn: (i, x, y) => view.hitsIn(i, x, y),
  });
  const fail = (what: string, e: unknown) => {
    if (disposed) return;
    nav.log(e);
  };
  const current = (scene: ClubChatScene) => scene.channels[selected];
  const shownMessages = (scene: ClubChatScene) => {
    const c = current(scene);
    return c ? session.chat.channel(c.type, c.name) : [];
  };
  const rebind = (scene: ClubChatScene) => {
    const c = current(scene);
    applyChatBindings(
      scene.trees[1]!,
      { channels: scene.channels, selected, messages: shownMessages(scene), clubAvatar: scene.avatars.get(scene.player.clubAvatarId), avatars: scene.avatars, emotes: scene.emotes, draft, playerId: scene.player.id, keyboard: { open: keyboard, emotes: scene.owned } },
      session.loc,
      options.timeZone,
    );
    if (c) {
      session.chat.selected = { type: c.type, name: c.name };
      session.chat.markSeen(c);
    }
    toEnd = true;
  };
  const redraw = () => {
    view.draw();
    const scene = view.scene;
    if (scene && exposeForTests()) {
      window.__arcaneClubChat = {
        ...chatTexts(scene.trees[1]!),
        selected: current(scene)?.label ?? "",
        blocked: popup?.kind === "blocked" ? blockedTexts(popup.tree) : null,
        menu: popup?.kind === "menu" ? choiceTexts(popup.tree) : null,
        alert: alerts.text,
        dialog: dialog.texts()?.text ?? null,
      };
    }
  };
  view.afterDraw = (laid) => {
    if (!scroll) return;
    scroll.measure(laid[1]!);
    if (toEnd) {
      toEnd = false;
      if (scroll.to(0)) view.invalidate();
    }
  };

  /** pictures a message needs that are not loaded yet: its sender's avatar, its emote */
  const locateFor = async (scene: ClubChatScene, msgs: readonly ChatMessage[]) => {
    const avatars = msgs.map((m) => m.avatarId).filter((id) => !scene.avatars.has(id));
    const emotes = msgs.flatMap((m) => emoteOf(m.message) ?? []).filter((id) => !scene.emotes.has(id));
    if (avatars.length) for (const [id, ref] of await locateAvatars(session.assets, scene.gd, avatars)) scene.avatars.set(id, ref);
    if (emotes.length) for (const [id, ref] of await locateEmotes(session.assets, scene.gd, emotes)) scene.emotes.set(id, ref);
  };
  const refresh = async (scene: ClubChatScene) => {
    if (disposed) return;
    rebind(scene);
    await fetchMissingImages(session.assets, scene, scene.trees.slice(1, 2));
    if (!disposed) redraw();
  };

  const stopHearing = session.chat.onMessage((m) => {
    const scene = view.scene;
    if (!scene || disposed) return;
    void locateFor(scene, [m])
      .then(() => refresh(scene))
      .catch((e: unknown) => nav.log(e));
  });

  // ---- popups -----------------------------------------------------------------------------------------------------

  const closePopup = (scene: ClubChatScene) => {
    if (!popup) return;
    scene.trees = scene.trees.filter((t) => t !== popup!.tree);
    popup = null;
    redraw();
  };
  const showPopup = async (scene: ClubChatScene, next: NonNullable<typeof popup>) => {
    closePopup(scene);
    popup = next;
    scene.trees.push(next.tree);
    await fetchMissingImages(session.assets, scene, [next.tree]);
    if (!disposed) redraw();
  };

  /** MANAGE: the blocked players, asked for each time */
  const openBlocked = async (scene: ClubChatScene) => {
    try {
      const [tree, res] = await Promise.all([session.assets.prefab(CHAT_SETTINGS_VIEW), read(session, "get_blocked_users", create(GetBlockedChatUsersRequestSchema, {}), GetBlockedChatUsersResponseSchema, NO_SCRIM)]);
      for (const [id, ref] of await locateAvatars(session.assets, scene.gd, res.players.map((p) => p.avatarId))) scene.avatars.set(id, ref);
      if (disposed) return;
      applyBlockedBindings(tree, res.players, scene.avatars, session.loc);
      await showPopup(scene, { kind: "blocked", tree, players: res.players });
    } catch (e) {
      fail("Could not load the blocked players", e);
    }
  };
  const unblock = async (scene: ClubChatScene, p: PlayerProfileSimple) => {
    try {
      await sendOnce(session, `chat unblock ${p.id}`, NO_SCRIM, async (send) => {
        await send.call("unblock_user", create(UnblockChatUserRequestSchema, { playerId: p.id }), UnblockChatUserResponseSchema);
        if (disposed || popup?.kind !== "blocked") return;
        popup.players = popup.players.filter((x) => x.id !== p.id);
        applyBlockedBindings(popup.tree, popup.players, scene.avatars, session.loc);
        redraw();
      });
    } catch (e) {
      fail("Could not unblock that player", e);
    }
  };

  /** a tap on another player's avatar: their choices (whether they are a friend asked of the server) */
  const openMenu = async (scene: ClubChatScene, msg: ChatMessage) => {
    try {
      const [tree, friends] = await Promise.all([session.assets.prefab(ACTIONS_VIEW), read(session, "friends_list", create(FriendsListRequestSchema, {}), FriendsListResponseSchema, NO_SCRIM)]);
      if (disposed) return;
      const friend = friends.friends.some((f) => f.profile?.id === msg.playerId && f.status === FriendStatus.FRIEND);
      const choices = playerChoices({ friend, role: scene.player.clubRole, inClub: !!scene.player.clubId, channel: msg.channelType });
      applyChoices(tree, choices, null, session.loc);
      await showPopup(scene, { kind: "menu", tree, msg, choices });
    } catch (e) {
      fail("Could not load that player's choices", e);
    }
  };
  const act = async (scene: ClubChatScene, msg: ChatMessage, what: PlayerAct) => {
    const id = msg.playerId;
    if (what === "profile") return nav.push((n) => profileScreen(n, { id }));
    try {
      await sendOnce(session, `chat ${what} ${id}`, LIGHT_SCRIM_AT_ONCE, async (send) => {
        if (what === "friend") {
          await send.call("friends_list_modify", create(FriendsListModifyRequestSchema, { action: FriendsListModifyAction.FRIENDS_LIST_ADD, id }), FriendsListModifyResponseSchema);
          await alerts.show(session.loc.t("FRIEND_REQUEST_SENT_ALERT"));
          if (!disposed) redraw();
        } else if (what === "block") {
          await send.call("block_user", create(BlockChatUserRequestSchema, { playerId: id }), BlockChatUserResponseSchema);
          session.chat.removeFrom(id); // their messages go
          if (disposed) return;
          rebind(scene);
          redraw();
          await alerts.show(session.loc.t("CHAT_BLOCK_PLAYER", msg.playerUsername));
          if (!disposed) redraw();
        } else if (what === "report") {
          await send.call("chat_report", create(ChatReportRequestSchema, { playerId: id, messageId: msg.messageId, messageTimestamp: msg.timestamp, channelName: msg.channelName }), ChatReportResponseSchema);
          if (!disposed) say(session.loc.t("CHAT_REPORT_RECEIVED")); // the original's confirming dialog is not in the content set
        } else if (what === "invite") {
          await send.call("invite_to_club", create(ClubInviteRequestSchema, { clubId: scene.player.clubId, playerId: id }), ClubInviteResponseSchema);
          if (!disposed) say(session.loc.t("CLUB_INVITE_SENT_SUCCESS")); // the original shows it in a system dialog; the web in the notice
        }
      });
    } catch (e) {
      fail("Could not do that", e);
    }
  };

  // ---- sending ----------------------------------------------------------------------------------------------------

  /** SEND BRAWLS INVITE: an open Friendly Brawls challenge posted from the selected channel (once while one is out) */
  const postChallenge = async (scene: ClubChatScene) => {
    const c = current(scene);
    if (!c || !friendlyBrawlsUnlocked(scene.player)) return nav.log(new Error("Friendly Brawls are locked for this player"));
    try {
      await sendOnce(session, "chat challenge", LIGHT_SCRIM, async (send) => {
        await send.call("send_social_pvp_open_challenge", create(SocialPvpOpenChallengeRequestSchema, { channelNames: inviteChannels(c, scene.player) }), SocialPvpOpenChallengeResponseSchema);
        if (!disposed) say(session.loc.t("CLUB_INVITE_SENT_SUCCESS")); // the original shows it in a system dialog; the web in the notice // the post arrives as a chat push
      });
    } catch (e) {
      fail("Could not post the challenge", e);
    }
  };

  /**
   * a tap on a message: its deep link when it has one; a club line opens the club page; another player's Friendly
   * Brawls post challenges them (while friendly brawls are unlocked)
   */
  const messageAction = (scene: ClubChatScene, m: ChatMessage) => {
    if (m.deepLinkLocation !== 0n) return void followDeepLink(nav, Number(m.deepLinkLocation), m.deepLinkSublocation);
    if (m.systemMessageType === ChatSystemMessageType.CLUB_SYSTEM_MESSAGE) return void followDeepLink(nav, DeepLink.ClubHub);
    if (m.systemMessageType !== ChatSystemMessageType.SOCIAL_OPEN_CHALLENGE) return;
    if (m.playerId === scene.player.id || !friendlyBrawlsUnlocked(scene.player)) return;
    challengeFromChat(nav, m, (text) => void dialog.alert(text).catch((e: unknown) => nav.log(e))).catch((e: unknown) => fail("Could not challenge that player", e));
  };

  /** a message (a text, or an emote's) to the selected channel; each goes out (it changes nothing of the player) */
  const send = async (scene: ClubChatScene, text: string) => {
    const c = current(scene);
    if (!c || !text) return;
    try {
      const msg = create(ChatMessageSchema, { messageType: ChatMessageType.USER_CHAT_MESSAGE, message: text, channelType: c.type, channelName: c.name });
      await sendEach(session, "send_message", msg, ChatMessageResponseSchema, LIGHT_SCRIM);
      if (disposed) return;
      if (draft === text) draft = ""; // a draft typed since stays
      say("");
      rebind(scene);
      redraw();
    } catch (e) {
      fail("Could not send that", e);
    }
  };

  view.run(() => (options.load ?? loadForSession)(session), "the chat", (e) => nav.log(e), (scene) => {
    const c = scene.trees[1]!.root;
    scroll = new UpwardScroll(c.find(CHAT.feedViewport), c.find(CHAT.feed));
    selected = openingChannel(scene.channels, session.chat.selected, options.channel);
    rebind(scene);
    redraw();
    void fetchMissingImages(session.assets, scene, [scene.trees[1]!]).then(() => !disposed && redraw()); // the images the bindings put in
  });

  const tapPopup = (scene: ClubChatScene, x: number, y: number) => {
    const p = popup!;
    const on = view.hitsIn(scene.trees.indexOf(p.tree), x, y);
    const root = p.tree.root;
    if (p.kind === "blocked") {
      if (on.includes(root.find(SETTINGS.close)) || tappedOutside(on, root.find(SETTINGS.scrim), root.find(SETTINGS.window))) return closePopup(scene);
      const rows = root.find(SETTINGS.content).children;
      const i = rows.findIndex((r) => within(r.find(BLOCKED.unblock), on));
      const who = i >= 0 ? p.players[i] : undefined;
      if (who) void unblock(scene, who);
      return;
    }
    const i = root.find(ACTIONS.content).children.findIndex((b) => within(b, on));
    const choice = i >= 0 ? p.choices[i] : undefined;
    closePopup(scene);
    if (choice) void act(scene, p.msg, choice.act);
  };

  view.onPointer({
    drag: (dy) => !popup && scroll?.byPixels(dy) && view.invalidate(), // dragging down brings older messages in
    wheel: (dy) => !popup && scroll?.byPixels(-dy) && view.invalidate(),
    tap(x, y) {
      const scene = view.scene;
      if (!scene) return;
      if (dialog.tap(x, y)) return;
      if (popup) return tapPopup(scene, x, y);
      const [social, chat, hud] = scene.trees as [UiTree, UiTree, UiTree];
      if (tapSocialFrame(nav, { social, hud, player: scene.player }, "chat", view.hitsIn(0, x, y), view.hitsIn(2, x, y))) return;
      const on = view.hitsIn(1, x, y);
      const root = chat.root;
      if (on.includes(root.find(CHAT.manage))) return void openBlocked(scene);
      if (on.includes(root.find(CHAT.challenge)) && root.find(CHAT.challenge).active) return void postChallenge(scene);
      if (within(root.find(CHAT.emotes), on) && root.find(CHAT.emotes).active) {
        keyboard = !keyboard;
        rebind(scene);
        redraw();
        void fetchMissingImages(session.assets, scene, [chat]).then(() => !disposed && redraw());
        return;
      }
      const e = root.find(CHAT.emoteList).children.findIndex((n) => within(n, on));
      const emote = e >= 0 ? scene.owned[e] : undefined;
      if (emote !== undefined) return void send(scene, emoteMessage(emote));
      const rows = root.find(CHAT.feed).children;
      const shown = shownMessages(scene);
      const at = (r: number) => (r >= 0 ? shown[shown.length - 1 - r] : undefined); // the feed holds the newest first
      const byAvatar = at(rows.findIndex((row) => row.find(MESSAGE.avatarRoot).active && within(row.find(MESSAGE.avatarRoot), on)));
      if (byAvatar && byAvatar.playerId !== scene.player.id && byAvatar.messageType !== ChatMessageType.SYSTEM_CHAT_MESSAGE) return void openMenu(scene, byAvatar);
      const tapped = at(rows.findIndex((row) => on.includes(row.find(MESSAGE.bubbleButton)) || on.includes(row.find(MESSAGE.challenge))));
      if (tapped) return messageAction(scene, tapped);
      if (on.includes(root.find(CHAT.input)) && root.find(CHAT.input).active) {
        void editText(view.el, view.canvas, view.laid[1] ?? [], root.find(CHAT.input), { value: draft }).then((text) => {
          if (text === null || disposed) return;
          draft = text.trim();
          rebind(scene);
          redraw();
          void send(scene, draft);
        });
        return;
      }
      const items = root.find(CHAT.channels).children.filter((n) => n.children.length);
      const i = items.findIndex((n) => on.includes(n));
      if (i >= 0 && i !== selected) {
        selected = i;
        keyboard = false;
        void locateFor(scene, shownMessages(scene)).then(() => refresh(scene));
      }
    },
  });

  return {
    el: view.el,
    dispose() {
      disposed = true;
      closeTextEntry();
      alerts.dispose();
      stopHearing();
      stopHud();
      view.dispose();
      delete window.__arcaneClubChat;
    },
  };
}
