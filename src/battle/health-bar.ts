// How a unit's health bar reacts to a change of its health, as the original's bar does (on the real, unscaled clock):
//
// - The health fill shows the new health at once. Its colour is the gamedata's by health (the high colour from the
//   high share, the medium one from the medium share, else the low one), except for 0.15 s after a loss, when it shows
//   the bar's damage flash colour.
// - A loss queues its new health for the damage drain: the drain fill (behind the health fill) shows the health before
//   the loss, holds 0.35 s, then runs down to the queued health over 0.2 s; the next queued loss drains on from there
//   (holding again unless still more are queued), and when the queue is empty the drain fill goes back to 0.
// - A gain queues its new health for the heal fill: the heal fill shows the band from the health before the gain up to
//   the new health, its lower end rising to the new health over 0.25 s; the next queued gain fills on from there, and
//   when the queue is empty the heal fill hides.
// - Set at once (a new encounter, a bar shown again): queues are dropped and every fill shows the health.

/** seconds the drain holds before it runs down, and how long it runs */
const DRAIN_HOLD_S = 0.35;
const DRAIN_S = 0.2;
/** seconds the health fill flashes after a loss */
const FLASH_S = 0.15;
/** seconds a heal fill takes to close */
const HEAL_S = 0.25;

export type Rgba = readonly [number, number, number, number];

/** the gamedata's health bar colours and the shares they start at */
export interface HealthColors {
  high: Rgba;
  medium: Rgba;
  low: Rgba;
  highFrom: number;
  mediumFrom: number;
}

/** The health colour of a share of health. */
export function healthColor(c: HealthColors, share: number): Rgba {
  return c.highFrom <= share ? c.high : c.mediumFrom <= share ? c.medium : c.low;
}

/** The gamedata constants' health bar colours (0–255 channels, alpha 0–1); null when the constants lack them. */
export function healthColors(constants: Record<string, unknown>): HealthColors | null {
  const rgba = (v: unknown): Rgba | null => {
    if (!v || typeof v !== "object") return null;
    const c = v as { r?: number; g?: number; b?: number; a?: number };
    return [(c.r ?? 0) / 255, (c.g ?? 0) / 255, (c.b ?? 0) / 255, c.a ?? 1];
  };
  const high = rgba(constants.unitHealthColorHigh);
  const medium = rgba(constants.unitHealthColorMedium);
  const low = rgba(constants.unitHealthColorLow);
  const highFrom = constants.unitHealthHigh;
  const mediumFrom = constants.unitHealthMedium;
  if (!high || !medium || !low || typeof highFrom !== "number" || typeof mediumFrom !== "number") return null;
  return { high, medium, low, highFrom, mediumFrom };
}

const IDLE = 0;
const HOLD = 1;
const RUN = 2;

export class HealthBarReact {
  /** the health fill */
  health = 1;
  /** the drain fill (behind the health fill) */
  drain = 0;
  /** the heal fill's band: from `healFrom` up to `healTo`, shown while `healShown` */
  healFrom = 0;
  healTo = 0;
  healShown = false;
  /** the health fill shows the damage flash colour */
  flashing = false;

  private last = 1;
  private flashFor = 0;
  private drainState = IDLE;
  private drainStart = 0;
  private drainFor = 0;
  private readonly drainQueue: number[] = [];
  private healing = false;
  private healStart = 0;
  private healFor = 0;
  private readonly healQueue: number[] = [];

  /** The unit's health share changed (`immediate`: shown at once, as a reset). */
  set(share: number, immediate = false): void {
    this.health = share;
    if (immediate) {
      this.drainQueue.length = 0;
      this.healQueue.length = 0;
      this.drainState = IDLE;
      this.drainFor = 0;
      this.healing = false;
      this.flashFor = 0;
      this.flashing = false;
      this.drain = share;
      this.healFrom = share;
      this.healTo = share;
      this.healShown = false;
    } else if (share < this.last) {
      this.flashFor = FLASH_S;
      this.flashing = true;
      this.drainQueue.push(share);
      if (this.drainState === IDLE) this.startDrain(this.last);
    } else if (share > this.last) {
      this.healQueue.push(share);
      if (!this.healing) this.startHeal(this.last);
    }
    this.last = share;
  }

  /** Lets `dt` seconds of real time pass. */
  tick(dt: number): void {
    if (this.flashFor > 0) {
      this.flashFor -= dt;
      this.flashing = this.flashFor > 0;
    }
    this.tickDrain(dt);
    this.tickHeal(dt);
  }

  private startDrain(from: number): void {
    this.drainStart = from;
    this.drain = from;
    this.drainFor = this.drainQueue.length > 1 ? 0 : DRAIN_HOLD_S;
    this.drainState = HOLD;
  }

  private tickDrain(dt: number): void {
    if (this.drainState === IDLE) return;
    this.drainFor -= dt;
    if (this.drainState === HOLD) {
      if (this.drainFor <= 0) {
        this.drainFor = DRAIN_S;
        this.drainState = RUN;
      }
      return;
    }
    const to = this.drainQueue[0]!;
    this.drain = lerp01(this.drainStart, to, 1 - this.drainFor / DRAIN_S);
    if (this.drainFor > 0) return;
    this.drain = to;
    this.drainQueue.shift();
    if (this.drainQueue.length) this.startDrain(to);
    else {
      this.drain = 0;
      this.drainFor = 0;
      this.drainState = IDLE;
    }
  }

  private startHeal(from: number): void {
    if (!this.healQueue.length) return;
    this.healStart = from;
    this.healFrom = from;
    this.healTo = this.healQueue[0]!;
    this.healing = true;
    this.healFor = HEAL_S;
    this.healShown = true;
  }

  private tickHeal(dt: number): void {
    if (!this.healing) return;
    this.healFor -= dt;
    if (this.healFor > 0) {
      this.healFrom = lerp01(this.healStart, this.healTo, 1 - this.healFor / HEAL_S);
      return;
    }
    const to = this.healQueue.shift()!;
    if (this.healQueue.length) this.startHeal(to);
    else {
      this.healing = false;
      this.healShown = false;
    }
  }
}

/** the engine's lerp: t held within 0..1 */
function lerp01(a: number, b: number, t: number): number {
  return a + (b - a) * Math.min(1, Math.max(0, t));
}
