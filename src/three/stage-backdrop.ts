// What a view's camera films behind its 3D scene: a canvas of the view (its world canvas: a screen space camera canvas
// at a plane far behind the scene, or a world space canvas far behind it) drawn on a 2D canvas of its own
// (ViewCanvas.drawBehindStage) and handed to the stage, which draws it as its scene's background. The camera then
// films it with the scene, under every 3D object, and its post-processing (bloom, grading) runs over both, as the
// camera's does over everything it films.
import * as THREE from "three";

/** the view's part drawn behind the stage, as the stage reads it */
export interface StageBackdrop {
  /** the drawn part (the camera's clear colour under it) */
  readonly canvas: HTMLCanvasElement | OffscreenCanvas;
  /** goes up each time the canvas is drawn again */
  readonly version: number;
  /** the filming camera's clear colour, drawn under the part (null: transparent) */
  clear(colour: readonly [number, number, number] | null): void;
}

/** A stage scene's background taken from a backdrop, uploaded again when the backdrop was drawn again. */
export class BackdropTexture {
  private readonly texture: THREE.CanvasTexture;
  private version = -1;

  constructor(private readonly backdrop: StageBackdrop) {
    this.texture = new THREE.CanvasTexture(backdrop.canvas as HTMLCanvasElement);
    // a gamma colour, as the scene's own colours (a solid clear colour is set the same way)
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.generateMipmaps = false;
    this.texture.minFilter = THREE.LinearFilter;
  }

  /** puts the backdrop as `scene`'s background, as last drawn */
  apply(scene: THREE.Scene): void {
    if (!this.backdrop.canvas.width) return;
    if (this.version !== this.backdrop.version) {
      this.version = this.backdrop.version;
      this.texture.needsUpdate = true;
    }
    scene.background = this.texture;
  }

  dispose(): void {
    this.texture.dispose();
  }
}
