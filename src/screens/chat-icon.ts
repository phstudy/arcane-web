// The chat icon widget some screens carry (the arena's mode list, the club adventures, an expedition's floors, the
// showdown's footer and result): it stands for the club channel; it shows while the player is in a club with the chat
// unlocked, and its badge while that channel has a message the player has not seen (not their own, not an emote).
// Seeing the channel (its chat popup) clears the badge.
import type { ChatLog } from "../chat-log";
import { featureUnlocked } from "../content/lockable-features";
import { ChatChannelType, type Player } from "../gen/serverproto_pb";
import { setActive, type UiNode } from "../ui/tree";
import { CHAT_FEATURE, hasNewMessage } from "./chat-data";

/** below the widget: its new-message badge */
export const CHAT_ICON_BADGE = "Badge";

type IconPlayer = Pick<Player, "id" | "clubId" | "unlockedFeatures" | "disabledFeatures">;

/** Whether the club channel has a message the player has not seen. */
export function clubChatUnseen(chat: Pick<ChatLog, "channel" | "seenUpTo">, p: IconPlayer): boolean {
  if (!p.clubId) return false;
  const key = { type: ChatChannelType.CLUB_CHANNEL, name: p.clubId };
  return hasNewMessage(chat.channel(key.type, key.name), chat.seenUpTo(key), p.id);
}

/** The widget's badge alone (a screen that shows the widget itself): on while the club channel has unseen messages. A
 *  plain dot of the widget (no badge model sources). */
export function bindChatBadge(widget: UiNode, chat: Pick<ChatLog, "channel" | "seenUpTo">, p: IconPlayer): void {
  setActive(widget.find(CHAT_ICON_BADGE), clubChatUnseen(chat, p));
}

/** Shows the widget as the player has the club chat, and its badge while the channel has unseen messages. */
export function bindChatIcon(widget: UiNode, chat: Pick<ChatLog, "channel" | "seenUpTo">, p: IconPlayer): void {
  const shown = p.clubId !== "" && featureUnlocked(p, CHAT_FEATURE);
  setActive(widget, shown);
  setActive(widget.find(CHAT_ICON_BADGE), shown && clubChatUnseen(chat, p));
}
