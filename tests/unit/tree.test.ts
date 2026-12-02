import { describe, expect, test, vi } from "vitest";
import { Assets, type WorkerPort } from "../../src/content/assets";
import { assetHandlers } from "../../src/content/handlers";
import { serve, type Request } from "../../src/content/rpc";
import { World } from "../../src/content/world";
import { Loc, parseLoc } from "../../src/content/loc";
import { hydrateTree, imageRefs, overlayOnTop, textOf, UiNode } from "../../src/ui/tree";
import { layoutTree } from "../../src/ui/layout";
import { extractPrefab, tmpAlignment } from "../../src/content/prefab";
import { makeBundle, makeSerialized, T, type NodeSpec } from "../support/make-bundle";

// Two synthetic bundles: a view prefab (canvas, image, label, grid, custom list component) whose sprite and list item
// prefab live in a shared bundle, as the real views reference theirs.

const vec2 = (name: string) => T.struct("Vector2f", name, [T.float("x"), T.float("y")]);
const vec3 = (name: string) => T.struct("Vector3f", name, [T.float("x"), T.float("y"), T.float("z")]);
const vec4 = (name: string, type = "Vector4f") => T.struct(type, name, [T.float("x"), T.float("y"), T.float("z"), T.float("w")]);
const color = (name: string) => T.struct("ColorRGBA", name, [T.float("r"), T.float("g"), T.float("b"), T.float("a")]);
const quat = (name: string) => T.struct("Quaternionf", name, [T.float("x"), T.float("y"), T.float("z"), T.float("w")]);
const padding = T.struct("RectOffset", "m_Padding", [T.int("m_Left"), T.int("m_Right"), T.int("m_Top"), T.int("m_Bottom")]);
const mb = (...fields: NodeSpec[]) =>
  T.struct("MonoBehaviour", "Base", [T.pptr("m_GameObject", "GameObject"), T.u8("m_Enabled", true), T.pptr("m_Script", "MonoScript"), T.string("m_Name"), ...fields]);

const TYPES = {
  bundle: T.struct("AssetBundle", "Base", [
    T.string("m_Name"),
    T.vector("m_Dependencies", T.string("data")),
    T.map("m_Container", T.string("first"), T.struct("AssetInfo", "second", [T.int("preloadIndex"), T.int("preloadSize"), T.pptr("asset", "Object")])),
  ]),
  gameObject: T.struct("GameObject", "Base", [
    T.vector("m_Component", T.struct("ComponentPair", "data", [T.pptr("component", "Component")])),
    T.string("m_Name"),
    T.bool("m_IsActive"),
  ]),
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
  canvas: T.struct("Canvas", "Base", [T.pptr("m_GameObject", "GameObject"), T.u8("m_Enabled", true), T.bool("m_OverrideSorting"), T.int("m_SortingOrder")]),
  image: mb(
    color("m_Color"),
    T.pptr("m_Sprite", "Sprite"),
    T.int("m_Type"),
    T.u8("m_PreserveAspect"),
    T.u8("m_FillCenter"),
    T.int("m_FillMethod"),
    T.float("m_FillAmount"),
    T.u8("m_FillClockwise"),
    T.int("m_FillOrigin", true),
    T.float("m_PixelsPerUnitMultiplier"),
  ),
  label: mb(
    T.string("m_text"),
    T.pptr("m_fontAsset", "TMP_FontAsset"),
    T.pptr("m_sharedMaterial", "Material"),
    color("m_fontColor"),
    T.float("m_fontSize"),
    T.u8("m_enableAutoSizing", true),
    T.float("m_fontSizeMin"),
    T.float("m_fontSizeMax"),
    T.int("m_fontStyle"),
    T.int("m_textAlignment"),
    T.int("m_HorizontalAlignment"),
    T.int("m_VerticalAlignment"),
    T.float("m_characterSpacing"),
    T.float("m_lineSpacing"),
    T.u8("m_enableWordWrapping", true),
    vec4("m_margin"),
  ),
  // a label with a vertex gradient, its own and a colour gradient preset's
  gradientLabel: mb(
    T.string("m_text"),
    T.pptr("m_fontAsset", "TMP_FontAsset"),
    T.pptr("m_sharedMaterial", "Material"),
    color("m_fontColor"),
    T.float("m_fontSize"),
    T.u8("m_enableVertexGradient", true),
    T.struct("VertexGradient", "m_fontColorGradient", [color("topLeft"), color("topRight"), color("bottomLeft"), color("bottomRight")]),
    T.pptr("m_fontColorGradientPreset", "MonoBehaviour"),
    vec4("m_margin"),
  ),
  colorGradient: mb(T.int("colorMode"), color("topLeft"), color("topRight"), color("bottomLeft"), color("bottomRight")),
  wrappedLinear: mb(padding, T.int("m_ChildAlignment"), T.float("_spacing")),
  wrappedExpanding: mb(padding, T.int("m_ChildAlignment"), T.float("_spacing"), T.u8("_autoExpandListItemDimensions", true)),
  grid: mb(padding, T.int("m_ChildAlignment"), T.int("_startCorner"), T.int("_startAxis"), vec2("_cellSize"), vec2("_spacing"), T.int("_constraint"), T.int("_constraintCount"), T.u8("_centerAlignIncompleteAxis", true)),
  list: mb(T.pptr("_listItem", "MonoBehaviour"), T.pptr("_filledSprite", "Sprite"), color("_tint"), T.pptr("_lookup", "MonoBehaviour"), T.float("_gap"), T.struct("Fields", "_serializedFields", [T.pptr("Extra", "GameObject"), T.pptr("Inside", "GameObject"), T.pptr("Local", "GameObject")])),
  // a view's behaviour: its serialized fields hold the labels it localizes when it initializes
  view: mb(
    T.struct("ViewFields", "_serializedFields", [
      T.pptr("MainCanvas", "Canvas"),
      T.vector("AutoLocalizedFields", T.struct("AutoLocalizedLabel", "data", [T.pptr("Label", "MonoBehaviour"), T.string("LocKey")])),
    ]),
  ),
  // a ScriptableObject (no GameObject) listing sprites, as a sprite sheet lookup does
  lookup: mb(T.vector("_sprites", T.pptr("data", "Sprite"))),
  customGroup: mb(padding, T.int("m_ChildAlignment"), T.float("_spacing"), T.float("_minItem")),
  aspectFitter: mb(T.int("m_AspectMode"), T.float("m_AspectRatio")),
  squish: mb(T.u8("_overridePivot", true), vec2("_overridePivotValue"), T.u8("_overrideTransform", true), T.pptr("_overrideTransformValue", "Transform")),
  scaler: mb(T.int("m_UiScaleMode"), T.float("m_ReferencePixelsPerUnit"), T.float("m_ScaleFactor"), vec2("m_ReferenceResolution"), T.int("m_ScreenMatchMode"), T.float("m_MatchWidthOrHeight")),
  named: T.struct("Named", "Base", [T.string("m_Name")]),
  sprite: T.struct("Sprite", "Base", [T.string("m_Name"), T.struct("Rectf", "m_Rect", [T.float("x"), T.float("y"), T.float("width"), T.float("height")]), vec4("m_Border"), T.float("m_PixelsToUnits")]),
};
const typeList = Object.entries(TYPES);
const CLASS: Record<keyof typeof TYPES, number> = {
  bundle: 142,
  gameObject: 1,
  rectTransform: 224,
  script: 115,
  canvas: 223,
  image: 114,
  label: 114,
  gradientLabel: 114,
  colorGradient: 114,
  wrappedLinear: 114,
  wrappedExpanding: 114,
  grid: 114,
  list: 114,
  view: 114,
  lookup: 114,
  aspectFitter: 114,
  customGroup: 114,
  squish: 114,
  scaler: 114,
  named: 128,
  sprite: 213,
};
const t = (k: keyof typeof TYPES) => typeList.findIndex(([n]) => n === k);
const types = typeList.map(([k, root]) => ({ classId: CLASS[k as keyof typeof TYPES], root }));

const p = (pathId: bigint, fileId = 0) => ({ fileId, pathId });
const none = p(0n);
const v2 = (x: number, y: number) => ({ x, y });
const white = { r: 1, g: 1, b: 1, a: 1 };

/** a GameObject (id), its RectTransform (id + 1) and components */
function go(id: bigint, name: string, children: bigint[], comps: { id: bigint; type: number; value: Record<string, unknown> }[], extra: Partial<Record<string, unknown>> = {}) {
  return [
    { pathId: id, type: t("gameObject"), value: { m_Component: [p(id + 1n), ...comps.map((c) => p(c.id))].map((component) => ({ component })), m_Name: name, m_IsActive: extra.active ?? true } },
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
        m_AnchoredPosition: v2(1, 2),
        m_SizeDelta: v2(3, 4),
        m_Pivot: v2(0.5, 0.5),
        ...(extra.rt as object),
      },
    },
    ...comps.map((c) => ({ pathId: c.id, type: c.type, value: { m_GameObject: p(id), m_Enabled: 1, ...c.value } })),
  ];
}
const behaviour = (scriptId: bigint, rest: Record<string, unknown>) => ({ m_Script: p(scriptId), m_Name: "", ...rest });

function sharedBundle() {
  const sf = makeSerialized({
    types,
    objects: [
      { pathId: 1n, type: t("bundle"), value: { m_Name: "shared", m_Dependencies: [], m_Container: [] } },
      { pathId: 2n, type: t("script"), value: { m_ClassName: "UnitListItem" } },
      { pathId: 3n, type: t("named"), value: { m_Name: "Titillium-Black SDF" } },
      { pathId: 4n, type: t("named"), value: { m_Name: "Titillium-Black SDF - Drop Shadow" } },
      { pathId: 5n, type: t("sprite"), value: { m_Name: "frame", m_Rect: { x: 0, y: 0, width: 64, height: 32 }, m_Border: { x: 8, y: 4, z: 8, w: 4 }, m_PixelsToUnits: 100 } },
      { pathId: 6n, type: t("sprite"), value: { m_Name: "star", m_Rect: { x: 0, y: 0, width: 16, height: 16 }, m_Border: { x: 0, y: 0, z: 0, w: 0 }, m_PixelsToUnits: 100 } },
      // the list item prefab: root with the UnitListItem behaviour, one child
      ...go(100n, "UnitListItem", [110n], [{ id: 102n, type: t("list"), value: behaviour(2n, { _listItem: none, _filledSprite: none, _tint: white, _lookup: none, _gap: 0, _serializedFields: { Extra: none, Inside: none, Local: none } }) }]),
      ...go(110n, "Icon", [], []),
      { pathId: 120n, type: t("lookup"), value: { m_GameObject: none, m_Enabled: 1, ...behaviour(2n, { _sprites: [p(5n), p(6n)] }) } },
      // a colour gradient preset (a ScriptableObject)
      { pathId: 130n, type: t("colorGradient"), value: { m_GameObject: none, m_Enabled: 1, ...behaviour(2n, { colorMode: 3, topLeft: { r: 1, g: 0, b: 0, a: 1 }, topRight: { r: 0, g: 1, b: 0, a: 1 }, bottomLeft: { r: 0, g: 0, b: 1, a: 1 }, bottomRight: white }) } },
    ],
  });
  return makeBundle({ files: [{ name: "CAB-shared", data: sf }] });
}

function viewBundle() {
  const sf = makeSerialized({
    types,
    externals: ["archive:/CAB-shared/CAB-shared"],
    objects: [
      { pathId: 1n, type: t("bundle"), value: { m_Name: "ui_view_test", m_Dependencies: ["shared"], m_Container: [["assets/views/test.prefab", { preloadIndex: 0, preloadSize: 1, asset: p(10n) }]] } },
      { pathId: 2n, type: t("script"), value: { m_ClassName: "Image" } },
      { pathId: 3n, type: t("script"), value: { m_ClassName: "Label" } },
      { pathId: 4n, type: t("script"), value: { m_ClassName: "WrappedGridLayoutGroup" } },
      { pathId: 5n, type: t("script"), value: { m_ClassName: "ListView" } },
      { pathId: 6n, type: t("script"), value: { m_ClassName: "CanvasScaler" } },
      { pathId: 7n, type: t("script"), value: { m_ClassName: "PressScale" } },
      { pathId: 8n, type: t("script"), value: { m_ClassName: "WrappedVerticalLayoutGroup" } },
      { pathId: 9n, type: t("script"), value: { m_ClassName: "TestView" } },
      { pathId: 160n, type: t("script"), value: { m_ClassName: "LevelsLayout" } },
      // pivots driven at runtime by a press-scale component are stored as 0, like every driven RectTransform value
      ...go(50n, "Squished", [], [{ id: 52n, type: t("squish"), value: behaviour(7n, { _overridePivot: 0, _overridePivotValue: v2(0.5, 0.5), _overrideTransform: 0, _overrideTransformValue: none }) }], { rt: { m_Pivot: v2(0, 0) } }),
      ...go(60n, "Pivoted", [], [{ id: 62n, type: t("squish"), value: behaviour(7n, { _overridePivot: 1, _overridePivotValue: v2(0, 0.5), _overrideTransform: 0, _overrideTransformValue: none }) }], { rt: { m_Pivot: v2(0, 0) } }),
      ...go(70n, "Driver", [80n], [{ id: 72n, type: t("squish"), value: behaviour(7n, { _overridePivot: 0, _overridePivotValue: v2(0.5, 0.5), _overrideTransform: 1, _overrideTransformValue: p(81n) }) }], { rt: { m_Pivot: v2(0.25, 0.75) } }),
      ...go(80n, "Target", [], [], { rt: { m_Pivot: v2(0, 0) } }),
      // a list's own layout group: places its items at their own size, `_spacing` apart (no child size control)
      ...go(85n, "Tabs", [], [{ id: 87n, type: t("wrappedLinear"), value: behaviour(8n, { m_Padding: { m_Left: 0, m_Right: 0, m_Top: 0, m_Bottom: 0 }, m_ChildAlignment: 0, _spacing: 12 }) }]),
      // a list group whose items span the list across (auto-expand)
      // an aspect ratio fitter: height controls width, 1:1
      ...go(150n, "Levels", [], [{ id: 152n, type: t("customGroup"), value: behaviour(160n, { m_Padding: { m_Left: 0, m_Right: 0, m_Top: 0, m_Bottom: 0 }, m_ChildAlignment: 0, _spacing: 5, _minItem: 125 }) }]),
      ...go(140n, "Handle", [], [{ id: 142n, type: t("aspectFitter"), value: behaviour(8n, { m_AspectMode: 2, m_AspectRatio: 1 }) }]),
      ...go(130n, "Abilities", [], [{ id: 132n, type: t("wrappedExpanding"), value: behaviour(8n, { m_Padding: { m_Left: 0, m_Right: 0, m_Top: 0, m_Bottom: 0 }, m_ChildAlignment: 0, _spacing: 8, _autoExpandListItemDimensions: 1 }) }]),
      ...go(10n, "View", [20n, 30n, 40n, 50n, 60n, 70n, 85n, 130n, 140n, 150n, 170n, 180n], [
        { id: 12n, type: t("canvas"), value: { m_OverrideSorting: false, m_SortingOrder: 3 } },
        { id: 13n, type: t("scaler"), value: behaviour(6n, { m_UiScaleMode: 1, m_ReferencePixelsPerUnit: 100, m_ScaleFactor: 1, m_ReferenceResolution: v2(2436, 1125), m_ScreenMatchMode: 0, m_MatchWidthOrHeight: 0 }) },
        // the labels the view localizes: one fine, one without a key, one on an image (not a label), one on nothing
        {
          id: 14n,
          type: t("view"),
          value: behaviour(9n, {
            _serializedFields: {
              MainCanvas: p(12n),
              AutoLocalizedFields: [
                { Label: p(32n), LocKey: "TEST_TITLE" },
                { Label: p(92n), LocKey: "" },
                { Label: p(22n), LocKey: "TEST_FRAME" },
                { Label: none, LocKey: "TEST_NOTHING" },
              ],
            },
          }),
        },
      ], { rt: { m_LocalScale: { x: 0, y: 0, z: 0 } } }),
      ...go(20n, "Frame", [], [
        {
          id: 22n,
          type: t("image"),
          value: behaviour(2n, { m_Color: { r: 1, g: 0.5, b: 0.25, a: 0.75 }, m_Sprite: p(5n, 1), m_Type: 1, m_PreserveAspect: 0, m_FillCenter: 1, m_FillMethod: 4, m_FillAmount: 1, m_FillClockwise: 1, m_FillOrigin: 0, m_PixelsPerUnitMultiplier: 2 }),
        },
      ]),
      ...go(30n, "Title", [], [
        {
          id: 32n,
          type: t("label"),
          value: behaviour(3n, {
            m_text: "*HEADER",
            m_fontAsset: p(3n, 1),
            m_sharedMaterial: p(4n, 1),
            m_fontColor: white,
            m_fontSize: 50,
            m_enableAutoSizing: 1,
            m_fontSizeMin: 12,
            m_fontSizeMax: 48,
            m_fontStyle: 16,
            // saved before TMP split its alignment: the combined field (center, middle) wins over the split defaults
            m_textAlignment: 514,
            m_HorizontalAlignment: 1,
            m_VerticalAlignment: 256,
            m_characterSpacing: 2,
            m_lineSpacing: 0,
            m_enableWordWrapping: 1,
            m_margin: { x: 1, y: 2, z: 3, w: 4 },
          }),
        },
      ], { active: false }),
      ...go(40n, "Content", [], [
        { id: 42n, type: t("grid"), value: behaviour(4n, { m_Padding: { m_Left: 1, m_Right: 2, m_Top: 30, m_Bottom: 100 }, m_ChildAlignment: 1, _startCorner: 0, _startAxis: 0, _cellSize: v2(285, 334), _spacing: v2(30, 30), _constraint: 0, _constraintCount: 2, _centerAlignIncompleteAxis: 1 }) },
        // the list item by its component (another file) and by its GameObject; a GameObject of this prefab is no prefab
        // reference, another prefab of this file (a second root, as a view's own list item or tab) is; both named by a
        // component of theirs here
        { id: 43n, type: t("list"), value: behaviour(5n, { _listItem: p(102n, 1), _filledSprite: p(6n, 1), _tint: { r: 0.5, g: 0.25, b: 1, a: 0.5 }, _lookup: p(120n, 1), _gap: 7.5, _serializedFields: { Extra: p(100n, 1), Inside: p(22n), Local: p(92n) } }) },
      ]),
      ...go(90n, "Local Item", [95n], [{ id: 92n, type: t("label"), value: behaviour(3n, { m_text: "", m_fontAsset: none, m_sharedMaterial: none, m_fontColor: white, m_fontSize: 1, m_enableAutoSizing: 0, m_fontSizeMin: 1, m_fontSizeMax: 1, m_fontStyle: 0, m_textAlignment: 65535, m_HorizontalAlignment: 1, m_VerticalAlignment: 256, m_characterSpacing: 0, m_lineSpacing: 0, m_enableWordWrapping: 0, m_margin: { x: 0, y: 0, z: 0, w: 0 } }) }]),
      ...go(95n, "Local Child", [], []),
      // labels with a vertex gradient: their own, and a preset's (which wins)
      ...go(170n, "Own Gradient", [], [{ id: 172n, type: t("gradientLabel"), value: behaviour(3n, { m_text: "", m_fontAsset: none, m_sharedMaterial: none, m_fontColor: white, m_fontSize: 1, m_enableVertexGradient: 1, m_fontColorGradient: { topLeft: white, topRight: white, bottomLeft: { r: 0, g: 0, b: 0, a: 1 }, bottomRight: { r: 0, g: 0, b: 0, a: 1 } }, m_fontColorGradientPreset: none, m_margin: { x: 0, y: 0, z: 0, w: 0 } }) }]),
      ...go(180n, "Preset Gradient", [], [{ id: 182n, type: t("gradientLabel"), value: behaviour(3n, { m_text: "", m_fontAsset: none, m_sharedMaterial: none, m_fontColor: white, m_fontSize: 1, m_enableVertexGradient: 1, m_fontColorGradient: { topLeft: white, topRight: white, bottomLeft: white, bottomRight: white }, m_fontColorGradientPreset: p(130n, 1), m_margin: { x: 0, y: 0, z: 0, w: 0 } }) }]),
    ],
  });
  return makeBundle({ files: [{ name: "CAB-view", data: sf }] });
}

async function world() {
  const bytes: Record<string, Uint8Array> = { shared: sharedBundle(), ui_view_test: viewBundle() };
  const w = new World(async (n) => bytes[n] ?? null);
  await w.loadBundle("ui_view_test");
  return w;
}

describe("a TMP label's alignment", () => {
  test("the combined field wins until converted (65535), then the split fields hold it", () => {
    expect(tmpAlignment({ m_textAlignment: 257, m_HorizontalAlignment: 4, m_VerticalAlignment: 1024 })).toEqual({ halign: 1, valign: 256 });
    expect(tmpAlignment({ m_textAlignment: 1028, m_HorizontalAlignment: 1, m_VerticalAlignment: 256 })).toEqual({ halign: 4, valign: 1024 });
    expect(tmpAlignment({ m_textAlignment: 65535, m_HorizontalAlignment: 2, m_VerticalAlignment: 512 })).toEqual({ halign: 2, valign: 512 });
    expect(tmpAlignment({ m_HorizontalAlignment: 4, m_VerticalAlignment: 1024 })).toEqual({ halign: 4, valign: 1024 }); // a label without the old field
  });
});

describe("extractPrefab", () => {
  test("the container's prefab as a node tree with its RectTransforms", async () => {
    const tree = extractPrefab(await world(), "ui_view_test");
    expect(tree.bundle).toBe("ui_view_test");
    expect(tree.path).toBe("assets/views/test.prefab");
    const root = tree.root;
    expect(root.name).toBe("View");
    expect(root.children.map((c) => c.name)).toEqual(["Frame", "Title", "Content", "Squished", "Pivoted", "Driver", "Tabs", "Abilities", "Handle", "Levels", "Own Gradient", "Preset Gradient"]);
    expect(root.scale).toEqual({ x: 0, y: 0 });
    expect(root.find("Title").active).toBe(false);
    expect(root.find("Frame").rect).toEqual({ anchorMin: v2(0, 0), anchorMax: v2(1, 1), pivot: v2(0.5, 0.5), anchoredPosition: v2(1, 2), sizeDelta: v2(3, 4) });
    expect(root.components).toEqual([
      { kind: "Canvas", type: "Canvas", enabled: true, sortingOrder: 3, overrideSorting: false },
      { kind: "Scaler", type: "CanvasScaler", enabled: true, mode: 1, ref: v2(2436, 1125), match: 0, screenMatchMode: 0, scaleFactor: 1, refPpu: 100 },
      expect.objectContaining({ kind: "Other", type: "TestView" }),
    ]);
  });

  test("a view's localized-fields list: each listed label gets its Loc key; a broken entry is warned about and skipped", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const tree = extractPrefab(await world(), "ui_view_test");
      expect(tree.root.find("Title").component("Text")?.locKey).toBe("TEST_TITLE");
      expect(tree.prefabs["ui_view_test:90"]!.component("Text")?.locKey).toBeUndefined();
      expect("locKey" in tree.root.find("Frame").components[0]!).toBe(false);
      const warned = warn.mock.calls.map((c) => String(c[0]));
      expect(warned).toHaveLength(3);
      for (const w of warned) expect(w).toMatch(/^ui_view_test \(TestView\): /);
      expect(warned.join("\n")).toMatch(/TEST_FRAME/);
      expect(warned.join("\n")).toMatch(/TEST_NOTHING/);
    } finally {
      warn.mockRestore();
    }
  });

  test("a press-scale component's driven pivot: the centre, its override value, or on its override transform", async () => {
    const root = extractPrefab(await world(), "ui_view_test").root;
    expect(root.find("Squished").rect!.pivot).toEqual(v2(0.5, 0.5));
    expect(root.find("Pivoted").rect!.pivot).toEqual(v2(0, 0.5));
    expect(root.find("Driver").rect!.pivot).toEqual(v2(0.25, 0.75));
    expect(root.find("Driver/Target").rect!.pivot).toEqual(v2(0.5, 0.5));
  });

  test("Image: sprite in another bundle, with its size, border and ppu", async () => {
    const img = extractPrefab(await world(), "ui_view_test").root.find("Frame").components[0];
    expect(img).toEqual({
      kind: "Image",
      type: "Image",
      enabled: true,
      sprite: { bundle: "shared", pathId: 5n, w: 64, h: 32, border: [8, 4, 8, 4], ppu: 100, name: "frame" },
      color: [1, 0.5, 0.25, 0.75],
      imageType: 1,
      fillMethod: 4,
      fillAmount: 1,
      fillOrigin: 0,
      fillClockwise: true,
      preserveAspect: false,
      fillCenter: true,
      ppuMul: 2,
      slicedFill: false,
    });
  });

  test("TMP label with font and material names", async () => {
    const label = extractPrefab(await world(), "ui_view_test").root.find("Title").components[0];
    expect(label).toEqual({
      kind: "Text",
      type: "Label",
      enabled: true,
      text: "*HEADER",
      locKey: "TEST_TITLE",
      font: "Titillium-Black SDF",
      fontRef: "shared:3",
      material: "Titillium-Black SDF - Drop Shadow",
      materialRef: "shared:4",
      size: 50,
      autoSize: true,
      sizeMin: 12,
      sizeMax: 48,
      color: [1, 1, 1, 1],
      halign: 2,
      valign: 512,
      style: 16,
      spacing: 2,
      lineSpacing: 0,
      wrap: true,
      margin: [1, 2, 3, 4],
    });
  });

  test("a label's vertex gradient: its own colours, or its colour gradient preset's when it names one", async () => {
    const root = extractPrefab(await world(), "ui_view_test").root;
    const gradient = (name: string) => (root.find(name).components[0] as { gradient?: unknown }).gradient;
    expect(gradient("Own Gradient")).toEqual([
      [1, 1, 1, 1],
      [1, 1, 1, 1],
      [0, 0, 0, 1],
      [0, 0, 0, 1],
    ]);
    expect(gradient("Preset Gradient")).toEqual([
      [1, 0, 0, 1],
      [0, 1, 0, 1],
      [0, 0, 1, 1],
      [1, 1, 1, 1],
    ]);
  });

  test("a custom grid group and the prefabs and sprites a custom component references", async () => {
    const tree = extractPrefab(await world(), "ui_view_test");
    const [grid, list] = tree.root.find("Content").components;
    expect(grid).toEqual({
      kind: "GridLayout",
      type: "WrappedGridLayoutGroup",
      enabled: true,
      padding: { left: 1, right: 2, top: 30, bottom: 100 },
      cellSize: v2(285, 334),
      spacing: v2(30, 30),
      startCorner: 0,
      startAxis: 0,
      constraint: 0,
      constraintCount: 2,
      childAlignment: 1,
      centerIncomplete: true,
    });
    expect(list).toEqual({
      kind: "Other",
      type: "ListView",
      enabled: true,
      prefabRefs: { _listItem: "shared:100", "_serializedFields.Extra": "shared:100", "_serializedFields.Local": "ui_view_test:90" },
      // a field pointing at a node of the same view: a node reference (that node carries the id among its refIds)
      nodeRefs: { "_serializedFields.Inside": "#CAB-view:21" },
      // a widget's sprite field (e.g. the filled star the rarity widget swaps in): drawn only at run time
      // a sprite sheet lookup (a ScriptableObject) is followed into its sprites, which keep their names to be found by
      spriteRefs: {
        _filledSprite: { bundle: "shared", pathId: 6n, w: 16, h: 16, border: [0, 0, 0, 0], ppu: 100, name: "star" },
        "_lookup._sprites.0": { bundle: "shared", pathId: 5n, w: 64, h: 32, border: [8, 4, 8, 4], ppu: 100, name: "frame" },
        "_lookup._sprites.1": { bundle: "shared", pathId: 6n, w: 16, h: 16, border: [0, 0, 0, 0], ppu: 100, name: "star" },
      },
      // colour fields (a state's tint the code applies at run time)
      colorRefs: { _tint: [0.5, 0.25, 1, 0.5] },
      // a component the drawing does not know keeps its own number fields (not the looked-up object's)
      numberRefs: { _gap: 7.5 },
    });
    expect(Object.keys(tree.prefabs).sort()).toEqual(["shared:100", "ui_view_test:90"]);
    expect(tree.prefabs["ui_view_test:90"]!.find("Local Child").name).toBe("Local Child");
    const item = tree.prefabs["shared:100"]!;
    expect(item.name).toBe("UnitListItem");
    expect(item.find("Icon").name).toBe("Icon");
  });

  test("a custom vertical list group: its own spacing; children keep their own size", async () => {
    const tabs = extractPrefab(await world(), "ui_view_test").root.find("Tabs").components[0];
    expect(tabs).toMatchObject({ kind: "LinearLayout", vertical: true, spacing: 12, controlW: false, controlH: false, expandW: false, expandH: false });
  });

  test("a list group with auto-expand: its items span the list across, keeping their own height", async () => {
    const list = extractPrefab(await world(), "ui_view_test").root.find("Abilities").components[0];
    expect(list).toMatchObject({ kind: "LinearLayout", vertical: true, spacing: 8, controlW: true, expandW: true, controlH: false, expandH: false });
  });

  test("a custom layout group that is neither vertical nor horizontal: left to the screen, with its numbers", async () => {
    expect(extractPrefab(await world(), "ui_view_test").root.find("Levels").components[0]).toMatchObject({ kind: "Other", type: "LevelsLayout", numberRefs: { _spacing: 5, _minItem: 125 } });
  });

  test("an aspect ratio fitter: its mode and ratio", async () => {
    expect(extractPrefab(await world(), "ui_view_test").root.find("Handle").components[0]).toMatchObject({ kind: "Aspect", mode: 2, ratio: 1 });
  });

  test("survives a structured clone (the worker boundary) once hydrated; lists its images", async () => {
    const tree = hydrateTree(structuredClone(extractPrefab(await world(), "ui_view_test")));
    expect(tree.root).toBeInstanceOf(UiNode);
    expect(tree.prefabs["shared:100"]!.find("Icon")).toBeInstanceOf(UiNode);
    expect(textOf(tree.root.find("Title"))).toBe("*HEADER");
    expect(imageRefs(tree)).toEqual([
      { bundle: "shared", pathId: 5n },
      { bundle: "shared", pathId: 6n },
    ]);
  });

  test("a bundle without a GameObject in its container is refused", async () => {
    const w = await world();
    await w.loadBundle("shared");
    expect(() => extractPrefab(w, "shared")).toThrow(/shared: no prefab in the container/);
  });

  test("a bundle with several prefabs: the one named (its container path's file name)", async () => {
    const w = await world();
    await w.loadBundle("ui_view_test");
    expect(extractPrefab(w, "ui_view_test", "test").path).toBe("assets/views/test.prefab");
    expect(extractPrefab(w, "ui_view_test", "TEST").path).toBe("assets/views/test.prefab"); // container paths are lower case
    expect(() => extractPrefab(w, "ui_view_test", "world")).toThrow(/ui_view_test: no prefab "world" in the container/);
  });

  test("Assets.prefab: extracted in the worker, UiNodes again on the main thread", async () => {
    const handlers = assetHandlers(await world(), async () => ({}) as ImageBitmap);
    const port: WorkerPort = {
      onmessage: null,
      postMessage(msg) {
        void serve(handlers, { postMessage: (m) => port.onmessage?.({ data: structuredClone(m) } as MessageEvent) })(msg as Request);
      },
    };
    const tree = await new Assets(port).prefab("ui_view_test");
    expect(tree.root).toBeInstanceOf(UiNode);
    expect((await new Assets(port).prefab("ui_view_test", "test")).path).toBe("assets/views/test.prefab");
    expect(tree.root.find("Frame").component("Image")?.sprite?.pathId).toBe(5n);
    expect(textOf(tree.root.find("Title"))).toBe("*HEADER"); // no Loc given: the prefab's own text
  });

  test("Assets.prefab with a Loc: the view as it initializes, its listed labels localized", async () => {
    const handlers = assetHandlers(await world(), async () => ({}) as ImageBitmap);
    const port: WorkerPort = {
      onmessage: null,
      postMessage(msg) {
        void serve(handlers, { postMessage: (m) => port.onmessage?.({ data: structuredClone(m) } as MessageEvent) })(msg as Request);
      },
    };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const tree = await new Assets(port, { loc: new Loc(parseLoc("TEST_TITLE|Title")) }).prefab("ui_view_test");
      expect(textOf(tree.root.find("Title"))).toBe("Title");
    } finally {
      warn.mockRestore();
    }
  });
});

describe("UiNode.find with names holding a slash", () => {
  test("a node named \"Player/Club\" is found by its path", async () => {
    const { build } = await import("../support/ui-tree");
    const root = build("Item", { "Player/Club/Level/Name/Name": [] });
    // build() splits at every "/": rename to the nodes the prefab has ("Player/Club" > "Level/Name" > "Name")
    const player = root.children[0]!;
    const club = player.children[0]!;
    const level = club.children[0]!;
    const nameNode = level.children[0]!;
    player.name = "Player/Club";
    player.children = [level];
    level.name = "Level/Name";
    level.children = nameNode.children;
    expect(root.find("Player/Club/Level/Name/Name").name).toBe("Name");
    expect(root.find("Player/Club/Level/Name").name).toBe("Level/Name");
    void club;
    expect(() => root.find("Player/Club/Nope")).toThrow(/no child/);
  });
});

describe("parent links", () => {
  const node = (name: string, children: UiNode[] = []) => new UiNode({ name, active: true, rect: null, components: [], children });

  test("a node built with children is their parent; a clone links its own copies, not the original's parent", () => {
    const leaf = node("Leaf");
    const root = node("Root", [node("Mid", [leaf])]);
    expect(leaf.parent?.name).toBe("Mid");
    expect(leaf.parent?.parent).toBe(root);
    expect(root.parent).toBeNull();
    const copy = root.find("Mid").clone();
    expect(copy.parent).toBeNull();
    expect(copy.find("Leaf").parent).toBe(copy);
  });

  test("the layout links children a screen swapped in", () => {
    const root = node("Root", [node("List")]);
    const item = node("Item", [node("Label")]);
    root.find("List").children = [item];
    expect(item.parent).toBeNull();
    layoutTree({ root }, { w: 100, h: 100 });
    expect(item.parent).toBe(root.find("List"));
    expect(item.find("Label").parent).toBe(item);
  });
});

describe("overlayOnTop", () => {
  const node = (name: string, children: UiNode[] = []) => new UiNode({ name, active: true, rect: null, components: [], children });
  test("a view's overlay canvas goes after its camera's canvas; a view without one stays as it is", () => {
    const root = node("View", [node("Overlay Canvas"), node("World"), node("Other")]);
    overlayOnTop(root);
    expect(root.children.map((c) => c.name)).toEqual(["World", "Other", "Overlay Canvas"]);
    const plain = node("View", [node("A"), node("B")]);
    const before = plain.children;
    overlayOnTop(plain);
    expect(plain.children).toBe(before);
  });
});
