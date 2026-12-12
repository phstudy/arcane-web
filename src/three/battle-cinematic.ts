// Battle cinematics: an encounter's intro (the environment's own, or the encounter's entry cinematic) and then its boss
// cinematic, each a prefab with its cameras and director (Assets.cinematic), played into the battle camera's brain: its
// cameras join the battle's, its camera shots override the battle camera while they play. An intro's target groups
// (friendlies: the local player's team; enemies; all) take the units: each of a group's placeholder members goes to a
// unit and weighs 1, the rest weigh nothing. As it starts, its music plays (as the music) and its stinger and
// character sounds; its cards and props draw in the battle's scene (cinematic-visuals.ts). The director's time runs on
// the battle's frames to its duration; then the cinematic is done. An exit or battle-end cinematic holds its last
// frame until the next cinematic starts (or the battle leaves). A boss cinematic is about a focus unit and is not played
// when the battle has none: its focus type may hide every unit, or every unit but the focus; unless it sits at the
// encounter's position it is put on the focus unit; its "unit" track plays the unit's boss intro sequence.
import { FocusType, hiddenByFocus } from "../battle/cinematic-focus";
import type { CinematicData, DirectorData, TimelineClipData, TimelineTrackData } from "../content/cinematic";
import type { VisualSequence } from "../content/visuals";
import { CameraRig } from "../cine/rig";
import { TimelinePlayer } from "../cine/timeline";
import * as THREE from "three";
import type { BattleCamera, FramedUnit } from "./battle-camera";
import { CinematicVisuals } from "./cinematic-visuals";
import type { UnityEnv } from "./unity-material";
import { sound } from "../audio/sound";
import { isPosed, onPose } from "../motion/clock";

/** where a cinematic draws (the battle's scene and its light) */
export interface CinematicStage {
  scene: THREE.Scene;
  env: UnityEnv;
}

/** how a cinematic's sounds play (src/audio: clip group keys) */
export interface CinematicAudio {
  play(key: string): void;
  playMusic(key: string): void;
}

/** the game's timeline track that hides a battle unit or triggers its animator while its clips play */
const UNIT_TRACK = "BattleCinematicUnitAnimationTrack";
const UnitMode = { Hide: 0, TriggerAnimation: 1 } as const;
/** the game's timeline track named "unit" that plays the focus unit's boss intro sequence */
const VISUAL_TRACK = "UnitVisualSequencerTimelineTrack";
const VISUAL_TRACK_NAME = "unit";

const AUDIO = { music: "_cinematicMusicClip", stinger: "_cinematicStingerClip", character: "_cinematicCharacterClip" } as const;

/** a unit's own visual sequences, played by the scene (the boss intro) */
export interface UnitVisuals {
  /** the unit's boss intro sequence; null for a unit without one */
  bossIntro(unit: number): Promise<VisualSequence | null>;
  /** plays a sequence on a unit */
  play(unit: number, sequence: VisualSequence): void;
}

/** what the battle cinematics read (Assets.cinematic) */
export interface CinematicSource {
  cinematic(bundle: string, prefab: string): Promise<CinematicData>;
}

/** a cinematic prefab by its asset name ("bundle/prefab") */
export function cinematicRef(name: string): { bundle: string; prefab: string } | null {
  const i = name.indexOf("/");
  return i > 0 ? { bundle: name.slice(0, i), prefab: name.slice(i + 1) } : null;
}

/** an intro cinematic's card lists (transforms put on the units) and the unit type it hides */
const CARDS = { player: "_playerCards", enemy: "_enemyCards" } as const;
const HIDDEN_IN_INTRO = 1;

const UNIT_GROUPS = { friendly: "_friendliesTargetGroup", enemy: "_enemiesTargetGroup", all: "_allTargetGroup" } as const;
const BOSS_SCRIPT = "BattleCinematic";
const CINEMATIC_SCRIPTS = new Set(["BattleIntroCinematic", BOSS_SCRIPT]);
const tmp = new THREE.Vector3();
const rot = new THREE.Quaternion();

class Playing {
  /** seconds into the director's timeline */
  time = 0;
  private done = false;
  /** while the motion clock is posed: the time it is shown at (that many seconds after it started, at most its end) */
  private posedAt = 0;
  private readonly unpose: () => void;

  constructor(
    /** its prefab ("bundle/prefab") */
    readonly name: string,
    readonly rig: CameraRig,
    readonly player: TimelinePlayer,
    readonly visuals: CinematicVisuals | null,
    /** keeps showing its last frame after it ends, until released */
    readonly hold: boolean,
    private readonly finished: () => void,
  ) {
    player.play();
    this.unpose = onPose((seconds) => (this.posedAt = Math.min(this.player.duration, seconds)));
  }

  get duration(): number {
    return this.player.duration;
  }

  /** one frame of the battle (before the brain runs) */
  prepare(dt: number, aspect: number): void {
    // posed (a picture compared run to run): the timeline stands at the posed time and does not end meanwhile
    if (isPosed()) {
      if (!this.done || this.hold) {
        this.player.evaluate(this.posedAt, 0);
        this.rig.prepare(0, aspect);
        this.visuals?.update(this.posedAt);
      }
      return;
    }
    const d = this.player.duration;
    this.time = Math.min(d, this.time + Math.max(0, dt));
    if (!this.done || this.hold) {
      this.player.evaluate(this.time, this.done ? 0 : dt);
      this.rig.prepare(dt, aspect);
      this.visuals?.update(this.time);
    }
    if (!this.done && this.time >= d) {
      this.done = true;
      if (!this.hold) this.release();
      this.finished();
    }
  }

  release(): void {
    this.unpose();
    this.player.stop();
    this.rig.release();
    this.visuals?.dispose();
  }
}

export class BattleCinematics {
  /** a cinematic holding its last frame */
  private holding: Playing | null = null;
  /** the cinematic playing (not yet at its end) */
  private current: Playing | null = null;

  /** the cinematic playing now: its prefab, its time and its length (seconds) */
  get playing(): { name: string; time: number; duration: number } | null {
    const p = this.current;
    return p ? { name: p.name, time: p.time, duration: p.duration } : null;
  }
  /** the unit models a cinematic's unit track hides until it lets them go */
  private readonly hidden = new Set<THREE.Object3D>();

  /** whether a cinematic hides this unit model now (the battle's own visibility must not show it) */
  hides(model: THREE.Object3D): boolean {
    return this.hidden.has(model);
  }

  constructor(
    private readonly source: CinematicSource,
    private readonly camera: BattleCamera,
    private readonly stage: CinematicStage | null = null,
    /** the local player's team (its units are the friendlies) */
    private readonly localTeam = 0,
    options: {
      audio?: CinematicAudio;
      /** a cinematic's title and subtitle (its script and fields: an intro's text keys; a boss cinematic's focus unit) */
      titles?: (script: string, fields: Record<string, unknown>, focus: number | null) => [string, string] | null;
      /** a boss cinematic's focus unit (its fields: focus type, definition list): the battle unit's id */
      focus?: (fields: Record<string, unknown>) => number | null;
      unitVisuals?: UnitVisuals;
    } = {},
  ) {
    this.audio = options.audio ?? sound;
    this.titles = options.titles ?? (() => null);
    this.focus = options.focus ?? (() => null);
    this.unitVisuals = options.unitVisuals ?? null;
  }

  private readonly focus: (fields: Record<string, unknown>) => number | null;
  private readonly unitVisuals: UnitVisuals | null;

  private readonly audio: CinematicAudio;
  private readonly titles: (script: string, fields: Record<string, unknown>, focus: number | null) => [string, string] | null;

  /** the held cinematic lets go */
  stopHolding(): void {
    const h = this.holding;
    if (!h) return;
    this.holding = null;
    this.camera.guests.delete(h);
    h.release();
  }

  /**
   * Plays a cinematic prefab; resolves when its director's timeline ends (at once when it cannot be had). `hold`: it
   * keeps its last frame after that (an exit or battle-end cinematic). `alone`: it plays by itself in its scene, outside
   * a battle (a raid's completion), so a boss cinematic needs no focus unit and stands where its prefab puts it.
   */
  async play(ref: { bundle: string; prefab: string }, hold = false, alone = false): Promise<void> {
    let data: CinematicData;
    try {
      data = await this.source.cinematic(ref.bundle, ref.prefab);
    } catch (e) {
      console.warn(`battle cinematic ${ref.bundle}/${ref.prefab}:`, e);
      return;
    }
    const comp = data.components.find((c) => CINEMATIC_SCRIPTS.has(c.script));
    const directorNode = (comp?.fields._director as { node?: number } | null | undefined)?.node;
    const director: DirectorData | undefined = data.directors.find((d) => d.node === directorNode && d.timeline) ?? data.directors.find((d) => d.timeline);
    if (!director?.timeline) return;
    // in a battle, a boss cinematic with no focus unit is not played
    let focus: FramedUnit | null = null;
    if (comp?.script === BOSS_SCRIPT && !alone) {
      const id = this.focus(comp.fields);
      focus = id === null ? null : ([...this.camera.units()].find((u) => u.id === id) ?? null);
      if (!focus) {
        console.warn(`battle cinematic ${ref.bundle}/${ref.prefab}: no focus unit of type ${String(comp.fields._focusType ?? 0)}`);
        return;
      }
    }
    const rig = new CameraRig(data.rig, { brain: this.camera.rig.brain, shake: this.camera.shake });
    if (comp?.fields._useEncounterPosition) {
      rig.nodes[0]!.position.set(0, 0, 0);
      rig.nodes[0]!.rotation.identity();
    } else if (focus) {
      // at the focus unit: where its references put cinematics, else where it stands
      const p = focus.model.refs?.cinematicPosition(tmp) ? tmp : tmp.copy(focus.model.object3d.position);
      rig.nodes[0]!.position.set(-p.x, p.y, p.z);
    }
    const away = comp ? this.setUnits(rig, data, comp.fields, comp.script === "BattleIntroCinematic") : [];
    const hiding = comp && focus ? this.hideByFocus(comp.fields, focus) : [];
    const intro = focus && director.timeline.tracks.some((t) => t.script === VISUAL_TRACK && t.name === VISUAL_TRACK_NAME) ? ((await this.unitVisuals?.bossIntro(focus.id)) ?? null) : null;
    if (focus && !intro && director.timeline.tracks.some((t) => t.script === VISUAL_TRACK)) console.warn(`battle cinematic ${ref.bundle}/${ref.prefab}: the focus unit has no boss intro`);
    this.stopHolding();
    const player = new TimelinePlayer(director, rig, data.clips, { clip: this.unitTracks(director, focus, intro) });
    let visuals: CinematicVisuals | null = null;
    if (this.stage && data.scene) {
      try {
        visuals = new CinematicVisuals(data, rig, this.stage.env);
        this.stage.scene.add(visuals.arena.object3d);
      } catch (e) {
        console.warn(`battle cinematic ${ref.bundle}/${ref.prefab} draws nothing:`, e);
      }
    }
    // its title and subtitle on its 3D labels (a boss cinematic's: the focus unit's it plays at)
    const words = comp && visuals ? this.titles(comp.script, comp.fields, focus?.id ?? null) : null;
    if (words && visuals) {
      const label = (k: string) => (comp!.fields[k] as { text?: number } | null | undefined)?.text;
      const title = label("_text");
      const subtitle = label("_subtitleText");
      if (title !== undefined) visuals.texts[title]?.setText(words[0]);
      if (subtitle !== undefined) visuals.texts[subtitle]?.setText(words[1]);
    }
    // its music and sounds as it starts
    const keyOf = (k: string) => (comp?.fields[k] as { key?: string } | null | undefined)?.key;
    const music = keyOf(AUDIO.music);
    if (music) this.audio.playMusic(music);
    for (const k of [AUDIO.stinger, AUDIO.character]) {
      const key = keyOf(k);
      if (key) this.audio.play(key);
    }
    await new Promise<void>((resolve) => {
      const p = new Playing(`${ref.bundle}/${ref.prefab}`, rig, player, visuals, hold, () => {
        if (this.current === p) this.current = null;
        // the units the intro hid come back
        for (const u of away) {
          this.hidden.delete(u.model.object3d);
          u.model.object3d.visible = true;
        }
        // the units the focus hid go back as they were
        for (const h of hiding) {
          this.hidden.delete(h.object);
          h.object.visible = h.was;
        }
        if (hold) this.holding = p;
        else this.camera.guests.delete(p);
        resolve();
      });
      this.current = p;
      this.camera.guests.add(p);
    });
  }

  /**
   * The unit tracks: each is bound to a unit of its side (friendly: the local team), in the order the tracks come; a
   * hide clip hides its unit while it plays, a trigger clip sets its animator trigger as it starts.
   */
  private unitTracks(director: DirectorData, focus: FramedUnit | null, intro: VisualSequence | null): (track: TimelineTrackData, clip: TimelineClipData, on: boolean) => void {
    const units = [...this.camera.units()];
    const sides = [units.filter((u) => u.team === this.localTeam), units.filter((u) => u.team !== this.localTeam)];
    const bound = new Map<TimelineTrackData, FramedUnit>();
    const next = [0, 0];
    for (const t of director.timeline?.tracks ?? []) {
      if (t.script !== UNIT_TRACK) continue;
      const side = Number(t.fields?._unitType ?? 0) === 0 ? 0 : 1;
      const u = sides[side]![next[side]!++];
      if (u) bound.set(t, u);
    }
    return (track, clip, on) => {
      // the "unit" track's clip starts the focus unit's boss intro
      if (track.script === VISUAL_TRACK) {
        if (on && focus && intro && track.name === VISUAL_TRACK_NAME) this.unitVisuals?.play(focus.id, intro);
        return;
      }
      const u = bound.get(track);
      if (!u) return;
      const t = (clip.fields?._template ?? {}) as { _mode?: number; _animatorTriggerName?: string };
      if (Number(t._mode ?? 0) === UnitMode.Hide) {
        const o = u.model.object3d;
        if (on) this.hidden.add(o);
        else this.hidden.delete(o);
        o.visible = !on;
      }
      else if (on && t._animatorTriggerName) u.animator?.setTrigger(t._animatorTriggerName);
    };
  }

  /** a boss cinematic's focus type hides units while it plays (every unit, or every one but the focus) */
  private hideByFocus(fields: Record<string, unknown>, focus: FramedUnit): { object: THREE.Object3D; was: boolean }[] {
    const units = [...this.camera.units()];
    const ids = new Set(hiddenByFocus(units.map((u) => u.id), focus.id, Number(fields._focusType ?? FocusType.Boss), Boolean(fields._hideAllExceptFocus)));
    const out: { object: THREE.Object3D; was: boolean }[] = [];
    for (const u of units) {
      const o = u.model.object3d;
      if (!ids.has(u.id) || this.hidden.has(o)) continue;
      out.push({ object: o, was: o.visible });
      this.hidden.add(o);
      o.visible = false;
    }
    return out;
  }

  /** the units go into the cinematic's target groups (an intro's friendlies, enemies, all) */
  private setUnits(rig: CameraRig, data: CinematicData, fields: Record<string, unknown>, intro: boolean): FramedUnit[] {
    const units = [...this.camera.units()];
    // an intro hides the local side's units of type 1 while it plays (they are not among the friendlies)
    const away = intro ? units.filter((u) => u.team === this.localTeam && u.unitType === HIDDEN_IN_INTRO) : [];
    const friendly = units.filter((u) => u.team === this.localTeam && !away.includes(u));
    const enemy = units.filter((u) => u.team !== this.localTeam);
    const fill = (field: string, list: FramedUnit[]) => {
      const node = (fields[field] as { node?: number } | null | undefined)?.node;
      const gi = data.rig.groups.findIndex((g) => g.node === node);
      if (gi < 0) return;
      const g = data.rig.groups[gi]!;
      const group = rig.groups[gi]!;
      g.members.forEach((m, i) => {
        const member = group.members.find((x) => x.target === rig.poses[m.node]);
        if (!member) return;
        const u = list[i];
        member.weight = u ? 1 : 0;
        if (!u || m.node < 0) return;
        rig.nodes[m.node]!.active = true;
        rig.placeNodes();
        const p = u.model.object3d.position;
        rig.setWorld(m.node, tmp.set(-p.x, p.y, p.z), rot.copy(rig.poses[m.node]!.rotation));
      });
    };
    fill(UNIT_GROUPS.friendly, friendly);
    fill(UNIT_GROUPS.enemy, enemy);
    fill(UNIT_GROUPS.all, [...friendly, ...enemy]);
    if (intro) {
      // the intro's cards go where the units stand: the player's on the friendlies, the enemy's on the enemies
      const cards = (field: string, list: FramedUnit[]) =>
        ((fields[field] ?? []) as ({ node?: number } | null)[]).forEach((c, i) => {
          const n = c?.node;
          const u = list[i];
          if (n === undefined || !u) return;
          rig.placeNodes();
          const p = u.model.object3d.position;
          rig.setWorld(n, tmp.set(-p.x, p.y, p.z), rot.copy(rig.poses[n]!.rotation));
        });
      cards(CARDS.player, friendly);
      cards(CARDS.enemy, enemy);
    }
    for (const u of away) {
      this.hidden.add(u.model.object3d);
      u.model.object3d.visible = false;
    }
    return away;
  }
}
