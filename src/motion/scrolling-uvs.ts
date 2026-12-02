// Scrolling texture offsets (a renderer's scrolling-uv script): a material of the renderer (its own copy) has the
// offset of one of its textures moved at a steady rate, from zero when the object starts, each frame by the frame's
// time. The offset it sets replaces the material's own. The scene's layer gives each scroll its material's uniforms
// and the scene's clock.

/** a renderer's scrolling texture: which of its materials (by submesh), which texture, its rate (uv units a second) */
export interface UvScroll {
  material: number;
  texture: string;
  rate: [number, number];
}

/** the texture scale / offset a program reads (a texture's "_ST" uniform: x, y scale, z, w offset) */
interface St {
  z: number;
  w: number;
}

/** The scrolls of one scene: `update` puts each texture's offset where its rate has taken it. */
export class UvScrolls {
  private readonly st: St[] = [];
  private readonly rate: number[] = [];
  private start = Number.NaN;

  /** a scroll on a material whose uniforms are `uniforms` (its program reads `<texture>_ST`; none: nothing to move) */
  add(uniforms: Record<string, { value: unknown }>, s: UvScroll): void {
    const st = uniforms[`${s.texture}_ST`]?.value as St | undefined;
    if (!st || typeof st.z !== "number") return;
    this.st.push(st);
    this.rate.push(s.rate[0], s.rate[1]);
  }

  /** the scene's clock is at `seconds`: the scrolls started at its first update */
  update(seconds: number): void {
    if (!this.st.length) return;
    if (Number.isNaN(this.start)) this.start = seconds;
    const t = seconds - this.start;
    for (let i = 0; i < this.st.length; i++) {
      const st = this.st[i]!;
      st.z = this.rate[2 * i]! * t;
      st.w = this.rate[2 * i + 1]! * t;
    }
  }
}
