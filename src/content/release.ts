// The content release this client plays, and the pins of the files it reads. The pins have one owner, the release
// file of the server the client plays on (arcane-server content/clients/<name>.json): the server answers them at
// RELEASE_PATH, and the imported set is checked against that answer (on import when the server answers, and on every
// connect), so a server that rebuilt its localization needs no new client. As the server serves a phone, only the
// bundle list, the gamedata and English must be as pinned; a language that is not (an older import) shows in English.
import { GAMEDATA_JSON_PATH, GAMEDATA_PATH, locPath, METADATA_PATH } from "./layout";

export const RELEASE_NAME = "v29";
export const FALLBACK_LANGUAGE = "English";
/** where a server answers the pins of the release it serves (GET, JSON) */
export const RELEASE_PATH = "/web/release";

export interface ReleasePins {
  /** the release's name (the server's release file) */
  release: string;
  /** asset_bundle_metadata.json (the bundle list) */
  metadataSha256: string;
  /** gamedata/gamedata-static.bin */
  gamedataSha256: string;
  /** gamedata/gamedata-static.json (flatc form; optional in an import, pinned when present) */
  gamedataJsonSha256: string;
  /** localization/Loc_<Language>.txt by language */
  localizationSha256: Record<string, string>;
}

/** the sha256 of an imported set's pinned files, by their path in the set */
export type SetHashes = Record<string, string>;

const SHA256 = /^[0-9a-f]{64}$/;

/** The server's answer at RELEASE_PATH as pins; throws, saying what is wrong, for anything else. */
export function parseReleasePins(json: unknown): ReleasePins {
  if (typeof json !== "object" || json === null) throw new Error("the server's answer is not the release's pins");
  const o = json as Record<string, unknown>;
  const sha = (key: string, v: unknown): string => {
    if (typeof v !== "string" || !SHA256.test(v)) throw new Error(`the release's pins: ${key} is not a sha256`);
    return v;
  };
  if (typeof o.release !== "string" || !o.release) throw new Error("the release's pins: release is not a name");
  const loc = o.localization_sha256;
  if (typeof loc !== "object" || loc === null) throw new Error("the release's pins: localization_sha256 is not a map");
  const localizationSha256: Record<string, string> = {};
  for (const [language, v] of Object.entries(loc)) localizationSha256[language] = sha(`localization_sha256.${language}`, v);
  if (!(FALLBACK_LANGUAGE in localizationSha256)) throw new Error(`the release's pins: no ${FALLBACK_LANGUAGE} localization`);
  return {
    release: o.release,
    metadataSha256: sha("metadata_sha256", o.metadata_sha256),
    gamedataSha256: sha("gamedata_sha256", o.gamedata_sha256),
    gamedataJsonSha256: sha("gamedata_json_sha256", o.gamedata_json_sha256),
    localizationSha256,
  };
}

/** The pins of the release the server at `base` serves; throws when it does not answer them. */
export async function fetchReleasePins(base: string, fetchFn: (url: string) => Promise<Response> = (url) => fetch(url, { cache: "no-cache" })): Promise<ReleasePins> {
  const res = await fetchFn(`${base}${RELEASE_PATH}`);
  if (!res.ok) throw new Error(`the server did not answer its release (HTTP ${res.status})`);
  return parseReleasePins(await res.json());
}

/** The files every set must have, whatever the release: its problems (none when all are there). */
export function missingRequired(hashes: SetHashes): string[] {
  const required: [string, string][] = [
    [METADATA_PATH, "bundle list"],
    [GAMEDATA_PATH, "gamedata"],
    [locPath(FALLBACK_LANGUAGE), "localization"],
  ];
  return required.filter(([path]) => hashes[path] === undefined).map(([path, what]) => `missing ${what} ${path}`);
}

export interface ReleaseFit {
  /** why the set cannot be played on the release (none: it can) */
  problems: string[];
  /** the release's languages the set has exactly as pinned; the others show in English */
  languages: Set<string>;
}

/** How an imported set (its pinned files' hashes) fits the release of the pins. */
export function releaseFit(hashes: SetHashes, pins: ReleasePins): ReleaseFit {
  const problems: string[] = [];
  if (pins.release !== RELEASE_NAME) problems.push(`the server serves release ${pins.release}, this client plays ${RELEASE_NAME}`);
  problems.push(...missingRequired(hashes));
  const pinned: [string, string, string][] = [
    [METADATA_PATH, pins.metadataSha256, "bundle list"],
    [GAMEDATA_PATH, pins.gamedataSha256, "gamedata"],
    [GAMEDATA_JSON_PATH, pins.gamedataJsonSha256, "gamedata JSON"],
    [locPath(FALLBACK_LANGUAGE), pins.localizationSha256[FALLBACK_LANGUAGE]!, "localization"],
  ];
  for (const [path, want, what] of pinned) {
    const got = hashes[path];
    if (got !== undefined && got !== want) problems.push(`${what} ${path} is not the release's (sha256 differs)`);
  }
  const languages = new Set(Object.entries(pins.localizationSha256).filter(([language, want]) => hashes[locPath(language)] === want).map(([language]) => language));
  return { problems, languages };
}
