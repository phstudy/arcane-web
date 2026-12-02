// The profile's trophy showcase: the trophies the player owns (items of the trophy type with a count), in the
// gamedata's showcase order, each a list item with its name and its 3D trophy turning on its stand. Each item's stand
// (its "3DTrophy" object: a camera and the stand's glow) films the trophy's model into a render texture its Icon shows;
// a screen keeps a pool of six such textures, as many as fit on screen (three/render-textures.ts). The trophy stands
// still for 3 s, then sways about its up axis, 20° × sin(t).
import type { Assets } from "../content/assets";
import type { Gamedata } from "../content/gamedata";
import type { Loc } from "../content/loc";
import type { InventoryDelta, Player } from "../gen/serverproto_pb";
import { motionNow } from "../motion/clock";
import { PartFilm } from "../three/part-film";
import { RenderTextures, type RenderTexture } from "../three/render-textures";
import { showRenderTexture } from "../ui/render-texture";
import { setActive, setText, type UiNode, type UiTree } from "../ui/tree";
import { listItemIn } from "./bind";
import { listSort } from "../dotnet-sort";

/** the gamedata item type of a profile trophy */
export const TROPHY_TYPE = "PROFILE_TROPHY";

const C = "Overlay Canvas/Main Container/Viewport/Content";
export const TROPHIES = {
  showcase: `${C}/Trophy Showcase`,
  title: `${C}/Trophy Showcase/Trophies Title`,
  scroll: `${C}/Trophy Showcase/Trophy Scroll Canvas/Scroll View`,
  viewport: `${C}/Trophy Showcase/Trophy Scroll Canvas/Scroll View/Viewport`,
  content: `${C}/Trophy Showcase/Trophy Scroll Canvas/Scroll View/Viewport/Content`,
};
/** below a list item */
export const TROPHY_ITEM = { icon: "Icon", name: "Name Label", stand: "3DTrophy", camera: "Camera" };
/** the profile view's prefab (its stands are parts of it) */
const PROFILE_PREFAB = "playerprofileview";
/** the render textures the showcase keeps (the view's pool) and their size */
export const TROPHY_TEXTURES = 6;
export const TROPHY_TEXTURE_SIZE = 512;
/** the turn: still for `wait` seconds, then `max`° × sin(t × `speed`) (t counted from the start, the wait included) */
export const TROPHY_TURN = { wait: 3, max: 20, speed: 1 };

export interface Trophy {
  id: bigint;
  nameKey: string;
  /** the 3D model ("<bundle>/<prefab>"), "" for none */
  model: string;
}

/** the trophy turn `t` seconds after its model came, degrees about its up axis */
export const trophyTurn = (t: number): number => (t < TROPHY_TURN.wait ? 0 : TROPHY_TURN.max * Math.sin(t * TROPHY_TURN.speed));

const trophyOf = (gd: Gamedata, id: bigint): Trophy | null => {
  const row = gd.byId("inventoryItem").get(Number(id));
  if (!row || row.type !== TROPHY_TYPE) return null;
  return { id, nameKey: String(row.nameKey ?? ""), model: String(row.profileTrophy3DIcon ?? "") };
};

/** The player's trophies: inventory items of the trophy type with a count, by the showcase sort, sorted as the game sorts its lists (equal sorts in the order that sort leaves them). */
export function ownedTrophies(gd: Gamedata, player: Pick<Player, "itemInventory">): Trophy[] {
  const rows = gd.byId("inventoryItem");
  const sortOf = (t: Trophy) => Number(rows.get(Number(t.id))?.profileTrophySort ?? 0);
  const owned = player.itemInventory.filter((i) => i.count > 0n).flatMap((i) => trophyOf(gd, i.id) ?? []);
  return listSort(owned, (a, b) => Math.sign(sortOf(a) - sortOf(b)));
}

/** the trophies a delta grants, in its order (each a celebration) */
export const grantedTrophies = (gd: Gamedata, delta: Pick<InventoryDelta, "items"> | undefined): Trophy[] => (delta?.items ?? []).flatMap((i) => trophyOf(gd, i.id) ?? []);

/** Binds the showcase: shown with any trophy, its title with the count, one list item per trophy (name). */
export function applyTrophyBindings(view: UiTree, trophies: readonly Trophy[], loc: Pick<Loc, "t">): UiNode[] {
  const root = view.root;
  setActive(root.find(TROPHIES.showcase), trophies.length > 0);
  setText(root.find(TROPHIES.title), loc.t("PLAYER_PROFILE_TROPHY_TITLE", trophies.length));
  const template = listItemIn(view, TROPHIES.scroll);
  const rows = trophies.map((t) => {
    const row = template.clone();
    setActive(row, true);
    setText(row.find(TROPHY_ITEM.name), loc.t(t.nameKey));
    return row;
  });
  root.find(TROPHIES.content).children = rows;
  return rows;
}

const splitAsset = (id: string): [string, string] => {
  const at = id.indexOf("/");
  return [id.slice(0, at), id.slice(at + 1)];
};

/** The showcase's 3D trophies: each row's stand films its trophy into the row's Icon. */
export class TrophyFilms {
  private readonly textures = new RenderTextures(motionNow, { w: TROPHY_TEXTURE_SIZE, h: TROPHY_TEXTURE_SIZE }, TROPHY_TEXTURES);
  private readonly films: { film: PartFilm; texture: RenderTexture }[] = [];
  private disposed = false;

  constructor(private readonly assets: Pick<Assets, "prefabPart">) {}

  /** Films each trophy on its row (`rows` from applyTrophyBindings); `changed` once a model arrived. */
  async show(view: UiTree, trophies: readonly Trophy[], rows: readonly UiNode[], changed: () => void): Promise<void> {
    const standPath = `${TROPHIES.content}/${listItemIn(view, TROPHIES.scroll).name}/${TROPHY_ITEM.stand}`;
    const stand = await this.assets.prefabPart(view.bundle, PROFILE_PREFAB, standPath);
    await Promise.all(
      trophies.map(async (t, i) => {
        const row = rows[i];
        if (!row || this.disposed) return;
        const film = new PartFilm(stand, TROPHY_ITEM.camera, trophyTurn);
        const texture = this.textures.add(film);
        this.films.push({ film, texture });
        showRenderTexture(row.find(TROPHY_ITEM.icon), texture);
        if (!t.model) return;
        try {
          const model = await this.assets.prefabPart(...splitAsset(t.model), "");
          if (this.disposed) return;
          film.setModel(model);
          changed();
        } catch (e) {
          console.warn(`trophy ${t.model}:`, e);
        }
      }),
    );
  }

  dispose(): void {
    this.disposed = true;
    for (const f of this.films) {
      f.texture.remove();
      f.film.dispose();
    }
    this.films.length = 0;
    this.textures.dispose();
  }
}
