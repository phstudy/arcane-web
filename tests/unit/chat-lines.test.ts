import { create, toBinary } from "@bufbuild/protobuf";
import { describe, expect, test } from "vitest";
import { chatLine } from "../../src/chat-lines";
import { Loc } from "../../src/content/loc";
import { ChatMessageSchema, ChatMessageType, ChatSystemMessageType, ClubAdminMsgSchema, GlobalAdminMsgSchema, LocalizeInst, SocialOpenChallengeMsgSchema } from "../../src/gen/serverproto_pb";

const loc = new Loc(
  new Map([
    ["SOCIAL_PVP_OPEN_CHALLENGE", "{0} is looking for Friendly Brawls."],
    ["CLUB_ADMIN_MSG_RAID_STARTED", "{0} HAS STARTED A {1} {2} RAID!"],
    ["RAID_DIFFICULTY_HARD", "HARD"],
    ["SERVER_NOTE", "Back at {0}"],
  ]),
);
const line = (type: ChatSystemMessageType, payload: Uint8Array) =>
  create(ChatMessageSchema, { messageType: ChatMessageType.SYSTEM_CHAT_MESSAGE, message: "server text", systemMessageType: type, systemMessagePayload: payload });

describe("system chat lines", () => {
  test("a club line's text comes from its key, its parameters marked as keys localized", () => {
    const p = toBinary(ClubAdminMsgSchema, create(ClubAdminMsgSchema, { msgLocKey: "CLUB_ADMIN_MSG_RAID_STARTED", params: ["bob", "RAID_DIFFICULTY_HARD", "Jafar"], localParam: [LocalizeInst.LOCALIZE_INVALID, LocalizeInst.LOCALIZE_VALID, LocalizeInst.LOCALIZE_INVALID] }));
    expect(chatLine(line(ChatSystemMessageType.CLUB_SYSTEM_MESSAGE, p), loc)?.message).toBe("bob HAS STARTED A HARD Jafar RAID!");
  });

  test("a server line and a Friendly Brawls post take their keys' texts", () => {
    expect(chatLine(line(ChatSystemMessageType.GLOBAL_SYSTEM_MESSAGE, toBinary(GlobalAdminMsgSchema, create(GlobalAdminMsgSchema, { msgLocKey: "SERVER_NOTE", params: ["10:00"] }))), loc)?.message).toBe("Back at 10:00");
    expect(chatLine(line(ChatSystemMessageType.SOCIAL_OPEN_CHALLENGE, toBinary(SocialOpenChallengeMsgSchema, create(SocialOpenChallengeMsgSchema, { msgLocKey: "SOCIAL_PVP_OPEN_CHALLENGE", params: ["bob"] }))), loc)?.message).toBe("bob is looking for Friendly Brawls.");
  });

  test("a club or server line whose key the language lacks is dropped; a player's message and a line without payload stay as they are", () => {
    expect(chatLine(line(ChatSystemMessageType.CLUB_SYSTEM_MESSAGE, toBinary(ClubAdminMsgSchema, create(ClubAdminMsgSchema, { msgLocKey: "NOPE" }))), loc)).toBeNull();
    expect(chatLine(line(ChatSystemMessageType.GLOBAL_SYSTEM_MESSAGE, toBinary(GlobalAdminMsgSchema, create(GlobalAdminMsgSchema, { msgLocKey: "NOPE" }))), loc)).toBeNull();
    const hi = create(ChatMessageSchema, { message: "hi" });
    expect(chatLine(hi, loc)).toBe(hi);
    expect(chatLine(line(ChatSystemMessageType.CLUB_SYSTEM_MESSAGE, new Uint8Array()), loc)?.message).toBe("server text");
  });
});
