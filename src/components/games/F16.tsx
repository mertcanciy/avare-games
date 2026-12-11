"use client";

import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import * as THREE from "three";
import { Canvas, useFrame } from "@react-three/fiber";
import { ChevronUp, Medal as MedalIcon } from "lucide-react";
import type { Building } from "./shared/cityGen";
import { WorldAtmosphere, WorldEffects, CANVAS_GL, CANVAS_RESIZE, PRESETS, useCanvasDpr, useSceneFrameloop } from "./shared/World";
import { useKeys, makeEdge } from "./shared/useKeys";
import { usePointerLook } from "./shared/usePointerLook";
import { isTouchDevice, virtualStick, virtualThrottle } from "./shared/input";
import { useIsTouch } from "./shared/useDevice";
import Particles, { type ParticleHandle } from "./shared/Particles";
import { HudStack, HudStat, HudCenter, HudBanner, HudModal, HudBar, HudHint, HudEdge } from "./shared/GameHud";
import Aircraft from "./f16/Aircraft";
import { makeJetControls } from "./f16/Jet";
import Cockpit, { EYE, makeHudData } from "./f16/Cockpit";
import Explosion, { type ExplosionHandle } from "./f16/Explosion";
import FlightCity from "./f16/FlightCity";
import { createFlightCity } from "./f16/city";
import { FLIGHT_STEP as SUB, MAX_FLIGHT_SPEED, NO_HIT, sweepBuildings, sweepGround } from "./f16/collision";
import { getReturnAltitude, getReturnClimbRun, getTargetSpeed, RETURN_BUFFER, RETURN_CLIMB_PITCH, RETURN_MARGIN, RETURN_TURN_RATE, shouldStartReturn } from "./f16/edgeReturn";
import { Ribbon } from "./f16/Ribbon";
import RouteGates from "./f16/RouteGates";
import { advanceRouteFlight, endRoute, newRouteFlight, routeMedal, toggleRoute, type Gate, type RouteActivity, type RouteResult } from "./f16/routes";
import { DEFAULT_PLANE, PLANES, type PlaneId, type PreviewCamera } from "./f16/planes";
import { getGame } from "@/lib/games";
import { trackScore } from "@/lib/sessionScore";

const ACCENT = getGame("f16")!.accent;
const PRESET = "golden" as const;
const CRASH_RESET = 3.2;
const FREE_FLIGHT_SPAWN = new THREE.Vector3(-960, 85, 0);
const SHOWCASE_CENTER = new THREE.Vector3(0, 210, 0);
const SHOWCASE_HEADING = 0.48;
const SHOWCASE_VIEWS: Record<PreviewCamera, { angle: number; elevation: number; distance: number }> = {
  orbit: { angle: 0.93, elevation: 0.33, distance: 35 },
  front: { angle: 0.16, elevation: 0.15, distance: 32 },
  wing: { angle: -1.16, elevation: 0.56, distance: 34 },
  side: { angle: 1.61, elevation: 0.24, distance: 38 },
};

/* scratch objects (no allocations in the frame loop) */
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _up = new THREE.Vector3();
const _right = new THREE.Vector3();
const _camPos = new THREE.Vector3();
const _cameraRay = new THREE.Ray();
const _cameraBox = new THREE.Box3();
const _cameraHit = new THREE.Vector3();
const _look = new THREE.Vector3();
const _p = new THREE.Vector3();
const _eul = new THREE.Euler();
const _dq = new THREE.Quaternion();
const _qInv = new THREE.Quaternion();
const WORLD_UP = new THREE.Vector3(0, 1, 0);
const Q_FLIP = new THREE.Quaternion().setFromAxisAngle(WORLD_UP, Math.PI);
const _aimAxis = new THREE.Vector3();
const _local = new THREE.Vector3();
const _camM = new THREE.Matrix4();
const _beforeMove = new THREE.Vector3();
const _beforeTurn = new THREE.Quaternion();
const _probeStart = new THREE.Vector3();

function clearChaseView(jet: THREE.Vector3, camera: THREE.Vector3, buildings: Building[]) {
  const ray = _cameraRay;
  ray.origin.copy(jet);
  ray.direction.copy(camera).sub(jet);
  const distance = ray.direction.length();
  if (distance === 0) return;
  ray.direction.multiplyScalar(1 / distance);
  let clear = distance;
  for (const b of buildings) {
    _cameraBox.min.set(b.x - b.w / 2, b.y0, b.z - b.d / 2);
    _cameraBox.max.set(b.x + b.w / 2, b.h, b.z + b.d / 2);
    _cameraBox.expandByScalar(0.8);
    if (_cameraBox.containsPoint(jet)) _cameraBox.expandByScalar(-0.8);
    if (ray.intersectBox(_cameraBox, _cameraHit)) {
      clear = Math.min(clear, Math.max(0, jet.distanceTo(_cameraHit) - 0.3));
    }
  }
  if (clear < distance) ray.at(clear, camera);
}

/*
 * Mouse aim (War Thunder style): the mouse moves an aim direction in the world,
 * the camera looks along it and a small autopilot flies the jet towards it.
 * Tunables live here so the feel can be calibrated in one place.
 */
const AIM = {
  /** radians of aim per pixel of mouse movement */
  sensitivity: 0.0016,
  /** the aim can't wander further than this from the nose (rad) */
  maxOffNose: THREE.MathUtils.degToRad(70),
  /** max climb / dive angle of the aim (rad) */
  maxElevation: THREE.MathUtils.degToRad(80),
  /** roll: gain on the angle to put the target above the canopy */
  rollGain: 1.15,
  /** roll damping on the measured roll rate */
  rollDamp: 0.22,
  /** pitch: gain on the pitch error */
  pitchGain: 2.6,
  pitchDamp: 0.35,
  /** small errors are handled with rudder + wings level instead of banking */
  bankStart: THREE.MathUtils.degToRad(2.5),
  bankFull: THREE.MathUtils.degToRad(14),
  yawGain: 3.0,
  /**
   * A / D with the mouse: the rudder. It slides the aim sideways (rad/s) and
   * the jet follows flat, wings level, no bank: fine lining-up for a ring.
   * About what the rudder alone can turn the jet, so the nose keeps up.
   */
  rudderRate: 0.45,
  /**
   * Cockpit: the pilot's head looks at the aim, like the chase camera does,
   * and the cockpit turns around it. 0 = horizon stays level, 1 = the view
   * rolls fully with the jet; a little roll so the bank is still felt.
   */
  cockpitRoll: 0.3,
};

/*
 * Touch (on-screen stick), arcade style: stick sideways = a bank angle (the
 * jet turns because it's banked), stick up / down = a climb / dive angle, and
 * the jet holds them. Centred (or released) = wings level, level flight, so a
 * thumb slipping off never sends the jet tumbling. The expo curve keeps small
 * thumb movements small.
 * The rim of the stick (outer ~12 %, it lights up red) is for aggressive
 * flying: up at the rim = keep pulling (a loop), sideways at the rim = a
 * near-knife-edge hard turn, down at the rim = a steep dive.
 */
const TOUCH_FLY = {
  maxBank: THREE.MathUtils.degToRad(62),
  climb: THREE.MathUtils.degToRad(28),
  dive: THREE.MathUtils.degToRad(22),
  /** stick deflection (per axis) where the rim starts */
  rim: 0.88,
  hardBank: THREE.MathUtils.degToRad(84),
  /** stick pull held in the rim's hard turn */
  hardPull: 0.8,
  steepDive: THREE.MathUtils.degToRad(55),
  deadzone: 0.1,
  /** 1 = linear, 2 = square: fine control near the centre */
  expo: 1.6,
  /** bank-angle hold: stick per radian of error / per rad/s of roll rate */
  rollGain: 2.4,
  rollDamp: 0.22,
  /** climb-angle hold (more pull when banked, so a turn keeps its altitude) */
  pitchGain: 2.2,
  pitchDamp: 0.35,
};

function stickAxis(v: number) {
  const m = Math.max(0, Math.abs(v) - TOUCH_FLY.deadzone) / (1 - TOUCH_FLY.deadzone);
  return Math.sign(v) * Math.pow(m, TOUCH_FLY.expo);
}

/** Put a DOM reticle where `dir` (seen from the camera) lands on screen. */
function placeReticle(el: HTMLDivElement | null, cam: THREE.Camera, dir: THREE.Vector3, on: boolean) {
  if (!el) return;
  _p.copy(cam.position).addScaledVector(dir, 600).project(cam);
  const vis = on && _p.z < 1;
  el.style.opacity = vis ? "1" : "0";
  if (vis) el.style.transform = `translate(${((_p.x + 1) / 2) * 100}vw, ${((1 - _p.y) / 2) * 100}vh)`;
}

interface Hud {
  speed: number;
  alt: number;
  throttle: number;
  crashed: boolean;
  cockpit: boolean;
  score: number;
  route: RouteActivity | null;
  result: RouteResult | null;
  lowPass: boolean;
  afterburner: boolean;
  bannerId: number;
  bannerText: string;
  stall: boolean;
  g: number;
}

interface PhotoOpts {
  yaw: number;
  pitch: number;
  dist: number;
  ab: number;
  g: number;
  cockpit: boolean;
  x: number;
  y: number;
  z: number;
  hdg: number;
  bank: number;
  boom: number;
  speed: number;
  throttle: number;
}

/** Dev-only "photo mode" (?photo=1&yaw=..): parked camera orbit for screenshots. */
function readPhoto(): PhotoOpts | null {
  if (process.env.NODE_ENV === "production" || typeof window === "undefined") return null;
  const q = new URLSearchParams(window.location.search);
  if (!q.has("photo")) return null;
  const n = (k: string, d: number) => (q.has(k) ? Number(q.get(k)) : d);
  return {
    yaw: n("yaw", 30),
    pitch: n("pitch", 12),
    dist: n("dist", 22),
    ab: n("ab", 0),
    g: n("g", 0),
    cockpit: q.get("cockpit") === "1",
    x: n("x", 0),
    y: n("y", 60),
    z: n("z", 0),
    hdg: n("hdg", 0),
    bank: n("bank", 0),
    boom: n("boom", 0),
    speed: n("speed", 120),
    throttle: n("throttle", 0.7),
  };
}

function placeGateCue(el: HTMLDivElement, cam: THREE.PerspectiveCamera, gate: Gate) {
  _v.set(gate.x, gate.y, gate.z).sub(cam.position).applyQuaternion(_qInv.copy(cam.quaternion).invert());
  const spread = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)) * Math.max(1, Math.abs(_v.z));
  const x = _v.x / (spread * cam.aspect);
  const y = -_v.y / spread;
  const offscreen = _v.z >= 0 || Math.abs(x) > 0.67 || Math.abs(y) > 0.5;
  el.style.visibility = offscreen ? "visible" : "hidden";
  if (!offscreen) return;
  const scale = Math.max(Math.abs(x) / 0.67, Math.abs(y) / 0.5, 1e-6);
  const cx = _v.z >= 0 && scale < 0.01 ? 0.67 : x / scale;
  const cy = y / scale;
  const angle = Math.atan2(cy, cx * cam.aspect) + Math.PI / 2;
  el.style.transform = `translate(${(cx + 1) * 50}vw, ${(cy + 1) * 50}vh) translate(-50%, -50%) rotate(${angle}rad)`;
}

/* ---------------------------------------------------------------- scene */
function F16Scene({
  started,
  planeId,
  previewCamera,
  onHud,
  reticle,
  warningRef,
  cueRef,
}: {
  started: boolean;
  planeId: PlaneId;
  previewCamera?: PreviewCamera;
  onHud: (h: Hud) => void;
  reticle: React.RefObject<{ aim: HTMLDivElement | null; nose: HTMLDivElement | null }>;
  warningRef: React.RefObject<HTMLDivElement | null>;
  cueRef: RefObject<HTMLDivElement | null>;
}) {
  const photo = useMemo(() => readPhoto(), []);
  const city = useMemo(() => createFlightCity(), []);
  const returnBoundary = city.half + RETURN_MARGIN;
  const returnAltitude = useMemo(() => getReturnAltitude(city), [city]);
  const flight = useRef(newRouteFlight());
  const needsLaunch = useRef(true);

  const keys = useKeys(started);
  const edge = useMemo(() => makeEdge(), []);
  // touch flies with the on-screen stick, not by dragging the view
  const touch = useMemo(() => isTouchDevice(), []);
  const { yaw: lookYaw, pitch: lookPitch, locked } = usePointerLook(AIM.sensitivity, 1e6, started, started && !touch);
  const lockedRef = useRef(false);
  useEffect(() => {
    lockedRef.current = locked;
  }, [locked]);

  const jet = useRef<THREE.Group>(null);
  const cockpitRig = useRef<THREE.Group>(null);
  const activePlane = useRef(DEFAULT_PLANE);
  const controls = useRef(makeJetControls());
  const showcase = useRef({
    ready: false,
    time: 0,
    angle: 0,
    elevation: 0,
    distance: 0,
    look: new THREE.Vector3(),
  });
  const hudData = useRef(makeHudData());
  const focus = useRef(new THREE.Vector3());
  const boom = useRef<ExplosionHandle>(null);
  const sparks = useRef<ParticleHandle>(null);

  const ribbons = useMemo(
    () => ({
      tipL: new Ribbon(110, 1.5, 0.22, 0.9, "#f7f9ff", 0.85),
      tipR: new Ribbon(110, 1.5, 0.22, 0.9, "#f7f9ff", 0.85),
      lerxL: new Ribbon(40, 0.3, 0.8, 6, "#ffffff", 0.45),
      lerxR: new Ribbon(40, 0.3, 0.8, 6, "#ffffff", 0.45),
    }),
    []
  );
  const ribbonList = useMemo(() => [ribbons.tipL, ribbons.tipR, ribbons.lerxL, ribbons.lerxR], [ribbons]);
  const candRef = useRef<Building[]>([]);

  const startQ = useMemo(() => new THREE.Quaternion().setFromAxisAngle(WORLD_UP, Math.PI / 2), []);
  const st = useRef({
    pos: FREE_FLIGHT_SPAWN.clone(),
    q: startQ.clone(),
    camQ: startQ.clone(),
    speed: 95,
    throttle: 0.65,
    ab: 0,
    stickX: 0,
    stickY: 0,
    pitchRate: 0,
    g: 1,
    crashed: false,
    crashT: 0,
    cockpit: false,
    barrelT: 0,
    barrelDir: 1,
    score: 0,
    lowPassT: 0,
    lowPassAcc: 0,
    bannerId: 0,
    bannerText: "",
    bannerT: 0,
    acc: 0,
    hudT: 0,
    edgeReturn: 0,
    returnClimbHeading: null as number | null,
    hudCanvasT: 0,
    camInit: false,
    shake: 0,
    prox: 0,
    lastHud: "",
    lastRouteResult: null as RouteResult | null,
    stall: false,
    yawIn: 0,
    photoT: 0,
    photoBoomed: false,
    /** world-space direction the player wants to fly */
    aim: new THREE.Vector3(0, 0, 1).applyQuaternion(startQ),
    lastLookYaw: 0,
    lastLookPitch: 0,
    lastRollErr: 0,
    lastPitchErr: 0,
    keyboardFlying: false,
    locked: false,
    yawAuto: 0,
    /** touch flight: last bank / pitch (for their rates) */
    lastBank: 0,
    lastPitch: 0,
    /** A / D held with the mouse: -1 left, 1 right (flat rudder turn) */
    rudder: 0,
    /** the camera was in the cockpit last frame (else it snaps in, no swing) */
    cockpitCam: false,
  });

  const banner = (text: string) => {
    const s = st.current;
    s.bannerId++;
    s.bannerText = text;
    s.bannerT = 1.3;
  };

  const clearTrails = () => {
    ribbons.tipL.clear();
    ribbons.tipR.clear();
    ribbons.lerxL.clear();
    ribbons.lerxR.clear();
  };

  const reset = () => {
    const s = st.current;
    s.pos.copy(FREE_FLIGHT_SPAWN);
    s.q.copy(startQ);
    s.camQ.copy(startQ);
    s.speed = 95;
    s.throttle = 0.65;
    s.crashed = false;
    s.crashT = 0;
    s.score = 0;
    trackScore(0);
    flight.current = newRouteFlight();
    s.acc = 0;
    s.lowPassT = 0;
    s.lowPassAcc = 0;
    s.bannerT = 0;
    s.camInit = false;
    s.barrelT = 0;
    s.stickX = 0;
    s.stickY = 0;
    s.yawIn = 0;
    s.lastBank = 0;
    s.lastPitch = 0;
    s.lastRollErr = 0;
    s.lastPitchErr = 0;
    s.lastLookYaw = lookYaw.current;
    s.lastLookPitch = lookPitch.current;
    s.edgeReturn = 0;
    s.returnClimbHeading = null;
    s.aim.set(0, 0, 1).applyQuaternion(startQ);
    clearTrails();
  };

  const crash = () => {
    const s = st.current;
    if (s.crashed) return;
    s.crashed = true;
    s.crashT = 0;
    endRoute(flight.current, "crash");
    s.shake = 1.4;
    _fwd.set(0, 0, 1).applyQuaternion(s.q);
    _v.copy(_fwd).multiplyScalar(s.speed);
    boom.current?.trigger(s.pos, _v);
  };

  // dev-only handle for headless tests
  useEffect(() => {
    if (process.env.NODE_ENV === "production") return;
    (window as unknown as { __f16?: unknown }).__f16 = st.current;
  }, []);

  // photo mode: place the jet (window.__f16photo lets a screenshot script re-pose it)
  const photoRef = useRef(photo);
  useEffect(() => {
    if (!photo) return;
    const place = () => {
      const p = photoRef.current!;
      const s = st.current;
      s.pos.set(p.x, p.y, p.z);
      s.q.setFromEuler(_eul.set(0, THREE.MathUtils.degToRad(p.hdg), 0, "YXZ"));
      s.q.multiply(_dq.setFromAxisAngle(_v.set(0, 0, 1), THREE.MathUtils.degToRad(p.bank)));
      s.speed = p.speed;
      s.throttle = p.throttle;
      s.ab = p.ab;
      s.cockpit = p.cockpit;
      s.crashed = false;
      s.photoT = 0;
      s.photoBoomed = false;
      clearTrails();
    };
    place();
    (window as unknown as { __f16photo?: (o: Partial<PhotoOpts>) => void }).__f16photo = (o) => {
      Object.assign(photoRef.current!, o);
      place();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [photo]);


  useFrame(({ camera }, rawDt) => {
    const s = st.current;
    const cam = camera as THREE.PerspectiveCamera;
    const dt = Math.min(rawDt, 1 / 30);
    if (!started && previewCamera && !photo) {
      needsLaunch.current = true;
      const view = SHOWCASE_VIEWS[previewCamera];
      const p = showcase.current;
      p.time += dt;
      const angle = view.angle + SHOWCASE_HEADING + (previewCamera === "orbit" ? Math.sin(p.time * 0.3) * 0.48 : 0);
      const blend = p.ready ? 1 - Math.exp(-dt * 4) : 1;
      p.angle += THREE.MathUtils.euclideanModulo(angle - p.angle + Math.PI, 2 * Math.PI) * blend - Math.PI * blend;
      p.elevation = THREE.MathUtils.lerp(p.elevation, view.elevation, blend);
      p.distance = THREE.MathUtils.lerp(p.distance, view.distance * Math.max(1, 0.9 / cam.aspect), blend);
      const y = Math.sin(p.time * 1.15) * 0.65;
      if (jet.current) {
        jet.current.visible = true;
        jet.current.position.copy(SHOWCASE_CENTER);
        jet.current.position.y += y;
        jet.current.rotation.set(Math.sin(p.time * 0.68) * 0.035, SHOWCASE_HEADING, Math.sin(p.time * 0.83) * 0.12, "YXZ");
      }
      controls.current.throttle = 0.3;
      focus.current.copy(SHOWCASE_CENTER);
      const horizontal = Math.cos(p.elevation) * p.distance;
      cam.position.set(Math.sin(p.angle) * horizontal, Math.sin(p.elevation) * p.distance, Math.cos(p.angle) * horizontal).add(SHOWCASE_CENTER);
      p.look.lerp(_look.copy(SHOWCASE_CENTER).addScaledVector(WORLD_UP, y * 0.7), blend);
      cam.up.copy(WORLD_UP);
      cam.lookAt(p.look);
      cam.fov = 36;
      cam.updateProjectionMatrix();
      p.ready = true;
      return;
    }

    const plane = PLANES[activePlane.current];
    const eye = plane.cockpitOffset;
    cockpitRig.current?.position.set(eye[0] - EYE.x, eye[1] - EYE.y, eye[2] - EYE.z);
    const k = keys.current;
    const cand = candRef.current;
    const active = started || !!photo;

    if (started && !photo) {
      if (edge(k, "KeyR") || needsLaunch.current) {
        needsLaunch.current = false;
        reset();
      }
      if (edge(k, "KeyF") && !s.crashed) toggleRoute(flight.current, s.pos);
      if (flight.current.toastTime > 0) {
        flight.current.toastTime -= dt;
        if (flight.current.toastTime <= 0) flight.current.result = null;
      }
      if (edge(k, "KeyC")) s.cockpit = !s.cockpit;
      if (edge(k, "Space") && !s.crashed && !s.edgeReturn && s.barrelT <= 0) {
        s.barrelT = 1.0;
        s.barrelDir = s.stickX < 0 ? -1 : 1;
      }
    }
    if (s.bannerT > 0) s.bannerT -= dt;
    s.shake = Math.max(0, s.shake - dt * 1.2);
    if (s.crashed) {
      s.crashT += dt;
      if (s.crashT > CRASH_RESET && !photo) reset();
    }

    // ---- mouse aim: turn the aim direction by this frame's mouse movement ----
    {
      const dYaw = lookYaw.current - s.lastLookYaw;
      const dPitch = lookPitch.current - s.lastLookPitch;
      s.lastLookYaw = lookYaw.current;
      s.lastLookPitch = lookPitch.current;
      s.locked = lockedRef.current;
      _fwd.set(0, 0, 1).applyQuaternion(s.q);
      if (s.edgeReturn && !s.crashed) {
        // Consume mouse deltas during the turn without queuing them for handback.
        s.rudder = 0;
      } else if (touch && !photo) {
        // on-screen stick flies the jet directly (see TOUCH_FLY in step); no aim point
        s.aim.copy(_fwd);
      } else if (s.locked && !s.crashed && !s.keyboardFlying) {
        // A / D: the rudder slides the aim sideways (flat turn, see step)
        s.rudder = (k.has("KeyD") ? 1 : 0) - (k.has("KeyA") ? 1 : 0);
        s.aim.applyAxisAngle(WORLD_UP, dYaw - s.rudder * AIM.rudderRate * dt);
        _aimAxis.crossVectors(s.aim, WORLD_UP);
        if (_aimAxis.lengthSq() > 1e-6) s.aim.applyAxisAngle(_aimAxis.normalize(), dPitch);
        // keep the aim within reach of the nose and away from straight up/down
        const off = s.aim.angleTo(_fwd);
        if (off > AIM.maxOffNose) {
          _v.copy(s.aim);
          s.aim.copy(_fwd).lerp(_v, AIM.maxOffNose / off).normalize();
        }
        const el = Math.asin(THREE.MathUtils.clamp(s.aim.y, -1, 1));
        if (Math.abs(el) > AIM.maxElevation) {
          const hz = Math.hypot(s.aim.x, s.aim.z) || 1;
          const c = Math.cos(AIM.maxElevation) / hz;
          s.aim.set(s.aim.x * c, Math.sign(el) * Math.sin(AIM.maxElevation), s.aim.z * c);
        }
      } else {
        s.rudder = 0;
        // no mouse control (not captured / keyboard / crashed): aim follows the
        // nose, levelled out, so the jet settles into straight and level flight
        _v.set(_fwd.x, s.keyboardFlying ? _fwd.y : 0, _fwd.z);
        if (_v.lengthSq() < 1e-4) _v.copy(_fwd);
        s.aim.lerp(_v.normalize(), s.keyboardFlying ? 1 : Math.min(1, dt * 1.5)).normalize();
      }
    }

    // ---- broad phase: buildings near the jet (once per frame) ----
    city.nearbyBuildings(s.pos.x, s.pos.y, s.pos.z, cand);

    const ph = photoRef.current;
    if (ph) {
      s.photoT += dt;
      _fwd.set(0, 0, 1).applyQuaternion(s.q);
      if (!s.crashed) s.pos.addScaledVector(_fwd, s.speed * dt);
      s.g = 1 + ph.g;
      if (ph.boom && s.photoT > ph.boom && !s.photoBoomed) {
        s.photoBoomed = true;
        crash();
      }
    } else if (started && !s.crashed) {
      // Compensate for the physics catch-up limit on slow frames, not for time spent away.
      const timeScale = dt > 0 ? Math.min(rawDt, 0.25) / dt : 1;
      s.acc += dt;
      while (s.acc >= SUB) {
        s.acc -= SUB;
        step(SUB, SUB * timeScale);
        if (s.crashed) break;
      }
    }

    const abHeld = (k.has("ShiftLeft") || k.has("ShiftRight") || virtualThrottle.ab) && s.throttle > 0.5 && !s.crashed;
    if (!photo) s.ab += ((abHeld ? 1 : 0) - s.ab) * Math.min(1, dt * 6);

    // ---- jet transform + control surfaces ----
    const c = controls.current;
    c.roll = THREE.MathUtils.clamp(s.stickX + (s.barrelT > 0 ? s.barrelDir : 0), -1, 1);
    c.pitch = s.stickY;
    c.yaw = s.yawIn;
    c.throttle = s.throttle;
    c.ab = s.ab;
    c.cockpit = s.cockpit && !s.crashed;
    if (jet.current) {
      jet.current.position.copy(s.pos);
      jet.current.quaternion.copy(s.q);
      jet.current.visible = !s.crashed;
    }
    focus.current.copy(s.pos);

    _fwd.set(0, 0, 1).applyQuaternion(s.q);
    _up.set(0, 1, 0).applyQuaternion(s.q);
    _right.set(-1, 0, 0).applyQuaternion(s.q);

    // ---- proximity to buildings (camera shake, FOV) ----
    let near = 1e9;
    for (let i = 0; i < cand.length; i++) {
      const b = cand[i];
      const dx = Math.max(0, Math.abs(s.pos.x - b.x) - b.w / 2);
      const dz = Math.max(0, Math.abs(s.pos.z - b.z) - b.d / 2);
      const dy = Math.max(0, s.pos.y - b.h, b.y0 - s.pos.y);
      const d = dx * dx + dy * dy + dz * dz;
      if (d < near) near = d;
    }
    near = Math.min(near, s.pos.y * s.pos.y);
    const proxT = s.crashed ? 0 : 1 - THREE.MathUtils.clamp((Math.sqrt(near) - 6) / 34, 0, 1);
    s.prox += (proxT * Math.min(1, s.speed / 120) - s.prox) * Math.min(1, dt * 5);

    // ---- vortices + LERX vapour ----
    const trailOn = active && !s.crashed;
    const gK = THREE.MathUtils.smoothstep(s.g, 3.2, 7.5);
    const vap = THREE.MathUtils.smoothstep(s.g, 4.5, 8.5);
    if (trailOn && jet.current) {
      const m = jet.current.matrixWorld;
      jet.current.updateMatrixWorld();
      _p.set(...plane.wingtips[0]).applyMatrix4(m);
      ribbons.tipL.push(_p, gK);
      _p.set(...plane.wingtips[1]).applyMatrix4(m);
      ribbons.tipR.push(_p, gK);
      if (plane.vapour) {
        _p.set(...plane.vapour[0]).applyMatrix4(m);
        ribbons.lerxL.push(_p, vap);
        _p.set(...plane.vapour[1]).applyMatrix4(m);
        ribbons.lerxR.push(_p, vap);
      }
    }

    // ---- camera ----
    const shakeAmt = s.shake * 1.2 + s.prox * 0.22 + s.ab * 0.03;
    if (ph && !s.cockpit) {
      const yaw = THREE.MathUtils.degToRad(ph.yaw);
      const pit = THREE.MathUtils.degToRad(ph.pitch);
      _v.set(Math.sin(yaw) * Math.cos(pit), Math.sin(pit), -Math.cos(yaw) * Math.cos(pit)).multiplyScalar(ph.dist);
      if (s.crashed) {
        _v.multiplyScalar(4);
        cam.position.copy(s.pos).add(_v.set(_v.x, Math.abs(_v.y) + 20, _v.z));
      } else cam.position.copy(s.pos).add(_v.applyQuaternion(s.q));
      cam.up.copy(WORLD_UP);
      cam.lookAt(s.pos);
    } else if (s.crashed) {
      // hold position, watch the fireball, drift back a little
      _v.copy(cam.position).sub(s.pos);
      _v.y += dt * 6;
      cam.position.copy(s.pos).addScaledVector(_v, 1 + dt * 0.08);
      cam.up.lerp(WORLD_UP, Math.min(1, dt * 3));
      cam.lookAt(s.pos);
    } else if (s.cockpit) {
      cam.position.set(...eye).applyQuaternion(s.q).add(s.pos);
      // the head looks at the aim (mouse flying works like the chase camera);
      // flying the jet directly (arrows / touch: the aim is the nose), the view
      // is simply the jet's and rolls with it
      const mouseAim = s.locked && !s.keyboardFlying && !touch;
      _up.set(0, 1, 0).applyQuaternion(s.q);
      _v2.copy(WORLD_UP).lerp(_up, mouseAim ? AIM.cockpitRoll : 1).normalize();
      _camM.lookAt(s.aim, _v.set(0, 0, 0), _v2);
      _dq.setFromRotationMatrix(_camM);
      if (!s.camInit || !s.cockpitCam) s.camQ.copy(_dq);
      else s.camQ.slerp(_dq, Math.min(1, dt * 12));
      s.cockpitCam = true;
      cam.quaternion.copy(s.camQ).multiply(Q_FLIP);
      const sh = shakeAmt * 0.012 + Math.max(0, s.g - 5) * 0.0006;
      cam.position.x += (Math.random() - 0.5) * sh;
      cam.position.y += (Math.random() - 0.5) * sh;
    } else {
      s.cockpitCam = false;
      // the camera looks along the aim; the jet chases it through the frame
      // (touch: the aim is the nose, so it simply follows behind)
      _camM.lookAt(s.aim, _v.set(0, 0, 0), WORLD_UP);
      _dq.setFromRotationMatrix(_camM);
      if (!s.camInit) {
        s.camQ.copy(_dq);
      } else {
        s.camQ.slerp(_dq, Math.min(1, dt * 7));
      }
      _v.set(0, 3.9, -17.5 - s.ab * 2.5).applyQuaternion(s.camQ);
      _camPos.copy(s.pos).add(_v);
      // don't dip under the street
      _camPos.y = Math.max(_camPos.y, 1.5);
      _camPos.x += (Math.random() - 0.5) * shakeAmt;
      _camPos.y += (Math.random() - 0.5) * shakeAmt;
      _camPos.z += (Math.random() - 0.5) * shakeAmt;
      if (!s.camInit) {
        cam.position.copy(_camPos);
        s.camInit = true;
      } else {
        cam.position.lerp(_camPos, Math.min(1, dt * 12));
      }
      clearChaseView(s.pos, cam.position, cand);
      // partial roll follow
      // a little of the jet's bank leaks into the horizon for feel
      _v2.copy(WORLD_UP).lerp(_up, 0.22).normalize();
      cam.up.copy(_v2);
      _v.set(0, 0, 1).applyQuaternion(s.camQ);
      _look.copy(s.pos).addScaledVector(_v, 22).addScaledVector(WORLD_UP, 1.2);
      cam.lookAt(_look);
    }
    for (let i = 0; i < ribbonList.length; i++) ribbonList[i].update(dt, cam.position);

    // ---- screen reticles: where the mouse aims (circle) and where the nose points (cross) ----
    {
      const r = reticle.current;
      const showAim = started && !photo && !s.crashed && !s.keyboardFlying && !touch && s.locked;
      cam.updateMatrixWorld();
      placeReticle(r?.aim ?? null, cam, s.aim, showAim);
      // the nose cross in the cockpit too: the view is the aim's, the jet catches up to it
      placeReticle(r?.nose ?? null, cam, _fwd, started && !photo && !s.crashed && (!s.cockpit || showAim));
    }

    const baseFov = s.cockpit && !s.crashed ? 68 : 60;
    const targetFov = baseFov + Math.min(s.speed, 220) * 0.045 + s.ab * 9 + s.prox * 5;
    cam.fov += (targetFov - cam.fov) * Math.min(1, 4 * dt);
    cam.near = 0.2;
    cam.far = 4500;
    cam.updateProjectionMatrix();

    const activity = flight.current.active;
    const nextGate = activity?.route.gates[activity.run?.next ?? 0];

    // ---- in-cockpit HUD data (30 Hz is plenty) ----
    s.hudCanvasT += dt;
    if (s.cockpit && s.hudCanvasT > 1 / 30) {
      s.hudCanvasT = 0;
      const h = hudData.current;
      h.pitch = THREE.MathUtils.radToDeg(Math.asin(THREE.MathUtils.clamp(_fwd.y, -1, 1)));
      // roll: angle of the right wing below the horizon
      h.roll = Math.atan2(-_right.y, _up.y);
      h.heading = (THREE.MathUtils.radToDeg(Math.atan2(_fwd.x, -_fwd.z)) + 360) % 360;
      h.speed = s.speed * 3.6;
      h.alt = s.pos.y;
      h.g = s.g;
      h.throttle = s.throttle;
      h.ab = s.ab > 0.5;
      h.mach = s.speed / 340;
      h.cueX = NaN;
      h.cueY = NaN;
      const r = nextGate;
      if (r) {
        _v.set(r.x - s.pos.x, r.y - s.pos.y, r.z - s.pos.z);
        _v.applyQuaternion(_qInv.copy(s.q).invert());
        h.cueX = THREE.MathUtils.radToDeg(Math.atan2(eye[0] - _v.x, _v.z));
        h.cueY = THREE.MathUtils.radToDeg(Math.atan2(_v.y - eye[1], _v.z));
      }
    }

    const cue = cueRef.current;
    if (cue) {
      if (started && !photo && !s.crashed && nextGate) placeGateCue(cue, cam, nextGate);
      else cue.style.visibility = "hidden";
    }

    const warning = warningRef.current;
    if (warning) {
      const visibility = started && !photo && !s.crashed && s.edgeReturn ? "visible" : "hidden";
      if (warning.style.visibility !== visibility) warning.style.visibility = visibility;
    }

    // ---- DOM HUD 10 Hz ----
    s.hudT += dt;
    if (s.hudT > 0.1) {
      s.hudT = 0;
      const { active: activity, result } = flight.current;
      const run = activity?.run;
      const nh: Hud = {
        speed: Math.round(s.speed * 3.6),
        alt: Math.round(s.pos.y),
        throttle: Math.round(s.throttle * 100) / 100,
        crashed: s.crashed,
        cockpit: s.cockpit,
        score: s.score,
        route: activity ? { route: activity.route, run: run ? { ...run, elapsed: Math.round(run.elapsed * 10) / 10 } : null } : null,
        result,
        lowPass: s.lowPassT > 0.3,
        afterburner: s.ab > 0.5,
        bannerId: s.bannerT > 0 ? s.bannerId : 0,
        bannerText: s.bannerText,
        stall: s.stall,
        g: Math.round(s.g * 10) / 10,
      };
      const key = `${nh.speed}|${nh.alt}|${nh.throttle}|${nh.crashed}|${nh.cockpit}|${nh.score}|${activity?.route.id}|${run?.next}|${run?.hits}|${run?.combo}|${nh.route?.run?.elapsed}|${nh.lowPass}|${nh.afterburner}|${nh.bannerId}|${nh.stall}|${nh.g}`;
      if (key !== s.lastHud || result !== s.lastRouteResult) {
        s.lastHud = key;
        s.lastRouteResult = result;
        onHud(nh);
      }
    }

    function step(h: number, seconds: number) {
      const stt = st.current;
      if (virtualThrottle.value !== null) {
        // on-screen lever: the lever is the throttle
        stt.throttle += (virtualThrottle.value - stt.throttle) * Math.min(1, 6 * h);
      } else {
        if (k.has("KeyW")) stt.throttle = Math.min(1, stt.throttle + 0.45 * h);
        if (k.has("KeyS")) stt.throttle = Math.max(0, stt.throttle - 0.55 * h);
      }
      const abNow = (k.has("ShiftLeft") || k.has("ShiftRight") || virtualThrottle.ab) && stt.throttle > 0.5;
      const targetSpeed = getTargetSpeed(stt.throttle, abNow);
      const authority = THREE.MathUtils.clamp(stt.speed / 70, 0.3, 1.1);

      // Only look for a return within reach of the edge on the upcoming turn.
      const turnSpeed = Math.max(stt.speed, (stt.speed + targetSpeed) / 2);
      const turnRadius = turnSpeed / RETURN_TURN_RATE;
      const rollIn = turnSpeed * 0.6;
      const climbHeight = Math.max(0, returnAltitude - stt.pos.y);
      const climbRun = getReturnClimbRun(climbHeight, turnSpeed);
      const { x, z } = stt.pos;
      const clearX = returnBoundary - Math.abs(x);
      const clearZ = returnBoundary - Math.abs(z);
      let headingError = 0;
      if (stt.edgeReturn || Math.min(clearX, clearZ) < 2 * turnRadius + rollIn + climbRun + RETURN_BUFFER) {
        _fwd.set(0, 0, 1).applyQuaternion(stt.q);
        const heading = Math.atan2(_fwd.x, _fwd.z);
        const target = Math.atan2(-x, -z);
        headingError = Math.atan2(Math.sin(target - heading), Math.cos(target - heading));
        if (!stt.edgeReturn) {
          const turn = Math.sign(headingError);
          // Budget a straight climb above the rooftops before the turn cuts across streets.
          if (shouldStartReturn(x, z, clearX, clearZ, heading, turn, turnRadius, rollIn + climbRun)) {
            stt.edgeReturn = turn;
            stt.returnClimbHeading = climbHeight > 0 ? heading : null;
            stt.barrelT = 0;
          }
        }
        if (stt.returnClimbHeading !== null) {
          if (climbHeight === 0) {
            stt.returnClimbHeading = null;
            stt.edgeReturn = Math.sign(headingError) || stt.edgeReturn;
          } else {
            const climbError = stt.returnClimbHeading - heading;
            headingError = Math.atan2(Math.sin(climbError), Math.cos(climbError));
          }
        }
      }

      // Stick: manual controls and mouse aim yield to the return controller.
      let sx = 0;
      let sy = 0;
      if (k.has("ArrowLeft")) sx -= 1;
      if (k.has("ArrowRight")) sx += 1;
      if (k.has("ArrowUp")) sy += 1;
      if (k.has("ArrowDown")) sy -= 1;
      const returning = stt.edgeReturn !== 0;
      stt.keyboardFlying = !returning && (sx !== 0 || sy !== 0);
      if (returning) {
        _up.set(0, 1, 0).applyQuaternion(stt.q);
        _right.set(-1, 0, 0).applyQuaternion(stt.q);
        const bank = Math.atan2(-_right.y, _up.y);
        const pitch = Math.asin(THREE.MathUtils.clamp(_fwd.y, -1, 1));
        const climbing = stt.returnClimbHeading !== null;
        const turnError = Math.abs(headingError) > 2.6 ? stt.edgeReturn * Math.abs(headingError) : headingError;
        const maxBank = 0.73 * Math.min(1, stt.speed / 65);
        const bankTarget = climbing ? 0 : THREE.MathUtils.clamp(-turnError * 1.2, -maxBank, maxBank);
        const bankError = THREE.MathUtils.euclideanModulo(bankTarget - bank + Math.PI, 2 * Math.PI) - Math.PI;
        sx = bankError * 2.1;
        stt.yawAuto = THREE.MathUtils.clamp(-turnError * 1.4, -0.75, 0.75);
        const turnPitch = (0.55 * stt.yawAuto + 0.85 * Math.sin(bank) * Math.max(0, _up.y)) *
          Math.tan(THREE.MathUtils.clamp(bank, -maxBank, maxBank));
        const stallPitch = Math.max(0, 1 - stt.speed / 38) * 1.3;
        const pitchTarget = climbing ? Math.min(RETURN_CLIMB_PITCH, 0.18 + climbHeight * 0.012) : 0;
        sy = (pitchTarget - pitch) * 2.1 + (turnPitch + stallPitch) / (1.25 * authority);
        stt.lastBank = bank;
        stt.lastPitch = pitch;
        stt.aim.lerp(_fwd, 1 - Math.exp(-5 * h)).normalize();
        if (!climbing && Math.abs(headingError) < 0.1 && Math.abs(bank) < 0.12 && stt.aim.dot(_fwd) > 0.997) {
          stt.edgeReturn = 0;
          stt.lastRollErr = 0;
          stt.lastPitchErr = 0;
        }
      } else if (touch && !stt.keyboardFlying) {
        // on-screen stick: hold a bank angle and a climb angle (TOUCH_FLY)
        _fwd.set(0, 0, 1).applyQuaternion(stt.q);
        _up.set(0, 1, 0).applyQuaternion(stt.q);
        _right.set(-1, 0, 0).applyQuaternion(stt.q);
        const bank = Math.atan2(-_right.y, _up.y); // + = rolled right
        const pitch = Math.asin(THREE.MathUtils.clamp(_fwd.y, -1, 1));
        const vx = virtualStick.active ? virtualStick.x : 0;
        const vy = virtualStick.active ? virtualStick.y : 0;
        const tx = stickAxis(vx);
        const ty = stickAxis(vy);
        const bankRate = (bank - stt.lastBank) / h;
        const pitchRate = THREE.MathUtils.clamp((pitch - stt.lastPitch) / h, -4, 4);
        stt.lastBank = bank;
        stt.lastPitch = pitch;
        if (vy > TOUCH_FLY.rim) {
          // rim, up: keep pulling round (bank is meaningless going vertical: just stop any roll)
          sy = 1;
          sx = -THREE.MathUtils.clamp(bankRate, -6, 6) * TOUCH_FLY.rollDamp;
        } else {
          const bankT = Math.abs(vx) > TOUCH_FLY.rim ? Math.sign(vx) * TOUCH_FLY.hardBank : tx * TOUCH_FLY.maxBank;
          let bankErr = bankT - bank;
          bankErr = Math.atan2(Math.sin(bankErr), Math.cos(bankErr));
          sx = bankErr * TOUCH_FLY.rollGain - THREE.MathUtils.clamp(bankRate, -6, 6) * TOUCH_FLY.rollDamp;
          const pitchT = vy < -TOUCH_FLY.rim ? -TOUCH_FLY.steepDive : ty * (ty > 0 ? TOUCH_FLY.climb : TOUCH_FLY.dive);
          sy = ((pitchT - pitch) * TOUCH_FLY.pitchGain - pitchRate * TOUCH_FLY.pitchDamp) / Math.max(0.4, Math.cos(bank));
          // rim, sideways: once it's banked over, pull hard — that's what makes the turn tight
          if (Math.abs(vx) > TOUCH_FLY.rim) {
            const w = THREE.MathUtils.smoothstep(Math.abs(bank), THREE.MathUtils.degToRad(50), THREE.MathUtils.degToRad(75));
            sy += (Math.max(sy, TOUCH_FLY.hardPull) - sy) * w;
          }
          // upside down (coming out of a loop): no hard pull (it would aim at the ground) until the roll has the canopy up
          if (Math.cos(bank) < -0.1) sy = THREE.MathUtils.clamp(sy, -0.2, 0.2);
        }
        stt.yawAuto = 0;
      } else if (!stt.keyboardFlying) {
        _fwd.set(0, 0, 1).applyQuaternion(stt.q);
        _up.set(0, 1, 0).applyQuaternion(stt.q);
        _right.set(-1, 0, 0).applyQuaternion(stt.q);
        _qInv.copy(stt.q).invert();
        _local.copy(stt.aim).applyQuaternion(_qInv); // +z ahead, +y canopy, -x right
        const off = Math.acos(THREE.MathUtils.clamp(_local.z, -1, 1));
        const pitchErr = Math.atan2(_local.y, Math.max(0.05, _local.z));
        // roll so the target sits "above the canopy"; if it's mostly below, push instead
        let rollErr = Math.atan2(-_local.x, _local.y);
        if (_local.y < 0 && Math.abs(_local.x) < -_local.y * 0.6) rollErr = Math.atan2(-_local.x, -_local.y);
        const bank = Math.atan2(-_right.y, _up.y);
        // rudder held: no banking, wings level while the rudder brings the nose round
        const w = stt.rudder ? 0 : THREE.MathUtils.smoothstep(off, AIM.bankStart, AIM.bankFull);
        // near the target: wings level + rudder does the fine work
        const levelErr = -bank;
        const rollTarget = w * rollErr + (1 - w) * levelErr;
        const rollRate = (rollTarget - stt.lastRollErr) / h;
        stt.lastRollErr = rollTarget;
        const pitchRate = (pitchErr - stt.lastPitchErr) / h;
        stt.lastPitchErr = pitchErr;
        sx = AIM.rollGain * rollTarget + AIM.rollDamp * THREE.MathUtils.clamp(rollRate, -4, 4) * 0.1;
        sy = AIM.pitchGain * pitchErr + AIM.pitchDamp * THREE.MathUtils.clamp(pitchRate, -4, 4) * 0.1;
        // don't pull hard while still rolling towards a big lateral target
        sy *= 1 - 0.6 * w * THREE.MathUtils.smoothstep(Math.abs(rollErr), 0.5, 1.4);
        const yawErr = Math.atan2(-_local.x, Math.max(0.05, _local.z));
        stt.yawAuto = THREE.MathUtils.clamp(yawErr * AIM.yawGain * (1 - w), -1, 1);
      } else {
        stt.yawAuto = 0;
      }
      sx = THREE.MathUtils.clamp(sx, -1, 1);
      sy = THREE.MathUtils.clamp(sy, -1, 1);
      stt.stickX += (sx - stt.stickX) * Math.min(1, 9 * h);
      stt.stickY += (sy - stt.stickY) * Math.min(1, 9 * h);
      const rudderInput = returning ? 0 : (k.has("KeyD") ? 1 : 0) - (k.has("KeyA") ? 1 : 0);
      const yawIn = THREE.MathUtils.clamp(rudderInput + stt.yawAuto, -1, 1);
      stt.yawIn += (yawIn - stt.yawIn) * Math.min(1, 8 * h);

      let rollRight = stt.stickX * 3.3 * authority;
      let pitchUp = stt.stickY * 1.25 * authority;
      let yawRight = stt.yawIn * 0.55;

      _fwd.set(0, 0, 1).applyQuaternion(stt.q);
      _up.set(0, 1, 0).applyQuaternion(stt.q);
      _right.set(-1, 0, 0).applyQuaternion(stt.q);

      if (stt.barrelT > 0) {
        stt.barrelT -= h;
        rollRight = stt.barrelDir * ((Math.PI * 2) / 1.0);
        pitchUp += 0.35;
      } else if (stt.keyboardFlying && Math.abs(stt.stickX) < 0.05 && _up.y > 0) {
        // hands off: gently roll wings level
        rollRight += _right.y * 1.7;
      }
      // bank -> the nose comes around (lift vector tilted)
      yawRight += -_right.y * 0.85 * Math.min(1, stt.speed / 60) * Math.max(0, _up.y);

      stt.stall = stt.speed < 38;
      if (stt.stall) pitchUp -= (1 - stt.speed / 38) * 1.3;

      _beforeTurn.copy(stt.q);
      _eul.set(-pitchUp * h, -yawRight * h, rollRight * h, "XYZ");
      _dq.setFromEuler(_eul);
      stt.q.multiply(_dq).normalize();

      // g-load (arcade-scaled so a hard pull reads ~9 g)
      const gRaw = _up.y + (pitchUp * stt.speed) / 9.81 * 0.45;
      stt.g += (THREE.MathUtils.clamp(gRaw, -3, 9.9) - stt.g) * Math.min(1, 10 * h);

      // speed: thrust vs drag, gravity along the flight path, bleed in hard turns
      stt.speed += (targetSpeed - stt.speed) * Math.min(1, (abNow ? 0.9 : 0.45) * h);
      _fwd.set(0, 0, 1).applyQuaternion(stt.q);
      stt.speed -= 9.8 * _fwd.y * 0.6 * h;
      stt.speed -= Math.abs(pitchUp) * stt.speed * 0.035 * h;
      stt.speed = THREE.MathUtils.clamp(stt.speed, 15, MAX_FLIGHT_SPEED);

      _beforeMove.copy(stt.pos);
      stt.pos.addScaledVector(_fwd, stt.speed * h);

      // Safety limit; the return controller steers before the jet reaches it.
      stt.pos.x = THREE.MathUtils.clamp(stt.pos.x, -returnBoundary - 5, returnBoundary + 5);
      stt.pos.z = THREE.MathUtils.clamp(stt.pos.z, -returnBoundary - 5, returnBoundary + 5);
      if (stt.pos.y > 600) {
        stt.pos.y = 600;
        stt.q.multiply(_dq.setFromAxisAngle(_v.set(1, 0, 0), 0.5 * h)).normalize();
      }

      // ---- collisions: probes on the airframe vs building volumes / ground ----
      let impact = NO_HIT;
      for (const pr of plane.collision) {
        _probeStart.set(pr[0], pr[1], pr[2]).applyQuaternion(_beforeTurn).add(_beforeMove);
        _p.set(pr[0], pr[1], pr[2]).applyQuaternion(stt.q).add(stt.pos);
        impact = Math.min(impact, sweepGround(_probeStart.y, _p.y));
        impact = Math.min(impact, sweepBuildings(_probeStart, _p, pr[3], cand, Math.min(1, impact)));
        impact = Math.min(impact, city.sweepBridge(
          _probeStart.x, _probeStart.y, _probeStart.z,
          _p.x - _probeStart.x, _p.y - _probeStart.y, _p.z - _probeStart.z,
          pr[3], Math.min(1, impact),
        ));
        if (impact === 0) break;
      }
      if (impact !== NO_HIT) {
        stt.pos.lerp(_beforeMove, 1 - impact);
        stt.q.slerp(_beforeTurn, 1 - impact);
        crash();
        return;
      }

      // low pass bonus
      if (stt.pos.y < 28) {
        stt.lowPassT += h;
        stt.lowPassAcc += 18 * h * (abNow ? 1.5 : 1);
        if (stt.lowPassAcc >= 10) {
          stt.score += 10;
          trackScore(stt.score);
          stt.lowPassAcc -= 10;
        }
      } else {
        stt.lowPassT = 0;
      }

      const crossing = advanceRouteFlight(flight.current, _beforeMove, stt.pos, seconds);
      if (!crossing) return;
      const { gate, points, combo, skipped } = crossing;
      if (points) {
        stt.score += points;
        trackScore(stt.score);
        banner(skipped ? `Halka atlandı · +${points} · ×1` : `+${points} · ×${combo}`);
        _v.set(gate.x, gate.y, gate.z);
        for (let p = 0; p < 24; p++) {
          _v2.set((Math.random() - 0.5) * 30, (Math.random() - 0.5) * 30, (Math.random() - 0.5) * 30);
          sparks.current?.emit(_v, _v2, { life: 0.7, size: 2.5, color: "#7dd3fc", grow: 1 });
        }
      } else {
        banner("Halka kaçtı · Kombo sıfırlandı");
      }
    }
  });

  const night = PRESETS[PRESET].night;
  return (
    <>
      <WorldAtmosphere preset={PRESET} focus={focus} shadowSize={250} />
      <FlightCity city={city} night={night} />
      <group ref={jet}>
        <Aircraft planeId={planeId} controls={controls} activePlane={activePlane} />
        <group ref={cockpitRig}>
          <Cockpit data={hudData} active={controls} />
        </group>
      </group>
      <primitive object={ribbons.tipL.mesh} />
      <primitive object={ribbons.tipR.mesh} />
      <primitive object={ribbons.lerxL.mesh} />
      <primitive object={ribbons.lerxR.mesh} />
      <RouteGates flight={flight} visible={started && !photo} />
      <Particles ref={sparks} count={300} gravity={0} drag={1.5} blending={THREE.AdditiveBlending} life={0.8} />
      <Explosion ref={boom} />
      <WorldEffects preset={PRESET} started={started} />
    </>
  );
}

export default function F16({ started, planeId = DEFAULT_PLANE, previewCamera }: {
  started: boolean;
  planeId?: PlaneId;
  previewCamera?: PreviewCamera;
}) {
  const [hud, setHud] = useState<Hud>({
    speed: 0,
    alt: 0,
    throttle: 0,
    crashed: false,
    cockpit: false,
    score: 0,
    route: null,
    result: null,
    lowPass: false,
    afterburner: false,
    bannerId: 0,
    bannerText: "",
    stall: false,
    g: 1,
  });
  const photoMode = useMemo(() => readPhoto() !== null, []);
  const showHud = started || !previewCamera || photoMode;
  const touch = useIsTouch();
  const reticle = useRef<{ aim: HTMLDivElement | null; nose: HTMLDivElement | null }>({ aim: null, nose: null });
  const warningRef = useRef<HTMLDivElement>(null);
  const cueRef = useRef<HTMLDivElement>(null);
  const { route: activity, result } = hud;
  const route = activity?.route;
  const run = activity?.run;
  const medal = result?.kind === "finish" && result.run ? routeMedal(result.route, result.run) : null;
  const showFlight = started && !photoMode;
  const routeToggle = touch ? "Rota düğmesi" : "F";
  const [locked, setLocked] = useState(false);
  // touch: the how-to line only for the first seconds of play
  const [hintGone, setHintGone] = useState(false);
  useEffect(() => {
    if (!started) return;
    const t = setTimeout(() => setHintGone(true), 9000);
    return () => clearTimeout(t);
  }, [started]);
  useEffect(() => {
    const on = () => setLocked(!!document.pointerLockElement);
    document.addEventListener("pointerlockchange", on);
    return () => document.removeEventListener("pointerlockchange", on);
  }, []);
  // the 3D tree must not re-render with every HUD update (≈10×/s)
  const dpr = useCanvasDpr();
  const frameloop = useSceneFrameloop();
  const scene = useMemo(() => (
    <F16Scene started={started} planeId={planeId} previewCamera={previewCamera} onHud={setHud} reticle={reticle} warningRef={warningRef} cueRef={cueRef} />
  ), [started, planeId, previewCamera, setHud]);
  return (
    <div className="absolute inset-0">
      {/* reticles are positioned every frame from the scene (see F16Scene) */}
      <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden">
        <div ref={cueRef} aria-hidden className="invisible absolute left-0 top-0 rounded-full border border-white/50 bg-slate-950/80 p-1 text-sky-200">
          <ChevronUp className="size-6" strokeWidth={3} />
        </div>
        <div
          ref={(el) => {
            reticle.current.aim = el;
          }}
          className="absolute left-0 top-0 opacity-0"
        >
          <div className="-translate-x-1/2 -translate-y-1/2 size-9 rounded-full border-2 border-white/90 shadow-[0_0_0_1px_rgba(0,0,0,0.25)]" />
        </div>
        <div
          ref={(el) => {
            reticle.current.nose = el;
          }}
          className="absolute left-0 top-0 opacity-0"
        >
          <div className="relative -translate-x-1/2 -translate-y-1/2 size-5">
            <span className="absolute left-1/2 top-0 h-full w-[2px] -translate-x-1/2 bg-[#ffd400] shadow-[0_0_0_1px_rgba(0,0,0,0.3)]" />
            <span className="absolute top-1/2 left-0 w-full h-[2px] -translate-y-1/2 bg-[#ffd400] shadow-[0_0_0_1px_rgba(0,0,0,0.3)]" />
          </div>
        </div>
      </div>
      <Canvas shadows="percentage" frameloop={frameloop} dpr={dpr} gl={CANVAS_GL} resize={CANVAS_RESIZE} camera={{ fov: 62, near: 0.2, far: 4500 }}>
        {scene}
      </Canvas>
      {showHud && <HudStack>
        <HudStat label="Skor" value={`${hud.score}`} accent={ACCENT} />
        <HudStat
          label="Hız"
          value={`${hud.speed} km/h`}
          accent="#14141f"
          sub={hud.afterburner ? "AFTERBURNER" : hud.stall ? "STALL!" : hud.g >= 4 ? `${hud.g.toFixed(1)} G` : undefined}
        />
        <HudStat label="İrtifa" value={`${hud.alt} m`} accent={hud.lowPass ? "#f97316" : "#6b6880"} sub={hud.lowPass ? "alçak uçuş bonusu" : undefined} />
        {/* touch: the throttle lever shows it */}
        {!touch && <HudBar label="Gaz" value={hud.throttle} accent="#f97316" />}
      </HudStack>}
      {showFlight && route && (
        <div className="hud-avoid-song pointer-events-none absolute inset-x-0 top-16 flex justify-center px-2 text-white min-[1000px]:top-4 short:top-12">
          <div className="rounded-xl border border-white/25 bg-slate-950/85 px-3 py-1.5 text-center shadow-lg">
            {run ? (
              <>
                <div className="flex items-baseline justify-center gap-3 text-xs font-semibold tabular-nums">
                  <span className="hidden text-sky-200 sm:inline short:hidden">{route.name}</span>
                  <span className="text-base font-extrabold">{run.elapsed.toFixed(1)} sn</span>
                  <span>{run.hits}/{route.gates.length} halka</span>
                  <span className={run.combo > 1 ? "text-amber-300" : "text-sky-200"}>Kombo {run.combo ? `×${run.combo}` : "—"}</span>
                </div>
                <div className="flex justify-center gap-3 text-[10px] font-semibold tabular-nums">
                  <span className="text-amber-300">Altın {route.targets[0]} sn</span>
                  <span className="text-slate-200">Gümüş {route.targets[1]} sn</span>
                  <span className="text-orange-300">Bronz {route.targets[2]} sn</span>
                </div>
              </>
            ) : <p className="text-xs font-semibold text-amber-200">{route.name} · Başlangıç halkasından geç</p>}
          </div>
        </div>
      )}
      {showHud && hud.bannerId > 0 && <HudBanner keyId={hud.bannerId} text={hud.bannerText} accent="#0ea5e9" />}
      {started && !photoMode && <HudEdge show={false} visibilityRef={warningRef} text="Şehrin sınırı, uçak geri dönüyor." />}
      {showHud && hud.crashed && !photoMode && (
        <HudModal
          title="Çakıldın!"
          accent="#e11d48"
          lines={[`Skor: ${hud.score}`, "Otomatik yeniden başlatılıyor…"]}
          hint={touch ? "Sıfırla: hemen başlat" : "R: hemen başlat"}
          tone="danger"
        />
      )}
      {showFlight && result && (
        <div className="hud-avoid-song pointer-events-none absolute inset-x-0 top-16 z-10 flex justify-center px-2 min-[1000px]:top-4 short:top-12">
          <section role="status" aria-label="Rota sonucu" className="rounded-xl border border-white/25 bg-slate-950/90 px-4 py-2 text-center text-white shadow-lg">
            <p className="text-xs font-semibold text-sky-200">{result.route.name}</p>
            <p className="flex items-center justify-center gap-1.5 text-sm font-extrabold">
              {medal && <MedalIcon aria-hidden className={`size-4 ${medal === "altın" ? "text-amber-300" : medal === "gümüş" ? "text-slate-200" : "text-orange-300"}`} />}
              {medal === "altın" ? "Altın Madalya" : medal === "gümüş" ? "Gümüş Madalya" : medal === "bronz" ? "Bronz Madalya" :
                result.kind === "cancel" ? "Rota iptal edildi" : result.kind === "crash" ? "Rota yarıda kaldı" : "Madalya alınamadı"}
            </p>
            {result.run && <p className="text-xs tabular-nums text-slate-200">{result.run.elapsed.toFixed(2)} sn · {result.run.hits}/{result.route.gates.length} halka · En iyi kombo ×{result.run.bestCombo}</p>}
          </section>
        </div>
      )}
      {showFlight && !hud.crashed && !locked && (
        <HudCenter text="Ekrana tıkla, fareyle nişan al: uçak beyaz halkaya döner. Esc ile bırak." className="top-32! narrow:px-4" />
      )}
      {showFlight && !hud.crashed && (!touch || !hintGone || !!activity) && (
        <HudHint
          text={activity ? `${routeToggle}: rotayı iptal et · C: kokpit · R: baştan uç` : "Sarı halkadan geç veya F ile en yakın rotayı işaretle · C: kokpit · R: baştan uç"}
          touchText={activity ? `${routeToggle}: rotayı iptal et` : "Sarı halkadan geç veya Rota düğmesiyle en yakın rotayı işaretle"}
        />
      )}
    </div>
  );
}
