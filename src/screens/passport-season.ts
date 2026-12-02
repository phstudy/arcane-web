// The session's passholder season: the seasons' windows as the server serves them (its gamedata delta, asked for once
// per session, and again by a content update, and read in the asset worker), with the gamedata rows, giving the season active now. A session whose
// server serves no delta uses the content set's own windows (seasons long past: none active).
import type { Session } from "../app";
import type { Gamedata } from "../content/gamedata";
import type { SeasonWindow } from "../content/served-seasons";
import { activeSeason, PASSPORT_TABLES, type Season } from "./passport-data";

type SeasonSession = Pick<Session, "conn" | "assets" | "gamedata">;

const windows = new WeakMap<object, Promise<SeasonWindow[]>>();

/**
 * The served seasons' windows, once per session. A delta that does not fit the content set (another gamedata) is
 * kept as the session's answer, logged once: the passholder screens say why instead of reading 5 MB again on every
 * home entry. A failed fetch of the delta is not kept: the next ask tries again.
 */
export function seasonWindows(session: SeasonSession): Promise<SeasonWindow[]> {
  return windows.get(session) ?? fetchWindows(session);
}

/**
 * The served seasons' windows read again (the content update: `version` the metadata's gamedata version); later asks
 * take these. Resolves once they are read; rejects when the fetch failed (a delta that does not fit is kept as with the first read).
 */
export async function reloadSeasonWindows(session: SeasonSession, version?: string): Promise<void> {
  // a delta that does not fit the content set is the passholder screens' to say; a failed fetch is the caller's
  await fetchWindows(session, version).catch((e: unknown) => {
    if (!(e instanceof DeltaMismatch)) throw e;
  });
}

/** the served gamedata delta does not fit the content set's gamedata */
class DeltaMismatch extends Error {}

function fetchWindows(session: SeasonSession, version?: string): Promise<SeasonWindow[]> {
  const fetched = session.conn.gamedataDelta(version);
  const w = fetched.then((delta) =>
    session.assets.seasonWindows(delta).catch((e: unknown) => {
      console.warn("passholder seasons:", e);
      throw new DeltaMismatch(`the server's passholder seasons do not fit this content set (${e instanceof Error ? e.message : String(e)})`);
    }),
  );
  // a failed fetch is not kept (unless a later read replaced it)
  fetched.catch(() => windows.get(session) === w && windows.delete(session));
  w.catch(() => {}); // kept (see above); each caller sees the failure
  windows.set(session, w);
  return w;
}

/** The season active at `now` (epoch seconds), with the gamedata it was read from. */
export async function currentSeason(session: SeasonSession, now: number): Promise<{ season: Season | null; gd: Gamedata }> {
  const [gd, w] = await Promise.all([session.gamedata(...PASSPORT_TABLES), seasonWindows(session)]);
  return { season: activeSeason(gd.table("passportSeason"), w, now), gd };
}
