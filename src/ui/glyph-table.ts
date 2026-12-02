// A font asset's character table as it crosses from the asset worker: GLYPH_STRIDE numbers a character.

export const GLYPH_STRIDE = 10;
/** the fields of a character: its code point, its glyph's rectangle in the atlas (pixels, y from the bottom), its metrics (points) */
export const G = { unicode: 0, x: 1, y: 2, w: 3, h: 4, bearingX: 5, bearingY: 6, width: 7, height: 8, advance: 9 } as const;
