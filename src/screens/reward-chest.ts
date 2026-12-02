// The reward chest screen (ui_view_raidrewardsview) a raid's won chests and the club expedition's chests (floor chests,
// treasure rooms) both open in, one chest after the other. The reward's 3D chest stands on the view's stage (its world,
// filmed by its world camera, which clears the screen to black) on the view's pedestal (not for a non-sequential raid);
// the view's fireworks play; CLAIM opens the chest (the view's open sequence triggers the chest's animator) and, once
// the sequence has played, claims it: its items open as a pack (chest-pack.ts), then the next chest or back. The texts
// follow where the reward comes from (raids-bindings.ts applyChestBindings).
import type { Screen } from "../app";
import type { PendingRaidReward, RaidType } from "../gen/serverproto_pb";
import type { Sender } from "../server-requests";
import { motionNow } from "../motion/clock";
import { LIGHT_SCRIM } from "../server-requests";
import { pathBelow, refNode, type UiTree } from "../ui/tree";
import type { InventoryDelta } from "../gen/serverproto_pb";
import { Fireworks, FIREWORK_FIELD } from "../audio/fireworks";
import { playViewSound } from "../audio/view-sound";
import type { StageTree } from "../three/view-stage";
import { followHeader } from "./header-energy";
import type { Nav, ScreenFactory } from "./nav";
import { openClaimedChest } from "./chest-pack";
import { packOpeningScreen } from "./pack-opening";
import type { SequencePlayer } from "../battle/sequence";
import { applyChestBindings, CHEST, CHEST_OPEN_SEQUENCER, CHEST_VIEW, chestTexts, PEDESTAL, pedestalShown } from "./raids-bindings";
import { claimOnce } from "./reward-claims";
import { rafTicker, type Ticker } from "./unit-details";
import { sceneImages, ViewCanvas, type Scene } from "./view-canvas";
import { MountedStage } from "./view-stage-mount";

/** the reward view's prefab, and its object the reward's chest is put under */
const CHEST_PREFAB = "RaidRewardsView";
const MODEL_CONTAINER = "_serializedFields.ModelContainer";
/** the canvas its world camera films behind the chest (a screen space camera canvas far behind the scene) */
const WORLD_CANVAS = "World/World Canvas";
/** its world camera */
const WORLD_CAMERA = "World/World Camera";

interface ChestScene extends Scene {
  trees: [view: UiTree];
}

/** who opens the screen (its class: "<source>-chest") */
export type ChestSource = "raid" | "expedition";

/** what differs between the screen's users: the raids', the club expedition's */
export interface ChestWay {
  source: ChestSource;
  label: string;
  /** the raid's type (the pedestal and the difficulty show for a standard raid; the expedition's chests count as one) */
  raidType: RaidType;
  /** claims the reward: its request, answering with what it granted */
  claim(send: Sender, reward: PendingRaidReward): Promise<{ inventoryDelta?: InventoryDelta }>;
  /** the screen of chest `index` (the next one waiting after a claim) */
  next(index: number): ScreenFactory;
  /** the screen's notice and test hook (its texts published with the notice) */
  hook(view: ViewCanvas<Scene>, texts: () => Record<string, unknown> | null): { say(text: string): void; publish(): void; forget(): void };
}

export interface ChestOptions {
  ticker?: Ticker;
  /** the view without its 3D stage (tests) */
  noStage?: boolean;
}

/** the view's stage: its world filmed by its world camera, which clears the screen to black (nothing below shows) */
const stageOptions = (tree: UiTree) => ({ bundle: CHEST_VIEW, prefab: CHEST_PREFAB, tree, camera: WORLD_CAMERA, clearsScreen: true });

/** once the stage is up: the pedestal shown or not, and the reward's chest (`model`) under the view's model container */
async function placeChest(m: MountedStage, tree: UiTree, model: string, pedestal: boolean): Promise<StageTree | null> {
  await m.ready;
  const at = m.view?.find(PEDESTAL) ?? -1;
  if (at >= 0) m.view!.node(at).setActive(pedestal);
  const container = refNode(tree.root, tree.root, MODEL_CONTAINER);
  const path = container ? pathBelow(tree.root, container) : null;
  return model && path ? m.addModelCopy(model, path) : null;
}

/** The reward chest view's stage alone with chest `model` on it (a test page draws it: the screen needs a reward waiting). */
export async function mountRewardChest(assets: ConstructorParameters<typeof MountedStage>[0], tree: UiTree, model: string, pedestal: boolean): Promise<{ mount: MountedStage; chest: StageTree | null }> {
  const mount = new MountedStage(assets, stageOptions(tree));
  return { mount, chest: await placeChest(mount, tree, model, pedestal) };
}

/** The chest of `rewards[index]` (of all `rewards` waiting) on the reward view. */
export function rewardChestScreen(nav: Nav, rewards: readonly PendingRaidReward[], index: number, way: ChestWay, options: ChestOptions = {}): Screen {
  const session = nav.session;
  const source = way.source;
  const view = new ViewCanvas<ChestScene>(`${source}-chest`, way.label, true);
  const stopHud = followHeader(nav, view);
  let disposed = false;
  let mount: MountedStage | null = null;
  /** the chest on the stage: the open sequence's view binding (the view binds its chest) */
  let chest: StageTree | null = null;
  const { publish, forget } = way.hook(view as unknown as ViewCanvas<Scene>, () => (view.scene ? chestTexts(view.scene.trees[0]) : null));
  const reward = rewards[index]!;
  /** the view's fireworks while it shows */
  const fireworks = new Fireworks((bundle) => playViewSound(session.assets, bundle, FIREWORK_FIELD));
  let fireworksAt = Number.NaN;
  /** the open sequence after CLAIM: the claim waits for its end */
  let opening: SequencePlayer | null = null;
  view.run(
    async () => {
      const v = await session.assets.prefab(CHEST_VIEW);
      applyChestBindings(v, { reward, raidType: way.raidType, total: rewards.length, opening: index + 1 }, session.loc);
      return { trees: [v], images: await sceneImages(session.assets, [v]) };
    },
    `the ${way.label}`,
    (e) => nav.log(e),
    (scene) => {
      view.draw();
      publish();
      fireworks.show(scene.trees);
      if (!options.noStage) void showChest(scene);
    },
  );
  /** the view's world on the stage (its pedestal as the raid type has it), and the reward's chest under its model container */
  const showChest = async (scene: ChestScene) => {
    const v = scene.trees[0];
    try {
      // the world canvas (its glows) is filmed behind the chest: the stage draws it behind its scene, over the camera's black
      const behind = view.drawBehindStage(v.root.find(WORLD_CANVAS));
      const m = new MountedStage(session.assets, { ...stageOptions(v), backdrop: behind });
      mount = m;
      view.underlay(m.canvas);
      view.attachStage(v, m.binding);
      chest = await placeChest(m, v, reward.rewardModel, pedestalShown(way.raidType));
    } catch (e) {
      console.warn("reward chest stage:", e);
    }
  };
  const stopTicker = (options.ticker ?? rafTicker)(() => {
    const t = motionNow();
    if (!Number.isNaN(fireworksAt) && !disposed) fireworks.tick(t - fireworksAt);
    fireworksAt = t;
    if (opening?.done && view.scene && !disposed) {
      opening = null;
      void claim();
    }
    const stage = mount?.stage;
    if (!stage || disposed) return;
    stage.resize(view.canvas.width, view.canvas.height);
    stage.update(motionNow());
  });
  const claim = async () => {
    try {
      const got = await claimOnce(session, `${source} reward ${reward.id}`, LIGHT_SCRIM, (send) => way.claim(send, reward));
      if (got === "busy" || disposed) return;
      openClaimedChest(nav, (n) => packOpeningScreen(n, { granted: got, again: 0n }), index + 1 < rewards.length ? way.next(index + 1) : null);
    } catch (e) {
      nav.log(e);
      failed = true;
    }
  };
  /** CLAIM was tapped (taps wait for the claim), and the claim failed (a tap then leaves) */
  let claimed = false;
  let failed = false;
  view.onPointer({
    tap(x, y) {
      const scene = view.scene;
      if (!scene) return;
      if (failed) return nav.back();
      if (claimed) return;
      const on = view.hitsIn(0, x, y);
      if (on.includes(scene.trees[0].root.find(CHEST.claim))) {
        claimed = true;
        // the chest opens: the view's open sequence plays, and the claim is sent when it has played
        const opener = view.sequencesOf(scene.trees[0]);
        const holder = opener.sequencers(CHEST_OPEN_SEQUENCER)[0];
        opening = holder ? opener.play(holder, chest ? { view: chest.node(0) } : {}) : null;
        if (!opening) void claim();
      }
    },
  });
  return {
    el: view.el,
    dispose() {
      disposed = true;
      stopHud();
      stopTicker();
      fireworks.stop();
      mount?.dispose();
      view.dispose();
      forget();
    },
  };
}
