// Buying one passholder tier: one request however often BUY is pressed and however often the passholder screens are
// opened again while it is out (the request is the session's, RequestsInFlight); the response's delta goes to the
// session's player with the tier rewards the server paid (Session.applyPlayer keeps them for the tier-reached popup).
// A failed buy changes nothing and throws.
import { create } from "@bufbuild/protobuf";
import type { Session } from "../app";
import { BuyPassportSeasonLevelRequestSchema, BuyPassportSeasonLevelResponseSchema } from "../gen/serverproto_pb";
import { claimOnce } from "./reward-claims";
import { LIGHT_SCRIM } from "../server-requests";

/** the request key of a tier being bought (screens watch it to wait and to redraw when it ends) */
export const BUY_LEVEL = "passport level";

export async function buyPassportLevel(session: Pick<Session, "conn" | "requests" | "applyPlayer" | "player">): Promise<"bought" | "busy"> {
  const got = await claimOnce(session, BUY_LEVEL, LIGHT_SCRIM, (send) =>
    send.call("buy_passport_season_level", create(BuyPassportSeasonLevelRequestSchema, {}), BuyPassportSeasonLevelResponseSchema),
  );
  return got === "busy" ? "busy" : "bought";
}
