// The content set's plain values the main thread uses as well as the asset worker: model and bundle names, the battle
// camera's composer defaults. No decoder code: screens import these as values (src/content's other modules only as
// types; the lint boundary keeps the decoders in the worker).
import type { VisualSequence } from "./visuals";

/**
 * The 3D parts of the unit screens' stages (content/prefab-part.ts): what stands under a view's model marker (the
 * pedestal and the card behind the unit), by view bundle, prefab and path. The unit's tier effect prefab (the light
 * shafts, game data's unitTierVisualDef) stands there too: its bundles start with STAGE_EFFECT_PREFIX.
 */
export const STAGE_PARTS: Record<string, { prefab: string; path: string }> = {
  ui_view_unitdetailsview: { prefab: "unitdetailsview", path: "World Space/Camera/Unit Marker" },
  ui_view_abilityupgradeview: { prefab: "abilityupgradeview", path: "World Space/SpellHolder/Unit Marker" },
  ui_view_unitgearview: { prefab: "unitgearview", path: "World/Unit Marker" },
};
export const STAGE_EFFECT_PREFIX = "bundle_collections_vfx_";

/** the squad select's 3D stage (content/squad-scene.ts) */
export const SQUAD_SCENE_BUNDLE = "env_squad_select";
/** the expedition floor select scene (Assets.expeditionFloorScene) */
export const EXPEDITION_FLOOR_SCENE = "env_expedition_floor_select";
/** the floor select's scene before the club's expedition was entered (its difficulty chosen, its door opened) */
export const EXPEDITION_DIFFICULTY_SCENE = "env_expedition_difficulty_select";
/** the scenes the unit screens load under their views (no renderers: their RenderSettings light the stage) */
export const UNIT_DETAILS_SCENE_BUNDLE = "env_unit_details_view";
export const ABILITY_UPGRADE_SCENE_BUNDLE = "env_ability_upgrade_view";
export const SORCERER_STONE_SCENE_BUNDLE = "env_sorcerer_stone_view";
export const UNIT_GEAR_SCENE_BUNDLE = "env_unit_gear_view";

/** the model shown for a unit whose game data names none */
export const FALLBACK_UNIT = "unit_fallback/fallback_unit";

/** The bundle of an asset id "<bundle>/<prefab>"; an empty id stands for the fallback model. */
export function unitBundleOf(assetId: string): string {
  return (assetId || FALLBACK_UNIT).split("/")[0]!;
}

/** The skins of a unit's game data row, as far as the model choice needs them. */
interface SkinRow {
  skinItemId?: number | bigint | string;
  prefab?: string;
}

/**
 * The detailed model (roster and unit screens) of a unit: the prefab of the skin it displays (its skin item id), else
 * the unit's own `prefab`, else the fallback model.
 */
export function detailPrefab(unit: { prefab?: string; skins?: readonly SkinRow[] }, skinItemId: number | bigint = 0): string {
  const skin = BigInt(skinItemId) ? unit.skins?.find((s) => s.skinItemId !== undefined && BigInt(s.skinItemId) === BigInt(skinItemId)) : undefined;
  return skin?.prefab || unit.prefab || FALLBACK_UNIT;
}

/**
 * The battle model of a battle's unit: the alternative prefab its spawn names (`altPrefabId`, 0 for none), else the
 * asset id the battle gives it (the server puts the skin's or the unit's battle prefab there), else the fallback model.
 */
export function battlePrefab(unit: { assetId: string; altPrefabs?: readonly { id: number; assetId: string }[] }, altPrefabId = 0): string {
  const alt = altPrefabId ? unit.altPrefabs?.find((a) => a.id === altPrefabId) : undefined;
  return alt?.assetId || unit.assetId || FALLBACK_UNIT;
}

/** The battle camera's composer settings (the battle composer, src/cine/battle-composer.ts, runs them for an arena without its camera prefab). */
export interface ComposerConfig {
  /** share of the screen the group fills */
  framing: number;
  /** aim point and height damping (s) */
  frameDamping: number;
  minFov: number;
  maxFov: number;
  /** how far the aim moves toward the focus unit */
  focusWeight: number;
  unitHeight: number;
  unitRadius: number;
  /** the arena's height offset, added to the unit height */
  heightModifier: number;
  /** where the aim point sits on screen: x from the left, y from the top */
  screenX: number;
  screenY: number;
  /** the turn's damping (s) */
  horizontalDamping: number;
  verticalDamping: number;
}

export const DEFAULT_COMPOSER: ComposerConfig = {
  framing: 0.75,
  frameDamping: 4,
  minFov: 3,
  maxFov: 90,
  focusWeight: 0.08,
  unitHeight: 3.2,
  unitRadius: 1,
  heightModifier: 0,
  screenX: 0.5,
  screenY: 0.42,
  horizontalDamping: 0.5,
  verticalDamping: 0.5,
};

/** the home screen's world: the scene bundle under the home view (content/home-scene.ts reads it) */
export const HOME_SCENE_BUNDLE = "env_home_screen";

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

/** CRC-32 (IEEE) of a text's UTF-8 bytes, unsigned: Unity's hash for binding paths, bone and property names. */
export function crc32(text: string): number {
  let c = 0xffffffff;
  for (const b of new TextEncoder().encode(text)) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** the name hash an animation clip's material property binding carries for property `name` (e.g. "_TintColor") */
export const materialPropertyHash = (name: string): number => crc32(name) & 0x0fffffff;

/** The effect-object key of a node of view `bundle` that a view field names (`refId`: its "#<file>:<path id>" id). */
export const viewNodeEffectKey = (bundle: string, refId: string): string => `${bundle}:${refId.slice(refId.lastIndexOf(":") + 1)}`;

/**
 * The visual sequence action fields that take a unit prefab itself, as the action reads it (never made into an effect
 * object for the play): a unit's new form, as its unit asset id (content/visuals.ts).
 */
export const PREFAB_FIELDS: Readonly<Record<string, readonly string[]>> = { PolymorphAction: ["_polymorphUnitPrefab"] };

/** The unit prefabs (unit asset ids) a sequence turns units into. */
export function sequenceForms(seq: VisualSequence): string[] {
  const out: string[] = [];
  for (const a of seq.actions) {
    for (const k of PREFAB_FIELDS[a.kind] ?? []) {
      const f = a.fields[k];
      const v = f && typeof f === "object" && "value" in f ? f.value : null;
      if (typeof v === "string" && v && !out.includes(v)) out.push(v);
    }
  }
  return out;
}
