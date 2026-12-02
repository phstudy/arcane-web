// A deep link the page is opened with (`?link=<uri>`), followed when home is first entered, as the game follows the
// link it was launched with: the uri's host must be "deeplink" (any scheme), its path names the location (the game's
// location name, or its number) and its query the location's parameter, e.g. `?link=app://deeplink/Campaign`. The link
// is taken once, whether or not home follows it (it leaves the address bar).
import { DeepLink } from "./deep-link";

/** the game's deep link locations by name */
export const DEEP_LINK_LOCATIONS: Readonly<Record<string, number>> = {
  ...DeepLink,
  // a location of the game data with no handler in the game (a link to it opens nothing)
  SorcererTome: 30,
};

export interface EntryLink {
  location: number;
  param: string;
}

/** The location and parameter of a deep link uri; null when it is not one (no "deeplink" host, no location). */
export function parseDeepLinkUri(uri: string): EntryLink | null {
  // an absolute uri: scheme://host/path?query
  const m = /^[a-z][a-z0-9+.-]*:\/\/([^/?#]*)([^?#]*)(\?[^#]*)?/i.exec(uri.trim());
  if (!m || m[1]!.toLowerCase() !== "deeplink") return null;
  const path = m[2]!.replace(/^\/+/, "");
  if (!path) return null;
  const location = /^\d+$/.test(path) ? Number(path) : (DEEP_LINK_LOCATIONS[path] ?? 0);
  if (!location) return null;
  return { location, param: (m[3] ?? "").replace(/^\?+/, "") };
}

let pending: EntryLink | null | undefined;

/** The link the page was opened with, once (later calls: null); it is removed from the address bar. */
export function takeEntryDeepLink(where: Pick<Location, "search" | "href"> | undefined = globalThis.location): EntryLink | null {
  if (pending === undefined) {
    const raw = where ? new URLSearchParams(where.search).get("link") : null;
    pending = raw ? parseDeepLinkUri(raw) : null;
    if (raw && where) {
      try {
        const u = new URL(where.href);
        u.searchParams.delete("link");
        globalThis.history?.replaceState(globalThis.history.state, "", u.toString());
      } catch {
        // the address stays
      }
    }
  }
  const out = pending;
  pending = null;
  return out;
}
