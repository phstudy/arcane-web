// What the club screens ask of the server, each sent once however often tapped (a second tap while one is out is
// ignored), with what the answer changes in the player applied through the session: joining (invite_to_club with the
// player's own id; a club by request only takes a request), auto join, creating (its cost and the create time), leaving
// (kick_club_member with the player's own id: the join lock it sets), promoting, demoting and kicking a member (the
// club as it is after), cancelling a join request, the club's settings. A change of club asks the server for the
// player again (Session.refresh): the new club's chat history comes with it.
import { create } from "@bufbuild/protobuf";
import type { Session } from "../app";
import {
  AutoJoinClubRequestSchema,
  AutoJoinClubResponseSchema,
  CancelClubInviteRequestSchema,
  CancelClubInviteResponseSchema,
  ClubInviteRequestSchema,
  ClubInviteResponseSchema,
  ClubRequestSchema,
  ClubResponseSchema,
  ClubRole,
  CreateClubRequestSchema,
  CreateClubResponseSchema,
  DemoteClubMemberRequestSchema,
  DemoteClubMemberResponseSchema,
  KickClubMemberRequestSchema,
  KickClubMemberResponseSchema,
  PromoteClubMemberRequestSchema,
  PromoteClubMemberResponseSchema,
  UpdateClubRequestSchema,
  UpdateClubResponseSchema,
  type Club,
  type ClubSettings,
} from "../gen/serverproto_pb";
import { joinedBy, joinedChange, leftChange } from "./clubs-data";
import { LIGHT_SCRIM_AT_ONCE, NO_SCRIM, read, sendOnce } from "../server-requests";

export async function getClub(session: Session, id: string): Promise<Club> {
  const res = await read(session, "get_club", create(ClubRequestSchema, { id }), ClubResponseSchema, NO_SCRIM);
  if (!res.club) throw new Error(`the server sent no club ${id}`);
  return res.club;
}

/** Joins (an open club) or asks to join (a club by request): "joined" puts the player in it. */
export async function joinClub(session: Session, club: Club): Promise<"joined" | "requested" | "busy"> {
  const player = await session.player();
  return sendOnce(session, "club membership", LIGHT_SCRIM_AT_ONCE, async (send) => {
    const res = await send.call("invite_to_club", create(ClubInviteRequestSchema, { clubId: club.id, playerId: player.id }), ClubInviteResponseSchema);
    if (!joinedBy(res.club, player.id)) return "requested";
    await session.applyPlayer({ club: joinedChange(res.club!, player.id) });
    await session.refresh(); // the new club's chat history
    return "joined";
  });
}

export async function autoJoinClub(session: Session): Promise<Club | "busy"> {
  const player = await session.player();
  return sendOnce(session, "club membership", LIGHT_SCRIM_AT_ONCE, async (send) => {
    const res = await send.call("autojoin_club", create(AutoJoinClubRequestSchema, {}), AutoJoinClubResponseSchema);
    if (!res.assignedClub) throw new Error("the server assigned no club");
    await session.applyPlayer({ club: joinedChange(res.assignedClub, player.id) });
    await session.refresh(); // the new club's chat history
    return res.assignedClub;
  });
}

export async function createClub(session: Session, name: string, settings: ClubSettings): Promise<Club | "busy"> {
  const player = await session.player();
  return sendOnce(session, "club membership", LIGHT_SCRIM_AT_ONCE, async (send) => {
    const res = await send.call("create_club", create(CreateClubRequestSchema, { name, settings }), CreateClubResponseSchema);
    if (!res.club) throw new Error("the server created no club");
    await session.applyPlayer({
      club: { ...joinedChange(res.club, player.id, ClubRole.LEADER_ROLE), createdTimestamp: res.createClubTimestamp },
      ...(res.inventoryDelta ? { delta: res.inventoryDelta } : {}),
    });
    await session.refresh(); // the new club's chat history
    return res.club;
  });
}

export async function leaveClub(session: Session): Promise<"left" | "busy"> {
  const player = await session.player();
  return sendOnce(session, "club membership", LIGHT_SCRIM_AT_ONCE, async (send) => {
    const res = await send.call("kick_club_member", create(KickClubMemberRequestSchema, { playerId: player.id }), KickClubMemberResponseSchema);
    await session.applyPlayer({ club: leftChange(res.joinLock) });
    await session.refresh(); // no club chat any more
    return "left" as const;
  });
}

/** Calls a join request off: "busy" while another membership request is out (nothing was sent). */
export async function cancelJoinRequest(session: Session, clubId: string): Promise<"cancelled" | "busy"> {
  const player = await session.player();
  return sendOnce(session, "club membership", LIGHT_SCRIM_AT_ONCE, async (send) => {
    await send.call("cancel_invite_to_club", create(CancelClubInviteRequestSchema, { clubId, playerId: player.id }), CancelClubInviteResponseSchema);
    return "cancelled" as const;
  });
}

export type MemberAction = "promote" | "demote" | "kick";

/** Promotes, demotes or kicks a member: the club as the server holds it after (null when it sent none). */
export async function changeMember(session: Session, action: MemberAction, playerId: string): Promise<Club | null | "busy"> {
  return sendOnce(session, `club member ${playerId}`, LIGHT_SCRIM_AT_ONCE, async (send) => {
    if (action === "promote") return (await send.call("promote_club_member", create(PromoteClubMemberRequestSchema, { playerId }), PromoteClubMemberResponseSchema)).club ?? null;
    if (action === "demote") return (await send.call("demote_club_member", create(DemoteClubMemberRequestSchema, { playerId }), DemoteClubMemberResponseSchema)).club ?? null;
    return (await send.call("kick_club_member", create(KickClubMemberRequestSchema, { playerId }), KickClubMemberResponseSchema)).club ?? null;
  });
}

/** Sends the club's new settings; the player's club avatar follows. */
export async function updateClub(session: Session, id: string, settings: ClubSettings): Promise<"busy" | void> {
  return sendOnce(session, "club settings", LIGHT_SCRIM_AT_ONCE, async (send) => {
    await send.call("update_club", create(UpdateClubRequestSchema, { id, settings }), UpdateClubResponseSchema);
    await session.applyPlayer({ club: { avatarId: settings.avatarId } });
  });
}
