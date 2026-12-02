import { describe, expect, test } from "vitest";
import { World } from "../../src/content/world";
import { extractPrefab } from "../../src/content/prefab";
import { makeBundle, makeSerialized, T, type NodeSpec } from "../support/make-bundle";

// The nodes a view's serialized fields point at carry those fields' names (a guide step points at a node by its view's
// field name): a field may hold the node's GameObject or one of its components; fields nested deeper, or pointing
// outside the prefab, name nothing.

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
  view: mb(
    T.struct("SerializedFields", "_serializedFields", [
      T.vector("AutoLocalizedFields", T.struct("AutoLocalizedLabel", "data", [T.pptr("Label", "MonoBehaviour"), T.string("LocKey")])),
      T.pptr("BattleButton", "MonoBehaviour"),
      T.pptr("StoreButton", "GameObject"),
      T.struct("Header", "Header", [T.pptr("Deep", "GameObject")]),
    ]),
  ),
  selectable: mb(
    T.int("m_Transition"),
    T.struct("ColorBlock", "m_Colors", [color("m_NormalColor"), color("m_HighlightedColor"), color("m_PressedColor"), color("m_SelectedColor"), color("m_DisabledColor"), T.float("m_ColorMultiplier"), T.float("m_FadeDuration")]),
    T.u8("m_Interactable", true),
    T.pptr("m_TargetGraphic", "MonoBehaviour"),
  ),
};
const typeList = Object.entries(TYPES);
const CLASS: Record<keyof typeof TYPES, number> = { bundle: 142, gameObject: 1, rectTransform: 224, script: 115, image: 114, view: 114, selectable: 114 };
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

function bundle() {
  const sf = makeSerialized({
    types,
    objects: [
      { pathId: 1n, type: t("bundle"), value: { m_Name: "ui_view_fields", m_Dependencies: [], m_Container: [["assets/fieldsview.prefab", { preloadIndex: 0, preloadSize: 1, asset: p(10n) }]] } },
      { pathId: 2n, type: t("script"), value: { m_ClassName: "Image" } },
      { pathId: 3n, type: t("script"), value: { m_ClassName: "FieldsViewMonoBehaviour" } },
      ...go(10n, "FieldsView", [20n, 30n, 40n], [{ id: 12n, type: t("view"), value: { m_Script: p(3n), _serializedFields: { AutoLocalizedFields: [], BattleButton: p(23n), StoreButton: p(30n), Header: { Deep: p(40n) } } } }]),
      ...go(20n, "Battle", [], [{ id: 23n, type: t("image"), value: { m_Script: p(2n), m_Color: white, m_Sprite: none, m_Type: 0, m_PreserveAspect: 0, m_FillCenter: 1, m_FillMethod: 0, m_FillAmount: 1, m_FillClockwise: 1, m_FillOrigin: 0, m_PixelsPerUnitMultiplier: 1 } }]),
      ...go(30n, "Store", [], []),
      ...go(40n, "Deep", [], []),
    ],
  });
  return makeBundle({ files: [{ name: "CAB-fields", data: sf }] });
}

async function tree() {
  const bytes: Record<string, Uint8Array> = { ui_view_fields: bundle() };
  const w = new World(async (n) => bytes[n] ?? null);
  await w.loadBundle("ui_view_fields");
  return extractPrefab(w, "ui_view_fields").root;
}

describe("a view's serialized fields", () => {
  test("name the nodes they point at, by a component or by the GameObject", async () => {
    const root = await tree();
    expect(root.find("Battle").fieldIds).toEqual(["BattleButton"]);
    expect(root.find("Store").fieldIds).toEqual(["StoreButton"]);
  });
  test("a field nested in a struct names nothing (a guide step names top-level fields only)", async () => {
    const root = await tree();
    expect(root.find("Deep").fieldIds).toBeUndefined();
    expect(root.fieldIds).toBeUndefined();
  });
});
