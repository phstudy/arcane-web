// The quest screen's CLUB tab (club quests), on ui_view_clubactivityview under the quest tabs: the player's club
// (avatar, name, description), the time to the club's daily reset, one row per tier of each club quest (its name and
// description, the club's progress while short of it, a checkmark once reached); the selected tier's rewards, the
// club's members by what they gave to that quest (highest first; the first three's icons gold, silver, bronze) and GO
// (the quest's deep link, when it has one). Without a club: FIND CLUB opens the club list. The other tabs open their
// screens (quest-tabs.ts).
import { rewardDetailsTaps } from "./reward-details";
import { create } from "@bufbuild/protobuf";
import type { Screen, Session } from "../app";
import type { Gamedata } from "../content/gamedata";
import type { Loc } from "../content/loc";
import { ClubActivitiesRequestSchema, ClubActivitiesResponseSchema, InventoryItemSchema, type Club, type Player } from "../gen/serverproto_pb";
import { fraction, grouped } from "../ui/number-format";
import { VerticalScroll } from "../ui/scroll";
import { formatTimeLeft } from "../ui/time-format";
import { setActive, setText, textOf, type ImageRef, type Rgba, type UiTree } from "../ui/tree";
import { locateAvatars } from "./avatar";
import { listItemIn, locateIcons, showTexture } from "./bind";
import { setInteractable } from "./button-state";
import { getClub } from "./club-actions";
import { questContributors, questRows, type QuestTierRow } from "./clubs-data";
import { clubListScreen } from "./club-list";
import { followDeepLink } from "./deep-link";
import { applyHudBindings, HUD_BACK, HUD_HOME, HUD_VIEW } from "./home-bindings";
import { followHeader } from "./header-energy";
import { hudFor } from "./hud-config";
import type { Nav } from "./nav";
import { openQuestTab } from "./quest-tabs";
import { applyTabBindings, QuestTab, TAB_VIEW } from "./quests-bindings";
import { bindRewardList, rewardIcons, rewardsOf, rewardTexts, type Reward } from "./reward-items";
import { fetchMissingImages } from "./view-parts";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";
import { NO_SCRIM, read } from "../server-requests";
import { serverNow } from "../net/server-clock";

declare global {
  interface Window {
    /** what the club quests show, on pages opened with ?e2e (read by the end-to-end test) */
    __arcaneClubQuests?: ReturnType<typeof clubQuestTexts>;
  }
}

export const ACTIVITY_VIEW = "ui_view_clubactivityview";
const CC = "Overlay Canvas/Club Container";
const RC = `${CC}/Right Container`;
const NC = "Overlay Canvas/No Club Container";
export const ACTIVITY = {
  club: CC,
  noClub: NC,
  findClub: `${NC}/Find Club Button`,
  flags: [`${NC}/Flag left`, `${NC}/Flag right`],
  list: `${CC}/Activities Scroll Canvas/Scroll View`,
  viewport: `${CC}/Activities Scroll Canvas/Scroll View/Viewport`,
  content: `${CC}/Activities Scroll Canvas/Scroll View/Viewport/Content`,
  players: `${RC}/Players Card/Players Scroll Canvas/Scroll View`,
  playersContent: `${RC}/Players Card/Players Scroll Canvas/Scroll View/Viewport/Content`,
  rewards: `${RC}/Rewards Card/Rewards Scroll Canvas/Scroll View`,
  go: `${RC}/Rewards Card/Go Button`,
  avatar: `${CC}/Club Header Container/ClubAvatar/Image`,
  name: `${CC}/Club Header Container/Club Name Label`,
  description: `${CC}/Club Header Container/Club Desc Label`,
  reset: `${CC}/Resets In Counter`,
} as const;
export const TIER = { bg: "BG", title: "Title", description: "Description", progress: "Progress Label", check: "CheckmarkCircle" } as const;
/** a tier row's background, selected or not (the colours its row prefab holds) */
export const TIER_SELECTED: Rgba = [0.5764706, 0.40784314, 1, 1];
export const TIER_UNSELECTED: Rgba = [0.43921569, 0.37254903, 0.59607846, 1];
export const CONTRIBUTOR = { icon: "Icon", name: "Name Label", value: "Value Label" } as const;
/** the contributors' icon colours by place (gold, silver, bronze, then the last for everyone else) */
export const CONTRIBUTOR_COLORS: readonly Rgba[] = [
  [1, 0.6901961, 0.03137255, 1],
  [0.76862752, 0.72156864, 0.80784321, 1],
  [0.83137262, 0.41960788, 0.35686275, 1],
  [1, 1, 1, 1],
];

export interface ClubQuestsData {
  club: Club | null;
  rows: QuestTierRow[];
  selected: number;
  rewards: Reward[];
  resetAt: number;
}

export function applyClubQuestBindings(view: UiTree, d: ClubQuestsData, now: number, loc: Loc, icons: { club?: ImageRef; rewards: ReadonlyMap<string, ImageRef> }): void {
  const root = view.root;
  setActive(root.find(ACTIVITY.club), d.club !== null);
  setActive(root.find(ACTIVITY.noClub), d.club === null);
  for (const f of ACTIVITY.flags) setActive(root.find(f), false); // the flags' textures are set at run time from the player's club
  if (!d.club) return;
  setText(root.find(ACTIVITY.name), d.club.name);
  setText(root.find(ACTIVITY.description), d.club.settings?.description ?? "");
  showTexture(root.find(ACTIVITY.avatar), icons.club);
  setText(root.find(ACTIVITY.reset), formatTimeLeft(Math.max(0, d.resetAt - now), loc));
  const proto = listItemIn(view, ACTIVITY.list);
  root.find(ACTIVITY.content).children = d.rows.map((r, i) => {
    const row = proto.clone();
    setActive(row, true);
    const bg = row.find(TIER.bg).component("Image");
    if (bg) bg.color = [...(i === d.selected ? TIER_SELECTED : TIER_UNSELECTED)];
    setText(row.find(TIER.title), loc.t(r.nameKey));
    setText(row.find(TIER.description), loc.t(r.descKey));
    setActive(row.find(TIER.progress), !r.done);
    setText(row.find(TIER.progress), fraction(r.value < r.required ? r.value : r.required, r.required));
    setActive(row.find(TIER.check), r.done);
    return row;
  });
  const sel = d.rows[d.selected];
  const pproto = listItemIn(view, ACTIVITY.players);
  root.find(ACTIVITY.playersContent).children = (sel ? questContributors(d.club, sel.activity) : []).map((p, i) => {
    const row = pproto.clone();
    setActive(row, true);
    const icon = row.find(CONTRIBUTOR.icon).component("Image");
    if (icon) icon.color = [...CONTRIBUTOR_COLORS[Math.min(i, CONTRIBUTOR_COLORS.length - 1)]!];
    setText(row.find(CONTRIBUTOR.name), p.name);
    setText(row.find(CONTRIBUTOR.value), grouped(p.value));
    return row;
  });
  bindRewardList(view, ACTIVITY.rewards, d.rewards, icons.rewards);
  setInteractable(root.find(ACTIVITY.go), !!sel && sel.activity.deepLinkLocation !== 0n);
}

export function clubQuestTexts(view: UiTree): { club: string | null; rows: { title: string; progress: string | null; done: boolean }[]; contributors: string[]; rewards: string[] } {
  const root = view.root;
  if (!root.find(ACTIVITY.club).active) return { club: null, rows: [], contributors: [], rewards: [] };
  return {
    club: textOf(root.find(ACTIVITY.name)),
    rows: root.find(ACTIVITY.content).children.map((r) => ({ title: textOf(r.find(TIER.title)), progress: r.find(TIER.progress).active ? textOf(r.find(TIER.progress)) : null, done: r.find(TIER.check).active })),
    contributors: root.find(ACTIVITY.playersContent).children.map((r) => `${textOf(r.find(CONTRIBUTOR.name))} ${textOf(r.find(CONTRIBUTOR.value))}`),
    rewards: rewardTexts(view, ACTIVITY.rewards),
  };
}

/** a tier's rewards as reward items (the server lists item counts) */
const tierRewards = (row: QuestTierRow | undefined, gd: Gamedata): Reward[] =>
  rewardsOf((row?.activity.tiers[row.tierIndex]?.rewards ?? []).map((r) => create(InventoryItemSchema, { id: r.itemId, count: r.count })), gd);

export interface ClubQuestsScene extends Scene {
  trees: [tabs: UiTree, activity: UiTree, hud: UiTree];
  player: Player;
  gd: Gamedata;
  data: ClubQuestsData;
  icons: { club?: ImageRef; rewards: Map<string, ImageRef> };
}

async function loadForSession(session: Session): Promise<ClubQuestsScene> {
  const [gd, player, tabs, activity, hud] = await Promise.all([
    session.gamedata("inventoryItem"),
    session.player(),
    session.assets.prefab(TAB_VIEW),
    session.assets.prefab(ACTIVITY_VIEW),
    session.assets.prefab(HUD_VIEW),
  ]);
  applyTabBindings(tabs, QuestTab.Club);
  applyHudBindings(hud, player, await hudFor(session.assets, gd, player, "quests"));
  const data: ClubQuestsData = { club: null, rows: [], selected: 0, rewards: [], resetAt: 0 };
  const icons: ClubQuestsScene["icons"] = { rewards: new Map() };
  if (player.clubId) {
    const [club, res] = await Promise.all([getClub(session, player.clubId), read(session, "club_activities", create(ClubActivitiesRequestSchema, {}), ClubActivitiesResponseSchema, NO_SCRIM)]);
    data.club = club;
    data.rows = questRows(res.activities);
    data.resetAt = Number(res.resetTimestamp);
    const avatar = club.settings?.avatarId ?? 0n;
    icons.club = (await locateAvatars(session.assets, gd, [avatar])).get(avatar);
    const all = data.rows.flatMap((r) => rewardIcons(tierRewards(r, gd)));
    for (const [k, v] of await locateIcons(session.assets, all)) icons.rewards.set(k, v);
  }
  data.rewards = tierRewards(data.rows[0], gd);
  const trees: ClubQuestsScene["trees"] = [tabs, activity, hud];
  return { trees, images: await sceneImages(session.assets, trees), player, gd, data, icons };
}

export function clubQuestsScreen(nav: Nav, options: { load?: (session: Session) => Promise<ClubQuestsScene>; now?: () => number; tickMs?: number } = {}): Screen {
  const session = nav.session;
  const now = options.now ?? serverNow;
  const view = new ViewCanvas<ClubQuestsScene>("club-quests", "club quests");
  rewardDetailsTaps(nav, view); // a reward list's item opens its details
  session.badges.sawClubActivities(); // the club activities no longer badge today
  const stopHud = followHeader(nav, view);
  let scroll: VerticalScroll | undefined;
  let disposed = false;
  const rebind = (scene: ClubQuestsScene) => applyClubQuestBindings(scene.trees[1], scene.data, now(), session.loc, scene.icons);
  const redraw = () => {
    view.draw();
    const scene = view.scene;
    if (scene && exposeForTests()) window.__arcaneClubQuests = clubQuestTexts(scene.trees[1]);
  };
  let timer = 0;
  view.afterDraw = (laid) => scroll?.measure(laid[1]!);
  view.run(() => (options.load ?? loadForSession)(session), "the club quests", (e) => nav.log(e), (scene) => {
    const r = scene.trees[1].root;
    scroll = new VerticalScroll(r.find(ACTIVITY.viewport), r.find(ACTIVITY.content));
    rebind(scene);
    void fetchMissingImages(session.assets, scene, [scene.trees[1]]).then(() => !disposed && redraw());
    redraw();
    timer = window.setInterval(() => {
      if (!view.scene || disposed) return;
      rebind(view.scene);
      view.invalidate();
    }, options.tickMs ?? 1000);
  });
  view.onPointer({
    drag: (dy) => scroll?.byPixels(-dy) && view.invalidate(),
    wheel: (dy) => scroll?.byPixels(dy) && view.invalidate(),
    tap(x, y) {
      const scene = view.scene;
      if (!scene) return;
      const [tabs, activity, hud] = scene.trees;
      const onHud = view.hitsIn(2, x, y);
      if (onHud.includes(hud.root.find(HUD_BACK))) return nav.back();
      if (onHud.includes(hud.root.find(HUD_HOME))) return nav.home();
      if (openQuestTab(nav, tabs, view.hitsIn(0, x, y), QuestTab.Club)) return;
      const on = view.hitsIn(1, x, y);
      const root = activity.root;
      if (on.includes(root.find(ACTIVITY.findClub)) && root.find(ACTIVITY.noClub).active) return nav.push((n) => clubListScreen(n));
      const d = scene.data;
      if (on.includes(root.find(ACTIVITY.go)) && d.club) {
        const sel = d.rows[d.selected];
        if (sel && sel.activity.deepLinkLocation && !followDeepLink(nav, Number(sel.activity.deepLinkLocation), sel.activity.deepLinkSublocation)) nav.log(new Error("That place is not in this client yet."));
        return;
      }
      const i = root.find(ACTIVITY.content).children.findIndex((r) => on.includes(r));
      if (i >= 0 && i !== d.selected) {
        d.selected = i;
        d.rewards = tierRewards(d.rows[i], scene.gd);
        rebind(scene);
        void fetchMissingImages(session.assets, scene, [activity]).then(() => !disposed && redraw());
        redraw();
      }
    },
  });
  return {
    el: view.el,
    dispose() {
      disposed = true;
      clearInterval(timer);
      stopHud();
      view.dispose();
      delete window.__arcaneClubQuests;
    },
  };
}
