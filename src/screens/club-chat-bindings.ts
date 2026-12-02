// What the chat shows, bound onto ui_view_chatview: the channel list (GLOBAL, BRAWLS INVITES, then a CLUB heading and
// the club's channel and its system channel with the club's avatar; the selected one marked by its button's pressed
// look), the selected channel's messages (sender, time, text, the sender's avatar, the bubble in the palette's colour
// for others', the player's own and system lines; oldest at the top; an emote message shows the emote in place of its
// text; each message's bubble sized to its text beside its avatar by the feed's own layout, ui/custom-layouts.ts), the
// message field with its emote toggle (not on the system channel nor the brawls invites: its filler instead), the
// emote keyboard (the player's emotes) and SEND BRAWLS INVITE (on the global and the club channel; a Friendly Brawls
// post shows its CHALLENGE button and its text from its payload). The feed's binding is shared with the chat popup
// (chat-popup.ts). Paths start below the prefab's root and were read from the v29 prefab.
import type { Loc } from "../content/loc";
import type { ChatMessage } from "../gen/serverproto_pb";
import type { ChatLine } from "../chat-lines";
import { ChatChannelType, ChatMessageType } from "../gen/serverproto_pb";
import { setActive, setText, textOf, type ImageRef, type Rgba, type UiNode, type UiTree } from "../ui/tree";
import { showTexture } from "./bind";
import { setInteractable } from "./button-state";
import { canPostInvite, canType, emoteOf, type ListedChannel } from "./chat-data";
import { messageTime } from "./clubs-data";

export const CHAT_VIEW = "ui_view_chatview";
const O = "Overlay Canvas";
const CH = `${O}/Channels`;
const FEED = `${O}/Feed`;
export const CHAT = {
  channelTemplate: `${CH}/Chat Channel List Item template`,
  headingTemplate: `${CH}/Chat Channel List Heading template`,
  channels: `${CH}/Scroll View Canvas/Scroll View/Viewport/Content`,
  manage: `${CH}/Chat settings button`,
  challenge: `${CH}/Challenge`,
  feedViewport: `${FEED}/Scroll View Canvas/Scroll View/Viewport`,
  feed: `${FEED}/Scroll View Canvas/Scroll View/Viewport/Content`,
  messageTemplate: `${FEED}/Chat text template`,
  input: `${O}/InputField`,
  inputText: `${O}/InputField/Text Area/Text`,
  inputPlaceholder: `${O}/InputField/Text Area/Placeholder`,
  noInput: `${O}/No Input Filler`,
  emotes: `${O}/Keyboard Toggle`,
  emoteKeyboard: `${O}/Emote Keyboard`,
  emoteList: `${O}/Emote Keyboard/Scroll View Canvas/Scroll View/Viewport/Content`,
  emoteItem: `${O}/Emote Keyboard/Scroll View Canvas/Scroll View/Viewport/Content/Emote List Item`,
} as const;
/** below the emote toggle: the picture it shows while the keyboard is closed and while it is open */
export const TOGGLE = { open: "OPEN EMOTES", close: "CLOSE EMOTES" } as const;
/** below each channel item */
export const CHANNEL = { label: "Label", icon: "ClubAvatar", iconImage: "ClubAvatar/Image", defaultIcon: "Default icon" } as const;
/** below each message */
export const MESSAGE = { bubble: "Bubble", avatarRoot: "PlayerAvatar", sender: "Content/Sender", time: "Content/Timestamp", text: "Content/Message", avatar: "PlayerAvatar/Avatar", frame: "PlayerAvatar/Frame", emote: "Content/Emote Widget", bubbleButton: "Content/Bubble Button", challenge: "Bubble/SocialPvpPostFakeButton" } as const;


/**
 * How a message is laid out: a system message (a club line, a Friendly Brawls post) spans the feed without an avatar in
 * the system colour; a player's message is the player's own (outgoing) or another's (incoming).
 */
export function messageLook(msg: ChatMessage, playerId: string): "outgoing" | "incoming" | "system" {
  if (msg.messageType === ChatMessageType.SYSTEM_CHAT_MESSAGE) return "system";
  return msg.playerId === playerId ? "outgoing" : "incoming";
}

/** Who a message is from: a system message's sender name as a text key or as it is, else the generic system sender. */
export function messageSender(msg: ChatMessage, loc: Pick<Loc, "t">): string {
  if (msg.messageType !== ChatMessageType.SYSTEM_CHAT_MESSAGE) return msg.playerUsername;
  return msg.playerUsername ? loc.t(msg.playerUsername) : loc.t("CHAT_MESSAGE_SENDER_ADMIN");
}

/** a message's bubble colour (the chat's colour palette): another player's, the player's own, the club's system lines */
export const BUBBLE: Record<"incoming" | "outgoing" | "system", Rgba> = {
  incoming: [0.42561468, 0.33343717, 0.55660379, 1],
  outgoing: [0.33525929, 0.27033642, 0.4245283, 1],
  system: [0.12156864, 0.5411765, 0.64313728, 1],
};

const templates = new WeakMap<UiTree, { channel: UiNode; heading: UiNode; message: UiNode; emote: UiNode }>();
function templatesOf(view: UiTree) {
  let t = templates.get(view);
  if (!t) {
    const root = view.root;
    t = { channel: root.find(CHAT.channelTemplate), heading: root.find(CHAT.headingTemplate), message: root.find(CHAT.messageTemplate), emote: root.find(CHAT.emoteItem) };
    for (const n of Object.values(t)) setActive(n, false);
    templates.set(view, t);
  }
  return t;
}

/** what a feed shows of its messages */
export interface FeedModel {
  /** the lines as the chat shows them (chatLine: a system line already in the player's language) */
  messages: readonly ChatLine[];
  avatars: ReadonlyMap<bigint, ImageRef>;
  /** emote pictures by emote item id */
  emotes: ReadonlyMap<bigint, ImageRef>;
  /** the player's id (their own messages' colour) */
  playerId: string;
}

export interface ChatModel extends FeedModel {
  channels: ListedChannel[];
  selected: number;
  clubAvatar: ImageRef | undefined;
  /** what the message field holds */
  draft: string;
  /** the emote keyboard: open or not, and the player's emotes (item ids) */
  keyboard: { open: boolean; emotes: readonly bigint[] };
}

/** a message row's CHALLENGE button (the chat popup's rows have none) */
const challengeOf = (row: UiNode): UiNode | undefined => row.find(MESSAGE.bubble).children.find((c) => c.name === "SocialPvpPostFakeButton");

/**
 * Fills a feed's content with one copy of the message template per message, newest first (the feed stacks its items
 * from its bottom up).
 */
export function bindFeed(content: UiNode, template: UiNode, m: FeedModel, loc: Loc, timeZone?: string): void {
  content.children = [...m.messages].reverse().map((msg) => {
    const row = template.clone();
    setActive(row, true);
    const emote = emoteOf(msg.message);
    const style = messageLook(msg, m.playerId);
    setText(row.find(MESSAGE.sender), messageSender(msg, loc));
    setText(row.find(MESSAGE.time), messageTime(msg, "en-US", timeZone));
    // a player's text is drawn as typed (its tags are text); a system line's tags are read
    setText(row.find(MESSAGE.text), emote !== undefined ? "" : style === "system" ? msg.message : `<noparse>${msg.message}</noparse>`);
    showTexture(row.find(MESSAGE.avatar), m.avatars.get(msg.avatarId));
    setActive(row.find(MESSAGE.frame), false);
    const widget = row.find(MESSAGE.emote);
    setActive(widget, emote !== undefined);
    if (emote !== undefined) showTexture(widget, m.emotes.get(emote));
    const challenge = challengeOf(row);
    if (challenge) setActive(challenge, msg.socialChallengePostId !== ""); // a Friendly Brawls post shows CHALLENGE (the chat tab's rows have it)
    // the avatar beside the bubble: right of the player's own messages, left of the others', none on a system line
    const avatar = row.find(MESSAGE.avatarRoot);
    setActive(avatar, style !== "system");
    if (avatar.rect) {
      const side = style === "incoming" ? 0 : 1;
      avatar.rect = { ...avatar.rect, anchorMin: { x: side, y: 0 }, anchorMax: { x: side, y: 0 }, pivot: { x: side, y: 0 } };
    }
    const bubble = row.find(MESSAGE.bubble).component("Image");
    if (bubble) bubble.color = [...BUBBLE[style]];
    return row;
  });
}

export function applyChatBindings(view: UiTree, m: ChatModel, loc: Loc, timeZone?: string): void {
  const root = view.root;
  const t = templatesOf(view);
  setActive(root.find(CHAT.manage), true);
  const list: UiNode[] = [];
  m.channels.forEach((c, i) => {
    if (c.type === ChatChannelType.CLUB_CHANNEL) {
      const h = t.heading.clone();
      setActive(h, true);
      setText(h, loc.t("CHAT_CHANNEL_CLUB"));
      list.push(h);
    }
    const item = t.channel.clone();
    setActive(item, true);
    setText(item.find(CHANNEL.label), c.label);
    // a club channel shows the club's avatar (its default icon without one); the other channels no icon
    showTexture(item.find(CHANNEL.iconImage), c.icon ? m.clubAvatar : undefined);
    setActive(item.find(CHANNEL.icon), c.icon && !!m.clubAvatar);
    setActive(item.find(CHANNEL.defaultIcon), c.icon && !m.clubAvatar);
    setInteractable(item, i !== m.selected); // the selected channel's button rests pressed
    list.push(item);
  });
  root.find(CHAT.channels).children = list;
  bindFeed(root.find(CHAT.feed), t.message, m, loc, timeZone);
  const type = m.channels[m.selected]?.type;
  const typing = canType(type);
  setActive(root.find(CHAT.challenge), canPostInvite(type));
  setActive(root.find(CHAT.input), typing);
  setActive(root.find(CHAT.noInput), !typing);
  setActive(root.find(CHAT.emotes), typing);
  setText(root.find(CHAT.inputText), m.draft);
  setActive(root.find(CHAT.inputPlaceholder), m.draft === "");
  bindKeyboard({ toggle: root.find(CHAT.emotes), keyboard: root.find(CHAT.emoteKeyboard), list: root.find(CHAT.emoteList), template: t.emote }, typing && m.keyboard.open, m.keyboard.emotes, m.emotes);
}

/** a view's emote toggle, its keyboard, the keyboard's list and the list's item */
export interface KeyboardNodes {
  toggle: UiNode;
  keyboard: UiNode;
  list: UiNode;
  template: UiNode;
}

/** The emote toggle's look and the keyboard (open: one button per emote, its picture). */
export function bindKeyboard(k: KeyboardNodes, open: boolean, emotes: readonly bigint[], pictures: ReadonlyMap<bigint, ImageRef>): void {
  setActive(k.toggle.find(TOGGLE.open), !open);
  setActive(k.toggle.find(TOGGLE.close), open);
  setActive(k.keyboard, open);
  k.list.children = open
    ? emotes.map((id) => {
        const item = k.template.clone();
        setActive(item, true);
        showTexture(item.find("Button"), pictures.get(id));
        return item;
      })
    : [];
}

export function chatTexts(view: UiTree): { channels: string[]; messages: { sender: string; text: string; challenge: boolean; emote: boolean }[]; canSend: boolean; challenge: boolean; emotes: number | null } {
  const root = view.root;
  return {
    channels: root.find(CHAT.channels).children.map((c) => (c.children.length ? textOf(c.find(CHANNEL.label)) : textOf(c))),
    // oldest first (the feed holds the newest first)
    messages: feedTexts(root.find(CHAT.feed)),
    canSend: root.find(CHAT.input).active,
    challenge: root.find(CHAT.challenge).active,
    emotes: root.find(CHAT.emoteKeyboard).active ? root.find(CHAT.emoteList).children.length : null,
  };
}

/** a feed's messages as shown, oldest first (the feed holds the newest first); a player's text without its noparse tag */
export function feedTexts(content: UiNode): { sender: string; text: string; challenge: boolean; emote: boolean }[] {
  return [...content.children].reverse().map((r) => ({
    sender: textOf(r.find(MESSAGE.sender)),
    text: textOf(r.find(MESSAGE.text)).replace(/^<noparse>([\s\S]*)<\/noparse>$/, "$1"),
    challenge: challengeOf(r)?.active ?? false,
    emote: r.find(MESSAGE.emote).active,
  }));
}
