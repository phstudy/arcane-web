// A beacon chamber (an expedition's deploy room, ui_view_deployroomview over the board): the player assigns characters
// to put its beacon out. Its picture, description, the boss bonus it gives while lit
// (when it names one), its progress bar (score of target, with the chosen characters' gain shown ahead of it) and the
// player's characters, strongest (power) first, those already spent today and those its restriction keeps out last
// (spent ones greyed with the time until they are back, kept-out ones greyed). A tap on a character picks or unpicks
// it: the chamber put out says so; a spent or kept-out one takes no pick; the room's character limit (counting those
// deployed before) says no more. A character's gain is its collection score. AUTO FILL picks for the player: while the
// target is not reached and the limit allows, the weakest free character that alone reaches it, else the strongest
// one. CLEAR ALL unpicks all; DEPLOY sends the picks (deploy_units): the score, the spent characters and the room's
// count follow the answer, the rewards fly to the HUD, and a chamber put out changes the board. With the target
// reached the buttons and the count go. The close button or the scrim close it. Paths start below the view's root and
// were read from the v29 prefab.
import { create } from "@bufbuild/protobuf";
import type { Screen } from "../app";
import type { Gamedata } from "../content/gamedata";
import type { Loc } from "../content/loc";
import { ExpeditionDeployUnitsRequestSchema, ExpeditionDeployUnitsResponseSchema, type ExpDeployRoom, type ExpeditionFloorLayout, type ExpeditionUnitStatus, type Player, type Unit } from "../gen/serverproto_pb";
import { LIGHT_SCRIM } from "../server-requests";
import { tappedOutside, within } from "../ui/hit";
import { VerticalScroll } from "../ui/scroll";
import { formatTimeLeft } from "../ui/time-format";
import { setActive, setText, textOf, type ImageRef, type UiNode, type UiTree } from "../ui/tree";
import { listItemOf, locateIcons, showTexture } from "./bind";
import { isInteractable, setInteractable } from "./button-state";
import { eligibleUnit } from "./campaign-data";
import { unitCollectionScore } from "./collection-score";
import { popupView, type Nav } from "./nav";
import { refuse } from "./refusal";
import { claimOnce } from "./reward-claims";
import { restrictionLines, restrictionText, RESTRICTION_TABLES } from "./restriction-labels";
import { bindCard, rosterCards, rosterLook, ROSTER_TABLES, type RosterLook } from "./roster-bindings";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";
import { serverNow } from "../net/server-clock";

declare global {
  interface Window {
    /** the beacon chamber, on pages opened with ?e2e */
    __arcaneDeployRoom?: { progress: string; count: string | null; picked: number; units: number; buttons: boolean };
  }
}

export const DEPLOY_VIEW = "ui_view_deployroomview";
/** below a list item: the cover of a character that takes no pick */
const INELIGIBLE = "Ineligible Container";
const M = "Overlay Canvas/Main Area";
const INFO = `${M}/Info Area`;
const SCROLL = `${M}/Unit Area/Scroll View Canvas/Scroll View`;
export const DEPLOY = {
  scrim: "Overlay Canvas/Scrim",
  close: `${M}/Close Button`,
  image: `${INFO}/Image`,
  fill: `${INFO}/Progress Bar/Fill Container/Fill`,
  increase: `${INFO}/Progress Bar/Fill Container/Potential Increase Fill`,
  progress: `${INFO}/Progress Bar/Text`,
  description: `${INFO}/Text/Description`,
  restriction: `${INFO}/Text/Requirement`,
  mutatorInfo: `${INFO}/Text/Mutator Info`,
  mutatorDesc: `${INFO}/Text/Mutator Desc`,
  scroll: SCROLL,
  viewport: `${SCROLL}/Viewport`,
  content: `${SCROLL}/Viewport/Content`,
  count: `${M}/Bottom Area/Unit Count Area`,
  countLabel: `${M}/Bottom Area/Unit Count Area/Unit Count Label`,
  deploy: `${M}/Bottom Area/Deploy`,
  autoFill: `${M}/Bottom Area/AutoFill`,
  clearAll: `${M}/Bottom Area/ClearAll`,
} as const;
const COOLDOWN = "ExpCooldownNode";
const COOLDOWN_TIME = "ExpCooldownNode/CooldownTimeLabel";

/** what the chamber knows of the player's characters and the picks */
export interface DeployState {
  target: number;
  score: number;
  /** characters the room takes in all (0: no limit) */
  maxUnits: number;
  /** characters deployed before */
  before: number;
  /** each character's gain, by definition id */
  gain: Map<bigint, number>;
  /** spent today / kept out by the restriction */
  spent: Set<bigint>;
  out: Set<bigint>;
  /** the characters listed, in order */
  units: Unit[];
  picked: bigint[];
}

export const complete = (s: Pick<DeployState, "target" | "score">): boolean => s.target <= s.score;
/** the picks' gain */
export const potential = (s: DeployState): number => s.picked.reduce((n, id) => n + (s.gain.get(id) ?? 0), 0);
const roomFull = (s: DeployState): boolean => s.maxUnits !== 0 && s.before + s.picked.length >= s.maxUnits;

/** The player's characters as the chamber lists them: by power, spent ones then kept-out ones last. */
export function deployOrder(units: readonly Unit[], spent: ReadonlySet<bigint>, out: ReadonlySet<bigint>): Unit[] {
  const key = (u: Unit) => (spent.has(u.definitionId) ? 0n : out.has(u.definitionId) ? -1n : u.powerRating);
  return [...units].sort((a, b) => (key(b) > key(a) ? 1 : key(b) < key(a) ? -1 : 0));
}

/** A tap on a character: what it says (a refusal's text key) or null; the picks change in place. */
export function toggleUnit(s: DeployState, id: bigint): "EXPEDITION_DEPLOY_ROOM_COMPLETED" | "EXPEDITION_DEPLOY_ROOM_NO_MORE_UNITS" | null {
  if (complete(s)) return "EXPEDITION_DEPLOY_ROOM_COMPLETED";
  if (s.spent.has(id) || s.out.has(id)) return null;
  const at = s.picked.indexOf(id);
  if (at >= 0) {
    s.picked.splice(at, 1);
    return null;
  }
  if (roomFull(s)) return "EXPEDITION_DEPLOY_ROOM_NO_MORE_UNITS";
  s.picked.push(id);
  return null;
}

/**
 * AUTO FILL: while the target is not reached and the room takes more, the weakest free character (in list order) that
 * alone reaches the rest, else the strongest; a chamber put out says so.
 */
export function autoFill(s: DeployState): "EXPEDITION_DEPLOY_ROOM_COMPLETED" | null {
  if (complete(s)) return "EXPEDITION_DEPLOY_ROOM_COMPLETED";
  const free = s.units.filter((u) => !s.spent.has(u.definitionId) && !s.out.has(u.definitionId) && !s.picked.includes(u.definitionId)).map((u) => u.definitionId);
  let reached = s.score + potential(s);
  while (reached < s.target && free.length && !roomFull(s)) {
    const rest = s.target - reached;
    let pick: bigint | undefined;
    for (const id of free) {
      const g = s.gain.get(id) ?? 0;
      if (g <= rest) {
        pick ??= id;
        break;
      }
      pick = id; // the latest (weakest) one above the rest so far
    }
    if (pick === undefined) break;
    free.splice(free.indexOf(pick), 1);
    s.picked.push(pick);
    reached += s.gain.get(pick) ?? 0;
  }
  return null;
}

export interface DeployView {
  room: ExpDeployRoom;
  state: DeployState;
  /** when the spent characters are back (epoch seconds) */
  backAt: number;
  /** the chamber's restriction as one text ("": none) */
  restriction: string;
}

/** Fills the view (`items` already listed: one per character in order). */
export function applyDeploy(view: UiTree, d: DeployView, cardsLook: RosterLook, gd: Gamedata, icons: ReadonlyMap<string, ImageRef>, loc: Pick<Loc, "t">, now: number): void {
  const root = view.root;
  const s = d.state;
  const gain = potential(s);
  showTexture(root.find(DEPLOY.image), icons.get(d.room.imagePath));
  setActive(root.find(DEPLOY.restriction), !!d.restriction);
  if (d.restriction) setText(root.find(DEPLOY.restriction), d.restriction);
  setActive(root.find(DEPLOY.description), !!d.room.descriptionKey);
  if (d.room.descriptionKey) setText(root.find(DEPLOY.description), loc.t(d.room.descriptionKey));
  const mutator = !!d.room.mutatorDescriptionKey;
  setActive(root.find(DEPLOY.mutatorDesc), mutator);
  setActive(root.find(DEPLOY.mutatorInfo), mutator);
  if (mutator) setText(root.find(DEPLOY.mutatorDesc), loc.t(d.room.mutatorDescriptionKey));
  const fill = (path: string, f: number) => {
    const img = root.find(path).component("Image");
    if (img) img.fillAmount = Math.min(1, Math.max(0, f));
  };
  fill(DEPLOY.fill, s.score / s.target);
  fill(DEPLOY.increase, (s.score + gain) / s.target);
  setText(root.find(DEPLOY.progress), gain <= 0 ? loc.t("CLUB_EXPEDITION_DEPLOY_ROOM_PROGRESS", s.score, s.target) : loc.t("CLUB_EXPEDITION_DEPLOY_ROOM_PROGRESS_CHANGED", s.score + gain, s.target));
  const done = complete(s);
  for (const p of [DEPLOY.deploy, DEPLOY.autoFill, DEPLOY.clearAll, DEPLOY.count]) setActive(root.find(p), !done);
  if (!done) {
    setInteractable(root.find(DEPLOY.deploy), s.picked.length > 0);
    setInteractable(root.find(DEPLOY.clearAll), s.picked.length > 0);
    setText(root.find(DEPLOY.countLabel), loc.t("CLUB_EXPEDITION_UNIT_COUNT", s.before + s.picked.length, s.maxUnits));
  }
  const cards = rosterCards(s.units, gd, "given");
  root.find(DEPLOY.content).children.forEach((item, i) => {
    const card = cards[i];
    if (!card) return;
    bindCard(item, card, cardsLook, icons);
    const id = card.definitionId;
    const spent = s.spent.has(id);
    setActive(item.find("Selected"), s.picked.includes(id));
    setActive(item.find(COOLDOWN), spent);
    if (spent) setText(item.find(COOLDOWN_TIME), formatTimeLeft(Math.max(0, d.backAt - now), loc));
    // a character that takes no pick is ineligible: its ineligible cover shows
    setActive(item.find(INELIGIBLE), spent || s.out.has(id));
  });
}

interface DeployScene extends Scene {
  view: UiTree;
  data: DeployView;
  gd: Gamedata;
  icons: Map<string, ImageRef>;
  look: RosterLook;
}

export interface DeployRoomOpening {
  room: ExpDeployRoom;
  floor: number;
  unitStatus: ExpeditionUnitStatus | undefined;
  /** a chamber put out: the board's new layout */
  layoutChanged(layout: ExpeditionFloorLayout): void;
}

/** The chamber's state for the player now. */
export function deployState(room: ExpDeployRoom, player: Player, status: ExpeditionUnitStatus | undefined, gd: Gamedata): DeployState {
  const spent = new Set(status?.consumedUnits ?? []);
  const restriction = Number(room.requirement);
  const owned = player.unitInventory.filter((u) => gd.byId("unit").has(Number(u.definitionId)));
  const out = new Set(owned.filter((u) => restriction && !eligibleUnit(gd, restriction, u)).map((u) => u.definitionId));
  return {
    target: Number(room.powerTarget),
    score: Number(room.score),
    maxUnits: room.maxUnits,
    before: room.numPreviouslyDeployedUnits,
    gain: new Map(owned.map((u) => [u.definitionId, unitCollectionScore(u, gd)])),
    spent,
    out,
    units: deployOrder(owned, spent, out),
    picked: [],
  };
}

export const deployRoomPopup = (o: DeployRoomOpening) =>
  popupView((nav: Nav): Screen => {
    const session = nav.session;
    const now = serverNow;
    const view = new ViewCanvas<DeployScene>("deploy-room", "beacon chamber", true);
    let scroll: VerticalScroll | null = null;
    let sending = false;
    const bind = (scene: DeployScene) => {
      applyDeploy(scene.view, scene.data, scene.look, scene.gd, scene.icons, session.loc, now());
      const r = scene.view.root;
      if (exposeForTests())
        window.__arcaneDeployRoom = {
          progress: textOf(r.find(DEPLOY.progress)),
          count: r.find(DEPLOY.count).active ? textOf(r.find(DEPLOY.countLabel)) : null,
          picked: scene.data.state.picked.length,
          units: scene.data.state.units.length,
          buttons: r.find(DEPLOY.deploy).active,
        };
      view.invalidate();
    };
    const list = (scene: DeployScene) => {
      const proto = listItemOf(scene.view, DEPLOY.scroll);
      scene.view.root.find(DEPLOY.content).children = scene.data.state.units.map(() => {
        const item = proto.clone();
        setActive(item, true);
        return item;
      });
    };
    view.run(
      async () => {
        const [tree, gd, player] = await Promise.all([session.assets.prefab(DEPLOY_VIEW), session.gamedata(...ROSTER_TABLES, ...RESTRICTION_TABLES), session.player()]);
        const state = deployState(o.room, player, o.unitStatus, gd);
        const restriction = Number(o.room.requirement) ? restrictionText(restrictionLines(gd, session.loc, player, Number(o.room.requirement))) : "";
        const data: DeployView = { room: o.room, state, backAt: Number(o.unitStatus?.refreshTime ?? 0n), restriction };
        const cards = rosterCards(state.units, gd, "given");
        const icons = await locateIcons(session.assets, [o.room.imagePath, ...cards.flatMap((c) => [c.portrait, ...(c.stone ? [c.stone] : [])])]);
        const scene: DeployScene = { trees: [tree], view: tree, images: new Map(), data, gd, icons, look: rosterLook(gd) };
        list(scene);
        applyDeploy(tree, data, scene.look, gd, icons, session.loc, now());
        scene.images = await sceneImages(session.assets, [tree]);
        scroll = new VerticalScroll(tree.root.find(DEPLOY.viewport), tree.root.find(DEPLOY.content));
        return scene;
      },
      "the beacon chamber",
      (e) => nav.log(e),
      (scene) => bind(scene),
    );
    view.afterDraw = (laid) => scroll?.measure(laid[0]!);
    const tick = window.setInterval(() => view.scene && view.scene.data.state.spent.size && bind(view.scene), 1000);

    const deploy = async (scene: DeployScene) => {
      const s = scene.data.state;
      const units = [...s.picked];
      sending = true;
      try {
        let response: { updatedScore: bigint; layoutChanged: boolean; updatedLayout?: ExpeditionFloorLayout; numDeployedUnits: number } | undefined;
        const got = await claimOnce(session, `deploy ${o.floor}/${o.room.x}/${o.room.y}`, LIGHT_SCRIM, async (send) => {
          const res = await send.call("deploy_units", create(ExpeditionDeployUnitsRequestSchema, { units, x: o.room.x, y: o.room.y, floor: o.floor }), ExpeditionDeployUnitsResponseSchema);
          response = res;
          return res;
        });
        if (got === "busy" || !response) return;
        s.score = Number(response.updatedScore);
        s.before = response.numDeployedUnits;
        for (const id of units) s.spent.add(id);
        s.picked = [];
        if (response.layoutChanged && response.updatedLayout) o.layoutChanged(response.updatedLayout);
        bind(scene);
      } catch (e) {
        nav.log(e);
      } finally {
        sending = false;
      }
    };

    view.onPointer({
      drag: (dy) => scroll?.byPixels(-dy) && view.invalidate(),
      wheel: (dy) => scroll?.byPixels(dy) && view.invalidate(),
      tap(x, y) {
        const scene = view.scene;
        if (!scene || sending) return;
        const root = scene.view.root;
        const on = view.hitsIn(0, x, y);
        const at = (p: string) => root.find(p).active && within(root.find(p), on);
        const say = (key: string | null) => (key ? refuse(session.assets, view, session.loc.t(key)) : bind(scene));
        if (at(DEPLOY.close)) return nav.back();
        if (at(DEPLOY.autoFill)) return say(autoFill(scene.data.state));
        if (at(DEPLOY.clearAll)) {
          if (!isInteractable(root.find(DEPLOY.clearAll))) return;
          scene.data.state.picked = [];
          return bind(scene);
        }
        if (at(DEPLOY.deploy)) {
          if (isInteractable(root.find(DEPLOY.deploy))) void deploy(scene);
          return;
        }
        const i = root.find(DEPLOY.content).children.findIndex((c: UiNode) => within(c, on));
        const unit = scene.data.state.units[i];
        if (i >= 0 && unit) return say(toggleUnit(scene.data.state, unit.definitionId));
        // the scrim closes it
        if (tappedOutside(on, root.find(DEPLOY.scrim), root.find(M))) nav.back();
      },
    });
    return {
      el: view.el,
      dispose() {
        clearInterval(tick);
        view.dispose();
        delete window.__arcaneDeployRoom;
      },
    };
  });
