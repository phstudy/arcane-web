import { describe, expect, it } from "vitest";
import { clickSounds, ViewSounds } from "../../src/audio/ui-sounds";
import { linkChildren, type SoundHook } from "../../src/ui/tree";
import { build, image, label, other, view } from "../support/ui-tree";

const hook = (event: string, group: string, call: SoundHook["call"] = "PlayAudio"): SoundHook => ({ event, call, group });
const button = (group: string) => other("Button", { selectable: `sel:${group}`, sounds: [hook("m_OnClick", group)] });

describe("click sounds", () => {
  const root = build("V", {
    "Panel/Play": [button("click")],
    "Panel/Play/Label": [label("PLAY")],
    "Panel/Plain": [other("Button", { selectable: "sel:plain" })],
    "Panel/Off": [button("off"), { ...image(), tint: { base: [1, 1, 1, 1], normal: [1, 1, 1, 1], disabled: [1, 1, 1, 0.5], by: "sel:off", on: false } }],
  });
  const at = (p: string) => root.find(p)!;

  it("are the topmost control's under the tap: a tap on a button's label clicks the button", () => {
    expect(clickSounds([at("Panel/Play/Label"), at("Panel/Play"), at("Panel"), root], () => true)).toEqual([hook("m_OnClick", "click")]);
  });

  it("a control without a sound, or one that cannot be pressed, takes the tap silently", () => {
    expect(clickSounds([at("Panel/Plain"), at("Panel/Play")], () => true)).toEqual([]);
    expect(clickSounds([at("Panel/Off")], () => true)).toEqual([]);
    expect(clickSounds([at("Panel/Play")], () => false)).toEqual([]);
    expect(clickSounds([at("Panel"), root], () => true)).toEqual([]);
  });
});

describe("buttons that take taps while off", () => {
  it("click with their sound even drawn non-interactable (their handler refuses)", () => {
    const off = (taps: boolean) => [
      other("InteractableOverrideButton", { selectable: "sel:o", sounds: [hook("m_OnClick", "o")], ...(taps ? { tapsWhenOff: true as const } : {}) }),
      { ...image(), tint: { base: [1, 1, 1, 1] as [number, number, number, number], normal: [1, 1, 1, 1] as [number, number, number, number], disabled: [1, 1, 1, 0.5] as [number, number, number, number], by: "sel:o", on: false } },
    ];
    const root = build("V", { Taps: off(true), Plain: off(false) });
    expect(clickSounds([root.find("Taps")], () => false)).toEqual([hook("m_OnClick", "o")]);
    expect(clickSounds([root.find("Plain")], () => false)).toEqual([]);
  });
});

describe("list item click sounds", () => {
  const item = (group: string, button?: string, ref?: string) =>
    other("UnitListItem", { sounds: [{ ...hook("click", group), ...(button ? { button } : {}) }], ...(button && ref ? { nodeRefs: { [button]: ref } } : {}) });
  const root = build("List", {
    "Item": [item("item", "_clickHandler", "r1")],
    "Item/Art/Hit": [button("hit")],
    "Item/Fav": [button("fav")],
    "Ability": [item("ability")],
    "Ability/Icon": [image()],
  });
  root.find("Item/Art/Hit").refIds = ["r1"];
  linkChildren(root); // as the layout links what it draws
  const at = (p: string) => root.find(p)!;

  it("a click on the button an item names plays the button's sound, then the item's own (found up its parents)", () => {
    expect(clickSounds([at("Item/Art/Hit"), at("Item/Art"), at("Item"), root], () => true)).toEqual([hook("m_OnClick", "hit"), { ...hook("click", "item"), button: "_clickHandler" }]);
  });

  it("another button in the item plays only its own; an item that names no button takes a tap on itself", () => {
    expect(clickSounds([at("Item/Fav"), at("Item"), root], () => true)).toEqual([hook("m_OnClick", "fav")]);
    expect(clickSounds([at("Ability/Icon"), at("Ability"), root], () => true)).toEqual([hook("click", "ability")]);
    expect(clickSounds([at("Item/Art/Hit"), at("Item")], () => false)).toEqual([]);
  });
});

describe("view sounds", () => {
  it("run enable and start when an object shows, enable again when it shows again, disable when it hides or the screen goes", () => {
    const trigger = other("GameObjectEnabledEventTrigger", { sounds: [hook("_startEvent", "music", "PlayMusic"), hook("_enabledEvent", "on"), hook("_disabledEvent", "off", "StopAudio")] });
    const root = build("V", { "-Popup": [], "Popup/Body": [trigger] });
    const tree = view("ui_view_x", root);
    const ran: string[] = [];
    const sounds = new ViewSounds((hooks, event) => hooks.filter((h) => h.event === event).forEach((h) => ran.push(`${h.call}:${h.group}`)));
    sounds.update([tree]);
    expect(ran).toEqual([]); // its parent is hidden
    root.find("Popup")!.active = true;
    sounds.update([tree]);
    expect(ran).toEqual(["PlayAudio:on", "PlayMusic:music"]);
    sounds.update([tree]);
    root.find("Popup")!.active = false;
    sounds.update([tree]);
    root.find("Popup")!.active = true;
    sounds.update([tree]);
    expect(ran.slice(2)).toEqual(["StopAudio:off", "PlayAudio:on"]); // started once only
    sounds.leave();
    expect(ran.at(-1)).toBe("StopAudio:off");
  });
});
