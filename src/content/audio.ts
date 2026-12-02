// Sound as plain data (worker side): an AudioClip as a file the browser decodes (unity/fsb5.ts), a clip group (the
// playable unit: its clips and how one is picked, volume, pitch and pan ranges, fades, mixer group, limits, backup
// loop) and an audio mixer (its groups' tree and volumes, its snapshots, the parameters it exposes). Everything is
// addressed by a key "<bundle>:<path id>", as a prefab's sound hooks and the effect sequences name them.
import { playableAudio, type PlayableAudio, type VorbisSetup } from "../unity/fsb5";
import type { SerializedFile } from "../unity/serialized";
import type { PPtr, Resolved, World } from "./world";
import { CODE_CLICK, type SoundHook } from "../ui/tree";

/** where an audio asset is: "<bundle>:<path id>" */
export type AudioKey = string;

export interface AudioClipData extends PlayableAudio {
  name: string;
  /** seconds */
  length: number;
}

/** an AnimationCurve's keys: time, value, in slope, out slope (four numbers each) */
export type CurveKeys = number[];

export interface AudioGroupData {
  name: string;
  /** clip keys (null: a missing clip) and their weights */
  clips: { clip: AudioKey | null; weight: number }[];
  /** 0 random, 1 in sequence */
  type: number;
  randomRepeatLimit: number;
  /** 0 from the beginning, 1 at a random time, 2 at one of `startTimes` */
  startTimeType: number;
  startTimes: number[];
  /** 0 low, 1 medium, 2 high: who may take a voice from whom */
  priority: number;
  limitCount: number;
  /** 0 a play over the limit is dropped, 1 the oldest stops */
  limitType: number;
  maxLoopCount: number;
  backupLoop: AudioKey | null;
  fadeInFromBackupLoop: CurveKeys;
  fadeOutToBackupLoop: CurveKeys;
  delay: [number, number];
  fadeIn: CurveKeys;
  fadeOut: CurveKeys;
  /** the mixer group it plays into (null: the mixer's fallback group) */
  mixerGroup: AudioKey | null;
  /** the mixer that group belongs to */
  mixer: AudioKey | null;
  loop: boolean;
  volume: [number, number];
  pitch: [number, number];
  pan: [number, number];
  /** follows the game's time scale (pitch and fade time) */
  timeScaled: boolean;
  /** 0 flat (2D) … 1 placed in the world (3D) when played from an object */
  spatialBlend: number;
  /** how a placed sound fades with distance: 0 logarithmic, 1 linear, 2 the source's own curve */
  rolloff: number;
  /** the distances it fades between */
  distance: [number, number];
  /** the spread angle of a placed sound (degrees) */
  spread: number;
}

export interface AudioMixerData {
  name: string;
  /** in the mixer's order, the master first; `volume`: the parameter holding its volume (dB) */
  groups: { key: AudioKey; name: string; parent: number; volume: number }[];
  /** each snapshot's value of every parameter (volumes in dB, effects' parameters, sends' levels) */
  snapshots: { name: string; values: number[] }[];
  /** the snapshot it starts in */
  start: number;
  /** exposed parameter name → the group whose volume it sets (e.g. "music_vol") */
  exposed: Record<string, number>;
  /** each group's effects in its chain's order (the mixer's effect list) */
  effects: MixerEffect[];
}

/**
 * An effect in a mixer group's chain. `kind`: the group's own volume ("volume"), a send of the signal at that point
 * to a duck effect's side chain ("send", `target` the duck's index in `effects`, `level` the parameter of the send's
 * level in dB), a volume ducked by the signal sent to it ("duck"), a low pass filter or a compressor; anything else
 * is "other" (passed through). `params`: its parameters' indices in the snapshots' values.
 */
export interface MixerEffect {
  group: number;
  kind: "volume" | "send" | "duck" | "lowpass" | "compressor" | "other";
  params: number[];
  target: number;
  level: number;
}

/** the mixer's effect type numbers: its own (negative) and the sound engine's built-in effects it uses */
const EFFECT_KIND: Record<number, MixerEffect["kind"]> = { [-2]: "volume", [-3]: "send", [-5]: "duck", 3: "lowpass", 16: "compressor" };
const NONE = 0xffffffff;

const AUDIO_CLIP = 83;
const AUDIO_MIXER_GROUP = 243;

function locate(world: World, key: AudioKey): Resolved {
  const at = key.lastIndexOf(":");
  return world.locate(key.slice(0, at), BigInt(key.slice(at + 1)));
}

const keyOf = (world: World, at: Resolved): AudioKey => `${world.bundleOf(at.sf)}:${at.pathId}`;

/** the key of the audio object (clip group, mixer, ...) a reference points at; null for none */
export const audioRef = (world: World, sf: SerializedFile, p: unknown): AudioKey | null => {
  const at = p && typeof p === "object" && "pathId" in p ? world.resolve(sf, p as PPtr) : null;
  return at ? keyOf(world, at) : null;
};

/** An AudioClip as a file the browser decodes (Ogg Vorbis or WAV). */
export function extractAudioClip(world: World, key: AudioKey, setups: () => Map<number, VorbisSetup>): AudioClipData {
  const at = locate(world, key);
  if (at.sf.objects.get(at.pathId)?.classId !== AUDIO_CLIP) throw new Error(`${key} is not an AudioClip`);
  const t = world.read(at.sf, at.pathId);
  const res = t.m_Resource as { m_Source: string; m_Offset: bigint | number; m_Size: bigint | number };
  const file = world.resource(res.m_Source);
  if (!file) throw new Error(`audio clip ${String(t.m_Name)}: resource file ${res.m_Source} is not loaded`);
  const from = Number(res.m_Offset);
  const bank = file.subarray(from, from + Number(res.m_Size));
  return { name: String(t.m_Name ?? ""), length: Number(t.m_Length ?? 0), ...playableAudio(bank, setups) };
}

const curve = (c: unknown): CurveKeys => ((c as { m_Curve?: { time: number; value: number; inSlope: number; outSlope: number }[] } | undefined)?.m_Curve ?? []).flatMap((k) => [k.time, k.value, fin(k.inSlope), fin(k.outSlope)]);
const fin = (x: number) => (Number.isFinite(x) ? x : 0);
const n = (x: unknown, d = 0) => (typeof x === "number" ? x : typeof x === "bigint" ? Number(x) : d);

/** A clip group (a ScriptableObject with clips and play parameters). */
export function extractAudioGroup(world: World, key: AudioKey): AudioGroupData {
  const at = locate(world, key);
  const t = world.read(at.sf, at.pathId);
  if (!Array.isArray(t._clips) || !t._params) throw new Error(`${key} is not a clip group`);
  const p = t._params as Record<string, unknown>;
  const mixerGroup = audioRef(world, at.sf, p.MixerGroup);
  let mixer: AudioKey | null = null;
  if (mixerGroup) {
    const g = locate(world, mixerGroup);
    if (g.sf.objects.get(g.pathId)?.classId === AUDIO_MIXER_GROUP) mixer = audioRef(world, g.sf, world.read(g.sf, g.pathId).m_AudioMixer);
  }
  return {
    name: String(t.m_Name ?? ""),
    clips: (t._clips as { AudioClip: PPtr; Weight: number }[]).map((c) => ({ clip: audioRef(world, at.sf, c.AudioClip), weight: n(c.Weight) })),
    type: n(t._type),
    randomRepeatLimit: n(t._randomRepeatLimit),
    startTimeType: n(t._startTimeType),
    startTimes: ((t._startTimeSeconds as number[] | undefined) ?? []).map((x) => n(x)),
    priority: n(t._priority),
    limitCount: n(t._clipGroupLimitCount),
    limitType: n(t._clipGroupLimitType),
    maxLoopCount: n(t._maxLoopCount),
    backupLoop: audioRef(world, at.sf, t._backupLoopClipGroup),
    fadeInFromBackupLoop: curve(t._fadeInCurveFromBackupLoop),
    fadeOutToBackupLoop: curve(t._fadeOutCurveToBackupLoop),
    delay: [n(p.DelayMin), n(p.DelayMax)],
    fadeIn: curve(p.FadeIn),
    fadeOut: curve(p.FadeOut),
    mixerGroup,
    mixer,
    loop: !!p.Loop,
    volume: [n(p.VolumeMin, 1), n(p.VolumeMax, 1)],
    pitch: [n(p.PitchMin, 1), n(p.PitchMax, 1)],
    pan: [n(p.PanMin), n(p.PanMax)],
    timeScaled: !!p.AffectedByTimeScale,
    spatialBlend: n(p.SpatialBlend),
    rolloff: n(p.VolumeRolloff),
    distance: [n(p.MinDistance, 1), n(p.MaxDistance, 500)],
    spread: n(p.Spread),
  };
}

/** Unity's hash of an exposed parameter's name: its CRC-32 */
function crc32(s: string): number {
  let c = ~0;
  for (const b of new TextEncoder().encode(s)) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return ~c >>> 0;
}

/** the parameters the game sets by name */
const EXPOSED_NAMES = ["music_vol", "sfx_vol"];

const names = (buf: unknown): string[] => new TextDecoder().decode(Uint8Array.from((buf as number[] | undefined) ?? [])).split("\0");

/** An audio mixer (its AudioMixerController). */
export function extractAudioMixer(world: World, key: AudioKey): AudioMixerData {
  const at = locate(world, key);
  const t = world.read(at.sf, at.pathId);
  const c = t.m_MixerConstant as Record<string, unknown> | undefined;
  if (!c) throw new Error(`${key} is not an audio mixer`);
  const groups = (c.groups as { parentConstantIndex: number; volumeIndex: number }[]) ?? [];
  const groupNames = names(c.groupNameBuffer);
  // the group objects by their GUID, to give each constant group its key
  const guid = (g: Record<string, number>) => [0, 1, 2, 3].map((i) => g[`data[${i}]`] ?? 0).join(",");
  const byGuid = new Map<string, AudioKey>();
  for (const [pathId, o] of at.sf.objects) {
    if (o.classId !== AUDIO_MIXER_GROUP) continue;
    const g = world.read(at.sf, pathId);
    if (g.m_GroupID) byGuid.set(guid(g.m_GroupID as Record<string, number>), `${world.bundleOf(at.sf)}:${pathId}`);
  }
  const guids = (c.groupGUIDs as Record<string, number>[]) ?? [];
  const snapNames = names(c.snapshotNameBuffer);
  const snapshots = ((c.snapshots as { values: number[] }[]) ?? []).map((s, i) => ({ name: snapNames[i] ?? String(i), values: (s.values ?? []).map((v) => n(v)) }));
  type RawEffect = { type: number; groupConstantIndex: number; sendTargetEffectIndex: number; wetMixLevelIndex: number; parameterIndices?: number[] };
  const effects = ((c.effects as RawEffect[]) ?? []).map((e) => ({
    group: n(e.groupConstantIndex),
    kind: EFFECT_KIND[n(e.type)] ?? "other",
    params: (e.parameterIndices ?? []).map((v) => n(v)),
    target: n(e.sendTargetEffectIndex) === NONE ? -1 : n(e.sendTargetEffectIndex),
    level: n(e.wetMixLevelIndex) === NONE ? -1 : n(e.wetMixLevelIndex),
  }));
  const startKey = audioRef(world, at.sf, t.m_StartSnapshot);
  const start = Math.max(0, ((t.m_Snapshots as PPtr[]) ?? []).findIndex((p) => audioRef(world, at.sf, p) === startKey));
  const exposed: Record<string, number> = {};
  const hashes = (c.exposedParameterNames as number[]) ?? [];
  const indices = (c.exposedParameterIndices as number[]) ?? [];
  for (const name of EXPOSED_NAMES) {
    const i = hashes.indexOf(crc32(name));
    const group = i < 0 ? -1 : groups.findIndex((g) => g.volumeIndex === indices[i]);
    if (group >= 0) exposed[name] = group;
  }
  return {
    name: String(t.m_Name ?? ""),
    groups: groups.map((g, i) => ({ key: byGuid.get(guid(guids[i] ?? {})) ?? "", name: groupNames[i] ?? "", parent: g.parentConstantIndex, volume: g.volumeIndex })),
    snapshots,
    start,
    exposed,
    effects,
  };
}

const SOUND_CALLS = new Set(["PlayAudio", "StopAudio", "PlayMusic"]);
/** the fields a list item (a unit, spell or inventory item, a campaign tile or tab) names the button whose click it handles by (none: a tap on the item itself) */
const CLICK_BUTTON_FIELDS = ["_button", "_clickHandler"];
/**
 * A list item's click sound fields and the button fields whose clicks play them: a unit, spell or inventory item, a
 * campaign tile or tab (its own button); a find list row (BATTLE; AUTO-WIN, GO and REFRESH; the shipment's BUY).
 */
const CODE_CLICKS: readonly { sound: string; buttons: readonly string[]; /** every named button plays it (else the item's one button) */ each?: true }[] = [
  { sound: "_clickAudio", buttons: CLICK_BUTTON_FIELDS },
  { sound: "_clickAudioClipGroup", buttons: CLICK_BUTTON_FIELDS },
  { sound: "_battleClickAudio", buttons: ["_battleButton"], each: true },
  { sound: "_selectClickAudio", buttons: ["_instantBattleButton", "_goButton", "_refreshAttemptsButton"], each: true },
  { sound: "_buyClickAudio", buttons: ["_shipmentCostButton"], each: true },
];

/**
 * The sounds a component's events play: each UnityEvent field (at any depth: a button's m_OnClick, a toggle's
 * onValueChanged, an enable trigger's _enabledEvent …) with persistent calls of the view's sound methods, whose
 * argument is a clip group.
 */
export function soundHooks(world: World, sf: SerializedFile, component: Record<string, unknown>): SoundHook[] {
  const out: SoundHook[] = [];
  const walk = (v: unknown, event: string, depth: number) => {
    if (!v || typeof v !== "object" || depth > 4 || v instanceof Uint8Array) return;
    const calls = (v as { m_PersistentCalls?: { m_Calls?: unknown } }).m_PersistentCalls?.m_Calls;
    if (Array.isArray(calls)) {
      for (const c of calls as { m_MethodName?: string; m_Arguments?: { m_ObjectArgument?: unknown } }[]) {
        const call = c.m_MethodName ?? "";
        if (!SOUND_CALLS.has(call)) continue;
        const group = audioRef(world, sf, c.m_Arguments?.m_ObjectArgument);
        if (group) out.push({ event, call: call as SoundHook["call"], group });
      }
      return;
    }
    for (const [k, x] of Object.entries(v)) walk(x, depth ? event : k, depth + 1);
  };
  walk(component, "", 0);
  // a list item's own click sounds, played by its code before its action (fields, not an event's persistent calls)
  for (const { sound, buttons, each } of CODE_CLICKS) {
    const group = audioRef(world, sf, component[sound]);
    if (!group) continue;
    const named = buttons.filter((b) => b in component);
    if (!named.length) out.push({ event: CODE_CLICK, call: "PlayAudio", group });
    for (const button of each ? named : named.slice(0, 1)) out.push({ event: CODE_CLICK, call: "PlayAudio", group, button });
  }
  return out;
}
