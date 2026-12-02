// The unit details' promotion token ("shard") beside the shard count: a 3D frame (the unit tier's frame prefab, its
// portrait quad showing the unit's shard portrait, its sparkles) filmed by the view's shards camera into a render
// texture that both promotion RawImages show (the promote row's and the locked unit's). The frame stands still for its
// wait, then sways about its up axis by its max angle × sin(t × speed), as its own settings say (t from its start).
// The RawImages show once the frame is there, as the game turns them on then.
import type { Assets } from "../content/assets";
import type { CinematicData } from "../content/cinematic";
import type { Gamedata, Row } from "../content/gamedata";
import { motionNow } from "../motion/clock";
import { PartFilm } from "../three/part-film";
import { RenderTextures, type RenderTexture } from "../three/render-textures";
import { showRenderTexture } from "../ui/render-texture";
import { setActive, type UiTree } from "../ui/tree";
import * as THREE from "three";
import { locateIcons } from "./bind";
import { DETAILS } from "./unit-details-bindings";

/** the view's camera that films the token (its target is the shards render texture) */
export const SHARDS_CAMERA = "World Space/Shards/Camera";
/** the shards render texture's size */
export const SHARD_TEXTURE_SIZE = 512;
const SHARDS_SCRIPT = "UnitDetailsShards";

/** how the frame sways: still for `wait` seconds, then `max`° × sin(t × `speed`) (t from its start) */
export interface ShardSway {
  wait: number;
  max: number;
  speed: number;
}

/** the frame's turn `t` seconds after it started (degrees about its up axis) */
export const shardTurn = (s: ShardSway, t: number): number => (t < s.wait ? 0 : s.max * Math.sin(t * s.speed));

/** The frame prefab ("<bundle>/<prefab>") and the portrait texture ("<bundle>/<name>") of a unit, or null without. */
export function shardTokenOf(gd: Gamedata, def: Row): { frame: string; portrait: string } | null {
  const frame = String(gd.byId("unitTierVisualDef").get(Number(def.visualTierCategory ?? 0))?.characterShardFrameMaterial ?? "");
  const portrait = String(def.characterShardMaterial ?? "");
  return frame.includes("/") && portrait.includes("/") ? { frame, portrait } : null;
}

/**
 * The frame's settings (its sway, and the name of the mesh its portrait texture goes on), from its own component: the
 * first one, or the one on the object named `on` (a view holding more than one).
 */
export function shardFrameSettings(c: Pick<CinematicData, "components" | "rig">, on?: string): { sway: ShardSway; portrait: string | null } {
  const f = c.components.find((x) => x.script === SHARDS_SCRIPT && (on === undefined || c.rig.nodes[x.node]?.name === on))?.fields ?? {};
  const num = (k: string, d: number) => (typeof f[k] === "number" ? (f[k] as number) : d);
  const node = (f._portrait as { node?: number } | null | undefined)?.node;
  return { sway: { wait: num("_waitInSecsBeforeStart", 3), max: num("_maxAngle", 20), speed: num("_rotSpeed", 1) }, portrait: node === undefined ? null : (c.rig.nodes[node]?.name ?? null) };
}

const split = (id: string): [string, string] => [id.slice(0, id.indexOf("/")), id.slice(id.indexOf("/") + 1)];

/** A unit details screen's token: one film into one render texture, shown on both promotion RawImages. */
export class ShardToken {
  private readonly textures = new RenderTextures(motionNow, { w: SHARD_TEXTURE_SIZE, h: SHARD_TEXTURE_SIZE }, 1);
  private film: { film: PartFilm; texture: RenderTexture; tex: THREE.Texture; key: string } | null = null;
  private loading = "";
  private disposed = false;

  constructor(private readonly assets: Pick<Assets, "prefabPart" | "cinematic" | "named" | "imageBitmap">) {}

  /**
   * Films unit `def`'s token on the view (`viewBundle`'s prefab `viewPrefab`); `changed` once it shows. Another unit's
   * token replaces it; the same one stays.
   */
  async show(view: UiTree, viewBundle: string, viewPrefab: string, gd: Gamedata, def: Row, changed: () => void): Promise<void> {
    const token = shardTokenOf(gd, def);
    const key = token ? `${token.frame}|${token.portrait}` : "";
    const raws = [view.root.find(DETAILS.promoMaterialIcon), view.root.find(DETAILS.lockedMaterialIcon)];
    if (this.film?.key === key || this.loading === key) {
      if (this.film) for (const r of raws) showRenderTexture(r, this.film.texture);
      return;
    }
    this.clear();
    for (const r of raws) {
      showRenderTexture(r, null);
      setActive(r, false);
    }
    if (!token) return;
    this.loading = key;
    const [fb, fp] = split(token.frame);
    const [camera, frame, settings, icons] = await Promise.all([
      this.assets.prefabPart(viewBundle, viewPrefab, SHARDS_CAMERA),
      this.assets.prefabPart(fb, fp, ""),
      this.assets.cinematic(fb, fp).then(shardFrameSettings),
      locateIcons(this.assets, [token.portrait]),
    ]);
    const ref = icons.get(token.portrait);
    const bitmap = ref ? await this.assets.imageBitmap(ref.bundle, ref.pathId) : null;
    if (this.disposed || this.loading !== key) {
      bitmap?.close();
      return;
    }
    this.loading = "";
    const film = new PartFilm(camera, undefined, (t) => shardTurn(settings.sway, t));
    film.setModel(frame);
    // the portrait quad shows the unit's shard portrait
    const tex = new THREE.Texture(bitmap ?? undefined);
    tex.flipY = false; // top row first, like every decoded texture the programs read
    tex.colorSpace = THREE.NoColorSpace;
    tex.needsUpdate = true;
    if (settings.portrait) for (const m of film.modelMaterials(settings.portrait)) if (m.uniforms._MainTex) m.uniforms._MainTex.value = tex;
    const texture = this.textures.add(film);
    this.film = { film, texture, tex, key };
    for (const r of raws) {
      showRenderTexture(r, texture);
      setActive(r, true);
    }
    changed();
  }

  private clear(): void {
    const f = this.film;
    this.film = null;
    if (!f) return;
    f.texture.remove();
    f.film.dispose();
    (f.tex.image as ImageBitmap | undefined)?.close?.();
    f.tex.dispose();
  }

  dispose(): void {
    this.disposed = true;
    this.clear();
    this.textures.dispose();
  }
}

/** the view's skin shard: its frame (shown while the skin preview is open) and the camera filming it */
export const SKIN_SHARD = { camera: "World Space/Shards/skinsShard/Camera", frame: "World Space/Shards/skinsShard/skins_frame" } as const;

/**
 * The skin preview's shard beside its count: the view's own skin frame, its portrait quad showing the previewed skin's
 * shard picture, filmed by its camera into the render texture the count's icon shows. It is there while the preview is
 * open (its sparkles start as it comes on); another skin swaps the picture and starts the sway over (still for its
 * wait, then swaying).
 */
export class SkinShard {
  private readonly textures = new RenderTextures(motionNow, { w: SHARD_TEXTURE_SIZE, h: SHARD_TEXTURE_SIZE }, 1);
  private film: { film: PartFilm; texture: RenderTexture; tex: THREE.Texture; portrait: string } | null = null;
  /** the film's time the sway started from (seconds since the film started) */
  private swayFrom = 0;
  /** what is being loaded: the film (its first picture), or null */
  private loading: Promise<void> | null = null;
  private wanted: string | null = null;
  private disposed = false;

  constructor(private readonly assets: Pick<Assets, "prefabPart" | "cinematic" | "named" | "imageBitmap">) {}

  /**
   * Shows skin shard picture `portrait` ("<bundle>/<name>") on the view's skin item icon (null: the preview closed, the
   * shard goes); `changed` once it shows.
   */
  async show(view: UiTree, viewBundle: string, viewPrefab: string, portrait: string | null, icon: string, changed: () => void): Promise<void> {
    const raw = view.root.find(icon);
    this.wanted = portrait;
    if (!portrait) {
      this.clear();
      return;
    }
    if (!this.film) {
      this.loading ??= this.load(viewBundle, viewPrefab).finally(() => (this.loading = null));
      await this.loading;
    }
    const film = this.film as SkinShard["film"];
    if (!film || this.disposed || this.wanted !== portrait) return;
    if (film.portrait !== portrait) {
      const icons = await locateIcons(this.assets, [portrait]);
      const ref = icons.get(portrait);
      const bitmap = ref ? await this.assets.imageBitmap(ref.bundle, ref.pathId) : null;
      if (this.film !== film || this.wanted !== portrait) {
        bitmap?.close();
        return;
      }
      (film.tex.image as ImageBitmap | undefined)?.close?.();
      film.tex.image = bitmap ?? undefined;
      film.tex.needsUpdate = !!bitmap;
      film.portrait = portrait;
      // the frame starts its sway over (still for its wait, then swaying)
      this.swayFrom = film.film.elapsed;
    }
    showRenderTexture(raw, film.texture);
    setActive(raw, true);
    changed();
  }

  /** the shard picture filmed now (null: none) */
  get shown(): string | null {
    return this.film?.portrait || null;
  }

  private async load(viewBundle: string, viewPrefab: string): Promise<void> {
    const [camera, frame, settings] = await Promise.all([
      this.assets.prefabPart(viewBundle, viewPrefab, SKIN_SHARD.camera),
      this.assets.prefabPart(viewBundle, viewPrefab, SKIN_SHARD.frame),
      this.assets.cinematic(viewBundle, viewPrefab).then((c) => shardFrameSettings(c, SKIN_SHARD.frame.slice(SKIN_SHARD.frame.lastIndexOf("/") + 1))),
    ]);
    if (this.disposed || !this.wanted) return;
    const film = new PartFilm(camera, undefined, (t) => shardTurn(settings.sway, t - this.swayFrom));
    film.setModel(frame);
    const tex = new THREE.Texture();
    tex.flipY = false; // top row first, like every decoded texture the programs read
    tex.colorSpace = THREE.NoColorSpace;
    if (settings.portrait) for (const m of film.modelMaterials(settings.portrait)) if (m.uniforms._MainTex) m.uniforms._MainTex.value = tex;
    this.swayFrom = 0;
    this.film = { film, texture: this.textures.add(film), tex, portrait: "" };
  }

  private clear(): void {
    const f = this.film;
    this.film = null;
    if (!f) return;
    f.texture.remove();
    f.film.dispose();
    (f.tex.image as ImageBitmap | undefined)?.close?.();
    f.tex.dispose();
  }

  dispose(): void {
    this.disposed = true;
    this.clear();
    this.textures.dispose();
  }
}
