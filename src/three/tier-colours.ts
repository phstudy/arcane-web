// The unit stage's tier colours: the unit's tier effect carries a colour tween (its card colour, arcane circle colour,
// platform tint and background colour) and the stage's handler plays it as a pulse when the effect shows, then holds
// its rest colours: the glow of the card behind the unit, the platform's emission, the view's arcane circle and
// background.
//
// The effect fades in first (its own level from 0 to 1 at its fade speed); the handler's clock runs at that level times
// its speed, forward to its length while the colours rise towards the effect's (the card's glow eases from the colour
// held before up to the effect's card colour), then back to 0 while they settle: the card at 0.3 of its colour, the
// platform at its tint in grey, the arcane circle at the effect's arcane colour; the background eases to the effect's
// background colour on the way up and stays there. The stage plays the card's and the platform's; the view's 2D arcane
// circle and background follow the same clock frame by frame (tierView).

export type Rgba = [number, number, number, number];

/** a tier effect's colour tween */
export interface TierTween {
  /** the effect's fade-in level as it starts (0: it fades in) and how fast it fades in (level per second) */
  level: number;
  fadeSpeed: number;
  card: Rgba;
  arcane: Rgba;
  platform: Rgba;
  background: Rgba;
  /**
   * the colours the effect gives its own meshes' materials (the mesh's index in the effect's part): each fades in
   * from clear with the effect's level and holds its colour after
   */
  materials?: { mesh: number; color: Rgba }[];
}

/** the material property a mesh of the effect takes its colour on: the first of these its material has */
export const TIER_MATERIAL_COLOURS = ["_TintColor", "_BaseColor", "_Color"] as const;

/** the handler's speed and the length of its pulse (its clock's seconds) */
export const TIER_SPEED = 1.2;
export const TIER_LENGTH = 3;
/** the arcane circle's alpha at the top of the pulse */
const ARCANE_TOP_ALPHA = 0.7;
/** the card's glow at rest: this share of the card colour */
const CARD_REST = 0.3;
/** the engine's grey as a packed colour (127 of 255) */
const GREY = 127 / 255;

/** what the handler holds from frame to frame */
export interface TierColours {
  /** the effect's fade-in level */
  level: number;
  /** the pulse's clock */
  time: number;
  /** the pulse still rises (a new effect starts it again) */
  rising: boolean;
  /** the last step was on the way up (the view's background eases only then) */
  rose: boolean;
  /** the card colour of the frame before (the rise eases from it) */
  current: Rgba;
  card: Rgba;
  platform: Rgba;
  arcane: Rgba;
}

/** the handler before any effect: its card colour clear, its other colours its default (white) */
export const tierColours = (): TierColours => ({ level: 0, time: 0, rising: true, rose: false, current: [0, 0, 0, 0], card: [1, 1, 1, 1], platform: [1, 1, 1, 1], arcane: [1, 1, 1, 1] });

/** a new effect shown: it fades in from its own level, and the pulse starts again from the colours held now */
export function restartTier(s: TierColours, tween: TierTween): void {
  s.level = tween.level;
  s.time = 0;
  s.rising = true;
}

const lerp = (a: Rgba, b: Rgba, t: number): Rgba => {
  const k = Math.min(1, Math.max(0, t));
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k, a[3] + (b[3] - a[3]) * k];
};
const scaled = (c: Rgba, k: number): Rgba => [c[0] * k, c[1] * k, c[2] * k, c[3]];

/** One frame, `dt` seconds on. */
export function stepTier(s: TierColours, tween: TierTween, dt: number): void {
  if (s.level < 1) s.level += dt * tween.fadeSpeed;
  const top: Rgba = [tween.card[0], tween.card[1], tween.card[2], tween.card[3] * ARCANE_TOP_ALPHA];
  s.rose = s.rising && s.time < TIER_LENGTH;
  if (s.rose) {
    s.time += s.level * TIER_SPEED * dt;
    s.card = lerp(s.current, tween.card, s.time / TIER_LENGTH);
    s.platform = lerp(tween.platform, scaled(tween.platform, GREY), s.time * 0.5);
    s.arcane = lerp(tween.arcane, top, s.time * 0.5);
  } else if (s.time > 0) {
    s.rising = false;
    s.time = Math.max(0, s.time - s.level * TIER_SPEED * dt);
    s.card = lerp(scaled(tween.card, CARD_REST), tween.card, s.time * 0.5);
    s.platform = lerp(scaled(tween.platform, GREY), tween.platform, s.time);
    s.arcane = lerp(tween.arcane, top, s.time / 1.5);
  }
  s.current = s.card;
}

/** A mesh of the effect's material colour now: from clear to its colour as the effect fades in. */
export function tierMaterialColour(s: TierColours, color: Rgba): Rgba {
  return lerp([0, 0, 0, 0], color, s.level);
}

/**
 * The view's 2D colours for this step: its arcane circle takes the handler's; its background, while the pulse rises,
 * eases from the colour it shows (`shown`) towards the effect's by the clock (a frame's own lerp, so it closes in
 * frame by frame), and keeps its colour after.
 */
export function tierView(s: TierColours, tween: TierTween, shown: Rgba): { arcane: Rgba; background: Rgba } {
  return { arcane: [...s.arcane], background: s.rose ? lerp(shown, tween.background, s.time) : shown };
}
