import { describe, expect, test } from "vitest";
import { World } from "../../src/content/world";
import { setInteractable } from "../../src/screens/button-state";
import { UiNode, type UiComponent, type UiOf } from "../../src/ui/tree";
import { extractPrefab } from "../../src/content/prefab";
import { makeBundle, makeSerialized, T, type NodeSpec } from "../support/make-bundle";

// A button's (any Selectable's) colour tint: at rest its target graphic is drawn in the graphic's colour times the
// button's normal colour (times its multiplier); a button the prefab makes non-interactable in its disabled colour.

const vec2 = (name: string) => T.struct("Vector2f", name, [T.float("x"), T.float("y")]);
const vec3 = (name: string) => T.struct("Vector3f", name, [T.float("x"), T.float("y"), T.float("z")]);
const color = (name: string) => T.struct("ColorRGBA", name, [T.float("r"), T.float("g"), T.float("b"), T.float("a")]);
const quat = (name: string) => T.struct("Quaternionf", name, [T.float("x"), T.float("y"), T.float("z"), T.float("w")]);
const mb = (...fields: NodeSpec[]) =>
  T.struct("MonoBehaviour", "Base", [T.pptr("m_GameObject", "GameObject"), T.u8("m_Enabled", true), T.pptr("m_Script", "MonoScript"), T.string("m_Name"), ...fields]);

const TYPES = {
  bundle: T.struct("AssetBundle", "Base", [
    T.string("m_Name"),
    T.vector("m_Dependencies", T.string("data")),
    T.map("m_Container", T.string("first"), T.struct("AssetInfo", "second", [T.int("preloadIndex"), T.int("preloadSize"), T.pptr("asset", "Object")])),
  ]),
  gameObject: T.struct("GameObject", "Base", [T.vector("m_Component", T.struct("ComponentPair", "data", [T.pptr("component", "Component")])), T.string("m_Name"), T.bool("m_IsActive")]),
  rectTransform: T.struct("RectTransform", "Base", [
    T.pptr("m_GameObject", "GameObject"),
    quat("m_LocalRotation"),
    vec3("m_LocalPosition"),
    vec3("m_LocalScale"),
    T.vector("m_Children", T.pptr("data", "RectTransform")),
    vec2("m_AnchorMin"),
    vec2("m_AnchorMax"),
    vec2("m_AnchoredPosition"),
    vec2("m_SizeDelta"),
    vec2("m_Pivot"),
  ]),
  script: T.struct("MonoScript", "Base", [T.string("m_ClassName")]),
  image: mb(color("m_Color"), T.pptr("m_Sprite", "Sprite"), T.int("m_Type"), T.u8("m_PreserveAspect"), T.u8("m_FillCenter"), T.int("m_FillMethod"), T.float("m_FillAmount"), T.u8("m_FillClockwise"), T.int("m_FillOrigin", true), T.float("m_PixelsPerUnitMultiplier")),
  sprite: T.struct("Sprite", "Base", [T.string("m_Name"), T.struct("Rectf", "m_Rect", [T.float("x"), T.float("y"), T.float("width"), T.float("height")]), T.struct("Vector4f", "m_Border", [T.float("x"), T.float("y"), T.float("z"), T.float("w")]), T.float("m_PixelsToUnits")]),
  swapSelectable: mb(
    T.int("m_Transition"),
    T.struct("SpriteState", "m_SpriteState", [T.pptr("m_HighlightedSprite", "Sprite"), T.pptr("m_PressedSprite", "Sprite"), T.pptr("m_SelectedSprite", "Sprite"), T.pptr("m_DisabledSprite", "Sprite")]),
    T.u8("m_Interactable", true),
    T.pptr("m_TargetGraphic", "MonoBehaviour"),
  ),
  selectable: mb(
    T.int("m_Transition"),
    T.struct("ColorBlock", "m_Colors", [color("m_NormalColor"), color("m_HighlightedColor"), color("m_PressedColor"), color("m_SelectedColor"), color("m_DisabledColor"), T.float("m_ColorMultiplier"), T.float("m_FadeDuration")]),
    T.u8("m_Interactable", true),
    T.pptr("m_TargetGraphic", "MonoBehaviour"),
  ),
};
const typeList = Object.entries(TYPES);
const CLASS: Record<keyof typeof TYPES, number> = { bundle: 142, gameObject: 1, rectTransform: 224, script: 115, image: 114, selectable: 114, sprite: 213, swapSelectable: 114 };
const t = (k: keyof typeof TYPES) => typeList.findIndex(([n]) => n === k);
const types = typeList.map(([k, root]) => ({ classId: CLASS[k as keyof typeof TYPES], root }));
const p = (pathId: bigint) => ({ fileId: 0, pathId });
const none = p(0n);
const v2 = (x: number, y: number) => ({ x, y });
const rgba = (r: number, g: number, b: number, a: number) => ({ r, g, b, a });
const white = rgba(1, 1, 1, 1);

function go(id: bigint, name: string, children: bigint[], comps: { id: bigint; type: number; value: Record<string, unknown> }[]) {
  return [
    { pathId: id, type: t("gameObject"), value: { m_Component: [p(id + 1n), ...comps.map((c) => p(c.id))].map((component) => ({ component })), m_Name: name, m_IsActive: true } },
    {
      pathId: id + 1n,
      type: t("rectTransform"),
      value: {
        m_GameObject: p(id),
        m_LocalRotation: { x: 0, y: 0, z: 0, w: 1 },
        m_LocalPosition: { x: 0, y: 0, z: 0 },
        m_LocalScale: { x: 1, y: 1, z: 1 },
        m_Children: children.map((c) => p(c + 1n)),
        m_AnchorMin: v2(0, 0),
        m_AnchorMax: v2(1, 1),
        m_AnchoredPosition: v2(0, 0),
        m_SizeDelta: v2(0, 0),
        m_Pivot: v2(0.5, 0.5),
      },
    },
    ...comps.map((c) => ({ pathId: c.id, type: c.type, value: { m_GameObject: p(id), m_Enabled: 1, m_Name: "", ...c.value } })),
  ];
}
const image = (c = white) => ({ m_Script: p(2n), m_Color: c, m_Sprite: none, m_Type: 0, m_PreserveAspect: 0, m_FillCenter: 1, m_FillMethod: 0, m_FillAmount: 1, m_FillClockwise: 1, m_FillOrigin: 0, m_PixelsPerUnitMultiplier: 1 });
const selectable = (target: bigint, transition: number, normal: ReturnType<typeof rgba>, disabled: ReturnType<typeof rgba>, interactable = 1, multiplier = 1) => ({
  m_Script: p(3n),
  m_Transition: transition,
  m_Colors: { m_NormalColor: normal, m_HighlightedColor: white, m_PressedColor: white, m_SelectedColor: white, m_DisabledColor: disabled, m_ColorMultiplier: multiplier, m_FadeDuration: 0.1 },
  m_Interactable: interactable,
  m_TargetGraphic: p(target),
});

const swapSelectable = (target: bigint, interactable: number) => ({
  m_Script: p(3n),
  m_Transition: 2,
  m_SpriteState: { m_HighlightedSprite: none, m_PressedSprite: none, m_SelectedSprite: none, m_DisabledSprite: p(6n) },
  m_Interactable: interactable,
  m_TargetGraphic: p(target),
});

function bundle() {
  const dark = rgba(0.1, 0.1, 0.2, 0.5);
  const grey = rgba(0.5, 0.5, 0.5, 1);
  const sf = makeSerialized({
    types,
    objects: [
      { pathId: 1n, type: t("bundle"), value: { m_Name: "ui_view_tint", m_Dependencies: [], m_Container: [["assets/tint.prefab", { preloadIndex: 0, preloadSize: 1, asset: p(10n) }]] } },
      { pathId: 2n, type: t("script"), value: { m_ClassName: "Image" } },
      { pathId: 3n, type: t("script"), value: { m_ClassName: "InputLabel" } },
      ...go(10n, "View", [20n, 30n, 40n, 50n, 60n, 70n, 80n], []),
      { pathId: 5n, type: t("sprite"), value: { m_Name: "btn_yellow", m_Rect: { x: 0, y: 0, width: 64, height: 32 }, m_Border: { x: 8, y: 8, z: 8, w: 8 }, m_PixelsToUnits: 100 } },
      { pathId: 6n, type: t("sprite"), value: { m_Name: "btn_grey", m_Rect: { x: 0, y: 0, width: 64, height: 32 }, m_Border: { x: 8, y: 8, z: 8, w: 8 }, m_PixelsToUnits: 100 } },
      // a sprite-swap cost button with its disabled sprite, interactable in the prefab and not
      ...go(70n, "Cost", [], [{ id: 72n, type: t("image"), value: { ...image(rgba(1, 0.9, 0.5, 1)), m_Sprite: p(5n) } }, { id: 73n, type: t("swapSelectable"), value: swapSelectable(72n, 1) }]),
      ...go(80n, "CostOff", [], [{ id: 82n, type: t("image"), value: { ...image(), m_Sprite: p(5n) } }, { id: 83n, type: t("swapSelectable"), value: swapSelectable(82n, 0) }]),
      // an input field: its own image tinted by its normal colour (white sprite, dark field)
      ...go(20n, "Field", [], [{ id: 22n, type: t("image"), value: image() }, { id: 23n, type: t("selectable"), value: selectable(22n, 1, dark, grey) }]),
      // a button tinting a child's image (target on another node), with a multiplier
      ...go(30n, "Button", [35n], [{ id: 33n, type: t("selectable"), value: selectable(37n, 1, rgba(1, 0.5, 0.5, 1), grey, 1, 1.5) }]),
      ...go(35n, "Face", [], [{ id: 37n, type: t("image"), value: image(rgba(0.5, 0.5, 1, 1)) }]),
      // not interactable in the prefab: drawn in its disabled colour
      ...go(40n, "Off", [], [{ id: 42n, type: t("image"), value: image() }, { id: 43n, type: t("selectable"), value: selectable(42n, 1, white, grey, 0) }]),
      // a control holding another control: each tints its own target only
      ...go(60n, "Outer", [65n], [{ id: 62n, type: t("image"), value: image() }, { id: 63n, type: t("selectable"), value: selectable(62n, 1, white, grey) }]),
      ...go(65n, "Inner", [], [{ id: 67n, type: t("image"), value: image() }, { id: 68n, type: t("selectable"), value: selectable(67n, 1, rgba(0.5, 1, 1, 1), rgba(0, 0, 1, 1)) }]),
      // a sprite-swap button: no tint
      ...go(50n, "Swap", [], [{ id: 52n, type: t("image"), value: image() }, { id: 53n, type: t("selectable"), value: selectable(52n, 2, dark, grey) }]),
    ],
  });
  return makeBundle({ files: [{ name: "CAB-tint", data: sf }] });
}

async function tree() {
  const bytes: Record<string, Uint8Array> = { ui_view_tint: bundle() };
  const w = new World(async (n) => bytes[n] ?? null);
  await w.loadBundle("ui_view_tint");
  return extractPrefab(w, "ui_view_tint").root;
}
const colorOf = (root: Awaited<ReturnType<typeof tree>>, path: string) => (root.find(path).component("Image") as UiOf<"Image">).color.map((x) => Math.round(x * 1000) / 1000);

describe("a Selectable's colour tint", () => {
  test("its target graphic is drawn in its colour times the normal colour (times the multiplier, at most 1)", async () => {
    const root = await tree();
    expect(colorOf(root, "Field")).toEqual([0.1, 0.1, 0.2, 0.5]);
    expect(colorOf(root, "Button/Face")).toEqual([0.75, 0.375, 0.75, 1]);
    expect(colorOf(root, "Off")).toEqual([0.5, 0.5, 0.5, 1]);
    expect(colorOf(root, "Swap")).toEqual([1, 1, 1, 1]);
  });

  test("set not interactable, the graphic takes the button's own disabled colour; interactable again, its normal one", async () => {
    const root = await tree();
    setInteractable(root.find("Button"), false);
    expect(colorOf(root, "Button/Face")).toEqual([0.375, 0.375, 0.75, 1]);
    setInteractable(root.find("Button"), true);
    expect(colorOf(root, "Button/Face")).toEqual([0.75, 0.375, 0.75, 1]);
  });
});

describe("setInteractable on tinted controls", () => {
  test("a control greys only its own target graphic, not a control inside it", async () => {
    const root = await tree();
    setInteractable(root.find("Outer"), false);
    expect(colorOf(root, "Outer")).toEqual([0.5, 0.5, 0.5, 1]);
    expect(colorOf(root, "Outer/Inner")).toEqual([0.5, 1, 1, 1]);
    setInteractable(root.find("Outer/Inner"), false);
    expect(colorOf(root, "Outer/Inner")).toEqual([0, 0, 1, 1]);
  });

  test("a colour a screen gave a tinted graphic survives being disabled and enabled again", async () => {
    const root = await tree();
    const face = root.find("Button/Face").component("Image") as UiOf<"Image">;
    face.color = [1, 0, 0, 1]; // the screen's colour, drawn at rest
    setInteractable(root.find("Button"), false);
    setInteractable(root.find("Button"), true);
    expect(colorOf(root, "Button/Face")).toEqual([1, 0, 0, 1]);
  });
});

describe("a Selectable's sprite swap", () => {
  const spriteOf = (root: Awaited<ReturnType<typeof tree>>, path: string) => (root.find(path).component("Image") as UiOf<"Image">).sprite?.name;
  test("not interactable, its target image shows the disabled sprite in its own colour (no tint, no fade); interactable again, its own sprite", async () => {
    const root = await tree();
    expect(spriteOf(root, "Cost")).toBe("btn_yellow");
    expect(spriteOf(root, "CostOff")).toBe("btn_grey");
    setInteractable(root.find("Cost"), false);
    expect(spriteOf(root, "Cost")).toBe("btn_grey");
    expect(colorOf(root, "Cost")).toEqual([1, 0.9, 0.5, 1]);
    setInteractable(root.find("Cost"), true);
    expect(spriteOf(root, "Cost")).toBe("btn_yellow");
    expect(colorOf(root, "Cost")).toEqual([1, 0.9, 0.5, 1]);
  });
});

describe("a cost button's icon", () => {
  test("drawn in the disabled label colour while the button cannot be pressed, white again when it can", () => {
    const iconImage = { kind: "Image", enabled: true, color: [1, 1, 1, 1] } as unknown as UiComponent;
    const icon = new UiNode({ name: "Icon", active: true, rect: null, components: [iconImage], children: [], refIds: ["icon"] });
    const cost = { kind: "Behaviour", enabled: true, nodeRefs: { _iconImage: "icon" }, colorRefs: { _disabledLabelColor: [0.2, 0.3, 0.4, 1] } } as unknown as UiComponent;
    const button = new UiNode({ name: "Cost Button", active: true, rect: null, components: [cost], children: [icon] });
    setInteractable(button, false);
    expect((iconImage as { color: number[] }).color).toEqual([0.2, 0.3, 0.4, 1]);
    setInteractable(button, true);
    expect((iconImage as { color: number[] }).color).toEqual([1, 1, 1, 1]);
  });
});
