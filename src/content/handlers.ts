// The asset worker's methods over a World, whatever source its bundles come from (the content store in the app, files
// served to a test page in tests). With a BakedCache, a call answered before (or baked ahead by the web pack tool) is
// answered from its baked result, and a new answer is baked for next time (bake/cache.ts).
import { extractPrefab } from "./prefab";
import { extractFontAsset, extractFontFile, type FontAssetData, type FontFileData, type FontKey } from "./font-asset";
import { CANVAS_KEYWORDS, extractUiMaterial, type MaterialKey, type UiMaterialData } from "./ui-material";
import { arenaTransferables, extractArena } from "./arena";
import { extractAudioClip, extractAudioGroup, extractAudioMixer, type AudioClipData, type AudioGroupData, type AudioKey, type AudioMixerData } from "./audio";
import { vorbisSetups } from "../unity/vorbis-setups";
import type { BakedCache } from "./bake/cache";
import { clubWarSceneTransferables, extractClubWarScene } from "./club-war-scene";
import { expeditionBoardTransferables, extractExpeditionBoard } from "./expedition-board";
import { expeditionFloorSceneTransferables, extractExpeditionFloorScene, type ExpeditionFloorSceneData } from "./expedition-floor-scene";
import { extractPrefabPart, type PrefabPart } from "./prefab-part";
import { extractSquadScene, squadSceneTransferables, type SquadSceneData } from "./squad-scene";
import { campaignBackdropTransferables, extractCampaignBackdrop, type CampaignBackdropData } from "./campaign-backdrop";
import { extractHomeScene, homeSceneTransferables } from "./home-scene";
import { extractPostShaders, PIPELINE_BUNDLE, type PostShaders } from "./post-shaders";
import type { GamedataSource, SeasonWindowSource } from "./gamedata";
import { createBitmap, spriteRecord, textureToKeep, type SpriteRecord, type ToBitmap } from "./images";
import { decodeGpu, isGpuFile, type RgbaPixels } from "./bake/image";
import { Transfer, type Handlers } from "./rpc";
import { unitBundleOf } from "./plain";
import { extractRaidShowcase, raidShowcaseTransferables, type RaidShowcaseData } from "./raid-showcase";
import { extractUnit, unitTransferables, type UnitData } from "./unit";
import { extractTowerScene, towerSceneTransferables } from "./tower-scene";
import { extractUnitStage } from "./unit-stage";
import { extractViewData } from "./view-data";
import { extractUnitVisual, extractVisuals, type UnitVisualKind, type VisualSequence } from "./visuals";
import { effectBundleOf, extractEffectObject } from "./effect-object";
import type { PerfEntry, PerfLog } from "./perf";
import type { World } from "./world";
import { forGpu, type BlockFormat } from "./gpu-textures";
import { decodeImage, flipRows, type GpuFormat, type GpuImage } from "../unity/texture";
import { extractBuiltinShader, extractBuiltinShaderAt, extractPlayerPrefab, playerPrefabRoot, playerResource, type PlayerObject } from "./player";
import { resolveBuiltinShaders } from "./builtin-shaders";
import { extractBuiltinMeshAt, resolveBuiltinMeshes } from "./builtin-meshes";
import { extractSpriteAsset, type SpriteAssetData } from "./sprite-asset";
import { extractFontMapping, FONT_MAPPING_BUNDLE, type PrimaryFont } from "./font-mapping";
import { SCENE_KEYWORDS } from "../unity/scene-keywords";
import type { UnityShader } from "../unity/shader";
import { PLAYER_BUNDLE } from "./player-import";
import type { ArenaData } from "./arena";
import type { TowerSceneData } from "./tower-scene";
import type { ClubWarSceneData } from "./club-war-scene";
import type { HomeSceneData } from "./home-scene";
import type { ExpeditionBoardData } from "./expedition-board";
import type { UiTree } from "../ui/tree";
import { cinematicTransferables, extractCinematic, type CinematicData } from "./cinematic";

export interface HandlerOptions {
  /** where the timings go (the performance profile) */
  perf?: PerfLog;
  /** baked results: answers from them, and new answers kept in them */
  cache?: BakedCache;
  /** the app package's player data World (player.ts); null: none imported */
  player?: () => Promise<World | null>;
}

/** why a player data call has no answer */
export const NO_PLAYER_DATA = "the app package is not imported: import your app package (.apk) to show what only it holds";

/** the bundle of a font key "<bundle>:<path id>" */
const bundleOfKey = (key: string) => key.slice(0, key.lastIndexOf(":"));

/** an asset id "<bundle>/<prefab>" as its calls are keyed: the prefab's name in lower case (it is looked up in any case) */
const assetKey = (id: string) => (id.includes("/") ? `${id.slice(0, id.indexOf("/"))}/${id.slice(id.indexOf("/") + 1).toLowerCase()}` : id);

export function assetHandlers(world: World, toBitmap: ToBitmap = createBitmap, gamedata?: GamedataSource & SeasonWindowSource, options: HandlerOptions = {}) {
  const { perf, cache } = options;
  /** the block formats the main thread's GPU samples in its scenes and in its 2D layer (setGpuFormats); until told, none: every texture is decoded */
  let gpu: ReadonlySet<GpuFormat> = new Set();
  let gpuUi: ReadonlySet<GpuFormat> = new Set();
  /** a 3D answer with the textures the GPU cannot sample decoded (gpu-textures.ts) */
  /** the app's built-in shaders the content's materials name, from the app package when it is imported (builtin-shaders.ts) */
  const builtins = async <T>(v: T): Promise<T> => {
    const player = await options.player?.();
    const meshes = await resolveBuiltinMeshes(v, player ? (ref) => extractBuiltinMeshAt(player, ref, PLAYER_BUNDLE + ref.file) : null);
    return resolveBuiltinShaders(meshes, player ? (ref, allowed) => extractBuiltinShaderAt(player, ref, allowed).catch(() => null) : null, [...SCENE_KEYWORDS], CANVAS_KEYWORDS);
  };
  const gpuOut = <T>(p: Promise<Transfer<T>>): Promise<Transfer<T>> => p.then(async (t) => forGpu(new Transfer(await builtins(t.value), t.transfer), gpu));
  /**
   * The World a bundle is read in: the app package's player data for its files (`player:<file>`), else the content
   * set's. Without player data it rejects before anything is baked (an answer baked then would outlive the import).
   */
  const worldOf = async (bundle: string): Promise<World> => {
    if (!bundle.startsWith(PLAYER_BUNDLE)) return world;
    const player = await options.player?.();
    if (!player) throw new Error(NO_PLAYER_DATA);
    return player;
  };
  /** the call's baked result, else `make`'s (baked for next time), as a Transfer either way (BakedCache.record) */
  const baked = <T>(method: Parameters<BakedCache["record"]>[0], args: unknown[], make: () => T | Transfer<T> | Promise<T | Transfer<T>>): Promise<Transfer<T>> =>
    cache ? cache.record(method, args, make) : Promise.resolve(make()).then((out) => (out instanceof Transfer ? out : new Transfer(out, [])));
  return {
    /** the worker's timings since the last call (bundle loads, handler times), what its cache holds, baked hits and misses */
    perf: (): { entries: PerfEntry[]; bytesHeld: number; bundlesHeld: number; bakedHits: number; bakedMisses: number } => ({
      entries: perf?.take() ?? [],
      bytesHeld: world.bytesHeld,
      bundlesHeld: world.bundles.length,
      bakedHits: cache?.hits ?? 0,
      bakedMisses: cache?.misses ?? 0,
    }),
    gamedata: (names: string[]) => {
      if (!gamedata) throw new Error("no gamedata source");
      return gamedata.tables(names);
    },
    /** the passholder seasons' windows as the server serves them (`delta`: its gamedata delta, null: none) */
    seasonWindows: (delta: Uint8Array | null) => {
      if (!gamedata) throw new Error("no gamedata source");
      return gamedata.seasonWindows(delta);
    },
    /** the stamp cards as the server serves them (`delta`: its gamedata delta, null: none) */
    stamps: (delta: Uint8Array | null) => {
      if (!gamedata) throw new Error("no gamedata source");
      return gamedata.stamps(delta);
    },
    loadBundle: (name: string) => world.loadBundle(name),
    /** the block formats the main thread's GPU samples in 3D scenes and in the 2D layer (gpu-textures.ts): told once, before the first call */
    setGpuFormats: (scene: BlockFormat[], ui: BlockFormat[] = scene) => {
      gpu = new Set(scene);
      gpuUi = new Set(ui);
    },
    read: async (bundle: string, pathId: bigint) => {
      const w = await worldOf(bundle);
      return w.withBundle(bundle, () => w.readIn(bundle, pathId));
    },
    /** the object a view names in a serialized field, references resolved (view-data.ts) */
    viewData: (bundle: string, field: string): Promise<Transfer<Record<string, unknown> | null>> =>
      baked("viewData", [bundle, field], () => world.withBundle(bundle, () => extractViewData(world, bundle, field))),
    named: (bundle: string, name: string): Promise<Transfer<{ bundle: string; pathId: bigint }>> =>
      baked("named", [bundle, name.toLowerCase()], () => world.withBundle(bundle, () => world.named(bundle, name))),
    /** where a Sprite's (or a whole Texture2D's) pixels are: its texture's key and rectangle (images.ts) */
    sprite: async (bundle: string, pathId: bigint | string): Promise<Transfer<SpriteRecord>> => {
      const w = await worldOf(bundle);
      return baked("sprite", [bundle, BigInt(pathId)], () => w.withBundle(bundle, () => spriteRecord(w, bundle, BigInt(pathId))));
    },
    /**
     * a texture by its key (a sprite record's): its GPU data as stored when it is an atlas of blocks the GPU samples
     * (`blocks` false: never), else a bitmap of its pixels
     */
    texture: async (key: string, blocks = true): Promise<Transfer<ImageBitmap | GpuImage>> => {
      const w = await worldOf(key.split("/")[1] ?? "");
      const make = (): Promise<RgbaPixels | GpuImage> => textureToKeep(w, key);
      const got = cache
        ? await cache.texture(key, make, async (file): Promise<ImageBitmap | GpuImage> => (isGpuFile(file) ? decodeGpu(file) : cache.bitmap(file)))
        : await make().then((m) => ("levels" in m ? { gpu: m } : { pixels: m }));
      const kept = "decoded" in got ? got.decoded : "gpu" in got ? got.gpu : null;
      if (kept && !("levels" in kept)) return new Transfer(kept, [kept]);
      let pixels = "pixels" in got ? got.pixels : null;
      if (kept) {
        if (blocks && gpuUi.has(kept.format as BlockFormat)) return new Transfer(kept, kept.levels.map((l) => l.buffer as ArrayBuffer));
        const d = await decodeImage(kept);
        pixels = { width: d.width, height: d.height, rgba: flipRows(d.rgba, d.width, d.height) };
      }
      const px = pixels!;
      const bitmap = await toBitmap(new Uint8ClampedArray(px.rgba.buffer as ArrayBuffer, px.rgba.byteOffset, px.rgba.byteLength), px.width, px.height);
      return new Transfer(bitmap, [bitmap]);
    },
    /** a TMP font asset (its glyphs and SDF atlas, fallbacks, material, source font) by its key "<bundle>:<path id>" */
    fontAsset: async (key: FontKey): Promise<Transfer<FontAssetData>> => {
      const w = await worldOf(bundleOfKey(key));
      return baked("fontAsset", [key], () =>
        w.withBundle(bundleOfKey(key), () => {
          const data = extractFontAsset(w, key);
          return new Transfer(data, data.atlas ? [data.atlas.alpha.buffer as ArrayBuffer, data.glyphs.buffer as ArrayBuffer] : [data.glyphs.buffer as ArrayBuffer]);
        }),
      );
    },
    /** a canvas graphic's material (a label's, an image's, a UI particle graphic's) with its shader's programs, by its key */
    uiMaterial: async (key: MaterialKey): Promise<Transfer<UiMaterialData>> => {
      const w = await worldOf(bundleOfKey(key));
      const got = await baked("uiMaterial", [key], () => w.withBundle(bundleOfKey(key), () => extractUiMaterial(w, key)));
      return new Transfer(await builtins(got.value), got.transfer);
    },
    /** a TMP sprite asset (a label's <sprite> tags draw from it), by its key */
    spriteAsset: async (key: FontKey): Promise<Transfer<SpriteAssetData>> => {
      const w = await worldOf(bundleOfKey(key));
      return baked("spriteAsset", [key], () => w.withBundle(bundleOfKey(key), () => extractSpriteAsset(w, key)));
    },
    /** the font mapping: each language's primary font that labels switch to (font-mapping.ts) */
    fontMapping: (): Promise<Transfer<PrimaryFont[]>> => baked("fontMapping", [], () => world.withBundle(FONT_MAPPING_BUNDLE, () => extractFontMapping(world))),
    /** a Font's TrueType file and the characters it maps, by its key */
    fontFile: async (key: FontKey): Promise<Transfer<FontFileData>> => {
      const w = await worldOf(bundleOfKey(key));
      return baked("fontFile", [key], () =>
        w.withBundle(bundleOfKey(key), () => {
          const data = extractFontFile(w, key);
          return new Transfer(data, [data.data.buffer as ArrayBuffer, data.covers.buffer as ArrayBuffer]);
        }),
      );
    },
    /** whether the app package's player data is imported (player.ts): what it adds is shown only then */
    hasPlayerData: async (): Promise<boolean> => (await options.player?.()) != null,
    /** a prefab of the app package's player data by its Resources path (e.g. "ui_view_backdropview/backdropview") */
    playerPrefab: async (path: string): Promise<Transfer<UiTree>> => {
      const w = await worldOf(PLAYER_BUNDLE);
      return baked("playerPrefab", [path.toLowerCase()], () => extractPlayerPrefab(w, path));
    },
    /** a shader of the engine's built-in resources in the app package (e.g. "UI/Default"), its programs for the canvas's keywords */
    playerShader: async (name: string): Promise<Transfer<UnityShader>> => {
      const w = await worldOf(PLAYER_BUNDLE);
      return baked("playerShader", [name], () => extractBuiltinShader(w, name));
    },
    /** where the prefab the app package's Resources table names `path` is (its file and root GameObject): a view stage loads it from there */
    playerPrefabRoot: async (path: string): Promise<PlayerObject> => playerPrefabRoot(await worldOf(PLAYER_BUNDLE), path),
    /** the objects the app package's Resources table names `path`: where they are (player.ts) */
    playerResource: async (path: string): Promise<PlayerObject[]> => playerResource(await worldOf(PLAYER_BUNDLE), path),
    /** the asset the app package's Resources table names `path` (a settings asset, a text asset) as plain data */
    playerObject: async (path: string): Promise<Record<string, unknown>> => {
      const w = await worldOf(PLAYER_BUNDLE);
      const [o] = await playerResource(w, path);
      return w.withBundle(o!.bundle, () => w.readIn(o!.bundle, o!.pathId));
    },
    /** an AudioClip as a file the browser decodes (Ogg Vorbis or WAV), by its key "<bundle>:<path id>" */
    audioClip: async (key: AudioKey): Promise<Transfer<AudioClipData>> => {
      const w = await worldOf(bundleOfKey(key));
      return baked("audioClip", [key], async () => {
        const setups = await vorbisSetups();
        return w.withBundle(bundleOfKey(key), () => {
          const data = extractAudioClip(w, key, () => setups);
          return new Transfer(data, [data.data.buffer as ArrayBuffer]);
        });
      });
    },
    /** a clip group (clips, how one is picked, play parameters) by its key (the app package's too: a title's music) */
    audioGroup: async (key: AudioKey): Promise<Transfer<AudioGroupData>> => {
      const w = await worldOf(bundleOfKey(key));
      return baked("audioGroup", [key], () => w.withBundle(bundleOfKey(key), () => extractAudioGroup(w, key)));
    },
    /** an audio mixer (groups, volumes, snapshots) by its key */
    audioMixer: async (key: AudioKey): Promise<Transfer<AudioMixerData>> => {
      const w = await worldOf(bundleOfKey(key));
      return baked("audioMixer", [key], () => w.withBundle(bundleOfKey(key), () => extractAudioMixer(w, key)));
    },
    prefab: (bundle: string, name?: string): Promise<Transfer<UiTree>> => baked("prefab", [bundle, name?.toLowerCase()], () => world.withBundle(bundle, () => extractPrefab(world, bundle, name))),
    /** a unit model by its asset id ("<bundle>/<prefab>"; empty: the fallback model), of the content set or of the app
     *  package's player data (a `player:` file: e.g. a model inside a view the app package holds) */
    unit: async (assetId: string): Promise<Transfer<UnitData>> => {
      const w = await worldOf(unitBundleOf(assetId));
      return gpuOut(baked("unit", [assetKey(assetId)], () =>
        w.withBundle(unitBundleOf(assetId), () => {
          const data = extractUnit(w, assetId);
          return new Transfer(data, unitTransferables(data));
        }),
      ));
    },
    /** the visual sequences of effect assets ("<bundle>/<prefab>"), each baked on its own */
    visuals: async (assetIds: string[]): Promise<Record<string, VisualSequence | null>> => {
      const out: Record<string, VisualSequence | null> = {};
      const missing: string[] = [];
      for (const id of assetIds) {
        const got = cache ? await cache.get("visual", [assetKey(id)]) : null;
        if (got) out[id] = got.value as VisualSequence | null;
        else missing.push(id);
      }
      if (!missing.length) return out;
      if (cache) cache.misses += missing.length;
      const made = await extractVisuals(world, missing);
      for (const id of missing) {
        out[id] = made[id] ?? null;
        cache?.put("visual", [assetKey(id)], out[id]);
      }
      return out;
    },
    /** a unit visual's sequence (its boss intro, its victory) by the unit's asset id ("<bundle>/<prefab>"); null for a unit without one */
    unitVisual: (assetId: string, kind: UnitVisualKind): Promise<Transfer<VisualSequence | null>> => baked("unitVisual", [assetKey(assetId), kind], () => world.withBundle(unitBundleOf(assetId), () => extractUnitVisual(world, assetId, kind))),
    unitStage: (bundle: string, name: string) => baked("unitStage", [bundle, name.toLowerCase()], () => world.withBundle(bundle, () => extractUnitStage(world, bundle, name))),
    arena: (bundle: string): Promise<Transfer<ArenaData>> =>
      gpuOut(baked("arena", [bundle], () =>
        world.withBundle(bundle, () => {
          const data = extractArena(world, bundle);
          return new Transfer(data, arenaTransferables(data));
        }),
      )),
    towerScene: (bundle: string): Promise<Transfer<TowerSceneData>> =>
      gpuOut(baked("towerScene", [bundle], () =>
        world.withBundle(bundle, () => {
          const data = extractTowerScene(world, bundle);
          return new Transfer(data, towerSceneTransferables(data));
        }),
      )),
    clubWarScene: (bundle: string): Promise<Transfer<ClubWarSceneData>> =>
      gpuOut(baked("clubWarScene", [bundle], () =>
        world.withBundle(bundle, () => {
          const data = extractClubWarScene(world, bundle);
          return new Transfer(data, clubWarSceneTransferables(data));
        }),
      )),
    homeScene: (bundle: string): Promise<Transfer<HomeSceneData>> =>
      gpuOut(baked("homeScene", [bundle], () =>
        // without baked results the scene stays decoded with its bundle (home is visited again and again); each visit gets a copy
        world.withBundle(bundle, () =>
          world.deriveBundle(bundle, "home scene", () => extractHomeScene(world, bundle), (d) => homeSceneTransferables(d).reduce((n, b) => n + b.byteLength, 0)),
        ),
      )),
    squadScene: (bundle: string): Promise<Transfer<SquadSceneData>> =>
      gpuOut(baked("squadScene", [bundle], () =>
        world.withBundle(bundle, () => {
          const data = extractSquadScene(world, bundle);
          return new Transfer(data, squadSceneTransferables(data));
        }),
      )),
    campaignBackdrop: (bundle: string): Promise<Transfer<CampaignBackdropData>> =>
      gpuOut(baked("campaignBackdrop", [bundle], () =>
        world.withBundle(bundle, () => {
          const data = extractCampaignBackdrop(world, bundle);
          return new Transfer(data, campaignBackdropTransferables(data));
        }),
      )),
    raidShowcase: (bundle: string): Promise<Transfer<RaidShowcaseData>> =>
      gpuOut(baked("raidShowcase", [bundle], () =>
        world.withBundle(bundle, () => {
          const data = extractRaidShowcase(world, bundle);
          return new Transfer(data, raidShowcaseTransferables(data));
        }),
      )),
    /** the render pipeline's post-processing programs (content/post-shaders.ts) */
    postShaders: (): Promise<Transfer<PostShaders>> => baked("postShaders", [], () => world.withBundle(PIPELINE_BUNDLE, () => extractPostShaders(world))),
    /** a battle effect's object (a GameObject key "<bundle>:<path id>" a visual sequence names, content/effect-object.ts) */
    effectObject: (key: string): Promise<Transfer<ArenaData>> =>
      gpuOut(baked("effectObject", [key], () =>
        world.withBundle(effectBundleOf(key), () => {
          const data = extractEffectObject(world, key);
          return new Transfer(data, arenaTransferables(data));
        }),
      )),
    /** a part of a prefab (a view's stage), of the content set or of the app package's player data (a `player:` file) */
    prefabPart: async (bundle: string, prefab: string, path: string): Promise<Transfer<PrefabPart>> => {
      const w = await worldOf(bundle);
      return gpuOut(baked("prefabPart", [bundle, prefab.toLowerCase(), path], () =>
        w.withBundle(bundle, () => {
          const data = extractPrefabPart(w, bundle, prefab, path);
          return new Transfer(data, arenaTransferables(data));
        }),
      ));
    },
    /** a prefab's object tree with its cameras and timelines, of the content set or of the app package's player data */
    cinematic: async (bundle: string, prefab: string): Promise<Transfer<CinematicData>> => {
      const w = await worldOf(bundle);
      return gpuOut(baked("cinematic", [bundle, prefab.toLowerCase()], () =>
        w.withBundle(bundle, () => {
          const data = extractCinematic(w, bundle, prefab);
          return new Transfer(data, cinematicTransferables(data));
        }),
      ));
    },
    expeditionBoard: (viewBundle: string): Promise<Transfer<ExpeditionBoardData>> =>
      gpuOut(
        baked("expeditionBoard", [viewBundle], async () => {
          const data = await extractExpeditionBoard(world, viewBundle);
          return new Transfer(data, expeditionBoardTransferables(data));
        }),
      ),
    /** the expedition floor select scene (content/expedition-floor-scene.ts) */
    expeditionFloorScene: (bundle: string): Promise<Transfer<ExpeditionFloorSceneData>> =>
      gpuOut(baked("expeditionFloorScene", [bundle], () =>
        world.withBundle(bundle, () => {
          const data = extractExpeditionFloorScene(world, bundle);
          return new Transfer(data, expeditionFloorSceneTransferables(data));
        }),
      )),
  } satisfies Handlers;
}

/**
 * How each asset method is answered without bundles (a web pack): "baked" (its results are baked on use and by the
 * plan, bake/plan.ts PLANNED) or why it needs none. A new method must be listed here (the type requires it), and a
 * baked one planned (tests/unit/bake-cache.test.ts), or a web pack could not answer it.
 */
export const HANDLER_BAKING = {
  perf: "the worker's own timings",
  gamedata: "answered by the gamedata host, which bakes each table",
  seasonWindows: "read from the gamedata .bin, which every set holds",
  stamps: "read from the gamedata .bin, which every set holds",
  loadBundle: "loads a bundle on purpose (tests); no screen calls it",
  setGpuFormats: "tells the worker the GPU's formats; nothing to answer",
  read: "raw object reads for tests and tools; no screen calls it",
  viewData: "baked",
  named: "baked",
  sprite: "baked",
  texture: "baked",
  prefab: "baked",
  unit: "baked",
  visuals: "baked",
  unitVisual: "baked",
  unitStage: "baked",
  arena: "baked",
  towerScene: "baked",
  clubWarScene: "baked",
  homeScene: "baked",
  expeditionBoard: "baked",
  expeditionFloorScene: "baked",
  prefabPart: "baked",
  cinematic: "baked",
  effectObject: "baked",
  postShaders: "baked",
  campaignBackdrop: "baked",
  raidShowcase: "baked",
  squadScene: "baked",
  fontAsset: "baked",
  spriteAsset: "baked",
  fontMapping: "baked",
  uiMaterial: "baked",
  fontFile: "baked",
  audioClip: "baked",
  audioGroup: "baked",
  audioMixer: "baked",
  hasPlayerData: "whether the app package is imported",
  playerPrefab: "baked on use: the app package is imported by the player, apart from any web pack",
  playerResource: "a lookup in the app package's Resources table, read anew",
  playerPrefabRoot: "a lookup in the app package's Resources table, read anew",
  playerObject: "a small asset of the app package, read anew",
  playerShader: "baked on use: the app package is imported by the player, apart from any web pack",
} as const satisfies Record<keyof ReturnType<typeof assetHandlers>, string>;
