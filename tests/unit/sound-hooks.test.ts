import { describe, expect, it } from "vitest";
import { soundHooks } from "../../src/content/audio";
import type { World } from "../../src/content/world";
import type { SerializedFile } from "../../src/unity/serialized";

const sf = { name: "view" } as unknown as SerializedFile;
/** resolves any non-null PPtr in the bundle "audio_ui" */
const world = {
  resolve: (_: SerializedFile, p: { pathId: bigint }) => (p.pathId ? { sf, pathId: p.pathId } : null),
  bundleOf: () => "audio_ui",
} as unknown as World;
const event = (...calls: [string, bigint][]) => ({ m_PersistentCalls: { m_Calls: calls.map(([m, id]) => ({ m_MethodName: m, m_Arguments: { m_ObjectArgument: { fileId: 1, pathId: id } } })) } });

describe("sound hooks", () => {
  it("takes the view's sound calls of each event field, with their clip groups' keys", () => {
    const button = { m_Enabled: 1, m_OnClick: event(["PlayAudio", 5n], ["SetActive", 6n]), m_Colors: {} };
    expect(soundHooks(world, sf, button)).toEqual([{ event: "m_OnClick", call: "PlayAudio", group: "audio_ui:5" }]);
    const trigger = { _enabledEvent: event(["PlayMusic", 7n]), _disabledEvent: event(["StopAudio", 8n]), _startEvent: event() };
    expect(soundHooks(world, sf, trigger)).toEqual([
      { event: "_enabledEvent", call: "PlayMusic", group: "audio_ui:7" },
      { event: "_disabledEvent", call: "StopAudio", group: "audio_ui:8" },
    ]);
  });

  it("finds an event nested in a field (a toggle's) and skips a call without a group", () => {
    expect(soundHooks(world, sf, { onValueChanged: { inner: event(["PlayAudio", 0n], ["PlayAudio", 9n]) } })).toEqual([{ event: "onValueChanged", call: "PlayAudio", group: "audio_ui:9" }]);
  });

  it("takes a list item's own click sound field, with the button field it names (none: a tap on the item)", () => {
    const item = { _clickAudioClipGroup: { fileId: 1, pathId: 11n }, _clickHandler: { fileId: 0, pathId: 3n } };
    expect(soundHooks(world, sf, item)).toEqual([{ event: "click", call: "PlayAudio", group: "audio_ui:11", button: "_clickHandler" }]);
    expect(soundHooks(world, sf, { _clickAudio: { fileId: 1, pathId: 12n } })).toEqual([{ event: "click", call: "PlayAudio", group: "audio_ui:12" }]);
    expect(soundHooks(world, sf, { _clickAudio: { fileId: 0, pathId: 0n }, _button: {} })).toEqual([]);
  });

  it("takes a find row's per-button click sounds: each sound with every button that plays it", () => {
    const row = { _battleClickAudio: { fileId: 1, pathId: 21n }, _selectClickAudio: { fileId: 1, pathId: 22n }, _buyClickAudio: { fileId: 1, pathId: 0n }, _battleButton: {}, _goButton: {}, _instantBattleButton: {}, _refreshAttemptsButton: {} };
    expect(soundHooks(world, sf, row)).toEqual([
      { event: "click", call: "PlayAudio", group: "audio_ui:21", button: "_battleButton" },
      { event: "click", call: "PlayAudio", group: "audio_ui:22", button: "_instantBattleButton" },
      { event: "click", call: "PlayAudio", group: "audio_ui:22", button: "_goButton" },
      { event: "click", call: "PlayAudio", group: "audio_ui:22", button: "_refreshAttemptsButton" },
    ]);
  });
});
