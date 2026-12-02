// Club members for the end-to-end specs that need a club of some size (a raid tier asks for a number of members under
// the server's standard rules). The club fills as a club does: new players join it over the protocol.
import { create } from "@bufbuild/protobuf";
import { ClubInviteRequestSchema, ClubInviteResponseSchema, ClubRequestSchema, ClubResponseSchema, ClubRole, FilterClubsRequestSchema, FilterClubsResponseSchema, PlayerRequestSchema, PlayerResponseSchema, SkipTutorialRequestSchema, SkipTutorialResponseSchema } from "../../src/gen/serverproto_pb";
import { Connection } from "../../src/net/connection";
import { admin, type Admin } from "./admin";

/** a level past the one clubs open at (4), so a new player may join one */
const JOIN_LEVEL = 10;
/** a club's roster limit */
const MAX_MEMBERS = 50;

/** what each new member does besides joining */
export interface Joining {
  /** the level the member is raised to (default: past the clubs' unlock level) */
  level?: number;
  /** what the member does once in the club (e.g. registers for the club's war), on its own connection */
  then?: (conn: Connection) => Promise<void>;
}

/**
 * Fills open club `clubId` (a club made with the default policy is open) with new players until `enough()` holds: each
 * logs in, skips the tutorial, is raised past the clubs' unlock level (admin API) and joins over the protocol, as a
 * player taps JOIN on an open club, then does `joining.then`. Throws when the club is full before. Returns how many joined.
 */
export async function fillClub(origin: string, clubId: string, enough: () => Promise<boolean>, joining: Joining = {}): Promise<number> {
  const api = await admin(origin, "club-members");
  for (let joined = 0; ; joined++) {
    if (await enough()) return joined;
    if (joined >= MAX_MEMBERS) throw new Error(`club ${clubId} is full and still not enough`);
    const conn = new Connection(origin);
    try {
      await conn.login(crypto.randomUUID());
      await conn.call("skip_tutorial", create(SkipTutorialRequestSchema, {}), SkipTutorialResponseSchema);
      const id = (await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!.id;
      await api.level(id, joining.level ?? JOIN_LEVEL);
      const res = await conn.call("invite_to_club", create(ClubInviteRequestSchema, { clubId }), ClubInviteResponseSchema);
      if (!res.club) throw new Error(`club ${clubId} did not take a new player at once (not open?)`);
      await joining.then?.(conn);
    } finally {
      conn.close();
    }
  }
}

/** an account a spec plays, for a setup that needs more state than a new account has */
export interface Account {
  /** a protocol connection logged in as the page's account */
  conn: Connection;
  playerId: string;
  /** the server's admin API (reads only what the setup needs to choose; the account's state comes from play) */
  admin: Admin;
}


/**
 * Joins a club as a player taps JOIN, unless the account is in one, and leaves it its leader (a leader may start the
 * club's expedition). The club is the first the club search lists that no other player
 * is in: there its server-played officers count as inactive, so the club's own rules (an active member takes over
 * the lead of a club whose officers stopped playing) make the account its leader once it is in. A club another
 * account joined first (an earlier run on the same server) is led by that account, and this
 * one would stay a member: the expedition's SELECT DIFFICULTY then says only a leader may start it.
 */
export async function joinClub({ conn, playerId, admin }: Account): Promise<void> {
  const me = (await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!;
  if (!me.clubId) {
    const { clubs } = await conn.call("filter_clubs", create(FilterClubsRequestSchema, {}), FilterClubsResponseSchema);
    const players = new Map(((await admin.get("clubs")) as { clubs: { id: string; claimed_members: number }[] }).clubs.map((c) => [c.id, c.claimed_members]));
    const club = clubs.find((c) => players.get(c.id) === 0);
    if (!club) throw new Error(`the club search lists no club without another player (${clubs.length} listed)`);
    await conn.call("invite_to_club", create(ClubInviteRequestSchema, { clubId: club.id, playerId }), ClubInviteResponseSchema);
  }
  // the club's view applies its rules (who leads); the player then carries the role the client goes by
  await conn.call("get_club", create(ClubRequestSchema, {}), ClubResponseSchema);
  const role = (await conn.call("player", create(PlayerRequestSchema, {}), PlayerResponseSchema)).player!.clubRole;
  if (role < ClubRole.CO_LEADER_ROLE) throw new Error(`the account is in its club as ${ClubRole[role]}, not its leader: another player leads it (run on a fresh server)`);
}
