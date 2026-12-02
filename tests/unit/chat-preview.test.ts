import { create } from "@bufbuild/protobuf";
import { expect, test } from "vitest";
import { ChatLog } from "../../src/chat-log";
import { chatLine } from "../../src/chat-lines";
import { Loc } from "../../src/content/loc";
import { featureId } from "../../src/content/lockable-features";
import { ChatChannelType, ChatMessageSchema, ChatMessageType, PlayerSchema } from "../../src/gen/serverproto_pb";
import { applyChatPreviewBindings, chatPreviewModel, chatPreviewTexts, openChatFromPreview, PREVIEW } from "../../src/screens/chat-preview";
import type { Nav } from "../../src/screens/nav";
import { build, label, view } from "../support/ui-tree";

// The chat preview the home screen hosts: what it shows for the player now, and its tap.

const player = (o: { clubId?: string; chat?: boolean } = {}) =>
  create(PlayerSchema, { clubId: o.clubId ?? "", globalChatChannelName: "g", unlockedFeatures: o.chat === false ? [] : [BigInt(featureId("CHAT"))] });
const msg = (o: Record<string, unknown>) => chatLine(create(ChatMessageSchema, { messageType: ChatMessageType.USER_CHAT_MESSAGE, channelType: ChatChannelType.GLOBAL_CHANNEL, channelName: "g", ...o }), new Loc(new Map()))!;

test("the model: shown while chat is open and the setting is on; the club's channel in a club, else the global one; no system lines or emotes", () => {
  const chat = new ChatLog();
  chat.add(msg({ messageId: "1", timestamp: 1n, playerUsername: "amy", message: "hi" }));
  chat.add(msg({ messageId: "2", timestamp: 2n, playerUsername: "bob", message: "emote:5" }));
  chat.add(msg({ messageId: "3", timestamp: 3n, messageType: ChatMessageType.SYSTEM_CHAT_MESSAGE, message: "joined" }));
  chat.add(msg({ messageId: "4", timestamp: 4n, channelType: ChatChannelType.CLUB_CHANNEL, channelName: "c1", playerUsername: "cy", message: "club talk" }));
  const global = chatPreviewModel({ chat }, player(), { chatPreview: true });
  expect([global.shown, global.type, global.lines]).toEqual([true, ChatChannelType.GLOBAL_CHANNEL, ["<color=#00FFCE>[amy] <color=#CFABFF><noparse>hi</noparse>"]]);
  const club = chatPreviewModel({ chat }, player({ clubId: "c1" }), { chatPreview: true });
  expect([club.type, club.lines.length]).toEqual([ChatChannelType.CLUB_CHANNEL, 1]);
  expect(chatPreviewModel({ chat }, player(), { chatPreview: false }).shown).toBe(false);
  expect(chatPreviewModel({ chat }, player({ chat: false }), { chatPreview: true }).shown).toBe(false);
});

test("a muted player's lines leave the model once the log drops them", () => {
  const chat = new ChatLog();
  chat.add(msg({ messageId: "1", timestamp: 1n, playerId: "p", playerUsername: "amy", message: "hi" }));
  expect(chatPreviewModel({ chat }, player(), { chatPreview: true }).lines.length).toBe(1);
  chat.removeFrom("p");
  expect(chatPreviewModel({ chat }, player(), { chatPreview: true }).lines).toEqual([]);
});

test("the bindings: one line per model line, hidden when the model says so", () => {
  const v = view("ui_view_chatpreviewview", build("ChatPreviewView", { [PREVIEW.button]: [], [PREVIEW.line]: [label("placeholder")] }));
  applyChatPreviewBindings(v, { shown: true, type: ChatChannelType.GLOBAL_CHANNEL, lines: ["a", "b"] });
  expect(chatPreviewTexts(v)).toEqual({ shown: true, lines: ["a", "b"] });
  applyChatPreviewBindings(v, { shown: false, type: ChatChannelType.GLOBAL_CHANNEL, lines: [] });
  expect(chatPreviewTexts(v)).toEqual({ shown: false, lines: [] });
});

test("a tap opens the chat on the preview's channel", () => {
  const pushed: (() => unknown)[] = [];
  const opened: unknown[] = [];
  openChatFromPreview({ push: (f: () => unknown) => pushed.push(f) } as unknown as Nav, { type: ChatChannelType.CLUB_CHANNEL }, ((_n: unknown, o: unknown) => opened.push(o)) as never);
  (pushed[0] as (n: Nav) => unknown)({} as Nav);
  expect(opened).toEqual([{ channel: ChatChannelType.CLUB_CHANNEL }]);
});
