// Test page for the 3D worlds over the real content set (ARCANE_CONTENT_DIR, served by the dev server's test route):
// a world drawn alone at 2400×1080, as its screen draws it, on a fixed scene clock, for a person to
// look at. `window.scenes.board(rooms, time)` shows a club expedition floor's board,
// `window.scenes.seeker(time)` the guide's flame (its program comes from the app package: ARCANE_PLAYER_DIR),
// `window.scenes.home(time)` the home screen's islands, `window.scenes.rewardChest(model, time)` the reward chest view's
// world (a raid's or the club expedition's chest) with the chest `model` on it, `window.scenes.victory(time)` the
// battle victory view's world (its fireworks: rockets bursting into sparkles where they die).
import { Assets } from "../../src/content/assets";
import { Loc } from "../../src/content/loc";
import { BOARD_VIEW } from "../../src/screens/expeditions-bindings";
import { ExpeditionBoardWorld, type BoardRoom } from "../../src/three/expedition-board-world";
import { postPrograms } from "../../src/three/unity-post";
import { Seeker, SEEKER, SEEKER_TEXTURE_SIZE, SEEKER_VIEW } from "../../src/screens/seeker";
import { RenderTextures } from "../../src/three/render-textures";
import { renderTextureOf } from "../../src/ui/render-texture";
import { HOME_SCENE_BUNDLE } from "../../src/content/plain";
import { HomeWorld } from "../../src/three/home-world";
import { CHEST_VIEW } from "../../src/screens/raids-bindings";
import { mountRewardChest } from "../../src/screens/reward-chest";
import { filmedWorld, MountedStage } from "../../src/screens/view-stage-mount";
import { VICTORY_VIEW } from "../../src/screens/battle-result";

const canvas = document.getElementById("world") as HTMLCanvasElement;
/** the game's screen size the pictures are compared at */
const W = 2400, H = 1080;
const assets = new Assets(new Worker(new URL("./ui-real.worker.ts", import.meta.url), { type: "module" }), { loc: new Loc(new Map()) });

async function board(rooms: BoardRoom[], time: number): Promise<void> {
  const [data, post] = await Promise.all([assets.expeditionBoard(BOARD_VIEW), postPrograms(assets)]);
  const units = new Map(
    await Promise.all(
      [...new Set([...data.tiles.empty, data.tiles.battle, data.tiles.deploy, data.tiles.chest, data.tiles.boss].flatMap((t) => (t.animated ? [t.animated.unit] : [])))].map(
        async (id) => [id, await assets.unit(id)] as const,
      ),
    ),
  );
  const world = new ExpeditionBoardWorld(canvas);
  world.show(data, post);
  world.setUnits(units);
  world.setRooms(rooms, "layout");
  world.resize(W, H);
  // the scene's clock runs up to `time` in frames, as the screen's would (particles need their history)
  for (let t = 0; t <= time; t += 1 / 30) world.render(t);
  world.render(time);
}

/**
 * The seeker's flame filmed alone into its render texture, stepped in frames up to `time` seconds: the texture drawn
 * at the top left of the page's canvas, and how many of its pixels are not transparent.
 */
async function seeker(time: number): Promise<{ opaque: number }> {
  const tree = await assets.prefab(SEEKER_VIEW);
  let now = 0;
  const textures = new RenderTextures(() => now, { w: SEEKER_TEXTURE_SIZE, h: SEEKER_TEXTURE_SIZE }, 1);
  let loaded: () => void = () => {};
  const ready = new Promise<void>((r) => (loaded = r));
  // the seeker says it changed when its flame's model has loaded
  const s: Seeker = new Seeker(tree, assets, () => s?.modelLoaded && loaded(), textures);
  await ready;
  s.show({ animation: "", view: "", pointAtId: "", anchor: { x: 0.5, y: 0.5 }, pivot: { x: 0.5, y: 0.5 }, offset: { x: 0, y: 0 } });
  const source = renderTextureOf(tree.root.find(SEEKER.image).component("RawImage")!)!;
  for (now = 0; now <= time; now += 1 / 30) source.refresh();
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(textures.canvas as HTMLCanvasElement, 0, 0);
  const probe = new OffscreenCanvas(SEEKER_TEXTURE_SIZE, SEEKER_TEXTURE_SIZE).getContext("2d")!;
  probe.drawImage(textures.canvas as HTMLCanvasElement, 0, 0);
  const px = probe.getImageData(0, 0, SEEKER_TEXTURE_SIZE, SEEKER_TEXTURE_SIZE).data;
  let opaque = 0;
  for (let i = 3; i < px.length; i += 4) if (px[i]! > 0) opaque++;
  s.dispose();
  return { opaque };
}

/** The home screen's world at `time` seconds after it showed (the default tower variant, no event in the portal). */
async function home(time: number): Promise<void> {
  const world = new HomeWorld(canvas);
  world.show(await assets.homeScene(HOME_SCENE_BUNDLE));
  world.resize(W, H);
  for (let t = 0; t <= time; t += 1 / 30) world.render(t);
  world.render(time);
}

/** The reward chest view's world filmed by its camera, chest `model` ("<bundle>/<prefab>") on it, at `time` seconds. */
async function rewardChest(model: string, time: number): Promise<{ chest: boolean }> {
  const tree = await assets.prefab(CHEST_VIEW);
  const { mount, chest } = await mountRewardChest(assets, tree, model, true);
  const ctx = canvas.getContext("2d")!;
  mount.stage.resize(W, H);
  for (let t = 0; t <= time; t += 1 / 30) mount.stage.update(t);
  ctx.drawImage(mount.canvas, 0, 0);
  return { chest: chest !== null };
}

async function victory(time: number): Promise<void> {
  const tree = await assets.prefab(VICTORY_VIEW);
  const mount = new MountedStage(assets, { bundle: VICTORY_VIEW, prefab: "BattleVictoryView", tree, camera: filmedWorld(tree)!.camera, clearsScreen: true });
  await mount.ready;
  mount.stage.resize(W, H);
  for (let t = 0; t <= time; t += 1 / 30) mount.stage.update(t);
  canvas.getContext("2d")!.drawImage(mount.canvas, 0, 0);
}

declare global {
  interface Window {
    scenes: { board: typeof board; seeker: typeof seeker; home: typeof home; rewardChest: typeof rewardChest; victory: typeof victory };
  }
}
window.scenes = { board, seeker, home, rewardChest, victory };
document.title = "ready";
