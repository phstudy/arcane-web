import { create } from "@bufbuild/protobuf";
import { expect, test } from "vitest";
import { ChatLog } from "../../src/chat-log";
import type { ChatLine } from "../../src/chat-lines";
import { ChatChannelType, ChatMessageSchema, PlayerSchema } from "../../src/gen/serverproto_pb";
import { bindChatIcon, CHAT_ICON_BADGE } from "../../src/screens/chat-icon";
import { CHAT_FEATURE } from "../../src/screens/chat-data";
import { UiNode } from "../../src/ui/tree";

const line = (id: string, from: string, at: bigint, message = "hi") =>
  create(ChatMessageSchema, { messageId: id, playerId: from, timestamp: at, message, channelType: ChatChannelType.CLUB_CHANNEL, channelName: "club1" }) as ChatLine;
const widget = () => new UiNode({ name: "ChatPreviewIconWidget", active: true, rect: null, components: [], children: [new UiNode({ name: CHAT_ICON_BADGE, active: false, rect: null, components: [], children: [] })] });

test("the chat icon: shown in a club with the chat unlocked; its badge for another player's message not seen yet", () => {
  const chat = new ChatLog();
  const me = create(PlayerSchema, { id: "me", clubId: "club1", unlockedFeatures: [BigInt(CHAT_FEATURE)] });
  const w = widget();
  chat.add(line("1", "me", 10n));
  bindChatIcon(w, chat, me);
  expect([w.active, w.find(CHAT_ICON_BADGE).active]).toEqual([true, false]); // the player's own
  chat.add(line("2", "other", 11n));
  bindChatIcon(w, chat, me);
  expect(w.find(CHAT_ICON_BADGE).active).toBe(true);
  chat.markSeen({ type: ChatChannelType.CLUB_CHANNEL, name: "club1" });
  bindChatIcon(w, chat, me);
  expect(w.find(CHAT_ICON_BADGE).active).toBe(false); // seen in the chat
  bindChatIcon(w, chat, create(PlayerSchema, { id: "me", unlockedFeatures: [BigInt(CHAT_FEATURE)] }));
  expect(w.active).toBe(false); // no club: no channel
  bindChatIcon(w, chat, create(PlayerSchema, { id: "me", clubId: "club1" }));
  expect(w.active).toBe(false); // the chat locked
});
