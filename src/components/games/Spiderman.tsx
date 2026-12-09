"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import City from "./shared/City";
import { WorldAtmosphere, WorldEffects, CANVAS_GL, CANVAS_RESIZE, useCanvasDpr, useSceneFrameloop } from "./shared/World";
import {
  generateCity,
  aabbCollide,
  raycastBuildings,
  groundHeightAt,
  mulberry32,
  clampToPlayArea,
  distanceToEdge,
  BOUNDARY_WARN,
  type Building,
  type CityData,
} from "./shared/cityGen";
import { useKeys, makeEdge } from "./shared/useKeys";
import { usePointerLook } from "./shared/usePointerLook";
import { isTouchDevice, virtualStick } from "./shared/input";
import Rings, { type RingData } from "./shared/Rings";
import Particles, { type ParticleHandle } from "./shared/Particles";
import { HudStack, HudStat, HudCenter, HudBanner, HudHint, HudEdge } from "./shared/GameHud";
import { getGame } from "@/lib/games";
import { loadHero, PELVIS_HEIGHT, type HeroRig } from "./spiderman/heroModel";
import { HeroAnimator, Mode, Trick, type AnimInput } from "./spiderman/heroAnim";
import { WebRibbon } from "./spiderman/webLine";
import { findSlingAnchors, SLING } from "./spiderman/slingshot";
import { WebSplats } from "./spiderman/webSplat";
import { WebWings } from "./spiderman/webWings";
import { facePlane, faceHalf, faceCenterU, nearestFace, volumeAt, type Face } from "./spiderman/wall";
import { trackScore } from "@/lib/sessionScore";

const ACCENT = getGame("spiderman")!.accent;
const GRAV = 25;
const SUB = 1 / 120;
/** hard speed cap (≈ 187 km/h): only a long dive gets near it */
const MAX_SPEED = 52;
/** swing cruise speed (≈ 130 km/h): pumping fades out towards it, extra drag above it */
const SWING_CRUISE = 36;
const SWING_DRAG_START = 27;
/** pump: tangential push at the bottom of the arc while the player pushes forward (m/s²) */
const PUMP = 9;
/** rope reel-in rate towards the safe length (m/s) */
const REEL = 9;
/** the hop off the ground into the first swing */
const GROUND_LAUNCH_UP = 9;
const GROUND_LAUNCH_FWD = 2;
/*
 * Jump: on the ground / a roof the web button fires the web at once (so a held press
 * swings exactly as before), but letting go within TAP_WINDOW turns the press into a
 * plain jump: the web is dropped without a boost, the ground-launch kick along the
 * camera is taken back and the run speed carries on, plus a small kick the way the
 * stick points. Apex ≈ JUMP_UP² / 2g ≈ 1.8 m standing (less at a sprint: air drag).
 */
const TAP_WINDOW = 0.18;
const JUMP_UP = 9.5;
const JUMP_KICK = 3;
/*
 * Charged jump: Shift (Koş) + web button on the ground while standing still or
 * slow. Nothing happens for CHARGE_MIN (a quick chord is still a jump), then the
 * hero crouches and the charge builds until CHARGE_FULL; release leaps up and
 * forward along the camera: 12→22 m/s up (apex ≈ 2.9→9.7 m), 4→10 m/s forward.
 */
const CHARGE_MIN = 0.35;
const CHARGE_FULL = 1.2;
const CHARGE_MAX_SPEED = 4;
const CHARGE_UP = [12, 22];
const CHARGE_FWD = [4, 10];
/** no building to web above this height (sky anchors only low over the streets) */
const SKY_ANCHOR_MAX_Y = 90;
const RING_COUNT = 40;
/** centre of mass above the feet */
const COM_H = PELVIS_HEIGHT;
const RUN = 10;
const SPRINT = 16;
/** distance from a wall's plane to the hero's reference point while on it */
const WALL_R = 0.45;
const SWING_COLLISION_RADIUS = 0.42;
const AIR_CONTROL = 8;
const CHAIN_RECOVERY_TIME = 0.4;
const CHAIN_RELEASE_CLEARANCE_TIME = 0.2;
const COLLISION_CELL_SIZE = 24;
const CHAIN_RECOVERY_REACHES = [12, 0, -12];
const CHAIN_RECOVERY_OFFSETS = [18, -18, 0, 32, -32];
const CRAWL = 5.5;
const WALL_RUN = 15;
/** web strand flight speed (m/s): the rope only pulls once it has arrived */
const WEB_SPEED = 240;
const SWING_WEB_SPEED = 1200;
const CATCH_TIME = 0.22;
const CHAIN_ANGLE = Math.sin(THREE.MathUtils.degToRad(26));
const ZIP_RANGE = 95;

/*
 * Camera feel (presentation only, nothing here touches the physics): the field
 * of view widens with speed, the camera rolls into the rope's sideways pull,
 * its target hangs back for a moment on an upward release, and it sits lower
 * and further back at the bottom of the arc.
 */
const CAM = {
  /** base field of view (deg), how much it widens towards SWING_CRUISE, and extra in a dive */
  fov: 60,
  fovSpeed: 12,
  fovDive: 6,
  /** fov smoothing rate (1/s); the projection matrix is only rebuilt for a change above fovStep (deg) */
  fovRate: 3,
  fovStep: 0.05,
  /** max roll into the rope's lateral pull (rad ≈ 4°) and the pull (m/s²) that reaches it */
  rollMax: 0.075,
  rollAccel: 18,
  /** after an upward release the camera target follows this much slower for hangT seconds */
  hangT: 0.2,
  hangSlow: 0.75,
  /** bottom of the arc at cruise speed: this much further back (m) and lower (rad) */
  lowDist: 1.0,
  lowPitch: 0.1,
} as const;

/*
 * Web wings (Marvel's Spider-Man 2 style glide): hold F in free flight. Lift
 * replaces gravity with a controlled sink; forward speed is only spent, never
 * gained, unless the player pitches down. Numbers are m/s, m/s², rad/s.
 */
const WING = {
  /** horizontal speed needed to open the wings */
  open: 12,
  /** below this (horizontal) they stall and fold (until the next press) */
  stall: 10,
  /** sink rate flying level at speed */
  sink: 3.5,
  /** extra sink per m/s under this speed: slow wings carry less */
  slowRef: 18,
  slowSink: 0.45,
  /** how fast the vertical speed settles on its target (1/s) */
  liftRate: 2.5,
  /** pitch down (S / stick back) at full input: extra sink, forward acceleration */
  diveSink: 10,
  diveAcc: 7,
  /** pitch up (W / stick forward) at full input: climb, forward deceleration */
  climb: 8,
  climbDecel: 5.5,
  /** top speed from a winged dive */
  maxSpeed: 44,
  /** keyboard turn rate at full A/D (touch: the stick's TOUCH.turnRate) */
  turnRate: 1.1,
  /** quadratic air drag while gliding (free fall: 0.0016) */
  drag: 0.001,
  /** body bank at full steer (rad) */
  bank: 0.7,
};

/*
 * Manual air tricks (T / Numara): a flip in free fall, picked by the stick or
 * WASD. Each finished trick adds style; the style is banked into the score on a
 * clean landing, a web, a zip or a wall, and lost by landing mid-trick.
 */
const STYLE = {
  /** seconds per manual trick (the automatic release flip takes 0.8) */
  duration: 0.7,
  /** points per trick, indexed by Trick (somersault, corkscrew, front flip, backflip, corkscrew right) */
  points: [100, 150, 150, 200, 150],
  /** chain multiplier: ×1, ×1.5, ×2 … up to chainMax */
  chainStep: 0.5,
  chainMax: 3,
  /** stick / key deflection needed to pick a direction (else: plain somersault) */
  pick: 0.3,
};
const chainMult = (n: number) => Math.min(STYLE.chainMax, 1 + STYLE.chainStep * (n - 1));

/*
 * Touch: the right thumb is holding the web button, so the left stick does
 * the steering in the air. Sideways = turn: the view and the direction of
 * travel rotate together (and with them the next anchor), like carving, rather
 * than a sideways push. Up = push on along the view.
 */
const TOUCH = {
  /** turn rate of the path at full stick while airborne (rad/s) */
  turnRate: 2.5,
  /** camera catching up behind the path while the stick turns (keyboard air: 2.2) */
  turnFollow: 4.5,
  deadzone: 0.12,
  /** camera catching up behind a running hero (keyboard: 1.2) */
  groundFollow: 2.4,
  /** cap on the sideways pull while swinging (m/s², ≈ 4 g) */
  swingPullMax: 40,
  /** while turning, re-web once the anchor is this far behind (cos of the angle to the path) */
  reanchorBehind: -0.15,
  /** …but not more often than this (s) */
  reanchorCooldown: 0.8,
  /** anchor search leans this far towards the stick (rad at full stick) */
  anchorLean: 0.5,
};
// No sprint from the stick: a full push is a run, exactly like W. The stick's
// full deflection is only ~50 px on a phone, so "pushed to the rim = sprint"
// turned nearly every push into a sprint, and the web launch from a sprint
// (16 m/s + the launch kick) felt like being fired off. Sprint is the Koş button.

function touchTurn(x: number) {
  const m = Math.max(0, Math.abs(x) - TOUCH.deadzone) / (1 - TOUCH.deadzone);
  return Math.sign(x) * Math.pow(m, 1.35);
}

function releaseBoost(up: number, speed: number) {
  return THREE.MathUtils.clamp((up - 0.08) / 0.26, 0, 1) * (up > 0.82 ? 0.5 : 1) * Math.min(1, speed / 24);
}

/** charge 0..1 from the seconds Shift + web have been held on the ground */
function chargeK(t: number) {
  return THREE.MathUtils.clamp((t - CHARGE_MIN) / (CHARGE_FULL - CHARGE_MIN), 0, 1);
}

// scratch objects (no per-frame allocation)
const _d = new THREE.Vector3();
const _n = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _right = new THREE.Vector3();
const _wish = new THREE.Vector3();
const _camTarget = new THREE.Vector3();
const _camPos = new THREE.Vector3();
const _tmp = new THREE.Vector3();
const _tmp2 = new THREE.Vector3();
const _com = new THREE.Vector3();
const _hv = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _bodyUp = new THREE.Vector3();
const _bodyFwd = new THREE.Vector3();
const _origin = new THREE.Vector3();
const _best = new THREE.Vector3();
const _arcPos = new THREE.Vector3();
const _arcVel = new THREE.Vector3();
const _arcRadial = new THREE.Vector3();
const _arcTangent = new THREE.Vector3();
const _rp = new THREE.Vector3();
const _off = new THREE.Vector3();
const _old = new THREE.Vector3();

interface Hud {
  speed: number;
  height: number;
  locked: boolean;
  attached: boolean;
  rings: number;
  score: number;
  combo: number;
  /** unbanked style points and the current trick chain length */
  style: number;
  styleChain: number;
  bannerId: number;
  bannerText: string;
  edge: boolean;
  /** 0 ground, 1 air/swing, 2 wall */
  place: 0 | 1 | 2;
  /** show the wall-controls hint (first few wall visits) */
  wallHint: boolean;
  /** charged-jump charge 0..1 (0 = hidden) */
  charge: number;
  slingCharge: number;
}

interface WallState {
  f: Face;
  t: number;
  /** wall-running (sprint) rather than crawling */
  run: boolean;
  /** seconds of wall-run left from entry momentum (no Shift needed) */
  boost: number;
}

interface ZipState {
  /** where the feet go */
  target: THREE.Vector3;
  /** where the strand sticks */
  anchor: THREE.Vector3;
  /** perch on a roof edge (else: land on the wall face) */
  perch: boolean;
  face: Face | null;
  t: number;
  travel: number;
  hand: 0 | 1;
}

/* ---------- spawn + rings along streets ---------- */

/** Road intersection near the south edge, looking north down a long avenue. */
function spawnPoint(city: CityData) {
  const zs = city.roads.filter((r) => r.axis === "z").map((r) => r.pos);
  const xs = city.roads.filter((r) => r.axis === "x").map((r) => r.pos);
  // avenue closest to the centre (x) × second-to-last cross street (z)
  const x = zs.reduce((a, b) => (Math.abs(b) < Math.abs(a) ? b : a), zs[0]);
  const sorted = [...xs].sort((a, b) => a - b);
  const z = sorted[sorted.length - 2];
  return { x, z, yaw: 0 }; // yaw 0 → looking towards -Z
}

function makeRings(city: CityData): RingData[] {
  const rand = mulberry32(21);
  const out: RingData[] = [];
  const sp = spawnPoint(city);
  const lo = city.bounds.min + 40;
  const hi = city.bounds.max - 40;
  // interior roads only (edge roads have buildings on one side only)
  const roads = city.roads.filter((r) => r.pos > lo && r.pos < hi);
  // first a guided line straight up the starting avenue, then scattered streets
  for (let i = 0; i < 6 && out.length < RING_COUNT; i++) {
    out.push({ x: sp.x + (rand() - 0.5) * 3, y: 15 + i * 2.5 + rand() * 5, z: sp.z - 60 - i * 70, rotY: 0, collected: false });
  }
  let guard = 0;
  while (out.length < RING_COUNT && guard++ < 500) {
    const r = roads[Math.floor(rand() * roads.length)];
    const start = lo + rand() * (hi - lo - 200);
    const n = 3 + Math.floor(rand() * 2);
    for (let k = 0; k < n && out.length < RING_COUNT; k++) {
      const t = start + k * (65 + rand() * 25);
      if (t > hi) break;
      const x = r.axis === "x" ? t : r.pos + (rand() - 0.5) * 4;
      const z = r.axis === "x" ? r.pos + (rand() - 0.5) * 4 : t;
      // keep rings apart
      if (out.some((o) => (o.x - x) ** 2 + (o.z - z) ** 2 < 35 * 35)) continue;
      out.push({ x, y: 14 + rand() * 20, z, rotY: r.axis === "x" ? Math.PI / 2 : 0, collected: false });
    }
  }
  return out;
}

/**
 * Frames left in which normally-hidden effects are drawn invisibly. Compiling
 * a shader isn't enough on some GPUs (Metal builds the pipeline on the first
 * real draw), so the first swing would still hitch.
 */
let primeFrames = 0;

/* ---------- speed lines: faint streaks in the peripheral view ---------- */
const SL_COUNT = 40;
const _lineObj = new THREE.Object3D();

/** camera-space streak positions (module scope: mutated every frame, never re-rendered) */
const SL_DATA = (() => {
  const rnd = mulberry32(99);
  const a = new Float32Array(SL_COUNT * 3);
  for (let i = 0; i < SL_COUNT; i++) {
    const ang = rnd() * Math.PI * 2;
    const r = 2.4 + rnd() * 3.2;
    a[i * 3] = Math.cos(ang) * r;
    a[i * 3 + 1] = Math.sin(ang) * r * 0.7;
    a[i * 3 + 2] = -2 - rnd() * 22;
  }
  return a;
})();

function SpeedLines({ speedRef }: { speedRef: React.RefObject<number> }) {
  const mesh = useRef<THREE.InstancedMesh>(null);
  useFrame(({ camera }, dt) => {
    const data = SL_DATA;
    const im = mesh.current;
    if (!im) return;
    const sp = speedRef.current;
    // faint from 12 m/s; density and length ramp up hard above 25 m/s
    const fast = THREE.MathUtils.smoothstep(sp, 25, 44);
    const k = THREE.MathUtils.smoothstep(sp, 12, 25) * 0.35 + fast * 0.65;
    const mat = im.material as THREE.MeshBasicMaterial;
    mat.opacity = k * 0.24;
    im.visible = k > 0.01 || primeFrames > 0;
    if (!im.visible) return;
    const stretch = 1.2 + k * 2.5 + fast * 4;
    // density: the rest of the instances collapse to zero size (same draw call, no pixels)
    const shown = Math.ceil(SL_COUNT * (0.35 + 0.65 * k));
    _lineObj.quaternion.copy(camera.quaternion);
    for (let i = 0; i < SL_COUNT; i++) {
      let z = data[i * 3 + 2] + sp * dt * 0.9;
      if (z > -1.5) z -= 22;
      data[i * 3 + 2] = z;
      _tmp.set(data[i * 3], data[i * 3 + 1], z).applyQuaternion(camera.quaternion);
      _lineObj.position.copy(camera.position).add(_tmp);
      if (i < shown) _lineObj.scale.set(0.012, 0.012, stretch);
      else _lineObj.scale.set(0, 0, 0);
      _lineObj.updateMatrix();
      im.setMatrixAt(i, _lineObj.matrix);
    }
    im.instanceMatrix.needsUpdate = true;
  });
  return (
    <instancedMesh ref={mesh} args={[undefined, undefined, SL_COUNT]} frustumCulled={false}>
      <boxGeometry args={[1, 1, 1]} />
      <meshBasicMaterial color="#e8f1ff" transparent opacity={0} blending={THREE.AdditiveBlending} depthWrite={false} />
    </instancedMesh>
  );
}

/* ---------- scene ---------- */
interface Gfx {
  rig: HeroRig;
  anim: HeroAnimator;
  web: WebRibbon;
  slingWeb: WebRibbon;
  splats: WebSplats;
  wings: WebWings;
  animIn: AnimInput;
}

function makeAnimInput(): AnimInput {
  return {
    mode: Mode.Ground,
    speed: 0,
    vy: 0,
    impact: 0,
    anchor: null,
    anchorRight: null,
    hand: 1,
    webT: 0,
    swingPhase: 0.5,
    flip: -1,
    trick: 0,
    dive: false,
    glide: false,
    crouch: 0,
    up: new THREE.Vector3(0, 1, 0),
    fwd: new THREE.Vector3(0, 0, -1),
    orientRate: 10,
  };
}

/**
 * Compile every material now, including ones that start hidden (web strand,
 * splats, speed lines), so the first swing doesn't stall on shader compilation.
 */
function warmUp(get: () => { gl: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.Camera }) {
  const { gl, scene, camera } = get();
  const hidden: THREE.Object3D[] = [];
  scene.traverse((o) => {
    if (!o.visible) {
      hidden.push(o);
      o.visible = true;
    }
  });
  // the post-processing composer renders the scene into a linear, un-tonemapped
  // target: compile for that, or every material gets a second variant later
  const prev = gl.getRenderTarget();
  const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
  gl.setRenderTarget(rt);
  gl.compileAsync(scene, camera).catch(() => {});
  gl.setRenderTarget(prev);
  rt.dispose();
  for (const o of hidden) o.visible = false;
}

/** Outward normal of the building face a ray hit (roof hits → +Y). */
function hitNormal(b: Building, p: { x: number; y: number; z: number }) {
  if (p.y >= b.h - 0.05) return { x: 0, y: 1, z: 0 };
  const f = nearestFace(b, p.x, p.z);
  return { x: f.nx, y: 0, z: f.nz };
}

function SpidermanScene({ started, onHud }: { started: boolean; onHud: (h: Hud) => void }) {
  const city = useMemo(
    () =>
      generateCity({
        blocks: 10,
        blockSize: 46,
        roadWidth: 16,
        seed: 7,
        maxHeight: 150,
        towerChance: 0.28,
      }),
    []
  );
  const spawn = useMemo(() => spawnPoint(city), [city]);
  // what the hero collides with / stands on: buildings plus the rooftop HVAC
  // units and water tanks (these don't take webs and can't be climbed)
  const solids = useMemo(() => {
    const list: Building[] = [...city.buildings];
    const props = new Set<Building>();
    const webFaces = [...city.buildings];
    const add = (x: number, z: number, w: number, d: number, y0: number, h: number, webFace = false) => {
      const b: Building = { x, z, w, d, y0, h, style: 0, seed: 0, colorIdx: 0, kind: 0, top: true };
      list.push(b);
      props.add(b);
      if (webFace) webFaces.push(b);
    };
    for (const p of city.hvac) add(p.x, p.z, p.w, p.d, p.y, p.y + p.h);
    for (const p of city.tanks) add(p.x, p.z, p.w * 2, p.d * 2, p.y, p.y + p.h + 0.6);
    // roof parapets (same layout as <City>): walk into one and you step up onto the ledge
    const t = 0.35;
    const ph = 1.1;
    for (const b of city.buildings) {
      if (!b.top || b.w <= 6) continue;
      add(b.x, b.z + b.d / 2 - t / 2, b.w, t, b.h, b.h + ph, true);
      add(b.x, b.z - b.d / 2 + t / 2, b.w, t, b.h, b.h + ph, true);
      add(b.x + b.w / 2 - t / 2, b.z, t, b.d - t * 2, b.h, b.h + ph, true);
      add(b.x - b.w / 2 + t / 2, b.z, t, b.d - t * 2, b.h, b.h + ph, true);
    }
    const grid = new Map<number, Map<number, Building[]>>();
    for (const b of list) {
      const margin = WALL_R + 0.3;
      const minX = Math.floor((b.x - b.w / 2 - margin) / COLLISION_CELL_SIZE);
      const maxX = Math.floor((b.x + b.w / 2 + margin) / COLLISION_CELL_SIZE);
      const minZ = Math.floor((b.z - b.d / 2 - margin) / COLLISION_CELL_SIZE);
      const maxZ = Math.floor((b.z + b.d / 2 + margin) / COLLISION_CELL_SIZE);
      for (let x = minX; x <= maxX; x++) {
        let column = grid.get(x);
        if (!column) grid.set(x, (column = new Map()));
        for (let z = minZ; z <= maxZ; z++) {
          const cell = column.get(z);
          if (cell) cell.push(b);
          else column.set(z, [b]);
        }
      }
    }
    const empty: Building[] = [];
    const near = (x: number, z: number) =>
      grid.get(Math.floor(x / COLLISION_CELL_SIZE))?.get(Math.floor(z / COLLISION_CELL_SIZE)) ?? empty;
    return { list, props, webFaces, near };
  }, [city]);
  const ringsRef = useRef<RingData[]>([]);
  useEffect(() => {
    ringsRef.current = makeRings(city);
  }, [city]);

  const keys = useKeys();
  const edge = useMemo(() => makeEdge(), []);
  const { yaw, pitch: pitchRef, locked, mouseDown, rightDown, lastLook } = usePointerLook(0.0022, 1.2);
  const lockedRef = useRef(false);
  useEffect(() => {
    lockedRef.current = locked;
  }, [locked]);
  const touch = useMemo(() => isTouchDevice(), []);
  const get = useThree((s) => s.get);

  // three.js objects live in a ref (built once on mount, mutated every frame)
  const holder = useRef<THREE.Group>(null);
  const gfx = useRef<Gfx | null>(null);
  useEffect(() => {
    const parent = holder.current;
    if (!parent) return;
    let alive = true;
    let g: Gfx | null = null;
    loadHero()
      .then((rig) => {
        if (!alive) {
          rig.dispose();
          return;
        }
        g = { rig, anim: new HeroAnimator(rig), web: new WebRibbon(), slingWeb: new WebRibbon(), splats: new WebSplats(), wings: new WebWings(), animIn: makeAnimInput() };
        parent.add(rig.root, g.web.mesh, g.slingWeb.mesh, g.splats.group, g.wings.mesh);
        gfx.current = g;
        warmUp(get);
      })
      .catch((e) => console.error("spiderman: hero failed to load", e));
    return () => {
      alive = false;
      if (g) {
        parent.remove(g.rig.root, g.web.mesh, g.slingWeb.mesh, g.splats.group, g.wings.mesh);
        g.anim.dispose();
        g.rig.dispose();
        g.web.dispose();
        g.slingWeb.dispose();
        g.splats.dispose();
        g.wings.dispose();
      }
      gfx.current = null;
    };
  }, [get]);

  // again once the game starts: by then the environment map exists, and
  // materials that use it need their final shader variant
  useEffect(() => {
    if (!started) return;
    const t = setTimeout(() => {
      warmUp(get);
      primeFrames = 4;
    }, 300);
    return () => clearTimeout(t);
  }, [started, get]);

  const particles = useRef<ParticleHandle>(null);
  const dust = useRef<ParticleHandle>(null);
  const speedRef = useRef(0);
  const focus = useRef<THREE.Vector3>(new THREE.Vector3());

  const st = useRef({
    pos: new THREE.Vector3(spawn.x, 0, spawn.z),
    /** physics state before the last substep (render interpolation) */
    prevPos: new THREE.Vector3(spawn.x, 0, spawn.z),
    /** interpolated position used for rendering + camera */
    renderPos: new THREE.Vector3(spawn.x, 0, spawn.z),
    vel: new THREE.Vector3(),
    web: null as { anchor: THREE.Vector3; len: number; maxLen: number; t: number; arrive: number; hand: 0 | 1; dx: number; dz: number; still: number } | null,
    holding: false,
    chainYaw: null as number | null,
    chainWait: 0,
    wall: null as WallState | null,
    zip: null as ZipState | null,
    sling: {
      active: false, held: false, t: 0, flight: 0,
      inputX: 0, inputY: 0,
      left: new THREE.Vector3(), right: new THREE.Vector3(),
    },
    /** in-plane climbing direction (crawl body orientation) */
    wallDir: new THREE.Vector3(0, 1, 0),
    wallCool: 0,
    wallVisits: 0,
    /** +1/−1: which way along the wall "right" on screen is */
    wallSide: 1,
    /** raw movement input (stick or keys): x right, y forward */
    inX: 0,
    inY: 0,
    zipCool: 0,
    /** a web needs a fresh press (after a wall jump / zip) */
    webLock: false,
    /** web wings open (gliding) */
    wings: false,
    /** after a stall the wings need a fresh press */
    wingLock: false,
    /** steer input while gliding (−1..1, + = right), drives the bank */
    wingSteer: 0,
    /** render-only: wings open 0..1 and bank angle (rad), smoothed */
    wingT: 0,
    wingBank: 0,
    /** seconds since a web was fired from the ground, while a tap could still turn into a jump (−1 = no) */
    tapT: -1,
    /** run velocity at that press (a tap jump keeps it instead of the launch kick) */
    tapVx: 0,
    tapVz: 0,
    /** Shift + web held on the ground: seconds so far (−1 = not charging) */
    chargeT: -1,
    prevWant: false,
    prevRmb: false,
    onGround: true,
    airTime: 0,
    fallSpeed: 0,
    swings: 0,
    combo: 0,
    score: 0,
    ringsGot: 0,
    bannerId: 0,
    bannerText: "",
    bannerT: 0,
    acc: 0,
    hudT: 0,
    camInit: false,
    camYaw: spawn.yaw,
    camPitch: -0.12,
    camRoll: 0,
    camDist: 4,
    camSwing: 0,
    camFov: CAM.fov,
    /** seconds left of the camera-target hang after a release */
    camHang: 0,
    yawOffset: 0,
    wasLocked: false,
    lastHud: null as Hud | null,
    facing: Math.PI, // hero yaw (atan2(x,z)); π → facing -Z
    flipT: -1,
    trick: Trick.Somersault as Trick,
    /** flip duration (s): manual tricks are quicker than the automatic release flip */
    flipDur: 0.8,
    /** the running flip is a manual trick (scores style, fails on landing) */
    trickManual: false,
    /** unbanked style points and the length of the current trick chain */
    style: 0,
    styleChain: 0,
    releases: 0,
    lastHand: 1 as 0 | 1,
    camSmooth: new THREE.Vector3(spawn.x, COM_H, spawn.z),
    camDir: new THREE.Vector3(0, 0, -1),
    time: 0,
    camColl: 99,
    edge: false,
    /** analog input magnitude 0..1 (touch stick) */
    wishMag: 0,

    /** cooldown before the next mid-swing re-web while turning (touch) */
    reanchorT: 0,
    /** render-only offset that absorbs position snaps (vaults, corners), decays to 0 */
    visOff: new THREE.Vector3(),
    /** smoothed offset from `pos` to the body's centre of mass */
    comOff: new THREE.Vector3(0, COM_H, 0),
    shake: 0,
    /** dev/test only: fixed camera distance / yaw offset (0 = off) */
    dbgDist: 0,
    dbgYaw: 0,
    /** dev/test only: slow-motion factor (0 = off) */
    dbgTime: 0,
    /** dev/test only: how many times the projection matrix was rebuilt (fov changes) */
    projUpdates: 0,
    /** dev/test only: how far the camera target trails the hero (m) */
    camLag: 0,
  });

  // dev-only debug handle for headless tests
  useEffect(() => {
    if (!started) st.current.sling.active = false;
  }, [started]);

  useEffect(() => {
    if (process.env.NODE_ENV !== "production") {
      (window as unknown as { __spider?: unknown }).__spider = { st: st.current, city, gfx, get };
    }
  }, [city, get]);

  const unwebbedPathBlocked = (seconds: number, heading: number, push: number, allowParapet = false) => {
    const ax = -Math.sin(heading) * AIR_CONTROL * push;
    const az = -Math.cos(heading) * AIR_CONTROL * push;
    for (let i = 0; i < seconds / SUB; i++) {
      _arcVel.y -= GRAV * SUB;
      _arcVel.multiplyScalar(1 - Math.min(0.5, 0.0016 * _arcVel.length() * SUB));
      _arcVel.x += ax * SUB;
      _arcVel.z += az * SUB;
      _arcPos.addScaledVector(_arcVel, SUB);
      const col = aabbCollide(_arcPos.x, _arcPos.z, SWING_COLLISION_RADIUS, solids.near(_arcPos.x, _arcPos.z), _arcPos.y + 0.05);
      if (!col) continue;
      if (!allowParapet || !solids.props.has(col.building) || !solids.webFaces.includes(col.building)) return true;
      if (_arcVel.y <= 0.5 && col.building.h - _arcPos.y < 1.7) _arcPos.y = col.building.h;
      else {
        _arcPos.x += col.x;
        _arcPos.z += col.z;
        if (col.x !== 0) _arcVel.x *= -0.05;
        if (col.z !== 0) _arcVel.z *= -0.05;
      }
    }
    return false;
  };

  // Preview an unsteered chain through the front of the arc, using the same
  // catch and reel as the live rope. Test only potential winning anchors.
  const swingPathBlocked = (x: number, y: number, z: number, hx: number, hz: number, clearance: number, guardRelease = false, allowParapet = false) => {
    const s = st.current;
    const h = 1 / 60;
    _arcPos.copy(s.pos);
    _arcVel.copy(s.vel);
    let len = Math.hypot(x - s.pos.x, y - s.pos.y - COM_H, z - s.pos.z);
    const arrive = len / SWING_WEB_SPEED;
    const maxLen = Math.max(7, Math.min(len, y - 8 - COM_H));
    for (let t = h; t <= 4; t += h) {
      _arcVel.y -= GRAV * h;
      const speed = _arcVel.length();
      _arcVel.multiplyScalar(1 - Math.min(0.5, 0.0016 * speed * h));
      const catchK = THREE.MathUtils.smoothstep(t - arrive, 0, CATCH_TIME);
      _arcRadial.set(_arcPos.x - x, _arcPos.y + COM_H - y, _arcPos.z - z);
      if (t >= arrive) {
        _arcRadial.normalize();
        const bottom = Math.max(0, (-_arcRadial.y - 0.55) / 0.45);
        if (bottom > 0 && speed < SWING_CRUISE && s.inY > 0) {
          _arcTangent.copy(_arcVel).addScaledVector(_arcRadial, -_arcVel.dot(_arcRadial));
          if (_arcTangent.lengthSq() > 0.25) {
            _arcVel.addScaledVector(_arcTangent.normalize(), PUMP * s.inY * bottom * catchK * (1 - speed / SWING_CRUISE) * h);
          }
        }
        const drag = Math.max(0, speed - SWING_DRAG_START) * 0.06 + Math.max(0, speed - SWING_CRUISE) * 0.19;
        _arcVel.multiplyScalar(1 - Math.min(0.5, drag * catchK * h));
        if (len > maxLen) len = Math.max(maxLen, len - (REEL + Math.min(8, (len - maxLen) * 1.5)) * h);
      } else len = Math.max(1, _arcRadial.length());
      _arcPos.addScaledVector(_arcVel, h);
      _arcRadial.set(_arcPos.x - x, _arcPos.y + COM_H - y, _arcPos.z - z);
      const dist = _arcRadial.length();
      if (t >= arrive && dist > len) {
        _arcRadial.divideScalar(dist);
        _arcPos.addScaledVector(_arcRadial, (len - dist) * (1 - Math.exp(-(8 + 42 * catchK) * h)));
        const outward = _arcVel.dot(_arcRadial);
        if (outward > 0) {
          const incoming = _arcVel.length();
          const remaining = outward * Math.exp(-(7 + 35 * catchK) * h);
          _arcVel.addScaledVector(_arcRadial, -outward)
            .setLength(Math.sqrt(Math.max(0, incoming * incoming - remaining * remaining)))
            .addScaledVector(_arcRadial, remaining);
        }
        const lateral = (-_arcVel.x * hz + _arcVel.z * hx) * (1 - Math.exp(-6 * catchK * h));
        _arcVel.x += lateral * hz;
        _arcVel.z -= lateral * hx;
      }
      if (aabbCollide(_arcPos.x, _arcPos.z, clearance, solids.near(_arcPos.x, _arcPos.z), _arcPos.y + 0.05)) return true;
      const past = (_arcPos.x - x) * hx + (_arcPos.z - z) * hz;
      const highRelease = t > 0.4 && _arcPos.y + COM_H > y - 1.5;
      const fwd = _arcVel.x * hx + _arcVel.z * hz;
      if (highRelease || (t > arrive + 0.3 && past > 0 &&
        ((_arcVel.y > 0 && past > dist * CHAIN_ANGLE) || fwd < 0.5))) {
        if (!guardRelease) break;
        const sp = _arcVel.length();
        if ((highRelease || fwd > 4) && sp > 10) {
          const up = _arcVel.y / sp;
          const boost = releaseBoost(up, sp) * 0.6;
          const flat = Math.hypot(_arcVel.x, _arcVel.z);
          if (flat > 1) {
            _arcVel.x += _arcVel.x / flat * 3 * boost;
            _arcVel.z += _arcVel.z / flat * 3 * boost;
          }
          _arcVel.y += 4 * boost;
        }
        return unwebbedPathBlocked(CHAIN_RELEASE_CLEARANCE_TIME, Math.atan2(-hx, -hz), s.inY, allowParapet);
      }
    }
    return false;
  };

  /** Pick an anchor on a building face above and ahead (PS4-style). */
  const findAnchor = (out: THREE.Vector3, normal: THREE.Vector3, pathYaw: number, clearance: number): boolean => {
    const s = st.current;
    _origin.copy(s.pos).setY(s.pos.y + COM_H);
    const hv = Math.hypot(s.vel.x, s.vel.z);
    // touch: lean the search towards where the stick points
    const turn = touch ? touchTurn(s.inX) : 0;
    const heading = pathYaw - turn * TOUCH.anchorLean;
    const hx = -Math.sin(heading);
    const hz = -Math.cos(heading);
    // alternate sides for a rhythm (left hand, right hand, …); while turning, the
    // anchor goes on the inside of the turn so the swing curves round it
    _right.set(-hz, 0, hx);
    const turning = Math.abs(turn) > 0.12;
    const prefer = turning ? Math.sign(turn) : s.lastHand === 1 ? -1 : 1;
    const sideWeight = turning ? 22 : 26;
    // Don't choose an anchor that pulls farther into a nearby street wall.
    const rightClear = raycastBuildings(_origin, _right, 12, city.buildings)?.dist ?? 12;
    const leftClear = raycastBuildings(_origin, _tmp.copy(_right).negate(), 12, city.buildings)?.dist ?? 12;
    const targetReach = s.onGround ? 21 : 24;
    const canUseSkyAnchor = s.pos.y <= SKY_ANCHOR_MAX_Y;
    const maxReach = canUseSkyAnchor ? 75 : 95;
    const guardRelease = Math.max(Math.abs(s.pos.x), Math.abs(s.pos.z)) >= city.bounds.max - 40;
    let bestScore = -Infinity;
    for (let e = 0; e < 5; e++) {
      const elev = 0.5 + e * 0.2; // 29°..74°
      const ce = Math.cos(elev);
      const se = Math.sin(elev);
      for (let yi = -4; yi <= 4; yi++) {
        const yo = yi * 0.2;
        const yv = heading + yo;
        _d.set(-Math.sin(yv) * ce, se, -Math.cos(yv) * ce);
        const hit = raycastBuildings(_origin, _d, maxReach, city.buildings);
        if (!hit) continue;
        const ay = Math.min(hit.point.y, hit.building.h - 0.2);
        const rise = ay - _origin.y;
        if (rise < (s.onGround ? 20 : 7)) continue;
        const dx = hit.point.x - _origin.x;
        const dz = hit.point.z - _origin.z;
        const horiz = Math.hypot(dx, dz) + 1e-3;
        if (s.onGround && canUseSkyAnchor && horiz > 30) continue;
        const ahead = (dx * hx + dz * hz) / horiz;
        if (ahead < 0.66 || ahead * horiz < 11) continue;
        const side = (dx * _right.x + dz * _right.z) / horiz;
        if (Math.abs(side) < 0.12) continue;
        const sideClear = side > 0 ? rightClear : leftClear;
        if (sideClear < 4) continue;
        const ropeLen = Math.hypot(horiz, rise);
        const nn = hitNormal(hit.building, hit.point);
        // a wall facing us head-on and close is what we would swing into
        const headOn = Math.max(0, -(nn.x * hx + nn.z * hz)) * Math.max(0, 1 - horiz / 40);
        if (headOn > 0.55) continue;
        // a low anchor on a long rope has to be reeled in a lot (that reel-in is speed we
        // did not earn, and until it is done the arc dips to the street)
        const reelNeeded = Math.max(0, ropeLen - (ay - 6 - COM_H) - 3);
        const score =
          ahead * 22 +
          Math.min(rise, s.onGround ? 24 : 42) * 0.45 -
          Math.abs(horiz - targetReach) * (s.onGround ? 1.5 : 0.75) -
          Math.max(0, ropeLen - 70) * 0.8 -
          Math.abs(Math.abs(side) - 0.4) * 12 -
          (12 - sideClear) * 2.5 -
          headOn * 14 -
          reelNeeded * 1.4 +
          (hv > 8 || turning ? side * prefer * sideWeight : side * prefer * 2);
        if (score > bestScore && (s.chainYaw === null || !swingPathBlocked(hit.point.x, ay, hit.point.z, hx, hz, clearance, guardRelease))) {
          bestScore = score;
          _best.set(hit.point.x, ay, hit.point.z);
          normal.set(nn.x, nn.y, nn.z);
        }
      }
    }
    if (bestScore > -Infinity) {
      out.copy(_best);
      return true;
    }
    // no building in reach (open sky / high above roofs): forgiving sky anchor
    if (!canUseSkyAnchor) return false;
    normal.set(0, 0, 0);
    const skySide = (prefer > 0 ? rightClear : leftClear) < 4 ? -prefer : prefer;
    const skyReach = s.onGround ? 16 : 24;
    const lim = city.bounds.max - 25;
    const sideReach = s.onGround ? 5 : 8;
    const skyRise = s.onGround ? 24 : 32;
    for (let i = 0; i < 4; i++) {
      const side = i % 2 === 0 ? skySide : -skySide;
      out.copy(_origin).addScaledVector(_right, side * sideReach);
      // never let a sky anchor pull the hero out of the play area
      out.x = THREE.MathUtils.clamp(out.x + hx * skyReach, -lim, lim);
      out.y += skyRise + (i >= 2 ? 16 : 0);
      out.z = THREE.MathUtils.clamp(out.z + hz * skyReach, -lim, lim);
      if (s.chainYaw === null || !swingPathBlocked(out.x, out.y, out.z, hx, hz, clearance, guardRelease)) return true;
    }
    return false;
  };

  const _anchorN = useMemo(() => new THREE.Vector3(), []);

  const findRecoveryAnchor = (out: THREE.Vector3, heading: number) => {
    const s = st.current;
    const turn = touch && virtualStick.active ? touchTurn(s.inX) : s.inX;
    if (s.onGround || turn !== 0 || s.pos.y > SKY_ANCHOR_MAX_Y) return false;
    _arcPos.copy(s.pos);
    _arcVel.copy(s.vel);
    if (!unwebbedPathBlocked(CHAIN_RECOVERY_TIME, s.camYaw, s.inY)) return false;
    const dx = -Math.sin(heading);
    const dz = -Math.cos(heading);
    const lim = city.bounds.max - 25;
    const side = s.lastHand === 1 ? -1 : 1;
    let retry = false;
    let fallbackX = 0;
    let fallbackZ = 0;
    for (const reach of CHAIN_RECOVERY_REACHES) {
      for (const offset of CHAIN_RECOVERY_OFFSETS) {
        out.set(
          THREE.MathUtils.clamp(s.pos.x + dx * reach - dz * offset * side, -lim, lim),
          s.pos.y + COM_H + 38,
          THREE.MathUtils.clamp(s.pos.z + dz * reach + dx * offset * side, -lim, lim)
        );
        if (!swingPathBlocked(out.x, out.y, out.z, dx, dz, SWING_COLLISION_RADIUS, true)) return true;
        if (!retry && !swingPathBlocked(out.x, out.y, out.z, dx, dz, SWING_COLLISION_RADIUS, true, true)) {
          retry = true;
          fallbackX = out.x;
          fallbackZ = out.z;
        }
      }
    }
    if (retry) out.set(fallbackX, out.y, fallbackZ);
    return retry;
  };

  const attachWeb = (looking: boolean) => {
    const s = st.current;
    const hv = Math.hypot(s.vel.x, s.vel.z);
    // Follow the existing lane when chaining, unless the player is steering or looking.
    const lane = !looking && Math.abs(s.inX) < 0.12 ? s.chainYaw : null;
    let heading = s.camYaw;
    if (lane !== null) heading = lane;
    else if (hv > 6) {
      const diff = Math.atan2(-s.vel.x, -s.vel.z) - heading;
      heading += Math.atan2(Math.sin(diff), Math.cos(diff)) * (looking ? 0.65 : 0.85);
    }
    const anchor = new THREE.Vector3();
    if (!findAnchor(anchor, _anchorN, heading, WALL_R + 0.3)) {
      if (s.chainYaw === null) return;
      if (s.chainWait < 0.3 || !findAnchor(anchor, _anchorN, heading, SWING_COLLISION_RADIUS)) {
        if (!findRecoveryAnchor(anchor, heading)) return;
        _anchorN.set(0, 0, 0);
      }
    }
    s.chainYaw = null;
    _com.copy(s.pos).setY(s.pos.y + COM_H);
    const dist = _com.distanceTo(anchor);
    // Leave room for the soft rope and swing clear of the street.
    const maxLen = Math.max(7, Math.min(dist, anchor.y - 8 - COM_H));
    // pick the hand on the anchor's side
    _right.set(-Math.cos(s.facing), 0, Math.sin(s.facing));
    _d.copy(anchor).sub(_com);
    const hand: 0 | 1 = _d.dot(_right) > 0 ? 1 : 0;
    // Travel direction of this swing, used for steering assist and the apex release.
    const dx = -Math.sin(heading);
    const dz = -Math.cos(heading);
    s.web = { anchor, len: dist, maxLen, t: 0, arrive: dist / SWING_WEB_SPEED, hand, dx, dz, still: 0 };
    s.lastHand = hand;
    s.holding = true;
    s.flipT = -1;
    s.wings = false;
    bankStyle();
    // launch off the ground so the pendulum engages
    if (s.onGround) {
      _fwd.set(-Math.sin(s.camYaw), 0, -Math.cos(s.camYaw));
      s.vel.y = Math.max(s.vel.y, GROUND_LAUNCH_UP);
      s.vel.addScaledVector(_fwd, GROUND_LAUNCH_FWD);
      s.onGround = false;
    }
    s.swings++;
    const g = gfx.current;
    if (g && _anchorN.lengthSq() > 0.5) g.splats.add(anchor, _anchorN.x, _anchorN.y, _anchorN.z);
  };

  const releaseWeb = (boost = true, scale = 1) => {
    const s = st.current;
    const w = s.web;
    if (!w) return;
    s.web = null;
    s.holding = false;
    const sp = s.vel.length();
    if (boost && scale === 1 && s.vel.y > 0) s.camHang = CAM.hangT;
    if (boost && sp > 10) {
      // release boost depends on timing: full when letting go on the way up (flight
      // angle 20°..55°), nothing when still falling — like a real swing release
      const up = s.vel.y / sp;
      const kk = releaseBoost(up, sp) * scale;
      if (kk > 0) {
        _d.copy(s.vel).setY(0);
        if (_d.lengthSq() > 1) s.vel.addScaledVector(_d.normalize(), 3 * kk);
        s.vel.y += 4 * kk;
      }
      s.releases++;
      if (kk > 0.9 && sp > 22) banner("Tam zamanında!");
      // a trick on a well-timed, strong upward release: somersault / corkscrew, alternating
      // (never over a manual trick)
      if (kk > 0.6 && s.vel.y > 9 && s.releases % 2 === 1 && s.flipT < 0) {
        startFlip((s.releases >> 1) % 2 === 1 ? Trick.Corkscrew : Trick.Somersault, false);
      }
    }
    // strand puff at the hand
    const g = gfx.current;
    if (g) particles.current?.emit(g.anim.palmWorld[w.hand], _tmp2.set(0, 0.5, 0), { life: 0.3, size: 0.5, color: "#ffffff", grow: 1.5 });
  };

  const chainWeb = (boost: boolean) => {
    const s = st.current;
    if (s.web) s.chainYaw = Math.atan2(-s.web.dx, -s.web.dz);
    s.chainWait = 0;
    releaseWeb(boost, 0.6);
  };

  /* ---------- jumps ---------- */

  /** A tap of the web button on the ground: a plain jump (`t` = seconds already airborne since the press). */
  const jump = (t: number) => {
    const s = st.current;
    s.vel.set(s.tapVx + _wish.x * JUMP_KICK, Math.max(s.vel.y, JUMP_UP - GRAV * t), s.tapVz + _wish.z * JUMP_KICK);
    s.onGround = false;
    s.flipT = -1;
    s.combo = 0;
  };

  /** Release of a charged jump: leap up and forward along the camera, scaled by the charge. */
  const chargedJump = () => {
    const s = st.current;
    const k = chargeK(s.chargeT);
    s.chargeT = -1;
    _fwd.set(-Math.sin(s.camYaw), 0, -Math.cos(s.camYaw));
    const fwd = CHARGE_FWD[0] + (CHARGE_FWD[1] - CHARGE_FWD[0]) * k;
    s.vel.set(_fwd.x * fwd, CHARGE_UP[0] + (CHARGE_UP[1] - CHARGE_UP[0]) * k, _fwd.z * fwd);
    s.onGround = false;
    s.facing = s.camYaw + Math.PI;
    s.shake = Math.min(1, s.shake + 0.15 + 0.3 * k);
    if (k > 0.7) startFlip(Trick.Somersault, false);
    for (let i = 0; i < 10; i++) {
      const a2 = (i / 10) * Math.PI * 2;
      _tmp2.set(Math.cos(a2) * 4, 0.8 + k, Math.sin(a2) * 4);
      dust.current?.emit(_tmp.copy(s.pos).setY(s.pos.y + 0.15), _tmp2, { life: 0.7, size: 1.1, color: "#b9b4ab", grow: 2 });
    }
  };

  /* ---------- walls ---------- */

  const attachWall = (b: Building, nx: number, nz: number) => {
    const s = st.current;
    if (s.web) releaseWeb(false);
    s.zip = null;
    s.wings = false;
    const vIn = -(s.vel.x * nx + s.vel.z * nz);
    const tx = nz;
    const tz = -nx;
    const along = s.vel.x * tx + s.vel.z * tz;
    const speed = s.vel.length();
    const sprint = keys.current.has("ShiftLeft") || keys.current.has("ShiftRight");
    const run = sprint || speed > 11;
    s.wall = { f: { b, nx, nz }, t: 0, run, boost: run ? 1.1 : 0 };
    s.wallVisits++;
    if (run) {
      // momentum turns into a run up the wall
      const upV = THREE.MathUtils.clamp(Math.max(0, s.vel.y) + Math.max(0, vIn) * 0.8 + Math.abs(along) * 0.25, 9, 24);
      s.vel.set(tx * along * 0.5, upV, tz * along * 0.5);
    } else {
      s.vel.set(tx * along * 0.3, THREE.MathUtils.clamp(s.vel.y * 0.3, -3, 3), tz * along * 0.3);
    }
    s.wallDir.set(0, 1, 0);
    s.onGround = false;
    s.flipT = -1;
    bankStyle();
    s.fallSpeed = 0;
    if (vIn > 9) {
      s.shake = Math.min(1, s.shake + vIn / 40);
      _tmp.set(s.pos.x - nx * WALL_R, s.pos.y + COM_H, s.pos.z - nz * WALL_R);
      for (let i = 0; i < 8; i++) {
        _tmp2.set(nx * 2 + (Math.random() - 0.5) * 3, (Math.random() - 0.5) * 3, nz * 2 + (Math.random() - 0.5) * 3);
        dust.current?.emit(_tmp, _tmp2, { life: 0.6, size: 0.9, color: "#cfcac2", grow: 1.8 });
      }
    }
  };

  /** Climb over the top edge of the current wall onto the roof. */
  const vault = (f: Face, run: boolean) => {
    const s = st.current;
    const plane = facePlane(f);
    _old.copy(s.pos);
    s.pos.y = f.b.h;
    const inset = 0.8;
    if (f.nx !== 0) s.pos.x = plane - f.nx * inset;
    else s.pos.z = plane - f.nz * inset;
    // along the face: keep inside the roof
    const c = faceCenterU(f);
    const half = faceHalf(f) - 0.4;
    if (f.nx !== 0) s.pos.z = THREE.MathUtils.clamp(s.pos.z, c - half, c + half);
    else s.pos.x = THREE.MathUtils.clamp(s.pos.x, c - half, c + half);
    s.prevPos.add(_tmp.copy(s.pos).sub(_old));
    s.visOff.add(_old).sub(s.pos);
    s.vel.set(-f.nx * (run ? 7 : 4), run ? 7.5 : 4.5, -f.nz * (run ? 7 : 4));
    s.wall = null;
    s.wallCool = 0.3;
    s.onGround = false;
    if (run) startFlip(Trick.Somersault, false);
    s.facing = Math.atan2(-f.nx, -f.nz);
  };

  const wallJump = () => {
    const s = st.current;
    const w = s.wall;
    if (!w) return;
    const { nx, nz } = w.f;
    const runUp = w.run && s.vel.y > 6;
    // steer the leap a little with the stick (tangential part only)
    const tx = nz;
    const tz = -nx;
    const side = s.inX * s.wallSide;
    s.vel.set(
      nx * (runUp ? 7 : 10) + tx * side * 5,
      runUp ? Math.max(s.vel.y * 0.8, 13) : 11,
      nz * (runUp ? 7 : 10) + tz * side * 5
    );
    s.wall = null;
    s.wallCool = 0.4;
    s.webLock = true;
    startFlip(Trick.Somersault, false);
    s.facing = Math.atan2(nx, nz);
  };

  /* ---------- zip (point launch) ---------- */

  const startZip = () => {
    const s = st.current;
    if (s.zipCool > 0) return;
    _origin.copy(s.pos).setY(s.pos.y + COM_H);
    // look direction, lifted a touch: players aim at the edge they want
    const cd = s.camDir;
    const baseYaw = Math.atan2(-cd.x, -cd.z);
    const basePitch = Math.asin(THREE.MathUtils.clamp(cd.y, -1, 1)) + 0.1;
    let bestScore = -Infinity;
    let best: ZipState | null = null;
    for (let pi = 0; pi < 4; pi++) {
      const p = basePitch + pi * 0.09;
      for (let yi = -3; yi <= 3; yi++) {
        const yv = baseYaw + yi * 0.08;
        _d.set(-Math.sin(yv) * Math.cos(p), Math.sin(p), -Math.cos(yv) * Math.cos(p));
        const hit = raycastBuildings(_origin, _d, ZIP_RANGE, city.buildings);
        if (!hit || hit.dist < 6) continue;
        const b = hit.building;
        const n = hitNormal(b, hit.point);
        let perch = false;
        const target = new THREE.Vector3();
        const anchor = new THREE.Vector3();
        let face: Face | null = null;
        if (n.y > 0.5) {
          // roof: land on it
          perch = true;
          target.set(hit.point.x, b.h, hit.point.z);
          anchor.copy(target);
        } else {
          face = { b, nx: n.x, nz: n.z };
          if (b.h - hit.point.y < 16) {
            // close to the top edge: perch on it
            perch = true;
            anchor.set(hit.point.x, b.h - 0.1, hit.point.z);
            target.set(hit.point.x + n.x * 0.6, b.h + 0.5, hit.point.z + n.z * 0.6);
          } else {
            anchor.set(hit.point.x, hit.point.y, hit.point.z);
            target.set(hit.point.x + n.x * WALL_R, hit.point.y - COM_H, hit.point.z + n.z * WALL_R);
          }
        }
        const score = (perch ? 12 : 0) - Math.abs(yi) * 2 - pi * 1.5 - hit.dist * 0.04;
        if (score > bestScore) {
          bestScore = score;
          best = { target, anchor, perch, face, t: 0, travel: hit.dist / WEB_SPEED, hand: 1 };
        }
      }
    }
    if (s.web) releaseWeb(false);
    s.wings = false;
    if (best) {
      _right.set(-Math.cos(s.facing), 0, Math.sin(s.facing));
      _d.copy(best.anchor).sub(_origin);
      best.hand = _d.dot(_right) > 0 ? 1 : 0;
      s.lastHand = best.hand;
      s.zip = best;
      s.wall = null;
      s.onGround = false;
      s.flipT = -1;
      bankStyle();
      s.zipCool = 0.35;
      const g = gfx.current;
      const n = best.face ? { x: best.face.nx, y: 0, z: best.face.nz } : { x: 0, y: 1, z: 0 };
      g?.splats.add(best.anchor, n.x, n.y, n.z, 1.0);
    } else if (!s.onGround && !s.wall) {
      // nothing to grab: a short web-zip dash through the air
      _d.set(cd.x, 0, cd.z);
      if (_d.lengthSq() < 1e-4) _d.set(-Math.sin(s.camYaw), 0, -Math.cos(s.camYaw));
      _d.normalize();
      s.vel.addScaledVector(_d, 14);
      s.vel.y = Math.max(s.vel.y, 0) + 4;
      s.zipCool = 0.8;
      s.flipT = -1;
      bankStyle();
      const g = gfx.current;
      if (g) particles.current?.emit(g.anim.palmWorld[s.lastHand], _tmp2.set(0, 0, 0), { life: 0.35, size: 0.9, color: "#ffffff", grow: 2 });
    }
  };

  const reset = () => {
    const s = st.current;
    s.pos.set(spawn.x, 0, spawn.z);
    s.prevPos.copy(s.pos);
    s.renderPos.copy(s.pos);
    s.vel.set(0, 0, 0);
    s.web = null;
    s.holding = false;
    s.chainYaw = null;
    s.wall = null;
    s.zip = null;
    s.wings = false;
    s.sling.active = false;
    s.sling.flight = 0;
    s.sling.held = keys.current.has("KeyC");
    s.combo = 0;
    s.flipT = -1;
    s.tapT = -1;
    s.chargeT = -1;
    s.style = 0;
    s.styleChain = 0;
    s.visOff.set(0, 0, 0);
    s.camYaw = spawn.yaw;
    s.camSwing = 0;
    s.facing = Math.PI;
    s.camInit = false;
    if (lockedRef.current) s.yawOffset = s.camYaw - yaw.current;
  };

  const banner = (text: string) => {
    const s = st.current;
    s.bannerId++;
    s.bannerText = text;
    s.bannerT = 1.2;
  };

  /* ---------- air tricks / style ---------- */

  /** Start a flip; manual ones (T / Numara) score style, automatic ones don't. */
  const startFlip = (trick: Trick, manual: boolean) => {
    const s = st.current;
    s.flipT = 0;
    s.trick = trick;
    s.trickManual = manual;
    s.flipDur = manual ? STYLE.duration : 0.8;
  };

  /** Manual trick: only in free fall, one at a time; the stick / WASD picks the kind. */
  const startTrick = () => {
    const s = st.current;
    if (s.onGround || s.wall || s.web || s.zip || s.flipT >= 0) return;
    const ax = Math.abs(s.inX);
    const ay = Math.abs(s.inY);
    let trick: Trick = Trick.Somersault;
    if (ay >= ax && ay > STYLE.pick) trick = s.inY > 0 ? Trick.FrontFlip : Trick.BackFlip;
    else if (ax > STYLE.pick) trick = s.inX > 0 ? Trick.CorkscrewR : Trick.Corkscrew;
    startFlip(trick, true);
  };

  /** A manual trick finished in the air: style points, more for each link of the chain. */
  const trickDone = () => {
    const s = st.current;
    s.styleChain++;
    const mult = chainMult(s.styleChain);
    const pts = Math.round(STYLE.points[s.trick] * mult);
    s.style += pts;
    banner(s.styleChain > 1 ? `+${pts} stil · ×${mult}` : `+${pts} stil`);
  };

  /** Unbanked style goes into the score (clean landing, web, zip, wall). */
  const bankStyle = () => {
    const s = st.current;
    if (s.style > 0) {
      s.score += s.style;
      banner(`Stil +${s.style}!`);
    }
    s.style = 0;
    s.styleChain = 0;
  };

  function collectRings() {
    const s = st.current;
    const rings = ringsRef.current;
    for (let i = 0; i < rings.length; i++) {
      const r = rings[i];
      if (r.collected) continue;
      const dx = s.pos.x - r.x;
      const dy = s.pos.y + COM_H - r.y;
      const dz = s.pos.z - r.z;
      if (dx * dx + dy * dy + dz * dz < 5.4 * 5.4) {
        r.collected = true;
        s.ringsGot++;
        s.combo = s.onGround ? 1 : s.combo + 1;
        const pts = 100 * s.combo;
        s.score += pts;
        banner(s.combo > 1 ? `+${pts} · ×${s.combo} kombo` : `+${pts}`);
        for (let p = 0; p < 18; p++) {
          _tmp2.set((Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14);
          particles.current?.emit(_tmp.set(r.x, r.y, r.z), _tmp2, { life: 0.7, size: 1.1, color: "#7dd3fc", grow: 1 });
        }
      }
    }
  }

  /** One physics substep on a wall: crawl / wall-run, corners, top edge, bottom. */
  function stepWall(h: number, sprint: boolean) {
    const s = st.current;
    const w = s.wall!;
    let f = w.f;
    w.t += h;
    w.boost -= h;
    const tx = f.nz;
    const tz = -f.nx;
    // stick → wall, screen-relative: up is up, left/right as the camera sees
    // the wall (stable while the camera swings round after a corner)
    const cr = _right.x * tx + _right.z * tz;
    if (Math.abs(cr) > 0.3) s.wallSide = Math.sign(cr);
    const il = Math.hypot(s.inX, s.inY);
    const upIn = il > 1 ? s.inY / il : s.inY;
    const side = (il > 1 ? s.inX / il : s.inX) * s.wallSide;
    const mag = Math.min(1, Math.hypot(upIn, side));
    w.run = mag > 0.2 && (sprint || w.boost > 0);
    const speed = w.run ? WALL_RUN : CRAWL * mag;
    _d.set(tx * side, upIn, tz * side);
    if (_d.lengthSq() > 1e-4) _d.normalize();
    _d.multiplyScalar(speed);
    const a = 1 - Math.exp(-(w.run ? 4 : 10) * h);
    s.vel.x += (_d.x - s.vel.x) * a;
    s.vel.y += (_d.y - s.vel.y) * a;
    s.vel.z += (_d.z - s.vel.z) * a;
    const vn = s.vel.x * f.nx + s.vel.z * f.nz;
    s.vel.x -= f.nx * vn;
    s.vel.z -= f.nz * vn;
    s.pos.addScaledVector(s.vel, h);
    // stay on the plane
    let plane = facePlane(f);
    if (f.nx !== 0) s.pos.x = plane + f.nx * WALL_R;
    else s.pos.z = plane + f.nz * WALL_R;

    // side edges: step onto a coplanar neighbour or wrap round the corner
    const c = faceCenterU(f);
    const half = faceHalf(f);
    const u = f.nx !== 0 ? s.pos.z : s.pos.x;
    const du = u - c;
    if (Math.abs(du) > half - 0.2) {
      const sg = Math.sign(du);
      const uBeyond = c + sg * (half + 1.4);
      const px = f.nx !== 0 ? plane - f.nx * 0.3 : uBeyond;
      const pz = f.nx !== 0 ? uBeyond : plane - f.nz * 0.3;
      const nb = volumeAt(px, s.pos.y + COM_H, pz, city.buildings);
      const movingOut = (f.nx !== 0 ? s.vel.z : s.vel.x) * sg > 0.3;
      if (nb && nb !== f.b && movingOut) {
        // neighbour flush with this wall: carry on over the gap
        f = { b: nb, nx: f.nx, nz: f.nz };
        w.f = f;
        _old.copy(s.pos);
        plane = facePlane(f);
        const u2 = c + sg * (half + 1.4);
        if (f.nx !== 0) {
          s.pos.x = plane + f.nx * WALL_R;
          s.pos.z = u2;
        } else {
          s.pos.z = plane + f.nz * WALL_R;
          s.pos.x = u2;
        }
        s.prevPos.add(_tmp.copy(s.pos).sub(_old));
        s.visOff.add(_old).sub(s.pos);
      } else if (movingOut) {
        // wrap around the outside corner onto the side face
        const nnx = tx * sg;
        const nnz = tz * sg;
        const nf: Face = { b: f.b, nx: nnx, nz: nnz };
        _old.copy(s.pos);
        const np = facePlane(nf);
        // just round the corner, on the new face
        if (nnx !== 0) {
          s.pos.x = np + nnx * WALL_R;
          s.pos.z = plane - f.nz * 0.35;
        } else {
          s.pos.z = np + nnz * WALL_R;
          s.pos.x = plane - f.nx * 0.35;
        }
        // tangential speed carries on along the new face (away from the corner)
        const sp = Math.abs(f.nx !== 0 ? s.vel.z : s.vel.x);
        s.vel.x = -f.nx * sp;
        s.vel.z = -f.nz * sp;
        w.f = nf;
        f = nf;
        s.prevPos.add(_tmp.copy(s.pos).sub(_old));
        s.visOff.add(_old).sub(s.pos);
      } else {
        const lim = half - 0.2;
        if (f.nx !== 0) s.pos.z = c + THREE.MathUtils.clamp(du, -lim, lim);
        else s.pos.x = c + THREE.MathUtils.clamp(du, -lim, lim);
      }
    }

    // climbing direction for the crawl pose
    if (s.vel.lengthSq() > 0.4) _tmp.copy(s.vel).normalize();
    else _tmp.copy(s.wallDir);
    s.wallDir.lerp(_tmp, 1 - Math.exp(-6 * h)).normalize();

    // top edge: vault onto the roof
    if (s.pos.y + COM_H * 0.95 >= f.b.h && s.vel.y > 0.3) {
      vault(f, w.run);
      return;
    }
    if (s.pos.y + COM_H * 1.2 > f.b.h) s.pos.y = Math.min(s.pos.y, f.b.h - COM_H * 0.95);
    // bottom: street or a podium roof (an upper tier's face ends at its own base)
    const gy = Math.max(f.b.y0, groundHeightAt(s.pos.x, s.pos.z, s.pos.y + 0.3, city.buildings));
    if (s.pos.y <= gy + 0.01) {
      s.pos.y = gy;
      if (s.vel.y <= 0.05 && upIn < 0.25) {
        s.wall = null;
        s.onGround = true;
        s.vel.set(0, 0, 0);
        s.facing = Math.atan2(f.nx, f.nz);
        s.wallCool = 0.35;
      } else if (s.vel.y < 0) s.vel.y = 0;
    }
    s.fallSpeed = 0;
    s.airTime = 0;
    clampToPlayArea(s.pos, city, 0.5);
  }

  /** One physics substep of a zip towards its target. */
  function stepZip(h: number) {
    const s = st.current;
    const z = s.zip!;
    z.t += h;
    if (z.t < z.travel) {
      // strand still flying: coast
      if (!s.onGround) s.vel.y -= GRAV * 0.5 * h;
      s.pos.addScaledVector(s.vel, h);
      return;
    }
    _d.copy(z.target).sub(s.pos);
    const dist = _d.length();
    _d.divideScalar(dist || 1);
    const want = Math.min(52, 16 + dist * 2.6);
    const a = 1 - Math.exp(-9 * h);
    s.vel.x += (_d.x * want - s.vel.x) * a;
    s.vel.y += (_d.y * want - s.vel.y) * a;
    s.vel.z += (_d.z * want - s.vel.z) * a;
    const stepLen = s.vel.length() * h;
    if (dist <= Math.max(0.6, stepLen * 1.5) || z.t > 3.5) {
      arriveZip(z);
      return;
    }
    s.pos.addScaledVector(s.vel, h);
  }

  function arriveZip(z: ZipState) {
    const s = st.current;
    s.zip = null;
    s.webLock = true;
    if (z.perch) {
      _old.copy(s.pos);
      s.pos.copy(z.target);
      if (z.face) {
        // over the edge onto the roof
        s.pos.y = z.face.b.h;
        s.pos.x -= z.face.nx * 1.2;
        s.pos.z -= z.face.nz * 1.2;
      }
      s.prevPos.add(_tmp.copy(s.pos).sub(_old));
      s.visOff.add(_old).sub(s.pos);
      const held = keys.current.has("KeyQ") || rightDown.current;
      _d.set(s.vel.x, 0, s.vel.z);
      if (_d.lengthSq() < 1) _d.set(-Math.sin(s.camYaw), 0, -Math.cos(s.camYaw));
      _d.normalize();
      if (held) {
        // point launch: spring off the perch
        s.vel.set(_d.x * 17, 16, _d.z * 17);
        s.onGround = false;
        startFlip(Trick.Somersault, false);
        banner("Fırla!");
        s.shake = Math.min(1, s.shake + 0.25);
      } else {
        s.vel.set(_d.x * 2, 0, _d.z * 2);
        s.fallSpeed = 16; // perch crouch
        s.facing = Math.atan2(_d.x, _d.z);
      }
    } else if (z.face) {
      attachWall(z.face.b, z.face.nx, z.face.nz);
      s.vel.set(0, 0, 0);
    }
    s.wallCool = 0.1;
  }

  /**
   * One physics substep on the web wings. The wings carry the weight: gravity
   * (already applied) is given back and the vertical speed settles on a sink
   * rate instead. Pitching down steepens the sink and turns height into speed;
   * pitching up climbs while spending speed (a stall folds the wings, see step).
   */
  function stepGlide(h: number, hv: number, carve: boolean) {
    const s = st.current;
    const lift = THREE.MathUtils.clamp((hv - 6) / 10, 0, 1);
    s.vel.y += GRAV * lift * h;
    const pitch = THREE.MathUtils.clamp(s.inY, -1, 1);
    let vyT = -WING.sink - Math.max(0, WING.slowRef - hv) * WING.slowSink;
    _d.copy(s.vel).setY(0);
    if (hv > 1e-3) _d.divideScalar(hv);
    if (pitch < 0) {
      vyT += pitch * WING.diveSink;
      if (hv < WING.maxSpeed) s.vel.addScaledVector(_d, -pitch * WING.diveAcc * h);
    } else if (pitch > 0) {
      const margin = THREE.MathUtils.clamp((hv - WING.stall) / 10, 0, 1);
      vyT += pitch * WING.climb * margin;
      s.vel.addScaledVector(_d, -pitch * WING.climbDecel * h);
    }
    s.vel.y += (vyT - s.vel.y) * (1 - Math.exp(-WING.liftRate * lift * h));
    // bank: A/D turn the path (touch: the stick already does, see `carve` in step)
    const steer = carve ? touchTurn(s.inX) : s.inX;
    if (!carve && steer !== 0) {
      const a = -steer * WING.turnRate * h;
      const c = Math.cos(a);
      const sn = Math.sin(a);
      const vx = s.vel.x;
      s.vel.x = vx * c + s.vel.z * sn;
      s.vel.z = -vx * sn + s.vel.z * c;
    }
    s.wingSteer = steer;
  }

  function stepSling(h: number, k: Set<string>) {
    const s = st.current;
    const sl = s.sling;
    const held = k.has("KeyC");
    const pressed = held && !sl.held;
    sl.held = held;
    sl.flight = Math.max(0, sl.flight - h);
    if (s.onGround || s.wall || s.web || s.zip) sl.flight = 0;
    const web = k.has("Space") || k.has("KeyE") || mouseDown.current;
    const valid = s.onGround && !s.wall && !s.web && !s.zip;
    if (pressed && valid && !web) {
      _origin.copy(s.pos).setY(s.pos.y + COM_H);
      if (findSlingAnchors(_origin, s.camYaw, solids.webFaces, solids.list, sl.left, sl.right)) {
        sl.active = true;
        sl.t = 0;
        sl.inputX = s.inX;
        sl.inputY = s.inY;
        s.vel.set(0, 0, 0);
        s.flipT = -1;
        s.fallSpeed = 0;
      } else banner("Sapan için iki yanda yakın bina gerek");
    }
    if (!sl.active) return false;
    // A walk already held when charging starts is allowed; a fresh direction cancels.
    const hardMove = virtualStick.active
      ? Math.hypot(s.inX, s.inY) > SLING.cancelStick
      : (s.inX !== 0 && s.inX !== sl.inputX) || (s.inY !== 0 && s.inY !== sl.inputY);
    if (s.inX === 0) sl.inputX = 0;
    if (s.inY === 0) sl.inputY = 0;
    if (!valid || web || hardMove || k.has("ShiftLeft") || k.has("ShiftRight")) {
      sl.active = false;
      return false;
    }
    s.facing = Math.atan2(-Math.sin(s.camYaw), -Math.cos(s.camYaw));
    if (!held) {
      sl.active = false;
      if (sl.t + 1e-8 < SLING.minCharge) return false;
      const charge = THREE.MathUtils.clamp((sl.t - SLING.minCharge) / (SLING.maxCharge - SLING.minCharge), 0, 1);
      const speed = THREE.MathUtils.lerp(SLING.minSpeed, SLING.maxSpeed, charge);
      const horizontal = speed * Math.cos(SLING.pitch);
      s.vel.set(-Math.sin(s.camYaw) * horizontal, speed * Math.sin(SLING.pitch), -Math.cos(s.camYaw) * horizontal);
      s.onGround = false;
      s.airTime = 0;
      sl.flight = SLING.layoutTime;
      s.shake = Math.min(1, s.shake + 0.25);
      banner("Sapan!");
    } else {
      sl.t = Math.min(SLING.maxCharge, sl.t + h);
    }
    return true;
  }

  function step(h: number, k: Set<string>) {
    const s = st.current;
    _fwd.set(-Math.sin(s.camYaw), 0, -Math.cos(s.camYaw));
    _right.copy(_fwd).cross(_up);
    if (virtualStick.active) {
      s.inX = virtualStick.x;
      s.inY = virtualStick.y;
    } else {
      s.inX = (k.has("KeyD") || k.has("ArrowRight") ? 1 : 0) - (k.has("KeyA") || k.has("ArrowLeft") ? 1 : 0);
      s.inY = (k.has("KeyW") || k.has("ArrowUp") ? 1 : 0) - (k.has("KeyS") || k.has("ArrowDown") ? 1 : 0);
    }
    if (stepSling(h, k)) return;
    // touch, airborne: stick sideways turns (view + path together, see the camera
    // yaw in useFrame) instead of pushing sideways, which read as sliding off
    const carve = touch && virtualStick.active && !s.onGround && !s.wall && !s.zip;
    _wish.set(0, 0, 0).addScaledVector(_fwd, s.inY).addScaledVector(_right, carve ? 0 : s.inX);
    const wl = _wish.length();
    s.wishMag = Math.min(1, Math.hypot(s.inX, s.inY));
    if (wl > 1) _wish.divideScalar(wl);
    if (carve) {
      const turn = -touchTurn(s.inX); // + = left
      if (s.web && s.holding) {
        // swinging: a sideways pull bends the path (the rope stays where it stuck;
        // the rope constraint takes out whatever pulls along it)
        const hv = Math.hypot(s.vel.x, s.vel.z) || 1;
        const pull = Math.min(TOUCH.swingPullMax, Math.abs(turn) * TOUCH.turnRate * hv) * Math.sign(turn) * h;
        const lx = s.vel.z / hv; // left of travel
        const lz = -s.vel.x / hv;
        s.vel.x += lx * pull;
        s.vel.z += lz * pull;
      } else {
        // free flight: turn the path
        const a = turn * TOUCH.turnRate * h;
        const c = Math.cos(a);
        const sn = Math.sin(a);
        const vx = s.vel.x;
        s.vel.x = vx * c + s.vel.z * sn;
        s.vel.z = -vx * sn + s.vel.z * c;
      }
    }
    const sprint = k.has("ShiftLeft") || k.has("ShiftRight");
    s.wallCool -= h;
    s.zipCool -= h;
    if (s.tapT >= 0 && (s.tapT += h) > TAP_WINDOW) s.tapT = -1;
    if (s.chargeT >= 0) {
      if (s.onGround && !s.wall && !s.zip) s.chargeT = Math.min(CHARGE_FULL, s.chargeT + h);
      else s.chargeT = -1;
    }

    if (s.wall) {
      stepWall(h, sprint);
      collectRings();
      return;
    }

    const w = s.web;
    if (s.zip) {
      stepZip(h);
      if (!s.zip && (s.wall || s.onGround)) {
        collectRings();
        return;
      }
    } else {
      const gy = groundHeightAt(s.pos.x, s.pos.z, s.pos.y, solids.near(s.pos.x, s.pos.z));
      const grounded = !s.web && s.pos.y <= gy + 0.03 && s.vel.y <= 0.5;
      if (grounded) {
        // charging a jump: plant the feet
        const target = _tmp.copy(_wish).multiplyScalar(s.chargeT >= 0 ? 0 : sprint ? SPRINT : RUN);
        const a = 1 - Math.exp(-14 * h);
        s.vel.x += (target.x - s.vel.x) * a;
        s.vel.z += (target.z - s.vel.z) * a;
        s.vel.y = 0;
        if (!s.onGround) {
          // touchdown
          const impact = s.fallSpeed;
          if (impact > 13) {
            // fast forward landings roll out (keep momentum), slow ones plant
            const keep = Math.hypot(s.vel.x, s.vel.z) > 12 ? 0.7 : 0.35;
            s.vel.x *= keep;
            s.vel.z *= keep;
            if (impact > 20) s.shake = Math.min(1, s.shake + (impact - 16) / 30);
            for (let i = 0; i < 16; i++) {
              const a2 = (i / 16) * Math.PI * 2;
              _tmp2.set(Math.cos(a2) * 5, 0.6 + Math.random(), Math.sin(a2) * 5);
              dust.current?.emit(_tmp.copy(s.pos).setY(s.pos.y + 0.15), _tmp2, {
                life: 0.9,
                size: 1.3,
                color: "#b9b4ab",
                grow: 2.2,
              });
            }
          }
          s.combo = 0;
          if (s.flipT >= 0 && s.trickManual) {
            // down before the trick finished: the unbanked style is gone
            s.style = 0;
            s.styleChain = 0;
            banner("Düştün!");
          } else bankStyle();
          s.flipT = -1;
          s.trickManual = false;
        }
        s.onGround = true;
        s.airTime = 0;
        s.wings = false;
        s.pos.addScaledVector(s.vel, h);
      } else {
        s.onGround = false;
        s.airTime += h;
        s.vel.y -= GRAV * h;
        if (s.pos.y > 170) s.vel.y -= (s.pos.y - 170) * 2 * h; // soft ceiling
        // quadratic air drag
        const sp = s.vel.length();
        s.vel.multiplyScalar(1 - Math.min(0.5, (s.wings ? WING.drag : 0.0016) * sp * h));

        if (w && s.holding) {
          w.t += h;
          _com.copy(s.pos).setY(s.pos.y + COM_H);
          _d.copy(_com).sub(w.anchor);
          const dl = _d.length();
          _n.copy(_d).divideScalar(dl || 1); // radial (anchor → hero)
          const arrived = w.t >= w.arrive;
          const catchK = THREE.MathUtils.smoothstep(w.t - w.arrive, 0, CATCH_TIME);
          if (arrived) {
            // speed comes from the pendulum (gravity). Pushing forward (W / stick) pumps
            // the swing like a real one: a tangential push, strongest at the bottom of
            // the arc, fading out towards the cruise speed
            const push = Math.max(0, s.inY);
            if (push > 0 && sp < SWING_CRUISE) {
              _tmp.copy(s.vel).addScaledVector(_n, -s.vel.dot(_n));
              const tl = _tmp.length();
              const bottom = Math.max(0, (-_n.y - 0.55) / 0.45);
              if (tl > 0.5 && bottom > 0) s.vel.addScaledVector(_tmp.divideScalar(tl), PUMP * push * bottom * catchK * (1 - sp / SWING_CRUISE) * h);
            }
            // sideways steering (A/D), projected on the tangent plane
            if (!carve && s.inX !== 0) {
              _tmp2.copy(_right).multiplyScalar(s.inX * 7);
              _tmp2.addScaledVector(_n, -_tmp2.dot(_n));
              s.vel.addScaledVector(_tmp2, h);
            }
            // Ease into the cruise limit, without clipping the peak of a dive-catch.
            const swingDrag = Math.max(0, sp - SWING_DRAG_START) * 0.06 + Math.max(0, sp - SWING_CRUISE) * 0.19;
            s.vel.multiplyScalar(1 - Math.min(0.5, swingDrag * catchK * h));
            // reel the rope in towards the safe length (lifts you off the street)
            if (w.len > w.maxLen) w.len = Math.max(w.maxLen, w.len - (REEL + Math.min(8, (w.len - w.maxLen) * 1.5)) * h);
          } else {
            // strand still flying: the rope length follows (no pull yet)
            w.len = Math.max(dl, 1);
          }
          s.pos.addScaledVector(s.vel, h);
          // Pull progressively back to the rope's length instead of snapping to it.
          _com.copy(s.pos).setY(s.pos.y + COM_H);
          _d.copy(_com).sub(w.anchor);
          const L = _d.length();
          if (arrived && L > w.len) {
            _d.divideScalar(L);
            const stretch = L - w.len;
            s.pos.addScaledVector(_d, -stretch * (1 - Math.exp(-(8 + 42 * catchK) * h)));
            // Bend outward velocity into the arc without adding or removing speed.
            const vr = s.vel.dot(_d);
            if (vr > 0) {
              const speed = s.vel.length();
              s.vel.addScaledVector(_d, -vr);
              if (s.vel.lengthSq() < 0.01) {
                s.vel.set(w.dx, 0, w.dz).addScaledVector(_d, -w.dx * _d.x - w.dz * _d.z);
                if (s.vel.lengthSq() < 0.01) s.vel.set(-w.dz, 0, w.dx).addScaledVector(_d, w.dz * _d.x - w.dx * _d.z);
              }
              const tangent = s.vel.length();
              const turn = 1 - Math.exp(-(7 + 35 * catchK) * h);
              const radial = vr * (1 - turn);
              s.vel.multiplyScalar(Math.sqrt(Math.max(0, speed * speed - radial * radial)) / tangent).addScaledVector(_d, radial);
            }
            // swing assist: the rope pulls sideways towards the anchor's plane, which
            // would curve the path into the facade — damp that drift (steering still wins)
            const lat = -s.vel.x * w.dz + s.vel.z * w.dx;
            const damp = lat * (1 - Math.exp(-6 * catchK * h));
            s.vel.x += damp * w.dz;
            s.vel.z -= damp * w.dx;
          }
          // swung above the anchor → auto release (keeps the flow going)
          if (_com.y > w.anchor.y - 1.5 && w.t > 0.4) chainWeb(true);
          else if (arrived && w.t > w.arrive + 0.3) {
            // hanging still (touched down, or wedged against a facade): the swing is over,
            // a fresh press starts the next one
            w.still = sp < 1.5 ? w.still + h : 0;
            if ((s.pos.y <= gy + 0.05 && s.vel.y <= 0.5) || w.still > 0.4) {
              releaseWeb(false);
              s.webLock = true;
            } else {
              // front of the arc, past the anchor: holding on would only swing you back.
              // Let go on the way up once the rope leans far enough forward (a smaller boost than
              // a timed release), or when the forward speed is gone
              const fwdV = s.vel.x * w.dx + s.vel.z * w.dz;
              const past = (s.pos.x - w.anchor.x) * w.dx + (s.pos.z - w.anchor.z) * w.dz;
              if (past > 0 && ((s.vel.y > 0 && past > L * CHAIN_ANGLE) || fwdV < 0.5)) chainWeb(fwdV > 4);
            }
          }
        } else {
          // web wings: held F in free flight with enough speed. Shift folds them into a
          // dive; a stall (too slow) folds them until the next press
          const wantWings = k.has("KeyF") && !sprint;
          const hv = Math.hypot(s.vel.x, s.vel.z);
          if (!k.has("KeyF")) s.wingLock = false;
          if (s.wings && (!wantWings || hv < WING.stall)) {
            s.wings = false;
            if (hv < WING.stall) s.wingLock = true;
          } else if (!s.wings && wantWings && !s.wingLock && hv >= WING.open) {
            s.wings = true;
            s.flipT = -1;
          }
          if (s.wings) stepGlide(h, hv, carve);
          else {
            // air control
            s.vel.addScaledVector(_wish, AIR_CONTROL * h);
            if (sprint) {
              // dive: trade height for speed
              s.vel.y -= 20 * h;
              _d.copy(s.vel).setY(0);
              if (_d.lengthSq() > 1) s.vel.addScaledVector(_d.normalize(), 7 * h);
            }
          }
          s.pos.addScaledVector(s.vel, h);
        }
        s.fallSpeed = Math.max(0, -s.vel.y);
      }
    }
    if (s.vel.length() > MAX_SPEED) s.vel.setLength(MAX_SPEED);

    // walls (volumes spanning the hero's height): climb or bump
    const col = aabbCollide(s.pos.x, s.pos.z, SWING_COLLISION_RADIUS, solids.near(s.pos.x, s.pos.z), s.pos.y + 0.05);
    if (col && solids.props.has(col.building) && col.building.h - s.pos.y < 1.7 && !s.web && s.vel.y <= 0.5) {
      // knee-high rooftop unit: hop up onto it
      _old.copy(s.pos);
      s.pos.y = col.building.h;
      s.prevPos.y += s.pos.y - _old.y;
      s.visOff.y -= s.pos.y - _old.y;
    } else if (col && solids.props.has(col.building)) {
      s.pos.x += col.x;
      s.pos.z += col.z;
      if (col.x !== 0) s.vel.x *= -0.05;
      if (col.z !== 0) s.vel.z *= -0.05;
    } else if (col) {
      const b = col.building;
      const cl = Math.hypot(col.x, col.z) || 1;
      const nx = Math.round(col.x / cl);
      const nz = Math.round(col.z / cl);
      const into = -(_wish.x * nx + _wish.z * nz);
      const vIn = -(s.vel.x * nx + s.vel.z * nz);
      s.pos.x += col.x;
      s.pos.z += col.z;
      const zipNear = s.zip && s.zip.target.distanceTo(s.pos) < 4;
      const tall = b.h - s.pos.y > 2.2;
      const wantClimb = s.onGround ? into > 0.55 : vIn > 2.5 || into > 0.55;
      if (!zipNear && tall && s.wallCool <= 0 && wantClimb) {
        if (s.pos.y + COM_H > b.h - 0.4 && !s.onGround) {
          // caught the ledge: straight over the top
          attachWall(b, nx, nz);
          vault({ b, nx, nz }, s.vel.y > 6);
        } else attachWall(b, nx, nz);
        collectRings();
        return;
      }
      if (col.x !== 0) s.vel.x *= -0.05;
      if (col.z !== 0) s.vel.z *= -0.05;
    }
    // ground / roofs
    const g2 = groundHeightAt(s.pos.x, s.pos.z, s.pos.y, solids.near(s.pos.x, s.pos.z));
    if (s.pos.y < g2) {
      s.pos.y = g2;
      if (s.vel.y < 0) s.vel.y = 0;
      if (s.zip && !s.zip.perch) s.zip = null;
    }
    if (s.pos.y < 0) {
      s.pos.y = 0;
      s.vel.y = Math.max(0, s.vel.y);
    }
    // play-area edge: an invisible wall up to the sky — slide along it with a small bounce
    const wall = clampToPlayArea(s.pos, city, 0.5);
    if (wall) {
      const vn = s.vel.x * wall.nx + s.vel.z * wall.nz;
      if (vn > 0) {
        // slide on foot, small bounce in the air
        const kk = s.onGround ? 1 : 1.3;
        s.vel.x -= wall.nx * vn * kk;
        s.vel.z -= wall.nz * vn * kk;
      }
      // a web anchored across the wall would keep dragging us into it
      if (s.web && s.web.anchor.x * wall.nx + s.web.anchor.z * wall.nz > city.bounds.max - 2) releaseWeb();
      if (s.zip) s.zip = null;
    }
    collectRings();
  }

  useFrame(({ camera }, rawDt) => {
    const s = st.current;
    const cam = camera as THREE.PerspectiveCamera;
    const dt = Math.min(rawDt, 1 / 30) * (s.dbgTime || 1);
    s.time += dt;
    const k = keys.current;
    const now = performance.now();

    // ---- camera yaw: mouse / touch drag when active, otherwise auto-follow ----
    const hvel = Math.hypot(s.vel.x, s.vel.z);
    // touch, airborne: the left stick turns the path (see step); the camera trails
    // it from behind, so the hero never slides sideways across the screen
    const stickTurn =
      touch && started && !s.onGround && !s.wall && !s.zip && virtualStick.active ? touchTurn(virtualStick.x) : 0;
    // (a stick turn takes over from a recent camera drag)
    const touchIdle = touch && (stickTurn !== 0 || now - lastLook.current > 1400);
    const manual = lockedRef.current && !touchIdle;
    const looking = manual && (!touch || now - lastLook.current < 700);
    if (lockedRef.current) {
      if (!s.wasLocked) s.yawOffset = s.camYaw - yaw.current;
      s.camYaw = yaw.current + s.yawOffset;
    }
    if (!manual) {
      let target: number | null = null;
      let rate = 2.2;
      if (s.wall) {
        target = Math.atan2(s.wall.f.nx, s.wall.f.nz);
        rate = 2.6;
      } else if (s.zip) {
        _d.copy(s.zip.target).sub(s.pos);
        target = Math.atan2(-_d.x, -_d.z);
        rate = 3;
      } else if (hvel > 3 && (!s.onGround || touch)) {
        target = Math.atan2(-s.vel.x, -s.vel.z);
        rate = s.onGround ? (touch ? TOUCH.groundFollow : 1.2) : stickTurn !== 0 ? TOUCH.turnFollow : 2.2;
      }
      if (target !== null) {
        let diff = target - s.camYaw;
        diff = Math.atan2(Math.sin(diff), Math.cos(diff));
        const dy = diff * (1 - Math.exp(-rate * dt));
        s.camYaw += dy;
        if (lockedRef.current) s.yawOffset += dy;
      } else if (!lockedRef.current && hvel > 3) {
        // on foot without mouse: A/D turn the view gently
        const turn = (k.has("KeyA") || k.has("ArrowLeft") ? 1 : 0) - (k.has("KeyD") || k.has("ArrowRight") ? 1 : 0);
        s.camYaw += turn * 1.4 * dt;
      }
    }
    s.wasLocked = lockedRef.current;

    // ---- input ----
    const wantWeb = k.has("Space") || k.has("KeyE") || mouseDown.current;
    const rmbPressed = rightDown.current && !s.prevRmb;
    s.prevRmb = rightDown.current;
    if (started) {
      const pressed = wantWeb && !s.prevWant;
      if (!wantWeb) {
        s.webLock = false;
        s.chainYaw = null;
      }
      if (s.sling.active && wantWeb) {
        s.sling.active = false;
        s.webLock = true;
      }
      if (s.wall) {
        if (pressed) wallJump();
      } else if (s.chargeT >= 0) {
        // charging: the release decides — a quick chord is a jump, a held one a leap
        if (!wantWeb) {
          if (s.chargeT >= CHARGE_MIN) chargedJump();
          else {
            s.chargeT = -1;
            jump(0);
          }
        }
      } else {
        if (pressed && s.onGround && !s.webLock && !s.zip) {
          const sprint = k.has("ShiftLeft") || k.has("ShiftRight");
          if (sprint && hvel < CHARGE_MAX_SPEED) s.chargeT = 0;
          else {
            s.tapVx = s.vel.x;
            s.tapVz = s.vel.z;
            attachWeb(looking);
            if (s.web) s.tapT = 0;
            else jump(0); // nothing to web (high roof, open sky): just jump
          }
        } else if (wantWeb && !s.holding && !s.webLock && !s.zip && s.chainYaw === null) attachWeb(looking);
        if (!wantWeb && s.holding) {
          if (s.tapT >= 0) {
            // a tap (still within TAP_WINDOW, so still low): drop the web without a boost and jump instead
            const t = s.tapT;
            releaseWeb(false);
            jump(t);
          } else releaseWeb();
          s.tapT = -1;
        }
        // touch: turning bends the swing until its anchor falls behind; then the next
        // web goes out, on the inside of the turn (findAnchor), not too often
        s.reanchorT -= dt;
        const w = s.web;
        if (touch && w && s.holding && stickTurn !== 0 && w.t > w.arrive + 0.3 && s.reanchorT <= 0) {
          const hv = Math.hypot(s.vel.x, s.vel.z) || 1;
          const ax = w.anchor.x - s.pos.x;
          const az = w.anchor.z - s.pos.z;
          const behind = (ax * s.vel.x + az * s.vel.z) / (hv * (Math.hypot(ax, az) || 1));
          if (behind < TOUCH.reanchorBehind) {
            releaseWeb(false);
            attachWeb(looking);
            s.reanchorT = TOUCH.reanchorCooldown;
          }
        }
      }
      const zipPressed = edge(k, "KeyQ") || rmbPressed;
      if (zipPressed && !s.sling.active) startZip();
      if (edge(k, "KeyT") && !s.sling.active) startTrick();
      if (edge(k, "KeyR")) reset();
      s.prevWant = wantWeb;
    } else {
      s.sling.active = false;
      s.sling.held = k.has("KeyC");
    }
    if (s.bannerT > 0) s.bannerT -= dt;
    // (before the physics: a trick that finishes this frame counts before a landing)
    if (s.flipT >= 0) {
      s.flipT += dt / s.flipDur;
      if (s.flipT >= 1) {
        s.flipT = -1;
        if (s.trickManual) trickDone();
      }
    }

    if (started) {
      s.acc += dt;
      while (s.acc >= SUB) {
        if (wantWeb && s.chainYaw !== null && !s.holding && !s.webLock && !s.wall && !s.zip && s.chargeT < 0) {
          s.chainWait += SUB;
          attachWeb(looking);
        }
        s.prevPos.copy(s.pos);
        step(SUB, k);
        s.acc -= SUB;
      }
    }
    // render state interpolated between the last two physics states (no judder at 120/144 Hz)
    s.renderPos.lerpVectors(s.prevPos, s.pos, started ? s.acc / SUB : 1);
    s.visOff.multiplyScalar(Math.exp(-11 * dt));
    s.wingT += ((s.wings ? 1 : 0) - s.wingT) * (1 - Math.exp(-(s.wings ? 9 : 14) * dt));
    s.wingBank += ((s.wings ? s.wingSteer * WING.bank : 0) - s.wingBank) * (1 - Math.exp(-5 * dt));

    // ---- centre of mass offset (walls push the body off the plane) ----
    const wl = s.wall;
    if (wl) {
      const out = wl.run ? 0.5 : -0.05;
      _off.set(wl.f.nx * out, COM_H, wl.f.nz * out);
    } else if (s.sling.active) {
      const crouch = Math.min(1, s.sling.t / 0.3);
      _off.set(Math.sin(s.camYaw) * 0.3 * crouch, COM_H - 0.22 * crouch, Math.cos(s.camYaw) * 0.3 * crouch);
    } else _off.set(0, COM_H, 0);
    s.comOff.lerp(_off, 1 - Math.exp(-12 * dt));
    const rp = _rp.copy(s.renderPos).add(s.visOff);

    // ---- hero pose ----
    const g = gfx.current;
    const hv = Math.hypot(s.vel.x, s.vel.z);
    if (hv > 0.6 && !wl) s.facing = Math.atan2(s.vel.x, s.vel.z);
    _hv.set(Math.sin(s.facing), 0, Math.cos(s.facing));
    const w = s.web;
    const z = s.zip;
    if (g) {
      const { rig, anim, web, slingWeb, animIn, splats } = g;
      animIn.speed = hv;
      animIn.vy = s.vel.y;
      animIn.anchor = s.sling.active ? s.sling.left : w ? w.anchor : z ? z.anchor : null;
      animIn.anchorRight = s.sling.active ? s.sling.right : null;
      animIn.hand = w ? w.hand : z ? z.hand : s.lastHand;
      animIn.flip = s.flipT;
      animIn.trick = s.trick;
      animIn.impact = s.fallSpeed;
      animIn.webT = w ? w.t : z ? z.t : 0;
      animIn.dive = !s.onGround && !w && !wl && !z && (k.has("ShiftLeft") || k.has("ShiftRight")) && s.vel.y < -4;
      animIn.glide = s.wings;
      animIn.crouch = s.chargeT >= CHARGE_MIN ? 0.7 + 0.3 * chargeK(s.chargeT) : 0;
      _com.copy(rp).add(s.comOff);
      if (wl) {
        const n = _n.set(wl.f.nx, 0, wl.f.nz);
        animIn.speed = s.vel.length();
        if (wl.run && animIn.speed > 3) {
          // running on the wall: the wall is the floor
          animIn.mode = Mode.WallRun;
          _bodyUp.copy(n);
          _bodyFwd.copy(s.vel).normalize();
          animIn.orientRate = 9;
        } else {
          animIn.mode = Mode.WallCrawl;
          _bodyUp.copy(s.wallDir);
          if (Math.abs(_bodyUp.dot(n)) > 0.9) _bodyUp.set(0, 1, 0);
          _bodyFwd.copy(n).negate();
          animIn.orientRate = 8;
        }
      } else if (z) {
        animIn.mode = Mode.Zip;
        _bodyFwd.copy(z.anchor).sub(_com).normalize();
        _bodyUp.copy(_up).addScaledVector(_bodyFwd, -_bodyFwd.y).normalize();
        if (_bodyUp.lengthSq() < 0.1) _bodyUp.copy(_hv);
        animIn.orientRate = 8;
      } else if (s.sling.active) {
        animIn.mode = Mode.Sling;
        _bodyUp.copy(_up);
        _bodyFwd.copy(_hv);
        animIn.orientRate = 12;
      } else if (s.onGround) {
        animIn.mode = Mode.Ground;
        _bodyUp.copy(_up);
        _bodyFwd.copy(_hv);
        animIn.orientRate = 12;
      } else if (w) {
        animIn.mode = Mode.Swing;
        _bodyUp.copy(w.anchor).sub(_com).normalize().lerp(_up, 0.15).normalize();
        _bodyFwd.copy(s.vel);
        if (_bodyFwd.lengthSq() < 1) _bodyFwd.copy(_hv);
        _bodyFwd.normalize();
        _d.copy(_com).sub(w.anchor).setY(0);
        const along = _d.dot(_hv);
        animIn.swingPhase = 0.5 + 0.5 * THREE.MathUtils.clamp(along / (0.6 * w.len), -1, 1);
        animIn.orientRate = 7;
      } else if (s.sling.flight > 0 && !animIn.dive) {
        animIn.mode = Mode.Layout;
        _bodyUp.copy(s.vel).normalize();
        _bodyFwd.copy(_up).addScaledVector(_bodyUp, -_bodyUp.y).normalize();
        animIn.orientRate = 12;
      } else {
        animIn.mode = Mode.Air;
        let p: number;
        if (animIn.dive) p = Math.atan2(hv, s.vel.y);
        else if (s.wings) p = 1.25 - THREE.MathUtils.clamp(s.vel.y / 12, -0.25, 0.25);
        else if (s.vel.y > 4) p = 0.2;
        else p = THREE.MathUtils.clamp(-s.vel.y / 24, 0, 1) * 1.1;
        const c = Math.cos(p);
        const sn = Math.sin(p);
        _bodyUp.copy(_up).multiplyScalar(c).addScaledVector(_hv, sn);
        _bodyFwd.copy(_hv).multiplyScalar(c).addScaledVector(_up, -sn);
        if (Math.abs(s.wingBank) > 1e-3) {
          // bank into the turn: roll the body about its travel axis
          _tmp.crossVectors(_hv, _up);
          _bodyUp.multiplyScalar(Math.cos(s.wingBank)).addScaledVector(_tmp, Math.sin(s.wingBank));
          _bodyFwd.addScaledVector(_bodyUp, -_bodyFwd.dot(_bodyUp)).normalize();
        }
        animIn.orientRate = s.wings ? 5 : 4.5;
      }
      animIn.up.copy(_bodyUp);
      animIn.fwd.copy(_bodyFwd);
      rig.root.position.copy(_com);
      anim.update(dt, animIn);
      splats.update(dt);
      g.wings.update(rig, s.wingT, primeFrames > 0);

      // ---- web strand (swing rope or zip line) ----
      const strand = w || z;
      slingWeb.mesh.visible = s.sling.active || primeFrames > 0;
      if (s.sling.active) {
        web.mesh.visible = true;
        const extend = Math.min(1, s.sling.t * WEB_SPEED / SLING.range);
        web.update(anim.palmWorld[0], s.sling.left, camera.position, extend, 0, s.time);
        slingWeb.update(anim.palmWorld[1], s.sling.right, camera.position, extend, 0, s.time);
      } else if (strand) {
        web.mesh.visible = true;
        const arrive = w ? w.arrive : z!.travel;
        const extend = Math.min(1, (strand.t + 0.012) / (w ? arrive : Math.max(0.03, arrive)) + (started ? 0 : 1));
        const slack = w ? Math.max(0, 1 - strand.t / arrive) * 0.45 : Math.max(0, 1 - (strand.t - arrive) / 0.2) * 0.4;
        web.update(anim.palmWorld[strand.hand], strand.anchor, camera.position, extend, Math.min(1, slack), s.time);
        if (strand.t >= arrive && strand.t - dt < arrive) {
          // impact puff where the strand sticks
          particles.current?.emit(strand.anchor, _tmp2.set(0, 0, 0), { life: 0.4, size: 1.4, color: "#ffffff", grow: 1.2 });
        }
      } else if (primeFrames > 0) {
        // degenerate (zero-length) strand: draws nothing visible
        web.mesh.visible = true;
        web.update(anim.palmWorld[0], anim.palmWorld[0], camera.position, 0, 0, s.time);
      } else web.mesh.visible = false;
      if (primeFrames > 0) {
        if (!s.sling.active) slingWeb.update(anim.palmWorld[1], anim.palmWorld[1], camera.position, 0, 0, s.time);
        splats.prime(primeFrames > 1);
        primeFrames--;
      }
    } else _com.copy(rp).add(s.comOff);
    focus.current.copy(_com);

    // ---- camera (all smoothing is exponential/critically damped → frame-rate independent) ----
    const speed = s.vel.length();
    speedRef.current = speed;
    if (!s.camInit) s.camSmooth.copy(_com);
    // release "hang": right after letting go on the way up the target trails for a moment,
    // so the hero visibly shoots up the frame before the camera catches up
    if (s.camHang > 0) s.camHang = Math.max(0, s.camHang - dt);
    const hang = s.camHang / CAM.hangT;
    s.camSmooth.lerp(_com, 1 - Math.exp(-(s.onGround ? 14 : wl ? 10 : 9) * (1 - CAM.hangSlow * hang) * dt));
    // don't let the smoothed target trail too far behind at high speed (soft limit)
    _d.copy(s.camSmooth).sub(_com);
    const lag = _d.length();
    const maxLag = 0.9 + 2 * hang;
    if (lag > maxLag) s.camSmooth.copy(_com).addScaledVector(_d, (maxLag + (lag - maxLag) * 0.25) / lag);
    s.camLag = Math.min(lag, maxLag + (lag - maxLag) * 0.25);
    // bottom of the arc (taut rope near vertical): frame from lower and further back, more so when fast
    const taut = !!w && w.t >= w.arrive;
    const swingLow = taut ? THREE.MathUtils.clamp(((w.anchor.y - _com.y) / w.len - 0.55) / 0.45, 0, 1) * Math.min(1, speed / SWING_CRUISE) : 0;
    s.camSwing += (swingLow - s.camSwing) * (1 - Math.exp(-5 * dt));
    const low = s.camSwing;
    const autoPitch = s.sling.active ? -0.03 : wl
      ? wl.run && s.vel.y > 2
        ? 0.5
        : s.vel.y < -2
          ? -0.3
          : 0.08
      : s.onGround
        ? -0.14
        : s.wings
          ? -0.07
          : THREE.MathUtils.clamp(-0.16 + s.vel.y * 0.006, -0.45, 0.05) + low * CAM.lowPitch;
    if (lockedRef.current && touchIdle) {
      // touch: drift the drag pitch back towards the automatic framing
      pitchRef.current += (autoPitch - pitchRef.current) * (1 - Math.exp(-1.5 * dt));
    }
    const targetPitch = lockedRef.current ? pitchRef.current : autoPitch;
    s.camPitch += (targetPitch - s.camPitch) * (1 - Math.exp(-(manual ? 30 : lockedRef.current ? 12 : 3) * dt));
    const wantDist = s.sling.active ? 5.3 + s.sling.t / SLING.maxCharge : wl ? (wl.run ? 4.8 : 4.3) : 3.9 + Math.min(1.2, speed / 40) + low * CAM.lowDist + (s.wings ? 1.1 : 0);
    s.camDist += (wantDist - s.camDist) * (1 - Math.exp(-3 * dt));
    const dist = s.dbgDist || s.camDist;
    const vYaw = s.camYaw + s.dbgYaw;
    _right.set(Math.cos(vYaw), 0, -Math.sin(vYaw));
    _camTarget.copy(s.camSmooth).addScaledVector(_up, 0.55).addScaledVector(_right, 0.45);
    // on a wall: pivot a little off the wall so the camera never grazes it
    if (wl) _off.set(wl.f.nx * 0.35, 0, wl.f.nz * 0.35);
    else _off.set(0, 0, 0);
    _camTarget.add(_off);
    // the over-the-shoulder offset must never put the pivot inside a building
    if (volumeAt(_camTarget.x, _camTarget.y, _camTarget.z, city.buildings, 0.25)) {
      _camTarget.copy(s.camSmooth).addScaledVector(_up, 0.55).add(_off);
    }
    const viewPitch = s.sling.active ? s.camPitch * 0.3 : s.camPitch;
    const cp = Math.cos(viewPitch);
    _camPos
      .set(Math.sin(vYaw) * cp, -Math.sin(viewPitch), Math.cos(vYaw) * cp)
      .multiplyScalar(dist)
      .add(_camTarget);
    if (_camPos.y < 0.6) _camPos.y = 0.6;
    _d.copy(_camPos).sub(_camTarget);
    const cd = _d.length();
    _d.divideScalar(cd);
    // occlusion: a fat ray (centre + 4 offset rays ≈ sphere cast r=0.35)
    let free = cd;
    for (let i = 0; i < 5; i++) {
      _origin.copy(_camTarget);
      if (i > 0) {
        const a = (i - 1) * (Math.PI / 2);
        _tmp.crossVectors(_d, _up).normalize();
        _tmp2.crossVectors(_tmp, _d);
        _origin.addScaledVector(_tmp, Math.cos(a) * 0.35).addScaledVector(_tmp2, Math.sin(a) * 0.35);
      }
      const hit = raycastBuildings(_origin, _d, cd, city.buildings);
      if (hit && hit.dist < free) free = hit.dist;
    }
    const want = Math.max(1.0, free - 0.35);
    if (!s.camInit) {
      s.camColl = want;
    } else if (want < s.camColl) {
      // pull in fast but continuously; only hard-snap if the camera would be inside a wall
      s.camColl += (want - s.camColl) * (1 - Math.exp(-28 * dt));
      if (s.camColl > free) s.camColl = want;
    } else {
      s.camColl += (want - s.camColl) * (1 - Math.exp(-2.5 * dt));
    }
    s.camInit = true;
    camera.position.copy(_camTarget).addScaledVector(_d, Math.min(cd, s.camColl));
    // impact shake (landings, wall hits, launches)
    if (s.shake > 0.001) {
      const a = s.shake * s.shake * 0.12;
      camera.position.x += Math.sin(s.time * 61) * a;
      camera.position.y += Math.sin(s.time * 47 + 1.3) * a;
      camera.position.z += Math.sin(s.time * 53 + 2.1) * a;
      s.shake *= Math.exp(-5 * dt);
    }
    // never look at the hero from behind the boundary fence
    {
      const lim = city.bounds.max - 1.2;
      camera.position.x = THREE.MathUtils.clamp(camera.position.x, -lim, lim);
      camera.position.z = THREE.MathUtils.clamp(camera.position.z, -lim, lim);
    }
    cam.lookAt(_camTarget);
    // roll into the rope's sideways pull (centripetal + gravity along the rope); decays in free flight
    let rollT = s.wingBank * 0.15;
    if (taut) {
      _d.copy(w.anchor).sub(_com);
      const L = _d.length() || 1;
      const pull = (speed * speed) / Math.max(4, w.len) + GRAV * Math.max(0, _d.y / L);
      const catchK = THREE.MathUtils.smoothstep(w.t - w.arrive, 0, CATCH_TIME);
      rollT = THREE.MathUtils.clamp(((-_d.dot(_right) / L) * pull) / CAM.rollAccel, -1, 1) * CAM.rollMax * catchK;
    }
    s.camRoll += (rollT - s.camRoll) * (1 - Math.exp(-(taut ? 4 : 2.5) * dt));
    cam.rotateZ(s.camRoll);
    cam.getWorldDirection(s.camDir);
    // field of view: wider with speed (towards cruise) and in a dive; the projection
    // matrix is only rebuilt when the fov actually moved, not every frame
    const dive = !!g && g.animIn.dive;
    const targetFov = CAM.fov + THREE.MathUtils.smoothstep(speed, 6, SWING_CRUISE) * CAM.fovSpeed + (dive ? CAM.fovDive : 0);
    s.camFov += (targetFov - s.camFov) * (1 - Math.exp(-CAM.fovRate * dt));
    if (Math.abs(s.camFov - cam.fov) > CAM.fovStep) {
      cam.fov = s.camFov;
      cam.updateProjectionMatrix();
      s.projUpdates++;
    }
    s.edge = distanceToEdge(s.pos.x, s.pos.z, city) < BOUNDARY_WARN;

    // ---- HUD throttle ~10Hz ----
    s.hudT += dt;
    if (s.hudT > 0.1) {
      s.hudT = 0;
      const nh: Hud = {
        speed: Math.round(speed * 3.6),
        height: Math.round(s.pos.y),
        locked: lockedRef.current,
        attached: !!s.web || !!s.zip,
        rings: s.ringsGot,
        score: s.score,
        combo: s.combo,
        style: s.style,
        styleChain: s.styleChain,
        bannerId: s.bannerT > 0 ? s.bannerId : 0,
        bannerText: s.bannerText,
        edge: s.edge,
        place: s.wall ? 2 : s.onGround ? 0 : 1,
        wallHint: !!s.wall && s.wallVisits <= 3,
        charge: s.chargeT >= CHARGE_MIN ? Math.max(0.05, Math.round(chargeK(s.chargeT) * 20) / 20) : 0,
        slingCharge: s.sling.active ? Math.round(s.sling.t / SLING.maxCharge * 100) : -1,
      };
      const o = s.lastHud;
      if (
        !o ||
        o.speed !== nh.speed ||
        o.height !== nh.height ||
        o.locked !== nh.locked ||
        o.attached !== nh.attached ||
        o.rings !== nh.rings ||
        o.score !== nh.score ||
        o.combo !== nh.combo ||
        o.style !== nh.style ||
        o.styleChain !== nh.styleChain ||
        o.bannerId !== nh.bannerId ||
        o.edge !== nh.edge ||
        o.place !== nh.place ||
        o.wallHint !== nh.wallHint ||
        o.charge !== nh.charge ||
        o.slingCharge !== nh.slingCharge
      ) {
        s.lastHud = nh;
        onHud(nh);
      }
    }
  });

  return (
    <>
      <WorldAtmosphere preset="day" focus={focus} />
      <City city={city} night={0} />
      <group ref={holder} />
      <Rings rings={ringsRef} count={RING_COUNT} radius={4.2} tube={0.3} color="#38bdf8" />
      <Particles ref={particles} count={300} gravity={-2} drag={2} blending={THREE.AdditiveBlending} />
      <Particles ref={dust} count={160} gravity={0.6} drag={3} opacity={0.55} />
      <SpeedLines speedRef={speedRef} />
      <WorldEffects preset="day" started={started} />
    </>
  );
}

/** Skor tile tag: ring combo and the unbanked style ("×3 kombo · stil 450 ×2") */
function scoreSub(h: Hud) {
  const combo = h.combo > 1 ? `×${h.combo} kombo` : "";
  const style = h.style > 0 ? `stil ${h.style}${h.styleChain > 1 ? ` ×${chainMult(h.styleChain)}` : ""}` : "";
  return combo && style ? `${combo} · ${style}` : combo || style || undefined;
}

export default function Spiderman({ started }: { started: boolean }) {
  const [hud, setHud] = useState<Hud>({
    speed: 0,
    height: 0,
    locked: false,
    attached: false,
    rings: 0,
    score: 0,
    combo: 0,
    style: 0,
    styleChain: 0,
    bannerId: 0,
    bannerText: "",
    edge: false,
    place: 0,
    wallHint: false,
    charge: 0,
    slingCharge: -1,
  });
  // the 3D tree must not re-render with every HUD update (≈10×/s)
  const dpr = useCanvasDpr();
  const frameloop = useSceneFrameloop();
  // leaderboard: points earned this visit (lib/sessionScore.ts)
  useEffect(() => trackScore(hud.score), [hud.score]);
  const scene = useMemo(() => <SpidermanScene started={started} onHud={setHud} />, [started]);
  return (
    <div className="absolute inset-0">
      <Canvas shadows="percentage" frameloop={frameloop} dpr={dpr} gl={CANVAS_GL} resize={CANVAS_RESIZE} camera={{ fov: 60, near: 0.2, far: 3000 }}>
        {scene}
      </Canvas>
      <HudStack>
        <HudStat label="Skor" value={`${hud.score}`} accent={ACCENT} sub={scoreSub(hud)} />
        <HudStat label="Halka" value={`${hud.rings}/${RING_COUNT}`} accent="#0284c7" />
        <HudStat label="Hız" value={`${hud.speed} km/h`} accent="#14141f" />
        <HudStat label="Yükseklik" value={`${hud.height} m`} accent="#6b6880" />
      </HudStack>
      <HudEdge show={started && hud.edge} />
      {hud.charge > 0 && (
        <div className="pointer-events-none absolute left-1/2 top-[63%] h-1.5 w-28 -translate-x-1/2 overflow-hidden rounded-full bg-[#0a0a0a]/50 ring-1 ring-white/50">
          <div className="h-full rounded-full transition-[width] duration-100" style={{ width: `${hud.charge * 100}%`, background: ACCENT }} />
        </div>
      )}
      {hud.bannerId > 0 && <HudBanner keyId={hud.bannerId} text={hud.bannerText} accent="#0284c7" />}
      {started && !hud.locked && hud.slingCharge < 0 && <HudCenter text="Tıkla: fare ile bak · Space: basılı ağ, kısa zıpla · Shift+Space: sıçra · Q: zip · C: sapan · F: kanat · T: numara" />}
      {started && hud.slingCharge >= 0 && (
        <HudCenter
          text={`Sapan %${hud.slingCharge} · ${hud.slingCharge < 17 ? "Hazırlanıyor…" : "Bırak: fırla"} · Yön tuşu / Ağ: iptal`}
          touchText={`Sapan %${hud.slingCharge} · ${hud.slingCharge < 17 ? "Hazırlanıyor…" : "Bırak: fırla"} · Çubuğu sert it / Ağ: iptal`}
        />
      )}
      {started && hud.rings === RING_COUNT && (
        <HudBanner text="Tüm halkalar toplandı!" accent={ACCENT} sub={`Skor ${hud.score}`} />
      )}
      {started && hud.wallHint && (
        <HudHint
          text="W/A/S/D tırman · Shift ile duvarda koş · Space ile sıçra"
          touchText="Joystick ile tırman · Koş ile duvarda koş · Ağ ile sıçra"
        />
      )}
      {started && hud.place === 0 && !hud.attached && hud.slingCharge < 0 && hud.speed < 5 && (
        <HudHint
          text="Space basılı: ağ · C basılı, bırak: sapan · Binaya doğru koş: tırman"
          touchText="Ağ basılı: sallan · Sapan basılı, bırak: fırla · Binaya doğru it: tırman"
        />
      )}
    </div>
  );
}
