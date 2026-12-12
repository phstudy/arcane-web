// The battle screen: the arena and the units in 3D (three/battle-scene.ts) under the original battle views (the HUD,
// battle-hud.ts), driven by the battle server's stream. The screen loads everything first (views, arena, the
// bootstrap's unit models), then connects with the ticket; the results are paced by their battle clock (Playback),
// folded into the battle state and played on the scene (spawns, casts, hits, deaths) and the HUD (bars, turn order,
// hand, flying numbers). The player taps a card, then a target (Targeting), or turns auto battle on; holding a card
// shows its tooltip, and a card that cannot be cast says why (the flying alert). The menu keeps the battle settings
// and forfeits (asked first); it stops the battle where the mode's rules allow pausing. A battle against another
// player shows both players. The wipe covers the screen while the battle loads and goes when its first encounter
// starts; at the end it covers the switch to the result. At the end the game server is asked for the result (the mode's end RPC, BattleStart.mode: pve_battle_end
// for a campaign battle; retried while the battle server has not reported it), what it granted is applied to the
// session's player, and the victory or defeat view shows the stars the game server recorded and the rewards; CONTINUE
// leaves the battle (BattleStart.back screens).
import { energyShort } from "./header-energy";
import { refuse } from "./refusal";
import { healthColors, type HealthColors } from "../battle/health-bar";
import { FlyingAnim } from "../motion/flying-text";
import { FlyingTexts, FlyingType } from "./battle-flying";
import { BUFF_CONTAINER, BUFF_MORE, BUFF_TABLE_FIELD, buffTable, type BuffTable } from "./battle-buffs";
import { CHOICE, CHOICE_VIEW, ChoicePopup, choiceDecided, type ChoiceOffer } from "./battle-choice";
import { unitPopupTexts, UNIT_HOLD_S, UNIT_POPUP_VIEW, UnitPopup } from "./battle-unit-popup";
import { touchRadius, UNIT_HOLD_RADIUS, UNIT_TAP_RADIUS } from "../battle/unit-touch";
import { FuseView, fuseSettings, hasFuses, TurnTimer } from "./battle-fuse";
import { readEmotesMuted, writeEmotesMuted } from "./emote-mute";
import { EMOTE, EMOTE_VIEW, EmoteBoard, emotePrefabs, emoteViews, loadEmoteClip, type EmoteChoice, type EmoteClip } from "./battle-emotes";
import { BOSS_VIEW, BossHud, BossRoster, bossBuffIcons, bossShown } from "./battle-boss-hud";
import { EXPEDITION_BATTLE_VIEW, expeditionEffects, STRIP, IMPORTANT_EFFECTS_VIEW, ImportantEffectsPopup, MutatorStrip, RaidEffectsLit, raidEffects, type AuraRow, type ImportantEffect, type RaidEffect } from "./battle-mutators";
import { auraRows, auraTooltip, choiceTooltip, LateIcons } from "./battle-auras";
import { readPlayerPref, readPrefs, renderRatio, writePlayerPref, writePrefs } from "../prefs";
import { create, fromBinary } from "@bufbuild/protobuf";
import type { Screen, Session } from "../app";
import * as THREE from "three";
import { autoBattleMessage, abilityOf, TARGET_PROBLEM_TEXT, Targeting } from "../battle/input";
import { encounterVerticality, scenePosition, spawnPoint, spawnPoints } from "../battle/placement";
import { sequenceLength } from "../battle/sequence";
import { Playback } from "../battle/playback";
import { EndCancelled, endBattle, victoryStars } from "../battle/result";
import { BattleCinematics, cinematicRef } from "../three/battle-cinematic";
import { AbilityCameras } from "../three/battle-ability-camera";
import { cinematicViewed, setCinematicViewed } from "../battle/cinematic-views";
import { CinematicCues } from "../battle/cinematic-cues";
import { FocusType, battleFocus } from "../battle/cinematic-focus";
import { BattleSocket, type BattleSocketStatus, type ControlMessage, type PlayerMessage } from "../battle/socket";
import { catchUp, createBattleState, reduceAll, takeEvents, type BattleEvent, type BattleState, type BattleUnit as BattleUnitState, type Card } from "../battle/state";
import type { ArenaData } from "../content/arena";
import type { Gamedata } from "../content/gamedata";
import { battlePrefab } from "../content/plain";
import type { UnitData } from "../content/unit";
import type { VisualSequence } from "../content/visuals";
import { gatherVisuals } from "../battle/unit-forms";
import { battleEffectAssets, battleUnits, effectAssetsById } from "../battle/effect-visuals";
import {
  BattleLib_Bootstrap_RemoteControl as RC,
  BattleLib_BootstrapSchema,
  BattleLib_UpdateResult_BattleEnded_Reason_ac53,
  GetCurrentLeaderboardChallengesRequestSchema,
  GetCurrentLeaderboardChallengesResponseSchema,
  PveBattleEndRequestSchema,
  PveBattleEndResponseSchema,
  type BattleLib_Bootstrap,
  type BattleLib_Bootstrap_Unit,
  type BattleLib_UpdateResult,
  type GetCurrentLeaderboardChallengesResponse,
  type InventoryDelta,
  type Player,
  type PveBattleEndResponse,
} from "../gen/serverproto_pb";
import type { BattleTicket, Timers } from "../net/connection";
import { NO_SCRIM, read, sendOnce, type Sender } from "../server-requests";
import { buildArena, neutralArena } from "../three/arena";
import { BattleScene } from "../three/battle-scene";
import { postPrograms } from "../three/unity-post";
import type { PostShaders } from "../content/post-shaders";
import { buildUnit, placeholderUnit } from "../three/unit";
import { UnityEnv } from "../three/unity-material";
import type { LaidOut } from "../ui/layout";
import { imageKey, textOf, type ImageRef, type UiNode, type UiTree } from "../ui/tree";
import { locateIcons } from "./bind";
import { attemptInfo } from "./campaign-attempts";
import { isVip } from "./unit-upgrades";
import { againTappedOff, applyResultBindings, DEFEAT_VIEW, resultAction, resultWorld, resultRewards, resultTexts, VICTORY, DEFEAT, VICTORY_VIEW, type OfferedBattle, type ResultData } from "./battle-result";
import { filmedWorld, MountedStage } from "./view-stage-mount";
import { battleRow, CAMPAIGN_TABLES, nextCampaignBattle, restrictionPasses, type Ident } from "./campaign-data";
import { questsScreen } from "./quests";
import { rosterScreen } from "./roster";
import { squadSelectScreen } from "./squad-select";
import { ALERT, ALERT_VIEW, alertText, BattleAlert, failureKeys } from "./battle-alert";
import { AUTO, BattleHud, FLYING_PARENT, FLYING_VIEW, placeFrom, HAND, HAND_VIEW, onBattlefield, HEALTH_VIEW, hudData, hudTexts, AUTO_VIEW, TURN_VIEW, type At, type HudLook } from "./battle-hud";
import { MENU, MENU_TOGGLES, MENU_VIEW, menuTap, menuTexts, toggleChange, type MenuSettings } from "./battle-menu";
import { applyPvpHud, PVP_HUD_VIEW, pvpHudPlayer, pvpHudTexts } from "./battle-pvp-hud";
import { BATTLE_DEFAULTS, BATTLE_SPEEDS, battleScreenRules, keptAfter, PVE_RULES, startSpeed, startsOnAuto, quitAllowed, type BattleRules } from "./battle-rules";
import { applyTooltip, CardPress, TIP, tooltipPadding, TOOLTIP_VIEW, tooltipAt, tooltipData, tooltipTexts, type TooltipData } from "./battle-tooltip";
import { TRANSITION_VIEW, Wipe } from "./battle-transition";
import { isPosed, motion, motionNow, tickMotion } from "../motion/clock";
import { gameTime } from "../motion/time-scale";
import { BATTLE_EXIT_DELAY_S, BattleTime, type DeathSlowMo } from "../battle/battle-time";
import { BattleCatchUp, type CatchUpConstants } from "../battle/catch-up";
import { gearTierColor } from "./unit-details-bindings";
import { motionClock } from "../motion/clock";
import { loadVs, vsTexts, type VsTransition } from "./battle-vs";
import { rafTicker } from "./tween";
import { celebrateTrophies } from "./trophy-celebration";
import { keepingContent, type BattleMode, type BattleReport, type BattleResultView, type BattleStart, type Nav } from "./nav";
import { exposeForTests, sceneImages, ViewCanvas, type Scene } from "./view-canvas";
import { BattleAudio } from "../audio/battle-audio";
import { sound } from "../audio/sound";
import { playViewSound } from "../audio/view-sound";
import { Fireworks, FIREWORK_FIELD } from "../audio/fireworks";
import { ACTIVITY_TOAST_VIEW, ActivityToast, contestPoints } from "./battle-activity-toast";
import { titleReady } from "./title";
import { BattleGuide, type BattleGuideExposed } from "./battle-guide";
import { BATTLE_MESSAGE_TABLES, battleMessageDefs, type BattleMessageDef } from "../battle/battle-messages";
import { BUBBLE_VIEW, POINTER_VIEW, pointAtNode } from "./guide-runner";
import { Seeker, SEEKER_VIEW } from "./seeker";
import { CinematicBars } from "./battle-cinematic-bars";
import { HudOpening } from "./battle-hud-opening";
import { BattleWorld, ReticleMode, SPAWN_TAP_RADIUS, WORLD_PARTS, WORLD_VIEW, type WorldParts } from "../three/battle-world";
import { overheadBuffs } from "./battle-buffs";
import { serverNow } from "../net/server-clock";
import { ConfirmDialog } from "./confirm-dialog";
import { DIALOG } from "./guide-dialog";

declare global {
  interface Window {
    /** what the battle screen shows, on pages opened with ?e2e */
    __arcaneBattle?: BattleExposed;
  }
}

/** canvas CSS pixels of something to tap */
export interface TapRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface BattleExposed {
  phase: "loading" | "battle" | "ending" | "result" | "failed";
  hud?: ReturnType<typeof hudTexts>;
  /** the open menu */
  menu?: ReturnType<typeof menuTexts>;
  /** the flying alert's text while it shows */
  alert: string | null;
  /** the activity toast while it shows */
  activityToast: { name: string; progress: string } | null;
  /** the ability tooltip while it shows */
  tooltip?: ReturnType<typeof tooltipTexts>;
  /** the players of a battle against another player */
  players?: ReturnType<typeof pvpHudTexts>;
  /** the wipe's phase */
  wipe: string;
  /** the cinematic playing (its prefab, seconds into it, its length) */
  cinematic: { name: string; time: number; duration: number } | null;
  /** the HUD shows (it goes while a cinematic plays) */
  hudShown: boolean;
  /** the VS view while it shows (a battle against another player) */
  vs?: ReturnType<typeof vsTexts> & { phase: string };
  /** the battle is stopped (the menu is open in a mode that pauses) */
  paused: boolean;
  /** the question shown over the menu (FORFEIT asks first), null: none */
  dialog: ReturnType<ConfirmDialog["texts"]>;
  /** the guide message on screen (a battle's tutorial messages) */
  guide?: BattleGuideExposed | null;
  result?: Record<string, unknown> & { won: boolean };
  units: number;
  /** the effect visuals the battle named so far (asset ids, the last 100 each): those it played, and those it had not loaded (played nothing) */
  visuals: { played: string[]; unloaded: string[] };
  /** unit models standing in the 3D scene */
  models: number;
  /** where to tap (CSS pixels of the screen element) */
  taps: { question?: { yes: TapRect; no: TapRect }; auto?: TapRect; speed?: TapRect; menu?: TapRect; emoteToggle?: TapRect; emotes?: TapRect[]; forfeit?: TapRect; resume?: TapRect; toggles?: Record<string, TapRect>; continue?: TapRect; again?: TapRect; cards: TapRect[]; auras?: TapRect[]; mutators?: TapRect; units: Record<number, { x: number; y: number; enemy: boolean }> };
  arena?: string;
  notice: string;
  /** the enemy the reticle is on */
  target: number | null;
  /** auto battle is on, and the speed (its time scale) */
  auto: boolean;
  speed: number;
  /** the end played the winners' victory (their end cinematic, or the victory cameras): the units celebrating (null: it did not) */
  victory: number[] | null;
  /** the units the victory cameras frame (null: no victory played) */
  victoryFramed: number[] | null;
  /** the living units */
  living: number[];
  /** the world view: the target reticle (shown, where it stands in scene space, its scale and mode), the spawn point
   *  markers shown (spawn indexes), the units pinged */
  world?: { reticle: boolean; at: [number, number, number]; scale: number; mode: number; spawnPoints: number[]; pinged: number[] };
  /** the hand and spell tray show */
  handShown: boolean;
  /** what the last tap did */
  lastTap: string;
  /** the units in the scene: where they stand and face (scene space) and their animator's state */
  scene: Record<number, { at: [number, number, number]; facing: [number, number, number]; animation: string }>;
  /** status effect icons shown over the health bars, by unit */
  buffs: Record<number, number>;
  /** each unit's effects as the battle sent them, by icon type (shown on its bar or not; a hold opens its popup while
   *  it has any) */
  effects: Record<number, number[]>;
  /** the boss HUD's bosses (their names) while it shows */
  bosses?: string[];
  /** the important mutators strip: lit or not, per icon shown (a raid's or an expedition battle's) */
  mutators?: boolean[];
  /** the important effects popup while it is open */
  importantEffects?: { title: string; description: string; icons: number };
  /** the HUD's extras: crowd-control immune bars, passive / granted cards, auras per side */
  hudExtras?: { ccImmune: number; passives: number; granted: number; auras: { mine: number; theirs: number } };
  /** the boss HUD's raid health bar fill while it shows */
  raidHealth?: number;
  /** the emotes: the keyboard, mute, how many emotes it lists, which bubbles play */
  emotes?: { open: boolean; muted: boolean; choices: number; local: boolean; other: boolean };
  /** the battle choice offered while its popup shows: its description and the buttons to tap */
  choice?: { description: string; accept?: TapRect; decline?: TapRect };
  /** the unit detail popup while it shows: the unit, its name and the rows' labels */
  unitPopup?: { unit: number; name: string; rows: string[] };
  /** the turn timer's fuse while it shows */
  fuse?: { mine: boolean; burnt: number };
  /** whose turn it is: the active unit, its team and player, the local player's team and id, its cards, busy */
  turn: { unit: number | null; unitTeam: number | null; unitPlayer: number | null; team: number; playerId: number; hand: number; busy: boolean };
}

/** The battle server socket as the screen uses it (a scripted one in tests). */
export type BattleConnection = Pick<BattleSocket, "onResults" | "onControl" | "onStatus" | "send" | "setSpeed" | "forfeit" | "emote" | "close"> & Partial<Pick<BattleSocket, "setCinematics" | "recover">>;

/** The views a mode adds to the battle: the boss HUD, the emotes (the local player's emote items the keyboard lists, and every player's, whose emotes can play). */
export interface BattleViews {
  bossHud?: boolean;
  emotes?: { choices: bigint[]; played: bigint[] };
  /** the important mutators strip: a raid's (its id: the boss HUD's strip), or an expedition battle's view with the
   *  auras its start named */
  mutators?: { raidId?: bigint; expedition?: { active: readonly bigint[]; inactive: readonly bigint[] } };
}

/** The battle's views and assets, loaded before the socket opens. */
export interface BattleLoad {
  hud: { health: UiTree; turn: UiTree; hand: UiTree; auto: UiTree; menu: UiTree; flying: UiTree };
  /** every image the views draw, the icons below included */
  images: Scene["images"];
  icons: Map<string, ImageRef>;
  arena: ArenaData | null;
  /** the pipeline's post-processing programs (null: the battle without post-processing) */
  post?: PostShaders | null;
  /** why the arena did not load */
  arenaFailed?: string;
  /** unit models by asset id (content/unit.ts battlePrefab; null: it did not convert, a placeholder stands in) */
  units: Map<string, UnitData | null>;
  /** the visual effects the battle can name; absent: no animation beyond the units' idle */
  visuals?: BattleVisuals;
  /** the views beside the HUD (absent: the battle runs without them) */
  extras?: BattleExtras;
  /** the status effect icons over the health bars (absent: none drawn) */
  buffs?: { table: BuffTable; max: number };
  /** the gamedata's health bar colours (absent: the bars keep their prefab colour) */
  healthColors?: HealthColors;
  /** the world view's 3D parts: the target reticle, spawn point markers, unit pings (absent: none drawn) */
  world?: WorldParts;
  /** the units' victory sequences by model asset id (those that have one), and the effect objects they spawn */
  victories?: { sequences: Map<string, VisualSequence>; objects: Map<string, ArenaData> };
}

/** The views beside the HUD: the flying alert, the ability tooltip, the wipe and, against another player, the players. */
export interface BattleExtras {
  alert: UiTree;
  tooltip: UiTree;
  transition: UiTree;
  /** the players' view, bound (a battle against another player) */
  players?: UiTree;
  /** the boss HUD's view (modes whose rules name it) */
  boss?: UiTree;
  /** the gamedata's auras by id (their icons, names and descriptions) */
  auras?: Map<number, AuraRow>;
  /** the important mutators: the popup, a raid's effects (null: the raid names none) or an expedition battle's view
   *  and effects */
  mutators?: { popup: UiTree; raid: RaidEffect[] | null; expedition?: { view: UiTree; effects: ImportantEffect[] } };
  /** the unit detail popup's view */
  unitPopup?: UiTree;
  /** the battle choice popup's view */
  choice?: UiTree;
  /** the activity toast's view */
  activityToast?: UiTree;
  /** the emote view and the local player's emotes (modes whose rules allow emotes) */
  emotes?: { tree: UiTree; choices: EmoteChoice[]; prefabs: Map<bigint, string> };
  /** a refused cast's failure code → its text key */
  failures: Map<number, string>;
  /** the guide's views for the battle's messages, and the messages */
  guide?: { pointer: UiTree; bubble: UiTree; seeker: UiTree; messages: Map<bigint, BattleMessageDef> };
}

/** The battle's visual effects: effect id → asset, asset → its sequence (null: none to play). */
export interface BattleVisuals {
  assets: Map<string, string>;
  sequences: Map<string, VisualSequence | null>;
  /** the units' death sequence asset */
  death: string;
  /** the effect objects the sequences spawn, by key (one that did not convert is left out: its actions show nothing) */
  objects?: Map<string, ArenaData>;
  /** the unit prefabs the sequences turn units into (battle/unit-forms.ts) */
  forms?: string[];
}

export interface BattleOptions {
  load?: (session: Session, bootstrap: BattleLib_Bootstrap, opponent?: Player, views?: BattleViews) => Promise<BattleLoad>;
  connect?: (ticket: BattleTicket, playerId: number) => BattleConnection;
  /** the game server's battle end, in place of the mode's own end call (its answer goes to the mode) */
  end?: (session: Session, won: boolean, stars: number, report: BattleReport | undefined, send: Sender) => Promise<unknown>;
  /** the result view with its images, for the battle's outcome (`delta`: what the end granted) */
  result?: (session: Session, won: boolean, data: Omit<ResultData, "rewards" | "again"> & { delta: InventoryDelta | undefined; campaign?: Ident }) => Promise<{ tree: UiTree; images: Scene["images"]; again?: Ident; againCost?: { itemId: number; count: number }; blockedText?: string }>;
  /** frame scheduler: calls back with the seconds since the last frame; returns a stop function */
  ticker?: (frame: (dt: number) => void) => () => void;
  timers?: Timers;
}

/** seconds before the hand shows once the player may cast */
const SHOW_HAND_DELAY_S = 0.25;
/** a visual's source id when it has none */
const NO_SOURCE = 65535;

interface BattleViewScene extends Scene {
  load: BattleLoad;
}


const bundleOf = (assetId: string) => assetId.split("/")[0]!;

/** every unit the battle may spawn (battleUnits: the squads', the ones abilities and spells add), by definition id */
function bootstrapUnits(b: BattleLib_Bootstrap): Map<bigint, BattleLib_Bootstrap_Unit> {
  const out = new Map<bigint, BattleLib_Bootstrap_Unit>();
  for (const u of battleUnits(b)) if (!out.has(u.definitionId)) out.set(u.definitionId, u);
  return out;
}

function bootstrapByUnique(b: BattleLib_Bootstrap): Map<number, BattleLib_Bootstrap_Unit> {
  const out = new Map<number, BattleLib_Bootstrap_Unit>();
  for (const p of b.players) for (const sq of p.squads) for (const u of sq.units) out.set(u.bootstrapUniqueId, u);
  return out;
}

const listenerAt = new THREE.Vector3();
const listenerForward = new THREE.Vector3();
const listenerUp = new THREE.Vector3();
const listenerTurn = new THREE.Quaternion();
/** placed sounds are heard from `camera`: where it stands, facing where it looks */
function hearFrom(camera: THREE.Camera): void {
  camera.getWorldPosition(listenerAt);
  camera.getWorldDirection(listenerForward);
  listenerUp.set(0, 1, 0).applyQuaternion(camera.getWorldQuaternion(listenerTurn));
  sound.hearFrom(listenerAt.toArray(), listenerForward.toArray(), listenerUp.toArray());
}

/** the killing blow's slow motion and the catch-up after the app was away, from the gamedata's constants */
async function battleTimeConstants(session: Session): Promise<{ slowMo: DeathSlowMo; catchUp: CatchUpConstants; gd: Gamedata }> {
  const gd = await session.gamedata("constants");
  const c = gd.single("constants");
  const n = (v: unknown, d: number) => (typeof v === "number" ? v : d);
  return {
    slowMo: { preS: n(c.deathSlowMoPreDurationS, 0), postS: n(c.deathSlowMoPostDurationS, 0), scale: n(c.deathSlowMoTimeScale, 1) },
    catchUp: { speed: n(c.battleCatchupSpeed, 1), durationS: n(c.battleCatchupDurationS, 0), timeoutS: n(c.battleCatchupTimeoutDurationS, 0) },
    gd,
  };
}

/** The battle's views, icons, arena and unit models from the session's assets. */
export async function loadBattle(session: Session, bootstrap: BattleLib_Bootstrap, opponent?: Player, views: BattleViews = {}): Promise<BattleLoad> {
  const assets = session.assets;
  const [health, turn, hand, auto, menu, flying, alert, tooltip, transition, players] = await Promise.all(
    [HEALTH_VIEW, TURN_VIEW, HAND_VIEW, AUTO_VIEW, MENU_VIEW, FLYING_VIEW, ALERT_VIEW, TOOLTIP_VIEW, TRANSITION_VIEW, ...(opponent ? [PVP_HUD_VIEW] : [])].map((v) => assets.prefab(v)),
  );
  const boss = views.bossHud ? await assets.prefab(BOSS_VIEW) : undefined;
  const unitPopup = await assets.prefab(UNIT_POPUP_VIEW);
  const choice = await assets.prefab(CHOICE_VIEW);
  const activityToast = await assets.prefab(ACTIVITY_TOAST_VIEW);
  let guide: BattleExtras["guide"];
  try {
    const [pointer, bubble, seeker, gdm] = await Promise.all([assets.prefab(POINTER_VIEW), assets.prefab(BUBBLE_VIEW), assets.prefab(SEEKER_VIEW), session.gamedata(...BATTLE_MESSAGE_TABLES)]);
    guide = { pointer, bubble, seeker, messages: battleMessageDefs(gdm) };
  } catch (e) {
    console.warn("battle guide messages:", e);
  }
  const hud = { health: health!, turn: turn!, hand: hand!, auto: auto!, menu: menu!, flying: flying! };
  const gd = await session.gamedata("inventoryItem", "battleAbilityCodes", "constants");
  const failures = failureKeys(gd.table("battleAbilityCodes"), gd.single("constants").abilityCodesRef);
  let buffs: BattleLoad["buffs"];
  try {
    const max = gd.single("constants").overheadIconMaxCount;
    buffs = { table: buffTable(await assets.viewData(HEALTH_VIEW, BUFF_TABLE_FIELD), hud.health), max: typeof max === "number" ? max : 0 };
  } catch (e) {
    console.warn("battle buff icons:", e);
  }
  let bound: UiTree | undefined;
  let avatars = new Map<string, ImageRef>();
  if (players && opponent) {
    const one = pvpHudPlayer(await session.player(), session.loc, gd);
    const two = pvpHudPlayer(opponent, session.loc, gd);
    avatars = await locateIcons(assets, [one.avatar, one.frame, two.avatar, two.frame].filter(Boolean));
    applyPvpHud(players, { one, two }, avatars);
    bound = players;
  }
  let emotes: BattleExtras["emotes"];
  if (views.emotes) {
    const items = gd.byId("inventoryItem");
    const rows = views.emotes.choices.map((id) => ({ id, row: items.get(Number(id)) }));
    const located = await locateIcons(assets, rows.flatMap((r) => (typeof r.row?.icon === "string" ? [r.row.icon] : [])));
    const prefabs = emotePrefabs(items, [...views.emotes.choices, ...views.emotes.played]);
    const choices = rows.map(({ id, row }) => ({ id, icon: typeof row?.icon === "string" ? located.get(row.icon) : undefined }));
    for (const [name, ref] of located) avatars.set(name, ref);
    emotes = { tree: await assets.prefab(EMOTE_VIEW), choices, prefabs };
  }
  const auraGd = await session.gamedata("aura", "raidConstants");
  const auras = auraRows(auraGd.table("aura"));
  let mutators: BattleExtras["mutators"];
  if (views.mutators) {
    const m = views.mutators;
    const raid = m.raidId !== undefined ? raidEffects(auraGd.table("raidConstants")[0], m.raidId) : null;
    const effects = m.expedition ? expeditionEffects(m.expedition.active, m.expedition.inactive, auras) : null;
    const [popup, expView] = await Promise.all([assets.prefab(IMPORTANT_EFFECTS_VIEW), effects ? assets.prefab(EXPEDITION_BATTLE_VIEW) : undefined]);
    mutators = { popup: popup!, raid, ...(expView && effects ? { expedition: { view: expView, effects } } : {}) };
  }
  const extras: BattleExtras = { alert: alert!, tooltip: tooltip!, transition: transition!, ...(bound ? { players: bound } : {}), ...(boss ? { boss } : {}), ...(emotes ? { emotes } : {}), unitPopup, choice, activityToast, failures, ...(guide ? { guide } : {}), auras, ...(mutators ? { mutators } : {}) };
  const units = bootstrapUnits(bootstrap);
  const iconNames = new Set<string>();
  for (const u of units.values()) {
    if (u.icon) iconNames.add(u.icon);
    for (const a of u.abilities) for (const icon of [a.icon, a.specialIconPath]) if (icon) iconNames.add(icon);
  }
  for (const p of bootstrap.players) for (const s of p.spells) if (s.ability?.icon) iconNames.add(s.ability.icon);
  for (const e of [...(mutators?.raid ?? []), ...(mutators?.expedition?.effects ?? [])]) if (e.icon) iconNames.add(e.icon);
  const icons = await locateIcons(assets, iconNames);
  for (const [name, ref] of avatars) icons.set(name, ref);
  const images = await sceneImages(assets, [...Object.values(hud), extras.alert, extras.tooltip, extras.transition, ...(extras.players ? [extras.players] : []), ...(extras.boss ? [extras.boss] : []), ...(extras.emotes ? [extras.emotes.tree] : []), ...(extras.unitPopup ? [extras.unitPopup] : []), ...(extras.choice ? [extras.choice] : []), ...(extras.activityToast ? [extras.activityToast] : []), ...(extras.guide ? [extras.guide.pointer, extras.guide.bubble, extras.guide.seeker] : []), ...(extras.mutators ? [extras.mutators.popup, ...(extras.mutators.expedition ? [extras.mutators.expedition.view] : [])] : [])]);
  for (const ref of icons.values()) {
    if (images.has(imageKey(ref))) continue;
    try {
      images.set(imageKey(ref), await assets.image(ref.bundle, ref.pathId));
    } catch (e) {
      console.warn(`icon ${ref.bundle}:${ref.pathId}:`, e);
    }
  }
  const envBundle = bootstrap.environment?.prefabs[0] ? bundleOf(bootstrap.environment.prefabs[0]) : "";
  let arena: ArenaData | null = null;
  let arenaFailed: string | undefined;
  if (envBundle) {
    try {
      arena = await assets.arena(envBundle);
    } catch (e) {
      arenaFailed = `${envBundle}: ${e instanceof Error ? e.message : String(e)}`;
      console.warn(`arena ${arenaFailed}`);
    }
  } else arenaFailed = "the battle names no arena";
  const post = arena?.post ? await postPrograms(assets) : null;
  const models = new Map<string, UnitData | null>();
  // every model a unit may show: its own and the alternative prefabs a spawn may name
  const modelIds = new Set<string>();
  for (const u of battleUnits(bootstrap)) for (const alt of [0, ...u.altPrefabs.map((a) => a.id)]) modelIds.add(battlePrefab(u, alt));
  for (const id of modelIds) {
    try {
      models.set(id, await assets.unit(id));
    } catch (e) {
      console.warn(`unit ${id}:`, e);
      models.set(id, null);
    }
  }
  let visuals: BattleVisuals | undefined;
  try {
    visuals = await loadVisuals(session, bootstrap);
    // the forms the visuals turn units into: their models
    for (const id of visuals.forms ?? []) {
      if (models.has(id)) continue;
      try {
        models.set(id, await assets.unit(id));
      } catch (e) {
        console.warn(`unit form ${id}:`, e);
        models.set(id, null);
      }
    }
  } catch (e) {
    console.warn("battle visuals:", e);
  }
  const colors = healthColors(gd.single("constants"));
  const world = await worldParts(assets);
  const victories = await victoryVisuals(session, modelIds);
  return { world, victories, hud, images, icons, arena, post, ...(arenaFailed ? { arenaFailed } : {}), units: models, ...(visuals ? { visuals } : {}), extras, ...(buffs ? { buffs } : {}), ...(colors ? { healthColors: colors } : {}) };
}

/** The victory sequences of the battle's unit models and the effect objects they spawn; one that does not load is left out. */
async function victoryVisuals(session: Session, modelIds: Iterable<string>): Promise<NonNullable<BattleLoad["victories"]>> {
  const sequences = new Map<string, VisualSequence>();
  const objects = new Map<string, ArenaData>();
  await Promise.all(
    [...modelIds].map(async (id) => {
      try {
        const seq = await session.assets.call("unitVisual", [id, "victory"]);
        if (!seq) return;
        sequences.set(id, seq);
        for (const key of seq.objects ?? []) if (!objects.has(key)) objects.set(key, await session.assets.effectObject(key));
      } catch (e) {
        console.warn(`unit victory ${id}:`, e);
      }
    }),
  );
  return { sequences, objects };
}

/** The world view's parts; one that does not load is left out (null). */
async function worldParts(assets: Session["assets"]): Promise<WorldParts> {
  const entries = await Promise.all(
    (Object.keys(WORLD_PARTS) as (keyof typeof WORLD_PARTS)[]).map(async (k) => {
      try {
        return [k, await assets.prefabPart(WORLD_VIEW.bundle, WORLD_VIEW.prefab, WORLD_PARTS[k])] as const;
      } catch (e) {
        console.warn("battle world view:", k, e);
        return [k, null] as const;
      }
    }),
  );
  return Object.fromEntries(entries) as WorldParts;
}

/**
 * The sequences of the effects the battle loads (battleEffectAssets: by id, from the bootstrap and the common effects)
 * and the death sequence; with the unit prefabs they turn units into, and the effects of those forms' bundles.
 */
async function loadVisuals(session: Session, bootstrap: BattleLib_Bootstrap): Promise<BattleVisuals> {
  const gd = await session.gamedata("abilityEffect", "constants");
  const assets = effectAssetsById(gd.table("abilityEffect"));
  const byBundle = new Map<string, string[]>();
  for (const asset of assets.values()) {
    const b = bundleOf(asset);
    byBundle.set(b, [...(byBundle.get(b) ?? []), asset]);
  }
  const constants = gd.single("constants");
  const unitVisuals = (constants.unitVisuals ?? {}) as { death?: string };
  const death = unitVisuals.death ?? "";
  const start = battleEffectAssets(bootstrap, (constants.commonAbilityEffects ?? []) as (number | bigint)[], assets);
  if (death) start.push(death);
  const bundles = new Set(start.map(bundleOf));
  const { sequences: got, forms } = await gatherVisuals(start, (b) => byBundle.get(b) ?? [], (wanted) => session.assets.call("visuals", [wanted]), bundles);
  const keys = [...new Set(Object.values(got).flatMap((v) => v?.objects ?? []))];
  const objects = new Map<string, ArenaData>();
  await Promise.all(
    keys.map(async (k) => {
      try {
        objects.set(k, await session.assets.effectObject(k));
      } catch (e) {
        console.warn("battle effect object:", k, e);
      }
    }),
  );
  return { assets, sequences: new Map(Object.entries(got)), death, objects, forms };
}

/**
 * A campaign battle's end: pve_battle_end; the answer carries the rewards and the node's progress, whose stars bound
 * the ones the victory view shows (victoryStars).
 */
export const CAMPAIGN_MODE: BattleMode<PveBattleEndResponse> = {
  end: (_session, won, stars, _report, send) => send.call("pve_battle_end", create(PveBattleEndRequestSchema, { win: won, starLevel: BigInt(stars) }), PveBattleEndResponseSchema),
  change: (r) => ({ ...(r.inventoryDelta ? { delta: r.inventoryDelta } : {}), ...(r.updatedProgress ? { campaignProgress: [r.updatedProgress] } : {}) }),
  delta: (r) => r?.inventoryDelta,
  shownStars: victoryStars,
  rules: { ...PVE_RULES, defaults: BATTLE_DEFAULTS.campaign },
};

/**
 * The campaign battle a result offers: after a win the next node's (when the player's units may enter it), after a
 * defeat the same one; with its entry cost.
 */
export function offeredBattle(gd: Gamedata, player: Player, played: Ident, won: boolean, now: number): (OfferedBattle & { ident: Ident; costItem: number; costCount: number }) | null {
  const ident = won ? nextCampaignBattle(gd, played) : played;
  if (!ident) return null;
  const row = battleRow(gd, ident);
  const restriction = Number(row.battleRestriction ?? 0);
  const blocked = !!restriction && !restrictionPasses(gd, player, restriction);
  const costId = Number(row.entryCostId ?? 0);
  const count = Number(row.entryCostCount ?? 0);
  const icon = String(gd.byId("inventoryItem").get(costId)?.icon ?? "");
  const attempts = attemptInfo(gd, player, ident, isVip(player, now), now)?.remaining ?? null;
  return { ident, cost: String(count), costItem: costId, costCount: count, icon, attempts, ...(blocked ? { blocked } : {}) };
}

/** the result view, and the campaign battle it offers (none: no campaign battle, or none to offer) */
async function resultForSession(session: Session, won: boolean, data: Omit<ResultData, "rewards" | "again"> & { delta: InventoryDelta | undefined; campaign?: Ident }) {
  const [tree, gd, player] = await Promise.all([
    session.assets.prefab(won ? VICTORY_VIEW : DEFEAT_VIEW),
    session.gamedata("inventoryItem", ...(data.campaign ? CAMPAIGN_TABLES : [])) as Promise<Gamedata>,
    session.player(),
  ]);
  const rewards = resultRewards(data.delta, gd);
  const offer = data.campaign ? offeredBattle(gd, player, data.campaign, won, serverNow()) : undefined;
  const icons = await locateIcons(session.assets, [...rewards.map((r) => r.icon), ...(offer ? [offer.icon] : [])]);
  applyResultBindings(tree, { ...data, rewards, ...(offer !== undefined ? { again: offer && { cost: offer.cost, icon: offer.icon, attempts: offer.attempts, ...(offer.blocked ? { blocked: true } : {}) } } : {}) }, session.loc, icons);
  return { tree, images: await sceneImages(session.assets, [tree]), ...(offer ? { again: offer.ident, againCost: { itemId: offer.costItem, count: offer.costCount } } : {}), ...(offer?.blocked ? { blockedText: session.loc.t("SQUAD_SELECT_CAMAIGNS_BATTLE_RESTRICTION_FAIL") } : {}) };
}

/**
 * the standard victory / defeat view as a battle result: CONTINUE leaves; DAILY QUESTS, the collection and the
 * campaign battle offered (`again`) leave and open their screen
 */
function standardResult(tree: UiTree, images: Scene["images"], won: boolean, again?: Ident, blockedText?: string, againCost?: { itemId: number; count: number }): BattleResultView {
  const cont = () => tree.root.find(won ? VICTORY.continue : DEFEAT.continue);
  return {
    trees: [tree],
    images,
    world: resultWorld(won, tree),
    continueNode: cont,
    againNode: () => {
      const b = tree.root.find(won ? VICTORY.next : DEFEAT.replay);
      return again && b.active ? b : null;
    },
    tap: (on) => {
      const action = resultAction(tree, won, on);
      if (action === "continue") return "leave";
      if (action === "quests") return { open: (n: Nav) => questsScreen(n) };
      if (action === "collection") return { open: (n: Nav) => rosterScreen(n) };
      // the battle again: its entry energy short, the energy's refresh popup over the result (the cost is checked first)
      if (action === "again" && again)
        return {
          run: (ctx) =>
            void (againCost ? ctx.energyShort(againCost) : Promise.resolve(false))
              .then((short) => {
                if (short) return;
                ctx.leave();
                ctx.nav.push(keepingContent((n: Nav) => squadSelectScreen(n, again)));
              })
              .catch((e: unknown) => ctx.nav.log(e)),
        };
      if (blockedText && againTappedOff(tree, won, on)) return { refuse: blockedText };
      return undefined;
    },
    texts: () => resultTexts(tree, won),
  };
}

function rectOf(laid: readonly LaidOut[][], node: UiNode, ratio: number): TapRect | undefined {
  for (const tree of laid)
    for (const l of tree)
      if (l.node === node) return { x: l.rect.x / ratio, y: l.rect.y / ratio, w: l.rect.w / ratio, h: l.rect.h / ratio };
  return undefined;
}

/** The player's units at the battle's end by their bootstrap's persistent ids (units without one left out), and whether it was forfeited. */
export function battleReport(bootstrap: BattleLib_Bootstrap, state: BattleState): BattleReport {
  const persistent = new Map(bootstrap.players.flatMap((p) => p.squads.flatMap((sq) => sq.units.map((u) => [u.bootstrapUniqueId, u.persistentId] as const))));
  const units = [...state.units.values()].flatMap((u) => {
    const id = u.team === state.team ? persistent.get(u.bootstrapId) : undefined;
    return id ? [{ persistentId: BigInt(id), alive: u.alive, health: u.alive ? u.healthPercent : 0 }] : [];
  });
  return { units, quit: state.ended?.reason === BattleLib_UpdateResult_BattleEnded_Reason_ac53.FORFEIT };
}

/** The rules a battle screen plays `start` by: its mode's, never paused against another player. */
function startRules(start: BattleStart, bootstrap: Pick<BattleLib_Bootstrap, "players"> = fromBinary(BattleLib_BootstrapSchema, start.response.bootstrapBytes)): BattleRules {
  return battleScreenRules((start.mode ?? CAMPAIGN_MODE).rules, bootstrap, start.response.opponent);
}

/** A battle the content update does not run on the way into: one against another player (its rules forbid pausing). */
export const battleKeepsContent = (start: BattleStart): boolean => !startRules(start).allowPause;

export function battleScreen(nav: Nav, start: BattleStart, options: BattleOptions = {}): Screen {
  const session = nav.session;
  const bootstrap = fromBinary(BattleLib_BootstrapSchema, start.response.bootstrapBytes);
  const playerId = Number(start.response.playerId);
  const load = options.load ?? loadBattle;
  const connect = options.connect ?? ((ticket, id) => BattleSocket.connect(ticket, id));
  const mode: BattleMode = start.mode ?? CAMPAIGN_MODE;
  const end = options.end ?? ((s: Session, won: boolean, stars: number, report: BattleReport | undefined, send: Sender) => mode.end(s, won, stars, report, send));
  const resultView = options.result ?? resultForSession;
  const ticker = options.ticker ?? rafTicker;
  const timers: Timers = options.timers ?? { setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms), clearTimeout: (id) => globalThis.clearTimeout(id as number) };
  const opponent = start.response.opponent;
  // the other player's battle goes on whatever this screen shows: never paused against another player
  const rules = startRules(start, bootstrap);
  /** FORFEIT is offered: the mode allows it and the player has its retreat feature (known once loaded) */
  let quitOk = false;

  const view = new ViewCanvas<BattleViewScene>("battle", "battle", true);
  const world = document.createElement("canvas");
  world.className = "world";
  world.setAttribute("aria-label", "battle world");
  view.underlay(world);

  const byUnique = bootstrapByUnique(bootstrap);
  const byDefinition = bootstrapUnits(bootstrap);
  const encounters = bootstrap.environment?.map?.encounters.length ?? 1;
  let state: BattleState = createBattleState({ playerId, bootstrap });
  const playback = new Playback();
  let scene3d: BattleScene | null = null;
  /** the world view's 3D pieces in the scene (target reticle, spawn point markers, pings) */
  let worldView: BattleWorld | null = null;
  /** the units the end's victory celebrated (null: the end played no victory) */
  let victoryPlayed: number[] | null = null;
  /** the units' victory sequences by model asset id */
  let victorySequences = new Map<string, VisualSequence>();
  /** the encounter whose spawn points the markers stand on */
  let worldEncounter: number | null | undefined;
  /** plays the battle's cinematics into the scene's camera (once the scene is up) */
  let cinematics: BattleCinematics | null = null;
  /** the health bars a cinematic hides */
  const cinematicBars = new CinematicBars(() => hiddenBars.clear());
  /** the spell charge and the hand's turn / busy / auto state the spell tray last saw */
  let trayCharge: number | null = null;
  let trayHandKey = "";
  /** the HUD's openings, and the HUD going while a cinematic plays (made once the HUD loads) */
  let hudOpening: HudOpening | null = null;
  // a cinematic starting takes the HUD away (the bars, the views, the flying texts); the cinematics ending bring it
  // back unless another follows or it was the battle's end (the flying texts come back after any but the end's)
  const cinematicStarted = () => {
    cinematicBars.started();
    hudOpening?.show(false);
    flying?.setEnabled(false);
  };
  const cinematicEnded = (more: boolean, battleEnd: boolean) => {
    cinematicBars.ended(more, battleEnd);
    hudOpening?.show(!cinematicBars.hidden);
    flying?.setEnabled(!battleEnd);
  };
  /** the battle's end cinematic is over (or there is none): the result may come */
  let endCinematicDone = true;
  let hud: BattleHud | null = null;
  let socket: BattleConnection | null = null;
  let stopTicker: (() => void) | null = null;
  let disposed = false;
  let phase: BattleExposed["phase"] = "loading";
  let auto = false;
  /** the auto state the battle server last got: it drops player messages until the battle runs (rc:3), so a change
   *  made before then, or while reconnecting, goes out on the next rc:3 */
  let autoSent = false;
  let serverReady = false;
  const sendAuto = () => {
    if (serverReady && auto !== autoSent && socket?.send(autoBattleMessage(auto))) autoSent = auto;
  };
  /** the speed (an index into BATTLE_SPEEDS) */
  let speedIndex = 0;
  let menu = false;
  const battleAudio = new BattleAudio(sound);
  /** the battle's requests on the game's time scale (its speed, the menu's stop, a guide's pause, the killing blow) */
  let battleTime: BattleTime | null = null;
  /** the catch-up after the page was hidden (the battle server plays on meanwhile) */
  let awayCatchUp: BattleCatchUp | null = null;
  /** the gamedata's constants (the turn order's gear tier colours) once loaded */
  let constantsGd: Gamedata | null = null;
  const onVisibility = () => {
    const now = motionClock.now();
    if (document.visibilityState === "hidden") awayCatchUp?.away(now);
    else if (awayCatchUp?.back(now) === "recover") socket?.recover?.();
  };
  document.addEventListener("visibilitychange", onVisibility);
  const prefs = readPrefs();
  let settings: MenuSettings = { music: prefs.music, sfx: prefs.sfx, damageNumbers: prefs.damageNumbers, abilityCameras: prefs.abilityCameras };
  // FORFEIT asks first, in the game's dialog: its action and its cancel swapped (YES FORFEIT where the cancel button
  // stands, DON'T FORFEIT on the action button), as the battle's quit dialog is set up
  const forfeitDialog = new ConfirmDialog(session.assets, session.loc, {
    get scene() {
      return view.scene;
    },
    invalidate: () => view.invalidate(),
    hitsIn: (i, x, y) => view.hitsIn(i, x, y),
  });
  let alert: BattleAlert | null = null;
  /** the activity toast (the battle's progress on the player's activities) */
  let activityToast: ActivityToast | null = null;
  /** the contests' standings, fetched once a contest activity reports */
  let contests: Promise<GetCurrentLeaderboardChallengesResponse> | undefined;
  /** where the last tap landed (canvas pixels): a refused cast's alert shows there */
  let lastTapAt: At = { x: 0, y: 0 };
  /** the card a press holds (its index in the hand, -1 the spell) */
  const cardPress = new CardPress<number>();
  /** a press on the battlefield (its point): held, it opens the unit detail popup of the unit there */
  const fieldPress = new CardPress<{ x: number; y: number }>(UNIT_HOLD_S);
  let unitPopup: UnitPopup | null = null;
  const popupOpen = () => unitPopup !== null && unitPopup.unit !== null;
  let choicePopup: ChoicePopup | null = null;
  /** the battle's guide messages (the tutorial's) and the guide's flame */
  let guide: BattleGuide | null = null;
  let seeker: Seeker | null = null;
  /** a control of the battle's views a guide message points at: by the view's field, else by the view's own ids */
  const guideControl = (viewName: string, id: string): UiNode | undefined => {
    if (!hud) return undefined;
    const t = hud.trees;
    const tree = { BattlePlayerHandView: t.hand, BattleHealthBarsView: t.health, BattleAutoBattleView: t.auto, BattleTurnOrderView: t.turn }[viewName];
    if (!tree || !id) return undefined;
    const field = pointAtNode(tree, id);
    if (field) return field;
    const [kind, a, b] = id.split(":");
    const n = Number(a);
    if (tree === t.hand && kind === "*ability" && /^\d+$/.test(a ?? "")) return t.hand.root.find(HAND.cards).children[n];
    if (tree === t.hand && kind === "*spell" && a === "0" && state.spells.length) return t.hand.root.find(`${HAND.spell}/AbilityCardWidget`);
    if (tree === t.auto && id === "*auto_toggle") return t.auto.root.find(AUTO.toggle);
    if (tree === t.auto && id === "*speed_toggle") return t.auto.root.find(AUTO.speed);
    // the turn order's collapse button (the web never collapses the list)
    if (tree === t.turn && id === "*turn_order_button") return pointAtNode(t.turn, "CollapseButton");
    if (tree === t.health && kind === "*health_bar" && b === undefined && /^\d+$/.test(a ?? "")) return hud.barOf(n);
    if (tree === t.health && kind === "*effect_icon" && /^\d+$/.test(a ?? "") && /^\d+$/.test(b ?? "")) {
      const u = state.units.get(Number(b));
      const bar = hud.barOf(Number(b));
      const buffs = view.scene?.load.buffs;
      if (!u || !bar || !buffs) return undefined;
      const i = overheadBuffs(u.effects, buffs.table, buffs.max).shown.findIndex((e) => e.iconType === n);
      return i >= 0 ? bar.find(BUFF_CONTAINER).children[i] : undefined;
    }
    return undefined;
  };
  /** a battle choice offered: accepted at once on auto battle, else asked (its image located and loaded first) */
  const offerChoice = (offer: ChoiceOffer) => {
    if (auto || !choicePopup) {
      socket?.send(choiceDecided(offer.id, true));
      return;
    }
    const popup = choicePopup;
    void (async () => {
      const at = offer.image ? (await locateIcons(session.assets, [offer.image])).get(offer.image) : undefined;
      const images = view.scene?.load.images;
      if (at && images && !images.has(imageKey(at))) images.set(imageKey(at), await session.assets.image(at.bundle, at.pathId));
      popup.show(offer, at);
    })().catch((e: unknown) => {
      console.warn("battle choice:", e);
      popup.show(offer, undefined);
    });
  };
  /** a press at canvas pixel (x, y) reaches the battlefield (battle-hud.ts onBattlefield) */
  const onField = (x: number, y: number): boolean => !!hud && onBattlefield(view.scene?.trees ?? [], view.laid, hud.trees.hand, x, y);
  /** a press on one of the HUD's buttons (auto, speed, menu, the emote keyboard) is not on the battlefield */
  const onHudControl = (on: readonly UiNode[]): boolean => {
    const a = hud?.trees.auto.root;
    if (a && [AUTO.toggle, AUTO.speed, AUTO.menu].some((p) => on.includes(a.find(p)))) return true;
    const e = emoteBoard?.tree.root;
    return !!e && (on.includes(e.find(EMOTE.toggle)) || (emoteBoard!.open && on.includes(e.find(EMOTE.keyboard))));
  };
  /** the press that just ended showed a tooltip: its tap does nothing */
  let swallowTap = false;
  // its views' tweens run on the app's motion clock
  const wipe = new Wipe(motion);
  /** the VS view of a battle against another player: shown while the battle loads, it goes as the battle starts */
  let vs: VsTransition | null = null;
  let stopVsTicker: (() => void) | null = null;
  /** the battle's own scene is there (before, the view shows the VS view alone) */
  let loaded = false;
  /** the result view, waiting for the wipe to cover the battle */
  let pendingResult: { view: BattleResultView; won: boolean } | null = null;
  let reconnecting = false;
  let noticeText = "";
  let flying: FlyingTexts | null = null;
  /** the units whose health bar a sequence hid */
  const hiddenBars = new Set<number>();
  /** an ability camera is playing: every health bar is hidden */
  let abilityCamera = false;
  /** the result waiting for the exit delay to pass: real seconds left */
  let resultIn: { view: BattleResultView; won: boolean; left: number } | null = null;
  /** seconds the player has been allowed to cast (the hand shows after a short delay) */
  let handFor = 0;
  let result: { view: BattleResultView; won: boolean } | null = null;
  /** the result's victory fireworks */
  const fireworks = new Fireworks((bundle) => playViewSound(session.assets, bundle, FIREWORK_FIELD));
  let arenaName = "";
  /** the battle socket failed or was lost: a tap leaves, whatever else is under way */
  let leaveOnTap = false;
  const endCancel = { cancelled: false };
  const targeting = new Targeting((m: PlayerMessage) => {
    if (m.casts?.length) awayCatchUp?.cast(); // the player's cast ends the catch-up
    return socket?.send(m) ?? false;
  });
  /** what the last tap did (tests) */
  let lastTap = "";
  const ratio = () => renderRatio(window.devicePixelRatio); // canvas pixels per CSS pixel, as the view canvas draws

  const notice = (text: string) => {
    noticeText = text;
    view.notice(text);
  };

  /** a battle unit's unit prefab */
  const prefabFor = (definitionId: bigint, bootstrapId: number, altPrefabId: number) => {
    const u = byUnique.get(bootstrapId) ?? byDefinition.get(definitionId);
    return u ? battlePrefab(u, altPrefabId) : "";
  };
  /** the model of a unit prefab the battle loaded (a placeholder naming `what` when it has none) */
  const modelOf = (id: string, what: string) => {
    const data = view.scene?.load.units.get(id);
    return data ? buildUnit(data, env) : placeholderUnit(`${id || what}: no model`);
  };
  let env = new UnityEnv();

  /** the important mutators the mode shows: a raid's, or an expedition battle's start auras */
  const mutatorViews: Pick<BattleViews, "mutators"> = mode.raid
    ? { mutators: { raidId: mode.raid.raidId } }
    : mode.expedition
      ? { mutators: { expedition: { active: start.response.activeAuras ?? [], inactive: start.response.inactiveAuras ?? [] } } }
      : {};
  /** the gamedata's auras and the late icon loader (once the battle loaded) */
  let auraTable = new Map<number, AuraRow>();
  let lateIcons: LateIcons | null = null;
  const look: HudLook = {
    barAt: (id) => (scene3d ? scene3d.barAt(id, view.canvas.width, view.canvas.height) : null),
    portrait: (id) => {
      const u = state.units.get(id);
      return (u && (byUnique.get(u.bootstrapId) ?? byDefinition.get(u.definitionId))?.icon) || "";
    },
    level: (id) => {
      const u = state.units.get(id);
      return (u && (byUnique.get(u.bootstrapId) ?? byDefinition.get(u.definitionId))?.level) || 0;
    },
    details: (id) => {
      const u = state.units.get(id);
      const b = u && (byUnique.get(u.bootstrapId) ?? byDefinition.get(u.definitionId));
      return { gearTier: b?.gearTier ?? 0, stars: b?.rarity ?? 0 };
    },
    gearTierColor: (tier) => (constantsGd ? gearTierColor(constantsGd, tier) : null),
    abilityIcon: (card: Card) => abilityOf(state, card)?.icon ?? "",
    specialIcon: (card: Card) => abilityOf(state, card)?.specialIconPath ?? "",
    encounters,
    noBar: (id) => abilityCamera || cinematicBars.hidden || bossRoster.has(id) || hiddenBars.has(id),
    auraIcon: (a) => lateIcons?.want(auraTable.get(Number(a.auraId))?.assetId ?? "") ?? "",
    // an expedition battle's view shows its active auras: the hand leaves them out
    hiddenAuras: new Set(mode.expedition ? (start.response.activeAuras ?? []) : []),
  };
  /** the important mutators' strips (the boss HUD's for a raid, the expedition battle view's) and their popup */
  let raidLit: RaidEffectsLit | null = null;
  let bossStrip: MutatorStrip | null = null;
  let expeditionStrip: { strip: MutatorStrip; effects: ImportantEffect[] } | null = null;
  let effectsPopup: ImportantEffectsPopup | null = null;
  /** the effects the strip shows now */
  const stripEffects = (): ImportantEffect[] | null => (raidLit ? raidLit.update(state.units.values()) : (expeditionStrip?.effects ?? null));
  /** the aura a press holds (its place in the state's auras): its tooltip shows while the press lasts */
  let auraHeld: number | null = null;
  /** the running battle choice a press holds (its place in the state's choices): its tooltip shows while the press lasts */
  let choiceHeld: number | null = null;
  /** the HUD data of the last frame (the aura widgets' places) */
  let lastHud: ReturnType<typeof hudData> | null = null;
  const bossRoster = new BossRoster();
  const bootstrapOf = (u: { bootstrapId: number; definitionId: bigint }) => byUnique.get(u.bootstrapId) ?? byDefinition.get(u.definitionId);
  /** a unit no tap or hold lands on: its bootstrap says it cannot be targeted */
  const untouchable = (id: number) => {
    const u = state.units.get(id);
    return !!(u && bootstrapOf(u)?.notTargetable);
  };
  let bossHud: BossHud | null = null;
  let emoteBoard: EmoteBoard | null = null;
  /** the account the emote mute is kept for (known once the battle loads) */
  let account = "";
  let turnTimer: TurnTimer | null = null;
  let fuseView: FuseView | null = null;
  // a fuse's laid width changes only with the canvas: found once per canvas size (the frame does not scan the layouts)
  const fuseWidths = new Map<UiNode, { canvas: number; w: number }>();
  const fuseWidth = (n: UiNode) => {
    const kept = fuseWidths.get(n);
    if (kept && kept.canvas === view.canvas.width) return kept.w;
    for (const tree of view.laid)
      for (const l of tree)
        if (l.node === n) {
          fuseWidths.set(n, { canvas: view.canvas.width, w: l.rect.w });
          return l.rect.w;
        }
    return undefined;
  };
  const emoteClips = new Map<bigint, Promise<EmoteClip | null>>();
  /** a player's emote: its clip and frames loaded (once), then played */
  const playEmote = (player: number, emote: bigint) => {
    const prefab = view.scene?.load.extras?.emotes?.prefabs.get(emote);
    if (!emoteBoard || !prefab || !emoteBoard.arrive(player, emote)) return;
    let clip = emoteClips.get(emote);
    if (!clip) {
      clip = (async () => {
        const c = await loadEmoteClip(session.assets, prefab);
        const images = view.scene?.load.images;
        if (images)
          await Promise.all(c.frames.map(async (f) => {
            if (!images.has(imageKey(f))) images.set(imageKey(f), await session.assets.image(f.bundle, f.pathId));
          }));
        return c;
      })().catch((e: unknown) => {
        console.warn(`emote ${prefab}:`, e);
        return null;
      });
      emoteClips.set(emote, clip);
    }
    void clip.then((c) => {
      if (c) emoteBoard?.play(player, c);
    });
  };

  /** PvP-style modes draw the local player on team 0's side: every battle x negated when it plays another team */
  const reversed = !!mode.reversedPositions && state.team !== 0;
  /** where a battle position stands in the scene, at the current encounter's height */
  const at = (x: number, y: number, height?: number) =>
    new THREE.Vector3(...scenePosition(x, y, height === undefined || height < 0 ? encounterVerticality(bootstrap, state.encounter.current) : height, reversed));
  const spawnOf = (u: { team: number; spawnIndex: number }) => {
    const p = spawnPoint(bootstrap, state.encounter.current, u.team, u.spawnIndex);
    return p ? new THREE.Vector3(...scenePosition(p.x, p.y, 0, reversed)) : null;
  };
  const visualsNamed: BattleExposed["visuals"] = { played: [], unloaded: [] };
  const sequenceOf = (visualId: bigint): VisualSequence | null => {
    const v = view.scene?.load.visuals;
    const asset = v?.assets.get(String(visualId)) ?? String(visualId);
    const seq = v?.sequences.get(asset) || null;
    const list = seq ? visualsNamed.played : visualsNamed.unloaded;
    list.push(asset);
    if (list.length > 100) list.shift();
    return seq;
  };

  const addUnit = (u: BattleUnitState) => {
    const prefab = prefabFor(u.definitionId, u.bootstrapId, u.altPrefabId);
    scene3d?.addUnit(u.id, u.team, modelOf(prefab, `unit ${u.definitionId}`), at(u.x, u.y), spawnOf(u), bootstrapOf(u)?.unitType ?? 0, prefab);
  };

  const spawnAll = () => {
    if (!scene3d) return;
    scene3d.removeAll();
    for (const u of state.units.values()) {
      if (!u.alive) continue;
      addUnit(u);
      scene3d.setVisible(u.id, u.visible);
    }
  };

  const play = (e: BattleEvent) => {
    const s3 = scene3d;
    if (!s3) return;
    switch (e.kind) {
      case "reset":
        spawnAll();
        if (state.units.size) titleReady(session);
        flying?.clear();
        // a catch-up of a battle already under way: the wipe that covered the loading goes
        if (state.encounter.started.length) {
          wipe.loading = false;
          wipe.hide();
          vs?.battleStarts();
        }
        break;
      case "spawn": {
        const u = state.units.get(e.unit);
        if (u) addUnit(u);
        titleReady(session); // a unit on the field: the title (if it shows) may open
        break;
      }
      case "moved": {
        const u = state.units.get(e.unit);
        if (u) s3.setPosition(u.id, at(u.x, u.y));
        break;
      }
      case "turn":
        s3.teleportAll();
        s3.setFocus(e.unit);
        turnTimer?.start(e.expires, state.units.get(e.unit)?.player === playerId);
        break;
      case "visualOnUnit": {
        const seq = sequenceOf(e.visualId);
        if (seq) s3.playVisual(seq, { caster: e.caster, target: e.target, duration: e.expires - e.clock, source: e.sourceId });
        break;
      }
      case "visualOnWorld": {
        const seq = sequenceOf(e.visualId);
        if (seq) s3.playVisual(seq, { caster: e.caster, targetPos: at(e.x, e.y, e.verticality), duration: e.expires - e.clock, source: e.sourceId });
        break;
      }
      case "visualAtPosition": {
        const seq = sequenceOf(e.visualId);
        if (seq) s3.playVisual(seq, { originPos: at(e.from.x, e.from.y, e.from.verticality), targetPos: at(e.to.x, e.to.y, e.to.verticality), duration: e.expires - e.clock, source: e.sourceId });
        break;
      }
      case "visualInterrupted":
        if (e.sourceId !== NO_SOURCE) s3.interrupt(e.sourceId);
        break;
      case "damage":
        s3.hit(e.unit, e.amount);
        // a critical hit shakes the camera (low)
        s3.cameraRig.shake.damage(e.crit);
        flying?.damage(e.unit, s3.barWorld(e.unit), e.amount, e.crit, e.strength, settings.damageNumbers);
        break;
      case "heal":
        // a heal flies as a negative amount does
        flying?.damage(e.unit, s3.barWorld(e.unit), -e.amount, false, 0, settings.damageNumbers);
        break;
      case "encounterStarted":
        // the first encounter's intro: the wipe (or the VS view) that covered the loading goes
        wipe.loading = false;
        wipe.hide();
        vs?.battleStarts();
        break;
      case "emote":
        playEmote(e.player, e.emote);
        break;
      case "choice":
        offerChoice(e);
        break;
      case "ended":
        turnTimer?.stop();
        // a win (or, in a mode that plays it on a loss too, any end): the battle's end cinematic plays (the result waits
        // for it), unless the battle skips it or has none; without one the victory cameras take over and the winning
        // side's living units celebrate
        if (state.ended && (state.ended.won || rules.defaults.victoryOnDefeat)) {
          victoryPlayed = [];
          const end = bootstrap.exitCinematicOverride ? cinematicRef(bootstrap.exitCinematicOverride) : null;
          if (end && !state.skipExitCinematic && cinematics) {
            endCinematicDone = false;
            cinematicStarted();
            void cinematics.play(end, true).finally(() => {
              endCinematicDone = true;
              cinematicEnded(false, true);
            });
          } else {
            s3.cameraRig.victory();
            // the deaths still playing end: those units leave the victory cameras' group, which frames the living
            s3.finishDeaths();
            for (const u of state.units.values()) {
              if (u.team !== state.ended.winningTeam || !u.alive) continue;
              const b = bootstrapOf(u);
              const seq = b ? victorySequences.get(battlePrefab(b, u.altPrefabId)) : undefined;
              if (!seq) continue;
              s3.playOnUnit(u.id, seq);
              victoryPlayed.push(u.id);
            }
          }
        }
        break;
      case "activity": {
        const { activity, value } = e;
        void session
          .player()
          .then(async (p) => {
            const a = p.activities.find((x) => x.definitionId === activity);
            const contest = a?.relatedLeaderboardChallengeId ?? 0n;
            // an activity tied to a contest: its high score against the player's standing (without one: its progress)
            const points = contest ? contestPoints(await (contests ??= read(session, "get_current_leaderboard_challenges", create(GetCurrentLeaderboardChallengesRequestSchema, {}), GetCurrentLeaderboardChallengesResponseSchema, NO_SCRIM)), contest) : null;
            if (a && points !== null) activityToast?.highScore(a, value, points, session.loc);
            else activityToast?.update(activity, value, p.activities, session.loc);
          })
          .catch((err: unknown) => nav.log(err));
        break;
      }
      case "handDealt":
        // the hand plays its ready sound when a card it is dealt can be cast
        if (e.abilityReady) playViewSound(session.assets, HAND_VIEW, "ActivatedAbilityReadyAudio");
        break;
      case "castRefused": {
        const text = alertText({ refused: e.code }, session.loc, view.scene?.load.extras?.failures ?? new Map());
        if (text) alert?.show(text, lastTapAt);
        break;
      }
      case "death": {
        const v = view.scene?.load.visuals;
        const seq = v ? (v.sequences.get(v.death) ?? null) : null;
        s3.die(e.unit, seq, seq ? sequenceLength(seq) : 0);
        break;
      }
      default:
        break;
    }
  };

  const apply = (results: BattleLib_UpdateResult[], isCatchUp: boolean) => {
    const aliveBefore = guide ? [...state.units.values()].filter((u) => u.alive).map((u) => u.id) : [];
    state = isCatchUp ? catchUp(state, results) : reduceAll(state, results);
    cinematicCues.passed(results, isCatchUp);
    const [events, rest] = takeEvents(state);
    state = rest;
    for (const e of events) play(e);
    // visibility, health and auto-attack targets follow the state
    if (scene3d) for (const u of state.units.values()) {
      if (!scene3d.has(u.id)) continue;
      scene3d.setVisible(u.id, u.visible);
      scene3d.setHealth(u.id, u.healthPercent);
      scene3d.setAutoTarget(u.id, u.autoTarget);
    }
    targeting.refresh(state);
    if (targeting.selected && !Targeting.handUsable(state, auto)) targeting.reset();
    if (guide) {
      for (const id of aliveBefore) if (!state.units.get(id)?.alive) guide.unitGone(id);
      if (!isCatchUp) guide.receive(results.flatMap((r) => r.messages));
    }
    const ownSpawns = () => spawnPoints(bootstrap, state.encounter.current).filter((p) => p.team === state.team).map((p) => new THREE.Vector3(...scenePosition(p.x, p.y, 0, reversed)));
    scene3d?.setOpenSpawnPoints(targeting.pickingSpawn ? ownSpawns() : []);
    if (worldView && scene3d) {
      // the markers stand on the encounter's spawn points; a unit standing on one takes it
      if (worldEncounter !== state.encounter.current) {
        worldEncounter = state.encounter.current;
        worldView.setSpawnPoints(state.team, ownSpawns());
      }
      const taken = new Set<number>();
      for (const u of state.units.values()) if (u.team === state.team && scene3d.has(u.id)) taken.add(u.spawnIndex);
      const count = ownSpawns().length;
      for (let i = 0; i < count; i++) worldView.setOccupied(state.team, i, taken.has(i));
      worldView.showSpawnPoints(targeting.pickingSpawn);
    }
  };

  /** a boss cinematic's focus unit (its fields: focus type, definition id priority list): the battle unit */
  const cinematicFocus = (f: Record<string, unknown>) =>
    battleFocus(state.units.values(), bootstrapOf, Number(f._focusType ?? 0), ((f._focusUnitDefIdPriorityList ?? []) as unknown[]).map(String), { team: state.team, player: playerId });
  /** the battle's cinematics start when the battle reaches the results asking for them */
  const cinematicCues = new CinematicCues();

  /** the boss intro sequences of the unit models (by asset id), with the effect objects they spawn made ready */
  const bossIntros = new Map<string, Promise<VisualSequence | null>>();
  const bossIntroOf = (unitId: number): Promise<VisualSequence | null> => {
    const u = state.units.get(unitId);
    const b = u && (byUnique.get(u.bootstrapId) ?? byDefinition.get(u.definitionId));
    const id = b ? battlePrefab(b, u.altPrefabId) : "";
    if (!id) return Promise.resolve(null);
    let got = bossIntros.get(id);
    if (!got) {
      got = (async () => {
        try {
          const seq = await session.assets.call("unitVisual", [id, "bossIntro"]);
          for (const key of seq?.objects ?? []) scene3d?.effects.add(key, await session.assets.effectObject(key));
          return seq;
        } catch (e) {
          console.warn(`boss intro ${id}:`, e);
          return null;
        }
      })();
      bossIntros.set(id, got);
    }
    return got;
  };

  /**
   * A cinematic's title and subtitle: an intro's its text keys localized; a boss cinematic's its focus unit's name and
   * subtitle (the unit the cinematic is about, see battleFocus; protecting a computer ally, that ally's name in the
   * protect title).
   */
  const cinematicTitles = (script: string, f: Record<string, unknown>, focusId: number | null): [string, string] | null => {
    const loc = (k: unknown) => (typeof k === "string" && k ? session.loc.t(k) : "");
    if (script === "BattleIntroCinematic") return [loc(f._titleLocKey), loc(f._subtitleLocKey)];
    if (script !== "BattleCinematic" || focusId === null) return null;
    const focus = state.units.get(focusId);
    const b = focus && bootstrapOf(focus);
    if (!b) return null;
    if (Number(f._focusType ?? 0) === FocusType.CpuAlly) return [session.loc.t("PROTECT_GAME_MODE_INTRO_TITLE").replace("{0}", loc(b.nameKey)), loc("PROTECT_GAME_MODE_INTRO_SUBTITLE")];
    return [loc(b.nameKey), loc(b.subtitleKey)];
  };

  const finish = async () => {
    const ended = state.ended!;
    const stars = ended.won ? (ended.stars.get(state.team) ?? 0) : 0;
    phase = "ending";
    let response: unknown = null;
    try {
      // once: the battle's end goes out (and is retried) under the battle's request key
      const report = battleReport(bootstrap, state);
      const got = await sendOnce(session, `battle end ${start.ticket.battleId}`, NO_SCRIM, (send) => endBattle(() => end(session, ended.won, stars, report, send), timers, endCancel));
      if (got === "busy") return;
      response = got;
      await session.applyPlayer(mode.change(got, ended.won, stars));
    } catch (e) {
      if (e instanceof EndCancelled) return; // the screen left: nothing to show
      nav.log(e);
      notice(`The result was not confirmed: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (disposed) return;
    try {
      const shown = ended.won ? mode.shownStars(stars, response) : 0;
      let r: BattleResultView | null = null;
      if (mode.result && !options.result) r = await mode.result(session, { won: ended.won, draw: !ended.won && !ended.stars.has(ended.winningTeam), stars: shown, reason: ended.reason, response });
      if (!r) {
        const delta = mode.delta(response);
        const std = await resultView(session, ended.won, { won: ended.won, stars: shown, reason: ended.reason, delta, ...(start.campaign ? { campaign: start.campaign } : {}) });
        r = standardResult(std.tree, std.images, ended.won, std.again, std.blockedText, std.againCost);
        // a trophy among the rewards is celebrated first: the result comes once its popup closed
        if (!options.result) await celebrateTrophies(nav, await session.gamedata("inventoryItem"), delta, "first");
      }
      if (disposed) {
        for (const img of r.images.values()) img.close();
        return;
      }
      for (const [k, v] of r.images) view.scene!.images.set(k, v);
      resultIn = { view: r, won: ended.won, left: BATTLE_EXIT_DELAY_S };
    } catch (e) {
      nav.log(e);
      notice(`Could not show the result: ${e instanceof Error ? e.message : String(e)} (tap to leave)`);
      phase = "failed";
    }
  };

  /** canvas pixels per canvas unit of the overlay views (from the last layout; 1 before the first) */
  const unitScale = (): number => {
    const overlay = hud?.trees.auto.root.find("Overlay Canvas");
    const p = overlay && placeFrom(view.laid)(overlay, { x: 0, y: 0 });
    const q = overlay && placeFrom(view.laid)(overlay, { x: 100, y: 0 });
    return p && q && q.x !== p.x ? 100 / (q.x - p.x) : 1;
  };

  /** the held card (the hand's index, -1 the spell) */
  const heldCard = (k: number | null): Card | undefined => (k === null ? undefined : k >= 0 ? state.hand[k] : state.spells[0]);

  /** the card node the press holds while its tooltip shows */
  const heldNode = (): UiNode | undefined => {
    const k = cardPress.showing;
    if (k === null || !hud || menu || phase !== "battle" || !heldCard(k)) return undefined;
    return k >= 0 ? hud.cardNodes()[k] : hud.trees.hand.root.find(HAND.spell);
  };

  /** binds the tooltip of the held card drawn at `at` (canvas pixels); the tree to draw */
  const tooltipFrame = (tree: UiTree, place: ReturnType<typeof placeFrom>, at: TapRect): UiTree | null => {
    const card = heldCard(cardPress.showing);
    if (!card) return null;
    return tooltipShown(tree, place, at, tooltipData(card, abilityOf(state, card), session.loc));
  };
  /** the tooltip of the held aura: its own description, or its unit ability's */
  const auraTooltipData = (at: number): TooltipData | null => {
    const a = state.auras[at];
    if (!a) return null;
    const unit = a.unitBootstrapId ? byUnique.get(a.unitBootstrapId) : undefined;
    return auraTooltip(auraTable.get(Number(a.auraId)), unit?.abilities.find((x) => x.id === a.abilityId), session.loc);
  };
  /** binds `d` into the tooltip, placed by the node drawn at `at` (canvas pixels); the tree to draw */
  const tooltipShown = (tree: UiTree, place: ReturnType<typeof placeFrom>, at: TapRect, d: TooltipData): UiTree | null => {
    applyTooltip(tree, d, view.scene!.load.icons);
    const root = tree.root.find(TIP.root);
    const laid = rectOf(view.laid, root, 1);
    const scale = unitScale();
    const size = laid ?? { w: (root.rect?.sizeDelta.x ?? 0) * scale, h: (root.rect?.sizeDelta.y ?? 0) * scale };
    const centre = tooltipAt({ x: at.x + at.w / 2, y: at.y + at.h / 2 }, size, tooltipPadding(tree), scale, { w: view.canvas.width, h: view.canvas.height });
    const pos = place(tree.root.find("Overlay Canvas"), centre);
    if (pos && root.rect) root.rect.anchoredPosition = pos;
    return tree;
  };

  /** the result view's world on a stage of its own (its camera's solid colour covers the battle) */
  let resultStage: MountedStage | null = null;
  const showResultWorld = (r: BattleResultView) => {
    const w = r.world;
    // a test's own result view (synthetic views) has no world to load
    if (!w || options.result || resultStage) return;
    try {
      const filmed = filmedWorld(w.tree);
      if (!filmed) return;
      const behind = view.drawBehindStage(w.tree.root.find(filmed.canvas));
      const m = new MountedStage(session.assets, { bundle: w.bundle, prefab: w.prefab, tree: w.tree, camera: filmed.camera, clearsScreen: true, backdrop: behind });
      resultStage = m;
      view.underlay(m.canvas);
      view.attachStage(w.tree, m.binding);
      // the battle's own world stays under it until the stage is up, then is no longer drawn
      void m.ready.then(() => {
        if (!disposed && resultStage === m) world.style.visibility = "hidden";
      }, (e: unknown) => console.warn("result world:", e));
    } catch (e) {
      console.warn("result world:", e);
    }
  };

  const frame = (dt: number) => {
    const sc = view.scene;
    const rs = resultStage?.stage;
    if (rs && !disposed) {
      rs.resize(view.canvas.width, view.canvas.height);
      rs.update(motionNow());
    }
    if (!sc || !scene3d || !hud) return;
    // posed for a picture (test pages): the battle stands still with the clock (its playback, timers, views)
    const realDt = isPosed() ? 0 : dt;
    // the battle runs on the game's time: its speed, the menu's stop where the mode allows pausing (the server's
    // results wait in the playback), a guide message's pause and the killing blow's slow motion are requests on its scale
    guide?.tick(realDt);
    if (guide) guide.speed = gameTime.value;
    const enemies: number[] = [];
    for (const u of state.units.values()) if (u.alive && u.team !== state.team) enemies.push(u.id);
    battleTime?.update({ speed: BATTLE_SPEEDS[speedIndex]!, menuPaused: menu && rules.allowPause, guideScale: guide?.timeScale ?? null, ended: state.ended !== null, clock: playback.clock, enemies }, realDt);
    dt = realDt * gameTime.value;
    tickMotion();
    if (vs) {
      vs.advance(realDt);
      vs.apply();
      if (vs.phase === "gone") vs = null;
    }
    emoteBoard?.advance(realDt);
    turnTimer?.advance(realDt);
    cardPress.advance(realDt);
    const fieldWasHeld = fieldPress.showing !== null;
    fieldPress.advance(realDt);
    const held = fieldPress.showing;
    if (held && !fieldWasHeld && unitPopup && unitPopup.unit === null && scene3d && !state.ended) {
      const id = scene3d.unitAt(held.x, held.y, view.canvas.width, view.canvas.height, touchRadius(UNIT_HOLD_RADIUS, view.canvas.width), true, untouchable);
      const u = id === null ? undefined : state.units.get(id);
      const b = u && bootstrapOf(u);
      if (u && unitPopup.open(u, b ? session.loc.t(b.nameKey) : "", u.player === playerId)) targeting.reset();
    }
    if (pendingResult && wipe.covers) {
      result = pendingResult;
      pendingResult = null;
      phase = "result";
      fireworks.show(result.view.trees);
      showResultWorld(result.view);
      wipe.hide();
    }
    for (const b of playback.advance(dt)) apply(b.results, b.catchUp);
    battleAudio.update(menu && rules.allowPause, state.ended !== null);
    fireworks.tick(dt);
    hearFrom(scene3d.camera); // placed sounds are heard from the battle camera
    if (state.ended && phase === "battle" && endCinematicDone) void finish();
    if (resultIn) {
      resultIn.left -= realDt;
      if (resultIn.left <= 0) {
        // the wipe covers the battle, then goes over the result (above)
        pendingResult = { view: resultIn.view, won: resultIn.won };
        resultIn = null;
        wipe.show();
      }
    }
    // fit the world canvas to the view's (device pixels)
    if (world.width !== view.canvas.width || world.height !== view.canvas.height) {
      world.width = view.canvas.width;
      world.height = view.canvas.height;
      scene3d.resize(world.width, world.height);
    }
    if (worldView) {
      const s3 = scene3d;
      if (state.ended) worldView.hideAll();
      // the reticle shows while a target may be picked, except while a cinematic hides the battle's HUD
      worldView.setReticle(Targeting.selectionAllowed(state, auto) && !cinematicBars.hidden, targeting.target, (id, mode) => s3.reticleAt(id, mode));
      worldView.tick(dt, s3.camera, (id) => s3.positionOf(id));
    }
    scene3d.frame(dt, realDt);
    hud.tick(realDt);
    handFor = Targeting.handUsable(state, auto) ? handFor + dt : 0;
    // the arena dims while a card is aimed or a spawn point picked; an aimed card highlights the units it can be cast on
    scene3d.setScrim(targeting.selected !== null || targeting.pickingSpawn);
    const aimed = targeting.selected !== null && !targeting.pickingSpawn ? targeting.aiming : null;
    let aimsAtEnemy = false;
    if (aimed) for (const id of aimed) if (state.units.get(id)?.team !== state.team) aimsAtEnemy = true;
    // an ability aimed at allies dims the others (the game's rule: dim unless it targets enemies)
    scene3d.setCastHighlight(aimed, aimed !== null && !aimsAtEnemy);
    const extras = sc.load.extras;
    const wipeTrees = extras && wipe.apply(extras.transition, view.canvas.width / unitScale()) ? [extras.transition] : [];
    // fighting past the wipe: what screens over the battle read (a friend's challenge then shows its in-battle indicator)
    view.el.dataset.battling = String(phase === "battle" && wipe.state === "gone");
    if (vs) wipeTrees.unshift(vs.tree);
    if (result) sc.trees = [...result.view.trees, ...wipeTrees];
    else {
      const place = placeFrom(view.laid);
      const menuData = menu ? { allowQuit: quitOk, quitReason: rules.quitReason, settings, forfeit: state.forfeit } : null;
      // the held card where the last frame drew it (before this frame binds the hand again)
      const held = heldNode();
      const heldAt = held ? rectOf(view.laid, held, 1) : undefined;
      const bossIds = bossHud ? bossRoster.update(state, bootstrapOf) : null;
      // the spell tray: up when a charge update leaves the spell charged to its cost, down whenever the hand is hidden
      // as the turn, the battle's busy state or auto battle changes
      const charge = state.spellCharge.current;
      if (charge !== trayCharge) {
        trayCharge = charge;
        const spellCard = state.spells[0];
        if (spellCard && charge >= spellCard.cost) hudOpening?.showSpellTray();
      }
      const handKey = `${state.activeUnit}:${state.busy}:${auto}`;
      if (handKey !== trayHandKey) {
        trayHandKey = handKey;
        if (!Targeting.handUsable(state, auto)) hudOpening?.hideSpellTray();
      }
      const data = hudData(state, look, { auto, speed: BATTLE_SPEEDS[speedIndex]!, reconnecting, catchingUp: awayCatchUp?.active ?? false, menu: menuData, rules, aimed: targeting.selected, handShown: handFor >= SHOW_HAND_DELAY_S, target: targeting.target });
      hud.apply(data, place);
      lastHud = data;
      // the battle's messages show once the views they point at are drawn: the hand's cards a moment into a turn
      guide?.deliver(Targeting.handUsable(state, auto) && handFor < SHOW_HAND_DELAY_S);
      flying?.update(place);
      const effects = stripEffects();
      bossStrip?.apply(raidLit ? effects : null, view.scene!.load.icons, false);
      expeditionStrip?.strip.apply(expeditionStrip.effects, view.scene!.load.icons, true);
      if (turnTimer && fuseView) fuseView.apply(turnTimer, fuseWidth);
      const over: UiTree[] = [];
      if (extras) {
        if (alert) {
          alert.apply(place);
          if (alert.shown) over.push(alert.tree);
        }
        if (activityToast?.shown) over.push(activityToast.tree);
        const tip = heldAt ? tooltipFrame(extras.tooltip, place, heldAt) : null;
        if (tip) over.push(tip);
        // a held aura's tooltip, by its widget
        const auraNode = auraHeld !== null && !tip ? hud.auraNodes(data).find((a) => a.at === auraHeld)?.node : undefined;
        const auraAt = auraNode ? rectOf(view.laid, auraNode, 1) : undefined;
        const auraData = auraAt && auraHeld !== null ? auraTooltipData(auraHeld) : null;
        const auraTip = auraAt && auraData ? tooltipShown(extras.tooltip, place, auraAt, auraData) : null;
        if (auraTip) over.push(auraTip);
        // a held battle choice's tooltip, by its icon
        const choiceNode = choiceHeld !== null && !tip && !auraTip ? hud.choiceNodes(data).find((a) => a.at === choiceHeld)?.node : undefined;
        const choiceAt = choiceNode ? rectOf(view.laid, choiceNode, 1) : undefined;
        const choice = choiceHeld !== null ? state.choices[choiceHeld] : undefined;
        const choiceTip = choiceAt && choice ? tooltipShown(extras.tooltip, place, choiceAt, choiceTooltip(choice, session.loc)) : null;
        if (choiceTip) over.push(choiceTip);
        if (unitPopup && popupOpen()) over.push(unitPopup.tree);
        if (choicePopup?.offer) over.push(choicePopup.tree);
      }
      const hudShown = hudOpening?.shown ?? true;
      if (expeditionStrip && hudShown) over.unshift(expeditionStrip.strip.tree);
      if (effectsPopup?.open) over.push(effectsPopup.tree);
      if (guide) over.push(...guide.frame(view.laid));
      const bossShownNow = bossHud ? bossHud.applyState(state, bossIds ?? [], bootstrapOf, session.loc) : false;
      emoteBoard?.apply();
      // the forfeit question over the menu (gone once the battle is no longer played)
      if (phase !== "battle" && forfeitDialog.open) forfeitDialog.close();
      sc.trees = [...hud.shown(data, { players: extras?.players, boss: bossShownNow && hudShown ? bossHud!.tree : undefined, emotes: emoteBoard?.tree, over, hand: hudShown }), ...forfeitDialog.shown(), ...wipeTrees];
    }
    view.draw();
    publish();
  };

  const publish = () => {
    if (!exposeForTests()) return;
    const sc = loaded ? view.scene : undefined;
    const r = ratio();
    const units: BattleExposed["taps"]["units"] = {};
    if (scene3d) for (const u of state.units.values()) {
      const p = u.alive ? scene3d.touchAt(u.id, view.canvas.width, view.canvas.height) : null;
      if (p) units[u.id] = { x: p.x / r, y: p.y / r, enemy: u.team !== state.team };
    }
    const taps: BattleExposed["taps"] = { cards: [], units };
    // the forfeit question's buttons: the action stands where the cancel button is (the question's swap)
    const question = forfeitDialog.shown()[0];
    if (question) {
      const yes = rectOf(view.laid, question.root.find(DIALOG.cancel), r);
      const no = rectOf(view.laid, question.root.find(DIALOG.confirm), r);
      if (yes && no) taps.question = { yes, no };
    }
    if (sc && hud && !result) {
      const a = hud.trees.auto.root;
      taps.auto = rectOf(view.laid, a.find(AUTO.toggle), r);
      taps.speed = rectOf(view.laid, a.find(AUTO.speed), r);
      taps.menu = rectOf(view.laid, a.find(AUTO.menu), r);
      if (menu) {
        taps.forfeit = rectOf(view.laid, hud.trees.menu.root.find(MENU.forfeit), r);
        taps.resume = rectOf(view.laid, hud.trees.menu.root.find(MENU.resume), r);
        taps.toggles = Object.fromEntries((Object.entries(MENU_TOGGLES) as [string, string][]).flatMap(([k, p]) => {
          const at = rectOf(view.laid, hud!.trees.menu.root.find(p), r);
          return at ? [[k, at]] : [];
        }));
      }
      taps.cards = hud.cardNodes().flatMap((c) => rectOf(view.laid, c, r) ?? []);
      if (lastHud) taps.auras = hud.auraNodes(lastHud).flatMap((a) => rectOf(view.laid, a.node, r) ?? []);
      const strip = (bossStrip?.root.active ? bossStrip : null) ?? expeditionStrip?.strip;
      if (strip) taps.mutators = rectOf(view.laid, strip.tree.root.find(STRIP.button), r);
      if (emoteBoard) {
        const e = emoteBoard.tree.root;
        taps.emoteToggle = rectOf(view.laid, e.find(EMOTE.toggle), r);
        if (emoteBoard.open) taps.emotes = e.find(EMOTE.list).children.flatMap((c) => rectOf(view.laid, c, r) ?? []);
      }
    }
    if (result) taps.continue = rectOf(view.laid, result.view.continueNode(), r);
    const againAt = result?.view.againNode?.();
    if (againAt) taps.again = rectOf(view.laid, againAt, r);
    const sceneUnits: BattleExposed["scene"] = {};
    if (scene3d) for (const u of state.units.values()) {
      const p = scene3d.positionOf(u.id);
      const f = scene3d.facingOf(u.id);
      if (p && f) sceneUnits[u.id] = { at: [p.x, p.y, p.z], facing: [f.x, f.y, f.z], animation: scene3d.animationOf(u.id) };
    }
    window.__arcaneBattle = {
      phase,
      target: targeting.target,
      auto,
      speed: BATTLE_SPEEDS[speedIndex]!,
      victory: victoryPlayed,
      victoryFramed: victoryPlayed && scene3d ? scene3d.cameraRig.victoryMembers() : null,
      living: [...state.units.values()].filter((u) => u.alive).map((u) => u.id),
      ...(worldView ? { world: (({ position, scale, mode }) => ({ reticle: worldView.reticleShown, at: [position.x, position.y, position.z] as [number, number, number], scale, mode, spawnPoints: worldView.shownSpawnPoints, pinged: worldView.pinged }))(worldView.reticlePlace) } : {}),
      handShown: handFor >= SHOW_HAND_DELAY_S,
      lastTap,
      scene: sceneUnits,
      ...(hud ? { hud: hudTexts(hud.trees) } : {}),
      ...(hud && menu ? { menu: menuTexts(hud.trees.menu) } : {}),
      alert: alert?.shown ? textOf(alert.tree.root.find(ALERT.label)) : null,
      activityToast: activityToast?.texts() ?? null,
      ...(sc?.load.extras && cardPress.showing !== null ? { tooltip: tooltipTexts(sc.load.extras.tooltip) } : {}),
      ...(sc?.load.extras?.players ? { players: pvpHudTexts(sc.load.extras.players) } : {}),
      wipe: wipe.state,
      cinematic: cinematics?.playing ?? null,
      hudShown: hudOpening?.shown ?? false,
      ...(vs ? { vs: { ...vsTexts(vs.tree, vs.match), phase: vs.phase } } : {}),
      paused: menu && rules.allowPause,
      dialog: forfeitDialog.texts(),
      ...(guide ? { guide: guide.exposed(r) } : {}),
      ...(result ? { result: { ...result.view.texts(), won: result.won } } : {}),
      units: state.units.size,
      visuals: visualsNamed,
      models: scene3d?.modelCount() ?? 0,
      taps,
      arena: arenaName,
      notice: noticeText,
      // a bar holds an icon and a stats widget per effect shown, and the more mark
      effects: Object.fromEntries([...state.units.values()].map((u) => [u.id, u.effects.map((e) => e.iconType)])),
      buffs: hud ? Object.fromEntries([...state.units.keys()].map((id) => [id, (hud!.barOf(id)?.find(BUFF_CONTAINER).children.filter((n) => n.name !== BUFF_MORE).length ?? 0) / 2])) : {},
      ...(bossHud?.raidShown != null ? { raidHealth: bossHud.raidShown } : {}),
      ...(sc && hud ? { hudExtras: (({ ccImmune, passives, granted, auras }) => ({ ccImmune, passives, granted, auras }))(hudTexts(hud.trees)) } : {}),
      ...((bossStrip?.root.active || expeditionStrip) ? { mutators: (stripEffects() ?? []).map((e) => e.active) } : {}),
      ...(effectsPopup?.open ? { importantEffects: effectsPopup.texts() } : {}),
      ...(bossHud && bossRoster.update(state, bootstrapOf).length ? { bosses: bossShown(state, bossRoster.update(state, bootstrapOf), bootstrapOf, session.loc).map((b) => b.name) } : {}),
      ...(emoteBoard
        ? {
            emotes: {
              open: emoteBoard.open,
              muted: emoteBoard.muted,
              choices: emoteBoard.tree.root.find(EMOTE.list).children.length,
              local: emoteBoard.tree.root.find(EMOTE.localRoot).active,
              other: emoteBoard.tree.root.find(EMOTE.otherRoot).active,
            },
          }
        : {}),
      ...(choicePopup?.offer
        ? {
            choice: {
              description: textOf(choicePopup.tree.root.find(CHOICE.description)),
              accept: rectOf(view.laid, choicePopup.tree.root.find(CHOICE.acceptButton), ratio()),
              decline: rectOf(view.laid, choicePopup.tree.root.find(CHOICE.declineButton), ratio()),
            },
          }
        : {}),
      ...(unitPopup && unitPopup.unit !== null ? { unitPopup: unitPopupTexts(unitPopup) } : {}),
      ...(turnTimer?.shown() ? { fuse: { mine: turnTimer.mine, burnt: turnTimer.burnt() } } : {}),
      turn: {
        unit: state.activeUnit,
        unitTeam: state.activeUnit === null ? null : (state.units.get(state.activeUnit)?.team ?? null),
        unitPlayer: state.activeUnit === null ? null : (state.units.get(state.activeUnit)?.player ?? null),
        team: state.team,
        playerId: state.playerId,
        hand: state.hand.length,
        busy: state.busy,
      },
    };
  };

  /** the notice a cast the socket could not send shows (cleared when the socket is back) */
  const NOT_SENT = "Not connected to the battle: the card was not played.";
  /** what a tap on a card, a spawn point or a unit did: a cast that could not go out says so */
  const tapped = (what: string) => {
    lastTap = what;
    if (what === "notSent") notice(NOT_SENT);
  };

  const onStatus = (s: BattleSocketStatus) => {
    reconnecting = s === "reconnecting";
    if (s === "open" && noticeText === NOT_SENT) notice("");
    if (s !== "open") serverReady = false;
    if (s === "failed") notice("The battle server gave up the battle. (tap to leave)");
    if (s === "lost") notice("The connection to the battle was lost. (tap to leave)");
    if (s === "failed" || s === "lost") {
      leaveOnTap = true;
      if (!state.ended) phase = "failed";
    }
  };

  const leave = () => nav.back(start.back ?? 1);

  view.run(
    async () => {
      const mine = bootstrap.players.find((p) => p.playerId === playerId);
      // against another player the VS view covers the loading (there is no wipe before it: it shows at once)
      const versus = start.response.versus;
      let vsImages: Scene["images"] | undefined;
      if (versus && opponent) {
        try {
          const got = await loadVs(session, bootstrap, playerId, opponent, versus);
          if (!disposed) {
            vs = got.transition;
            vsImages = got.images;
            vs.wipeGone();
            const shown = vs;
            view.interim({ trees: [shown.tree], images: got.images });
            stopVsTicker = ticker((dt) => {
              shown.advance(dt);
              shown.apply();
              view.draw();
              publish();
            });
          } else for (const img of got.images.values()) img.close();
        } catch (e) {
          console.warn("battle VS view:", e);
        }
      }
      const loaded = await load(session, bootstrap, opponent, { bossHud: rules.bossHud, ...(rules.allowEmotes && mine ? { emotes: emoteViews(bootstrap.players, mine) } : {}), ...mutatorViews });
      const me = await session.player();
      account = me.id;
      // auto battle and the speed start as the player left them in the mode's last battle (where the mode keeps them)
      const kept = (key: string) => readPlayerPref(account, key);
      auto = startsOnAuto(rules.defaults, kept);
      speedIndex = startSpeed(rules.defaults, rules.speedToggle, kept);
      quitOk = quitAllowed(rules, me);
      if (vsImages) for (const [k, img] of vsImages) if (!loaded.images.has(k)) loaded.images.set(k, img);
      return { trees: [], images: loaded.images, load: loaded };
    },
    "the battle",
    (e) => nav.log(e),
    (sc) => {
      const l = sc.load;
      stopVsTicker?.();
      stopVsTicker = null;
      loaded = true;
      const arena = l.arena ? buildArena(l.arena) : neutralArena(l.arenaFailed);
      arenaName = arena.failed ? `neutral (${arena.failed})` : (l.arena?.name ?? "");
      if (arena.failed) console.warn(`battle arena: ${arena.failed}`);
      env = arena.env;
      battleAudio.start(l.arena?.audio);
      try {
        scene3d = new BattleScene(world, arena, reversed, l.post ?? null);
        scene3d.warm([...l.units.values()].flatMap((d) => (d ? [buildUnit(d, env)] : [])));
        // a form a visual turns a unit into: the loaded model only (no placeholder, the unit keeps its form)
        scene3d.forms = (prefab) => (view.scene?.load.units.get(prefab) ? modelOf(prefab, prefab) : null);
        for (const [k, d] of l.visuals?.objects ?? []) scene3d.effects.add(k, d);
        for (const [k, d] of l.victories?.objects ?? []) scene3d.effects.add(k, d);
        victorySequences = l.victories?.sequences ?? new Map();
        if (l.world) {
          worldView = new BattleWorld(l.world, arena.env);
          worldView.setMode(l.arena?.reticleMode ?? ReticleMode.SpawnPoint);
          scene3d.scene.add(worldView.object3d);
        }
      } catch (e) {
        arena.dispose();
        notice(`Could not start the 3D view: ${e instanceof Error ? e.message : String(e)}`);
        nav.log(e);
        return;
      }
      hud = new BattleHud(l.hud, session.loc, l.icons, l.buffs, l.healthColors ?? null);
      // the views show as they load (under the wipe): their openings play
      hudOpening = new HudOpening(motion, l.hud);
      hudOpening.open();
      const s3 = scene3d;
      const canvasSize = () => ({ w: view.canvas.width, h: view.canvas.height });
      flying = new FlyingTexts(hud.flyingTemplate, l.hud.flying.root.find(FLYING_PARENT), session.loc, {
        unitAt: (id) => {
          const p = s3.barWorld(id);
          return p ? s3.screenAt(p, view.canvas.width, view.canvas.height) : null;
        },
        worldAt: (p) => (p instanceof THREE.Vector3 ? s3.screenAt(p, view.canvas.width, view.canvas.height) : null),
        size: canvasSize,
        widthOf: (label) => rectOf(view.laid, label, 1)?.w ?? 0,
      });
      const texts = flying;
      s3.effects.cues.showHealthBar = (target, visible) => {
        const id = s3.unitOf(target);
        if (id === null) return;
        if (visible) hiddenBars.delete(id);
        else hiddenBars.add(id);
      };
      // ability cameras (when the player has them on): the rig for the caster's side, its travel direction from its
      // team (the local player's side travels forward)
      const abilityCams = new AbilityCameras(s3.cameraRig, (o) => {
        const u = [...s3.cameraRig.units()].find((x) => x.model.object3d === o);
        return u ? (u.team !== 0 ? -1 : 1) * (reversed ? -1 : 1) > 0 : true;
      }, (hidden) => {
        abilityCamera = hidden;
        // the end shows every bar, those a sequence hid as well
        if (!hidden) hiddenBars.clear();
      });
      s3.effects.cues.abilityCamera = (cue) => (settings.abilityCameras ? abilityCams.play(cue) : null);
      // a unit an ability camera hides stays hidden whatever the battle's visibility says
      const others = s3.hiddenBy;
      s3.hiddenBy = (o) => others(o) || abilityCams.hides(o);
      s3.effects.cues.flyingText = (target, at, key, type) => texts.text(session.loc.t(key), s3.unitOf(target), at, FlyingAnim.Text, type);
      if (hasFuses(l.hud.turn)) {
        turnTimer = new TurnTimer(fuseSettings(l.hud.turn));
        fuseView = new FuseView(l.hud.turn);
      }
      if (l.extras?.choice) choicePopup = new ChoicePopup(l.extras.choice, session.loc);
      if (l.extras?.guide) {
        seeker = new Seeker(l.extras.guide.seeker, session.assets, () => view.invalidate());
        guide = new BattleGuide({ pointer: l.extras.guide.pointer, bubble: l.extras.guide.bubble, seeker }, l.extras.guide.messages, session.loc, {
          control: guideControl,
          unitAt: (id) => (state.units.get(id)?.alive && scene3d ? scene3d.middleAt(id, view.canvas.width, view.canvas.height) : null),
          autoBattle: () => auto,
        });
      }
      if (l.extras?.unitPopup && l.buffs) unitPopup = new UnitPopup(l.extras.unitPopup, l.buffs.table, session.loc);
      if (l.extras?.emotes) emoteBoard = new EmoteBoard(l.extras.emotes.tree, playerId, l.extras.emotes.choices, readEmotesMuted(account));
      const upe = start.response.persistentUnitsPerEncounter ?? [];
      const raid = mode.raid && upe.length ? { unitsPerEncounter: upe, battleIndex: mode.raid.battleIndex, others: mode.raid.others } : null;
      if (l.extras?.boss) bossHud = new BossHud(l.extras.boss, l.icons, l.buffs ? bossBuffIcons(l.extras.boss, l.buffs.table, session.loc) : null, raid);
      auraTable = l.extras?.auras ?? new Map();
      lateIcons = new LateIcons(session.assets, l.icons, l.images);
      const mut = l.extras?.mutators;
      if (mut) {
        effectsPopup = new ImportantEffectsPopup(mut.popup, session.loc, l.icons);
        // the boss HUD's strip shows a raid's effects; without its raid's entry (or outside a raid) it is off
        if (l.extras?.boss) bossStrip = new MutatorStrip(l.extras.boss);
        if (mut.raid) raidLit = new RaidEffectsLit(mut.raid);
        if (mut.expedition) expeditionStrip = { strip: new MutatorStrip(mut.expedition.view), effects: mut.expedition.effects };
      } else if (l.extras?.boss) new MutatorStrip(l.extras.boss).apply(null, l.icons, false);
      if (l.extras) {
        alert = new BattleAlert(l.extras.alert, motion);
        if (l.extras.activityToast) activityToast = new ActivityToast(l.extras.activityToast, motion);
        // the wipe covers the screen until the first encounter starts (it slid in on the screen before); the VS view
        // covers it instead against another player
        if (!vs) {
          wipe.show();
          wipe.cover();
          wipe.loading = true;
        }
      }
      phase = "battle";
      socket = connect(start.ticket, playerId);
      // a battle starting at another speed than the socket's first one asks for it
      if (speedIndex !== 0) socket.setSpeed(BATTLE_SPEEDS[speedIndex]!);
      cinematics = scene3d ? new BattleCinematics(session.assets, scene3d.cameraRig, { scene: scene3d.scene, env: scene3d.arena.env }, state.team, {
        titles: cinematicTitles,
        focus: (f) => cinematicFocus(f)?.id ?? null,
        unitVisuals: { bossIntro: (unit) => bossIntroOf(unit), play: (unit, seq) => scene3d?.playOnUnit(unit, seq) },
      }) : null;
      const cine = cinematics;
      // a unit a cinematic hides stays hidden whatever the battle's visibility says, until the cinematic lets it go
      if (scene3d && cine) {
        const others = scene3d.hiddenBy;
        scene3d.hiddenBy = (o) => others(o) || cine.hides(o);
      }
      const encounterOf = (e: number) => bootstrap.environment?.map?.encounters[e];
      // a battle that shows its cinematics once remembers each one as it finishes
      const battleDef = String(bootstrap.battleId);
      /** `more`: another cinematic follows this one at once (the health bars stay hidden between them) */
      const playRef = async (ref: { bundle: string; prefab: string } | null, hold = false, more = false) => {
        if (!ref || !cine) return;
        cinematicStarted();
        try {
          await cine.play(ref, hold);
        } finally {
          cinematicEnded(more, false);
        }
        if (bootstrap.viewCinematicsOnce) setCinematicViewed(battleDef, ref.prefab);
      };
      const play = (name: string | undefined, hold = false, more = false) => playRef(name ? cinematicRef(name) : null, hold, more);
      /** an encounter's entry or exit cinematic plays unless the battle shows them once and this one was seen */
      const canPlay = (e: number, name: string | undefined): name is string => !!encounterOf(e) && !!name && !(bootstrap.viewCinematicsOnce && cinematicViewed(battleDef, name));
      socket.setCinematics?.(cinematicCues.gate({
        // an encounter's: its entry cinematic (the battle's intro override for the first), or with none the
        // environment's own intro (the first encounter's environment), then its boss cinematic
        encounter: async (e) => {
          const entry = e === 0 && bootstrap.introCinematicOverride ? bootstrap.introCinematicOverride : encounterOf(e)?.entryCinematic;
          const boss = encounterOf(e)?.cinematic;
          if (!entry && e === 0) await playRef(l.arena?.camera?.intro ?? null, false, !!boss);
          else if (canPlay(e, entry)) await play(entry, false, !!boss);
          await play(boss);
        },
        event: (i) => play(bootstrap.eventCinematics[i]),
        exit: async (e) => {
          // the last encounter's, when the battle has an exit override, is the battle's intro override (as the battle
          // library reads it); an exit cinematic holds its last frame until the next one
          const name = e === encounters - 1 && bootstrap.exitCinematicOverride ? bootstrap.introCinematicOverride : encounterOf(e)?.exitCinematic;
          if (canPlay(e, name)) await play(name, true);
        },
      }));
      socket.onResults((results, isCatchUp) => {
        battleTime?.received(results);
        playback.push(results, isCatchUp);
      });
      socket.onControl((c: ControlMessage) => {
        if (c.code === RC.EMOTE && c.data.length >= 2) {
          const [player, emote] = c.data;
          if (/^\d+$/.test(player!) && /^\d+$/.test(emote!)) playEmote(Number(player), BigInt(emote!));
          return;
        }
        if (c.code !== RC.ALL_CLIENTS_READY) return;
        serverReady = true;
        sendAuto();
      });
      socket.onStatus(onStatus);
      stopTicker = ticker(frame);
      void battleTimeConstants(session).then((c) => {
        if (disposed) return;
        battleTime = new BattleTime(c.slowMo);
        awayCatchUp = new BattleCatchUp(c.catchUp);
        constantsGd = c.gd;
      });
    },
  );

  view.onPointer({
    press(x, y) {
      // a new press: whatever the last one did (held, then dragged or cancelled: no tap followed) is over
      swallowTap = false;
      if (phase !== "battle" || menu || !hud) {
        fieldPress.press(null);
        return cardPress.press(null);
      }
      const on = view.hits(x, y);
      const i = hud.cardNodes().findIndex((c) => on.includes(c));
      const card = i >= 0 ? i : state.spells[0] && on.includes(hud.trees.hand.root.find(HAND.spell)) ? -1 : null;
      // an aura shows its tooltip while it is pressed
      auraHeld = card === null && lastHud ? (hud.auraNodes(lastHud).find((a) => on.includes(a.node))?.at ?? null) : null;
      // so does a running battle choice's icon
      choiceHeld = card === null && auraHeld === null && lastHud ? (hud.choiceNodes(lastHud).find((a) => on.includes(a.node))?.at ?? null) : null;
      // a guide pointer lets presses through only where it lets taps through
      if (guide && !guide.pressAllowed(on, card === null && !onHudControl(on))) {
        fieldPress.press(null);
        return cardPress.press(null);
      }
      cardPress.press(card);
      // the battlefield: not a card, nothing of another view above its press area
      fieldPress.press(card === null && !popupOpen() && onField(x, y) ? { x, y } : null);
    },
    release() {
      if (auraHeld !== null || choiceHeld !== null) swallowTap = true;
      auraHeld = null;
      choiceHeld = null;
      if (cardPress.release() === "swallow") swallowTap = true;
      if (fieldPress.release() === "swallow" && popupOpen()) swallowTap = true;
    },
    tap(x, y) {
      const sc = view.scene;
      if (!sc || !hud) return;
      if (swallowTap) {
        swallowTap = false;
        return;
      }
      lastTapAt = { x, y };
      if (phase === "failed" || (leaveOnTap && !result)) return leave();
      // the VS view stands over the battle until it fades
      if (vs?.covers) return;
      if (result) {
        const did = result.view.tap(view.hits(x, y));
        if (did === "leave") leave();
        else if (did === "redraw") view.draw();
        else if (did && "over" in did) nav.push(did.over);
        else if (did && "refuse" in did) refuse(session.assets, view, did.refuse);
        else if (did && "run" in did) did.run({ nav, leave, refuse: (text) => refuse(session.assets, view, text), energyShort: (cost) => energyShort(nav, view, cost) });
        else if (did) {
          leave();
          nav.push(did.open);
        }
        return;
      }
      if (phase !== "battle") return;
      // the forfeit question takes every tap while it is open
      if (forfeitDialog.tap(x, y)) return;
      // a guide message on screen takes taps first: its own button, or only what its pointer points at
      if (guide?.showing) {
        const hit = view.hits(x, y);
        const onCard = hud.cardNodes().some((c) => hit.includes(c)) || hit.includes(hud.trees.hand.root.find(HAND.spell));
        const radius = touchRadius(UNIT_TAP_RADIUS, view.canvas.width);
        const nearest = () => (scene3d ? scene3d.unitAt(x, y, view.canvas.width, view.canvas.height, radius, false, untouchable) : null);
        if (guide.tap(hit, !onCard && !onHudControl(hit), nearest) === "held") return;
      }
      // a battle choice asks: only its buttons answer
      if (choicePopup?.offer) {
        const answer = choicePopup.tap(view.hits(x, y));
        if (answer) socket?.send(choiceDecided(answer.id, answer.accepted));
        return;
      }
      // the unit detail popup: any tap closes it
      if (unitPopup && popupOpen()) {
        unitPopup.close();
        return;
      }
      const on = view.hits(x, y);
      // the important effects popup takes every tap while it is open; the strip's button opens it
      if (effectsPopup?.tap(on)) return;
      if (effectsPopup && (bossStrip?.tapped(on) || expeditionStrip?.strip.tapped(on))) {
        effectsPopup.show(stripEffects() ?? []);
        return;
      }
      const t = hud.trees;
      if (menu) {
        const did = menuTap(t.menu, on);
        if (did === "forfeit") {
          const loc = session.loc;
          const q = { text: loc.t("BATTLE_QUIT_DIALOG_MSG"), button: loc.t("BATTLE_QUIT_DIALOG_CONFIRM"), cancel: loc.t("BATTLE_QUIT_DIALOG_CANCEL"), swap: true };
          void forfeitDialog
            .ask(q, () => {
              menu = false;
              socket?.forfeit();
              view.invalidate();
            })
            .catch((e: unknown) => nav.log(e));
        } else if (did === "resume") {
          menu = false;
        } else if (did) {
          const change = toggleChange(did, settings);
          settings = { ...settings, ...change };
          writePrefs(change);
        }
        return;
      }
      const emoteTap = emoteBoard?.tap(on) ?? null;
      if (emoteTap) {
        if (emoteTap.kind === "send") socket?.emote(emoteTap.emote);
        else if (emoteTap.kind === "muted") alert?.show(session.loc.t("EMOTE_MUTED_ALERT"), { x, y });
        if (emoteBoard && emoteBoard.muted !== readEmotesMuted(account)) writeEmotesMuted(account, emoteBoard.muted);
        return;
      }
      const a = t.auto.root;
      if (on.includes(a.find(AUTO.menu))) {
        menu = true;
        targeting.reset();
        return;
      }
      // the auto toggle does not answer while the catch-up runs
      if (on.includes(a.find(AUTO.toggle)) && !awayCatchUp?.active) {
        auto = !auto;
        targeting.reset();
        sendAuto();
        return;
      }
      if (on.includes(a.find(AUTO.speed))) {
        speedIndex = (speedIndex + 1) % BATTLE_SPEEDS.length;
        socket?.setSpeed(BATTLE_SPEEDS[speedIndex]!);
        return;
      }
      const i = hud.cardNodes().findIndex((c) => on.includes(c));
      const card = i >= 0 ? state.hand[i] : state.spells[0] && on.includes(t.hand.root.find(HAND.spell)) ? state.spells[0] : undefined;
      if (card) {
        const did = targeting.tapCard(state, card, auto);
        tapped(did);
        const why = alertText({ tap: did, card }, session.loc, sc.load.extras?.failures ?? new Map());
        if (why) alert?.show(why, { x, y });
        return;
      }
      // a spawn point or a unit: only a tap the battlefield's press area takes (not a portrait or panel above it)
      if (!scene3d || !onField(x, y)) return;
      const w = view.canvas.width;
      const h = view.canvas.height;
      if (targeting.pickingSpawn) {
        const index = worldView ? worldView.spawnPointAt(x, y, w, h, scene3d.camera, (SPAWN_TAP_RADIUS * h) / 1080) : -1;
        if (index >= 0) tapped(targeting.tapSpawn(state, index));
        return;
      }
      const unit = scene3d.unitAt(x, y, w, h, touchRadius(UNIT_TAP_RADIUS, w), false, untouchable);
      if (unit === null) return;
      tapped(targeting.tapUnit(state, unit, auto));
      // an enemy that cannot be the target says why on the units it names; the taunting ones are pinged
      const problem = targeting.problem;
      if (problem) {
        const named = problem.kind === "taunt" ? problem.taunters : [problem.unit];
        for (const id of named) {
          flying?.text(session.loc.t(TARGET_PROBLEM_TEXT[problem.kind]), id, null, FlyingAnim.Text, FlyingType.Alert);
          const at = problem.kind === "taunt" ? scene3d.positionOf(id) : null;
          if (at) worldView?.ping(id, at);
        }
      }
      if (lastTap === "target") scene3d.setFocus(targeting.target);
    },
  });

  return {
    globalBackdrop: false, // its game state shows no global backdrop
    // a battle against another player: the content update does not run on the way into it
    ...(rules.allowPause ? {} : { keepsContent: true as const }),
    el: view.el,
    dispose() {
      disposed = true;
      cinematicCues.release();
      if (account) for (const [key, value] of keptAfter(rules.defaults, rules.speedToggle, auto, speedIndex)) writePlayerPref(account, key, value);
      stopVsTicker?.();
      endCancel.cancelled = true; // an end still retrying stops; what already arrived was applied
      stopTicker?.();
      socket?.close();
      battleAudio.stop();
      battleTime?.dispose();
      awayCatchUp?.dispose();
      guide?.dispose();
      document.removeEventListener("visibilitychange", onVisibility);
      fireworks.stop();
      cinematics?.stopHolding();
      hudOpening?.dispose();
      seeker?.dispose();
      worldView?.dispose();
      resultStage?.dispose();
      scene3d?.dispose();
      view.dispose();
      delete window.__arcaneBattle;
    },
  };
}

