// The render pipeline assets the 3D cameras draw with, one pair per graphics level (the app package's Resources
// "render_pipelines/…": the scenes' asset, and the unit screens' asset those screens switch to while they show). The
// level follows the settings (graphics-quality.ts); a camera reads its asset each frame, so a change of level shows
// at once. Without the app package every level draws with the high level's settings.
import type { Assets } from "../content/assets";
import { onPrefsChange, readPrefs, type Graphics } from "../prefs";

/** The pipeline asset fields the cameras follow. */
export interface PipelineAsset {
  /** multisampling of the camera target (1: off) */
  msaa: number;
  /** the camera depth texture is available to programs */
  depthTexture: boolean;
  /** the camera target holds high dynamic range (half floats); else 8 bits a channel */
  hdr: boolean;
  /** the camera target's size as a share of the camera's pixels (the picture is stretched to the screen) */
  renderScale: number;
  /** the colour grading lookup's size (low dynamic range grading) */
  lutSize: number;
  /** main light shadows (null: off) */
  shadows: { resolution: number; cascades: number; distance: number; depthBias: number; normalBias: number; soft: boolean } | null;
}

/** The scenes' pipeline asset at the game's high setting (what draws without the app package). */
export const SCENE_PIPELINE: PipelineAsset = {
  msaa: 1,
  depthTexture: true,
  hdr: true,
  renderScale: 1,
  lutSize: 32,
  shadows: { resolution: 2048, cascades: 1, distance: 30, depthBias: 1.51, normalBias: 0.67, soft: false },
};

/** The unit screens' pipeline asset at the game's high setting (multisampled twice, short soft shadows). */
export const UNIT_SCREEN_PIPELINE: PipelineAsset = {
  msaa: 2,
  depthTexture: true,
  hdr: true,
  renderScale: 1,
  lutSize: 32,
  shadows: { resolution: 2048, cascades: 1, distance: 4, depthBias: 4, normalBias: 2, soft: true },
};

/** the assets' Resources names per level: the scenes' and the unit screens' */
export const PIPELINE_NAMES: Record<"scene" | "ui", Record<Graphics, string>> = {
  scene: { high: "high_srp", medium: "medium_srp", low: "low_srp" },
  ui: { high: "ui_srp", medium: "ui_mid_srp", low: "ui_low_srp" },
};

/** a render scale this close to 1 draws at full size (as the pipeline rounds it) */
const RENDER_SCALE_SNAP = 0.05;

const num = (v: unknown, fallback = 0): number => (typeof v === "number" ? v : fallback);

/** A pipeline asset's fields as the cameras follow them. */
export function readPipelineAsset(o: Record<string, unknown>): PipelineAsset {
  const scale = num(o.m_RenderScale, 1);
  return {
    msaa: Math.max(1, num(o.m_MSAA, 1)),
    depthTexture: num(o.m_RequireDepthTexture) !== 0,
    hdr: num(o.m_SupportsHDR) !== 0,
    renderScale: Math.abs(1 - scale) < RENDER_SCALE_SNAP ? 1 : scale,
    lutSize: num(o.m_ColorGradingLutSize, 32),
    shadows:
      num(o.m_MainLightShadowsSupported) !== 0
        ? {
            resolution: num(o.m_MainLightShadowmapResolution, 2048),
            cascades: num(o.m_ShadowCascadeCount, 1),
            distance: num(o.m_ShadowDistance, 50),
            depthBias: num(o.m_ShadowDepthBias, 1),
            normalBias: num(o.m_ShadowNormalBias, 1),
            soft: num(o.m_SoftShadowsSupported) !== 0,
          }
        : null,
  };
}

/** The assets of every level, and the level the settings choose. */
export class PipelineAssets {
  private readonly loaded = new Map<string, PipelineAsset>();
  /** the level drawn at: the settings' (read when first drawn) until it changes */
  private level: Graphics | null;

  constructor(level: Graphics | null = null) {
    this.level = level;
  }

  private current(): Graphics {
    return (this.level ??= readPrefs().graphics);
  }

  /** draws with the assets of `level` from now on */
  setLevel(level: Graphics): void {
    this.level = level;
  }

  /** the scenes' asset of the level */
  scene = (): PipelineAsset => this.loaded.get(PIPELINE_NAMES.scene[this.current()]) ?? SCENE_PIPELINE;
  /** the unit screens' asset of the level */
  ui = (): PipelineAsset => this.loaded.get(PIPELINE_NAMES.ui[this.current()]) ?? UNIT_SCREEN_PIPELINE;

  /** Reads every level's assets from the app package (none imported: the defaults stay). */
  async load(read: Pick<Assets, "hasPlayerData" | "playerObject">): Promise<void> {
    if (!(await read.hasPlayerData())) return;
    const names = [...Object.values(PIPELINE_NAMES.scene), ...Object.values(PIPELINE_NAMES.ui)];
    await Promise.all(
      names.map(async (n) => {
        const o = await read.playerObject(`render_pipelines/${n}`).catch((e: unknown) => (console.warn(`pipeline asset ${n} did not load`, e), null));
        if (o) this.loaded.set(n, readPipelineAsset(o));
      }),
    );
  }
}

/** the page's pipeline assets, at the level the settings choose */
export const pipelines = new PipelineAssets();
onPrefsChange((p) => pipelines.setLevel(p.graphics));
