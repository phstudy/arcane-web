// Test page for the battle screen: a real App and Nav, the battle screen over synthetic views (or, opt-in, the real
// content set), a scripted battle connection the spec feeds with update frames, a manual frame clock (no real time),
// and scripted game server answers for the battle end.
import { create, fromBinary } from "@bufbuild/protobuf";
import { App, Session, type Screen } from "../../src/app";
import { Assets } from "../../src/content/assets";
import { Loc } from "../../src/content/loc";
import { RESULT_PENDING } from "../../src/battle/result";
import type { ControlMessage, PlayerMessage } from "../../src/battle/socket";
import {
  BattleLib_Bootstrap_RemoteControl as RC,
  BattleLib_BootstrapSchema,
  BattleLib_UpdateResultListSchema,
  PlayerSchema,
  PveBattleEndResponseSchema,
  PveBattleStartResponseSchema,
  ResponseCode,
  type BattleLib_UpdateResult,
} from "../../src/gen/serverproto_pb";
import { RpcFailed } from "../../src/net/connection";
import type { VisualSequence } from "../../src/content/visuals";
import { battleScreen, loadBattle, type BattleConnection, type BattleExtras, type BattleLoad, type BattleVisuals } from "../../src/screens/battle";
import { ALERT } from "../../src/screens/battle-alert";
import { TIP } from "../../src/screens/battle-tooltip";
import { WIPE } from "../../src/screens/battle-transition";
import { AUTO, BAR, CARD, FLYING, HAND, HEALTH, SPELL, TARGET_UNIT, TURN, TURN_FIELDS, TURN_ITEM } from "../../src/screens/battle-hud";
import { MENU, MENU_TOGGLES } from "../../src/screens/battle-menu";
import { applyResultBindings, VICTORY, VICTORY_HIDDEN } from "../../src/screens/battle-result";
import { REWARD } from "../../src/screens/node-details-bindings";
import { Nav } from "../../src/screens/nav";
import { DIALOG_COST } from "../../src/screens/confirm-dialog";
import { DIALOG, DIALOG_VIEW } from "../../src/screens/guide-dialog";
import type { RectData, UiComponent, UiTree } from "../../src/ui/tree";
import "../../src/style.css";
import { fakeAssets, fakeConnection as fakeSessionConnection } from "./fakes";
import { motionClock } from "../../src/motion/clock";
import { box, rawImage, solid, stretch, text, ui, v, viewWith } from "./synthetic-views";

const root = document.getElementById("app")!;

const centre = (w: number, h: number): RectData => ({ anchorMin: v(0.5, 0.5), anchorMax: v(0.5, 0.5), pivot: v(0.5, 0.5), anchoredPosition: v(0, 0), sizeDelta: v(w, h) });
const fill = (r: number, g: number, b: number): UiComponent => ({ ...(solid(r, g, b) as Extract<UiComponent, { kind: "Image" }>), imageType: 3 });
const row: UiComponent = { type: "HorizontalLayoutGroup", enabled: true, kind: "LinearLayout", vertical: false, padding: { left: 0, right: 0, top: 0, bottom: 0 }, spacing: 20, childAlignment: 0, controlW: false, controlH: false, expandW: false, expandH: false, reverse: false };
const group: UiComponent = { type: "CanvasGroup", enabled: true, kind: "CanvasGroup", alpha: 1, ignoreParentGroups: false };

/** the HUD views: bars 100 × 12, cards 100 × 100 in a row from (600, 380), AUTO (20, 120), speed (20, 220), menu (20, 20) */
function hudViews(): BattleLoad["hud"] {
  const bar = HEALTH.archetype;
  const health = viewWith([
    [HEALTH.container, centre(225, 60)],
    [bar, centre(100, 12)],
    [`${bar}/Bars Container`, stretch],
    [`${bar}/${BAR.health}`, stretch, [fill(0.2, 0.9, 0.3)]],
    [`${bar}/${BAR.damage}`, stretch, [fill(0.9, 0.2, 0.2)]],
    [`${bar}/${BAR.heal}`, stretch, [fill(0.2, 0.9, 0.3)]],
    [`${bar}/${BAR.speed}`, box(0, 12, 100, 4), [fill(0.9, 0.8, 0.2)]],
    [`${bar}/${BAR.shieldFill}`, stretch, [fill(0.5, 0.5, 1)]],
    [`${bar}/Bars Container/CC Immune Background`, stretch],
    [`${bar}/Bars Container/Buff Icon Container`, stretch],
  ]);
  const w = `${TURN.container}/${TURN.widget}`;
  const turn = viewWith([
    [TURN.container, box(300, 10, 400, 60), [row]],
    [w, box(0, 0, 50, 50), [solid(0.3, 0.3, 0.5)]],
    [`${w}/${TURN_ITEM.icon}`, stretch, [rawImage()]],
    [`${w}/${TURN_ITEM.level}`, stretch, [text("*L0")]],
    [`${w}/${TURN_ITEM.border}`, stretch, [solid(0, 0, 0)]],
    [`${w}/Tween Root/Button/Extra Details Root/Star`, stretch],
    [`${w}/Tween Root/Button/Extra Details Root/Gear Tier Label`, stretch, [text()]],
    [`${w}/Tween Root/Button/Extra Details Root/Stars Label`, stretch, [text()]],
    [TURN.next, box(250, 10, 50, 50), [text("NEXT")]],
    ["Overlay Canvas/Turn Fuse Root", stretch],
    [TARGET_UNIT, box(20, 300, 50, 50)],
    [`${TARGET_UNIT}/${TURN_ITEM.icon}`, stretch, [rawImage()]],
    [`${TARGET_UNIT}/${TURN_ITEM.border}`, stretch, [solid(0, 0, 0)]],
    [`${TARGET_UNIT}/${TURN_ITEM.level}`, stretch, [text()]],
    [`${TARGET_UNIT}/${TURN_ITEM.gearTier}`, stretch, [text()]],
    [`${TARGET_UNIT}/${TURN_ITEM.stars}`, stretch, [text()]],
  ]);
  // the view's serialized fields: it shows 4 units
  turn.root.components.push({ type: "BattleTurnOrderViewMonoBehaviour", enabled: true, kind: "Other", numberRefs: { [TURN_FIELDS.max]: 4 } } as UiComponent);
  /** an ability card's nodes under `c` (the hand's cards and the passive cards share the template's shape) */
  const cardNodes = (c: string): [string, RectData, UiComponent[]?][] => [
    [c, box(0, 0, 100, 100), [solid(0.6, 0.4, 0.8)]],
    [`${c}/${CARD.image}`, stretch, [rawImage()]],
    [`${c}/${CARD.scrim}`, stretch, [solid(0, 0, 0)]],
    [`${c}/${CARD.pipBg}`, box(0, 0, 100, 10)],
    [`${c}/${CARD.pips}`, box(0, 0, 100, 10)],
    ...["Charge", ...Array.from({ length: 9 }, (_, i) => `Charge (${i + 1})`)].map((n, i): [string, RectData, UiComponent[]] => [`${c}/${CARD.pips}/${n}`, box(i * 10, 0, 8, 8), [solid(0.4, 0.7, 1)]]),
    [`${c}/${CARD.cancel}`, box(40, 40, 20, 20), [solid(1, 0, 0)]],
    [`${c}/AbilityCardWidget/Ability Content Container/Special Image`, stretch, [rawImage()]],
    [`${c}/Unit Status Container`, stretch],
    [`${c}/Buff Status Container`, stretch],
  ];
  const hand = viewWith([
    // the battlefield's press area: over the whole screen, under the cards (its group lets presses through until set up)
    [HAND.field, stretch, [{ type: "NonDrawingGraphic", enabled: true, kind: "Other", raycast: true } as UiComponent, { ...group, blocksRaycasts: false } as UiComponent]],
    [HAND.cards, box(600, 380, 380, 100), [row]],
    ...cardNodes(`${HAND.cards}/${HAND.card}`),
    [HAND.spell, box(450, 380, 100, 100), [solid(0.8, 0.5, 0.2)]],
    [`${HAND.spell}/${SPELL.image}`, stretch, [rawImage()]],
    [`${HAND.spell}/${SPELL.scrim}`, stretch, [solid(0, 0, 0)]],
    [`${HAND.spell}/${SPELL.cancel}`, box(40, 40, 20, 20), [solid(1, 0, 0)]],
    [`${HAND.spell}/${SPELL.charge}`, box(0, 90, 100, 10), [fill(0.2, 0.6, 1)]],
    [`${HAND.spell}/AbilityCardWidget/Buff Status Container`, stretch],
    [HAND.passives, stretch],
    ...cardNodes(`${HAND.passives}/${HAND.card}`),
    [HAND.granted, stretch],
    [HAND.playerAuras, stretch],
    [`${HAND.playerAuras}/${HAND.aura}`, box(0, 0, 20, 20)],
    [HAND.opponentAuras, stretch],
    [`${HAND.opponentAuras}/${HAND.aura}`, box(0, 0, 20, 20)],
  ]);
  const auto = viewWith([
    [AUTO.turnLimit, box(450, 10, 100, 40)],
    [AUTO.turnLimitLabel, stretch, [text("99")]],
    [AUTO.badConnection, box(450, 200, 100, 100), [solid(1, 0, 0)]],
    [AUTO.round, box(110, 20, 100, 40), [text("0 / 0")]],
    [AUTO.speed, box(20, 220, 80, 80), [solid(0.3, 0.3, 0.6)]],
    [AUTO.speedLabel, stretch, [text("1.5x")]],
    [AUTO.toggle, box(20, 120, 80, 80), [solid(0.3, 0.6, 0.3)]],
    [AUTO.on, box(0, 0, 20, 20), [solid(0, 1, 0)]],
    [AUTO.off, box(60, 0, 20, 20), [solid(1, 0, 0)]],
    [AUTO.autoLabel, box(0, 60, 80, 20), [text("*AUTO")]],
    [AUTO.menu, box(20, 20, 80, 80), [solid(0.5, 0.5, 0.5)]],
    ["Overlay Canvas/Button Container/ChatPreviewIconWidget", stretch],
    [AUTO.catchUp, box(20, 320, 200, 40)],
    [AUTO.catchUpLabel, stretch, [text()]],
  ]);
  const toggles = (Object.values(MENU_TOGGLES) as string[]).flatMap((t, i): [string, RectData, UiComponent[]?][] => [
    [t, box(300 + (i % 2) * 220, 160 + Math.floor(i / 2) * 60, 200, 50), [solid(0.2, 0.2, 0.3)]],
    [`${t}/BG`, box(60, 5, 80, 40), [solid(0.3, 0.3, 0.4)]],
    [`${t}/BG/On Icon`, box(0, 0, 40, 40), [solid(0.6, 0.9, 0.2)]],
    [`${t}/BG/Off Icon`, box(40, 0, 40, 40), [solid(0.5, 0.5, 0.5)]],
    [`${t}/ON Text`, box(0, 5, 60, 40), [text("ON")]],
    [`${t}/OFF Text`, box(140, 5, 60, 40), [text("OFF")]],
  ]);
  const menu = viewWith([
    [MENU.scrim, stretch, [solid(0, 0, 0)]],
    [MENU.title, box(300, 100, 400, 50), [text()]],
    ...toggles,
    [MENU.quitDisabled, box(300, 270, 400, 30), [text("FORFEIT IS CURRENTLY DISABLED")]],
    [MENU.forfeit, box(300, 300, 150, 60), [solid(0.8, 0.2, 0.2)]],
    [MENU.forfeitText, stretch, [text()]],
    [MENU.resume, box(550, 300, 150, 60), [solid(0.2, 0.8, 0.2)]],
    [MENU.resumeText, stretch, [text()]],
  ]);
  const flying = viewWith([
    [FLYING.template, centre(100, 40)],
    [`${FLYING.template}/${FLYING.group}`, stretch, [group]],
    [`${FLYING.template}/${FLYING.label}`, stretch, [text("11")]],
    [`${FLYING.template}/${FLYING.header}`, box(0, -30, 100, 30), [text("CRIT")]],
  ]);
  return { health, turn, hand, auto, menu, flying };
}

/** the views beside the HUD: the flying alert (a 300 × 60 label), the tooltip (400 × 120), the wipe */
function extraViews(): BattleExtras {
  // every node its own rect and group: these views move and fade them
  const alert = viewWith([
    [ALERT.root, centre(300, 60)],
    [ALERT.group, { ...stretch }, [{ ...group }]],
    [ALERT.bg, { ...stretch }, [solid(0, 0, 0)]],
    [ALERT.label, { ...stretch }, [text("CAST FAILED")]],
  ]);
  const pips = ["Charge", "Charge (1)", "Charge (2)"].map((n, i): [string, RectData, UiComponent[]] => [`${TIP.card}/${TIP.pips}/${n}`, box(i * 12, 0, 10, 10), [solid(0.4, 0.7, 1)]]);
  const tooltip = viewWith([
    [TIP.root, centre(400, 120), [solid(0.1, 0.1, 0.2)]],
    [TIP.card, box(10, 10, 100, 100), [solid(0.6, 0.4, 0.8)]],
    [`${TIP.card}/${TIP.image}`, { ...stretch }, [rawImage()]],
    [`${TIP.card}/${TIP.pipBg}`, box(0, 90, 100, 10)],
    [`${TIP.card}/${TIP.scrim}`, { ...stretch }, [solid(0, 0, 0)]],
    [`${TIP.card}/${TIP.pips}`, box(0, 90, 100, 10)],
    ...pips,
    [`${TIP.card}/${TIP.special}`, { ...stretch }, [rawImage()]],
    [TIP.name, box(120, 10, 270, 30), [text("*ABILITY NAME")]],
    [TIP.description, box(120, 50, 270, 60), [text("*ABILITY DESCRIPTION")]],
  ]);
  const transition = viewWith([
    [WIPE.scrim, { ...stretch }, [solid(0, 0, 0)]],
    [`${WIPE.scrim}/Trail`, box(0, 0, 60, 500), [solid(0, 0, 0)]],
    [WIPE.spinner, centre(100, 100), [{ ...group }, solid(1, 1, 1)]],
  ]);
  return { alert, tooltip, transition, failures: new Map([[3, "BATTLE_CAST_FAIL_NO_TARGET"]]) };
}

/** the victory view: banner, three stars, a rewards list, CONTINUE at (700, 400) */
function victoryView(): UiTree {
  const tree = viewWith([
    [VICTORY.label, box(300, 40, 400, 60), [text("VICTORY!")]],
    [VICTORY.stars[0]!, box(380, 110, 60, 60), [solid(1, 0.8, 0)]],
    [VICTORY.stars[1]!, box(470, 110, 60, 60), [solid(1, 0.8, 0)]],
    [VICTORY.stars[2]!, box(560, 110, 60, 60), [solid(1, 0.8, 0)]],
    [VICTORY.rewards, box(300, 200, 400, 120), [{ type: "WrappedScrollRect", enabled: true, kind: "Other", prefabRefs: { _listItem: "shared:1" } }]],
    [VICTORY.rewardsContent, stretch, [row]],
    [VICTORY.continue, box(700, 400, 200, 80), [solid(0.9, 0.7, 0.2)]],
    [VICTORY.continueText, stretch, [text()]],
    [VICTORY.daily, stretch],
    [VICTORY.collection, stretch],
    [VICTORY.progress, stretch],
    [VICTORY.next, stretch],
    [VICTORY.nextCost, stretch, [text()]],
    [VICTORY.nextIcon, stretch, [rawImage()]],
    [VICTORY.nextAttempts, stretch],
    [VICTORY.nextAttemptsLabel, stretch, [text()]],
    ...VICTORY_HIDDEN.map((h): [string, RectData, UiComponent[]] => [h.path, stretch, []]),
  ]);
  const item = ui("InventoryItemListItem", box(0, 0, 80, 100), [solid(0.3, 0.3, 0.4)]);
  for (const p of [REWARD.icon, REWARD.label, REWARD.firstTime, REWARD.firstTimeLabel, "Alert Background", "CanUseGearIndicator", "Chance Icon", "Vip Exclusive", "Boost Icon", "InventoryItemIconWidget/Overlay 1", "InventoryItemIconWidget/Overlay 2"]) {
    let at = item;
    for (const name of p.split("/")) {
      let next = at.children.find((c) => c.name === name);
      if (!next) at.children.push((next = ui(name, stretch)));
      at = next;
    }
  }
  item.find(REWARD.label).components = [text()];
  item.find(REWARD.icon).components = [rawImage()];
  tree.prefabs["shared:1"] = item;
  return tree;
}

// ---- the scripted battle --------------------------------------------------------------------------------------------

let listeners: ((r: BattleLib_UpdateResult[], catchUp: boolean) => void)[] = [];
let statusListeners: ((s: "open" | "reconnecting" | "lost" | "failed" | "closed") => void)[] = [];
let controlListeners: ((c: ControlMessage) => void)[] = [];
const sent: PlayerMessage[] = [];
const control: string[] = [];
let frameCb: ((dt: number) => void) | null = null;
/** the motion clock runs on the frames the test lets pass (no real time) */
let motionNow = 0;
motionClock.now = () => motionNow;
let ends = 0;
let pendingEnds = 0;
/** the node's stars the game server's end answers with (its updated progress) */
let recordedStars = 3n;
let screen: Screen | null = null;
/** the socket is closed (reconnecting): its send drops the message and says so, as BattleSocket.send does */
let socketClosed = false;

const fakeConnection = (): BattleConnection =>
  ({
    onResults: (cb: (r: BattleLib_UpdateResult[], c: boolean) => void) => (listeners.push(cb), () => {}),
    onControl: (cb: (c: ControlMessage) => void) => (controlListeners.push(cb), () => {}),
    onStatus: (cb: (s: "open") => void) => (statusListeners.push(cb as never), () => {}),
    send: (m: PlayerMessage) => !socketClosed && (sent.push(m), true),
    setSpeed: (s: number) => void control.push(`speed ${s}`),
    forfeit: () => void control.push("forfeit"),
    emote: (id: bigint) => void control.push(`emote ${id}`),
    close: () => void control.push("close"),
    recover: () => void control.push("recover"),
  }) as unknown as BattleConnection;

/** the game's dialog (the forfeit question) */
function dialogView(): UiTree {
  return viewWith([
    ["Overlay Canvas/Scrim", stretch, [solid(0, 0, 0)]],
    ["Overlay Canvas/Background", box(250, 150, 500, 300), [solid(0.1, 0.1, 0.2)]],
    [DIALOG.title, box(10, 10, 480, 40), [text()]],
    [DIALOG.text, box(10, 60, 480, 80), [text()]],
    [DIALOG.cancel, box(40, 200, 180, 60), [solid(0.9, 0.3, 0.4)]],
    [DIALOG.cancelText, stretch, [text()]],
    [DIALOG.confirm, box(280, 200, 180, 60), [solid(0.9, 0.8, 0.3)]],
    [DIALOG.confirmText, stretch, [text()]],
    [DIALOG_COST.button, box(280, 200, 180, 60)],
    [DIALOG_COST.label, stretch, [text()]],
    [DIALOG_COST.count, box(0, 0, 10, 10), [text()]],
    [DIALOG_COST.icon, box(0, 0, 10, 10), [rawImage()]],
    [DIALOG_COST.owned, box(0, 0, 10, 10), [text()]],
    [DIALOG_COST.ownedIcon, box(0, 0, 10, 10), [rawImage()]],
  ]);
}

function session(assets: Assets | null, loc: Loc): Session {
  const player = create(PlayerSchema, { unlockedFeatures: [26n] }); // the adventure retreat: FORFEIT is offered
  const conn = fakeSessionConnection({}, player);
  // the gamedata constants the battle reads: the catch-up after the page was away
  const constants = { battleCatchupSpeed: 3, battleCatchupDurationS: 2, battleCatchupTimeoutDurationS: 10 };
  return new Session(conn, assets ?? fakeAssets({ tables: async () => ({ constants: [constants] }), prefab: async (p: string) => (p === DIALOG_VIEW ? dialogView() : Promise.reject(new Error(`no prefab ${p}`))) }), loc);
}

function open(bootstrapBytes: Uint8Array, s: Session, load: (session: Session) => Promise<BattleLoad>, synthetic: boolean): void {
  listeners = [];
  socketClosed = false;
  statusListeners = [];
  controlListeners = [];
  sent.length = 0;
  control.length = 0;
  ends = 0;
  const app = new App(root);
  app.begin(s);
  const nav = new Nav(app);
  const stub = (name: string) => () => {
    const el = document.createElement("div");
    el.className = `screen ${name}`;
    return { el, dispose() {} };
  };
  nav.start(stub("campaign-map"));
  nav.push(stub("node-details"));
  nav.push(stub("squad-select"));
  const response = create(PveBattleStartResponseSchema, { bootstrapBytes, playerId: 1n });
  nav.push((n) => {
    screen = battleScreen(n, { ticket: { battleServer: "b:1", battleId: "B1", playerToken: "t" }, response, back: 3 }, {
      load: (ss) => load(ss),
      connect: () => fakeConnection(),
      end: async () => {
        ends++;
        if (pendingEnds < 0) return new Promise(() => {}); // never answers
        if (pendingEnds > 0) {
          pendingEnds--;
          throw new RpcFailed(ResponseCode.ERROR, RESULT_PENDING);
        }
        return create(PveBattleEndResponseSchema, { inventoryDelta: { items: [{ id: 13n, count: 250n }] }, updatedProgress: { starLevel: recordedStars } });
      },
      ...(synthetic
        ? {
            result: async (_s, won, data) => {
              const tree = victoryView();
              applyResultBindings(tree, { ...data, won, rewards: [{ itemId: 13n, icon: "", count: "250" }] }, s.loc, new Map());
              return { tree, images: new Map() };
            },
          }
        : {}),
      ticker: (cb) => ((frameCb = cb), () => (frameCb = null)),
      // the end's retries wait no real time
      timers: { setTimeout: (fn) => setTimeout(fn, 0), clearTimeout: (id) => clearTimeout(id as number) },
    });
    return screen;
  });
}

function decodeResults(base64: string): BattleLib_UpdateResult[] {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return fromBinary(BattleLib_UpdateResultListSchema, bytes).results;
}

/** two effects: 1 runs the caster up to its target (2 m short, 10 m/s), 2 jumps it to a position over the visual */
function syntheticVisuals(): BattleVisuals {
  const run: VisualSequence = {
    name: "run",
    exitDuration: 0,
    actions: [{ kind: "RunUpAction", mode: 0, time: 0, fields: { _unitGo: { role: "caster" }, _targetGo: { role: "target" }, _targetVec3: { value: null }, _offsetFromTarget: { value: 2 }, _speed: { value: 10 }, _lockYPos: { value: 1 } } }],
  };
  const back: VisualSequence = {
    name: "back",
    exitDuration: 0,
    actions: [{ kind: "ArcMoveToAction", mode: 0, time: 0, fields: { _gameObject: { role: "caster" }, _targetGameObject: { value: null }, _targetPos: { role: "targetPos" }, _duration: { role: "duration" }, _arcHeight: { value: 1 }, _easing: 0, _worldPosOffset: { value: [0, 0, 0] } } }],
  };
  return { assets: new Map([["1", "fx/run"], ["2", "fx/back"]]), sequences: new Map([["fx/run", run], ["fx/back", back]]), death: "" };
}

const battlePage = {
  /** opens the battle screen over synthetic views and no assets (the neutral floor, placeholder units); `pending`:
   *  how often the end answers RESULT_PENDING first (-1: it never answers); `recorded`: the stars the game server's
   *  end records for the node */
  synthetic(bootstrapBase64: string, pending = 0, recorded = 3): void {
    pendingEnds = pending;
    recordedStars = BigInt(recorded);
    const bytes = Uint8Array.from(atob(bootstrapBase64), (c) => c.charCodeAt(0));
    const loc = new Loc(
      new Map([
        ["BATTLE_RESULTS_VICTORY", "VICTORY!"],
        ["BATTLE_RESULTS_CONTINUE_BUTTON", "CONTINUE"],
        ["BATTLE_AUTOBATTLE_ENABLED", "{0}x"],
        ["BATTLE_UNIT_CARD_LEVEL_ABBREVIATED_FORMAT", "L{0}"],
        ["BATTLE_CAST_FAIL_ABILITY_ON_COOLDOWN_NEXT_TURN", "AVAILABLE NEXT TURN"],
        ["BATTLE_CAST_FAIL_NO_TARGET", "No Valid Target"],
        ["X_ABILBASIC_NAME", "Slash"],
        ["X_ABILBASIC_DESC", "Deals {0} damage."],
        ["BATTLE_QUIT_DIALOG_MSG", "ARE YOU SURE YOU WANT TO FORFEIT?"],
        ["BATTLE_QUIT_DIALOG_CONFIRM", "YES FORFEIT"],
        ["BATTLE_QUIT_DIALOG_CANCEL", "DON'T FORFEIT"],
      ]),
    );
    open(bytes, session(null, loc), async () => ({ hud: hudViews(), images: new Map(), icons: new Map(), arena: null, arenaFailed: "synthetic", units: new Map(), visuals: syntheticVisuals(), extras: extraViews() }), true);
  },
  /** opens the battle screen over the real content set (ARCANE_CONTENT_DIR on the dev server) */
  async real(bootstrapBase64: string): Promise<void> {
    pendingEnds = 0;
    recordedStars = 3n;
    const bytes = Uint8Array.from(atob(bootstrapBase64), (c) => c.charCodeAt(0));
    const assets = Assets.over(new Worker(new URL("./ui-real.worker.ts", import.meta.url), { type: "module" }));
    const loc = await Loc.load(async (path) => {
      const res = await fetch(`/__test_content/${path}`);
      if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
      return res.blob();
    }, "English");
    const s = session(assets, loc);
    open(bytes, s, (ss) => loadBattle(ss, fromBinary(BattleLib_BootstrapSchema, bytes)), false);
  },
  /** the server sends a frame (an UpdateResultList, base64) */
  frame(base64: string, catchUp = false): void {
    const results = decodeResults(base64);
    for (const cb of listeners) cb(results, catchUp);
  },
  /** lets `seconds` pass in frames of `step` seconds */
  async step(seconds: number, step = 0.05): Promise<void> {
    for (let t = 0; t < seconds - 1e-9; t += step) {
      motionNow += step;
      frameCb?.(step);
      await new Promise((r) => setTimeout(r, 0)); // promises (the end, the result view) settle between frames
    }
  },
  /** the main thread's time of each of `frames` frames of `step` seconds (the performance profile) */
  frameCosts(frames: number, step: number): number[] {
    const out: number[] = [];
    for (let i = 0; i < frames; i++) {
      const t = performance.now();
      motionNow += step;
      frameCb?.(step);
      out.push(performance.now() - t);
    }
    return out;
  },
  /** the page is hidden for `seconds` (the motion clock moves on, no frame is drawn), then shown again */
  away(seconds: number): void {
    const state = (v: DocumentVisibilityState) => {
      Object.defineProperty(document, "visibilityState", { value: v, configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
    };
    state("hidden");
    motionNow += seconds;
    state("visible");
  },
  /** the battle server says every player is ready: the battle runs (rc:3) */
  allReady(): void {
    for (const cb of controlListeners) cb({ code: RC.ALL_CLIENTS_READY, data: [] });
  },
  status(s: "open" | "reconnecting" | "lost" | "failed"): void {
    socketClosed = s !== "open";
    for (const cb of statusListeners) cb(s);
  },
  sent: () => sent.map((m) => JSON.parse(JSON.stringify(m, (_k, x) => (typeof x === "bigint" ? Number(x) : x)))),
  control: () => [...control],
  ends: () => ends,
  /** the screen shown now (its class) */
  shown: () => (root.firstElementChild as HTMLElement | null)?.className ?? "",
  /** the battle screen finished loading (or says why it could not) */
  ready: () => !!screen && (screen.el.dataset.ready === "true" || !!screen.el.querySelector(".status")?.textContent?.startsWith("Could")),
};

declare global {
  interface Window {
    battlePage: typeof battlePage;
  }
}
window.battlePage = battlePage;
document.title = "ready";
