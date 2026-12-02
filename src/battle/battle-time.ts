// A battle's requests on the game's time scale (motion/time-scale.ts), as the game makes them, so the battle, its
// tweens, animations and sounds all slow, speed up and stop together:
// - its base scale (1, the battle's default) from its start to its end, at the default priority, under all the others;
// - its speed (1, 1.5 or 2) while it runs, at the auto battle's priority; asked again when the speed changes, ended
//   when the battle ends;
// - the battle menu's stop (0) while the menu shows in a mode that pauses, above the speed;
// - a guide message's pause (its scale, slowing to 0 or 0 at once), above the menu;
// - the killing blow's slow motion, above the guide's: when every enemy still on the field is known to die (the
//   battle's results name a unit's death ahead of the battle's clock) and the last of those deaths is at most
//   `preS` seconds of slowed time away, the game's time runs at `scale` for `preS + postS` real seconds.
// A unit's known death time comes from the frame of results that names its death: the last result after the death
// in that frame that hits the unit (its killing blow lands then), else the death's own result.
import type { BattleLib_UpdateResult } from "../gen/serverproto_pb";
import { gameTime, TimeScalePriority, type TimeScale } from "../motion/time-scale";

/** the killing blow's slow motion (the gamedata constants' death slow motion fields) */
export interface DeathSlowMo {
  /** real seconds of slowed time before the last death */
  preS: number;
  /** real seconds of slowed time after it */
  postS: number;
  /** the time scale meanwhile */
  scale: number;
}

/** what the battle is doing this frame */
export interface BattleTimeState {
  speed: number;
  /** the menu shows in a mode that pauses */
  menuPaused: boolean;
  /** a guide message's pause scale, null: none */
  guideScale: number | null;
  ended: boolean;
  /** the battle's clock (seconds) */
  clock: number;
  /** the enemies still on the field */
  enemies: Iterable<number>;
}

/** The death times a frame of results makes known: unit id → battle clock seconds. */
export function futureDeaths(results: readonly BattleLib_UpdateResult[]): Map<number, number> {
  const out = new Map<number, number>();
  for (let i = 0; i < results.length; i++) {
    for (const unit of results[i]!.deaths) {
      let at = results[i]!.clockS;
      for (let j = results.length - 1; j > i; j--)
        if (results[j]!.damage.some((d) => d.unitId === unit)) {
          at = results[j]!.clockS;
          break;
        }
      out.set(unit, at);
    }
  }
  return out;
}

/** real seconds between the battle end's answer and the result covering the battle (its units play their victory
 *  meanwhile); the end itself is asked for as soon as the battle ends (after its end cinematic, when it has one) */
export const BATTLE_EXIT_DELAY_S = 3;

/** the battle's default time scale, asked for at its start */
export const BATTLE_DEFAULT_TIME_SCALE = 1;

export class BattleTime {
  private baseId: number;
  private speedId = 0;
  private speed = Number.NaN;
  private menuId = 0;
  private guideId = 0;
  private slowMoId = 0;
  /** real seconds the slow motion has left */
  private slowMoLeft = 0;
  private readonly deaths = new Map<number, number>();

  constructor(
    private readonly slowMo: DeathSlowMo,
    private readonly time: TimeScale = gameTime,
  ) {
    this.baseId = time.begin(BATTLE_DEFAULT_TIME_SCALE, TimeScalePriority.Default);
  }

  /** A frame of results arrived: the deaths it names ahead. */
  received(results: readonly BattleLib_UpdateResult[]): void {
    for (const [unit, at] of futureDeaths(results)) this.deaths.set(unit, at);
  }

  /** Each frame, before the battle's time passes (`realDt` real seconds since the last): the requests as they stand. */
  update(s: BattleTimeState, realDt: number): void {
    if (s.ended) this.speedId = this.end(this.speedId);
    else if (s.speed !== this.speed || !this.speedId) {
      this.end(this.speedId);
      this.speedId = this.time.begin(s.speed, TimeScalePriority.AutoBattle);
    }
    this.speed = s.speed;
    if (s.menuPaused && !this.menuId) this.menuId = this.time.begin(0, TimeScalePriority.BattleMenu);
    else if (!s.menuPaused) this.menuId = this.end(this.menuId);
    if (s.guideScale === null) this.guideId = this.end(this.guideId);
    else if (!this.guideId) this.guideId = this.time.begin(s.guideScale, TimeScalePriority.Tutorial);
    else this.time.modify(this.guideId, s.guideScale);
    this.deathCam(s, realDt);
  }

  private deathCam(s: BattleTimeState, realDt: number): void {
    if (this.slowMoId) {
      this.slowMoLeft -= realDt;
      if (this.slowMoLeft <= 0) this.slowMoId = this.end(this.slowMoId);
      return;
    }
    let last = 0;
    for (const id of s.enemies) {
      const at = this.deaths.get(id) ?? 0;
      // an enemy not known to die (or whose death is due) keeps the slow motion off
      if (at <= s.clock) return;
      last = Math.max(last, at);
    }
    const ahead = last - s.clock;
    if (ahead > 0 && ahead <= this.slowMo.scale * this.slowMo.preS) {
      this.slowMoId = this.time.begin(this.slowMo.scale, TimeScalePriority.KillingBlow);
      this.slowMoLeft = this.slowMo.preS + this.slowMo.postS;
    }
  }

  /** Ends every request (the battle screen goes). */
  dispose(): void {
    this.baseId = this.end(this.baseId);
    this.speedId = this.end(this.speedId);
    this.menuId = this.end(this.menuId);
    this.guideId = this.end(this.guideId);
    this.slowMoId = this.end(this.slowMoId);
  }

  private end(id: number): 0 {
    if (id) this.time.end(id);
    return 0;
  }
}
