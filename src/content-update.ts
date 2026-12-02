// The game's content update, run as the game runs it on a change of screen, before the next screen is made (Nav waits
// for it): at most once every five minutes (real time), not on the way into a battle against another player or a
// squad select (screens whose factories say `keepsContent`, nav.ts keepingContent), and always on the next change once
// something forces it (a change of language, the server found under maintenance).
// - First the server's status: under maintenance, its dialog shows (RETRY starts the game over), the next change forces
//   a full update, and nothing else runs. A status the server does not answer is not maintenance.
// - Then the metadata, asked again. The served gamedata of its gamedata version is read again (the passholder
//   seasons, content/served-seasons.ts; later asks take it) when that version changed or the update is forced; the
//   bundle version it names is compared with the one the session started with (the content set stays the player's
//   own: the server sends no game files, so a new one is only noted).
// - A failed update ends in the fatal dialog: the server refusing this client's version says an update is required,
//   anything else says the connection failed; either button starts the game over.
// Every change of screen then runs the day's jobs, the update or not: when the update brought new gamedata or the
// player's day has ended, the player is asked for again; else, when the tournament's payout time has passed, the
// prizes due are asked for. The next screen waits for these too.
import type { Session } from "./app";
import type { MetadataResponse, Player, ServerMaintenanceModeDynamicMessage } from "./gen/serverproto_pb";
import { ResponseCode } from "./gen/serverproto_pb";
import { RpcFailed } from "./net/connection";
import { maintenanceText } from "./screens/maintenance";
import { reloadSeasonWindows } from "./screens/passport-season";
import { forgetServedStamps } from "./screens/stamps-data";

/** real seconds between two content updates on changes of screen */
export const UPDATE_CONTENT_THROTTLE_S = 300;

/** what an update found (flags) */
export const ContentResult = { UpToDate: 0, Error: 1, InvalidClientVersion: 2, NewGamedata: 4, NewLocalization: 8, NewAssets: 16 } as const;

/** the fatal dialog an update ends in */
export type ContentFailure = "connection" | "clientVersion";

export interface ContentUpdateHost {
  /** the maintenance dialog over everything, saying `text` */
  maintenance(text: string): void;
  /** the fatal dialog */
  fatal(failure: ContentFailure): void;
  /** real seconds on a monotonic clock */
  now(): number;
  /** the server's status (its maintenance JSON); null when it does not answer one */
  status(): Promise<Partial<Record<"UnderMaintenance" | "MaintenanceDuration" | "MessageOverride" | "RawMessageOverride", unknown>> | null>;
  log(e: unknown): void;
  /** the shared player as fetched so far (none yet: no day's jobs) */
  player(): Pick<Player, "dayEndTimestamp" | "kothPayoutTimestamp"> | undefined;
  /** the time, epoch seconds (the player's day and payout ends are epoch seconds) */
  clock(): number;
  /** asks the server for the player again (the shared player takes it) */
  refreshPlayer(): Promise<void>;
  /** asks the server for the tournament prizes due (the player takes the next payout time) */
  kothPayout(): Promise<void>;
}

type UpdateSession = Pick<Session, "conn" | "assets" | "gamedata" | "loc">;

/** a screen's say in the update (its factory's, as the update runs before the screen is made): it keeps the content as it is on the way into it */
export interface ContentScreen {
  readonly keepsContent?: true;
}

export class ContentUpdates {
  /** real seconds from which a change of screen runs the update */
  private nextAt = 0;
  private forced = false;
  /** the next change of screen fetches the player again */
  private playerForced = false;
  private gamedataVersion: string;
  private readonly bundleVersion: string;
  private running: Promise<number> | null = null;

  constructor(
    private readonly session: UpdateSession,
    private readonly host: ContentUpdateHost,
    /** the metadata the session started with */
    started: Pick<MetadataResponse, "gamedataVersion" | "bundleVersion">,
  ) {
    this.gamedataVersion = started.gamedataVersion;
    this.bundleVersion = started.bundleVersion;
  }

  /** The next change of screen fetches the player again (with the day's jobs), whatever the day (an expired card tapped). */
  playerNext(): void {
    this.playerForced = true;
  }

  /** The next change of screen runs a full update, whatever the screen and the time (a change of language). */
  forceNext(): void {
    this.forced = true;
    this.nextAt = 0;
  }

  /**
   * A change of screen to `to`: the update when due, then the day's jobs (the update's result, UpToDate when it did not
   * run); null when neither has anything to do.
   */
  screenChanged(to: ContentScreen): Promise<number> | null {
    const due = (this.host.now() >= this.nextAt && !to.keepsContent) || this.forced;
    if (due) this.nextAt = this.host.now() + UPDATE_CONTENT_THROTTLE_S;
    if (!due && !this.dayJobDue() && !this.playerForced) return null;
    return (async () => {
      const result = due ? await this.run() : ContentResult.UpToDate;
      await this.dayJobs(result).catch((e: unknown) => this.host.log(e));
      return result;
    })();
  }

  /** the player's day has ended, and the tournament's payout time has passed (each strictly before now) */
  private ended(): { day: boolean; payout: boolean } {
    const p = this.host.player();
    const now = this.host.clock();
    return { day: !!p && Number(p.dayEndTimestamp) < now, payout: !!p && Number(p.kothPayoutTimestamp) < now };
  }

  private dayJobDue(): boolean {
    const e = this.ended();
    return e.day || e.payout;
  }

  private async dayJobs(result: number): Promise<void> {
    const e = this.ended();
    const forced = this.playerForced;
    this.playerForced = false;
    if (result & ContentResult.NewGamedata || e.day || forced) await this.host.refreshPlayer();
    else if (e.payout) await this.host.kothPayout();
  }

  /** Runs the update now (one at a time); its result. */
  run(): Promise<number> {
    return (this.running ??= this.update().finally(() => (this.running = null)));
  }

  private async update(): Promise<number> {
    const status = await this.host.status().catch(() => null);
    if (status?.UnderMaintenance) {
      this.forced = true;
      const push: Pick<ServerMaintenanceModeDynamicMessage, "underMaintenance" | "rawMessageOverride" | "messageOverride" | "maintenanceDuration"> = {
        underMaintenance: true,
        maintenanceDuration: String(status.MaintenanceDuration ?? ""),
        messageOverride: String(status.MessageOverride ?? ""),
        rawMessageOverride: String(status.RawMessageOverride ?? ""),
      };
      this.host.maintenance(maintenanceText(push, this.session.loc) ?? "");
      return ContentResult.UpToDate;
    }
    const force = this.forced;
    this.forced = false;
    let result: number = ContentResult.UpToDate;
    try {
      const meta = await this.session.conn.meta();
      if (force || meta.gamedataVersion !== this.gamedataVersion) {
        await reloadSeasonWindows(this.session, meta.gamedataVersion || undefined);
        forgetServedStamps(this.session); // read again from the new gamedata when next asked for
        this.gamedataVersion = meta.gamedataVersion;
        result |= ContentResult.NewGamedata;
      }
      if (meta.bundleVersion !== this.bundleVersion) {
        result |= ContentResult.NewAssets;
        console.warn(`the server's bundles are now version ${meta.bundleVersion}; this content set is ${this.bundleVersion}`);
      }
    } catch (e) {
      this.host.log(e);
      result = ContentResult.Error | (e instanceof RpcFailed && e.code === ResponseCode.INVALID_CLIENT_VERSION ? ContentResult.InvalidClientVersion : 0);
      this.host.fatal(result & ContentResult.InvalidClientVersion ? "clientVersion" : "connection");
    }
    return result;
  }
}
