// A web pack: a content set baked for the browser by the web pack tool (tools/web-pack/). It holds the set's bundle
// list, gamedata and localization as they are, the baked results of every asset call under baked/<converter>/, and
// this index. Imported like a content set (importer.ts), it needs no bundles: the asset worker answers from the baked
// results (packs: bake/pack.ts). It is read only by a client of the same converter version.

/** the index's path in the pack */
export const WEB_PACK_INDEX = "web-pack.json";
/**
 * The typetree pool an app package's player data is read with (player-import.ts), taken from the set's bundles by the
 * tool (--apk): a web pack has no bundles to take them from when the player imports their app package over it.
 */
export const WEB_PACK_PLAYER_TYPES = "player-types.json";

export interface WebPackIndex {
  /** 2: baked results in packs (1: one file per result, no longer read) */
  format: 2;
  /** the converter version that baked it (tools/web-pack/converter-version.ts) */
  converter: string;
  /** every bundle of the set baked (false: a sample, --only) */
  complete: boolean;
  bundles: number;
  records: number;
  textures: number;
  /** pack files (bake/pack.ts) */
  packs: number;
  /** each baked file's (and the player types') sha256 by its path in the pack (the import checks them: a damaged pack is refused) */
  sha256: Record<string, string>;
  /** the pack holds the app package's typetree pool (WEB_PACK_PLAYER_TYPES): an app package can be imported over it */
  playerTypes: boolean;
  /** calls baked as failing (assets the set lacks, prefabs that are not views, …) */
  failedCalls: number;
}
