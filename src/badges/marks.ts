// What the player has looked at, kept in the browser per account: the marks the badge rules read (BadgeMarks) besides
// the skins, emotes and talismans received (new-items.ts keeps those). One JSON object per account; a storage that throws or holds something else
// keeps nothing (every mark reads as not seen).
import type { BadgeMarks } from "./rules";

/** the marks as kept (ids as strings: JSON has no bigint) */
interface Kept {
  tournamentCooldownSeen?: number;
  /** store packs on offer when last told (the special offer push's ids) */
  storeAvailable?: string[];
  /** packs on offer the player has not looked at in their store tab */
  storeNew?: string[];
  clubWarRegistrationSeen?: number;
  /** the player's calendar day the club activities were last shown, "y-m-d" */
  clubActivitiesViewed?: string;
  /** epoch seconds: club item requests made up to then were seen */
  clubRequestsSeen?: number;
  /** epoch seconds the news page was last opened */
  newsOpened?: number;
  raidAttemptsViewed?: string[];
  /** arena states looked at: "<id>:active", "<id>:preview", "<id>:closed:<index>" */
  arenasViewed?: string[];
  campaignsSeen?: number[];
  /** features unlocked whose newly-unlocked mark was not cleared yet */
  newFeatures?: number[];
  /** the club dungeon (its id) last opened */
  clubDungeonSeen?: string;
}

const key = (account: string) => `arcane.badgeMarks.${account}`;

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const numbers = (v: unknown): number[] => (Array.isArray(v) ? v.filter((x): x is number => typeof x === "number") : []);
/** the ids that are whole numbers (a damaged entry is dropped) */
const bigints = (v: unknown): bigint[] => strings(v).flatMap((x) => (/^\d+$/.test(x) ? [BigInt(x)] : []));
const num = (v: unknown): number => (typeof v === "number" ? v : 0);

/** The marks of one account in a storage; every change is written at once. */
export class MarkStore {
  constructor(private readonly store: Storage | undefined) {}

  private read(account: string): Kept {
    try {
      const v = JSON.parse(this.store?.getItem(key(account)) ?? "{}") as unknown;
      return v && typeof v === "object" && !Array.isArray(v) ? (v as Kept) : {};
    } catch {
      return {};
    }
  }

  private write(account: string, k: Kept): void {
    try {
      this.store?.setItem(key(account), JSON.stringify(k));
    } catch {
      // not kept
    }
  }

  /** Changes the account's kept marks. */
  edit(account: string, fn: (k: Kept) => void): void {
    const k = this.read(account);
    fn(k);
    this.write(account, k);
  }

  /** The account's marks as the rules read them (the skins are added by the model). */
  marks(account: string): Omit<BadgeMarks, "newSkins" | "newEmotes" | "newPins"> {
    const k = this.read(account);
    return {
      tournamentCooldownSeen: num(k.tournamentCooldownSeen),
      storeNew: new Set(bigints(k.storeNew)),
      clubWarRegistrationSeen: num(k.clubWarRegistrationSeen),
      clubActivitiesViewed: typeof k.clubActivitiesViewed === "string" ? k.clubActivitiesViewed : "",
      clubRequestsSeen: num(k.clubRequestsSeen),
      newsOpened: num(k.newsOpened),
      raidAttemptsViewed: new Set(strings(k.raidAttemptsViewed)),
      arenasViewed: new Set(strings(k.arenasViewed)),
      campaignsSeen: new Set(numbers(k.campaignsSeen)),
      newFeatures: new Set(numbers(k.newFeatures)),
      clubDungeonSeen: typeof k.clubDungeonSeen === "string" ? k.clubDungeonSeen : "",
    };
  }
}

/**
 * The store's packs on offer changed (the special offer push lists them): a pack not on offer before is new until its
 * tab is looked at; a new pack no longer on offer is dropped.
 */
export function offerPacks(k: Kept, ids: readonly bigint[]): void {
  const before = new Set(strings(k.storeAvailable));
  const now = new Set(ids.map(String));
  const fresh = new Set(strings(k.storeNew).filter((id) => now.has(id)));
  for (const id of now) if (!before.has(id)) fresh.add(id);
  k.storeAvailable = [...now];
  k.storeNew = [...fresh];
}

/**
 * What is still there to be seen: the raid attempts, the arenas and the campaigns the server and the tables list now.
 * A mark of something no longer listed is dropped, so the lists do not grow for as long as the account is played; what
 * is not given (not fetched) is kept as it is.
 */
export interface LiveMarks {
  raidAttempts?: ReadonlySet<string>;
  arenas?: ReadonlySet<string>;
  campaigns?: ReadonlySet<number>;
}

export function pruneMarks(k: Kept, live: LiveMarks): void {
  if (live.raidAttempts && k.raidAttemptsViewed) k.raidAttemptsViewed = k.raidAttemptsViewed.filter((id) => live.raidAttempts!.has(id));
  if (live.arenas && k.arenasViewed) k.arenasViewed = k.arenasViewed.filter((key) => live.arenas!.has(key.split(":")[0]!));
  if (live.campaigns && k.campaignsSeen) k.campaignsSeen = k.campaignsSeen.filter((id) => live.campaigns!.has(id));
}

/** Adds strings to a kept list (as a set). */
export function addTo(list: string[] | undefined, ...items: string[]): string[] {
  return [...new Set([...(list ?? []), ...items])];
}

export type { Kept as KeptMarks };
