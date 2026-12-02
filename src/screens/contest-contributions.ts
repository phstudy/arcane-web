// A club's contributions to a leaderboard contest: a club's row on the contest's club board opens this popup
// (ui_view_leaderboardchallengeclubcontributionview) over the contest. It asks the server for the club
// (get_club) and its members' points (get_event_milestone_contributions with the contest's milestone table): the
// club's name and badge, its member count of the most a club holds, and a row per member in the server's order (avatar,
// level, name, points, the leader marked; the player's own row in the highlight colour, the others alternating). A
// member's row opens their profile, SEE CLUB the club's page; the close button or a tap outside the window close it.
// The player's own row is pinned: scrolled out of sight, a copy of it stands at the list's edge (ui/sticky.ts).
// Paths start below the view's root and were read from the v29 prefab.
import { create } from "@bufbuild/protobuf";
import type { Screen, Session } from "../app";
import type { Loc } from "../content/loc";
import {
  ClubRole,
  GetEventMilestoneContributionsRequestSchema,
  GetEventMilestoneContributionsResponseSchema,
  type Club,
  type EventMilestoneRewardClubMemberEntry,
  type LeaderboardChallengeDefinition,
} from "../gen/serverproto_pb";
import { LIGHT_SCRIM, read } from "../server-requests";
import { tappedOutside } from "../ui/hit";
import { fraction } from "../ui/number-format";
import { VerticalScroll } from "../ui/scroll";
import { StickyRow } from "../ui/sticky";
import { setActive, setText, textOf, type ImageRef, type UiNode, type UiTree } from "../ui/tree";
import { avatarIcon, locateAvatars } from "./avatar";
import { listItemIn, showTexture } from "./bind";
import { getClub } from "./club-actions";
import { clubAvatars } from "./club-war-result";
import { clubHubScreen } from "./club-hub";
import type { Nav } from "./nav";
import { profileScreen } from "./profile";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";

declare global {
  interface Window {
    /** what the club contributions popup shows, on pages opened with ?e2e */
    __arcaneContributions?: ReturnType<typeof contributionTexts> & { table: string; clubId: string; /** where the player's pinned row's copy stands (null: none shown) */ pinned?: "top" | "bottom" | null };
  }
}

export const CONTRIBUTIONS_VIEW = "ui_view_leaderboardchallengeclubcontributionview";
const CA = "Overlay Canvas/Content Area";
export const CONTRIBUTIONS = {
  scrim: "Overlay Canvas/Scrim",
  window: CA,
  close: `${CA}/Close Button`,
  seeClub: `${CA}/See Club`,
  clubName: `${CA}/Club Name`,
  members: `${CA}/Club Members Fraction`,
  avatar: `${CA}/Club Image/Image`,
  list: `${CA}/Scroll View Canvas/Scroll View`,
  viewport: `${CA}/Scroll View Canvas/Scroll View/Viewport`,
  content: `${CA}/Scroll View Canvas/Scroll View/Viewport/Content`,
} as const;
/** below each member row */
export const MEMBER_ROW = {
  background: "BG",
  avatar: "Icon container/PlayerAvatar/Avatar",
  frame: "Icon container/PlayerAvatar/Frame",
  leader: "Leader icon",
  level: "Level/Name/Level",
  name: "Level/Name/Name",
  score: "Score container/Score",
} as const;

/** a member's contribution as its row shows it */
export interface Contribution {
  id: string;
  name: string;
  level: bigint;
  avatarId: bigint;
  points: bigint;
  /** the club's leader */
  leader: boolean;
}

/** The members' contributions in the server's order, the club's leader (its roster's leader) marked. */
export function contributions(entries: readonly EventMilestoneRewardClubMemberEntry[], club: Pick<Club, "roster">): Contribution[] {
  const leader = club.roster.find((r) => r.player?.clubRole === ClubRole.LEADER_ROLE)?.player?.id ?? "";
  return entries.flatMap((e) =>
    e.player ? [{ id: e.player.id, name: e.player.username, level: e.player.level, avatarId: e.player.avatarId, points: e.amountEarned, leader: e.player.id === leader }] : [],
  );
}

/**
 * The popup: the club's name, badge and member count, a row per contribution (the player's own highlighted). Returns
 * the binding of row `i` on a fresh copy of the row prefab (the pinned row's copy is made with it).
 */
export function applyContributionBindings(view: UiTree, club: Pick<Club, "name" | "roster">, rows: readonly Contribution[], me: string, maxRoster: number, loc: Pick<Loc, "t">, images: { club?: ImageRef; avatars: ReadonlyMap<bigint, ImageRef> }): (i: number) => UiNode {
  const root = view.root;
  setText(root.find(CONTRIBUTIONS.clubName), club.name);
  setText(root.find(CONTRIBUTIONS.members), fraction(club.roster.length, maxRoster));
  if (images.club) showTexture(root.find(CONTRIBUTIONS.avatar), images.club);
  const proto = listItemIn(view, CONTRIBUTIONS.list);
  const colours = proto.components.find((c) => c.colorRefs?._highlightColor)?.colorRefs ?? {};
  const rowAt = (i: number): UiNode => {
    const m = rows[i]!;
    const row = proto.clone();
    setActive(row, true);
    setText(row.find(MEMBER_ROW.score), loc.t("LC_SCORE", String(m.points)));
    setText(row.find(MEMBER_ROW.name), m.name);
    showTexture(row.find(MEMBER_ROW.avatar), images.avatars.get(m.avatarId));
    setText(row.find(MEMBER_ROW.level), String(m.level));
    setActive(row.find(MEMBER_ROW.leader), m.leader);
    const colour = m.id === me ? colours._highlightColor : i % 2 === 0 ? colours._evenColor : colours._oddColor;
    const bg = row.find(MEMBER_ROW.background).component("Image");
    if (bg && colour) bg.color = colour;
    return row;
  };
  root.find(CONTRIBUTIONS.content).children = rows.map((_, i) => rowAt(i));
  return rowAt;
}

export function contributionTexts(view: UiTree): { club: string; members: string; rows: { name: string; level: string; score: string; leader: boolean }[] } {
  const root = view.root;
  return {
    club: textOf(root.find(CONTRIBUTIONS.clubName)),
    members: textOf(root.find(CONTRIBUTIONS.members)),
    rows: root.find(CONTRIBUTIONS.content).children.map((r) => ({
      name: textOf(r.find(MEMBER_ROW.name)),
      level: textOf(r.find(MEMBER_ROW.level)),
      score: textOf(r.find(MEMBER_ROW.score)),
      leader: r.find(MEMBER_ROW.leader).active,
    })),
  };
}

interface ContributionScene extends Scene {
  trees: [UiTree];
  club: Club;
  rows: Contribution[];
  /** the player's own row's index (-1: not a member) and its binding */
  mine: number;
  rowAt: (i: number) => UiNode;
}

async function load(session: Session, def: Pick<LeaderboardChallengeDefinition, "personalMilestoneTableId">, clubId: string): Promise<ContributionScene> {
  const [gd, me, tree, club, res] = await Promise.all([
    session.gamedata("inventoryItem", "constants"),
    session.player(),
    session.assets.prefab(CONTRIBUTIONS_VIEW),
    getClub(session, clubId),
    read(session, "get_event_milestone_contributions", create(GetEventMilestoneContributionsRequestSchema, { rewardTableId: def.personalMilestoneTableId, clubId }), GetEventMilestoneContributionsResponseSchema, LIGHT_SCRIM),
  ]);
  const rows = contributions(res.clubMembers, club);
  const badge = club.settings?.avatarId ?? 0n;
  const [avatars, badges] = await Promise.all([locateAvatars(session.assets, gd, rows.map((r) => r.avatarId), avatarIcon), clubAvatars(session.assets, gd, badge ? [badge] : [])]);
  const maxRoster = Number(gd.single("constants").clubMaxRosterSize ?? 0);
  const rowAt = applyContributionBindings(tree, club, rows, me.id, maxRoster, session.loc, { ...(badges.get(badge) ? { club: badges.get(badge)! } : {}), avatars });
  return { trees: [tree], images: await sceneImages(session.assets, [tree]), club, rows, mine: rows.findIndex((r) => r.id === me.id), rowAt };
}

/** The contributions popup of club `clubId` to the contest `def`. */
export function contributionsScreen(nav: Nav, def: Pick<LeaderboardChallengeDefinition, "personalMilestoneTableId">, clubId: string): Screen {
  const session = nav.session;
  const view = new ViewCanvas<ContributionScene>("contributions", "club contributions", true);
  let scroll: VerticalScroll | undefined;
  let pinned: StickyRow | undefined;
  view.afterDraw = (laid) => {
    scroll?.measure(laid[0]!);
    if (pinned?.update(laid[0]!)) view.invalidate();
    if (window.__arcaneContributions) window.__arcaneContributions.pinned = pinned?.copy ? (pinned.bottom ? "bottom" : "top") : null;
  };
  view.run(
    () => load(session, def, clubId),
    "the club's contributions",
    (e) => nav.log(e),
    (scene) => {
      const root = scene.trees[0].root;
      scroll = new VerticalScroll(root.find(CONTRIBUTIONS.viewport), root.find(CONTRIBUTIONS.content));
      if (scene.mine >= 0) pinned = new StickyRow(root.find(CONTRIBUTIONS.list), root.find(CONTRIBUTIONS.viewport), root.find(CONTRIBUTIONS.content), scene.mine, () => scene.rowAt(scene.mine));
      if (exposeForTests()) window.__arcaneContributions = { ...contributionTexts(scene.trees[0]), table: String(def.personalMilestoneTableId), clubId };
    },
  );
  view.onPointer({
    drag: (dy) => scroll?.byPixels(-dy) && view.invalidate(),
    wheel: (dy) => scroll?.byPixels(dy) && view.invalidate(),
    tap(x, y) {
      const scene = view.scene;
      if (!scene) return;
      const root = scene.trees[0].root;
      const on = view.hits(x, y);
      const at = (n: UiNode) => on.includes(n);
      if (at(root.find(CONTRIBUTIONS.close)) || tappedOutside(on, root.find(CONTRIBUTIONS.scrim), root.find(CONTRIBUTIONS.window))) return nav.back();
      if (at(root.find(CONTRIBUTIONS.seeClub))) return nav.push((n) => clubHubScreen(n, scene.club.id));
      const i = pinned?.rowOf(on) ?? root.find(CONTRIBUTIONS.content).children.findIndex(at);
      const member = scene.rows[i];
      if (member) nav.push((n) => profileScreen(n, { id: member.id }));
    },
  });
  return {
    el: view.el,
    dispose() {
      view.dispose();
      delete window.__arcaneContributions;
    },
  };
}
