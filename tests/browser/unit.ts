// Test page for unit models: a synthetic unit (skinned quad, rigid prop, clip) rendered with WebGL and sampled, the
// placeholder, and real units from the content set (conversion batch, a render to compare with the original look).
import * as THREE from "three";
import { Assets } from "../../src/content/assets";
import { extractUnit, type UnitData } from "../../src/content/unit";
import { World } from "../../src/content/world";
import { buildUnit, loadUnit, type Unit } from "../../src/three/unit";
import { UnityEnv } from "../../src/three/unity-material";
import { neutralArena } from "../../src/three/arena";
import { BattleScene } from "../../src/three/battle-scene";
import { UnitDetailsStage } from "../../src/three/unit-details-stage";
import { unitBundle } from "../support/make-unit";

/** straight down light, no ambient */
function topLight(): UnityEnv {
  const env = new UnityEnv();
  env.setLights([{ type: 1, color: [1, 1, 1], position: [0, 0, 0], forward: [0, -1, 0], range: 10, spotAngle: 30, innerSpotAngle: null, cullingMask: -1 }]);
  env.setFlatAmbient([0, 0, 0], 0);
  return env;
}

export type Pixel = [number, number, number, number];

function renderer(width: number, height: number): THREE.WebGLRenderer {
  const r = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true });
  r.setPixelRatio(1);
  r.setSize(width, height);
  r.outputColorSpace = THREE.SRGBColorSpace;
  document.body.appendChild(r.domElement);
  return r;
}

function pixelAt(r: THREE.WebGLRenderer, x: number, y: number): Pixel {
  const gl = r.getContext();
  const out = new Uint8Array(4);
  gl.readPixels(x, r.domElement.height - 1 - y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, out);
  return [...out] as Pixel;
}

async function syntheticData(): Promise<UnitData> {
  const bundle = unitBundle({ hierarchy: false });
  const world = new World(async (name) => (name === "unit_test" ? bundle : null));
  return world.withBundle("unit_test", () => extractUnit(world, "unit_test/u_test"));
}

let realAssets: Assets | undefined;
const assets = () => (realAssets ??= new Assets(new Worker(new URL("./ui-real.worker.ts", import.meta.url), { type: "module" })));

const unitPage = {
  /** the 3D views a screen makes, each made and disposed `times` times: whether each one's WebGL context was given back */
  contextsLost(times: number): { details: boolean[]; battle: boolean[] } {
    const lost = (make: (c: HTMLCanvasElement) => { renderer: THREE.WebGLRenderer; dispose(): void }) =>
      Array.from({ length: times }, () => {
        const view = make(document.createElement("canvas"));
        const gl = view.renderer.getContext();
        view.dispose();
        return gl.isContextLost();
      });
    return { details: lost((c) => new UnitDetailsStage(c)), battle: lost((c) => new BattleScene(c, neutralArena())) };
  },
  /**
   * The synthetic unit seen from the front (camera on -z of the original), orthographic, 1 world unit = 16 px; sampled
   * at x = 0.125 (the red half of the texture) at heights in world units, at clip times 0 and 1.
   */
  async synthetic(heights: number[]): Promise<{ t0: Pixel[]; t1: Pixel[]; clips: string[]; meshes: number }> {
    const unit = buildUnit(await syntheticData(), topLight());
    if (unit.failed) throw new Error(unit.failed);
    const r = renderer(64, 128);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0, 0, 0);
    scene.add(unit.object3d);
    const camera = new THREE.OrthographicCamera(-2, 2, 7, -1, 0.1, 20);
    camera.position.set(0, 0, -5);
    camera.lookAt(0, 0, 0);
    const sample = () => heights.map((h) => pixelAt(r, 30, Math.round((7 - h) * 16)));
    const action = unit.mixer.clipAction(unit.clips.get("combat_idle")!);
    action.play();
    unit.mixer.setTime(0);
    r.render(scene, camera);
    const t0 = sample();
    unit.mixer.setTime(0.999);
    r.render(scene, camera);
    const t1 = sample();
    let meshes = 0;
    unit.object3d.traverse((o) => void ((o as THREE.Mesh).isMesh && meshes++));
    unit.dispose();
    r.dispose();
    r.domElement.remove();
    return { t0, t1, clips: [...unit.clips.keys()], meshes };
  },

  /**
   * The synthetic unit (same view as `synthetic`) sampled at heights while "props_off" plays (the prop's GameObject and
   * the body's renderer off), and again once it stopped.
   */
  async toggled(heights: number[]): Promise<{ off: Pixel[]; after: Pixel[] }> {
    const unit = buildUnit(await syntheticData(), topLight());
    if (unit.failed) throw new Error(unit.failed);
    const r = renderer(64, 128);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0, 0, 0);
    scene.add(unit.object3d);
    const camera = new THREE.OrthographicCamera(-2, 2, 7, -1, 0.1, 20);
    camera.position.set(0, 0, -5);
    camera.lookAt(0, 0, 0);
    const sample = () => heights.map((h) => pixelAt(r, 30, Math.round((7 - h) * 16)));
    const action = unit.mixer.clipAction(unit.clips.get("props_off")!);
    action.play();
    unit.mixer.setTime(0.5);
    r.render(scene, camera);
    const off = sample();
    action.stop();
    unit.mixer.update(0);
    r.render(scene, camera);
    const after = sample();
    unit.dispose();
    r.dispose();
    r.domElement.remove();
    return { off, after };
  },

  /** buildUnit on data that does not convert, and loadUnit on a bundle the worker fails on: placeholders */
  async placeholders(): Promise<{ broken: string | undefined; rejected: string | undefined; name: string }> {
    const data = await syntheticData();
    data.meshes[0]!.node = 999;
    const broken = buildUnit(data);
    const rejected = await loadUnit({ unit: () => Promise.reject(new Error("no unit prefab")) }, "unit_nothing/u_nothing");
    return { broken: broken.failed, rejected: rejected.failed, name: broken.object3d.name };
  },

  /**
   * Converts real unit models (asset ids) in the worker and builds them: the ones that convert with the name of the
   * prefab they came from and their clips with on / off tracks (a static prop has no clips); the failures with reasons.
   */
  async batch(assetIds: string[]): Promise<{ ok: { id: string; name: string; toggling: string[] }[]; failed: [string, string][]; ms: number }> {
    const ok: { id: string; name: string; toggling: string[] }[] = [];
    const failed: [string, string][] = [];
    const t0 = performance.now();
    for (const id of assetIds) {
      let data: UnitData;
      try {
        data = await assets().unit(id);
      } catch (e) {
        failed.push([id, e instanceof Error ? e.message : String(e)]);
        continue;
      }
      const unit: Unit = buildUnit(data);
      if (unit.failed) failed.push([id, unit.failed]);
      else ok.push({ id, name: data.name, toggling: data.clips.filter((c) => c.tracks.some((t) => t.property === "active" || t.property === "enabled")).map((c) => c.name) });
      unit.dispose();
    }
    return { ok, failed, ms: performance.now() - t0 };
  },

  /** a real unit with a fixed viewer camera, background and ground, at a clip time; PNG data URL */
  async render(assetId: string, clip: string, time: number, width: number, height: number): Promise<{ png: string; failed?: string; skipped: string[] }> {
    const data = await assets().unit(assetId);
    const unit = buildUnit(data);
    const r = renderer(width, height);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x2b3a55);
    const ground = new THREE.Mesh(new THREE.CircleGeometry(1.2, 48), new THREE.MeshBasicMaterial({ color: 0x1d2840 }));
    ground.rotation.x = -Math.PI / 2;
    scene.add(ground, unit.object3d);
    const camera = new THREE.PerspectiveCamera(30, width / height, 0.01, 100);
    camera.position.set(1.2, 1.1, 3.2);
    camera.lookAt(0, 0.55, 0);
    const c = unit.clips.get(clip);
    if (c) {
      unit.mixer.clipAction(c).play();
      unit.mixer.setTime(time);
    }
    r.render(scene, camera);
    const png = r.domElement.toDataURL("image/png");
    unit.dispose();
    return { png, failed: unit.failed, skipped: data.skipped };
  },
};

declare global {
  interface Window {
    unitPage: typeof unitPage;
  }
}
window.unitPage = unitPage;
document.title = "ready";
