// Main-thread side of the asset worker: a typed request/response channel (calls time out; a failed worker rejects them
// all) plus the asset methods.
import { gpuFormats } from "../ui/gl/gpu-formats";
import type { UnityShader } from "../unity/shader";
import type { GpuImage } from "../unity/texture";
import { localizeView, type Localizer } from "../ui/localize";
import { mapViewFonts } from "../ui/font-mapping";
import type { PrimaryFont } from "./font-mapping";
import { hydrateTree, overlayOnTop, type UiTree } from "../ui/tree";
import type { GamedataSource } from "./gamedata";
import type { SeasonWindow } from "./served-seasons";
import type { ServedStamps } from "./served-stamps";
import type { SpriteBitmap } from "./images";
import type { assetHandlers } from "./handlers";
import { bakeInBackground, type BackgroundBake } from "./bake/background";
import { argLabel, PerfLog, perfEnabled, type PerfEntry } from "./perf";
import { ContentStore } from "./store";
import type { Handlers, Port, Request, Response, Transfer } from "./rpc";
import type { ArenaData } from "./arena";
import type { PrefabPart } from "./prefab-part";
import type { CinematicData } from "./cinematic";
import type { CampaignBackdropData } from "./campaign-backdrop";
import type { RaidShowcaseData } from "./raid-showcase";
import type { SquadSceneData } from "./squad-scene";
import type { PostShaders } from "./post-shaders";
import type { ClubWarSceneData } from "./club-war-scene";
import type { HomeSceneData } from "./home-scene";
import type { ExpeditionBoardData } from "./expedition-board";
import type { ExpeditionFloorSceneData } from "./expedition-floor-scene";
import type { TowerSceneData } from "./tower-scene";
import type { UnitData } from "./unit";
import type { UnitStage } from "./unit-stage";
import type { FontAssetData, FontFileData, FontKey } from "./font-asset";
import type { SpriteAssetData } from "./sprite-asset";
import type { MaterialKey, UiMaterialData } from "./ui-material";
import type { AudioClipData, AudioGroupData, AudioKey, AudioMixerData } from "./audio";
import { OBJECT_AT, PLAIN_VALUE, type DataRef } from "./view-data";

export interface WorkerPort extends Port {
  onmessage: ((ev: MessageEvent<Response>) => void) | null;
  /** the worker failed (e.g. its module did not load, or it threw outside a request) */
  onerror?: ((ev: ErrorEvent) => void) | null;
  /** a reply that could not be deserialized */
  onmessageerror?: ((ev: MessageEvent) => void) | null;
  terminate?(): void;
}

export interface Timers {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(id: unknown): void;
}

export interface AssetsOptions {
  /** how long a call may take, waiting for earlier loads included, before it rejects */
  timeoutMs?: number;
  timers?: Timers;
  /** where each call's round trip goes (the performance profile) */
  perf?: PerfLog;
}

/** a call's result as the main thread receives it: a Transfer's value, without the transfer list */
type Received<R> = Awaited<R> extends Transfer<infer V> ? V : Awaited<R>;

export type AssetHandlers = ReturnType<typeof assetHandlers>;

/** how long after a session starts the background baking of a raw set begins (the first screens load first) */
const BAKE_AFTER_MS = 15_000;

/** a first load of a big view (LZMA bundles and their dependencies) takes seconds; minutes mean the worker is stuck */
const DEFAULT_TIMEOUT_MS = 120_000;

interface Pending {
  resolve(v: unknown): void;
  reject(e: Error): void;
}

/** A typed request/response channel to a worker serving the handler table H (rpc.serve). */
export class Channel<H extends Handlers> {
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private failed: Error | undefined;
  private readonly timeoutMs: number;
  private readonly timers: Timers;
  private readonly perf: PerfLog | undefined;

  constructor(
    private readonly port: WorkerPort,
    options: AssetsOptions = {},
  ) {
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.perf = options.perf;
    this.timers = options.timers ?? { setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms), clearTimeout: (id) => globalThis.clearTimeout(id as number) };
    port.onmessage = (ev) => {
      const res = ev.data;
      const p = this.pending.get(res.id);
      if (!p) return; // timed out meanwhile
      this.pending.delete(res.id);
      if (res.ok) p.resolve(res.result);
      else p.reject(new Error(res.error));
    };
    port.onerror = (ev) => this.fail(ev.message || "worker error");
    port.onmessageerror = () => this.fail("a reply could not be read");
  }

  /** Calls a worker method; buffers in `transfer` are moved to the worker instead of copied. */
  call<M extends keyof H & string>(method: M, args: Parameters<H[M]>, transfer: Transferable[] = []): Promise<Received<ReturnType<H[M]>>> {
    if (this.failed) return Promise.reject(this.failed);
    const id = this.nextId++;
    const perf = this.perf;
    const started = perf?.now();
    const done = perf && started !== undefined ? () => perf.add({ kind: "call", name: method, arg: argLabel(args), ms: perf.now() - started }) : () => {};
    return new Promise((resolve, reject) => {
      const timer = this.timers.setTimeout(() => {
        if (!this.pending.delete(id)) return;
        reject(new Error(`asset worker: ${method} did not answer within ${this.timeoutMs / 1000} s`));
      }, this.timeoutMs);
      this.pending.set(id, {
        resolve: (v) => (this.timers.clearTimeout(timer), done(), resolve(v as Received<ReturnType<H[M]>>)),
        reject: (e) => (this.timers.clearTimeout(timer), reject(e)),
      });
      this.port.postMessage({ id, method, args } satisfies Request, transfer);
    });
  }

  close(): void {
    this.port.terminate?.();
    this.failed = new Error("asset worker closed");
    this.rejectAll(this.failed);
  }

  private fail(why: string): void {
    this.failed = new Error(`asset worker failed: ${why}`);
    this.port.terminate?.();
    this.rejectAll(this.failed);
  }

  private rejectAll(e: Error): void {
    const all = [...this.pending.values()];
    this.pending.clear();
    for (const p of all) p.reject(e);
  }

}

export interface ViewOptions extends AssetsOptions {
  /** the player's language: views come with the labels their localized-fields list names in it (else the prefab text) */
  loc?: Localizer;
}

declare global {
  interface Window {
    /** on pages opened with ?perf or ?e2e: the asset timings since the last take (main thread and worker) */
    __arcanePerf?: { take(): Promise<{ main: PerfEntry[]; worker: { entries: PerfEntry[]; bytesHeld: number; bundlesHeld: number } }> };
  }
}

/** The asset worker's methods, for the main thread. */
export class Assets extends Channel<AssetHandlers> implements GamedataSource {
  private readonly loc: Localizer | undefined;
  /** the textures sprites in use are drawn from, by key */
  private readonly textures = new SharedTextures((key) => this.call("texture", [key]));

  constructor(port: WorkerPort, options: ViewOptions = {}) {
    super(port, options);
    this.loc = options.loc;
  }

  /** Starts the asset worker over the imported content set; views are localized in `loc`. */
  static start(loc: Localizer, options?: AssetsOptions): Assets {
    const assets = Assets.over(new Worker(new URL("./assets.worker.ts", import.meta.url), { type: "module" }), { ...options, loc });
    // the 3D textures come in the GPU's own block formats where it samples them
    const formats = gpuFormats();
    void assets.call("setGpuFormats", [formats.scene, formats.ui]);
    // a raw set: the bundles not baked yet are baked in the background, once the first screen had the worker to itself
    if (__ARCANE_CONVERTER__ !== "dev") {
      const store = new ContentStore();
      const timer = globalThis.setTimeout(() => {
        assets.bake = bakeInBackground(
          {
            todo: async () => {
              await store.pruneBaked(__ARCANE_CONVERTER__); // what older clients baked; never a web pack's
              if (await store.isWebPack()) return null;
              return ["", ...(await store.bundleNames())];
            },
            worker: () => new Worker(new URL("./bake.worker.ts", import.meta.url), { type: "module" }),
          },
          Math.max(1, Math.min(4, Math.floor(navigator.hardwareConcurrency / 2) - 1)),
          `arcane-bake:${store.rootDir}`,
        );
      }, BAKE_AFTER_MS);
      assets.bake = { stop: () => globalThis.clearTimeout(timer) };
    }
    return assets;
  }

  /** baking the set in the background (bake/background.ts), stopped with the session */
  private bake: BackgroundBake | undefined;

  override close(): void {
    this.bake?.stop();
    super.close();
  }

  /** The asset methods over a worker hosting them (worker-host.ts); on ?perf / ?e2e pages timed (window.__arcanePerf). */
  static over(port: WorkerPort, options: ViewOptions = {}): Assets {
    const perf = perfEnabled() ? new PerfLog() : undefined;
    const assets = new Assets(port, { ...options, perf });
    if (perf) window.__arcanePerf = { take: async () => ({ main: perf.take(), worker: await assets.call("perf", []) }) };
    return assets;
  }

  /** Top-level gamedata tables (the worker parses the JSON once); see Gamedata. */
  tables(names: string[]): Promise<Record<string, unknown>> {
    return this.call("gamedata", [names]);
  }

  /** The passholder seasons' windows as the server serves them (`delta`: its gamedata delta, null: the content set's). */
  seasonWindows(delta: Uint8Array | null): Promise<SeasonWindow[]> {
    return this.call("seasonWindows", [delta]);
  }

  /** The stamp cards as the server serves them (`delta`: its gamedata delta, null: the content set's). */
  stamps(delta: Uint8Array | null): Promise<ServedStamps> {
    return this.call("stamps", [delta]);
  }

  /** An object of a bundle (loaded with its dependencies on first use) as plain data. */
  read(bundle: string, pathId: bigint): Promise<Record<string, unknown>> {
    return this.call("read", [bundle, pathId]);
  }

  /**
   * A Sprite of a bundle: its texture's bitmap (decoded in the worker, shared by the texture's sprites) and its
   * rectangle in it, its 9-slice border (l, b, r, t) and pixels per unit; a Texture2D comes whole, without border.
   * Close it when done (the texture's bitmap is closed when no sprite of it is in use).
   */
  async image(bundle: string, spritePathId: bigint | string): Promise<SpriteBitmap> {
    const rec = await this.call("sprite", [bundle, spritePathId]);
    const bitmap = await this.textures.acquire(rec.texture);
    let open = true;
    const close = () => {
      if (open) this.textures.release(rec.texture);
      open = false;
    };
    return { ...rec, bitmap, close };
  }

  /** A Sprite of a bundle as a bitmap of its own (the caller closes it), e.g. to hand to the 3D drawing. */
  async imageBitmap(bundle: string, spritePathId: bigint | string): Promise<ImageBitmap> {
    const img = await this.image(bundle, spritePathId);
    try {
      if (!("levels" in img.bitmap)) return await createImageBitmap(img.bitmap, ...img.rect);
      // its texture came as GPU data: its pixels as a bitmap, for this sprite alone
      const whole = (await this.call("texture", [img.texture, false])) as ImageBitmap;
      try {
        return await createImageBitmap(whole, ...img.rect);
      } finally {
        whole.close();
      }
    } finally {
      img.close();
    }
  }

  /** The object view `bundle` names in its serialized field `field` (e.g. a table of rows), references resolved; see view-data.ts. */
  viewData(bundle: string, field: string): Promise<Record<string, unknown> | null> {
    return this.call("viewData", [bundle, field]);
  }

  /** A plain value (a number, a struct of numbers) view `bundle` holds in its serialized field `field` (undefined: none). */
  async viewValue(bundle: string, field: string): Promise<unknown> {
    return (await this.viewData(bundle, field))?.[PLAIN_VALUE];
  }

  /** The key of the clip group view `bundle` names in its serialized field `field` (null: none). */
  async viewAudio(bundle: string, field: string): Promise<AudioKey | null> {
    const at = (await this.viewData(bundle, field))?.[OBJECT_AT] as DataRef | undefined;
    return at ? `${at.bundle}:${at.pathId}` : null;
  }

  /** An asset of a bundle by name, e.g. a gamedata icon "<bundle>/<name>" (see World.named). */
  named(bundle: string, name: string): Promise<{ bundle: string; pathId: bigint }> {
    return this.call("named", [bundle, name]);
  }

  /**
   * A unit model by its asset id "<bundle>/<prefab>" (content/unit.ts: detailPrefab / battlePrefab pick it; empty: the
   * fallback model), converted in the worker, its arrays moved here: see three/unit.ts to draw it.
   */
  unit(assetId: string): Promise<UnitData> {
    return this.call("unit", [assetId]);
  }

  /** How a unit's detail model (prefab `name` of `bundle`) stands on the unit screens' stage: see three/unit-details-stage.ts. */
  unitStage(bundle: string, name: string): Promise<UnitStage> {
    return this.call("unitStage", [bundle, name]);
  }

  /** A battle arena (an `env_*` scene bundle) as plain data (converted in the worker): see three/arena.ts to draw it. */
  arena(bundle: string): Promise<ArenaData> {
    return this.call("arena", [bundle]);
  }

  /** A tower's scene (an `env_tower_mode_*` bundle): its arena, floor markers and climbing camera (content/tower-scene.ts). */
  towerScene(bundle: string): Promise<TowerSceneData> {
    return this.call("towerScene", [bundle]);
  }

  /** A club war map's scene (its `env_club_war_*` bundle): its arena, bases and camera (content/club-war-scene.ts). */
  clubWarScene(bundle: string): Promise<ClubWarSceneData> {
    return this.call("clubWarScene", [bundle]);
  }

  /** The home screen's world (its `env_home_screen` scene bundle): islands, markers, camera, motions (content/home-scene.ts). */
  homeScene(bundle: string): Promise<HomeSceneData> {
    return this.call("homeScene", [bundle]);
  }

  /** A club expedition board (its view bundle): its room tiles and the scene under them (content/expedition-board.ts). */
  /** The squad select's 3D stage (its `env_squad_select` bundle): hall, camera, slot markers (content/squad-scene.ts). */
  squadScene(bundle: string): Promise<SquadSceneData> {
    return this.call("squadScene", [bundle]);
  }

  /** A campaign map's backdrop scene (its `env_campaign_background_*` bundle): arena and camera (content/campaign-backdrop.ts). */
  campaignBackdrop(bundle: string): Promise<CampaignBackdropData> {
    return this.call("campaignBackdrop", [bundle]);
  }

  /** A raid's showcase scene (its definition's showcase environment bundle), as its summary shows it (content/raid-showcase.ts). */
  raidShowcase(bundle: string): Promise<RaidShowcaseData> {
    return this.call("raidShowcase", [bundle]);
  }

  /** The render pipeline's post-processing programs (content/post-shaders.ts), for three/unity-post.ts. */
  postShaders(): Promise<PostShaders> {
    return this.call("postShaders", []);
  }

  /** A 3D part of a prefab ("" for the whole prefab) as scene data (content/prefab-part.ts): see three/arena.ts to draw it. */
  /** A battle effect's object (a key a visual sequence's `objects` names) as scene data: see three/battle-effects.ts. */
  effectObject(key: string): Promise<ArenaData> {
    return this.call("effectObject", [key]);
  }

  prefabPart(bundle: string, prefab: string, path: string): Promise<PrefabPart> {
    return this.call("prefabPart", [bundle, prefab, path]);
  }

  /** A prefab's cameras and timelines (content/cinematic.ts): its object tree, virtual cameras and directors, played by src/cine. */
  cinematic(bundle: string, prefab: string): Promise<CinematicData> {
    return this.call("cinematic", [bundle, prefab]);
  }

  /** A TextMesh Pro font asset by its key (a label's `fontRef`): glyphs, SDF atlas, fallbacks, material, source font (content/font-asset.ts). */
  fontAsset(key: FontKey): Promise<FontAssetData> {
    return this.call("fontAsset", [key]);
  }

  /** A TextMesh Pro sprite asset by its key (a label's `spriteRef`): its sprite characters, glyphs and fallbacks (content/sprite-asset.ts). */
  spriteAsset(key: FontKey): Promise<SpriteAssetData> {
    return this.call("spriteAsset", [key]);
  }

  /** A canvas graphic's material by its key (a graphic's `materialRef`): its shader's programs, properties and textures (content/ui-material.ts). */
  uiMaterial(key: MaterialKey): Promise<UiMaterialData> {
    return this.call("uiMaterial", [key]);
  }

  /** A font file (TrueType) of the content set by its key, with the characters it maps. */
  fontFile(key: FontKey): Promise<FontFileData> {
    return this.call("fontFile", [key]);
  }

  /** An AudioClip by its key "<bundle>:<path id>" as a file the browser decodes (Ogg Vorbis or WAV), converted in the worker. */
  audioClip(key: AudioKey): Promise<AudioClipData> {
    return this.call("audioClip", [key]);
  }

  /** A clip group by its key (a sound hook's, an effect's): its clips and how it plays (content/audio.ts). */
  audioGroup(key: AudioKey): Promise<AudioGroupData> {
    return this.call("audioGroup", [key]);
  }

  /** An audio mixer by its key (a clip group's `mixer`): groups, volumes, snapshots. */
  audioMixer(key: AudioKey): Promise<AudioMixerData> {
    return this.call("audioMixer", [key]);
  }

  expeditionBoard(viewBundle: string): Promise<ExpeditionBoardData> {
    return this.call("expeditionBoard", [viewBundle]);
  }

  /** The expedition floor select scene (content/expedition-floor-scene.ts), its floor widget as a node tree. */
  async expeditionFloorScene(bundle: string): Promise<ExpeditionFloorSceneData> {
    const d = await this.call("expeditionFloorScene", [bundle]);
    return { ...d, widget: hydrateTree(d.widget) };
  }

  /** Whether the app package's player data is imported (what only it holds is shown then). */
  hasPlayerData(): Promise<boolean> {
    return this.call("hasPlayerData", []);
  }

  /** The asset the app package's Resources table names `path` (e.g. "dotweensettings") as plain data; rejects without one. */
  playerObject(path: string): Promise<Record<string, unknown>> {
    return this.call("playerObject", [path]);
  }

  /**
   * Where the app package's Resources prefab `path` is, as a view stage takes a view's prefab: its file (a player data
   * bundle) and "@<path id>" of its root; rejects when no app package is imported.
   */
  async playerPrefabRoot(path: string): Promise<{ bundle: string; prefab: string }> {
    const at = await this.call("playerPrefabRoot", [path]);
    return { bundle: at.bundle, prefab: `@${at.pathId}` };
  }

  /** A shader of the engine's built-in resources in the app package (e.g. "UI/Default"); rejects without one. */
  playerShader(name: string): Promise<UnityShader> {
    return this.call("playerShader", [name]);
  }

  /**
   * A prefab of the app package's player data by its Resources path (e.g. "ui_view_backdropview/backdropview") as a
   * node tree, localized as a view's; rejects when no app package is imported.
   */
  async playerPrefab(path: string): Promise<UiTree> {
    const tree = hydrateTree(await this.call("playerPrefab", [path]));
    return this.asView(tree);
  }

  /** the content set's font mapping, read once (none: a set without one) */
  private mapping: Promise<PrimaryFont[]> | undefined;

  /** The primary font of the language the views show (font-mapping.ts); null when it has none. */
  async primaryFont(): Promise<PrimaryFont | null> {
    const language = this.loc?.language;
    if (!language) return null;
    this.mapping ??= this.call("fontMapping", []).catch(() => []);
    return (await this.mapping).find((p) => p.language === language) ?? null;
  }

  /** a view as it initializes: its overlay over its camera's canvas, its listed labels localized, its labels in the language's primary font */
  private async asView(tree: UiTree): Promise<UiTree> {
    overlayOnTop(tree.root);
    if (!this.loc) return tree;
    return mapViewFonts(localizeView(tree, this.loc), await this.primaryFont());
  }

  /**
   * A view bundle's prefab as a node tree (extracted in the worker), with the prefabs its components reference; `name`
   * picks one of several (its container file name, e.g. "world"), else the first. As the view initializes: its listed
   * labels show their Loc text (`localizeView`) and its labels take the language's primary font (`mapViewFonts`),
   * before any screen binds it.
   */
  async prefab(bundle: string, name?: string): Promise<UiTree> {
    const tree = hydrateTree(await this.call("prefab", name === undefined ? [bundle] : [bundle, name]));
    return this.asView(tree);
  }
}

/** A bitmap of its own as a sprite (the whole bitmap; closing the sprite closes it), e.g. a test's or a drawn one. */
export function standaloneSprite(bitmap: ImageBitmap, border: SpriteBitmap["border"] = [0, 0, 0, 0], ppu = 100): SpriteBitmap {
  return { texture: "", rect: [0, 0, bitmap.width, bitmap.height], border, pad: [0, 0, 0, 0], ppu, bitmap, close: () => bitmap.close() };
}

/** a sprite's texture as the main thread holds it: a bitmap, or GPU data */
export type SharedTexture = ImageBitmap | GpuImage;

/** Textures shared by the sprites in use: fetched once per key, a bitmap closed when the last user lets go. */
export class SharedTextures {
  private readonly held = new Map<string, { bitmap: Promise<SharedTexture>; users: number }>();

  constructor(private readonly fetch: (key: string) => Promise<SharedTexture>) {}

  /** the texture of `key`, held until `release(key)` */
  acquire(key: string): Promise<SharedTexture> {
    let h = this.held.get(key);
    if (!h) {
      const bitmap = this.fetch(key);
      h = { bitmap, users: 0 };
      this.held.set(key, h);
      const entry = h;
      bitmap.catch(() => this.held.get(key) === entry && this.held.delete(key)); // a failed fetch is not kept
    }
    h.users++;
    return h.bitmap;
  }

  release(key: string): void {
    const h = this.held.get(key);
    if (!h || --h.users > 0) return;
    this.held.delete(key);
    h.bitmap.then((b) => ("close" in b ? b.close() : undefined), () => {});
  }

  /** keys held now (tests) */
  get size(): number {
    return this.held.size;
  }
}
