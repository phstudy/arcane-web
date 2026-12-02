import { describe, expect, test } from "vitest";
import { World } from "../../src/content/world";
import { extractPrefab } from "../../src/content/prefab";
import { extractFontMapping, type PrimaryFont } from "../../src/content/font-mapping";
import { mapViewFonts, presetCopy, presetKey, presetParts } from "../../src/ui/font-mapping";
import { FontStore } from "../../src/ui/font-store";
import type { UiMaterialData } from "../../src/content/ui-material";
import { refNode, UiNode, type UiComponent, type UiOf, type UiTree } from "../../src/ui/tree";
import { makeBundle, makeSerialized, T, type NodeSpec } from "../support/make-bundle";

// The language's primary font: read from the content set's font mapping, put on a view's labels (its label class, its
// input fields' text and placeholder, the texts whose font its list names), each keeping its material's look.

const vec2 = (name: string) => T.struct("Vector2f", name, [T.float("x"), T.float("y")]);
const vec3 = (name: string) => T.struct("Vector3f", name, [T.float("x"), T.float("y"), T.float("z")]);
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
  view: mb(T.struct("SerializedFields", "_serializedFields", [T.vector("AutoLocalizedFields", T.struct("AutoLocalizedLabel", "data", [T.pptr("Label", "MonoBehaviour"), T.string("LocKey")])), T.vector("FontsForBundledFallbackInjection", T.pptr("data", "MonoBehaviour"))])),
  input: mb(T.pptr("m_TextComponent", "MonoBehaviour"), T.pptr("m_Placeholder", "MonoBehaviour"), T.pptr("m_GlobalFontAsset", "MonoBehaviour"), T.int("m_CharacterLimit")),
  plain: mb(),
  mapping: mb(T.vector("_languageFonts", T.struct("LanguageFonts", "data", [T.int("Language"), T.pptr("PrimaryFont", "MonoBehaviour")]))),
  font: mb(
    T.struct("FaceInfo", "m_FaceInfo", [T.float("m_PointSize"), T.float("m_Scale"), T.float("m_LineHeight"), T.float("m_AscentLine"), T.float("m_DescentLine"), T.float("m_CapLine")]),
    T.pptr("material", "Material"),
  ),
  material: T.struct("Material", "Base", [T.string("m_Name")]),
};
const typeList = Object.entries(TYPES);
const CLASS: Record<keyof typeof TYPES, number> = { bundle: 142, gameObject: 1, rectTransform: 224, script: 115, view: 114, input: 114, plain: 114, mapping: 114, font: 114, material: 21 };
const t = (k: keyof typeof TYPES) => typeList.findIndex(([n]) => n === k);
const types = typeList.map(([k, root]) => ({ classId: CLASS[k as keyof typeof TYPES], root }));
const p = (pathId: bigint) => ({ fileId: 0, pathId });
const none = p(0n);
const v2 = (x: number, y: number) => ({ x, y });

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

const face = { m_PointSize: 100, m_Scale: 1, m_LineHeight: 120, m_AscentLine: 90, m_DescentLine: -30, m_CapLine: 70 };

function fontsBundle() {
  const sf = makeSerialized({
    types,
    objects: [
      { pathId: 1n, type: t("bundle"), value: { m_Name: "ui_fonts", m_Dependencies: [], m_Container: [["assets/fonts/fontmapping.asset", { preloadIndex: 0, preloadSize: 1, asset: p(5n) }]] } },
      { pathId: 2n, type: t("script"), value: { m_ClassName: "FontMapping" } },
      { pathId: 5n, type: t("mapping"), value: { m_GameObject: none, m_Enabled: 1, m_Script: p(2n), m_Name: "FontMapping", _languageFonts: [{ Language: 4, PrimaryFont: p(7n) }, { Language: 4, PrimaryFont: p(8n) }, { Language: 5, PrimaryFont: none }, { Language: 99, PrimaryFont: p(7n) }] } },
      { pathId: 7n, type: t("font"), value: { m_GameObject: none, m_Enabled: 1, m_Script: p(2n), m_Name: "Cjk SDF", m_FaceInfo: face, material: p(9n) } },
      { pathId: 8n, type: t("font"), value: { m_GameObject: none, m_Enabled: 1, m_Script: p(2n), m_Name: "Other SDF", m_FaceInfo: face, material: none } },
      { pathId: 9n, type: t("material"), value: { m_Name: "Cjk SDF Material" } },
    ],
  });
  return makeBundle({ files: [{ name: "CAB-fonts", data: sf }] });
}

function viewBundle() {
  const sf = makeSerialized({
    types,
    objects: [
      { pathId: 1n, type: t("bundle"), value: { m_Name: "ui_view_input", m_Dependencies: [], m_Container: [["assets/inputview.prefab", { preloadIndex: 0, preloadSize: 1, asset: p(10n) }]] } },
      { pathId: 2n, type: t("script"), value: { m_ClassName: "InputLabel" } },
      { pathId: 3n, type: t("script"), value: { m_ClassName: "InputViewMonoBehaviour" } },
      { pathId: 4n, type: t("script"), value: { m_ClassName: "Marker" } },
      { pathId: 6n, type: t("font"), value: { m_GameObject: none, m_Enabled: 1, m_Script: p(4n), m_Name: "Listed SDF", m_FaceInfo: face, material: none } },
      ...go(10n, "InputView", [20n, 30n, 40n], [{ id: 12n, type: t("view"), value: { m_Script: p(3n), _serializedFields: { AutoLocalizedFields: [], FontsForBundledFallbackInjection: [p(6n)] } } }]),
      ...go(20n, "Field", [], [{ id: 23n, type: t("input"), value: { m_Script: p(2n), m_TextComponent: p(33n), m_Placeholder: p(43n), m_GlobalFontAsset: p(6n), m_CharacterLimit: 280 } }]),
      ...go(30n, "Text", [], [{ id: 33n, type: t("plain"), value: { m_Script: p(4n) } }]),
      ...go(40n, "Placeholder", [], [{ id: 43n, type: t("plain"), value: { m_Script: p(4n) } }]),
    ],
  });
  return makeBundle({ files: [{ name: "CAB-input", data: sf }] });
}

async function world(): Promise<World> {
  const bytes: Record<string, Uint8Array> = { ui_fonts: fontsBundle(), ui_view_input: viewBundle() };
  const w = new World(async (n) => bytes[n] ?? null);
  await w.loadBundle("ui_fonts");
  await w.loadBundle("ui_view_input");
  return w;
}

describe("the font mapping", () => {
  test("names each language's primary font (its first entry), with its face and its own material", async () => {
    const got = extractFontMapping(await world());
    expect(got).toEqual([{ language: "Japanese", font: "ui_fonts:7", name: "Cjk SDF", face: { line: 1.2, ascent: 0.9, descent: -0.3, cap: 0.7 }, material: "ui_fonts:9" }]);
  });
  test("a set without one maps nothing", async () => {
    const w = new World(async () => null);
    expect(extractFontMapping(w)).toEqual([]);
  });
  test("a view keeps the fonts its list names and its input fields' labels, font and character limit", async () => {
    const tree = extractPrefab(await world(), "ui_view_input");
    expect(tree.injectFonts).toEqual(["ui_view_input:6"]);
    const field = tree.root.find("Field");
    const input = field.components.find((c) => c.type === "InputLabel") as UiOf<"Other">;
    expect(input.inputFontRef).toBe("ui_view_input:6");
    expect(input.characterLimit).toBe(280);
    expect(refNode(tree.root, field, "m_TextComponent")?.name).toBe("Text");
    expect(refNode(tree.root, field, "m_Placeholder")?.name).toBe("Placeholder");
    expect(input.prefabRefs).toBeUndefined();
  });
});

const label = (type: string, fontRef: string, materialRef?: string): UiOf<"Text"> => ({
  type,
  enabled: true,
  kind: "Text",
  text: "x",
  font: "Old SDF",
  fontRef,
  ...(materialRef ? { materialRef } : {}),
  face: { line: 1, ascent: 1, descent: 0, cap: 1 },
  material: materialRef ? "Old - Drop Shadow" : null,
  size: 10,
  autoSize: false,
  sizeMin: 10,
  sizeMax: 10,
  color: [1, 1, 1, 1],
  halign: 1,
  valign: 256,
  style: 0,
  spacing: 0,
  lineSpacing: 0,
  wrap: false,
  margin: [0, 0, 0, 0],
});
const node = (name: string, components: UiComponent[], children: UiNode[] = [], refIds?: string[]) => new UiNode({ name, active: true, rect: null, components, children, ...(refIds ? { refIds } : {}) });
const primary: PrimaryFont = { language: "Japanese", font: "ui_fonts:7", name: "Cjk SDF", face: { line: 1.2, ascent: 0.9, descent: -0.3, cap: 0.7 }, material: "ui_fonts:9" };

function view(inputFont = "ui_fonts:1"): UiTree {
  const input: UiComponent = { kind: "Other", type: "InputLabel", enabled: true, inputFontRef: inputFont, nodeRefs: { m_TextComponent: "#t", m_Placeholder: "#p" } };
  const root = node("View", [], [
    node("Label", [label("Label", "ui_fonts:1", "ui_fonts:2")]),
    node("Plain", [label("TextMeshProUGUI", "ui_fonts:1")]),
    node("Listed", [label("TextMeshProUGUI", "ui_fonts:3")]),
    node("Field", [input], [node("Text", [label("TextMeshProUGUI", "ui_fonts:1")], [], ["#t"]), node("Hint", [label("TextMeshProUGUI", "ui_fonts:1")], [], ["#p"])]),
    node("Legacy", [{ ...label("Label", "ui_fonts:1"), legacy: true }]),
  ]);
  return { bundle: "ui_view_x", path: "p", root, prefabs: { "x:1": node("Item", [label("Label", "ui_fonts:1"), label("TextMeshProUGUI", "ui_fonts:3")]) }, injectFonts: ["ui_fonts:3"] };
}
const fontOf = (tree: UiTree, path: string, i = 0) => (tree.root.find(path).components[i] as UiOf<"Text">).fontRef;

describe("mapViewFonts", () => {
  test("puts the primary font on labels, listed texts and input fields' labels, not on other texts", () => {
    const tree = mapViewFonts(view(), primary);
    expect(fontOf(tree, "Label")).toBe("ui_fonts:7");
    expect(fontOf(tree, "Listed")).toBe("ui_fonts:7");
    expect(fontOf(tree, "Field/Text")).toBe("ui_fonts:7");
    expect(fontOf(tree, "Field/Hint")).toBe("ui_fonts:7");
    expect(fontOf(tree, "Plain")).toBe("ui_fonts:1");
    expect(fontOf(tree, "Legacy")).toBe("ui_fonts:1");
    const l = tree.root.find("Label").components[0] as UiOf<"Text">;
    expect(l.font).toBe("Cjk SDF");
    expect(l.face).toEqual(primary.face);
    expect(l.materialRef).toBe(presetKey("ui_fonts:2", "ui_fonts:9"));
    // no material of its own: the primary font's
    expect((tree.root.find("Listed").components[0] as UiOf<"Text">).materialRef).toBe("ui_fonts:9");
  });
  test("an input field already in the primary font leaves its labels; a referenced prefab switches only its labels", () => {
    const tree = mapViewFonts(view("ui_fonts:7"), primary);
    expect(fontOf(tree, "Field/Text")).toBe("ui_fonts:1");
    const item = tree.prefabs["x:1"]!.components as UiOf<"Text">[];
    expect(item.map((c) => c.fontRef)).toEqual(["ui_fonts:7", "ui_fonts:3"]);
  });
  test("a language without a primary font changes nothing", () => {
    expect(fontOf(mapViewFonts(view(), null), "Label")).toBe("ui_fonts:1");
  });
});

const mat = (name: string, shader: string, floats: Record<string, number>, keywords: string[] = []): UiMaterialData => ({
  name,
  shader: { name: shader } as unknown as NonNullable<UiMaterialData["shader"]>,
  keywords,
  floats,
  colors: { _FaceColor: [1, 1, 1, 1] },
  textures: { _MainTex: { image: { bundle: name, pathId: 1n }, st: [1, 1, 0, 0] } },
  queue: -1,
});

describe("presetCopy", () => {
  const source = { ...mat("Old - Drop Shadow", "Mobile", { _GradientScale: 5, _TextureWidth: 512, _UnderlayOffsetX: 1 }, ["UNDERLAY_ON"]), colors: { _UnderlayColor: [0, 0, 0, 0.5] as [number, number, number, number] } };
  test("keeps the font material's atlas settings and takes the rest from the old material", () => {
    const dest = mat("Cjk Material", "Mobile", { _GradientScale: 8, _TextureWidth: 4096, _TextureHeight: 4096 });
    const got = presetCopy(source, dest);
    expect(got.floats).toEqual({ _GradientScale: 8, _TextureWidth: 4096, _TextureHeight: 4096, _UnderlayOffsetX: 1 });
    expect(got.colors).toEqual({ _UnderlayColor: [0, 0, 0, 0.5] });
    expect(got.textures._MainTex!.image!.bundle).toBe("Cjk Material");
    expect(got.keywords).toEqual(["UNDERLAY_ON"]);
    expect(got.name).toBe("Old - Drop Shadow (Cjk Material)");
  });
  test("on another shader the font material keeps its own keywords", () => {
    const dest = mat("Cjk Material", "Other", { _GradientScale: 8 }, ["GLOW_ON"]);
    expect(presetCopy(source, dest).keywords).toEqual(["GLOW_ON"]);
  });
  test("a material that is not a distance field one copies nothing", () => {
    const dest = mat("Cjk Material", "Mobile", { _TextureWidth: 4096 });
    expect(presetCopy(source, dest)).toBe(dest);
  });
  test("the font store composes a preset key from its two materials", async () => {
    const store = new FontStore(async () => {});
    const dest = mat("Cjk Material", "Mobile", { _GradientScale: 8 });
    store.use({ fontAsset: async () => Promise.reject(new Error("none")), fontFile: async () => Promise.reject(new Error("none")), uiMaterial: async (k: string) => (k === "a:1" ? source : dest) });
    const key = presetKey("a:1", "b:2");
    expect(presetParts(key)).toEqual({ source: "a:1", dest: "b:2" });
    expect(presetParts("a:1")).toBeNull();
    await store.load({ fonts: [], materials: [key] });
    expect(store.material(key)?.floats._GradientScale).toBe(8);
    expect(store.material(key)?.floats._UnderlayOffsetX).toBe(1);
  });
});
