// A battle arena on the main thread: ArenaData (content/arena.ts) as three.js meshes, drawn with the scene materials
// (three/scene-material.ts). Like the units, everything runs in gamma space (no colour space conversion).
//
// When the arena cannot be loaded the scene stands on a neutral floor (neutralArena), so a battle is never blocked.
import * as THREE from "three";
import { renderTarget, SceneFilms } from "./scene-films";
import { UvScrolls } from "../motion/scrolling-uvs";
import type { ArenaCamera, ArenaData, ArenaMaterial } from "../content/arena";
import type { PostVolume } from "../content/post-volume";
import { ParticleEmitter } from "./particles";
import { TrailRibbon } from "./trails";
import { buildUnit } from "./unit";
import { ModelAnimator } from "./model-animator";
import { applyEnvironment, cubeTexture, disposeCameraPasses, setCameraPasses, setGlobalRim, unitTexture, defaultTextures, unityAttributes, unityMaterials, UnityEnv, type UnityMaterialInput } from "./unity-material";

export interface Arena {
  object3d: THREE.Object3D;
  /** the original's battle camera, when the arena has one */
  camera: ArenaCamera | null;
  /** the post-processing of the scene's global volume (null: none) */
  post: PostVolume | null;
  /** how each line renderer (ArenaData.lines) draws (null: its material has no program); its owner builds the strips */
  lineDraws: (LineDraw | null)[];
  /** the scene's animated models (ArenaData.models, in order): each placed by its `holder` (`userData.model`: its index) */
  models: { name: string; node: string; holder: THREE.Object3D; play(state: string): boolean }[];
  /** the materials drawing the meshes named `name` (a stage sets a run-time colour on them) */
  materialsOf(name: string): THREE.ShaderMaterial[];
  /** the scene's clock for its scrolling effect shaders and particles (seconds); particles are no longer born from
   *  `stopEmittingAt` on (a stopped system). `clockOf`: a particle system's own clock instead (its time since it last
   *  started playing; null: not playing, left as it is) */
  setTime(seconds: number, stopEmittingAt?: number, clockOf?: (e: ParticleEmitter) => number | null): void;
  /** what the original's programs read from the scene (time, light, fog, screen size) */
  env: UnityEnv;
  /** why the neutral floor shows instead of the arena */
  failed?: string;
  dispose(): void;
}

/**
 * The arena's meshes and effects. `env`: the environment its programs read when a stage shares one with its models (a
 * prefab part has no RenderSettings of its own); by default the arena's own, from its scene's lights and settings.
 */
/**
 * A line renderer's material: its program, and `bind` to run before each draw of a strip. A strip's vertices carry
 * in_POSITION0, in_TEXCOORD0 (the engine's: u along the line, v across) and in_COLOR0 (the line's colour).
 */
export interface LineDraw {
  material: THREE.Material;
  bind(renderer: THREE.WebGLRenderer, object: THREE.Object3D, camera: THREE.Camera, geometry: THREE.BufferGeometry): void;
}

export function buildArena(data: ArenaData, env?: UnityEnv): Arena {
  const owned: { dispose(): void }[] = [];
  try {
    return build(data, owned, env);
  } catch (e) {
    for (const o of owned) o.dispose();
    return neutralArena(e instanceof Error ? e.message : String(e));
  }
}

/** A plain floor under the default light: what a battle stands on when its arena does not load. */
export function neutralArena(failed?: string): Arena {
  const geometry = new THREE.CircleGeometry(30, 64);
  geometry.rotateX(-Math.PI / 2);
  const material = new THREE.MeshBasicMaterial({ color: 0x3a3550 });
  const object3d = new THREE.Group();
  object3d.name = "neutral arena";
  object3d.add(new THREE.Mesh(geometry, material));
  return {
    object3d,
    camera: null,
    post: null,
    ...(failed === undefined ? {} : { failed }),
    setTime() {},
    env: defaultEnv(),
    lineDraws: [],
    models: [],
    materialsOf: () => [],
    dispose() {
      geometry.dispose();
      material.dispose();
      object3d.removeFromParent();
    },
  };
}

/**
 * The light a battle stands in when its arena did not load: a battle arena's (measured in the content set) main light,
 * colour (0.642, 0.626, 0.620) at intensity 1 pointing along (-0.601, -0.629, -0.493), and its flat ambient.
 */
function defaultEnv(): UnityEnv {
  const env = new UnityEnv();
  env.setLights([
    {
      type: 1,
      color: [0.642, 0.626, 0.62],
      position: [0, 0, 0],
      forward: [-0.601, -0.629, -0.493],
      range: 10,
      spotAngle: 30,
      innerSpotAngle: null,
      cullingMask: -1,
    },
  ]);
  env.setFlatAmbient([0.12, 0.12, 0.2], 0);
  return env;
}

function build(data: ArenaData, owned: { dispose(): void }[], shared?: UnityEnv): Arena {
  const textures = data.textures.map((t) => {
    const tex = unitTexture(t);
    owned.push(tex);
    return tex;
  });
  // the original's programs: Unity-space light, the scene's ambient and fog
  const env = shared ?? new UnityEnv();
  if (!shared) {
    const reflectionAt = data.environment.reflection.texture;
    const reflection = reflectionAt >= 0 && data.textures[reflectionAt]?.cube ? cubeTexture(data.textures[reflectionAt]) : null;
    if (reflection) owned.push(reflection);
    applyEnvironment(env, data.lights, data.environment, reflection);
    if (data.rim) setGlobalRim(env, data.rim);
  }
  const cubes = new Map<number, THREE.CubeTexture>();
  const cubeAt = (i: number): THREE.CubeTexture => {
    let c = cubes.get(i);
    if (!c) {
      c = cubeTexture(data.textures[i]!);
      owned.push(c);
      cubes.set(i, c);
    }
    return c;
  };
  const defaults = defaultTextures();
  owned.push(defaults);
  // the render textures the scene's own cameras film into (scene-films.ts)
  const targets = (data.renderTargets ?? []).map((t) => {
    const rt = renderTarget(t);
    owned.push(rt);
    return rt;
  });
  const programs = new Map<string, { vertex: string; fragment: string }>();
  const unityInput = (am: ArenaMaterial): UnityMaterialInput | null => {
    const u = am.unity;
    const shader = u ? data.shaders[u.shader] : undefined;
    if (!u || !shader) return null;
    return {
      shader,
      keywords: u.keywords,
      floats: u.floats,
      colors: u.colors,
      textures: Object.fromEntries(
        Object.entries(u.textures).map(([k, t]) => [
          k,
          {
            texture: t.target !== undefined ? (targets[t.target]?.texture ?? null) : t.texture < 0 ? null : data.textures[t.texture]?.cube ? cubeAt(t.texture) : (textures[t.texture] ?? null),
            st: t.st,
          },
        ]),
      ),
      queue: u.queue,
    };
  };
  const drawSize = new THREE.Vector2();

  const geometries = data.geometries.map((g) => {
    const geometry = new THREE.BufferGeometry();
    owned.push(geometry);
    geometry.setAttribute("position", new THREE.BufferAttribute(g.positions, 3));
    geometry.setAttribute("normal", new THREE.BufferAttribute(g.normals ?? new Float32Array(g.positions.length), 3));
    geometry.setAttribute("uv", new THREE.BufferAttribute(g.uv ?? new Float32Array((g.positions.length / 3) * 2), 2));
    geometry.setAttribute("uv2", new THREE.BufferAttribute(g.uv2 ?? new Float32Array((g.positions.length / 3) * 2), 2));
    // vertex colours (the effect shaders fade their cards' edges with them); white where the mesh has none
    geometry.setAttribute("vcolor", new THREE.BufferAttribute(g.colors ?? new Float32Array((g.positions.length / 3) * 4).fill(1), 4));
    geometry.setIndex(new THREE.BufferAttribute(g.indices, 1));
    unityAttributes(geometry);
    return geometry;
  });

  const root = new THREE.Group();
  root.name = data.name;
  const scrolls = new UvScrolls();
  data.meshes.forEach((m, index) => {
    const geometry = geometries[m.geometry];
    if (!geometry) throw new Error(`mesh ${m.name}: no geometry ${m.geometry}`);
    // one draw per submesh range: a renderer of a combined (statically batched) mesh draws only its own range
    m.groups.forEach((grp, i) => {
      const mi = m.materials[Math.min(i, m.materials.length - 1)]!;
      const am = data.materials[mi];
      if (!am) return; // a submesh drawn with a material that did not load
      const input = unityInput(am);
      const lm = m.lightmap >= 0 ? textures[data.lightmaps[m.lightmap]!] : undefined;
      const dir = m.lightmap >= 0 ? textures[data.lightmapDirs?.[m.lightmap] ?? -1] : undefined;
      const own = input ? unityMaterials(input, env, defaults, lm ? { texture: lm, st: m.lightmapST, ...(dir ? { direction: dir } : {}) } : null, programs) : null;
      for (const s of m.uvScroll ?? []) if (own && s.material === i) for (const p of own.passes) scrolls.add(p.material.uniforms, s);
      if (!own) return; // a shader without a program here draws nothing
      owned.push({ dispose: () => disposeCameraPasses(own) });
      // the original's program: a draw per pass, in its render queue
      for (const [pi, p] of own.passes.entries()) {
        owned.push(p.material);
        const part = new THREE.Mesh(geometry, p.material);
        part.name = m.name;
        part.userData.mesh = index;
        part.userData.layer = m.layer;
        if (m.lightProbes) part.userData.lightProbes = true;
        part.matrixAutoUpdate = false;
        part.matrix.fromArray(m.matrix);
        part.frustumCulled = false;
        part.renderOrder = p.queue + p.pass / 100;
        if (pi === 0) setCameraPasses(part, own, m.castShadows);
        // a renderer drawing shadows only is not drawn by the camera itself
        if (m.castShadows === 3) part.userData.shadowsOnly = true;
        part.onBeforeRender = (r, _s, c, geo) => {
          r.getDrawingBufferSize(drawSize);
          env.screen.copy(drawSize);
          own.bind(part, c, geo);
          geo.setDrawRange(grp.start, grp.count);
        };
        part.onAfterRender = (_r, _s, _c, geo) => geo.setDrawRange(0, Infinity);
        root.add(part);
      }
    });
  });

  // particle systems drawn with their material's own program (no lightmap; the emitter's geometry is in its parent's
  // space, so the object matrix is its parent's): billboards, stretched, horizontal, vertical or mesh particles, and
  // their trails with the renderer's trail material (its first drawn pass)
  const emitters = data.particles.flatMap((pd) => {
    const input = unityInput(data.materials[pd.material]!);
    const own = input ? unityMaterials(input, env, defaults, null, programs) : null;
    if (!own) return [];
    owned.push({ dispose: () => disposeCameraPasses(own) });
    for (const s of pd.uvScroll ?? []) if (s.material === 0) for (const p of own.passes) scrolls.add(p.material.uniforms, s);
    const trailInput = pd.trails && pd.trailMaterial !== undefined ? unityInput(data.materials[pd.trailMaterial]!) : null;
    const trailOwn = trailInput ? unityMaterials(trailInput, env, defaults, null, programs) : null;
    const trailPass = trailOwn?.passes[0];
    if (trailOwn) for (const p of trailOwn.passes) owned.push(p.material);
    const mesh = pd.render && pd.render.mesh >= 0 ? data.geometries[pd.render.mesh] : undefined;
    const bindFor = (m: typeof own) => (r: THREE.WebGLRenderer, o: THREE.Object3D, c: THREE.Camera, g: THREE.BufferGeometry) => {
      r.getDrawingBufferSize(drawSize);
      env.screen.copy(drawSize);
      m.bind(o, c, g);
    };
    return own.passes.map((p, i) => {
      owned.push(p.material);
      // the trails once, with the first pass's emitter
      const trail = i === 0 && trailOwn && trailPass ? { material: trailPass.material, bind: bindFor(trailOwn) } : undefined;
      const e = new ParticleEmitter(pd, p.material, bindFor(own), { ...(mesh ? { mesh } : {}), ...(trail ? { trail } : {}) });
      // which system it draws (an animated prefab moves it by its object: three/cinematic-visuals.ts)
      e.object3d.userData.particles = data.particles.indexOf(pd);
      // the emitter itself, for what clips drive on it (three/cinematic-visuals.ts)
      e.object3d.userData.emitter = e;
      if (e.trailObject) e.trailObject.userData.particles = e.object3d.userData.particles;
      e.object3d.renderOrder = p.queue + p.pass / 100;
      // particles cast shadows when their renderer says so (its shader's shadow caster pass, built for the light)
      const cast = pd.render?.castShadows ?? 0;
      if (i === 0 && cast !== 0) setCameraPasses(e.object3d, own, cast);
      if (cast === 3) e.object3d.userData.shadowsOnly = true;
      owned.push(e);
      root.add(e.object3d);
      if (e.trailObject && trailPass) {
        e.trailObject.renderOrder = trailPass.queue + trailPass.pass / 100;
        root.add(e.trailObject);
      }
      return e;
    });
  });

  // sub-emitters: a system another plays emits only for the parent's particles (one emitter per system is the parent:
  // its first pass), on the parent's clock
  const firstOf = new Map<number, ParticleEmitter>();
  for (const e of emitters) if (!firstOf.has(e.object3d.userData.particles as number)) firstOf.set(e.object3d.userData.particles as number, e);
  for (const e of emitters) {
    const pd = data.particles[e.object3d.userData.particles as number]!;
    for (const pi of pd.subEmitterOf ?? []) {
      const parent = firstOf.get(pi);
      const link = data.particles[pi]?.subEmitters?.find((l) => l.system === e.object3d.userData.particles);
      if (parent && link) e.playedBy(parent, link);
    }
  }

  // trail renderers: the ribbons their objects leave as they move, with their material's own program (its first pass)
  const trails = (data.trails ?? []).flatMap((td) => {
    const input = unityInput(data.materials[td.material]!);
    const own = input ? unityMaterials(input, env, defaults, null, programs) : null;
    const pass = own?.passes[0];
    if (!own || !pass) return [];
    for (const p of own.passes) owned.push(p.material);
    owned.push({ dispose: () => disposeCameraPasses(own) });
    const t = new TrailRibbon(td, pass.material, (r, o, c, g) => {
      r.getDrawingBufferSize(drawSize);
      env.screen.copy(drawSize);
      own.bind(o, c, g);
    });
    t.mesh.renderOrder = pass.queue + pass.pass / 100;
    owned.push(t);
    root.add(t.anchor, t.mesh);
    return [t];
  });

  // line renderers: their material's own program over the strips their owner builds (its first drawn pass)
  const lineDraws = data.lines.map((l): LineDraw | null => {
    const input = unityInput(data.materials[l.material]!);
    const own = input ? unityMaterials(input, env, defaults, null, programs) : null;
    const pass = own?.passes[0];
    if (!own || !pass) return null;
    for (const p of own.passes) owned.push(p.material);
    return {
      material: pass.material,
      bind(r, object, camera, geometry) {
        r.getDrawingBufferSize(drawSize);
        env.screen.copy(drawSize);
        own.bind(object, camera, geometry);
      },
    };
  });

  // the animated models: each played from its Animator's default state on the scene's clock
  const models = (data.models ?? []).map((md, index) => {
    const unit = buildUnit(md.unit, env);
    owned.push(unit);
    const holder = new THREE.Group();
    holder.name = md.name;
    holder.userData.model = index;
    holder.matrixAutoUpdate = false;
    holder.matrix.fromArray(md.matrix);
    holder.add(unit.object3d);
    root.add(holder);
    return { name: md.name, node: md.node, holder, anim: new ModelAnimator(unit, undefined) };
  });
  /** the scene time the models were last posed at */
  let modelTime = Number.NaN;
  const poseModels = (seconds: number) => {
    if (!models.length) return;
    // the clock went back (or this is the first pose): from the start again, so a time poses the same every time
    if (!(seconds >= modelTime)) for (const m of models) m.anim.restart(Math.max(0, seconds));
    else for (const m of models) m.anim.update(seconds - modelTime);
    modelTime = seconds;
  };
  poseModels(0);

  const films = SceneFilms.of(data, targets);
  if (films) {
    root.userData.films = films;
    owned.push(films);
  }

  return {
    object3d: root,
    models: models.map(({ name, node, holder, anim }) => ({ name, node, holder, play: (state: string) => (anim.play(state), anim.state === state) })),
    lineDraws,
    camera: data.camera,
    post: data.post,
    env,
    setTime(seconds: number, stopEmittingAt?: number, clockOf?: (e: ParticleEmitter) => number | null) {
      if (!shared) {
        env.deltaTime = Math.max(1e-4, seconds - env.time);
        env.time = seconds;
      }
      for (const e of emitters) {
        // a sub-emitter runs on its parent's clock
        const t = clockOf ? clockOf(e.parents[0] ?? e) : seconds;
        if (t !== null) e.update(t, stopEmittingAt);
      }
      for (const t of trails) t.setTime(seconds);
      scrolls.update(seconds);
      poseModels(seconds);
    },
    materialsOf(name: string) {
      const out = new Set<THREE.ShaderMaterial>();
      for (const c of root.children) if (c.name === name && c instanceof THREE.Mesh) out.add(c.material as THREE.ShaderMaterial);
      return [...out];
    },
    dispose() {
      for (const o of owned) o.dispose();
      root.removeFromParent();
    },
  };
}
