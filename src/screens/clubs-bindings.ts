// What the club screens show, bound onto the original views: ui_view_clubhubview (a club's lobby: its name, avatar,
// description, policy, required level, member count, the roster with roles, and the buttons the player may use),
// ui_view_clublistview (the clubs found: rank, name, avatar, policy, required level, members; the search field, pages,
// CREATE / AUTO JOIN / the player's club), ui_view_clubcreateview and ui_view_clubsettingspopupview (the club form:
// name, description, policy, required level, avatar, the create cost), ui_view_clubavatarlistpopupview (the pins to
// choose from), ui_view_clubautojoinpopupview and ui_view_genericactionpopupview (a tapped club's or member's choices).
// Paths start below each prefab's root and were read from the v29 prefabs (the opt-in real render applies them).
import type { Loc } from "../content/loc";
import type { Club, ClubSettings } from "../gen/serverproto_pb";
import { ClubInvitePolicy, ClubRole } from "../gen/serverproto_pb";
import { fraction } from "../ui/number-format";
import { refNode, setActive, setText, textOf, type ImageRef, type Rgba, type UiNode, type UiTree } from "../ui/tree";
import { hide, listItemIn, showTexture, type Hidden } from "./bind";
import { isInteractable, setInteractable } from "./button-state";
import { policyKey, roleKey, rosterSortKey, type Choice, type HubButtons, type ListButtons, type RosterEntry } from "./clubs-data";

export const HUB_VIEW = "ui_view_clubhubview";
export const LIST_VIEW = "ui_view_clublistview";
export const CREATE_VIEW = "ui_view_clubcreateview";
export const SETTINGS_VIEW = "ui_view_clubsettingspopupview";
export const AVATARS_VIEW = "ui_view_clubavatarlistpopupview";
export const AUTOJOIN_VIEW = "ui_view_clubautojoinpopupview";
export const ACTIONS_VIEW = "ui_view_genericactionpopupview";

const O = "Overlay Canvas";
const LEFT = `${O}/Left column`;
const NAV = `${O}/Nav buttons`;
const ROSTER = `${O}/Right column/Roster`;
export const HUB = {
  heading: `${LEFT}/Heading label`,
  description: `${LEFT}/Description label`,
  policy: `${LEFT}/Invite Policy/Value`,
  level: `${LEFT}/Level Requirement/Value`,
  members: `${LEFT}/Member Count/Value`,
  /** the club's avatar is the settings button */
  settings: `${LEFT}/ClubAvatar`,
  settingsIcon: `${LEFT}/ClubAvatar/Edit icon`,
  avatar: `${LEFT}/ClubAvatar/Image`,
  dungeonAndWar: `${LEFT}/Dungeon and War Container`,
  battles: `${O}/Raid/Crawl Button`,
  leave: `${O}/Leave Club Button`,
  find: `${NAV}/Find Clubs button`,
  invites: `${NAV}/Invites button`,
  invitesBadge: `${NAV}/Invites button/Badge`,
  join: `${NAV}/Join button`,
  request: `${NAV}/Send join request button`,
  cancel: `${NAV}/Cancel join request button`,
  inviteFriends: `${NAV}/Invite Friends button`,
  sort: `${ROSTER}/Filter Sort Button`,
  sortHeading: `${ROSTER}/Sort mode heading`,
  list: `${ROSTER}/Roster Scroll View Canvas/Scroll View`,
  viewport: `${ROSTER}/Roster Scroll View Canvas/Scroll View/Viewport`,
  content: `${ROSTER}/Roster Scroll View Canvas/Scroll View/Viewport/Content`,
} as const;
/** below each roster row */
export const MEMBER = {
  bg: "BG",
  name: "BG/Name",
  role: "BG/Role",
  leader: "BG/Leader Icon",
  avatar: "BG/PlayerAvatar/Avatar",
  frame: "BG/PlayerAvatar/Frame",
  rank: "BG/Rank Icon",
} as const;
/** the player's own row's background (the colour the hub view holds for it) */
export const LOCAL_ROW_COLOR: Rgba = [1, 1, 1, 0.43529412];

export const HUB_HIDDEN: readonly Hidden[] = [
  { path: HUB.dungeonAndWar, why: "shown with the club dungeon's button (applyHubDungeon); the club war's button there stays off (the club war opens from home)" },
];

const HUB_FIELD = (view: UiTree, name: string) => refNode(view.root, view.root, `_serializedFields.${name}`);

/** the roster's sort heading: hidden for the default (role) order, else the chosen sort's name */
export function bindSortHeading(view: UiTree, mode: number, loc: Pick<Loc, "t">): void {
  const heading = view.root.find(HUB.sortHeading);
  setActive(heading, mode !== -1);
  if (mode !== -1) setText(heading, loc.t(rosterSortKey(mode)));
}

/**
 * The hub's club dungeon button (in the dungeon and war container, which the prefab keeps off): shown on the player's
 * own club while the club dungeon is unlocked, with its attempts left while the dungeon runs.
 */
export function applyHubDungeon(view: UiTree, d: { shown: boolean; attempts: number | null }): void {
  const root = view.root;
  setActive(root.find(HUB.dungeonAndWar), d.shown);
  const war = HUB_FIELD(view, "ClubWarButton");
  if (war) setActive(war, false);
  const button = HUB_FIELD(view, "ClubDungeonButton");
  if (button) setActive(button, d.shown);
  const box = HUB_FIELD(view, "ClubDungeonAttemptsContainer");
  if (box) setActive(box, d.attempts !== null);
  const label = HUB_FIELD(view, "ClubDungeonAttemptsLabel");
  if (label && d.attempts !== null) setText(label, String(d.attempts));
}

/** the hub's club dungeon button, when shown */
export const hubDungeonButtonNode = (view: UiTree): UiNode | undefined => {
  const b = HUB_FIELD(view, "ClubDungeonButton");
  return b && view.root.find(HUB.dungeonAndWar).active ? b : undefined;
};

/** Fills the hub: the club, its roster (in the order given) and the buttons the player may use. */
export function applyHubBindings(view: UiTree, club: Club, roster: readonly RosterEntry[], buttons: HubButtons, maxRoster: number, loc: Loc, icons: { club?: ImageRef; avatars: ReadonlyMap<bigint, ImageRef> }): void {
  const root = view.root;
  hide(root, HUB_HIDDEN);
  const s = club.settings;
  setText(root.find(HUB.heading), club.name);
  setText(root.find(HUB.description), s?.description ?? "");
  setText(root.find(HUB.policy), loc.t(policyKey(s?.invitePolicy ?? ClubInvitePolicy.INVALID_INVITE_POLICY)));
  setText(root.find(HUB.level), String(s?.levelRequirement ?? 0n));
  setText(root.find(HUB.members), fraction(roster.length, maxRoster));
  showTexture(root.find(HUB.avatar), icons.club);
  setInteractable(root.find(HUB.settings), buttons.settings);
  setActive(root.find(HUB.settingsIcon), buttons.settings);
  setActive(root.find(HUB.join), buttons.join);
  setActive(root.find(HUB.request), buttons.request);
  setActive(root.find(HUB.cancel), buttons.cancel);
  setActive(root.find(HUB.invites), buttons.invites);
  setActive(root.find(HUB.inviteFriends), buttons.inviteFriends);
  setActive(root.find(HUB.leave), buttons.leave);
  const proto = listItemIn(view, HUB.list);
  root.find(HUB.content).children = roster.map((m) => {
    const row = proto.clone();
    setActive(row, true);
    setText(row.find(MEMBER.name), m.name);
    setText(row.find(MEMBER.role), loc.t(roleKey(m.role)));
    setActive(row.find(MEMBER.leader), m.role === ClubRole.LEADER_ROLE);
    showTexture(row.find(MEMBER.avatar), icons.avatars.get(m.profile.avatarId));
    setActive(row.find(MEMBER.frame), false);
    setActive(row.find(MEMBER.rank), false);
    if (m.local) {
      const bg = row.find(MEMBER.bg).component("Image");
      if (bg) bg.color = [...LOCAL_ROW_COLOR];
    }
    return row;
  });
}

/** What the hub shows: read back for tests and the end-to-end hook. */
export function hubTexts(view: UiTree): { name: string; description: string; policy: string; level: string; members: string; roster: { name: string; role: string; leader: boolean }[]; buttons: string[]; settings: boolean } {
  const root = view.root;
  return {
    name: textOf(root.find(HUB.heading)),
    description: textOf(root.find(HUB.description)),
    policy: textOf(root.find(HUB.policy)),
    level: textOf(root.find(HUB.level)),
    members: textOf(root.find(HUB.members)),
    roster: root.find(HUB.content).children.map((r) => ({ name: textOf(r.find(MEMBER.name)), role: textOf(r.find(MEMBER.role)), leader: r.find(MEMBER.leader).active })),
    buttons: (["leave", "find", "invites", "join", "request", "cancel", "inviteFriends", "battles"] as const).filter((b) => root.find(HUB[b]).active),
    settings: isInteractable(root.find(HUB.settings)),
  };
}

// ---- club list --------------------------------------------------------------------------------------------------

const SV = `${O}/Scroll View Canvas`;
export const LIST = {
  list: `${SV}/Scroll View`,
  viewport: `${SV}/Scroll View/Viewport`,
  content: `${SV}/Scroll View/Viewport/Content`,
  loading: `${SV}/Search results loading scrim`,
  cooldown: `${SV}/Can Join in Cooldown`,
  cooldownTimer: `${SV}/Can Join in Cooldown/Countdown`,
  empty: `${O}/Nothing found label`,
  playerClub: `${O}/Player Club button`,
  playerClubText: `${O}/Player Club button/BUTTON TEXT`,
  create: `${O}/Create Club button`,
  autoJoin: `${O}/Club AutoJoin button`,
  next: `${O}/Next page button`,
  prev: `${O}/Prev page button`,
  input: `${O}/InputField`,
  inputText: `${O}/InputField/Text Area/Text`,
  inputPlaceholder: `${O}/InputField/Text Area/Placeholder`,
  filter: `${O}/filter button`,
} as const;
/** below each club row */
export const CLUB_ROW = {
  bg: "BG",
  name: "BG/Name",
  members: "BG/Member count",
  avatar: "BG/Image",
  memberIndicator: "BG/member icon",
  policy: "BG/Invite policy",
  rank: "BG/Rank",
  level: "BG/Level",
} as const;
/** the required level's colour when the player's level is below it (the colour the row prefab holds for it) */
export const UNDER_LEVEL_COLOR: Rgba = [1, 0.25882354, 0.45490196, 1];

export const LIST_HIDDEN: readonly Hidden[] = [
  { path: LIST.loading, why: "shown only while a search is out" },
];

/** Fills the club list: the clubs of the page (ranks from `first` + 1), the buttons, the search field and the pages. */
export function applyListBindings(
  view: UiTree,
  clubs: readonly Club[] | null,
  first: number,
  buttons: ListButtons,
  page: { prev: boolean; next: boolean; search: string; joinLockText: string | null },
  ctx: { playerLevel: bigint; playerClubId: string; maxRoster: number; loc: Loc; avatars: ReadonlyMap<bigint, ImageRef> },
): void {
  const root = view.root;
  hide(root, LIST_HIDDEN);
  const proto = listItemIn(view, LIST.list);
  root.find(LIST.content).children = (clubs ?? []).map((c, i) => {
    const row = proto.clone();
    setActive(row, true);
    setText(row.find(CLUB_ROW.name), c.name);
    setText(row.find(CLUB_ROW.rank), String(first + i + 1));
    setText(row.find(CLUB_ROW.members), fraction(c.roster.length, ctx.maxRoster));
    setText(row.find(CLUB_ROW.policy), ctx.loc.t(policyKey(c.settings?.invitePolicy ?? ClubInvitePolicy.INVALID_INVITE_POLICY)));
    const level = c.settings?.levelRequirement ?? 0n;
    const levelLabel = row.find(CLUB_ROW.level);
    setText(levelLabel, ctx.loc.t("CLUB_LIST_ITEM_REQUIRED_LEVEL", level));
    const text = levelLabel.component("Text");
    if (text && ctx.playerLevel < level) text.color = [...UNDER_LEVEL_COLOR];
    showTexture(row.find(CLUB_ROW.avatar), ctx.avatars.get(c.settings?.avatarId ?? 0n));
    setActive(row.find(CLUB_ROW.memberIndicator), c.id === ctx.playerClubId);
    return row;
  });
  setActive(root.find(LIST.empty), clubs !== null && clubs.length === 0);
  setActive(root.find(LIST.create), buttons.create.shown);
  setInteractable(root.find(LIST.create), buttons.create.interactable);
  setActive(root.find(LIST.autoJoin), buttons.autoJoin);
  setActive(root.find(LIST.playerClub), buttons.playerClub !== null);
  setText(root.find(LIST.playerClubText), buttons.playerClub ?? "");
  setInteractable(root.find(LIST.prev), page.prev);
  setInteractable(root.find(LIST.next), page.next);
  setText(root.find(LIST.inputText), page.search);
  setActive(root.find(LIST.inputPlaceholder), page.search === "");
  setActive(root.find(LIST.cooldown), page.joinLockText !== null);
  setText(root.find(LIST.cooldownTimer), page.joinLockText ?? "");
}

export function listTexts(view: UiTree): { clubs: { rank: string; name: string; members: string; policy: string; level: string }[]; empty: boolean; create: boolean | null; autoJoin: boolean; playerClub: string | null } {
  const root = view.root;
  const create = root.find(LIST.create);
  return {
    clubs: root.find(LIST.content).children.map((r) => ({
      rank: textOf(r.find(CLUB_ROW.rank)),
      name: textOf(r.find(CLUB_ROW.name)),
      members: textOf(r.find(CLUB_ROW.members)),
      policy: textOf(r.find(CLUB_ROW.policy)),
      level: textOf(r.find(CLUB_ROW.level)),
    })),
    empty: root.find(LIST.empty).active,
    create: create.active ? isInteractable(create) : null,
    autoJoin: root.find(LIST.autoJoin).active,
    playerClub: root.find(LIST.playerClub).active ? textOf(root.find(LIST.playerClubText)) : null,
  };
}

// ---- the club form (create / settings) --------------------------------------------------------------------------

const P = `${O}/Popup`;
const POLICY = `${P}/Invite Policy/Radio group`;
const SLIDER = `${P}/Level req/Slider`;
export const FORM = {
  scrim: `${O}/Scrim`,
  name: `${P}/Name/InputField`,
  nameText: `${P}/Name/InputField/Text Area/Text`,
  namePlaceholder: `${P}/Name/InputField/Text Area/Placeholder`,
  nameError: `${P}/Name/Error label`,
  description: `${P}/Description/InputField`,
  descriptionText: `${P}/Description/InputField/Text Area/Text`,
  descriptionPlaceholder: `${P}/Description/InputField/Text Area/Placeholder`,
  descriptionError: `${P}/Description/Error label`,
  open: `${POLICY}/Open Invite Policy Button`,
  byRequest: `${POLICY}/By Request Invite Policy Button`,
  inviteOnly: `${POLICY}/Invite Only Invite Policy Button`,
  plus: `${SLIDER}/Increment button`,
  minus: `${SLIDER}/Decrement button`,
  min: `${SLIDER}/Slider/Min value label`,
  max: `${SLIDER}/Slider/Max value label`,
  fill: `${SLIDER}/Slider/Fill Area/Fill`,
  handle: `${SLIDER}/Slider/Handle Slide Area/Handle`,
  value: `${SLIDER}/Slider/Handle Slide Area/Handle/Slider value`,
  /** the create form's avatar button (the settings popup's has the same path) */
  avatarButton: `${P}/Avatar Button`,
  createAvatar: `${P}/Avatar Button/ClubAvatar/Image`,
  settingsAvatar: `${P}/Avatar Button/ClubAvatar/Image`,
  create: `${P}/Create Button`,
  createCost: `${P}/Create Button/Cost Text`,
  createCostIcon: `${P}/Create Button/Cost Text/Cost Image`,
  cancel: `${P}/Cancel Button`,
  ok: `${P}/OK Button`,
} as const;

export const POLICY_BUTTONS: readonly [ClubInvitePolicy, string][] = [
  [ClubInvitePolicy.OPEN_INVITE_POLICY, FORM.open],
  [ClubInvitePolicy.REQUEST_INVITE_POLICY, FORM.byRequest],
  [ClubInvitePolicy.INVITE_ONLY_INVITE_POLICY, FORM.inviteOnly],
];

export interface FormState {
  /** the create form's name (the settings popup has none) */
  name: string | null;
  settings: ClubSettings;
  minLevel: number;
  maxLevel: number;
  errors: { name: boolean; description: boolean };
  /** CREATE / OK */
  submit: boolean;
  cost: { count: bigint; icon: ImageRef | undefined } | null;
  avatar: ImageRef | undefined;
}

/** Fills the create form or the settings popup: the fields, the selected policy (not interactable), the level slider. */
export function applyFormBindings(view: UiTree, f: FormState): void {
  const root = view.root;
  if (f.name !== null) {
    setText(root.find(FORM.nameText), f.name);
    setActive(root.find(FORM.namePlaceholder), f.name === "");
    setActive(root.find(FORM.nameError), f.errors.name);
  }
  setText(root.find(FORM.descriptionText), f.settings.description);
  setActive(root.find(FORM.descriptionPlaceholder), f.settings.description === "");
  setActive(root.find(FORM.descriptionError), f.errors.description);
  for (const [policy, path] of POLICY_BUTTONS) setInteractable(root.find(path), f.settings.invitePolicy !== policy);
  const level = Number(f.settings.levelRequirement);
  setText(root.find(FORM.min), String(f.minLevel));
  setText(root.find(FORM.max), String(f.maxLevel));
  setText(root.find(FORM.value), String(level));
  const at = f.maxLevel > f.minLevel ? Math.min(1, Math.max(0, (level - f.minLevel) / (f.maxLevel - f.minLevel))) : 0;
  // a slider puts its fill's right edge and its handle at the value's place along the track
  const fill = root.find(FORM.fill).rect;
  if (fill) fill.anchorMax = { ...fill.anchorMax, x: at };
  const handle = root.find(FORM.handle).rect;
  if (handle) {
    handle.anchorMin = { ...handle.anchorMin, x: at };
    handle.anchorMax = { ...handle.anchorMax, x: at };
  }
  showTexture(root.find(FORM.createAvatar), f.avatar);
  if (f.cost) {
    setText(root.find(FORM.createCost), String(f.cost.count));
    showTexture(root.find(FORM.createCostIcon), f.cost.icon);
  }
  const submit = root.find(f.name !== null ? FORM.create : FORM.ok);
  setInteractable(submit, f.submit);
}

export function formTexts(view: UiTree, create: boolean): { name: string; description: string; level: string; policy: number; submit: boolean; errors: string[] } {
  const root = view.root;
  return {
    name: create ? textOf(root.find(FORM.nameText)) : "",
    description: textOf(root.find(FORM.descriptionText)),
    level: textOf(root.find(FORM.value)),
    policy: POLICY_BUTTONS.find(([, p]) => !isInteractable(root.find(p)))?.[0] ?? 0,
    submit: isInteractable(root.find(create ? FORM.create : FORM.ok)),
    errors: [...(create && root.find(FORM.nameError).active ? ["name"] : []), ...(root.find(FORM.descriptionError).active ? ["description"] : [])],
  };
}

// ---- avatar list ------------------------------------------------------------------------------------------------

export const AVATARS = {
  scrim: `${O}/Scrim`,
  list: `${P}/Avatars Scroll View Canvas/Scroll View`,
  viewport: `${P}/Avatars Scroll View Canvas/Scroll View/Viewport`,
  content: `${P}/Avatars Scroll View Canvas/Scroll View/Viewport/Content`,
  image: "ClubAvatar/Image",
} as const;

/** Fills the avatar list: one item per pin, the club's current one first in place (none selected look in v29). */
export function applyAvatarListBindings(view: UiTree, ids: readonly bigint[], icons: ReadonlyMap<bigint, ImageRef>): void {
  const proto = listItemIn(view, AVATARS.list);
  view.root.find(AVATARS.content).children = ids.map((id) => {
    const item = proto.clone();
    setActive(item, true);
    showTexture(item.find(AVATARS.image), icons.get(id));
    return item;
  });
}

// ---- auto join ----------------------------------------------------------------------------------------------------

export const AUTOJOIN = {
  scrim: `${O}/Scrim`,
  window: `${O}/Window`,
  close: `${O}/Window/Close Button`,
  join: `${O}/Window/Join Button (1)`,
} as const;

// ---- generic action popup ---------------------------------------------------------------------------------------

const AP = "Pop Up Canvas/Popup";
export const ACTIONS = {
  close: "Pop Up Canvas/Close Handler",
  arrow: `${AP}/Arrow Safe Zone`,
  content: `${AP}/Content`,
} as const;
const LOOK = { standard: "StandardButton", action: "ActionButton", negative: "NegativeButton" } as const;
const templates = new WeakMap<UiTree, Record<keyof typeof LOOK, UiNode>>();

/**
 * Fills the action popup with one button per choice, in order, each a copy of its look's button (the popup lists
 * them in a vertical group); a choice waiting for its confirming tap shows CONFIRM. Returns the buttons.
 */
export function applyChoices<A extends string>(view: UiTree, choices: readonly Choice<A>[], confirming: A | null, loc: Loc): UiNode[] {
  const root = view.root;
  let t = templates.get(view);
  if (!t) {
    const content = root.find(ACTIONS.content);
    t = { standard: content.find(LOOK.standard), action: content.find(LOOK.action), negative: content.find(LOOK.negative) };
    templates.set(view, t);
  }
  setActive(root.find(ACTIONS.arrow), false);
  const buttons = choices.map((c) => {
    const b = t[c.look].clone();
    setActive(b, true);
    const waiting = confirming === c.act;
    setText(b.find("Text"), loc.t(c.key));
    setActive(b.find("Text"), !waiting);
    setActive(b.find("Confirm text"), waiting);
    return b;
  });
  root.find(ACTIONS.content).children = buttons;
  return buttons;
}

export const choiceTexts = (view: UiTree): string[] => view.root.find(ACTIONS.content).children.map((b) => (b.find("Confirm text").active ? textOf(b.find("Confirm text")) : textOf(b.find("Text"))));
