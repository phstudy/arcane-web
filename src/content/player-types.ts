// Typetrees for the player data (the app's own serialized files, stored without typetrees): taken from the content
// set's bundles, which store the same types with their trees (a type's layout hash names its layout exactly), and, for
// the few types no bundle carries, written here from the scripts' and the engine's serialized fields.
import { parseBundle } from "../unity/bundle";
import { parseSerialized, type SerializedFile, type SerializedType } from "../unity/serialized";
import { F, treeOf, type FieldSpec } from "../unity/tree-spec";
import { flattenTree, treeFromFlat, type FlatNode, type TypeTreeNode } from "../unity/typetree";
import type { TypeTreeSource, World } from "./world";

const MONO_BEHAVIOUR = 114;
const SERIALIZED_FLAG = 4;

/** a type's key in a pool: its class and layout hash */
export const typeKey = (classId: number, hash: string) => `${classId}:${hash}`;

/** Typetrees by type key, as stored (JSON): see harvestTypeTrees. */
export type TypeTreePool = Record<string, FlatNode[]>;

// ---- types no bundle carries ---------------------------------------------------------------------------------------

const behaviour = (fields: FieldSpec[]): TypeTreeNode =>
  treeOf("MonoBehaviour", [F.pptr("m_GameObject", "GameObject"), F.bool("m_Enabled"), F.pptr("m_Script", "MonoScript"), F.string("m_Name"), ...fields]);

/** the fields every view's serialized fields start with */
const viewFields = (more: FieldSpec[]): FieldSpec =>
  F.struct("SerializedFields", "_serializedFields", [
    F.pptr("MainCanvas", "$Canvas"),
    F.vector("AutoLocalizedFields", F.struct("AutoLocalizedLabel", "data", [F.pptr("Label", "$Label"), F.string("LocKey")])),
    F.vector("FontsForBundledFallbackInjection", F.pptr("data", "$TMP_FontAsset")),
    ...more,
  ]);

const scrimFields = (more: FieldSpec[]): FieldSpec => viewFields([F.float("ScrimRevealDelay"), F.float("RevealDuration"), ...more]);

/** the layouts of the scripts the player data uses that no bundle stores, by script class */
const SCRIPTS: Record<string, () => TypeTreeNode> = {
  BackdropViewMonoBehaviour: () =>
    behaviour([
      viewFields([
        F.vector("CustomPatterns", F.pptr("data", "$GameObject")),
        F.vector("BackdropStarGroups", F.struct("BackdropStarGroup", "data", [F.pptr("AnimatedStarArchetype", "$BackdropStar"), F.int("StarsToCreate")])),
      ]),
    ]),
  BackdropScrimViewMonoBehaviour: () => behaviour([scrimFields([F.pptr("CanvasGroup", "$CanvasGroup"), F.float("HideDuration")])]),
  LoadingScrimViewMonoBehaviour: () =>
    behaviour([
      scrimFields([
        F.pptr("LightScrim", "$GameObject"),
        F.pptr("HeavyScrim", "$GameObject"),
        F.pptr("LabelParent", "$GameObject"),
        F.pptr("Label", "$Label"),
        F.pptr("CanvasGroup", "$CanvasGroup"),
      ]),
    ]),
  TitleViewMonoBehaviour: () =>
    behaviour([
      viewFields([
        F.pptr("IntroCinematic", "$PlayableDirector"),
        F.pptr("SkipIntroCinematicButton", "$Button"),
        F.pptr("FinalTimelineBoard", "$GameObject"),
        F.vector("IntroCinematicObjs", F.pptr("data", "$GameObject")),
        F.vector("CaseOpeningObjs", F.pptr("data", "$GameObject")),
        F.pptr("LoadingContainer", "$GameObject"),
        F.pptr("TapToContinueButton", "$Button"),
        F.pptr("CaseOpeningAnimation", "$Animation"),
        F.pptr("CaseOpeningAnimationClip", "$AnimationClip"),
        F.pptr("KeyAnimation", "$Animation"),
        F.pptr("KeyAnimationClip", "$AnimationClip"),
        F.pptr("KeyVfx", "$GameObject"),
        F.float("CaseOpenAnimationDelay"),
        F.float("HideAnimationCompletedDelay"),
        F.pptr("PlayerIdLabel", "$Label"),
        F.pptr("AudioSource", "$AudioSource"),
      ]),
    ]),
  // the post-processing package's volume (the confirm dialog's view has one)
  PostProcessVolume: () =>
    behaviour([F.pptr("sharedProfile", "$PostProcessProfile"), F.bool("isGlobal"), F.float("blendDistance"), F.float("weight"), F.float("priority")]),
  DOTweenSettings: () =>
    behaviour([
      F.bool("useSafeMode"),
      F.float("timeScale"),
      F.bool("useSmoothDeltaTime"),
      F.float("maxSmoothUnscaledTime"),
      F.bool("showUnityEditorReport"),
      F.int("logBehaviour"),
      F.bool("drawGizmos"),
      F.bool("defaultRecyclable"),
      F.int("defaultAutoPlay"),
      F.int("defaultUpdateType"),
      F.bool("defaultTimeScaleIndependent"),
      F.int("defaultEaseType"),
      F.float("defaultEaseOvershootOrAmplitude"),
      F.float("defaultEasePeriod"),
      F.bool("defaultAutoKill"),
      F.int("defaultLoopType"),
      F.int("storeSettingsLocation"),
    ]),
  TMP_Settings: () =>
    behaviour([
      F.bool("m_enableWordWrapping"),
      F.bool("m_enableKerning"),
      F.bool("m_enableExtraPadding"),
      F.bool("m_enableTintAllSprites"),
      F.bool("m_enableParseEscapeCharacters"),
      F.bool("m_EnableRaycastTarget"),
      F.bool("m_GetFontFeaturesAtRuntime"),
      F.int("m_missingGlyphCharacter"),
      F.bool("m_warningsDisabled"),
      F.pptr("m_defaultFontAsset", "$TMP_FontAsset"),
      F.string("m_defaultFontAssetPath"),
      F.float("m_defaultFontSize"),
      F.float("m_defaultAutoSizeMinRatio"),
      F.float("m_defaultAutoSizeMaxRatio"),
      F.vec2("m_defaultTextMeshProTextContainerSize"),
      F.vec2("m_defaultTextMeshProUITextContainerSize"),
      F.bool("m_autoSizeTextContainer"),
      F.bool("m_IsTextObjectScaleStatic"),
      F.vector("m_fallbackFontAssets", F.pptr("data", "$TMP_FontAsset")),
      F.bool("m_matchMaterialPreset"),
      F.pptr("m_defaultSpriteAsset", "$TMP_SpriteAsset"),
      F.string("m_defaultSpriteAssetPath"),
      F.bool("m_enableEmojiSupport"),
      { type: "unsigned int", name: "m_MissingCharacterSpriteUnicode" },
      F.string("m_defaultColorGradientPresetsPath"),
      F.pptr("m_defaultStyleSheet", "$TMP_StyleSheet"),
      F.string("m_StyleSheetsResourcePath"),
      F.pptr("m_leadingCharacters", "TextAsset"),
      F.pptr("m_followingCharacters", "TextAsset"),
      F.bool("m_UseModernHangulLineBreakingRules"),
    ]),
};

const vec3 = (name: string): FieldSpec => F.struct("Vector3f", name, [F.float("x"), F.float("y"), F.float("z")]);

/** engine classes no bundle stores (the Resources table, text assets, a scale constraint), by class id */
const ENGINE: Record<number, () => TypeTreeNode> = {
  1818360610: () =>
    treeOf("ScaleConstraint", [
      F.pptr("m_GameObject", "GameObject"),
      F.bool("m_Enabled"),
      F.float("m_Weight"),
      vec3("m_ScaleAtRest"),
      vec3("m_ScaleOffset"),
      { type: "bool", name: "m_AffectScalingX" },
      { type: "bool", name: "m_AffectScalingY" },
      { type: "bool", name: "m_AffectScalingZ" },
      F.bool("m_IsContraintActive"),
      F.vector("m_Sources", F.struct("ConstraintSource", "data", [F.pptr("sourceTransform", "Transform"), F.float("weight")])),
    ]),
  49: () => treeOf("TextAsset", [F.string("m_Name"), F.string("m_Script")]),
  147: () =>
    treeOf("ResourceManager", [
      { type: "map", name: "m_Container", children: [{ type: "Array", name: "Array", array: true, align: true, children: [F.int("size"), F.pair("data", F.string("first"), F.pptr("second", "Object"))] }] },
      F.vector("m_DependentAssets", F.struct("ResourceManager_Dependency", "data", [F.pptr("m_Object", "Object"), F.vector("m_Dependencies", F.pptr("data", "Object"))])),
    ]),
};

/** the script classes and engine classes this module writes layouts for (they are not harvested) */
export const WRITTEN_SCRIPTS: readonly string[] = Object.keys(SCRIPTS);

/** the MonoScript class name of a MonoBehaviour type of `sf` (undefined: not resolvable) */
function scriptClass(world: World, sf: SerializedFile, type: SerializedType): string | undefined {
  const ref = sf.scriptTypes[type.scriptTypeIndex];
  if (!ref) return undefined;
  const at = world.resolve(sf, ref);
  if (!at) return undefined;
  try {
    return world.read(at.sf, at.pathId).m_ClassName as string;
  } catch {
    return undefined;
  }
}

/** The typetree source over a pool: a harvested tree, else a written layout (engine class or script). */
export function playerTypeTrees(pool: TypeTreePool): TypeTreeSource {
  const made = new Map<string, TypeTreeNode | undefined>();
  return (world, sf, type) => {
    const key = typeKey(type.classId, type.hash);
    if (made.has(key)) return made.get(key);
    const flat = pool[key];
    let tree: TypeTreeNode | undefined;
    if (flat) tree = treeFromFlat(flat);
    else if (type.classId === MONO_BEHAVIOUR) {
      const name = scriptClass(world, sf, type);
      tree = name !== undefined ? SCRIPTS[name]?.() : undefined;
    } else tree = ENGINE[type.classId]?.();
    made.set(key, tree);
    return tree;
  };
}

// ---- harvesting ----------------------------------------------------------------------------------------------------

/** The types (keys) files stored without typetrees use, from their bytes (serialized files). */
export function typesWanted(files: Iterable<{ name: string; data: Uint8Array }>): Set<string> {
  const out = new Set<string>();
  for (const f of files) {
    const sf = parseSerialized(f.name, f.data);
    if (sf.hasTypeTrees) continue;
    for (const t of sf.types) if (!(t.classId in ENGINE)) out.add(typeKey(t.classId, t.hash));
  }
  return out;
}

/**
 * Takes the typetrees of `wanted` types from bundles (in the order given) into `pool`, until every wanted type has
 * one; returns the keys still missing.
 */
export async function harvestTypeTrees(wanted: ReadonlySet<string>, bundles: AsyncIterable<Uint8Array>, pool: TypeTreePool): Promise<Set<string>> {
  const missing = new Set([...wanted].filter((k) => !pool[k]));
  if (!missing.size) return missing;
  for await (const bytes of bundles) {
    let files;
    try {
      files = parseBundle(bytes).files;
    } catch {
      continue; // not a bundle this reader reads: its types are elsewhere too
    }
    for (const f of files) {
      if (!(f.flags & SERIALIZED_FLAG)) continue;
      const sf = parseSerialized(f.name, f.data);
      for (const t of sf.types) {
        const key = typeKey(t.classId, t.hash);
        if (t.tree && missing.delete(key)) pool[key] = flattenTree(t.tree);
      }
    }
    if (!missing.size) break;
  }
  return missing;
}
