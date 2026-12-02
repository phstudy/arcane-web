// The scene's main camera stops while a full-screen view covers it (three/main-camera.ts).
import { expect, test } from "vitest";
import { mainCameraDraws, stopMainCamera } from "../../src/three/main-camera";

test("the main camera draws again once every stop is released (each release counts once)", () => {
  const a = stopMainCamera();
  const b = stopMainCamera();
  expect(mainCameraDraws()).toBe(false);
  a();
  a();
  expect(mainCameraDraws()).toBe(false);
  b();
  expect(mainCameraDraws()).toBe(true);
});
