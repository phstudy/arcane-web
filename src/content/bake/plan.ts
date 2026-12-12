// What to bake ahead for a bundle: every asset call a screen can make that reads it, as the web pack tool (and a
// browser baking a raw set in the background) runs them. Answers go through the handlers' BakedCache, so the files
// are the ones a call baked on use would write.
//
//   every bundle          named (each container entry), and (not 3D or audio bundles) sprite for each Sprite and
//                         Texture2D, with each texture they are drawn from
//   ui_*, cmp_*           prefab (the first, and each by name)
//   ui_view_*board*       expeditionBoard
//   ui_*, cmp_*           viewData of each serialized field naming a data object
//   unit_*                unit and unitStage of each prefab (the fallback model once, with unit_fallback)
//   STAGE_PARTS views     prefabPart of the stage under the model marker; bundle_collections_vfx_* prefabPart of each prefab
//   cin_*, the unit details and sorcerer stone views  cinematic of each prefab (cameras and timelines)
//   env_*                 arena; a raid showcase scene raidShowcase; env_tower_mode_* towerScene; env_club_war_* clubWarScene; env_campaign_background_* campaignBackdrop; env_squad_select squadScene; env_expedition_floor_select expeditionFloorScene; the home scene's homeScene
//   every bundle          fontFile of each Font (a TrueType file); ui_fonts fontAsset of each TMP font asset and fontMapping; ui_fonts and ui_* uiMaterial of each material
//   every bundle          audioClip of each AudioClip, audioGroup of each clip group, audioMixer of each audio mixer
//   gamedata              each table; the battle effects' visual sequences (abilityEffect asset ids, the death one), effectObject of each object they spawn, unit of each form they turn units into and of each unit a spell adds
import { isRaidShowcase } from "../raid-showcase";
import type { assetHandlers } from "../handlers";
import { textureToKeep } from "../images";
import { EXPEDITION_FLOOR_SCENE, FALLBACK_UNIT, HOME_SCENE_BUNDLE, SQUAD_SCENE_BUNDLE, sequenceForms, STAGE_EFFECT_PREFIX, STAGE_PARTS } from "../plain";
import { Transfer } from "../rpc";
import type { VisualSequence } from "../visuals";
import type { SerializedFile } from "../../unity/serialized";
import type { TypeTreeNode } from "../../unity/typetree";
import type { PPtr, World } from "../world";
import type { BakedCache } from "./cache";
import { PIPELINE_BUNDLE } from "../post-shaders";

/** where background baking marks a bundle baked (a file per bundle, "gamedata" for the tables and effects) */
export const DONE_DIR = "done";

const ASSET_BUNDLE = 142;
const SPRITE = 213;
const TEXTURE_2D = 28;
const GAME_OBJECT = 1;
const MONO_BEHAVIOUR = 114;
const MATERIAL = 21;
const FONT = 128;
const AUDIO_CLIP = 83;
const AUDIO_MIXER = 241;
/** the bundle of the labels' TMP font assets and their materials */
const FONT_BUNDLE = "ui_fonts";

type Handlers = ReturnType<typeof assetHandlers>;

/** a call to bake: a handler's name and its arguments */
/** the handlers the plan bakes ahead (texture and visuals besides the calls: see bakeBundle, bakeGamedata) */
export const PLANNED = ["named", "sprite", "texture", "prefab", "viewData", "expeditionBoard", "expeditionFloorScene", "unit", "unitVisual", "unitStage", "visuals", "arena", "towerScene", "clubWarScene", "homeScene", "prefabPart", "cinematic", "effectObject", "postShaders", "campaignBackdrop", "raidShowcase", "squadScene", "fontAsset", "spriteAsset", "fontMapping", "uiMaterial", "fontFile", "audioClip", "audioGroup", "audioMixer"] as const;

export interface BakeCall {
  method: Exclude<(typeof PLANNED)[number], "texture" | "visuals">;
  args: (string | bigint)[];
}

/** The container entries of a loaded bundle: file name without extension (lower case), extension, the asset. */
function container(world: World, bundle: string): { name: string; ext: string; asset: PPtr; sf: SerializedFile }[] {
  const out: ReturnType<typeof container> = [];
  for (const sf of world.filesOf(bundle)) {
    for (const o of sf.objects.values()) {
      if (o.classId !== ASSET_BUNDLE) continue;
      for (const [path, info] of world.read(sf, o.pathId).m_Container as [string, { asset: PPtr }][]) {
        const file = path.slice(path.lastIndexOf("/") + 1).toLowerCase();
        const dot = file.lastIndexOf(".");
        out.push({ name: dot < 0 ? file : file.slice(0, dot), ext: dot < 0 ? "" : file.slice(dot + 1), asset: info.asset, sf });
      }
    }
  }
  return out;
}

/** bundles whose prefabs' cameras and timelines play (cinematics, the unit details view's store camera) */
const CINEMATIC_BUNDLES = /^(cin_|ui_view_unitdetailsview$|ui_view_sorcererstoneview$)/;

/** bundles whose prefabs are drawn as views: the views, and the campaigns' maps (cmp_<campaign>, the "world" prefab) */
const VIEWS = /^(ui_|cmp_)/;

/** bundles whose sprites no 2D screen draws: 3D models and scenes (their textures are in their records), sound */
const NO_SPRITES = /^(unit_|env_|audio_)/;

/** The calls to bake for a loaded bundle. */
export function bundleCalls(world: World, bundle: string): BakeCall[] {
  const calls: BakeCall[] = [];
  const entries = container(world, bundle);
  for (const name of new Set(entries.map((e) => e.name))) calls.push({ method: "named", args: [bundle, name] });
  if (!NO_SPRITES.test(bundle)) {
    for (const sf of world.filesOf(bundle))
      for (const o of sf.objects.values()) if (o.classId === SPRITE || o.classId === TEXTURE_2D) calls.push({ method: "sprite", args: [bundle, o.pathId] });
  }
  for (const sf of world.filesOf(bundle))
    for (const o of sf.objects.values()) {
      const key = `${bundle}:${o.pathId}`;
      if (o.classId === FONT) calls.push({ method: "fontFile", args: [key] });
      if (o.classId === AUDIO_CLIP) calls.push({ method: "audioClip", args: [key] });
      if (o.classId === AUDIO_MIXER) calls.push({ method: "audioMixer", args: [key] });
      if (o.classId === MONO_BEHAVIOUR && isClipGroup(o.typeTree)) calls.push({ method: "audioGroup", args: [key] });
      if (o.classId === MONO_BEHAVIOUR && isSpriteAsset(o.typeTree)) calls.push({ method: "spriteAsset", args: [key] });
      if (o.classId === MATERIAL && (bundle === FONT_BUNDLE || bundle.startsWith("ui_"))) calls.push({ method: "uiMaterial", args: [key] });
      if (bundle !== FONT_BUNDLE) continue;
      if (o.classId === MONO_BEHAVIOUR && world.read(sf, o.pathId).m_FaceInfo) calls.push({ method: "fontAsset", args: [key] });
    }
  const prefabs = [...new Set(entries.filter((e) => e.ext === "prefab").map((e) => e.name))];
  if (VIEWS.test(bundle)) {
    calls.push({ method: "prefab", args: [bundle] });
    for (const p of prefabs) calls.push({ method: "prefab", args: [bundle, p] });
    if (bundle.startsWith("ui_view_") && bundle.includes("board")) calls.push({ method: "expeditionBoard", args: [bundle] });
    for (const field of dataFields(world, bundle)) calls.push({ method: "viewData", args: [bundle, field] });
    const part = STAGE_PARTS[bundle];
    if (part) calls.push({ method: "prefabPart", args: [bundle, part.prefab, part.path] });
  }
  if (bundle.startsWith(STAGE_EFFECT_PREFIX)) for (const p of prefabs) calls.push({ method: "prefabPart", args: [bundle, p, ""] });
  if (CINEMATIC_BUNDLES.test(bundle)) for (const p of prefabs) calls.push({ method: "cinematic", args: [bundle, p] });
  if (bundle.startsWith("unit_")) {
    for (const p of prefabs) {
      const at = entries.find((e) => e.name === p && e.ext === "prefab")!;
      const go = world.resolve(at.sf, at.asset);
      if (!go || go.sf.objects.get(go.pathId)?.classId !== GAME_OBJECT) continue;
      calls.push({ method: "unit", args: [`${bundle}/${p}`] }, { method: "unitVisual", args: [`${bundle}/${p}`, "bossIntro"] }, { method: "unitVisual", args: [`${bundle}/${p}`, "victory"] }, { method: "unitStage", args: [bundle, p] });
    }
    if (bundle === FALLBACK_UNIT.split("/")[0]) calls.push({ method: "unit", args: [""] });
  }
  if (bundle === PIPELINE_BUNDLE) calls.push({ method: "postShaders", args: [] });
  if (bundle === FONT_BUNDLE) calls.push({ method: "fontMapping", args: [] });
  if (bundle.startsWith("env_")) {
    calls.push({ method: "arena", args: [bundle] });
    if (bundle.startsWith("env_tower_mode_")) calls.push({ method: "towerScene", args: [bundle] });
    if (bundle.startsWith("env_club_war_")) calls.push({ method: "clubWarScene", args: [bundle] });
    if (bundle === EXPEDITION_FLOOR_SCENE) calls.push({ method: "expeditionFloorScene", args: [bundle] });
    if (bundle.startsWith("env_campaign_background_")) calls.push({ method: "campaignBackdrop", args: [bundle] });
    if (bundle === SQUAD_SCENE_BUNDLE) calls.push({ method: "squadScene", args: [bundle] });
    if (bundle === HOME_SCENE_BUNDLE) calls.push({ method: "homeScene", args: [bundle] });
    if (isRaidShowcase(world, bundle)) calls.push({ method: "raidShowcase", args: [bundle] });
  }
  return calls;
}

/** a clip group's fields, told from its type tree (no read needed) */
/** a TMP sprite asset (its sprite character table) */
const isSpriteAsset = (tree: TypeTreeNode | undefined): boolean => !!tree && tree.children.some((c) => c.name === "m_SpriteCharacterTable");
const isClipGroup = (tree: TypeTreeNode | undefined): boolean => !!tree && tree.children.some((c) => c.name === "_clips") && tree.children.some((c) => c.name === "_params");

/** a view's serialized fields that name a data object (a MonoBehaviour, e.g. a ScriptableObject table): viewData's */
function dataFields(world: World, bundle: string): string[] {
  const out: string[] = [];
  for (const sf of world.filesOf(bundle))
    for (const o of sf.objects.values()) {
      if (o.classId !== MONO_BEHAVIOUR) continue;
      const fields = world.read(sf, o.pathId)._serializedFields;
      if (!fields || typeof fields !== "object") continue;
      for (const [name, v] of Object.entries(fields as Record<string, unknown>)) {
        const p = v as PPtr | undefined;
        if (!p || typeof p !== "object" || typeof p.pathId !== "bigint" || p.pathId === 0n) continue;
        const at = world.resolve(sf, p);
        if (at && at.sf.objects.get(at.pathId)?.classId === MONO_BEHAVIOUR) out.push(name);
      }
    }
  return [...new Set(out)];
}

/** The effect asset ids a battle asks the visual sequences of (screens/battle.ts): gamedata's, each once. */
export function visualIds(tables: { abilityEffect?: unknown; constants?: unknown }): string[] {
  const ids = new Set<string>();
  for (const row of Array.isArray(tables.abilityEffect) ? (tables.abilityEffect as Record<string, unknown>[]) : []) {
    if (typeof row.assetId === "string" && row.assetId.includes("/")) ids.add(row.assetId);
  }
  const constants = (Array.isArray(tables.constants) ? tables.constants[0] : tables.constants) as { unitVisuals?: { death?: string } } | undefined;
  const death = constants?.unitVisuals?.death;
  if (death) ids.add(death);
  return [...ids];
}

/**
 * The unit prefabs the spells add (each level's addUnit, as the gamedata unit's battle prefab, else its prefab): their
 * models lie in the spells' bundles, which the per-bundle bake does not read as units.
 */
export function spellUnits(tables: { spell?: unknown; unit?: unknown }): string[] {
  const units = new Map<string, Record<string, unknown>>();
  for (const row of Array.isArray(tables.unit) ? (tables.unit as Record<string, unknown>[]) : []) units.set(String(row.id), row);
  const out = new Set<string>();
  for (const spell of Array.isArray(tables.spell) ? (tables.spell as { levels?: { addUnit?: { addUnitDef?: unknown } }[] }[]) : [])
    for (const level of spell.levels ?? []) {
      const def = level.addUnit?.addUnitDef;
      const row = def ? units.get(String(def)) : undefined;
      const prefab = row && (row.battlePrefab || row.prefab);
      if (typeof prefab === "string" && prefab) out.add(prefab);
    }
  return [...out];
}

/** what baking a bundle did: calls answered (failures included: they are baked as failing), textures, errors */
export interface BakeReport {
  calls: number;
  failed: number;
  textures: number;
  /** files that could not be written (e.g. storage full): the bundle is not wholly baked */
  failedWrites: number;
}

/**
 * Bakes every call of `bundle` (bundleCalls) and the textures its sprites are drawn from into `cache`; returns once
 * all of it is written. A call that fails is baked as failing (and counted), as on use.
 */
export async function bakeBundle(world: World, handlers: Handlers, cache: BakedCache, bundle: string): Promise<BakeReport> {
  // the bundle stays loaded for all its calls: one larger than the World's cap would otherwise be loaded (decompressed)
  // again for each call, released after it
  return world.withBundle(bundle, () => bakeLoaded(world, handlers, cache, bundle));
}

async function bakeLoaded(world: World, handlers: Handlers, cache: BakedCache, bundle: string): Promise<BakeReport> {
  const calls = bundleCalls(world, bundle);
  const writesFailed = cache.failedWrites;
  const report: BakeReport = { calls: 0, failed: 0, textures: 0, failedWrites: 0 };
  const textures = new Set<string>();
  /** the effect objects the units' boss intro sequences spawn */
  const introObjects = new Set<string>();
  for (const c of calls) {
    report.calls++;
    try {
      const out = await (handlers[c.method] as (...a: unknown[]) => Promise<unknown>)(...c.args);
      if (c.method === "sprite") textures.add(((out instanceof Transfer ? out.value : out) as { texture: string }).texture);
      if (c.method === "unitVisual") for (const key of (out as VisualSequence | null)?.objects ?? []) introObjects.add(key);
    } catch {
      report.failed++;
    }
  }
  for (const key of introObjects) {
    report.calls++;
    try {
      await handlers.effectObject(key);
    } catch {
      report.failed++;
    }
  }
  for (const key of textures) {
    try {
      await cache.texture(key, () => textureToKeep(world, key), async (file) => file);
      report.textures++;
    } catch {
      report.failed++;
    }
  }
  await cache.flush();
  report.failedWrites = cache.failedWrites - writesFailed;
  return report;
}

/** Bakes the gamedata's tables (all of them, read once), the battle effects' visual sequences and their effect objects. */
export async function bakeGamedata(handlers: Handlers, cache: BakedCache): Promise<BakeReport> {
  const writesFailed = cache.failedWrites;
  const tables = await handlers.gamedata(["abilityEffect", "constants", "spell", "unit"]);
  const ids = visualIds(tables);
  const visuals = await handlers.visuals(ids);
  let failed = Object.values(visuals).filter((v) => v === null).length;
  // the effect objects the sequences spawn
  const objects = [...new Set(Object.values(visuals).flatMap((v) => v?.objects ?? []))];
  for (const key of objects) {
    try {
      await handlers.effectObject(key);
    } catch {
      failed++;
    }
  }
  // the unit prefabs the sequences turn units into and the spells add (a spell's units lie outside the unit bundles baked per bundle)
  const forms = [...new Set([...Object.values(visuals).flatMap((v) => (v ? sequenceForms(v) : [])), ...spellUnits(tables)])];
  for (const id of forms) {
    try {
      await handlers.unit(id);
    } catch {
      failed++;
    }
  }
  await cache.flush();
  return { calls: 1 + ids.length + objects.length + forms.length, failed, textures: 0, failedWrites: cache.failedWrites - writesFailed };
}
