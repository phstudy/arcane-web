import { describe, expect, it } from "vitest";
import { Animator } from "../../src/battle/animator";
import { controllerFromRecord, COND, SELECTOR_BASE, type ControllerData } from "../../src/content/animator";

// A controller shaped like the units' battle controllers: walk/idle blend tree on Speed, a damaged idle, die, an attack
// leaving on exit time, a random basic attack sub machine, a hit layer.
const P = { Speed: 0, damaged: 1, die: 2, basic: 3, special: 4, Random: 5, hit: 6, stun: 7 };
const any = (to: number, param: number, duration = 0.25) => ({ to, conditions: [{ param, mode: COND.If, threshold: 0 }], duration, fixed: true, exitTime: 0.75, hasExitTime: false, offset: 0, canSelf: true });
const exitTo = (to: number, exitTime: number, duration = 0.25) => ({ to, conditions: [], duration, fixed: true, exitTime, hasExitTime: true, offset: 0, canSelf: false });
const state = (name: string, motion: ControllerData["machines"][0]["states"][0]["motion"], transitions: ControllerData["machines"][0]["states"][0]["transitions"] = [], path = `Base Layer.${name}`) => ({ name, path, speed: 1, motion, transitions, behaviours: [] as ControllerData["machines"][0]["states"][0]["behaviours"] });

function controller(): ControllerData {
  const idle = state("walk/idle", { kind: "blend1d", param: P.Speed, children: [{ clip: 0, threshold: 0 }, { clip: 1, threshold: 2 }] }, [
    { to: 4, conditions: [{ param: P.damaged, mode: COND.If, threshold: 0 }], duration: 0.1, fixed: true, exitTime: 0.9, hasExitTime: false, offset: 0, canSelf: false },
  ]);
  const selector = { ...state("selector", { kind: "none" }, [
    { to: 6, conditions: [{ param: P.Random, mode: COND.Equals, threshold: 0 }], duration: 0, fixed: true, exitTime: 0, hasExitTime: false, offset: 0, canSelf: false },
    { to: 7, conditions: [{ param: P.Random, mode: COND.Equals, threshold: 1 }], duration: 0, fixed: true, exitTime: 0, hasExitTime: false, offset: 0, canSelf: false },
  ], "Base Layer.random.selector"), behaviours: [{ kind: "randomInt" as const, param: P.Random, max: 2 }] };
  return {
    name: "test_controller",
    params: [
      { name: "Speed", type: "float", value: 0 },
      { name: "damaged", type: "bool", value: 0 },
      { name: "die", type: "trigger", value: 0 },
      { name: "basic", type: "trigger", value: 0 },
      { name: "special_a", type: "trigger", value: 0 },
      { name: "BasicAttackRandom", type: "int", value: 0 },
      { name: "hit_react", type: "trigger", value: 0 },
      { name: "stun", type: "trigger", value: 0 },
    ],
    layers: [{ name: "Base Layer", machine: 0, weight: 1 }, { name: "Hit React", machine: 1, weight: 1 }],
    machines: [
      {
        states: [
          idle, // 0
          state("die", { kind: "clip", clip: 2 }), // 1
          state("special_a", { kind: "clip", clip: 3 }, [exitTo(0, 0.8)]), // 2
          state("unused", { kind: "none" }), // 3
          state("damaged", { kind: "clip", clip: 4 }, [{ to: 0, conditions: [{ param: P.damaged, mode: COND.IfNot, threshold: 0 }], duration: 0.1, fixed: true, exitTime: 0.9, hasExitTime: false, offset: 0, canSelf: false }]), // 4
          selector, // 5
          state("basic_left", { kind: "clip", clip: 5 }, [exitTo(SELECTOR_BASE + 1, 0.75)], "Base Layer.random.basic_left"), // 6
          state("basic_right", { kind: "clip", clip: 6 }, [exitTo(SELECTOR_BASE + 1, 0.75)], "Base Layer.random.basic_right"), // 7
        ],
        any: [any(1, P.die), any(2, P.special), any(SELECTOR_BASE + 0, P.basic, 0)],
        selectors: [
          { path: "Base Layer.random", entry: true, transitions: [{ to: 5, conditions: [] }] },
          { path: "Base Layer.random", entry: false, transitions: [{ to: 0, conditions: [] }] },
        ],
        defaultState: 0,
      },
      {
        states: [state("default empty", { kind: "none" }, [], "Hit React.default empty"), state("hit_small", { kind: "clip", clip: 7 }, [exitTo(0, 0.9, 0.1)], "Hit React.hit_small")],
        any: [any(1, P.hit)],
        selectors: [],
        defaultState: 0,
      },
    ],
    clips: ["idle", "run", "die", "special_a", "damaged_idle", "basic_left", "basic_right", "hit_small"],
  };
}

const lengths = [2, 1, 1.5, 2, 2, 1, 1, 0.5];
const loops = [true, true, false, false, true, false, false, false];
const make = (rng = () => 0) => new Animator(controller(), (c) => lengths[c] ?? 1, (c) => loops[c] ?? false, rng);
const weightOf = (a: Animator, clip: string) => a.pose().filter((p) => a.clipName(p.clip) === clip).reduce((s, p) => s + p.weight, 0);

describe("Animator", () => {
  it("starts in the default state and blends the walk/idle tree by Speed", () => {
    const a = make();
    a.update(0);
    expect(a.stateName(0)).toBe("walk/idle");
    expect(weightOf(a, "idle")).toBeCloseTo(1);
    a.setFloat("Speed", 1);
    a.update(0.1);
    expect(weightOf(a, "idle")).toBeCloseTo(0.5);
    expect(weightOf(a, "run")).toBeCloseTo(0.5);
    a.setFloat("Speed", 10);
    a.update(0.1);
    expect(weightOf(a, "run")).toBeCloseTo(1);
  });

  it("a trigger goes through its Any-State transition, crossfades, and leaves on exit time back to the default state", () => {
    const a = make();
    a.update(0);
    a.setTrigger("special_a");
    a.update(0.01);
    expect(a.stateName(0)).toBe("special_a");
    a.update(0.125);
    expect(weightOf(a, "special_a")).toBeCloseTo(0.5, 1);
    a.update(0.2);
    expect(weightOf(a, "special_a")).toBeCloseTo(1);
    // exit time 0.8 of 2 s
    a.update(1.1);
    expect(a.stateName(0)).toBe("special_a");
    a.update(0.2);
    expect(a.stateName(0)).toBe("walk/idle");
    // the trigger was used up
    a.update(1);
    expect(a.stateName(0)).toBe("walk/idle");
  });

  it("a trigger with no transition stays set and does nothing; an unknown parameter is ignored", () => {
    const a = make();
    a.update(0);
    a.setTrigger("run");
    a.setFloat("nope", 3);
    a.update(0.5);
    expect(a.stateName(0)).toBe("walk/idle");
  });

  it("the damaged bool switches the idle to the damaged idle and back", () => {
    const a = make();
    a.update(0);
    a.setBool("damaged", true);
    a.update(0.01);
    a.update(0.2);
    expect(a.stateName(0)).toBe("damaged");
    expect(weightOf(a, "damaged_idle")).toBeCloseTo(1);
    a.setBool("damaged", false);
    a.update(0.01);
    a.update(0.2);
    expect(a.stateName(0)).toBe("walk/idle");
  });

  it("a random sub machine: entering it sets the int at random, the selector picks the variant", () => {
    for (const [r, want] of [[0.1, "basic_left"], [0.9, "basic_right"]] as const) {
      const a = make(() => r);
      a.update(0);
      a.setTrigger("basic");
      a.update(0.01); // → selector state, its behaviour sets BasicAttackRandom
      a.update(0.01); // → the variant
      expect(a.stateName(0)).toBe(want);
      a.update(0.8);
      expect(a.stateName(0)).toBe("walk/idle"); // through the sub machine's exit
    }
  });

  it("an override layer plays a hit on top of the base layer and gives the base back when it ends", () => {
    const a = make();
    a.update(0);
    a.setTrigger("hit_react");
    a.update(0.01);
    a.update(0.25);
    expect(weightOf(a, "hit_small")).toBeCloseTo(1);
    expect(weightOf(a, "idle")).toBeCloseTo(0);
    a.update(0.3); // exit time 0.9 of 0.5 s passed: a 0.1 s fade back to the empty state
    a.update(0.2);
    expect(weightOf(a, "hit_small")).toBeCloseTo(0);
    expect(weightOf(a, "idle")).toBeCloseTo(1);
  });

  it("clip times: a looping clip wraps, a one-shot holds its end", () => {
    const a = make();
    a.update(0);
    a.update(2.5);
    const idle = a.pose().find((p) => a.clipName(p.clip) === "idle")!;
    expect(idle.time).toBeCloseTo(0.5);
    a.setTrigger("die");
    a.update(0.01);
    a.update(3);
    const die = a.pose().find((p) => a.clipName(p.clip) === "die")!;
    expect(die.time).toBeCloseTo(1.5);
    expect(a.stateName(0)).toBe("die");
  });

  it("a reset goes back to the default state with all triggers cleared", () => {
    const a = make();
    a.update(0);
    a.setTrigger("die");
    a.reset();
    a.update(0.01);
    expect(a.stateName(0)).toBe("walk/idle");
  });
});

describe("controllerFromRecord", () => {
  it("reads parameters with their defaults, layers, states, blend trees, transitions, selectors and behaviours", () => {
    const tos: [number, string][] = [
      [1, "Speed"], [2, "die"], [3, "BasicAttackRandom"], [4, "damaged"],
      [10, "Base Layer"], [11, "walk/idle"], [12, "Base Layer.walk/idle"], [13, "die"], [14, "Base Layer.die"],
      [15, "Base Layer.random"], [16, "selector"], [17, "Base Layer.random.selector"],
    ];
    const cond = (id: number, mode: number, th = 0) => ({ data: { m_EventID: id, m_ConditionMode: mode, m_EventThreshold: th } });
    const tr = (to: number, conds: unknown[], extra: Record<string, unknown> = {}) => ({ data: { m_DestinationState: to, m_ConditionConstantArray: conds, m_TransitionDuration: 0.25, m_HasFixedDuration: true, m_ExitTime: 0.75, m_HasExitTime: false, m_TransitionOffset: 0, m_CanTransitionToSelf: true, ...extra } });
    const node = (clip: number, extra: Record<string, unknown> = {}) => ({ data: { m_ClipID: clip, m_BlendEventID: 4294967295, m_ChildIndices: [], m_Blend1dData: { data: { m_ChildThresholdArray: [] } }, ...extra } });
    const record = {
      m_Name: "x_controller",
      m_TOS: tos,
      m_Controller: {
        m_Values: { data: { m_ValueArray: [{ m_ID: 1, m_Type: 1, m_Index: 0 }, { m_ID: 2, m_Type: 9, m_Index: 0 }, { m_ID: 3, m_Type: 3, m_Index: 0 }, { m_ID: 4, m_Type: 4, m_Index: 1 }] } },
        m_DefaultValues: { data: { m_FloatValues: [0.5], m_IntValues: [2], m_BoolValues: [false, true] } },
        m_LayerArray: [{ data: { m_Binding: 10, m_StateMachineIndex: 0, m_DefaultWeight: 0 } }],
        m_StateMachineArray: [
          {
            data: {
              m_DefaultState: 0,
              m_StateConstantArray: [
                { data: { m_NameID: 11, m_FullPathID: 12, m_Speed: 1, m_TransitionConstantArray: [tr(1, [cond(4, 1)], { m_HasExitTime: true, m_ExitTime: 0.9 })], m_BlendTreeConstantArray: [{ data: { m_NodeArray: [node(4294967295, { m_BlendEventID: 1, m_ChildIndices: [1, 2], m_Blend1dData: { data: { m_ChildThresholdArray: [0, 3.8] } } }), node(0), node(1)] } }] } },
                { data: { m_NameID: 13, m_FullPathID: 14, m_Speed: 1, m_TransitionConstantArray: [], m_BlendTreeConstantArray: [{ data: { m_NodeArray: [node(2)] } }] } },
                { data: { m_NameID: 16, m_FullPathID: 17, m_Speed: 1, m_TransitionConstantArray: [], m_BlendTreeConstantArray: [] } },
              ],
              m_AnyStateTransitionConstantArray: [tr(1, [cond(2, 1)])],
              m_SelectorStateConstantArray: [{ data: { m_FullPathID: 15, m_IsEntry: true, m_TransitionConstantArray: [{ data: { m_Destination: 2, m_ConditionConstantArray: [] } }] } }],
            },
          },
        ],
      },
    };
    const c = controllerFromRecord(record, ["idle", "run", "die"], [{ script: "RandomAnimationSelector", fields: { _parameterName: "BasicAttackRandom", _maxOptions: 2 }, path: "Base Layer.random" }]);
    expect(c.params).toEqual([
      { name: "Speed", type: "float", value: 0.5 },
      { name: "die", type: "trigger", value: 0 },
      { name: "BasicAttackRandom", type: "int", value: 2 },
      { name: "damaged", type: "bool", value: 1 },
    ]);
    expect(c.layers).toEqual([{ name: "Base Layer", machine: 0, weight: 1 }]);
    const m = c.machines[0]!;
    expect(m.states.map((s) => [s.name, s.path])).toEqual([["walk/idle", "Base Layer.walk/idle"], ["die", "Base Layer.die"], ["selector", "Base Layer.random.selector"]]);
    expect(m.states[0]!.motion).toEqual({ kind: "blend1d", param: 0, children: [{ clip: 0, threshold: 0 }, { clip: 1, threshold: 3.8 }] });
    expect(m.states[1]!.motion).toEqual({ kind: "clip", clip: 2 });
    expect(m.states[2]!.motion).toEqual({ kind: "none" });
    expect(m.states[0]!.transitions[0]).toMatchObject({ to: 1, conditions: [{ param: 3, mode: 1, threshold: 0 }], hasExitTime: true, exitTime: 0.9 });
    expect(m.any[0]).toMatchObject({ to: 1, conditions: [{ param: 1, mode: 1 }], duration: 0.25, fixed: true, canSelf: true });
    expect(m.selectors).toEqual([{ path: "Base Layer.random", entry: true, transitions: [{ to: 2, conditions: [] }] }]);
    expect(m.states[2]!.behaviours).toEqual([{ kind: "randomInt", param: 2, max: 2 }]);
    expect(m.states[0]!.behaviours).toEqual([]);
  });
});
