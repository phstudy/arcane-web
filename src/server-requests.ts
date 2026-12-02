// How the screens ask the server: the one place they send requests. The session's connection is bound here
// (bindConnection) and its own `conn` offers no call, so nothing else can send (lint backstop: no `.conn.call` /
// `.conn.remoteBattleStart`, no cast or computed access to `conn`, no `requests.begin` / `requests.end` outside this
// module and src/net).
//
// - read(): a request that is safe to resend (READ_ONLY_RPCS: a lobby, a list, a status); sent as is, again whenever
//   asked.
// - sendOnce(): a request that changes the player on the server (spends, claims, joins, starts a battle, saves a
//   setting). It goes out once under a key however often its button is tapped and however often its screen is opened
//   again: the key stays out (RequestsInFlight, kept by the session) until the work is done (the response applied,
//   the screen redrawn); a second send under the same key meanwhile sends nothing and gets "busy".
//
// Every request names the loading scrim it shows while it is out (RequestScrim, a required argument of each helper):
// the scrim the original shows at the same request, or NO_SCRIM where it shows none. The session's scrims draw it
// (bindConnection); it ends when the request (sendOnce: its work) settles.
import type { DescMessage, Message, MessageShape } from "@bufbuild/protobuf";
import type { BattleTicket } from "./net/connection";
import type { RequestsInFlight } from "./requests-in-flight";

/**
 * The RPCs that are safe to resend: read() takes these alone, everything else goes out through sendOnce(). Some answer
 * with a payout that was due (an inventory delta) or save a lazy roll on the server; the server settles those once.
 */
export const READ_ONLY_RPCS = [
  "campaign_detail",
  "campaign_map_detail",
  "club_activities",
  "club_dungeon",
  "club_dungeon_doors",
  "club_dungeon_status",
  "club_leaderboard",
  "club_member_leaderboard",
  "club_war",
  "club_war_club_defenses",
  "club_war_node_detail",
  "club_war_rewards",
  "club_war_tiered_rewards",
  "count_unread_inbox_messages",
  "filter_clubs",
  "find_player",
  "friends_list",
  "friends_list_invite_url",
  "get_blocked_users",
  "get_club",
  "get_club_contributions",
  "get_club_invites",
  "get_club_item_inventory",
  "get_club_raid_leaderboard_rank",
  "get_current_leaderboard_challenges",
  "get_current_limited_time_arenas",
  "get_daily_events",
  "get_daily_login",
  "get_event_milestone_contributions",
  "get_event_milestone_rewards",
  "get_expedition_boss_leaderboard",
  "get_expedition_definition",
  "get_expedition_leaderboard",
  "get_expedition_progress",
  "get_expedition_status",
  "get_floor_layout",
  "get_inbox_messages",
  "get_leaderboard_challenge_club_leaderboard",
  "get_leaderboard_challenge_global_leaderboard",
  "get_leaderboard_challenge_leaderboard",
  "get_limited_time_arena_statuses",
  "get_marked_rooms",
  "get_pending_raid_rewards",
  "get_player_club_support_status",
  "get_raid_club_members_damage",
  "get_raid_leaderboard",
  "get_raid_status",
  "get_raid_tiers_status",
  "get_room_info",
  "get_scheduled_events",
  "home",
  "home_battle_select",
  "home_club_donations",
  "home_club_dungeon_status",
  "home_club_invites",
  "home_club_war",
  "home_daily_events",
  "home_friends",
  "home_get_raid_statuses",
  "home_koth",
  "home_lta_statuses",
  "home_raid_pending_rewards",
  "home_scheduled_events",
  "home_tower_status",
  "item_find",
  "koth_battle_history",
  "koth_lobby",
  "koth_rank_reward_preview",
  "leaderboard",
  "maxed_units_and_spells",
  "player",
  "player_profile",
  "pvp_lobby",
  "pvp_rank_reward_preview",
  "shipments",
  "social_pvp_challenges",
  "stamp_status",
  "store",
  "get_carousel_items",
  "store_item",
  "store_item_info",
  "sync_quest_chapters",
  "tower",
  "tower_status",
] as const;

export type ReadOnlyRpc = (typeof READ_ONLY_RPCS)[number];

/**
 * The loading scrim a request shows while it is out, as the original's request asks for it: its options (light unless
 * heavy; revealed after the scrim's delay unless immediate; the backdrop scrim under it), or null for none.
 */
export type RequestScrim = Readonly<{ immediate?: boolean; heavy?: boolean; backdrop?: boolean }> | null;

/** the original's request scrim without options: the light scrim, revealed after its delay */
export const LIGHT_SCRIM: RequestScrim = Object.freeze({});
/** the light scrim at full opacity at once (the original's immediate option) */
export const LIGHT_SCRIM_AT_ONCE: RequestScrim = Object.freeze({ immediate: true });
/** the original shows no scrim at this request (a screen's own load under the change of screen's scrim, a background refresh, a local lock) */
export const NO_SCRIM: RequestScrim = null;

/** what draws the requests' scrims: shows one, the returned function ends it */
export interface RequestScrims {
  request(options: NonNullable<RequestScrim>): () => void;
}

/** what the requests need of the connection */
export interface Caller {
  call<S extends DescMessage>(rpc: string, req: Message, resSchema: S): Promise<MessageShape<S>>;
}

/**
 * The RPCs that change nothing of the player and that the player may send again while one is out (a chat message
 * each time SEND is tapped): sendEach() takes these alone, without a lock.
 */
export const REPEATABLE_RPCS = ["send_message"] as const;

export type RepeatableRpc = (typeof REPEATABLE_RPCS)[number];

/** what sendOnce's work sends with: an RPC, or a battle start through the remote battle route */
export interface Sender extends Caller {
  remoteBattleStart<S extends DescMessage>(req: Message, rpc: string, resSchema: S): Promise<{ response: MessageShape<S>; ticket: BattleTicket }>;
}

/** what sendOnce needs of the session (its connection is bound with bindConnection) */
export interface RequestOwner {
  readonly requests: RequestsInFlight;
}

/** the connections of the sessions (and the test stand-ins) that send: only this module calls them */
const senders = new WeakMap<object, Sender>();
/** the scrims each session's requests show (none bound: drawn nowhere) */
const scrimsOf = new WeakMap<object, RequestScrims>();

/** Binds a session to the connection its requests go out on and the scrims they show (the session does it when it is made). */
export function bindConnection(owner: RequestOwner, conn: Sender, scrims?: RequestScrims): void {
  senders.set(owner, conn);
  if (scrims) scrimsOf.set(owner, scrims);
  else scrimsOf.delete(owner);
}

/** Runs `send` with `scrim` shown while it is out. */
async function withScrim<T>(owner: object, scrim: RequestScrim, send: () => Promise<T>): Promise<T> {
  const end = scrim ? scrimsOf.get(owner)?.request(scrim) : undefined;
  try {
    return await send();
  } finally {
    end?.();
  }
}

function senderOf(owner: object): Sender {
  const s = senders.get(owner);
  if (!s) throw new Error("no connection bound to this session (bindConnection)");
  return s;
}

/** A request that is safe to resend: sent as is (a second one while the first is out goes out too), with its scrim. */
export function read<S extends DescMessage>(owner: object, rpc: ReadOnlyRpc, req: Message, resSchema: S, scrim: RequestScrim): Promise<MessageShape<S>> {
  const send = senderOf(owner);
  return withScrim(owner, scrim, () => send.call(rpc, req, resSchema));
}

/** A request the player may send again while one is out (REPEATABLE_RPCS): each goes out, with its scrim. */
export function sendEach<S extends DescMessage>(owner: object, rpc: RepeatableRpc, req: Message, resSchema: S, scrim: RequestScrim): Promise<MessageShape<S>> {
  const send = senderOf(owner);
  return withScrim(owner, scrim, () => send.call(rpc, req, resSchema));
}

/**
 * Runs `work` (which sends the request that changes the player with `send`, applies what came back and redraws)
 * unless a request under `key` is out: "busy" then, and nothing is sent (no scrim). The key is out, and `scrim` shown,
 * until `work` settles; a failed `work` rejects, and the next send under the key goes out again.
 */
export async function sendOnce<T>(owner: RequestOwner, key: string, scrim: RequestScrim, work: (send: Sender) => Promise<T>): Promise<T | "busy"> {
  const send = senderOf(owner);
  if (!owner.requests.begin(key)) return "busy";
  try {
    return await withScrim(owner, scrim, () => work(send));
  } finally {
    owner.requests.end(key);
  }
}
