// When a raid's rewards open, the raid's cinematic plays first (in the raid's own scene) and the rewards follow. The
// player has "seen" a raid's cinematic when its raid is in the list the reward chain carries: the list lives as long as
// that chain (opening one raid's chests) and is not kept anywhere, so the next time chests are opened it plays again.
// The first reward of the raid details starts the chain and its raid is the list's first entry; later rewards of the
// chain play their raid's cinematic only when their raid is not in the list yet. A raid of the non-sequential type
// (the club expedition's rewards) has none.
import { RaidType } from "../gen/serverproto_pb";

/** what the cinematic needs of a pending reward */
export interface CinematicReward {
  raidId: bigint;
  raidTitleKey: string;
  /** the scene it plays in, and the cinematic prefab ("bundle/prefab") */
  cinematicEnvironment: string;
  cinematicAsset: string;
}

/** the raid ids whose cinematic the chain showed */
export type SeenRaids = bigint[];

/** a raid with no id counts as seen */
export const seenRaid = (seen: readonly bigint[], raidId: bigint): boolean => raidId === 0n || seen.includes(raidId);

/** the cinematic plays when it is named (a scene and a cinematic) */
export const playable = (r: Pick<CinematicReward, "cinematicEnvironment" | "cinematicAsset">): boolean => !!r.cinematicEnvironment && !!r.cinematicAsset;

/**
 * Whether the chain's reward `r` shows its raid's cinematic before its chest; a raid shown is marked seen as the
 * decision is made. The rewards that open the raid details' chain do not ask: they start it with `startChain`.
 */
export function cinematicDue(r: Pick<CinematicReward, "raidId">, raidType: RaidType, seen: SeenRaids): boolean {
  if (seenRaid(seen, r.raidId) || raidType === RaidType.NON_SEQUENTIAL) return false;
  seen.push(r.raidId);
  return true;
}

/** the list a chain of a raid's rewards starts with: the first reward's raid is seen (its cinematic plays at once) */
export const startChain = (first: Pick<CinematicReward, "raidId">): SeenRaids => [first.raidId];

/** the cinematic view's heading: the raid's completion and its name */
export const cinematicHeading = (t: (key: string) => string, r: Pick<CinematicReward, "raidTitleKey">): string => `${t("RAID_COMPLETE")}${t("CLOCK_SEPARATOR")} ${t(r.raidTitleKey)}`;

/** the bundle a scene or prefab name ("bundle/…") lives in */
export const bundleOfName = (name: string): string => name.split("/")[0]!;
