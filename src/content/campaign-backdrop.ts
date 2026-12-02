// A campaign map's backdrop (its `env_campaign_background_*` scene bundle, game data's campaign
// `defaultBackgroundScenePath`) as plain data for the main thread (worker side): the scene's arena (sky, mountains,
// ruins, the glowing path) and the camera that films it. The map's sideways scroll moves that camera along its dolly:
// its x goes from the dolly's MinPosition.x to MaxPosition.x as the map scrolls from its start to its end; its height,
// depth and turn stay the camera's own.
//
// Everything is in three.js terms (mirrored on x, see unity/skeleton.ts).
import { mirrorPosition, mirrorQuaternion, type Quat, type Vec3 } from "../unity/skeleton";
import { arenaTransferables, probeScene, quatOf, type ArenaData } from "./arena";
import type { PPtr, World } from "./world";

export interface CampaignBackdropData {
  arena: ArenaData;
  camera: {
    position: Vec3;
    quaternion: Quat;
    /** vertical field of view, degrees */
    fov: number;
    near: number;
    far: number;
    /** the camera's x (three.js: mirrored) at the map's start and at its end */
    xRange: [start: number, end: number];
  };
}

interface Xyz {
  x: number;
  y: number;
  z: number;
}

/** The backdrop of `bundle` (loaded with its dependencies). Throws when it has no campaign scene. */
export function extractCampaignBackdrop(world: World, bundle: string): CampaignBackdropData {
  const probe = probeScene(world, bundle);
  const scene = probe.behaviour("CampaignScene");
  if (!scene) throw new Error(`${bundle}: no campaign scene`);
  const camRef = scene.obj._camera as PPtr;
  const cam = probe.resolve(scene.sf, camRef);
  const dollyRef = scene.obj._backdropCameraDolly as PPtr | undefined;
  const dolly = dollyRef && dollyRef.pathId !== 0n ? probe.resolve(scene.sf, dollyRef) : null;
  // the dolly's virtual camera drives the scene camera when there is one
  const vcamRef = dolly?.obj.VirtualCamera as PPtr | undefined;
  const m = (vcamRef && dolly && probe.matrixOf(dolly.sf, vcamRef)) || probe.matrixOf(scene.sf, camRef);
  if (!cam || !m) throw new Error(`${bundle}: the campaign camera is not in the scene`);
  let fov = Number(cam.obj["field of view"] ?? 60);
  const vcam = vcamRef && dolly ? probe.resolve(dolly.sf, vcamRef) : null;
  for (const { component } of (vcam?.obj.m_Component as { component: PPtr }[] | undefined) ?? []) {
    const lens = probe.resolve(vcam!.sf, component)?.obj.m_Lens as { FieldOfView?: number } | undefined;
    if (typeof lens?.FieldOfView === "number") fov = lens.FieldOfView;
  }
  const position = mirrorPosition({ x: m[12]!, y: m[13]!, z: m[14]! });
  const min = dolly?.obj.MinPosition as Xyz | undefined;
  const max = dolly?.obj.MaxPosition as Xyz | undefined;
  return {
    arena: probe.data,
    camera: {
      position,
      quaternion: mirrorQuaternion(quatOf(m)),
      fov,
      near: Number(cam.obj["near clip plane"] ?? 0.3),
      far: Number(cam.obj["far clip plane"] ?? 1000),
      xRange: min && max ? [-min.x, -max.x] : [position[0], position[0]],
    },
  };
}

/** The buffers of a CampaignBackdropData, each once. */
export function campaignBackdropTransferables(d: CampaignBackdropData): ArrayBuffer[] {
  return arenaTransferables(d.arena);
}
