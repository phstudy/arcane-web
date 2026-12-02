// The club dungeon's door select after a won battle: the map of the player's node stands under the view's map parent
// (its world filmed by the view's camera) with its five doors, those the club already found wrong showing their fail
// effect (club_dungeon_doors). A door tap (a wrong one already tried: CLUB_DUNGEON_DOOR_ALREADY_TRIED_ALERT) plays the try
// sequence on that door and sends select_club_dungeon_door; the try plays again until it has played three times and
// the answer is in, then the success or fail sequence. CONTINUE (or a tap anywhere once it shows) goes back to the
// dungeon.
import { create } from "@bufbuild/protobuf";
import * as THREE from "three";
import type { Screen } from "../app";
import {
  ClubDungeonDoorsRequestSchema,
  ClubDungeonDoorsResponseSchema,
  SelectClubDungeonDoorRequestSchema,
  SelectClubDungeonDoorResponseSchema,
} from "../gen/serverproto_pb";
import { motionNow } from "../motion/clock";
import type { StageTree } from "../three/view-stage";
import type { Matrix } from "../ui/layout";
import { refNode, setActive, type UiNode, type UiTree } from "../ui/tree";
import { LIGHT_SCRIM, NO_SCRIM, read, sendOnce } from "../server-requests";
import { canvasDistance, canvasOnScreen } from "./club-dungeon";
import { splitAsset } from "./club-dungeon-bindings";
import { DOORS } from "./club-dungeon-data";
import type { Nav } from "./nav";
import { refuse } from "./refusal";
import { plainText } from "./squad-bindings";
import { rafTicker, type Ticker } from "./unit-details";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";
import { MountedStage } from "./view-stage-mount";

export const DOOR_VIEW = "ui_view_clubdungeondoorselectview";
const F = "_serializedFields.";
const CAMERA = "World Space/Camera";
const MAP_PARENT = "World Space/Map Parent";
/** a door widget's animated door, below the widget */
const DOOR_MODEL = "club_dungeon_door/door01";
/** a door widget's field naming its fail effect (on for a door the club already found wrong) */
const FAIL_CONTAINER = "_failContainer";
/** a door widget's field naming its door object (the sequences' door) */
const DOOR_FIELD = "_door";
/** the path of `node` below `root` ("" for the root itself) */
function pathBelow(root: UiNode, node: UiNode): string {
  const names: string[] = [];
  for (let n: UiNode | null = node; n && n !== root; n = n.parent) names.unshift(n.name);
  return names.join("/");
}
/** the minimum number of times the try sequence plays before the outcome's */
export const MIN_TRIES = 3;

/** a door's widget below the map prefab's root: "doors_0N/ClubDungeonDoor (0k)" */
export function doorPaths(map: UiNode): string[] {
  const doors = map.children.find((c) => c.name.startsWith("doors_"));
  return doors ? doors.children.filter((c) => c.name.startsWith("ClubDungeonDoor")).slice(0, DOORS).map((c) => `${doors.name}/${c.name}`) : [];
}

/** the door select's steps: which sequence plays next once one ends */
export type DoorOutcome = "unknown" | "success" | "fail";
export function nextSequence(tries: number, outcome: DoorOutcome): "try" | "success" | "fail" {
  return tries < MIN_TRIES || outcome === "unknown" ? "try" : outcome;
}

interface DoorScene extends Scene {
  trees: UiTree[];
  view: UiTree;
  /** the door widgets' world canvases: where the camera sees each, and how far from it each stands */
  doors: (UiTree & { toScreen?: Matrix; distance?: number })[];
  failed: number[];
  /** the map's prefab ("bundle/prefab") and the screen's copy of its node tree */
  prefab: string;
  mapRoot: UiNode;
}

export function clubDungeonDoorsScreen(nav: Nav, options: { ticker?: Ticker; noStage?: boolean } = {}): Screen {
  const session = nav.session;
  const view = new ViewCanvas<DoorScene>("club-dungeon-doors", "club dungeon doors");
  let mount: MountedStage | null = null;
  let map: StageTree | null = null;
  let paths: string[] = [];
  let disposed = false;
  let chosen: number | null = null;
  let outcome: DoorOutcome = "unknown";
  let tries = 0;
  let done = false;
  let playing: { ended(): boolean } | null = null;
  let step: "try" | "success" | "fail" = "try";

  const publish = () => {
    const s = view.scene;
    if (!s || !exposeForTests()) return;
    // where each door's model stands on the canvas (its animated model's root, as the stage last placed it)
    const stage = mount?.stage;
    const models = paths.map((p) => {
      const at = map && stage ? map.find(`${p}/${DOOR_MODEL}`) : -1;
      if (at < 0 || !map || !stage) return null;
      const w = new THREE.Vector3().setFromMatrixPosition(map.clientWorld(at, new THREE.Matrix4()));
      const px = stage.toScreen(w, new THREE.Vector2());
      return [px.x, px.y];
    });
    // each door model's animator state, as the stage plays it (Idle, then the sequences' triggers)
    const doorStates = paths.map((p) => {
      const at = map ? map.find(`${p}/${DOOR_MODEL}`) : -1;
      return at >= 0 ? (map!.modelAt(at)?.anim.state ?? null) : null;
    });
    window.__arcaneClubDungeon = { screen: "doors", texts: { failed: s.failed, chosen, outcome, tries, done, doorStates, doors: s.doors.map((d) => !!d.toScreen && d.root.active), fails: s.doors.map((d) => refNode(s.mapRoot, d.root, FAIL_CONTAINER)?.active ?? false), models, modelCount: map?.models.length ?? 0 } };
  };
  view.run(
    async () => {
      const [v, res] = await Promise.all([
        session.assets.prefab(DOOR_VIEW),
        read(session, "club_dungeon_doors", create(ClubDungeonDoorsRequestSchema, {}), ClubDungeonDoorsResponseSchema, NO_SCRIM),
      ]);
      const mapView = await session.assets.prefab(...splitAsset(res.mapPrefab));
      paths = doorPaths(mapView.root);
      const failed = res.failedDoors.map(Number);
      // every door stands; one the club already found wrong shows its fail effect (the widget's fail container)
      const doors = paths.map((p, i) => {
        const root = mapView.root.find(p);
        setActive(root, true);
        const fail = refNode(mapView.root, root, FAIL_CONTAINER);
        if (fail) setActive(fail, failed.includes(i));
        return { ...mapView, root };
      });
      setActive(refNode(v.root, v.root, `${F}ContinueButton`) ?? v.root, false);
      const trees = [...doors, v];
      return { trees, view: v, doors, failed, images: await sceneImages(session.assets, trees), prefab: res.mapPrefab, mapRoot: mapView.root };
    },
    "the doors",
    (e) => nav.log(e),
    (s) => {
      view.draw();
      publish();
      if (!options.noStage) void showWorld(s);
    },
  );
  const showWorld = async (s: DoorScene) => {
    try {
      const m = new MountedStage(session.assets, { bundle: DOOR_VIEW, prefab: "ClubDungeonDoorSelectView", tree: s.view, camera: CAMERA });
      mount = m;
      view.underlay(m.canvas);
      view.attachStage(s.view, m.binding);
      // the doors are animated models (each door's Animator below its widget)
      map = await m.addPrefabCopy(s.prefab, MAP_PARENT, { position: [0, 0, 0], euler: [0, 0, 0], scale: [1, 1, 1] }, s.mapRoot);
      // the doors the club found wrong show their fail effect; the node widgets belong to the dungeon view
      if (map) {
        paths.forEach((p, i) => {
          const fail = refNode(s.mapRoot, s.mapRoot.find(p), FAIL_CONTAINER);
          const at = fail ? map!.find(`${p}/${pathBelow(s.mapRoot.find(p), fail)}`) : -1;
          if (at >= 0) map!.node(at).setActive(s.failed.includes(i));
        });
        for (const n of ["Node 1", "Node 2", "Node 3", "Node 4"]) if (map.find(n) >= 0) map.node(map.find(n)).setActive(false);
      }
    } catch (e) {
      console.warn("club dungeon doors world:", e);
    }
  };

  const field = (s: DoorScene, name: string) => refNode(s.view.root, s.view.root, `${F}${name}`);
  /** plays the next sequence on the chosen door */
  const play = (s: DoorScene) => {
    step = nextSequence(tries, outcome);
    const holder = field(s, step === "try" ? "TrySequencer" : step === "success" ? "SuccessSequencer" : "FailSequencer");
    if (!holder || chosen === null) return (done = true);
    const seqs = view.sequencesOf(s.view);
    // the sequences' door is the widget's door object (the one naming its parts: animator, portal, fail container)
    const widget = paths[chosen] ? s.mapRoot.find(paths[chosen]!) : null;
    const doorNode = widget ? refNode(s.mapRoot, widget, DOOR_FIELD) : undefined;
    const doorPath = doorNode ? pathBelow(s.mapRoot, doorNode) : null;
    const doorAt = map && doorPath !== null ? map.find(doorPath) : -1;
    const at = new THREE.Vector3();
    if (map && doorAt >= 0) new THREE.Matrix4().copy(map.clientWorld(doorAt, new THREE.Matrix4())).decompose(at, new THREE.Quaternion(), new THREE.Vector3());
    const runtime: Record<string, unknown> = {
      ...(map && doorAt >= 0 ? { door: map.node(doorAt) } : {}),
      doorOriginalPos: at,
      continueButton: field(s, "ContinueButton"),
      fullscreenInput: field(s, "FullScreenInput"),
    };
    const center = field(s, "CenterPos");
    if (center) runtime.centerPos = center;
    const player = seqs.play(holder, runtime);
    playing = player ? { ended: () => player.done } : null;
    if (!player) done = true;
  };

  const stopTicker = (options.ticker ?? rafTicker)(() => {
    const s = view.scene;
    if (!s || disposed) return;
    const stage = mount?.stage;
    if (stage) {
      stage.resize(view.canvas.width, view.canvas.height);
      stage.update(motionNow());
      if (map)
        s.doors.forEach((d, i) => {
          d.toScreen = canvasOnScreen(stage, map!, paths[i]!);
          d.distance = canvasDistance(stage, map!, paths[i]!);
        });
    }
    s.trees = [...s.doors.filter((d) => d.toScreen && d.root.active), s.view];
    // a sequence ended: the try counts, then the next one (until the outcome's has played)
    if (playing?.ended()) {
      playing = null;
      if (step === "try") {
        tries++;
        play(s);
      } else {
        done = true;
        const cont = field(s, "ContinueButton");
        if (cont) setActive(cont, true);
      }
    }
    view.invalidate();
    publish();
  });

  const choose = async (s: DoorScene, door: number) => {
    chosen = door;
    play(s);
    try {
      const res = await sendOnce(session, "club dungeon door", LIGHT_SCRIM, (send) => send.call("select_club_dungeon_door", create(SelectClubDungeonDoorRequestSchema, { selectedDoor: BigInt(door) }), SelectClubDungeonDoorResponseSchema));
      if (res === "busy" || disposed) return;
      outcome = res.correctDoor ? "success" : "fail";
    } catch (e) {
      nav.log(e);
      outcome = "fail";
    }
  };

  view.onPointer({
    tap(x, y) {
      const s = view.scene;
      if (!s) return;
      if (done) return nav.back();
      if (chosen !== null) return;
      // the doors' canvases overlap at their edges: the press goes to the nearest door whose button is under it
      const hit = view.worldRaycastAt(s.doors.map((d) => ({ tree: s.trees.indexOf(d), distance: d.distance ?? Infinity })), x, y);
      const i = hit ? s.doors.findIndex((d) => s.trees.indexOf(d) === hit.tree) : -1;
      if (i < 0) return;
      if (s.failed.includes(i)) return refuse(session.assets, view, plainText(session.loc.t("CLUB_DUNGEON_DOOR_ALREADY_TRIED_ALERT")));
      void choose(s, i);
    },
  });

  return {
    el: view.el,
    dispose() {
      disposed = true;
      stopTicker();
      mount?.dispose();
      view.dispose();
      delete window.__arcaneClubDungeon;
    },
  };
}
