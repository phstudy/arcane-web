// What the player profile shows, bound onto ui_view_playerprofileview: the avatar, name, level and summoner score, the
// club (name and role, or NO CLUB) and lifetime donations, the collection counts (characters, spells, talismans owned
// of those there are), the arena (season trophies, the league the season's score and its best reach), the tournament
// rank and the player id; ADD FRIEND on another player's profile while they are not a friend yet, and the edit marks
// on the player's own. Below them the player's saved squads (arena attack, tournament attack, tournament defense):
// each item shows the squad the player keeps for its game mode, its units and spells and their power; the arena's
// only while the player has trophies this season. On a friend's or club mate's profile the tournament defense (or,
// without one, the tournament attack) offers CHALLENGE. And the edit popup (ui_view_playerprofileeditpopupview): the name being typed, the avatar and
// frame chosen, the avatars (talismans owned) or frames (profile frames owned) to choose from. Paths start below each
// prefab's root and were read from the v29 prefabs.
import { applyBenefits, type Benefits } from "./profile-benefits";
import type { Gamedata } from "../content/gamedata";
import type { Loc } from "../content/loc";
import { ClubRole, type Player, type PlayerSquadSelection, type PlayerStat } from "../gen/serverproto_pb";
import { grouped } from "../ui/number-format";
import { setActive, setText, textOf, type ImageRef, type SpriteRef, type UiNode, type UiTree } from "../ui/tree";
import { AVATAR_TYPES, FRAME_TYPE } from "./avatar";
import { hide, listItemIn, showTexture, type Hidden } from "./bind";
import { setInteractable } from "./button-state";
import { bindDeck, deckOf, type Deck } from "./koth-bindings";
import { GM_KOTH, GM_KOTH_DEFENSE, leagueOf } from "./pvp-data";
import type { RosterLook } from "./roster-bindings";
import { validUsername } from "./username";
import { bindPlayerXp, xpContainers, xpProgress } from "./player-xp";

export const PROFILE_VIEW = "ui_view_playerprofileview";
export const PROFILE_EDIT_VIEW = "ui_view_playerprofileeditpopupview";
export const PROFILE_TABLES = ["unit", "spell", "inventoryItem", "pvpRank", "constants"];

const C = "Overlay Canvas/Main Container/Viewport/Content";
const INFO = `${C}/Player Info`;
export const PROFILE = {
  viewport: "Overlay Canvas/Main Container/Viewport",
  content: C,
  title: "Overlay Canvas/Hud Title",
  /** a tap here (the player's own profile) opens the edit popup */
  edit: `${INFO}/Edit Player`,
  avatarButton: `${INFO}/Player Xp Container`,
  avatar: `${INFO}/Player Xp Container/PlayerAvatar/Avatar`,
  frame: `${INFO}/Player Xp Container/PlayerAvatar/Frame`,
  editIcon: `${INFO}/Player Xp Container/Edit Icon`,
  editIcon2: `${INFO}/Edit Icon (1)`,
  name: `${INFO}/Player Name`,
  level: `${INFO}/Level Label`,
  power: `${INFO}/Collection Power Title/Collection Power`,
  clubIcon: `${INFO}/ClubIconButton`,
  clubRole: `${INFO}/Club Role`,
  clubName: `${INFO}/Club Name`,
  donationsTitle: `${INFO}/Donations Title`,
  donations: `${INFO}/Donations Title/Donations Count`,
  remote: `${INFO}/Active Benefits/RemotePlayer`,
  local: `${INFO}/Active Benefits/LocalPlayer`,
  addFriend: `${INFO}/Active Benefits/RemotePlayer/Add Friend Button`,
  units: `${INFO}/Collections/Character Count`,
  spells: `${INFO}/Collections/Spell Count`,
  pins: `${INFO}/Collections/Pins Count`,
  trophies: `${INFO}/Pvp/Trophy Count`,
  league: `${INFO}/Pvp/League Rank`,
  highest: `${INFO}/Pvp/Highest Rank`,
  pvpIcon: `${INFO}/Pvp/Icon`,
  kothRank: `${INFO}/Koth/Koth Rank`,
  kothIcon: `${INFO}/Koth/Icon`,
  clubImage: `${INFO}/ClubIconButton/ClubIcon`,
  id: `${INFO}/Player ID/Player ID Value`,
  /** the flash over the avatar when the player changed it */
  avatarFlash: `${INFO}/vfx_ui_flash_blue_small_01`,
} as const;

export const PROFILE_HIDDEN: readonly Hidden[] = [
  { path: `${INFO}/Active Benefits/RemotePlayer/Invite to Club Button`, why: "club invites belong to the club section" },
];

/** the squad list items: each shows the saved squad of the game mode its prefab names (its `_mode`) */
export const PROFILE_SQUADS = ["PvpProfileSquadListItem", "KothProfileSquadListItem", "KothDefenseProfileSquadListItem"].map((n) => `${C}/${n}`);
/** below each squad list item */
export const PROFILE_SQUAD = {
  power: "Deck Power",
  challenge: "Challenge Button",
  challengeText: "Challenge Button/Text",
  units: ["", " (1)", " (2)", " (3)", " (4)"].map((s) => `Deck/UnitListItemV2${s}`),
  spells: ["", " (1)"].map((s) => `Deck/SpellListItemV2${s}`),
} as const;
/** the arena's game mode (its squad item shows only while the player has trophies this season) */
const GM_PVP = 4;

/** PlayerStat.stat_id of the highest arena score this season and of the lifetime club donations (the game's player stat numbering, as arcane-server sends it) */
export const PVP_HIGHEST_SEASON_POINTS = 36n;
export const LIFETIME_CLUB_DONATIONS = 37n;

/** A player id as the profile shows it: in groups of four ("1A2B 3C4D"). */
export const groupedId = (id: string): string => id.replace(/(.{4})(?=.)/g, "$1 ");

/** The arena league a score reaches: the highest rank whose minimum it meets (none below the lowest). */
export function pvpRankName(gd: Gamedata, score: bigint, loc: Loc): string | null {
  let best: { min: number; key: string } | null = null;
  for (const r of gd.table("pvpRank")) {
    const min = Number(r.minScore ?? 0);
    if (Number(score) >= min && (!best || min > best.min)) best = { min, key: String(r.rankNameKey ?? "") };
  }
  return best ? loc.t(best.key) : null;
}

const ROLE_KEYS: Partial<Record<ClubRole, string>> = {
  [ClubRole.MEMBER_ROLE]: "CLUB_ROLE_MEMBER",
  [ClubRole.CO_LEADER_ROLE]: "CLUB_ROLE_CO_LEADER",
  [ClubRole.LEADER_ROLE]: "CLUB_ROLE_LEADER",
};

const isAvatarType = (t: unknown) => (AVATAR_TYPES as readonly unknown[]).includes(t);

/** "owned / there are" counts of the collection: obtainable characters and spells, talismans. */
export function collectionCounts(gd: Gamedata, player: Player): { units: string; spells: string; pins: string } {
  const units = gd.table("unit").filter((r) => r.obtainable && !r.isHidden).length;
  const spells = gd.table("spell").filter((r) => r.obtainable !== false && !r.isHidden).length;
  const items = gd.table("inventoryItem");
  const pins = items.filter((r) => isAvatarType(r.type)).length;
  const pinIds = new Set(items.filter((r) => isAvatarType(r.type)).map((r) => Number(r.id)));
  const ownedPins = new Set(player.itemInventory.filter((i) => i.count > 0n && pinIds.has(Number(i.id))).map((i) => Number(i.id))).size;
  return {
    units: `${player.unitInventory.length} / ${units}`,
    spells: `${player.spellInventory.length} / ${spells}`,
    pins: `${ownedPins} / ${pins}`,
  };
}

export interface ProfileModel {
  player: Player;
  stats: readonly PlayerStat[];
  /** the player's own profile (editable), or another player's */
  own: boolean;
  /** another player who is not a friend yet (ADD FRIEND shows) */
  canAdd: boolean;
  /** the game mode of the squad whose item offers CHALLENGE (null: none) */
  challenge: number | null;
  /** the club badge's and the league's icons (and the pass's), located (profileIcons, benefitIcons) */
  icons: ReadonlyMap<string, ImageRef>;
  /** the VIP and passholder badges (none: no badge) and the time they are bound for (epoch seconds) */
  benefits?: Benefits;
  now?: number;
}

/** the club's badge (its avatar item's icon; none outside a club) and the current league's icon (none without trophies) */
export function profileIcons(gd: Gamedata, p: Player): { club: string; league: string } {
  const club = p.clubName !== "" && p.clubAvatarId ? String(gd.byId("inventoryItem").get(Number(p.clubAvatarId))?.icon ?? "") : "";
  const score = p.pvpScore?.currentSeasonScore ?? 0n;
  return { club, league: score > 0n ? (leagueOf(gd, score)?.icon ?? "") : "" };
}

/** the tournament rank's sprite as the view's rank lookup gives it: the rank's own for ranks 1..n, else the empty one */
export function kothRankSprite(view: UiTree, rank: bigint): SpriteRef | undefined {
  const refs = view.root.components.find((c) => c.spriteRefs?.["_serializedFields.KothRankConfig._emptyRankSprite"])?.spriteRefs ?? {};
  return (rank >= 1n ? refs[`_serializedFields.KothRankConfig._rankSprites.${rank - 1n}`] : undefined) ?? refs["_serializedFields.KothRankConfig._emptyRankSprite"];
}

/** the game mode a squad list item shows (its prefab's `_mode`) */
export function squadItemMode(item: UiNode): number {
  const mode = item.components.find((c) => c.numberRefs?._mode !== undefined)?.numberRefs?._mode;
  if (mode === undefined) throw new Error(`${item.name} names no game mode`);
  return mode;
}

/** the squad the player keeps for a game mode: the first saved one of that mode */
export const savedSquad = (p: Pick<Player, "squadSelections">, mode: number): PlayerSquadSelection | undefined => p.squadSelections.find((s) => s.gameMode === mode);

/**
 * The squad a friend's or club mate's profile offers to challenge: the tournament defense, else the tournament attack
 * (null: neither saved, or the player may not challenge them).
 */
export function challengeMode(p: Pick<Player, "squadSelections">, mayChallenge: boolean): number | null {
  if (!mayChallenge) return null;
  if (savedSquad(p, GM_KOTH_DEFENSE)) return GM_KOTH_DEFENSE;
  return savedSquad(p, GM_KOTH) ? GM_KOTH : null;
}

/** A saved squad as its item shows it: its units and spells (as the player has them, in the squad's order) and their power. */
export function squadDeck(p: Pick<Player, "unitInventory" | "spellInventory">, sel: PlayerSquadSelection, gd: Gamedata): Deck & { power: bigint } {
  const units = sel.unitIds.flatMap((id) => p.unitInventory.filter((u) => u.definitionId === id).slice(0, 1));
  const spells = sel.spellIds.flatMap((id) => p.spellInventory.filter((s) => s.definitionId === id).slice(0, 1));
  const power = units.reduce((n, u) => n + u.powerRating, 0n) + spells.reduce((n, s) => n + s.powerRating, 0n);
  return { ...deckOf(units, spells, 0n, gd), power };
}

/** the squad items' decks by game mode (the modes the player keeps a squad with units for) */
export function profileDecks(p: Player, gd: Gamedata): Map<number, Deck & { power: bigint }> {
  const out = new Map<number, Deck & { power: bigint }>();
  for (const mode of [GM_PVP, GM_KOTH, GM_KOTH_DEFENSE]) {
    const sel = savedSquad(p, mode);
    if (sel && sel.unitIds.length > 0) out.set(mode, squadDeck(p, sel, gd));
  }
  return out;
}

/** the icons the squad items draw */
export const deckIcons = (decks: Iterable<Deck>): string[] => [...decks].flatMap((d) => [...d.units.flatMap((u) => (u.stone ? [u.portrait, u.stone] : [u.portrait])), ...d.spells.map((s) => s.icon)]);

/**
 * The squad items: each shows its mode's deck while the player keeps one with units (the arena's only while the
 * player has trophies this season), its power, and CHALLENGE on the item of the challenge mode.
 */
export function applySquadBindings(view: UiTree, decks: ReadonlyMap<number, Deck & { power: bigint }>, challenge: number | null, seasonScore: bigint, loc: Pick<Loc, "t">, look: RosterLook, icons: ReadonlyMap<string, ImageRef>): void {
  for (const path of PROFILE_SQUADS) {
    const item = view.root.find(path);
    const mode = squadItemMode(item);
    const deck = decks.get(mode);
    setActive(item, mode === GM_PVP ? seasonScore !== 0n : !!deck);
    bindDeck(item, deck?.units ?? [], deck?.spells ?? [], look, icons, PROFILE_SQUAD.units, PROFILE_SQUAD.spells);
    setText(item.find(PROFILE_SQUAD.power), loc.t("SQUAD_SELECT_SQUAD_POWER", String(deck?.power ?? 0n)));
    setActive(item.find(PROFILE_SQUAD.challenge), mode === challenge);
    setText(item.find(PROFILE_SQUAD.challengeText), loc.t("KOTH_CHALLENGE"));
  }
}

/** the squad items shown: their game mode, power text, unit count and whether CHALLENGE shows */
export function squadTexts(view: UiTree): { mode: number; power: string; units: number; challenge: boolean }[] {
  return PROFILE_SQUADS.map((p) => view.root.find(p))
    .filter((i) => i.active)
    .map((i) => ({
      mode: squadItemMode(i),
      power: textOf(i.find(PROFILE_SQUAD.power)),
      units: PROFILE_SQUAD.units.filter((u) => i.find(u).active).length,
      challenge: i.find(PROFILE_SQUAD.challenge).active,
    }));
}

/** the CHALLENGE button shown, if any */
export function challengeButton(view: UiTree): UiNode | undefined {
  return PROFILE_SQUADS.map((p) => view.root.find(p))
    .filter((i) => i.active)
    .map((i) => i.find(PROFILE_SQUAD.challenge))
    .find((b) => b.active);
}

/** Fills the profile for a player. */
export function applyProfileBindings(view: UiTree, m: ProfileModel, gd: Gamedata, loc: Loc, avatar: ImageRef | undefined, frame: ImageRef | undefined): void {
  const root = view.root;
  const p = m.player;
  hide(root, PROFILE_HIDDEN);
  // the XP container: the avatar and frame; the player's own profile shows the XP bar and "held / needed"
  for (const c of xpContainers(root)) bindPlayerXp(root, c, { xp: xpProgress(gd, p), avatar, frame }, loc, m.own);
  for (const e of [PROFILE.editIcon, PROFILE.editIcon2]) setActive(root.find(e), m.own);
  setText(root.find(PROFILE.name), p.username);
  setText(root.find(PROFILE.level), String(p.level));
  setText(root.find(PROFILE.power), grouped(p.collectionPower));
  const inClub = p.clubName !== "";
  setText(root.find(PROFILE.clubName), inClub ? p.clubName : loc.t("PLAYER_PROFILE_NO_CLUB"));
  const role = ROLE_KEYS[p.clubRole];
  setActive(root.find(PROFILE.clubRole), inClub && !!role);
  setText(root.find(PROFILE.clubRole), role ? loc.t(role) : "");
  const donations = m.stats.find((s) => s.statId === LIFETIME_CLUB_DONATIONS)?.count ?? 0n;
  setActive(root.find(PROFILE.donationsTitle), inClub);
  setText(root.find(PROFILE.donations), grouped(donations));
  setActive(root.find(PROFILE.remote), !m.own);
  applyBenefits(view, m.benefits ?? { vipEnds: null, pass: null }, m.own, p.areActiveBenefitsVisible, m.now ?? 0, loc, (image, icon) => showTexture(image, m.icons.get(icon)));
  setActive(root.find(PROFILE.addFriend), !m.own && m.canAdd);
  const counts = collectionCounts(gd, p);
  setText(root.find(PROFILE.units), counts.units);
  setText(root.find(PROFILE.spells), counts.spells);
  setText(root.find(PROFILE.pins), counts.pins);
  const score = p.pvpScore?.currentSeasonScore ?? 0n;
  setText(root.find(PROFILE.trophies), grouped(score));
  // a player without trophies this season has no league yet (the lowest league starts at 0)
  // the best league this season: from the player's highest arena score this season (a player stat)
  const best = m.stats.find((s) => s.statId === PVP_HIGHEST_SEASON_POINTS)?.count ?? 0n;
  setText(root.find(PROFILE.league), (score > 0n && pvpRankName(gd, score, loc)) || loc.t("PLAYER_PROFILE_PVP_RANK_NONE"));
  setText(root.find(PROFILE.highest), (best > 0n && pvpRankName(gd, best, loc)) || loc.t("PLAYER_PROFILE_PVP_RANK_NONE"));
  setText(root.find(PROFILE.kothRank), p.kothRank > 0n ? grouped(p.kothRank) : loc.t("PLAYER_PROFILE_KOTH_RANK_NONE"));
  // the tournament rank's sprite (the empty one past the ranked places), the league's icon, the club's badge
  const kothIcon = root.find(PROFILE.kothIcon).component("Image");
  const sprite = kothRankSprite(view, p.kothRank);
  if (kothIcon && sprite) kothIcon.sprite = sprite;
  const named = profileIcons(gd, p);
  showTexture(root.find(PROFILE.pvpIcon), named.league ? m.icons.get(named.league) : undefined);
  setActive(root.find(PROFILE.clubIcon), inClub);
  showTexture(root.find(PROFILE.clubImage), named.club ? m.icons.get(named.club) : undefined);
  setText(root.find(PROFILE.id), groupedId(p.id));
}

export function profileTexts(view: UiTree): Record<"name" | "level" | "power" | "club" | "units" | "spells" | "pins" | "trophies" | "league" | "koth" | "id", string> & { addFriend: boolean; editable: boolean } {
  const r = view.root;
  const t = (p: string) => textOf(r.find(p));
  return {
    name: t(PROFILE.name),
    level: t(PROFILE.level),
    power: t(PROFILE.power),
    club: t(PROFILE.clubName),
    units: t(PROFILE.units),
    spells: t(PROFILE.spells),
    pins: t(PROFILE.pins),
    trophies: t(PROFILE.trophies),
    league: t(PROFILE.league),
    koth: t(PROFILE.kothRank),
    id: t(PROFILE.id),
    addFriend: r.find(PROFILE.remote).active && r.find(PROFILE.addFriend).active,
    editable: r.find(PROFILE.editIcon).active,
  };
}

// --- the edit popup ---------------------------------------------------------------------------------------------

const POP = "Overlay Canvas/Popup";
export const EDIT = {
  scrim: "Overlay Canvas/Scrim",
  panel: `${POP}/BG`,
  input: `${POP}/Username input - submittable`,
  inputText: `${POP}/Username input - submittable/Text Area/Text`,
  inputPlaceholder: `${POP}/Username input - submittable/Text Area/Placeholder`,
  avatar: `${POP}/PlayerAvatar/Avatar`,
  frame: `${POP}/PlayerAvatar/Frame`,
  avatars: `${POP}/Avatars`,
  avatarList: `${POP}/Avatars/Scroll View Canvas/Scroll View`,
  avatarContent: `${POP}/Avatars/Scroll View Canvas/Scroll View/Viewport/Content`,
  frames: `${POP}/Frames`,
  frameList: `${POP}/Frames/Scroll View Canvas/Scroll View`,
  frameContent: `${POP}/Frames/Scroll View Canvas/Scroll View/Viewport/Content`,
  invalid: `${POP}/Invalid username label`,
  accept: `${POP}/Accept Button`,
  avatarTab: `${POP}/Avatar Frame Toggles/Avatar Button`,
  frameTab: `${POP}/Avatar Frame Toggles/Frame Button`,
} as const;
const EDIT_HIDDEN: readonly Hidden[] = [{ path: `${POP}/Username input`, why: "the submittable input below replaces it (inactive in the prefab)" }];

/** The avatars (talismans) or frames (profile frames) the player owns, in gamedata order. */
export function ownedChoices(gd: Gamedata, player: Player, kind: "avatars" | "frames"): bigint[] {
  const owned = new Set(player.itemInventory.filter((i) => i.count > 0n).map((i) => Number(i.id)));
  return gd
    .table("inventoryItem")
    .filter((r) => (kind === "avatars" ? isAvatarType(r.type) : r.type === FRAME_TYPE) && owned.has(Number(r.id)))
    .map((r) => BigInt(String(r.id)));
}

export interface EditModel {
  name: string;
  avatarId: bigint;
  frameId: bigint;
  tab: "avatars" | "frames";
  avatars: bigint[];
  frames: bigint[];
  /** what is saved now: ACCEPT applies only a change */
  saved: { name: string; avatarId: bigint; frameId: bigint };
}

export const editDirty = (m: EditModel): boolean => m.name !== m.saved.name || m.avatarId !== m.saved.avatarId || m.frameId !== m.saved.frameId;

/** ACCEPT takes the edit: something changed and the name is one the game takes */
export const editAcceptable = (m: EditModel): boolean => editDirty(m) && validUsername(m.name);

/** Fills the edit popup: the name, the chosen avatar and frame, the list of the tab, ACCEPT once something changed. */
export function applyEditBindings(view: UiTree, m: EditModel, avatars: ReadonlyMap<bigint, ImageRef>, frames: ReadonlyMap<bigint, ImageRef>): void {
  const root = view.root;
  hide(root, EDIT_HIDDEN);
  setText(root.find(EDIT.inputText), m.name);
  setActive(root.find(EDIT.inputPlaceholder), m.name === "");
  setActive(root.find(EDIT.invalid), !validUsername(m.name));
  showTexture(root.find(EDIT.avatar), avatars.get(m.avatarId));
  showTexture(root.find(EDIT.frame), m.frameId ? frames.get(m.frameId) : undefined);
  setActive(root.find(EDIT.avatars), m.tab === "avatars");
  setActive(root.find(EDIT.frames), m.tab === "frames");
  setInteractable(root.find(EDIT.avatarTab), m.tab !== "avatars");
  setInteractable(root.find(EDIT.frameTab), m.tab !== "frames");
  const avatarProto = listItemIn(view, EDIT.avatarList);
  root.find(EDIT.avatarContent).children = m.avatars.map((id) => {
    const item = avatarProto.clone();
    setActive(item, true);
    showTexture(item.find("PlayerAvatar/Image"), avatars.get(id));
    setActive(item.find("Selection border"), id === m.avatarId);
    return item;
  });
  const frameProto = listItemIn(view, EDIT.frameList);
  root.find(EDIT.frameContent).children = [0n, ...m.frames].map((id) => {
    const item = frameProto.clone();
    setActive(item, true);
    showTexture(item.find("Image"), id ? frames.get(id) : undefined);
    setActive(item.find("No frame"), id === 0n);
    setActive(item.find("Selection"), id === m.frameId);
    return item;
  });
  setInteractable(root.find(EDIT.accept), editAcceptable(m));
}

/** the list items of the shown tab, with the id each picks (frames start with "no frame", 0) */
export function editChoices(view: UiTree, m: EditModel): { node: UiNode; id: bigint }[] {
  const root = view.root;
  if (m.tab === "avatars") return root.find(EDIT.avatarContent).children.map((node, i) => ({ node, id: m.avatars[i]! }));
  return root.find(EDIT.frameContent).children.map((node, i) => ({ node, id: i === 0 ? 0n : m.frames[i - 1]! }));
}
