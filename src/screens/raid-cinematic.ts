// The raid's cinematic before its rewards (ui_view_showcinematicview over the raid's own scene): the scene (a battle
// arena) loads and the cinematic plays in it after the view's intro delay, under the view's heading (RAID COMPLETE:
// <raid>) and its SKIP button. When the cinematic ends (or SKIP, or the scene or cinematic cannot be had) the scene
// is unloaded and `done` runs: the rewards follow.
import { frameStep } from "../motion/clock";
import type { Screen } from "../app";
import type { ArenaData } from "../content/arena";
import { BattleCinematics, cinematicRef } from "../three/battle-cinematic";
import { buildArena } from "../three/arena";
import { BattleScene } from "../three/battle-scene";
import { postPrograms } from "../three/unity-post";
import { setText, type UiTree } from "../ui/tree";
import { bundleOfName, cinematicHeading, playable, type CinematicReward } from "./raid-cinematic-flow";
import type { Nav } from "./nav";
import { rafTicker, type Ticker } from "./unit-details";
import { sceneImages, ViewCanvas, type Scene } from "./view-canvas";
import { viewFields } from "./unit-details-bindings";

export const CINEMATIC_VIEW = "ui_view_showcinematicview";
const HEADING = "Overlay Canvas/Heading Label";
const SKIP = "Overlay Canvas/StandardButton";
const DELAY_FIELD = "CinematicDelay";

type Post = Awaited<ReturnType<typeof postPrograms>>;

interface CinemaScene extends Scene {
  trees: [view: UiTree];
  /** the raid's scene (null: it could not be had) and its post-processing programs */
  arena: ArenaData | null;
  post: Post | null;
}

/** the view's intro delay: its serialized number, in seconds (0 when it has none) */
export function introDelay(view: UiTree): number {
  const numbers = viewFields(view).numbers ?? {};
  const key = Object.keys(numbers).find((k) => k.split(".").at(-1) === DELAY_FIELD);
  return key ? Math.max(0, numbers[key]!) : 0;
}

export function raidCinematicScreen(nav: Nav, reward: CinematicReward, done: () => void, options: { ticker?: Ticker } = {}): Screen {
  const session = nav.session;
  const view = new ViewCanvas<CinemaScene>("raid-cinematic", "raid cinematic", true);
  const world = document.createElement("canvas");
  world.className = "world";
  world.setAttribute("aria-label", "raid cinematic world");
  view.underlay(world);
  let disposed = false;
  let scene3d: BattleScene | null = null;
  let cinematics: BattleCinematics | null = null;
  let finished = false;
  let delay = 0;
  let waited = 0;
  let started = false;
  let last = Number.NaN;
  /** the scene unloads and the rewards follow, once */
  const finish = () => {
    if (finished || disposed) return;
    finished = true;
    unload();
    done();
  };
  const unload = () => {
    stop();
    cinematics = null;
    scene3d?.dispose();
    scene3d = null;
  };
  const start = (arena: ArenaData | null, post: Post | null) => {
    if (!arena) return finish();
    const built = buildArena(arena);
    try {
      scene3d = new BattleScene(world, built, false, post);
    } catch (e) {
      built.dispose();
      nav.log(e);
      return finish();
    }
    cinematics = new BattleCinematics(session.assets, scene3d.cameraRig, { scene: scene3d.scene, env: built.env });
  };
  view.run(
    async () => {
      const tree = await session.assets.prefab(CINEMATIC_VIEW);
      setText(tree.root.find(HEADING), cinematicHeading((k) => session.loc.t(k), reward));
      delay = introDelay(tree);
      let arena: ArenaData | null = null;
      if (playable(reward)) try {
        arena = await session.assets.arena(bundleOfName(reward.cinematicEnvironment));
      } catch (e) {
        console.warn(`raid cinematic scene ${reward.cinematicEnvironment}:`, e);
      }
      const post = arena?.post ? await postPrograms(session.assets) : null;
      return { trees: [tree], images: await sceneImages(session.assets, [tree]), arena, post };
    },
    "the raid cinematic",
    (e) => {
      nav.log(e);
      finish();
    },
    (scene) => {
      view.draw();
      start(scene.arena, scene.post);
    },
  );
  const stop = (options.ticker ?? rafTicker)((now) => {
    const dt = Number.isNaN(last) ? 0 : frameStep(now - last);
    last = now;
    const s = scene3d;
    if (!s || disposed || finished) return;
    if (world.width !== view.canvas.width || world.height !== view.canvas.height) {
      world.width = view.canvas.width;
      world.height = view.canvas.height;
      s.resize(world.width, world.height);
    }
    waited += dt;
    if (!started && waited >= delay) {
      started = true;
      const ref = cinematicRef(reward.cinematicAsset);
      if (!ref || !cinematics) return finish();
      void cinematics.play(ref, false, true).then(finish, (e: unknown) => {
        nav.log(e);
        finish();
      });
    }
    s.frame(dt);
  });
  view.onPointer({
    tap(x, y) {
      const scene = view.scene;
      if (!scene) return;
      if (view.hitsIn(0, x, y).includes(scene.trees[0].root.find(SKIP))) finish();
    },
  });
  return {
    el: view.el,
    dispose() {
      disposed = true;
      unload();
      view.dispose();
    },
  };
}
