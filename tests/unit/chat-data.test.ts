import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { ChatLog, CHANNEL_MAX } from "../../src/chat-log";
import { chatLine } from "../../src/chat-lines";
import { Loc } from "../../src/content/loc";
import { featureId } from "../../src/content/lockable-features";
import { ChatChannelType, ChatMessageSchema, ChatMessageType, ClubRole, PlayerSchema } from "../../src/gen/serverproto_pb";
import {
  canPostInvite,
  canType,
  chatChannels,
  CHAT_FEATURE,
  emoteMessage,
  emoteOf,
  hasNewMessage,
  inviteChannels,
  openingChannel,
  ownedEmotes,
  playerChoices,
  previewLine,
  previewLines,
  previewShown,
  previewType,
} from "../../src/screens/chat-data";

const TEXTS: Record<string, string> = { CHAT_CHANNEL_GLOBAL: "GLOBAL", SOCIAL_PVP_OPEN_CHALLENGE_CHANEL_DISPLAY_NAME: "BRAWLS INVITES", CLUB_SYSTEM_MESSAGE_CHANEL_DISPLAY_NAME: "{0}<br>[SYSTEM]" };
const loc = { t: (k: string, ...p: string[]) => (TEXTS[k] ?? k).replace("{0}", p[0] ?? "") };
const BRAWLS = BigInt(featureId("SOCIAL_PVP"));
const player = (o: MessageInitShape<typeof PlayerSchema> = {}) =>
  create(PlayerSchema, { id: "me", globalChatChannelName: "g1", socialPvpChatChannelName: "s1", ...o });
const msg = (o: Record<string, unknown>) => chatLine(create(ChatMessageSchema, { messageType: ChatMessageType.USER_CHAT_MESSAGE, channelType: ChatChannelType.GLOBAL_CHANNEL, ...o }), new Loc(new Map()))!;

describe("channels", () => {
  test("global first; brawls invites while unlocked and not switched off; the club's two channels in a club", () => {
    expect(chatChannels(player(), loc, false).map((c) => c.label)).toEqual(["GLOBAL"]);
    const p = player({ unlockedFeatures: [BRAWLS], clubId: "C1", clubName: "Badgers" });
    expect(chatChannels(p, loc, false).map((c) => [c.type, c.name, c.label, c.icon])).toEqual([
      [ChatChannelType.GLOBAL_CHANNEL, "g1", "GLOBAL", false],
      [ChatChannelType.SOCIAL_CHALLENGES_CHANNEL, "s1", "BRAWLS INVITES", false],
      [ChatChannelType.CLUB_CHANNEL, "C1", "Badgers", true],
      [ChatChannelType.CLUB_SYSTEM_MESSAGE_CHANNEL, "C1", "Badgers<br>[SYSTEM]", true],
    ]);
    expect(chatChannels(p, loc, true).map((c) => c.label)).toEqual(["GLOBAL", "Badgers", "Badgers<br>[SYSTEM]"]);
  });

  test("opens on the asked type, else the last shown still listed, else the first", () => {
    const cs = chatChannels(player({ clubId: "C1", clubName: "B" }), loc, false);
    expect(openingChannel(cs, undefined)).toBe(0);
    expect(openingChannel(cs, { type: ChatChannelType.CLUB_CHANNEL, name: "C1" })).toBe(1);
    expect(openingChannel(cs, { type: ChatChannelType.CLUB_CHANNEL, name: "OLD" })).toBe(0);
    expect(openingChannel(cs, undefined, ChatChannelType.CLUB_SYSTEM_MESSAGE_CHANNEL)).toBe(2);
  });

  test("typing: not in the system channel, nor in brawls invites in the tab (the popup allows it); invites from global and club", () => {
    expect([1, 2, 3, 4].map((t) => canType(t))).toEqual([true, true, false, false]);
    expect(canType(ChatChannelType.SOCIAL_CHALLENGES_CHANNEL, true)).toBe(true);
    expect([1, 2, 3, 4].map((t) => canPostInvite(t))).toEqual([true, true, false, false]);
    const p = player({ clubId: "C1" });
    expect(inviteChannels({ type: ChatChannelType.CLUB_CHANNEL, name: "C1", label: "" }, p)).toEqual(["C1"]);
    expect(inviteChannels({ type: ChatChannelType.GLOBAL_CHANNEL, name: "g1", label: "" }, p)).toEqual(["g1", "s1"]);
  });
});

describe("emotes", () => {
  test("an emote message names its item; the keyboard holds the emotes the player has", () => {
    expect(emoteMessage(42n)).toBe("emote:42");
    expect(emoteOf("emote:42")).toBe(42n);
    expect(emoteOf("hello")).toBeUndefined();
    expect(emoteOf("emote:x")).toBeUndefined();
    const gd = { table: () => [{ id: 1, type: "EMOTE" }, { id: 2, type: "EMOTE" }, { id: 3, type: "CURRENCY" }] };
    const p = player({ itemInventory: [{ id: 2n, count: 1n }, { id: 1n, count: 0n }, { id: 3n, count: 5n }] });
    expect(ownedEmotes(gd, p).map((r) => r.id)).toEqual([2]);
  });
});

describe("player menu", () => {
  test("profile, add friend (not a friend), block, report, club invite (may invite, not on club channels)", () => {
    const acts = (o: Partial<Parameters<typeof playerChoices>[0]>) => playerChoices({ friend: false, role: ClubRole.MEMBER_ROLE, inClub: true, channel: ChatChannelType.GLOBAL_CHANNEL, ...o }).map((c) => c.act);
    expect(acts({})).toEqual(["profile", "friend", "block", "report"]);
    expect(acts({ friend: true, role: ClubRole.LEADER_ROLE })).toEqual(["profile", "block", "report", "invite"]);
    expect(acts({ role: ClubRole.LEADER_ROLE, channel: ChatChannelType.CLUB_CHANNEL })).toEqual(["profile", "friend", "block", "report"]);
  });
});

describe("preview", () => {
  test("shown when switched on and the chat is unlocked", () => {
    const p = player({ unlockedFeatures: [BigInt(CHAT_FEATURE)] });
    expect([previewShown(p, true), previewShown(p, false), previewShown(player(), true)]).toEqual([true, false, false]);
  });

  test("channel: global when chosen, else the club's in a club", () => {
    expect(previewType(ChatChannelType.INVALID_CHANNEL, { clubId: "" })).toBe(ChatChannelType.GLOBAL_CHANNEL);
    expect(previewType(ChatChannelType.INVALID_CHANNEL, { clubId: "C" })).toBe(ChatChannelType.CLUB_CHANNEL);
    expect(previewType(ChatChannelType.CLUB_CHANNEL, { clubId: "" })).toBe(ChatChannelType.GLOBAL_CHANNEL);
    expect(previewType(ChatChannelType.GLOBAL_CHANNEL, { clubId: "C" })).toBe(ChatChannelType.GLOBAL_CHANNEL);
  });

  test("lines: sender and text coloured, the text as is; no system lines, no emotes; the newest three", () => {
    expect(previewLine(msg({ playerUsername: "amy", message: "<b>hi" }))).toBe("<color=#00FFCE>[amy] <color=#CFABFF><noparse><b>hi</noparse>");
    expect(previewLine(msg({ messageType: ChatMessageType.SYSTEM_CHAT_MESSAGE, message: "x" }))).toBeUndefined();
    expect(previewLine(msg({ message: "emote:5" }))).toBeUndefined();
    const ms = ["a", "b", "emote:1", "c", "d"].map((t) => msg({ playerUsername: "u", message: t }));
    expect(previewLines(ms).map((l) => l.slice(-11, -10))).toEqual(["b", "c", "d"]);
  });

  test("a chat button's badge: a newer message by another player, not an emote", () => {
    const ms = [msg({ timestamp: 5n, playerId: "other", message: "hi" })];
    expect(hasNewMessage(ms, 4n, "me")).toBe(true);
    expect(hasNewMessage(ms, 5n, "me")).toBe(false);
    expect(hasNewMessage(ms, 4n, "other")).toBe(false);
    expect(hasNewMessage([msg({ timestamp: 9n, playerId: "o", message: "emote:1" })], 0n, "me")).toBe(false);
  });
});

describe("chat log", () => {
  test("keeps the newest messages of a channel, drops a blocked player's, remembers what was seen", () => {
    const log = new ChatLog();
    for (let i = 0; i < CHANNEL_MAX + 5; i++) log.add(msg({ messageId: `m${i}`, timestamp: BigInt(i), playerId: i % 2 ? "a" : "b", channelName: "g" }));
    const all = log.channel(ChatChannelType.GLOBAL_CHANNEL, "g");
    expect(all.length).toBe(CHANNEL_MAX);
    expect(all[0]!.messageId).toBe("m5");
    log.removeFrom("a");
    expect(log.channel(ChatChannelType.GLOBAL_CHANNEL, "g").every((m) => m.playerId === "b")).toBe(true);
    const key = { type: ChatChannelType.GLOBAL_CHANNEL, name: "g" };
    expect(log.seenUpTo(key)).toBe(0n);
    log.markSeen(key);
    expect(log.seenUpTo(key)).toBe(BigInt(CHANNEL_MAX + 4));
  });

  test("holds at most CHANNEL_MAX a channel (the oldest go on insert), each channel on its own, in time order", () => {
    const log = new ChatLog();
    for (let i = 0; i < CHANNEL_MAX * 2; i++) log.add(msg({ messageId: `g${i}`, timestamp: BigInt(10 + i), channelName: "g" }));
    log.add(msg({ messageId: "c0", timestamp: 1n, channelType: ChatChannelType.CLUB_CHANNEL, channelName: "c" }));
    expect(log.held).toBe(CHANNEL_MAX + 1);
    log.add(msg({ messageId: "late", timestamp: 167n, channelName: "g" })); // sent before the newest, arrives after
    const ids = log.channel(ChatChannelType.GLOBAL_CHANNEL, "g").map((m) => m.messageId);
    expect(ids.length).toBe(CHANNEL_MAX);
    expect(ids.indexOf("late")).toBe(ids.length - 3);
    expect(log.channel(ChatChannelType.CLUB_CHANNEL, "c").map((m) => m.messageId)).toEqual(["c0"]);
    const history = Array.from({ length: CHANNEL_MAX + 10 }, (_, i) => msg({ messageId: `h${i}`, timestamp: BigInt(i), channelName: "h" }));
    log.reset(history); // the history's channel is cut to its newest; the others stay
    expect(log.held).toBe(2 * CHANNEL_MAX + 1);
    expect(log.channel(ChatChannelType.GLOBAL_CHANNEL, "h")[0]!.messageId).toBe("h10");
  });

  test("onChange hears a message added and a player's messages dropped (a mute), not after it is unsubscribed", () => {
    const log = new ChatLog();
    let heard = 0;
    const stop = log.onChange(() => heard++);
    log.add(msg({ messageId: "m1", timestamp: 1n, playerId: "a" }));
    log.removeFrom("a");
    expect(heard).toBe(2);
    log.removeFrom("nobody"); // nothing dropped: nothing changed
    expect(heard).toBe(2);
    stop();
    log.add(msg({ messageId: "m2", timestamp: 2n }));
    expect(heard).toBe(2);
  });
});
