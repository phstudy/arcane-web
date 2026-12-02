// A unit's AnimatorController as plain data (worker side): its parameters, layers, state machines (states with their
// clip or 1D blend tree, Any-State and state transitions with conditions and exit times, entry / exit selectors) and
// the state machine behaviours the battle needs (random int / float parameters). battle/animator.ts runs it.
//
// Names come from the controller's own string table (hash → name), so parameters, states and behaviours are matched by
// name; clips by their index into the controller's clip list (an override controller's clips replace the base's).

import type { ClipData } from "../unity/anim";
import type { SerializedFile } from "../unity/serialized";
import type { PPtr, World } from "./world";

export type ParamType = "float" | "int" | "bool" | "trigger";

export interface AnimatorParam {
  name: string;
  type: ParamType;
  /** default value (bools and triggers 0 / 1) */
  value: number;
}

/** Unity's condition modes */
export const COND = { If: 1, IfNot: 2, Greater: 3, Less: 4, Equals: 6, NotEqual: 7 } as const;

export interface AnimatorCondition {
  /** index into ControllerData.params */
  param: number;
  mode: number;
  threshold: number;
}

/** a transition's destination: a state of the same machine, or (≥ SELECTOR_BASE) a selector */
export const SELECTOR_BASE = 30000;

export interface AnimatorTransition {
  to: number;
  conditions: AnimatorCondition[];
  /** seconds when `fixed`, else a share of the source state's length */
  duration: number;
  fixed: boolean;
  exitTime: number;
  hasExitTime: boolean;
  /** normalized start time in the destination */
  offset: number;
  canSelf: boolean;
}

export type AnimatorMotion =
  | { kind: "clip"; clip: number }
  | { kind: "blend1d"; param: number; children: { clip: number; threshold: number }[] }
  | { kind: "none" };

export type AnimatorBehaviour = { kind: "randomInt"; param: number; max: number } | { kind: "randomFloat"; param: number; min: number; max: number };

export interface AnimatorState {
  name: string;
  /** full path, e.g. "Base Layer.random basic attack.basic_left" */
  path: string;
  speed: number;
  motion: AnimatorMotion;
  transitions: AnimatorTransition[];
  /** behaviours run when the state is entered (its own and its sub state machines') */
  behaviours: AnimatorBehaviour[];
}

export interface AnimatorSelector {
  path: string;
  entry: boolean;
  transitions: { to: number; conditions: AnimatorCondition[] }[];
}

export interface AnimatorMachine {
  states: AnimatorState[];
  any: AnimatorTransition[];
  selectors: AnimatorSelector[];
  defaultState: number;
}

export interface AnimatorLayer {
  name: string;
  machine: number;
  weight: number;
}

export interface ControllerData {
  name: string;
  params: AnimatorParam[];
  layers: AnimatorLayer[];
  machines: AnimatorMachine[];
  /** clip name per clip index */
  clips: string[];
  /** the Animator keeps its controller's state while its object is off (else it starts over when it comes on again) */
  keepState?: true;
}

/** Unity's parameter type ids */
const PARAM_TYPE: Record<number, ParamType> = { 1: "float", 3: "int", 4: "bool", 9: "trigger" };
const NO_ID = 4294967295;

type Rec = Record<string, unknown>;
const data = (x: unknown): Rec => ((x as Rec).data ?? x) as Rec;
const list = (x: unknown): Rec[] => ((x as unknown[] | undefined) ?? []).map(data);

/** A behaviour of the controller as its script and fields, with the state machine path it is attached to. */
export interface BehaviourRecord {
  script: string;
  fields: Rec;
  path: string;
}

/**
 * The controller's data from its parsed AnimatorController object, the names of its clips (by index, after any
 * override) and its behaviours (already resolved to script name + fields + attached path).
 */
export function controllerFromRecord(ctrl: Rec, clips: string[], behaviours: BehaviourRecord[] = []): ControllerData {
  const tos = new Map<number, string>((ctrl.m_TOS as [number, string][]).map(([k, v]) => [Number(k), v]));
  const name = (id: unknown) => tos.get(Number(id)) ?? `#${String(id)}`;
  const c = ctrl.m_Controller as Rec;
  const values = list(data(c.m_Values).m_ValueArray);
  const defaults = data(c.m_DefaultValues);
  const counters: Record<ParamType, number> = { float: 0, int: 0, bool: 0, trigger: 0 };
  const store = (t: ParamType) => (t === "float" ? "m_FloatValues" : t === "int" ? "m_IntValues" : "m_BoolValues");
  const params: AnimatorParam[] = values.map((v) => {
    const type = PARAM_TYPE[Number(v.m_Type)] ?? "float";
    const slot = typeof v.m_Index === "number" ? v.m_Index : counters[type];
    counters[type]++;
    const raw = (defaults[store(type)] as unknown[] | undefined)?.[slot];
    return { name: name(v.m_ID), type, value: raw === true ? 1 : Number(raw ?? 0) };
  });
  const paramOf = new Map(values.map((v, i) => [Number(v.m_ID), i]));
  const conditions = (arr: unknown): AnimatorCondition[] =>
    list(arr).flatMap((cc) => {
      const p = paramOf.get(Number(cc.m_EventID));
      return p === undefined ? [] : [{ param: p, mode: Number(cc.m_ConditionMode), threshold: Number(cc.m_EventThreshold) }];
    });
  const transition = (t: Rec): AnimatorTransition => ({
    to: Number(t.m_DestinationState),
    conditions: conditions(t.m_ConditionConstantArray),
    duration: Number(t.m_TransitionDuration),
    fixed: t.m_HasFixedDuration !== false && t.m_HasFixedDuration !== 0,
    exitTime: Number(t.m_ExitTime),
    hasExitTime: t.m_HasExitTime === true || t.m_HasExitTime === 1,
    offset: Number(t.m_TransitionOffset ?? 0),
    canSelf: t.m_CanTransitionToSelf === true || t.m_CanTransitionToSelf === 1,
  });
  const motion = (s: Rec): AnimatorMotion => {
    const tree = list(s.m_BlendTreeConstantArray)[0];
    const nodes = tree ? list(tree.m_NodeArray) : [];
    const root = nodes[0];
    if (!root) return { kind: "none" };
    if (Number(root.m_ClipID) !== NO_ID) return { kind: "clip", clip: Number(root.m_ClipID) };
    const kids = (root.m_ChildIndices as number[]) ?? [];
    const thresholds = (data(root.m_Blend1dData).m_ChildThresholdArray as number[]) ?? [];
    const param = paramOf.get(Number(root.m_BlendEventID));
    if (!kids.length || param === undefined) return { kind: "none" };
    return { kind: "blend1d", param, children: kids.map((k, i) => ({ clip: Number(nodes[k]?.m_ClipID ?? NO_ID), threshold: thresholds[i] ?? 0 })).filter((ch) => ch.clip !== NO_ID) };
  };
  const behaviourOf = (b: BehaviourRecord): AnimatorBehaviour | null => {
    const p = params.findIndex((x) => x.name === String(b.fields._parameterName ?? ""));
    if (p < 0) return null;
    if (b.script === "RandomAnimationSelector") return { kind: "randomInt", param: p, max: Number(b.fields._maxOptions ?? 0) };
    if (b.script === "RandomizeFloatParameter") return { kind: "randomFloat", param: p, min: Number(b.fields._minRange ?? 0), max: Number(b.fields._maxRange ?? 1) };
    return null;
  };
  const machines: AnimatorMachine[] = list(c.m_StateMachineArray).map((sm) => {
    const states = list(sm.m_StateConstantArray).map((s): AnimatorState => {
      const path = name(s.m_FullPathID);
      return {
        name: name(s.m_NameID),
        path,
        speed: Number(s.m_Speed ?? 1),
        motion: motion(s),
        transitions: list(s.m_TransitionConstantArray).map(transition),
        behaviours: behaviours.filter((b) => b.path === path || path.startsWith(`${b.path}.`)).flatMap((b) => behaviourOf(b) ?? []),
      };
    });
    return {
      states,
      any: list(sm.m_AnyStateTransitionConstantArray).map(transition),
      selectors: list(sm.m_SelectorStateConstantArray).map((x) => ({
        path: name(x.m_FullPathID),
        entry: x.m_IsEntry === true || x.m_IsEntry === 1,
        transitions: list(x.m_TransitionConstantArray).map((t) => ({ to: Number(t.m_Destination), conditions: conditions(t.m_ConditionConstantArray) })),
      })),
      defaultState: Number(sm.m_DefaultState ?? 0),
    };
  });
  const layers = list(c.m_LayerArray).map((l, i) => ({ name: name(l.m_Binding), machine: Number(l.m_StateMachineIndex), weight: i === 0 ? 1 : Number(l.m_DefaultWeight ?? 0) }));
  return { name: String(ctrl.m_Name ?? ""), params, layers, machines, clips };
}

/** The behaviour ranges of a controller: which behaviour objects (by index) belong to which state / machine path. */
export function behaviourRanges(ctrl: Rec): { path: string; indices: number[] }[] {
  const tos = new Map<number, string>((ctrl.m_TOS as [number, string][]).map(([k, v]) => [Number(k), v]));
  const desc = ctrl.m_StateMachineBehaviourVectorDescription as Rec | undefined;
  if (!desc) return [];
  const indices = (desc.m_StateMachineBehaviourIndices as number[]) ?? [];
  return ((desc.m_StateMachineBehaviourRanges as [Rec, Rec][]) ?? []).map(([key, range]) => {
    const start = Number(range.m_StartIndex);
    const count = Number(range.m_Count);
    return { path: tos.get(Number(key.m_StateID)) ?? "", indices: indices.slice(start, start + count) };
  });
}

type At = { sf: SerializedFile; pathId: bigint; obj: Rec };

/**
 * An Animator's controller and clips (worker side): its controller (an override controller: its base's clips, each
 * replaced by its override when one is set) as ControllerData, and each clip once, made by `resample`. `error`: why
 * the controller could not be read (the clips are still given).
 */
export function readAnimatorClips<C extends { name: string } = ClipData>(world: World, animator: At, resample: (clip: Rec, sf: SerializedFile) => C): { clips: C[]; controller: ControllerData | undefined; error?: string } {
  const at = (sf: SerializedFile, pptr: PPtr | undefined): At | null => {
    const r = pptr && pptr.pathId !== 0n ? world.resolve(sf, pptr) : null;
    return r ? { ...r, obj: world.read(r.sf, r.pathId) } : null;
  };
  const key = (r: { sf: SerializedFile; pathId: bigint }) => `${r.sf.name}:${r.pathId}`;
  const ctrl = at(animator.sf, animator.obj.m_Controller as PPtr);
  if (!ctrl) return { clips: [], controller: undefined };
  let refs: { sf: SerializedFile; pptr: PPtr }[];
  let machine: At | null = ctrl;
  if (Array.isArray(ctrl.obj.m_AnimationClips)) refs = (ctrl.obj.m_AnimationClips as PPtr[]).map((pptr) => ({ sf: ctrl.sf, pptr }));
  else {
    const base = at(ctrl.sf, ctrl.obj.m_Controller as PPtr);
    machine = base;
    const overrides = new Map<string, PPtr>();
    for (const o of (ctrl.obj.m_Clips as { m_OriginalClip: PPtr; m_OverrideClip: PPtr }[] | undefined) ?? []) {
      const orig = world.resolve(ctrl.sf, o.m_OriginalClip);
      if (orig && o.m_OverrideClip.pathId !== 0n) overrides.set(key(orig), o.m_OverrideClip);
    }
    refs = ((base?.obj.m_AnimationClips as PPtr[] | undefined) ?? []).map((pptr) => {
      const orig = base && world.resolve(base.sf, pptr);
      const over = orig && overrides.get(key(orig));
      return over ? { sf: ctrl.sf, pptr: over } : { sf: base!.sf, pptr };
    });
  }
  const out = new Map<string, C>();
  const names: string[] = [];
  for (const { sf, pptr } of refs) {
    const clip = at(sf, pptr);
    names.push(clip ? String(clip.obj.m_Name) : "");
    if (!clip || out.has(String(clip.obj.m_Name))) continue;
    const data = resample(clip.obj, clip.sf);
    out.set(data.name, data);
  }
  let controller: ControllerData | undefined;
  let error: string | undefined;
  if (machine && machine.obj.m_Controller && machine.obj.m_TOS) {
    try {
      const objs = (machine.obj.m_StateMachineBehaviours as PPtr[] | undefined) ?? [];
      const behaviours = behaviourRanges(machine.obj).flatMap(({ path, indices }) =>
        indices.flatMap((i) => {
          const b = at(machine!.sf, objs[i]);
          const script = b && world.scriptName(b.sf, b.obj);
          return b && script ? [{ script, fields: b.obj, path }] : [];
        }),
      );
      controller = controllerFromRecord(machine.obj, names, behaviours);
      if (animator.obj.m_KeepAnimatorControllerStateOnDisable) controller.keepState = true;
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
  }
  return { clips: [...out.values()], controller, ...(error ? { error } : {}) };
}
