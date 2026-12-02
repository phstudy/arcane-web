// 3D TextMeshPro labels in a scene (a cinematic's title and subtitle): laid out by the UI's own label layout
// (src/ui/draw.ts labelGlyphs, at a tenth of the font size as TMP lays out a non-orthographic text) in the label's
// rect, drawn as TMP builds its mesh (a quad per character: atlas uv, uv2.y the character's scale, vertex colours,
// facing −z) with the label's material and its shader's own program through the scene's material runtime, the font
// atlas as its main texture. A character of a fallback font asset draws with the label's material made the fallback's
// way (the asset's gradient scale, atlas size and weights), a tagged character with its tag's material, each (atlas
// page, material) a mesh; a sprite (<sprite>) with its sprite asset's material, its image the main texture, its vertex
// colours as the characters'. Placed by its object's world matrix each frame; laid out again when its text changes or its
// font arrives; an atlas page that gains characters later (a dynamic font) is uploaded again.
import * as THREE from "three";
import type { CinematicText } from "../content/cinematic";
import type { UiMaterialData } from "../content/ui-material";
import { fallbackFloats, labelGlyphs } from "../ui/draw";
import { fonts } from "../ui/font-store";
import type { AlphaTexture } from "../ui/gl/renderer";
import { defaultTextures, unitTexture, unityAttributes, unityMaterials, type UnityEnv, type UnityMaterialInput, type Vec4 } from "./unity-material";
import type { SpriteBitmap } from "../content/images";
import type { GlyphQuad } from "../ui/text-glyphs";

/** TMP's font scale for a text that is not orthographic (a 3D label) */
const SCENE_TEXT_SCALE = 0.1;
/** engine space ↔ the client's (mirrored on x) */
const MIRROR = new THREE.Matrix4().makeScale(-1, 1, 1);
const m = new THREE.Matrix4();

/** an alpha-only atlas as pixels for a scene texture (rows top first, its alpha in the alpha channel) */
function atlasPixels(a: AlphaTexture): Uint8Array {
  const rgba = new Uint8Array(a.width * a.height * 4);
  for (let i = 0; i < a.alpha.length; i++) {
    rgba[i * 4] = 255;
    rgba[i * 4 + 1] = 255;
    rgba[i * 4 + 2] = 255;
    rgba[i * 4 + 3] = a.alpha[i]!;
  }
  return rgba;
}

/** an atlas page as a scene texture */
export function atlasTexture(a: AlphaTexture): THREE.DataTexture {
  const t = new THREE.DataTexture(atlasPixels(a), a.width, a.height, THREE.RGBAFormat);
  t.flipY = false;
  t.minFilter = THREE.LinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}

/** a scene texture made from an atlas page and the version of the page it shows */
interface SceneAtlas {
  texture: THREE.DataTexture;
  version: number;
}

/** uploads an atlas page again when it has gained characters since its texture was made (a changed size: a new texture); true when it did */
export function syncAtlas(held: SceneAtlas, a: AlphaTexture): boolean {
  if (held.version === a.version) return false;
  held.version = a.version;
  const t = held.texture;
  const image = t.image as { data: Uint8Array; width: number; height: number };
  if (image.width === a.width && image.height === a.height) image.data.set(atlasPixels(a));
  else t.image = { data: atlasPixels(a), width: a.width, height: a.height };
  t.needsUpdate = true;
  return true;
}

/** a label's (or a sprite asset's) material as the scene's material runtime takes it, its atlas (or image) as the main texture */
function materialInput(d: UiMaterialData, atlas: THREE.Texture): UnityMaterialInput | null {
  if (!d.shader) return null;
  const textures: Record<string, { texture: THREE.Texture | null; st: Vec4 }> = {};
  for (const [k, v] of Object.entries(d.textures)) textures[k] = { texture: null, st: v.st };
  textures._MainTex = { texture: atlas, st: textures._MainTex?.st ?? [1, 1, 0, 0] };
  return { shader: d.shader, keywords: d.keywords, floats: d.floats, colors: d.colors as Record<string, Vec4>, textures, queue: d.queue };
}

export class WorldText {
  readonly object3d = new THREE.Group();
  private text: string;
  private built = false;
  private readonly owned: { dispose(): void }[] = [];
  /** the atlas pages it draws, as scene textures */
  private readonly atlases = new Map<AlphaTexture, SceneAtlas>();
  /** the fallback materials of a build, by fallback asset */
  private readonly fallbacks = new Map<string, UiMaterialData>();
  private readonly defaults = defaultTextures();
  private readonly programs = new Map<string, { vertex: string; fragment: string }>();

  constructor(
    readonly data: CinematicText,
    private readonly env: UnityEnv,
  ) {
    this.text = data.label.text;
    this.object3d.matrixAutoUpdate = false;
  }

  /** the label shows `text` (laid out again) */
  setText(text: string): void {
    if (text === this.text) return;
    this.text = text;
    this.clear();
  }

  /** places it by its object's world matrix (engine space) and shows it while `visible`; builds it once it can */
  update(world: THREE.Matrix4, visible: boolean): void {
    this.object3d.matrix.copy(MIRROR).multiply(m.copy(world)).multiply(MIRROR);
    this.object3d.visible = visible;
    if (!this.built && visible) this.build();
    for (const [page, held] of this.atlases) syncAtlas(held, page);
  }

  /** the material the characters of the font asset `fontKey` draw with: the label's, the fallback asset's derived one, or the tag's */
  private materialOf(label: UiMaterialData, labelFont: string, fontKey: string, tagged: UiMaterialData | undefined): UiMaterialData {
    if (tagged) return tagged;
    const own = fontKey === labelFont ? null : fonts.font(fontKey)?.material;
    if (!own) return label;
    let m = this.fallbacks.get(fontKey);
    if (!m) this.fallbacks.set(fontKey, (m = { ...label, floats: fallbackFloats(label.floats, own.floats) }));
    return m;
  }

  private build(): void {
    const d = this.data;
    const [w, h] = d.size;
    const laid = labelGlyphs({ ...d.label, text: this.text }, w, h, SCENE_TEXT_SCALE);
    if (!laid) return; // its font asset is on its way
    this.built = true;
    const material = laid.material;
    if (!material) return;
    // one mesh per (atlas page, material)
    const pages: { atlas: AlphaTexture; material: UiMaterialData; quads: typeof laid.quads }[] = [];
    for (const q of laid.quads) {
      if (q.sprite) continue; // the sprites: below
      const used = this.materialOf(material, laid.font.key, q.font, q.material);
      let page = pages.find((p) => p.atlas === q.atlas && p.material === used);
      if (!page) pages.push((page = { atlas: q.atlas, material: used, quads: [] }));
      page.quads.push(q);
    }
    const left = -d.pivot[0] * w;
    const bottom = -d.pivot[1] * h;
    for (const { atlas, material: used, quads } of pages) {
      let held = this.atlases.get(atlas);
      if (!held) this.atlases.set(atlas, (held = { texture: atlasTexture(atlas), version: atlas.version }));
      else syncAtlas(held, atlas);
      // atlas pixels: v counts from the atlas's bottom
      this.addQuads(quads, held.texture, used, left, bottom, h, (q) => [q.u0 / q.atlas.width, q.v0 / q.atlas.height, q.u1 / q.atlas.width, q.v1 / q.atlas.height]);
    }
    this.buildSprites(laid.quads.filter((q) => q.sprite), left, bottom, h);
  }

  /**
   * The label's sprites (its <sprite> tags): TMP's sprite sub meshes, a mesh per image drawn with its sprite asset's
   * material and its shader's own program (the image its main texture), with the label's vertex colours as the
   * characters have them. A sprite asset without a material program draws nothing.
   */
  private buildSprites(quads: readonly GlyphQuad[], left: number, bottom: number, h: number): void {
    const byImage = new Map<SpriteBitmap, GlyphQuad[]>();
    for (const q of quads) byImage.set(q.sprite!, [...(byImage.get(q.sprite!) ?? []), q]);
    for (const [img, list] of byImage) {
      const material = list[0]!.material;
      if (!material?.shader) continue;
      // an image decoded by the browser has its top row first: its v counts from the top
      const gpu = !(img.bitmap instanceof ImageBitmap);
      const texture = gpu ? unitTexture({ gpu: [img.bitmap] } as never) : new THREE.Texture(img.bitmap as ImageBitmap);
      texture.flipY = false;
      texture.colorSpace = THREE.NoColorSpace;
      texture.needsUpdate = true;
      this.owned.push(texture);
      this.addQuads(list, texture, material, left, bottom, h, (q) => [q.u0, gpu ? q.v0 : 1 - q.v0, q.u1, gpu ? q.v1 : 1 - q.v1]);
    }
  }

  /**
   * One mesh of quads as TMP builds it (corners bottom left, top left, top right, bottom right; uv2.y the character's
   * scale; vertex colours as laid out) drawn with `material`'s program through the scene's material runtime, `texture`
   * its main texture; `uvs` gives a quad's left, bottom, right and top texture coordinates.
   */
  private addQuads(quads: readonly GlyphQuad[], texture: THREE.Texture, material: UiMaterialData, left: number, bottom: number, h: number, uvs: (q: GlyphQuad) => [number, number, number, number]): void {
    const n = quads.length;
    const pos = new Float32Array(n * 12);
    const normal = new Float32Array(n * 12);
    const tangent = new Float32Array(n * 16);
    const uv0 = new Float32Array(n * 8);
    const uv1 = new Float32Array(n * 8);
    const color = new Float32Array(n * 16);
    const index = new Uint32Array(n * 6);
    quads.forEach((q, i) => {
      const sx = (y: number) => q.shear * (q.baseline - y);
      // TMP's corners: bottom left, top left, top right, bottom right (y up, the rect's pivot at the origin)
      const xs = [q.x0 + sx(q.y1), q.x0 + sx(q.y0), q.x1 + sx(q.y0), q.x1 + sx(q.y1)];
      const ys = [h - q.y1, h - q.y0, h - q.y0, h - q.y1];
      const [u0, v0, u1, v1] = uvs(q);
      const us = [u0, u0, u1, u1];
      const vs = [v0, v1, v1, v0];
      const cs = [q.colors[2], q.colors[0], q.colors[1], q.colors[3]];
      for (let k = 0; k < 4; k++) {
        const v = i * 4 + k;
        pos.set([left + xs[k]!, bottom + ys[k]!, 0], v * 3);
        normal.set([0, 0, -1], v * 3);
        tangent.set([-1, 0, 0, 1], v * 4);
        uv0.set([us[k]!, vs[k]!], v * 2);
        uv1.set([0, q.scale], v * 2);
        color.set(cs[k]!, v * 4);
      }
      index.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3], i * 6);
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("normal", new THREE.BufferAttribute(normal, 3));
    g.setAttribute("tangent", new THREE.BufferAttribute(tangent, 4));
    g.setAttribute("vcolor", new THREE.BufferAttribute(color, 4));
    // texture coordinates as the engine has them (the runtime's own programs read these names)
    g.setAttribute("in_TEXCOORD0", new THREE.BufferAttribute(uv0, 2));
    g.setAttribute("in_TEXCOORD1", new THREE.BufferAttribute(uv1, 2));
    g.setIndex(new THREE.BufferAttribute(index, 1));
    unityAttributes(g);
    const input = materialInput(material, texture);
    const own = input ? unityMaterials(input, this.env, this.defaults, null, this.programs) : null;
    this.owned.push(g);
    if (!own) return;
    for (const p of own.passes) {
      this.owned.push(p.material);
      const part = new THREE.Mesh(g, p.material);
      part.frustumCulled = false;
      part.renderOrder = p.queue + p.pass / 100;
      part.onBeforeRender = (_r, _s, c, geo) => own.bind(part, c, geo);
      this.object3d.add(part);
    }
  }

  private clear(): void {
    for (const c of [...this.object3d.children]) c.removeFromParent();
    for (const o of this.owned.splice(0)) o.dispose();
    for (const held of this.atlases.values()) held.texture.dispose();
    this.atlases.clear();
    this.fallbacks.clear();
    this.built = false;
  }

  dispose(): void {
    this.clear();
    this.defaults.dispose();
    this.object3d.removeFromParent();
  }
}
