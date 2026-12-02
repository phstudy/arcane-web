import { describe, expect, test } from "vitest";
import { chooseGraphics, levelOf, serverGraphics } from "../../src/graphics-quality";
import { readPrefs, writePrefs } from "../../src/prefs";
import { PipelineAssets, readPipelineAsset, SCENE_PIPELINE, UNIT_SCREEN_PIPELINE } from "../../src/three/pipeline-assets";

// The graphics level as the game picks it (the server's level for the device, the player's pick within what it
// allows) and the pipeline assets each level draws with.

class Mem implements Storage {
  private m = new Map<string, string>();
  get length() {
    return this.m.size;
  }
  clear() {
    this.m.clear();
  }
  getItem(k: string) {
    return this.m.get(k) ?? null;
  }
  key(i: number) {
    return [...this.m.keys()][i] ?? null;
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
  setItem(k: string, v: string) {
    this.m.set(k, v);
  }
}

describe("the graphics level", () => {
  test("follows the server's level until the player picks one", () => {
    const s = new Mem();
    serverGraphics(1, 0, s);
    expect(readPrefs(s)).toMatchObject({ graphics: "medium", autoGraphics: true });
    expect(chooseGraphics("low", s)).toBe(true);
    expect(readPrefs(s)).toMatchObject({ graphics: "low", autoGraphics: false });
    serverGraphics(0, 0, s);
    expect(readPrefs(s).graphics).toBe("low");
  });
  test("a picked level above the allowed one drops to it; the settings refuse one above it", () => {
    const s = new Mem();
    writePrefs({ graphics: "high", autoGraphics: false }, s);
    serverGraphics(2, 1, s);
    expect(readPrefs(s).graphics).toBe("medium");
    expect(chooseGraphics("high", s)).toBe(false);
    expect(readPrefs(s).graphics).toBe("medium");
    expect(chooseGraphics("low", s)).toBe(true);
    serverGraphics(0, 0, s);
  });
  test("a level number the server does not define is the highest", () => {
    expect(levelOf(7)).toBe("high");
    expect(levelOf(2)).toBe("low");
  });
});

const asset = (o: Record<string, number>) => ({
  m_MSAA: 1,
  m_RequireDepthTexture: 1,
  m_SupportsHDR: 1,
  m_RenderScale: 1,
  m_ColorGradingLutSize: 32,
  m_MainLightShadowsSupported: 1,
  m_MainLightShadowmapResolution: 2048,
  m_ShadowCascadeCount: 1,
  m_ShadowDistance: 30,
  m_ShadowDepthBias: 1,
  m_ShadowNormalBias: 1,
  m_SoftShadowsSupported: 0,
  ...o,
});

describe("pipeline assets", () => {
  test("a pipeline asset's fields as the cameras follow them", () => {
    const low = readPipelineAsset(asset({ m_SupportsHDR: 0, m_RequireDepthTexture: 0, m_RenderScale: 0.8, m_ColorGradingLutSize: 16, m_MainLightShadowsSupported: 0 }));
    expect(low).toEqual({ msaa: 1, depthTexture: false, hdr: false, renderScale: 0.8, lutSize: 16, shadows: null });
    const ui = readPipelineAsset(asset({ m_MSAA: 2, m_ShadowDistance: 4, m_SoftShadowsSupported: 1, m_RenderScale: 0.97 }));
    expect(ui.msaa).toBe(2);
    expect(ui.renderScale).toBe(1);
    expect(ui.shadows).toEqual({ resolution: 2048, cascades: 1, distance: 4, depthBias: 1, normalBias: 1, soft: true });
  });
  test("each level's assets from the app package; without one the high level's settings", async () => {
    const p = new PipelineAssets("medium");
    await p.load({ hasPlayerData: async () => false, playerObject: async () => Promise.reject(new Error("none")) });
    expect(p.scene()).toBe(SCENE_PIPELINE);
    expect(p.ui()).toBe(UNIT_SCREEN_PIPELINE);
    const read: string[] = [];
    await p.load({
      hasPlayerData: async () => true,
      playerObject: async (path: string) => (read.push(path), asset({ m_ShadowDistance: path.includes("ui_") ? 4 : 30, m_MainLightShadowmapResolution: path.endsWith("medium_srp") ? 512 : 2048 })),
    });
    expect(read).toContain("render_pipelines/ui_mid_srp");
    expect(p.scene().shadows?.resolution).toBe(512);
    expect(p.ui().shadows?.distance).toBe(4);
    p.setLevel("high");
    expect(p.scene().shadows?.resolution).toBe(2048);
  });
});
