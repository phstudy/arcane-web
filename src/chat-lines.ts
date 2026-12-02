// The server's system chat lines as the player reads them: a line carries its kind and a payload with a text key and
// parameters, and the client writes the line's text from them in the player's language when it arrives (a club line:
// a member joined, left, was promoted or demoted, a raid started, was won or forfeited, a war; a server-wide line; a
// Friendly Brawls post). A club line's or a server line's key the language does not know drops the line, as the
// original's chat does; a club line's parameters marked as text keys are localized themselves.
import { fromBinary } from "@bufbuild/protobuf";
import type { Loc } from "./content/loc";
import { ChatMessageType, ChatSystemMessageType, ClubAdminMsgSchema, GlobalAdminMsgSchema, LocalizeInst, SocialOpenChallengeMsgSchema, type ChatMessage } from "./gen/serverproto_pb";

type Texts = Pick<Loc, "t" | "has">;

/** a line's text from its payload (null: a key the language does not know, or a payload this client cannot read) */
function lineText(m: ChatMessage, loc: Texts): string | null {
  try {
    switch (m.systemMessageType) {
      case ChatSystemMessageType.SOCIAL_OPEN_CHALLENGE: {
        const p = fromBinary(SocialOpenChallengeMsgSchema, m.systemMessagePayload);
        return loc.t(p.msgLocKey, ...p.params);
      }
      case ChatSystemMessageType.GLOBAL_SYSTEM_MESSAGE: {
        const p = fromBinary(GlobalAdminMsgSchema, m.systemMessagePayload);
        return loc.has(p.msgLocKey) ? loc.t(p.msgLocKey, ...p.params) : null;
      }
      case ChatSystemMessageType.CLUB_SYSTEM_MESSAGE: {
        const p = fromBinary(ClubAdminMsgSchema, m.systemMessagePayload);
        if (!loc.has(p.msgLocKey)) return null;
        return loc.t(p.msgLocKey, ...p.params.map((v, i) => (p.localParam[i] === LocalizeInst.LOCALIZE_VALID ? loc.t(v) : v)));
      }
      default:
        return m.message;
    }
  } catch {
    return null;
  }
}

declare const written: unique symbol;
/**
 * A message as the chat shows it: only chatLine makes one, so every chat (the log, the feeds, the preview) draws a
 * system line's text in the player's language, never the server's payload-less text.
 */
export type ChatLine = ChatMessage & { readonly [written]: true };

/** A pushed or fetched message as the chat shows it: a system line's text written from its payload; null: dropped. */
export function chatLine(m: ChatMessage, loc: Texts): ChatLine | null {
  if (m.messageType !== ChatMessageType.SYSTEM_CHAT_MESSAGE || !m.systemMessagePayload.length) return m as ChatLine;
  const text = lineText(m, loc);
  return text ? ({ ...m, message: text } as ChatLine) : null;
}
