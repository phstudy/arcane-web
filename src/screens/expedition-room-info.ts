// The expedition board's room info popup (ui_view_expeditionfloorroominfoview, the board's INFO): the floor's rooms by
// kind, one collapsable section each (in the order the floor's progress first names each kind), titled with the kind
// and how many of its rooms are completed; inside, a line per restriction the kind's rooms carry (NO RESTRICTIONS for
// none, else the restriction's description) with its own completed tally. A section's title bar opens or closes it; the
// board remembers which kinds were open for the next opening. Its close button and the scrim close it.
import type { Screen } from "../app";
import type { Gamedata } from "../content/gamedata";
import type { Loc } from "../content/loc";
import { ExpRoomTypes, ExpRoomVisibility, type ExpFloorProgress } from "../gen/serverproto_pb";
import { tappedOutside, within } from "../ui/hit";
import { VerticalScroll } from "../ui/scroll";
import { setActive, setText, textOf, type UiNode, type UiTree } from "../ui/tree";
import { popupView, type Nav } from "./nav";
import { sectionShown, setSectionShown } from "./raids-bindings";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";

declare global {
  interface Window {
    /** the expedition board's room info popup, on pages opened with ?e2e */
    __arcaneRoomInfo?: ReturnType<typeof roomInfoTexts>;
  }
}

export const ROOM_INFO_VIEW = "ui_view_expeditionfloorroominfoview";
const C = "Overlay Canvas/Content Area";
const CONTENT = `${C}/Content Area/Description/Description Scroll Canvas/Scroll View/Viewport/Content`;
export const ROOM_INFO = {
  scrim: "Overlay Canvas/Scrim",
  window: C,
  close: `${C}/Banner/Close Button`,
  viewport: `${C}/Content Area/Description/Description Scroll Canvas/Scroll View/Viewport`,
  content: CONTENT,
  /** the section the popup copies per room kind */
  widget: `${CONTENT}/RoomInfoWidget`,
} as const;

/** below a section */
const SECTION = { title: "Title Bar/Item Title", bar: "Title Bar", area: "Content/Collapse Offset", text: "Text", highlight: "Item Highlight" } as const;

/** a requirement's rooms of a kind: how many, how many completed */
export interface RoomTally {
  total: number;
  completed: number;
}

/** one kind of room: its rooms by requirement (a battle restriction id, 0: none), in the order they come */
export interface RoomKindInfo {
  type: ExpRoomTypes;
  requirements: { requirement: bigint; tally: RoomTally }[];
}

/** The floor's rooms grouped by kind, then by requirement, each in the order the progress first names it. */
export function roomKinds(progress: Pick<ExpFloorProgress, "rooms">): RoomKindInfo[] {
  const kinds: RoomKindInfo[] = [];
  for (const r of progress.rooms) {
    let kind = kinds.find((k) => k.type === r.roomType);
    if (!kind) kinds.push((kind = { type: r.roomType, requirements: [] }));
    let req = kind.requirements.find((q) => q.requirement === r.requirement);
    if (!req) kind.requirements.push((req = { requirement: r.requirement, tally: { total: 0, completed: 0 } }));
    req.tally.total++;
    if (r.visibility === ExpRoomVisibility.COMPLETED) req.tally.completed++;
  }
  return kinds;
}

/** a section as shown: its title and its lines */
export interface RoomInfoSection {
  type: ExpRoomTypes;
  title: string;
  lines: string[];
}

/** The sections' texts: "<KIND> ROOMS <n>/<m> COMPLETED" and a line per requirement with its own tally. */
export function roomInfoSections(kinds: readonly RoomKindInfo[], gd: Gamedata, loc: Pick<Loc, "t">): RoomInfoSection[] {
  return kinds.map((k) => {
    const lines = k.requirements.map(({ requirement, tally }) => {
      const what = requirement === 0n ? loc.t("EXPEDITION_NO_REQUIREMENT_ROOMS") : loc.t(String(gd.byId("battleRestriction").get(Number(requirement))?.descriptionKey ?? ""));
      return `${what} ${loc.t("EXPEDITION_ROOM_REQUIREMENT_COMPLETION_TALLY", tally.completed, tally.total)}`;
    });
    const completed = k.requirements.reduce((n, q) => n + q.tally.completed, 0);
    const total = k.requirements.reduce((n, q) => n + q.tally.total, 0);
    const name = (ExpRoomTypes[k.type] ?? "").toUpperCase();
    return { type: k.type, title: loc.t(`EXPEDITION_${name}_ROOMS_INFO_HEADER`, loc.t("EXPEDITION_ROOM_COMPLETION_TALLY", completed, total)), lines };
  });
}

/** Fills the popup: a copy of its section per kind, open when the kind was left open (`expanded`). */
export function applyRoomInfo(view: UiTree, sections: readonly RoomInfoSection[], expanded: ReadonlySet<ExpRoomTypes>): void {
  const content = view.root.find(ROOM_INFO.content);
  const proto = view.root.find(ROOM_INFO.widget);
  content.children = sections.map((s) => {
    const block = proto.clone();
    setActive(block, true);
    setText(block.find(SECTION.title), s.title);
    const area = block.find(SECTION.area);
    const textProto = area.find(SECTION.text);
    const highlightProto = area.find(SECTION.highlight);
    setActive(textProto, false);
    setActive(highlightProto, false);
    area.children = [
      textProto,
      highlightProto,
      ...s.lines.map((line) => {
        const el = textProto.clone();
        setActive(el, true);
        setText(el, line);
        return el;
      }),
    ];
    setSectionShown(block, expanded.has(s.type));
    return block;
  });
}

export const roomInfoTexts = (view: UiTree) =>
  view.root.find(ROOM_INFO.content).children.map((b) => ({
    title: textOf(b.find(SECTION.title)),
    shown: sectionShown(b),
    lines: b.find(SECTION.area).children.filter((c) => c.active && c.name === SECTION.text).map((c) => textOf(c)),
  }));

/** the section whose title bar a tap hit (its index), or -1 */
export const sectionAt = (view: UiTree, hits: readonly UiNode[]): number => view.root.find(ROOM_INFO.content).children.findIndex((b) => hits.includes(b.find(SECTION.bar)));

/** The popup for a floor's progress; `expanded` is the board's set of kinds left open, kept up to date by the popup. */
export const roomInfoPopup = (progress: Pick<ExpFloorProgress, "rooms">, expanded: Set<ExpRoomTypes>, tables: readonly string[]) =>
  popupView((nav: Nav): Screen => {
    const session = nav.session;
    const view = new ViewCanvas<Scene & { trees: [UiTree]; sections: RoomInfoSection[] }>("expedition-room-info", "expedition room info", true);
    let scroll: VerticalScroll | null = null;
    const publish = () => {
      const scene = view.scene;
      if (scene && exposeForTests()) window.__arcaneRoomInfo = roomInfoTexts(scene.trees[0]);
    };
    view.run(
      async () => {
        const [tree, gd] = await Promise.all([session.assets.prefab(ROOM_INFO_VIEW), session.gamedata(...tables, "battleRestriction")]);
        const sections = roomInfoSections(roomKinds(progress), gd, session.loc);
        applyRoomInfo(tree, sections, expanded);
        scroll = new VerticalScroll(tree.root.find(ROOM_INFO.viewport), tree.root.find(ROOM_INFO.content));
        return { trees: [tree] as [UiTree], images: await sceneImages(session.assets, [tree]), sections };
      },
      "the room info",
      (e) => nav.log(e),
      publish,
    );
    view.afterDraw = (laid) => scroll?.measure(laid[0]!);
    view.onPointer({
      drag: (dy) => scroll?.byPixels(-dy) && view.invalidate(),
      wheel: (dy) => scroll?.byPixels(dy) && view.invalidate(),
      tap(x, y) {
        const scene = view.scene;
        if (!scene) return;
        const root = scene.trees[0].root;
        const on = view.hitsIn(0, x, y);
        if (within(root.find(ROOM_INFO.close), on as UiNode[]) || tappedOutside(on, root.find(ROOM_INFO.scrim), root.find(ROOM_INFO.window))) return nav.back();
        const i = sectionAt(scene.trees[0], on);
        const block = root.find(ROOM_INFO.content).children[i];
        const s = scene.sections[i];
        if (!block || !s) return;
        const open = !sectionShown(block);
        setSectionShown(block, open);
        if (open) expanded.add(s.type);
        else expanded.delete(s.type);
        view.draw();
        publish();
      },
    });
    return {
      el: view.el,
      dispose() {
        view.dispose();
        delete window.__arcaneRoomInfo;
      },
    };
  });
