// The materials canvas graphics draw with, loaded through the Assets API before a screen draws (sceneImages) with the
// textures they hold: each graphic's own material (Assets.uiMaterial: its shader's programs, properties, textures), or
// the canvas's default material (the engine's UI/Default). A material asked for while drawing is loaded then, and the
// listeners told (the screen draws again).
import type { Assets } from "../content/assets";
import type { UiMaterialData } from "../content/ui-material";
import { UI_DEFAULT } from "./gl/builtin";
import type { UnityShader } from "../unity/shader";
import type { GlMaterial, TextureSource } from "./gl/renderer";
import { imageKey, materialRefs, type UiTree } from "./tree";

/**
 * the canvas's default material: UI/Default with its defaults — the app package's own compiled shader once a session
 * with it began (useDefaultShader), else the engine's shader as gl/builtin.ts gives it
 */
export const DEFAULT_MATERIAL: GlMaterial = { name: "Default UI Material", shader: UI_DEFAULT, keywords: [], floats: {}, colors: {}, textures: {} };

/** Draws the default material with `shader` (the app package's UI/Default), or gl/builtin.ts's again (undefined). */
export function useDefaultShader(shader: UnityShader | undefined): void {
  DEFAULT_MATERIAL.shader = shader ?? UI_DEFAULT;
}

/** A material's data as drawn: its textures' sources by property (none: the shader's default); a shader without a GLSL program draws as UI/Default. */
export function glMaterial(data: UiMaterialData, sources: ReadonlyMap<string, TextureSource> = new Map()): GlMaterial {
  const textures: Record<string, { source: TextureSource | null; st: readonly number[] }> = {};
  for (const [k, t] of Object.entries(data.textures)) textures[k] = { source: t.image ? (sources.get(imageKey(t.image)) ?? null) : null, st: t.st };
  return { name: data.name, shader: data.shader && data.shader.passes.length ? data.shader : DEFAULT_MATERIAL.shader, keywords: data.keywords, floats: data.floats, colors: data.colors, textures };
}

export type MaterialSource = Pick<Assets, "uiMaterial" | "image">;

export class MaterialStore {
  private readonly loaded = new Map<string, GlMaterial>();
  private readonly loading = new Map<string, Promise<void>>();
  private readonly listeners = new Set<() => void>();
  private source: MaterialSource | undefined;

  /** Where materials load from (set when the session starts). */
  use(source: MaterialSource | undefined): void {
    this.source = source;
  }

  /** whether materials can load (a source is set) */
  get available(): boolean {
    return this.source !== undefined;
  }

  /** a loaded material (undefined: not loaded, or it failed) */
  get(key: string): GlMaterial | undefined {
    return this.loaded.get(key);
  }

  /** whether `key` is loading (a graphic waits for its material rather than drawing with another) */
  pending(key: string): boolean {
    return this.loading.has(key) && !this.loaded.has(key);
  }

  /** Calls `fn` when materials asked for while drawing have loaded; returns the unsubscribe. */
  onLoaded(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Loads materials (with their textures). */
  load(keys: Iterable<string>): Promise<void> {
    const src = this.source;
    if (!src) return Promise.resolve();
    return Promise.all([...keys].map((k) => this.once(src, k))).then(() => {});
  }

  /** While drawing: a material not loaded yet is loaded, and the listeners told when it has. */
  request(key: string): void {
    const src = this.source;
    if (!src || this.loading.has(key)) return;
    void this.once(src, key).then(() => this.listeners.forEach((fn) => fn()));
  }

  private once(src: MaterialSource, key: string): Promise<void> {
    let p = this.loading.get(key);
    if (!p) {
      p = (async () => {
        const data = await src.uiMaterial(key);
        const sources = new Map<string, TextureSource>();
        await Promise.all(
          Object.values(data.textures).map(async (t) => {
            if (!t.image || sources.has(imageKey(t.image))) return;
            // kept while the page lives: materials are few and shared by every screen
            const img = await src.image(t.image.bundle, t.image.pathId).catch(() => null);
            if (img) sources.set(imageKey(t.image), img.bitmap);
          }),
        );
        this.loaded.set(key, glMaterial(data, sources));
      })().catch((e: unknown) => console.warn(`material ${key} did not load`, e));
      this.loading.set(key, p);
    }
    return p;
  }
}

/** the graphics' materials, one store for the page */
export const materials = new MaterialStore();

/** Loads the materials the trees' graphics draw with (before they are drawn). */
export function loadTreeMaterials(trees: readonly UiTree[]): Promise<void> {
  const keys = new Set<string>();
  for (const t of trees) for (const k of materialRefs(t)) keys.add(k);
  return materials.load(keys);
}
