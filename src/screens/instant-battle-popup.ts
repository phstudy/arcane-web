// The auto-win popup (ui_view_instantbattleview) over a screen, the same for every place that offers an instant
// battle: a campaign battle (the node details' AUTO-WIN, an item find row's) and a limited time event's tier. Its run
// buttons follow the context: without an attempt limit AUTO xN for the gamedata's smallest and increased counts and
// AUTO MAX; with one (an Elite battle, an event) one battle and every attempt left, and REFRESH ATTEMPTS once none is
// left. A run the player cannot pay says the cost item's shortage text, else it goes out once (the context's
// requests) and the popup lists what the run won; a run that levels the player up shows the level-up popup over it.
// Its close button or a tap outside its window closes it.
import { create } from "@bufbuild/protobuf";
import type { Session } from "../app";
import {
  InstantBattleEventRequestSchema,
  InstantBattleTowerEventRequestSchema,
  InstantBattleTowerEventResponseSchema,
  InstantBattleEventResponseSchema,
  InstantBattleRequestSchema,
  InstantBattleResponseSchema,
  InventoryDeltaSchema,
  type Event,
  type EventTier,
  type InventoryDelta,
  type Player,
  type PlayerLevelUp,
} from "../gen/serverproto_pb";
import { statusOf } from "./events-data";
import { ATTEMPT_TABLES, attemptsOf } from "./attempt-refresh-popup";
import { identMsg, type Ident } from "./campaign-data";
import { LIGHT_SCRIM_AT_ONCE, sendOnce, type Sender } from "../server-requests";
import { imageKey, type UiNode, type UiTree } from "../ui/tree";
import { locateIcons } from "./bind";
import { applyInstantBindings, cappedButtons, INSTANT, INSTANT_VIEW, instantTexts, runButtonAt, runButtons, runRewards, runTap, type RunButton } from "./instant-battle";
import { PopupLayer, type PopupHost } from "./popup-layer";
import type { Reward } from "./reward-items";
import { sceneImages } from "./view-canvas";
import { serverNow } from "../net/server-clock";

declare global {
  interface Window {
    /** the auto-win popup while it is open (any screen's), on pages opened with ?e2e */
    __arcaneInstant?: ReturnType<typeof instantTexts> & { busy: boolean };
  }
}

/** the tables the popup reads (run counts, the cost item, the rewards) */
const TABLES = ["inventoryItem", "constants"];

/** what the popup needs of its screen */
export interface InstantHost extends PopupHost {
  hitsIn(i: number, x: number, y: number): UiNode[];
  notice(text: string): void;
  log(e: unknown): void;
  /** a run levelled the player up: the level-up popup over the rewards */
  levelUp(up: PlayerLevelUp, from: number): void;
  /** what the popup shows changed (the end-to-end hooks) */
  changed?(): void;
}

/** where the battles are played: a campaign battle or an event tier */
export interface InstantContext {
  /** the request lock's key of the runs */
  key: string;
  /** the entry cost per battle (null: none) */
  cost: { itemId: number; count: number } | null;
  costIcon: string;
  /** the attempts left now (undefined: the battle has no attempt limit) */
  attempts(player: Player): Promise<number | undefined>;
  /** plays `count` battles (inside the request lock), applies the answers to the player: what they granted */
  run(send: Sender, count: number): Promise<InventoryDelta | undefined>;
  /** REFRESH ATTEMPTS (an attempt-limited context with none left) */
  refresh?(): void;
  /** when the next battle may start (seconds since the epoch; none or past: no cooldown) */
  nextBattleAt?(player: Player): number | null;
  /** the clock (seconds since the epoch) */
  now?(): number;
}

const held = (player: Player, itemId: number) => player.itemInventory.filter((i) => Number(i.id) === itemId).reduce((n, i) => n + i.count, 0n);

/**
 * A cooldown's timer after it showed: each `later` step binds the time left (`show`, false once the popup is gone),
 * until it reaches 0, where it stays (the timer then says the reset is now).
 */
export function countDown(next: number, now: () => number, show: (left: number) => boolean, later: (step: () => void) => void): void {
  later(() => {
    const left = Math.max(0, next - now());
    if (show(left) && left > 0) countDown(next, now, show, later);
  });
}

export class InstantBattlePopup {
  private readonly layer: PopupLayer;
  private rewards: Reward[] | null = null;
  private buttons: RunButton[] = [];
  /** the cooldown timer's next tick */
  private tick: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly session: Session,
    private readonly host: InstantHost,
    private readonly ctx: InstantContext,
  ) {
    this.layer = new PopupLayer(host);
  }

  get tree(): UiTree | null {
    return this.layer.tree;
  }

  /** a run button's press is being handled (its cost checked, its run out, its rewards bound) */
  private pressing = false;

  /** a run is out */
  get busy(): boolean {
    return this.session.requests.has(this.ctx.key);
  }

  async open(): Promise<void> {
    const tree = await this.session.assets.prefab(INSTANT_VIEW);
    this.rewards = null;
    this.buttons = [];
    this.layer.open(tree, await sceneImages(this.session.assets, [tree]));
    await this.bind();
  }

  close(): void {
    if (this.tick) clearTimeout(this.tick);
    this.tick = null;
    this.layer.close();
    this.host.changed?.();
  }

  /** binds the popup from the player now (a screen calls it after a change the popup shows, e.g. attempts bought) */
  async bind(): Promise<void> {
    const tree = this.tree;
    const scene = this.host.scene;
    if (!tree || !scene) return;
    const [gd, player] = await Promise.all([this.session.gamedata(...TABLES), this.session.player()]);
    const icons = await locateIcons(this.session.assets, [...(this.ctx.costIcon ? [this.ctx.costIcon] : []), ...(this.rewards ?? []).map((r) => r.icon)]);
    for (const ref of icons.values()) if (!scene.images.has(imageKey(ref))) scene.images.set(imageKey(ref), await this.session.assets.image(ref.bundle, ref.pathId));
    const attempts = await this.ctx.attempts(player);
    const per = this.ctx.cost?.count ?? 0;
    this.buttons = attempts !== undefined ? cappedButtons(this.session.loc, per, attempts) : runButtons(gd, this.session.loc, per, this.ctx.cost ? held(player, this.ctx.cost.itemId) : 0n);
    // the next battle's cooldown: shown while it is ahead; its timer then counts down each second and, run out, says
    // the reset is now (the popup stays as it is until it is bound again)
    const now = this.ctx.now?.() ?? serverNow();
    const next = this.ctx.nextBattleAt?.(player) ?? null;
    const cooldownLeft = next !== null && next > now ? next - now : undefined;
    const data = { buttons: this.buttons, costIcon: this.ctx.cost ? this.ctx.costIcon : null, rewards: this.rewards, ...(attempts !== undefined ? { attempts } : {}) };
    if (this.tick) clearTimeout(this.tick);
    this.tick = null;
    applyInstantBindings(tree, { ...data, ...(cooldownLeft !== undefined ? { cooldownLeft } : {}) }, icons, this.session.loc);
    if (next !== null && cooldownLeft !== undefined) this.countDown(tree, next, (left) => applyInstantBindings(tree, { ...data, cooldownLeft: left }, icons, this.session.loc));
    this.host.invalidate();
    this.host.changed?.();
  }

  /** the cooldown timer: bound again each second until it reaches 0 */
  private countDown(tree: UiTree, next: number, apply: (left: number) => void): void {
    countDown(next, () => this.ctx.now?.() ?? serverNow(), (left) => {
      if (this.tree !== tree) return false;
      apply(left);
      this.host.invalidate();
      return true;
    }, (step) => {
      this.tick = setTimeout(() => {
        this.tick = null;
        step();
      }, 1000);
    });
  }

  /** what the popup shows (tests and the end-to-end hooks), null while closed */
  texts(): (ReturnType<typeof instantTexts> & { busy: boolean }) | null {
    return this.tree ? { ...instantTexts(this.tree), busy: this.busy } : null;
  }

  /** a tap: true when the popup was open (it took the tap) */
  tap(x: number, y: number): boolean {
    const tree = this.tree;
    const scene = this.host.scene;
    if (!tree || !scene) return false;
    const on = this.host.hitsIn(scene.trees.lastIndexOf(tree), x, y);
    const root = tree.root;
    if (root.find(INSTANT.refresh).active && on.includes(root.find(INSTANT.refresh))) {
      this.ctx.refresh?.();
      return true;
    }
    const i = runButtonAt(tree, on);
    if (i >= 0 && !root.find(INSTANT.cooldown).active) {
      // one press at a time: from the tap until the popup shows what the run brought (the request lock alone leaves a
      // second tap free before the request goes out and after its answer, while the popup still offers the run)
      if (!this.busy && !this.pressing) {
        this.pressing = true;
        void this.press(i)
          .catch((e: unknown) => this.host.log(e))
          .finally(() => (this.pressing = false));
      }
      return true;
    }
    if (on.includes(root.find(INSTANT.close)) || !on.includes(root.find(INSTANT.window))) this.close();
    return true;
  }

  /** a run button: the run, or the cost item's shortage */
  private async press(i: number): Promise<void> {
    const button = this.buttons[i];
    if (!button) return;
    const cost = this.ctx.cost;
    if (cost) {
      const [gd, player] = await Promise.all([this.session.gamedata(...TABLES), this.session.player()]);
      const did = runTap(gd, this.session.loc, button, cost, held(player, cost.itemId));
      if (did.kind === "short") return this.host.notice(did.text);
    } else if (button.count <= 0) return;
    await this.run(button.count);
  }

  /** a run of `count` battles: once, through the session's request lock */
  private async run(count: number): Promise<void> {
    let levelUp: { up: PlayerLevelUp; from: number } | null = null;
    try {
      const got = await sendOnce(this.session, this.ctx.key, LIGHT_SCRIM_AT_ONCE, async (send) => {
        this.host.changed?.();
        const from = Number((await this.session.player()).level);
        const delta = await this.ctx.run(send, count);
        this.rewards = runRewards(delta, await this.session.gamedata(...TABLES));
        if (delta?.playerLevelUp) levelUp = { up: delta.playerLevelUp, from };
      });
      if (got === "busy") return;
    } catch (e) {
      this.host.log(e);
    }
    await this.bind();
    const lv = levelUp as { up: PlayerLevelUp; from: number } | null;
    if (lv) this.host.levelUp(lv.up, lv.from);
  }
}

/**
 * A campaign battle's runs (instant_battle, all of them in one request): its entry cost, its daily attempts when it
 * limits them (an Elite battle), `refresh` for REFRESH ATTEMPTS.
 */
export function campaignInstant(session: Session, ident: Ident, cost: { itemId: number; count: number } | null, costIcon: string, refresh: () => void, now: () => number = serverNow): InstantContext {
  return {
    key: `instant battle ${ident.campaignId}:${ident.mapIndex}:${ident.nodeIndex}:${ident.battleIndex}`,
    cost,
    costIcon,
    attempts: async (player) => attemptsOf(await session.gamedata(...ATTEMPT_TABLES), player, ident, now())?.remaining,
    run: async (send, count) => {
      const res = await send.call("instant_battle", create(InstantBattleRequestSchema, { campaignIdentifier: identMsg(ident), numBattles: BigInt(count) }), InstantBattleResponseSchema);
      await session.applyPlayer({ ...(res.inventoryDelta ? { delta: res.inventoryDelta } : {}), ...(res.updatedProgress ? { campaignProgress: [res.updatedProgress] } : {}) });
      return res.inventoryDelta;
    },
    refresh,
  };
}

/** Plays one battle of an event tier (instant_battle_event) and applies the answer: what it granted. */
export async function eventInstantBattle(session: Session, send: Sender, e: Event, tier: EventTier): Promise<InventoryDelta | undefined> {
  const res = await send.call("instant_battle_event", create(InstantBattleEventRequestSchema, { eventId: { eventContentId: e.contentId, tierIndex: tier.id?.tierIndex ?? 0n }, numBattles: 1n }), InstantBattleEventResponseSchema);
  await session.applyPlayer({ ...(res.inventoryDelta ? { delta: res.inventoryDelta } : {}), ...(res.updatedStatus ? { eventStatuses: [res.updatedStatus] } : {}) });
  return res.inventoryDelta;
}

/** Several answers' grants as one: each item's counts added up (in the order first granted), the last level-up. */
export function sumDeltas(deltas: readonly (InventoryDelta | undefined)[]): InventoryDelta {
  const out = create(InventoryDeltaSchema, {});
  const byId = new Map<bigint, (typeof out.items)[number]>();
  for (const d of deltas) {
    for (const item of d?.items ?? []) {
      const had = byId.get(item.id);
      if (had) had.count += item.count;
      else {
        const copy = { ...item };
        byId.set(item.id, copy);
        out.items.push(copy);
      }
    }
    if (d?.playerLevelUp) out.playerLevelUp = d.playerLevelUp;
  }
  return out;
}

/**
 * A limited time event tier's runs: one battle per request (instant_battle_event), as many requests as the run's
 * battles, their grants added up; the attempts left are the event's (its status, else its limit); `refresh` for
 * REFRESH ATTEMPTS.
 */
export function eventInstant(session: Session, e: Event, tier: EventTier, costIcon: string, refresh: () => void): InstantContext {
  const node = tier.battleNode;
  return {
    key: `event instant ${e.contentId}/${tier.id?.tierIndex ?? 0n}`,
    cost: node?.entryCostId && node.entryCostCount ? { itemId: Number(node.entryCostId), count: Number(node.entryCostCount) } : null,
    costIcon,
    attempts: async (player) => Number(statusOf(player, e.contentId)?.battlesRemaining ?? e.battleLimit),
    nextBattleAt: (player) => Number(statusOf(player, e.contentId)?.nextBattleCooldownTimestamp ?? 0n) || null,
    run: async (send, count) => {
      const got: (InventoryDelta | undefined)[] = [];
      for (let i = 0; i < count; i++) got.push(await eventInstantBattle(session, send, e, tier));
      return sumDeltas(got);
    },
    refresh,
  };
}

/**
 * An event tower floor already won, replayed instantly (instant_battle_tower_event: the tower, the floor's index, the
 * battles in one request): the floor's entry cost (the tower event energy), no attempt limit.
 */
export function towerEventInstant(session: Session, tower: { towerId: bigint; mapId: bigint }, nodeIndex: number, cost: { itemId: number; count: number } | null, costIcon: string): InstantContext {
  return {
    key: `tower instant ${tower.towerId}/${tower.mapId}/${nodeIndex}`,
    cost,
    costIcon,
    attempts: async () => undefined,
    run: async (send, count) => {
      const res = await send.call("instant_battle_tower_event", create(InstantBattleTowerEventRequestSchema, { towerId: tower, nodeId: BigInt(nodeIndex), numBattles: BigInt(count) }), InstantBattleTowerEventResponseSchema);
      await session.applyPlayer(res.inventoryDelta ? { delta: res.inventoryDelta } : {});
      return res.inventoryDelta;
    },
  };
}
