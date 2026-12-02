// Which of home's tile requests the game sends for a player: each only while the feature it feeds is unlocked, the
// club ones only in a club (the game builds its home request this way, so a tile whose feature is locked keeps the
// view's own placeholder texts and its lock). Home's tile reads and the badge feeds ask here before they read.
import type { Player } from "../gen/serverproto_pb";
import { featureId, featureUnlocked } from "../content/lockable-features";

interface Gate {
  /** the lockable feature (gamedata name) that must be unlocked */
  feature?: string;
  /** asked only while the player is in a club */
  club?: true;
  /** a part of the home request (sent as `home` with that part), not a request of its own */
  inHome?: true;
}

export const HOME_REQUEST_GATES = {
  home_daily_events: { feature: "DAILY_EVENTS" },
  home_scheduled_events: { feature: "SCHEDULED_EVENTS" },
  home_tower_status: { feature: "TOWER" },
  home_club_dungeon_status: { club: true },
  home_club_donations: { club: true },
  home_club_war: { club: true, feature: "CLUB_WAR" },
  home_club_invites: { feature: "CLUBS" },
  home_koth: { feature: "KOTH" },
  home_friends: { feature: "FRIENDS" },
  home_get_raid_statuses: { feature: "RAIDS" },
  home_raid_pending_rewards: { feature: "RAIDS" },
  home_lta_statuses: { feature: "LIMITED_TIME_ARENA" },
  /** the store's part of the home request (the game asks it only inside home) */
  home_store: { feature: "STORE", inHome: true },
  home_battle_select: {},
} as const satisfies Record<string, Gate>;

export type HomeRequest = keyof typeof HOME_REQUEST_GATES;

/** Whether home asks the server for `rpc` for this player. */
export function homeAsks(p: Pick<Player, "clubId" | "unlockedFeatures" | "disabledFeatures">, rpc: HomeRequest): boolean {
  const g: Gate = HOME_REQUEST_GATES[rpc];
  if (g.club && !p.clubId) return false;
  return !g.feature || featureUnlocked(p, featureId(g.feature));
}
