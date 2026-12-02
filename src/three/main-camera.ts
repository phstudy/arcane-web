// The scene's main camera (the 3D world a screen shows: the home world, a battle's arena) can be stopped while a view
// covers the whole screen (the title): it then draws nothing, as the original's main camera does with an empty culling
// mask, and draws again when every stop is released.
let stops = 0;

/** Stops the main camera; returns the call that releases this stop (once). */
export function stopMainCamera(): () => void {
  stops++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    stops--;
  };
}

/** whether the main camera draws now */
export function mainCameraDraws(): boolean {
  return stops === 0;
}
