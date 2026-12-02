// The chat preview (ui_view_chatpreviewview) the home screen shows at its bottom left: the newest lines of one channel
// (the club's in a club, else the global one), each "[sender] text" in the preview's colours, newest last, while the
// preview is switched on in the settings and the chat is unlocked. A tap opens the social section's CHAT tab on that
// channel. The home screen hosts the view: chatPreviewModel says what to show, applyChatPreviewBindings binds it,
// session.chat.onMessage says when to bind again, openChatFromPreview answers its tap.
import type { Session } from "../app";
import { ChatChannelType, type Player } from "../gen/serverproto_pb";
import { readPrefs, type Prefs } from "../prefs";
import { setActive, setText, textOf, type UiNode, type UiTree } from "../ui/tree";
import { previewLines, previewShown, previewType } from "./chat-data";
import { clubChatScreen } from "./club-chat";
import type { Nav } from "./nav";

export const CHAT_PREVIEW_VIEW = "ui_view_chatpreviewview";
const C = "Overlay Canvas/Chat";
export const PREVIEW = {
  /** the preview's button (a tap opens the chat) */
  button: C,
  content: `${C}/Scroll View Canvas/Scroll View/Viewport/Content`,
  line: `${C}/Scroll View Canvas/Scroll View/Viewport/Content/Chat text`,
} as const;

export interface ChatPreviewModel {
  shown: boolean;
  /** the channel type its lines come from (and the chat opens on) */
  type: ChatChannelType;
  lines: string[];
}

/** What the preview shows for the player now (the session's chat; `prefs`: the settings, read when not given). */
export function chatPreviewModel(session: Pick<Session, "chat">, player: Player, prefs: Pick<Prefs, "chatPreview"> = readPrefs()): ChatPreviewModel {
  const type = previewType(session.chat.previewType, player);
  const name = type === ChatChannelType.CLUB_CHANNEL ? player.clubId : player.globalChatChannelName;
  return { shown: previewShown(player, prefs.chatPreview), type, lines: previewLines(session.chat.channel(type, name)) };
}

const templates = new WeakMap<UiTree, UiNode>();

/** Binds the preview: hidden when not shown, else one line per model line (newest last). */
export function applyChatPreviewBindings(view: UiTree, m: ChatPreviewModel): void {
  const root = view.root;
  let line = templates.get(view);
  if (!line) {
    line = root.find(PREVIEW.line);
    setActive(line, false);
    templates.set(view, line);
  }
  setActive(root.find(PREVIEW.button), m.shown);
  root.find(PREVIEW.content).children = m.lines.map((text) => {
    const n = line.clone();
    setActive(n, true);
    setText(n, text);
    return n;
  });
}

export const chatPreviewTexts = (view: UiTree): { shown: boolean; lines: string[] } => ({
  shown: view.root.find(PREVIEW.button).active,
  lines: view.root.find(PREVIEW.content).children.map((n) => textOf(n)),
});

/** The preview's tap: the social section's CHAT tab on the preview's channel. */
export function openChatFromPreview(nav: Nav, m: Pick<ChatPreviewModel, "type">, chat: typeof clubChatScreen = clubChatScreen): void {
  nav.push((n) => chat(n, { channel: m.type }));
}
