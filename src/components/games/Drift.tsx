"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import City from "./shared/City";
import Car, { CarHandle } from "./shared/Car";
import { generateCity, mulberry32, clampToPlayArea, distanceToEdge, BOUNDARY_WARN } from "./shared/cityGen";
import { WorldAtmosphere, WorldEffects, CANVAS_GL, CANVAS_RESIZE, PRESETS, useCanvasDpr, useSceneFrameloop } from "./shared/World";
import { useKeys, makeEdge } from "./shared/useKeys";
import { isTouchDevice, virtualSteer } from "./shared/input";
import { useTouchPrefs } from "./shared/touchPrefs";
import { makeEngineState, stepDrift, stepEngine, TYRE, type DriftBody } from "./cars/driftPhysics";
import Particles, { type ParticleHandle } from "./shared/Particles";
import TireSmoke, { type SmokeHandle } from "./cars/TireSmoke";
import TrafficFleet, { type FleetCar } from "./cars/TrafficFleet";
import { buildCar, type CarType } from "./cars/carGeometry";
import { TRAFFIC_PAINTS } from "./cars/carMaterials";
import { ROUTE_GAP, STALL_D, STALL_N, STALL_W, STALL_X0, ROW_Z0 } from "./cars/plaza";
import { HudStack, HudStat, HudCenter, HudBanner, HudHint, HudEdge } from "./shared/GameHud";
import { buildTrack, collideBlocks, BoxGrid, type Box, type Push, type Track } from "./drift/route";
import TrackProps, { type CarProbe } from "./drift/Track";
import Plaza, { MASTS } from "./drift/Plaza";
import SkidMarks, { type SkidEmit } from "./drift/SkidMarks";
import LightTrails, { type TrailEmit } from "./drift/LightTrails";
import SpeedLines, { type SpeedLineState } from "./drift/SpeedLines";
import { DriftAudio } from "./drift/driftAudio";
import { CAM_LABELS, CAR_STYLES, DriftComboOverlay, MiniMap, QuickToolbar, TachCluster } from "./drift/DriftHud";
import { getGame } from "@/lib/games";
import { trackScore } from "@/lib/sessionScore";

const ACCENT = getGame("drift")!.accent;
const SUB = 1 / 120;
const WHEEL_R = 0.345;
const PRESET = "night" as const;
const DEG = Math.PI / 180;
/** car collision: two circles on the axles */
const AXLE = 1.25;
const CAR_R = 1.0;
/** a corner counts as drifted after this much drift time around it (s) */
const CORNER_MIN = 0.4;
const CORNER_ZONE = 40;
const LAP_BONUS = 1000;
const BANK_GRACE = 1.8;
/** on-screen wheel response: steer = slide^WHEEL_EXPO */
const WHEEL_EXPO = 1.6;

const _tmp = new THREE.Vector3();
const _tmp2 = new THREE.Vector3();
const _camPos = new THREE.Vector3();
const _look = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _right = new THREE.Vector3();
const _rw = [new THREE.Vector3(), new THREE.Vector3()];
const _push: Push = { x: 0, z: 0, depth: 0 };
const _nearPush: Push = { x: 0, z: 0, depth: 0 };
const _glowCol = new THREE.Color();
const _nitroCol = new THREE.Color("#00f0ff");

interface Hud {
  speed: number;
  rpm: number;
  gear: number;
  boost: number;
  nitro: number;
  nitroOn: boolean;
  drifting: boolean;
  chain: number;
  grace: number;
  mult: number;
  total: number;
  angle: number;
  bannerId: number;
  bannerText: string;
  bannerSub: string;
  gate: number;
  gates: number;
  lap: number;
  lapTime: number;
  best: number;
  navDeg: number;
  navDist: number;
  mapX: number;
  mapZ: number;
  mapH: number;
  camMode: number;
  styleIdx: number;
  muted: boolean;
  edge: boolean;
  tip: boolean;
  idle: boolean;
}

const HUD0: Hud = {
  speed: 0,
  rpm: 1150,
  gear: 1,
  boost: 0,
  nitro: 0.55,
  nitroOn: false,
  drifting: false,
  chain: 0,
  grace: 0,
  mult: 1,
  total: 0,
  angle: 0,
  bannerId: 0,
  bannerText: "",
  bannerSub: "",
  gate: 0,
  gates: 1,
  lap: 0,
  lapTime: 0,
  best: 0,
  navDeg: 0,
  navDist: 0,
  mapX: -60,
  mapZ: 0,
  mapH: Math.PI / 2,
  camMode: 0,
  styleIdx: 0,
  muted: false,
  edge: false,
  tip: true,
  idle: true,
};

interface SceneActions {
  cycleStyle: () => void;
  toggleMute: () => void;
}

function smoothAngle(cur: number, target: number, k: number) {
  let d = target - cur;
  d = Math.atan2(Math.sin(d), Math.cos(d));
  return cur + d * k;
}

const fmtTime = (t: number) => {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s < 10 ? "0" : ""}${s.toFixed(1)}`;
};

/* ---------- main scene ---------- */
function DriftScene({
  started,
  track,
  onHud,
  actionsRef,
}: {
  started: boolean;
  track: Track;
  onHud: (h: Hud) => void;
  actionsRef: React.RefObject<SceneActions | null>;
}) {
  const city = useMemo(
    () =>
      generateCity({
        blocks: 10,
        blockSize: 60,
        roadWidth: 24,
        seed: 3,
        maxHeight: 70,
        plazaBlocks: 2,
        towerChance: 0.1,
      }),
    []
  );
  const plazaHalf = (city.plaza?.w ?? 168) / 2 - city.roadWidth / 2;

  // parked cars: along the route's curbs + a few in the plaza stalls (lights off)
  const parked = useMemo<FleetCar[]>(() => {
    const r = mulberry32(4242);
    const types: CarType[] = ["sedan", "sedan", "hatch", "hatch", "suv", "suv", "van"];
    const paint = () => new THREE.Color(TRAFFIC_PAINTS[Math.floor(r() * TRAFFIC_PAINTS.length)]);
    const out: FleetCar[] = [];
    for (const s of track.parked) {
      out.push({ type: types[Math.floor(r() * types.length)], color: paint(), x: s.x, y: 0, z: s.z, rotY: s.rotY, visible: true });
    }
    for (const sgn of [1, -1])
      for (const row of [0, 1]) {
        for (let i = 0; i < STALL_N; i++) {
          const x = STALL_X0 + (i + 0.5) * STALL_W;
          if (sgn > 0 && Math.abs(x) < ROUTE_GAP + 1.5) continue;
          if (r() > 0.2) continue;
          const zc = sgn * (ROW_Z0 + STALL_D * (row + 0.5));
          const rotY = (row === 0) === sgn > 0 ? 0 : Math.PI;
          out.push({
            type: types[Math.floor(r() * types.length)],
            color: paint(),
            x: x + (r() - 0.5) * 0.25,
            y: 0,
            z: zc + (r() - 0.5) * 0.3,
            rotY: rotY + (r() - 0.5) * 0.05,
            visible: true,
          });
        }
      }
    return out;
  }, [track]);

  // solid obstacles (blocks are handled analytically in collideBlocks)
  const wallObstacles = useMemo(() => new BoxGrid(track.colliders), [track]);
  const obstacles = useMemo(() => {
    const out: Box[] = [...track.colliders];
    const box = (x: number, z: number, w: number, d: number) => out.push({ minX: x - w / 2, minZ: z - d / 2, maxX: x + w / 2, maxZ: z + d / 2 });
    for (const [x, z] of MASTS) box(x, z, 1.0, 1.0);
    for (const c of parked) {
      const g = buildCar(c.type, 0);
      const flip = Math.abs(Math.sin(c.rotY)) > 0.7;
      box(c.x, c.z, flip ? g.spec.L : g.spec.W, flip ? g.spec.W : g.spec.L);
    }
    return new BoxGrid(out);
  }, [track, parked]);

  const debugCam = useMemo(
    () => (typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("cam") : null),
    []
  );

  const keys = useKeys();
  const touch = useMemo(() => isTouchDevice(), []);
  const edge = useMemo(() => makeEdge(), []);
  const car = useRef<CarHandle>(null);
  const smoke = useRef<SmokeHandle>(null);
  const sparks = useRef<ParticleHandle>(null);
  const skid = useRef<SkidEmit>({ active: false, pts: [new THREE.Vector3(), new THREE.Vector3()], strength: 0 });
  const trail = useRef<TrailEmit>({ active: false, pts: [new THREE.Vector3(), new THREE.Vector3()], intensity: 0, nitro: false, reset: 0 });
  const speedLines = useRef<SpeedLineState>({ intensity: 0, nitro: false });
  const focus = useRef<THREE.Vector3>(new THREE.Vector3(track.start.x, 0, track.start.z));
  const nextGate = useRef(0);
  const conesReset = useRef(0);
  const audioRef = useRef<DriftAudio | null>(null);

  const st = useRef({
    body: { vF: 0, vR: 0, yawRate: 0, steer: 0, aLong: 0 } as DriftBody,
    engine: makeEngineState(),
    pos: new THREE.Vector3(track.start.x, 0, track.start.z),
    prevPos: new THREE.Vector3(track.start.x, 0, track.start.z),
    stepPrev: new THREE.Vector3(track.start.x, 0, track.start.z),
    rPos: new THREE.Vector3(),
    prevHeading: track.start.heading,
    vel: new THREE.Vector3(),
    heading: track.start.heading,
    yawRate: 0,
    steer: 0,
    vFPrev: 0,
    aLong: 0,
    aLat: 0,
    roll: 0,
    rollV: 0,
    pitch: 0,
    pitchV: 0,
    nitro: 0.55,
    nitroOn: false,
    driftTime: 0,
    chain: 0,
    bankTimer: 0,
    total: 0,
    camMode: 0,
    styleIdx: 0,
    styleDirty: false,
    muted: false,
    mult: 1,
    wallTapCd: 0,
    transCd: 0,
    fastDriftAwarded: false,
    fastDriftT: 0,
    bannerId: 0,
    bannerText: "",
    bannerSub: "",
    bannerT: 0,
    smokeAcc: 0,
    acc: 0,
    hudT: 0,
    camInit: false,
    camYaw: track.start.heading,
    camLook: new THREE.Vector3(),
    shake: 0,
    lastHud: null as Hud | null,
    slip: 0,
    drifting: false,
    t: 0,
    playT: 0,
    // route progress
    lastGate: -1,
    lap: 0,
    lapT: 0,
    lapOn: false,
    best: 0,
    preDrift: 0,
    zone: -1,
    zoneDrift: 0,
    zoneAngle: 0,
    edge: false,
  });

  // audio lifecycle (silence immediately whenever paused / portrait-locked / not started)
  const frameloop = useSceneFrameloop();
  useEffect(() => {
    const a = new DriftAudio();
    audioRef.current = a;
    return () => {
      a.dispose();
      audioRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (started && frameloop !== "never") {
      audioRef.current?.warm();
    } else {
      audioRef.current?.update({
        rpm: 900,
        throttle: false,
        boost: 0,
        tireSlip: 0,
        speed: 0,
        nitro: false,
        active: false,
      });
    }
  }, [started, frameloop]);

  const banner = useCallback((text: string, sub = "") => {
    const s = st.current;
    s.bannerId++;
    s.bannerText = text;
    s.bannerSub = sub;
    s.bannerT = 1.45;
  }, []);

  const cycleStyle = useCallback(() => {
    const s = st.current;
    s.styleIdx = (s.styleIdx + 1) % CAR_STYLES.length;
    s.styleDirty = true;
    banner(CAR_STYLES[s.styleIdx].name, "Araç stili");
  }, [banner]);

  const toggleMute = useCallback(() => {
    const s = st.current;
    s.muted = !s.muted;
    audioRef.current?.setMuted(s.muted);
  }, []);

  useEffect(() => {
    actionsRef.current = { cycleStyle, toggleMute };
    return () => {
      actionsRef.current = null;
    };
  }, [actionsRef, cycleStyle, toggleMute]);

  const handleConeHit = useCallback(() => {
    const s = st.current;
    audioRef.current?.playImpact(3);
    if (s.drifting) {
      s.chain += 100;
      s.nitro = Math.min(1, s.nitro + 0.05);
      s.bankTimer = 0;
      if (s.bannerT <= 0.1) banner("Koni Temizliği!", "+100 · +N2O");
    }
  }, [banner]);

  // dev-only handle for headless tests
  const gl = useThree((x) => x.gl);
  const scene = useThree((x) => x.scene);
  useEffect(() => {
    if (process.env.NODE_ENV === "production") return;
    const w = window as unknown as { __drift?: unknown; __driftTrack?: unknown; __driftNext?: unknown; __driftGL?: unknown; __driftScene?: unknown };
    w.__drift = st.current;
    w.__driftTrack = track;
    w.__driftNext = nextGate;
    w.__driftGL = gl;
    w.__driftScene = scene;
  }, [track, gl, scene]);

  const probe = useRef<CarProbe>({ pos: new THREE.Vector3(), vel: new THREE.Vector3(), heading: 0 });

  // dev map view (?cam=map): the route as a bright ribbon, fog off
  const mapRibbon = useMemo(() => {
    if (debugCam !== "map") return null;
    const parts: THREE.BufferGeometry[] = [];
    for (let i = 1; i < track.path.length; i++) {
      const a = track.path[i - 1];
      const c = track.path[i];
      const len = Math.hypot(c.x - a.x, c.z - a.z);
      const g = new THREE.PlaneGeometry(7, len + 7);
      g.rotateX(-Math.PI / 2);
      g.rotateY(Math.atan2(c.x - a.x, c.z - a.z));
      g.translate((a.x + c.x) / 2, 1, (a.z + c.z) / 2);
      parts.push(g);
    }
    return parts;
  }, [debugCam, track]);

  useFrame(({ camera, scene }, rawDt) => {
    const s = st.current;
    if (debugCam === "map" && scene.fog) scene.fog = null;
    const cam = camera as THREE.PerspectiveCamera;
    const dt = Math.min(rawDt, 1 / 30);
    const k = keys.current;
    // touch "Oto gaz": the car accelerates unless braking (touchPrefs)
    const autoGas = touch && useTouchPrefs.getState().driftAutoGas;
    s.t += dt;
    if (started) s.playT += dt;

    if (started) {
      if (edge(k, "KeyC")) s.camMode = (s.camMode + 1) % CAM_LABELS.length;
      if (edge(k, "KeyR")) respawn();
      if (edge(k, "KeyV")) cycleStyle();
      if (edge(k, "KeyM")) toggleMute();
    }
    if (s.bannerT > 0) s.bannerT -= dt;
    if (s.wallTapCd > 0) s.wallTapCd -= dt;
    if (s.transCd > 0) s.transCd -= dt;
    s.shake = Math.max(0, s.shake - dt * 2.5);

    const brakeHeld = started && (k.has("KeyS") || k.has("ArrowDown"));
    const throttle = started && (k.has("KeyW") || k.has("ArrowUp") || (autoGas && !brakeHeld));
    const hb = started && k.has("Space");
    const nitroKey = started && (k.has("ShiftLeft") || k.has("ShiftRight"));
    const nitroOn = nitroKey && !brakeHeld && !hb && s.nitro > 0.02;
    s.nitroOn = nitroOn;

    if (started) {
      if (nitroOn) {
        s.nitro = Math.max(0, s.nitro - dt * 0.36);
      } else if (s.vel.length() > 22) {
        // gentle passive trickle at cruising speed
        s.nitro = Math.min(1, s.nitro + dt * 0.012);
      }
      s.acc += dt;
      while (s.acc >= SUB) {
        s.prevPos.copy(s.pos);
        s.prevHeading = s.heading;
        step(SUB, nitroOn);
        s.acc -= SUB;
      }
      if (s.lapOn) s.lapT += dt;
    }

    // render between the last two physics states (physics runs at a fixed 120 Hz)
    const alpha = started ? s.acc / SUB : 1;
    const rp = s.rPos.lerpVectors(s.prevPos, s.pos, alpha);
    const rh = s.prevHeading + (s.heading - s.prevHeading) * alpha;
    probe.current.heading = rh;
    probe.current.pos.copy(rp);
    probe.current.vel.copy(s.vel);

    const speed = s.vel.length();
    const vF = Math.sin(s.heading) * s.vel.x + Math.cos(s.heading) * s.vel.z;
    const vR = Math.cos(s.heading) * s.vel.x - Math.sin(s.heading) * s.vel.z;
    const slip = Math.atan2(Math.abs(vR), Math.abs(vF));
    const rearSlip = Math.atan2(Math.abs(vR - TYRE.b * s.yawRate), Math.abs(vF) + 0.5);
    const drifting = !!s.body.drift && slip > 9.5 * DEG && slip < 82 * DEG && vF > 7;
    s.slip = slip;
    s.drifting = drifting;
    focus.current.copy(rp);

    // ---- 6-speed gearbox + turbo + audio ----
    if (started) {
      stepEngine(s.engine, vF, throttle, drifting, nitroOn, dt);
      if (s.engine.bovEvent) audioRef.current?.triggerBov();
      if (s.engine.popEvent) audioRef.current?.triggerBackfire();
    }
    const tireSlipAud = started && speed > 4 && (drifting || hb || (rearSlip > 9 * DEG && speed > 9))
      ? THREE.MathUtils.clamp((Math.max(slip, rearSlip) - 0.14) * 1.8, 0.12, 1)
      : 0;
    audioRef.current?.update({
      rpm: s.engine.rpm,
      throttle,
      boost: s.engine.boost,
      tireSlip: tireSlipAud,
      speed,
      nitro: nitroOn,
      active: started,
    });

    // ---- suspension: spring-damper roll / pitch driven by accelerations ----
    const rollTarget = THREE.MathUtils.clamp(s.aLat * 0.0078, -0.09, 0.09);
    const pitchTarget = THREE.MathUtils.clamp(-s.aLong * 0.0058 - (nitroOn ? 0.018 : 0), -0.065, 0.065);
    s.rollV += ((rollTarget - s.roll) * 70 - s.rollV * 9) * dt;
    s.roll += s.rollV * dt;
    s.pitchV += ((pitchTarget - s.pitch) * 60 - s.pitchV * 8.5) * dt;
    s.pitch += s.pitchV * dt;

    // ---- car transform + exhaust flames + dynamic underglow ----
    const g = car.current;
    if (g?.group) {
      if (s.styleDirty) {
        s.styleDirty = false;
        const stCol = CAR_STYLES[s.styleIdx];
        if (g.paintMat) g.paintMat.color.set(stCol.paint);
      }
      g.group.position.set(rp.x, 0, rp.z);
      g.group.rotation.y = rh;
      if (g.body) {
        g.body.rotation.z = s.roll;
        g.body.rotation.x = s.pitch;
      }
      for (const w of g.frontAxle) if (w) w.rotation.y = s.steer * 0.55;
      const spinF = (vF / WHEEL_R) * dt;
      const rearSpin = hb ? 0 : spinF * (drifting && (throttle || nitroOn) ? 1.9 : 1);
      g.wheels.forEach((w, i) => {
        if (w) w.rotation.x += i < 2 ? spinF : rearSpin;
      });
      if (g.tailMat) g.tailMat.emissiveIntensity = brakeHeld || hb ? 4.8 : drifting ? 2.8 : 1.7;

      // exhaust flames: electric cyan N2O jets or orange backfire pops
      if (g.exhaustFlames && g.flameOuterMat && g.flameInnerMat) {
        const pop = s.engine.backfire > 0;
        if (nitroOn) {
          g.exhaustFlames.visible = true;
          const flick = 0.85 + Math.sin(s.t * 68) * 0.2 + Math.random() * 0.25;
          g.exhaustFlames.scale.set(1.05, 1.05, flick * 1.35);
          g.flameOuterMat.color.set("#0ea5e9");
          g.flameInnerMat.color.set("#e0f2fe");
        } else if (pop) {
          g.exhaustFlames.visible = true;
          const p = s.engine.backfire / 0.16;
          g.exhaustFlames.scale.set(0.85, 0.85, 0.5 + p * 0.65);
          g.flameOuterMat.color.set("#ff6a00");
          g.flameInnerMat.color.set("#fff7d6");
        } else {
          g.exhaustFlames.visible = false;
        }
      }

      // dynamic neon underglow: pulses with drift multiplier, shifts electric cyan on N2O
      if (g.underglowMat && g.underglowLight) {
        const baseGlow = CAR_STYLES[s.styleIdx].glow;
        _glowCol.set(baseGlow);
        if (nitroOn) {
          _glowCol.lerp(_nitroCol, 0.8);
          g.underglowMat.opacity = 0.78 + Math.sin(s.t * 24) * 0.1;
          g.underglowLight.intensity = 15;
        } else if (drifting) {
          const pulse = 0.62 + Math.min(0.28, (s.mult - 1) * 0.08) + Math.sin(s.t * 14) * 0.08;
          g.underglowMat.opacity = pulse;
          g.underglowLight.intensity = 10 + Math.min(5, s.mult);
        } else {
          g.underglowMat.opacity = 0.56;
          g.underglowLight.intensity = 8;
        }
        g.underglowMat.color.copy(_glowCol);
        g.underglowLight.color.copy(_glowCol);
      }
    }

    // ---- smoke + skid + taillight trails + speed lines ----
    _fwd.set(Math.sin(rh), 0, Math.cos(rh));
    _right.set(Math.cos(rh), 0, -Math.sin(rh));

    // taillight trails (NFSU2 signature night streaks)
    const trailInt = started && speed > 14
      ? THREE.MathUtils.clamp((speed - 14) / 36 + (brakeHeld ? 0.45 : 0) + (drifting ? 0.35 : 0) + (nitroOn ? 0.5 : 0), 0, 1)
      : 0;
    trail.current.active = started && s.camMode !== 2 && trailInt > 0.05;
    trail.current.intensity = trailInt;
    trail.current.nitro = nitroOn;
    trail.current.pts[0].copy(rp).addScaledVector(_fwd, -2.18).addScaledVector(_right, -0.72).setY(0.76);
    trail.current.pts[1].copy(rp).addScaledVector(_fwd, -2.18).addScaledVector(_right, 0.72).setY(0.76);

    // radial speed-warp lines (only once moving fast: >65 km/h on N2O, >155 km/h normal)
    const speedWarp = started ? THREE.MathUtils.clamp((speed - 43) / 26, 0, 0.85) : 0;
    const nitroWarp = nitroOn && speed > 18 ? THREE.MathUtils.clamp((speed - 18) / 22, 0, 1) * 0.85 : 0;
    speedLines.current.intensity = Math.max(speedWarp, nitroWarp);
    speedLines.current.nitro = nitroOn;

    const wheelSlide = started && speed > 4 && (drifting || hb || (rearSlip > 9 * DEG && speed > 9));
    if (wheelSlide) {
      _rw[0].copy(rp).addScaledVector(_fwd, -1.3).addScaledVector(_right, -0.82);
      _rw[1].copy(rp).addScaledVector(_fwd, -1.3).addScaledVector(_right, 0.82);
      const intensity = THREE.MathUtils.clamp((Math.max(slip, rearSlip) - 0.14) * 1.7 + speed * 0.012, 0.18, 1);
      skid.current.active = true;
      skid.current.pts[0].copy(_rw[0]);
      skid.current.pts[1].copy(_rw[1]);
      skid.current.strength = 0.28 + intensity * 0.54;
      s.smokeAcc += dt * (10 + intensity * 36);
      while (s.smokeAcc >= 1) {
        s.smokeAcc -= 1;
        for (const p of _rw) {
          const jitter = 0.35;
          smoke.current?.emit(
            p.x + (Math.random() - 0.5) * jitter,
            0.35 + Math.random() * 0.2,
            p.z + (Math.random() - 0.5) * jitter,
            s.vel.x * 0.18 + (Math.random() - 0.5) * 1.8,
            0.45 + Math.random() * 0.65,
            s.vel.z * 0.18 + (Math.random() - 0.5) * 1.8,
            0.85 + Math.random() * 0.55,
            1.7 + Math.random() * 1.25,
            0.24 + intensity * 0.34
          );
        }
      }
    } else {
      skid.current.active = false;
    }

    // ---- camera (3 modes: Chase, Low Action, Hood) ----
    const isHood = s.camMode === 2;
    const isLow = s.camMode === 1;
    const near = isHood ? 0.1 : 0.2;
    if (cam.near !== near) cam.near = near;
    if (debugCam === "look") {
      const q = new URLSearchParams(window.location.search);
      const n = (key: string, d: number) => Number(q.get(key) ?? d);
      cam.position.set(n("px", 0), n("py", 10), n("pz", 0));
      cam.lookAt(n("tx", 0), n("ty", 0), n("tz", 1));
      cam.fov = n("fov", 55);
      cam.updateProjectionMatrix();
    } else if (debugCam === "top" || debugCam === "map") {
      const hgt = debugCam === "map" ? 1180 : 110;
      const cx = debugCam === "map" ? 0 : rp.x;
      const cz = debugCam === "map" ? 0 : rp.z;
      cam.position.set(cx, hgt, cz + 0.01);
      cam.lookAt(cx, 0, cz);
      cam.far = 4000;
      cam.fov = 45;
      cam.updateProjectionMatrix();
    } else if (debugCam === "orbit" || debugCam === "front" || debugCam === "side") {
      const a = debugCam === "orbit" ? s.t * 0.35 + 0.7 : debugCam === "front" ? 0.55 : Math.PI / 2;
      cam.position.set(rp.x + Math.sin(rh + a) * 6.2, 1.7, rp.z + Math.cos(rh + a) * 6.2);
      cam.lookAt(rp.x, 0.65, rp.z);
      cam.fov = 45;
      cam.updateProjectionMatrix();
    } else if (isHood) {
      _camPos.copy(rp).addScaledVector(_fwd, 0.32).setY(1.18);
      _look.copy(rp).addScaledVector(_fwd, 14).setY(0.9);
      cam.position.copy(_camPos);
      cam.lookAt(_look);
      cam.rotateZ(-s.roll * 0.6);
      const targetFov = 72 + Math.min(14, speed * 0.24) + (nitroOn ? 8 : 0);
      cam.fov += (targetFov - cam.fov) * Math.min(1, 5 * dt);
      cam.updateProjectionMatrix();
    } else {
      let targetYaw = rh;
      if (speed > 3) {
        const velYaw = Math.atan2(s.vel.x, s.vel.z);
        const back = Math.cos(velYaw - rh) < -0.2;
        if (!back) targetYaw = smoothAngle(rh, velYaw, drifting ? 0.62 : 0.45);
      }
      if (!s.camInit) s.camYaw = targetYaw;
      s.camYaw = smoothAngle(s.camYaw, targetYaw, 1 - Math.exp(-(isLow ? 4.8 : 3.8) * dt));
      const baseDist = isLow ? 5.3 : 6.9;
      const baseH = isLow ? 1.65 : 2.35;
      const dist = baseDist + Math.min(2.3, speed * 0.04) + (nitroOn ? 0.85 : 0);
      const height = baseH + Math.min(0.75, speed * 0.014);
      _camPos.set(rp.x - Math.sin(s.camYaw) * dist, height, rp.z - Math.cos(s.camYaw) * dist);
      const sh = s.shake * 0.35 + Math.min(0.032, speed * 0.00055) + (nitroOn ? 0.038 : 0);
      _camPos.x += Math.sin(s.t * 25.1) * sh;
      _camPos.y += Math.sin(s.t * 21.7 + 1.3) * sh;
      _look.copy(rp).addScaledVector(_fwd, isLow ? 3.2 : 2.6).setY(isLow ? 0.88 : 1.0);
      if (!s.camInit) {
        cam.position.copy(_camPos);
        s.camLook.copy(_look);
        s.camInit = true;
      } else {
        cam.position.lerp(_camPos, 1 - Math.exp(-9.5 * dt));
        s.camLook.lerp(_look, 1 - Math.exp(-14 * dt));
      }
      cam.lookAt(s.camLook);
      const targetFov = (isLow ? 68 : 62) + Math.min(14, speed * 0.26) + (nitroOn ? 9.5 : 0);
      cam.fov += (targetFov - cam.fov) * Math.min(1, 5.5 * dt);
      cam.updateProjectionMatrix();
    }

    // ---- score, N2O refill & NFSU2 style bonuses ----
    if (drifting) {
      s.driftTime += dt;
      const mult = 1 + Math.min(4, Math.floor(s.driftTime / 1.4) * 0.5);
      // angle reward saturates around 45 deg
      s.chain += speed * Math.min(slip, 0.78) * dt * 11 * mult;
      s.bankTimer = 0;
      s.mult = mult;
      // drifting refills N2O!
      if (!nitroOn) {
        s.nitro = Math.min(1, s.nitro + dt * (0.075 + Math.min(0.11, slip * 0.14)));
      }

      // high-speed drift bonus (> 115 km/h continuously for 0.6s)
      if (speed * 3.6 > 115) {
        s.fastDriftT += dt;
        if (s.fastDriftT > 0.6 && !s.fastDriftAwarded) {
          s.fastDriftAwarded = true;
          s.chain += 300;
          s.nitro = Math.min(1, s.nitro + 0.09);
          audioRef.current?.playBonus(false);
          banner("Tam Gaz Drift!", "+300 · +N2O");
        }
      } else {
        s.fastDriftT = 0;
      }

      // near-wall drift tap ("Duvar Sıyrığı": buildings + track barriers only)
      if (s.wallTapCd <= 0 && speed > 14) {
        const rx = rp.x - _fwd.x * AXLE;
        const rz = rp.z - _fwd.z * AXLE;
        _nearPush.x = _nearPush.z = _nearPush.depth = 0;
        collideBlocks(rx, rz, CAR_R + 1.55, _nearPush);
        wallObstacles.collide(rx, rz, CAR_R + 1.55, _nearPush);
        if (_nearPush.depth > 0.1 && _nearPush.depth < 1.35) {
          s.wallTapCd = 2.6;
          s.chain += 250;
          s.nitro = Math.min(1, s.nitro + 0.08);
          audioRef.current?.playBonus(false);
          banner("Duvar Sıyrığı!", "+250 · +N2O");
        }
      }
    } else {
      s.fastDriftT = 0;
      s.bankTimer += dt;
      if (s.chain > 0 && s.bankTimer > BANK_GRACE) {
        const banked = Math.round(s.chain);
        s.total += banked;
        s.chain = 0;
        s.driftTime = 0;
        s.mult = 1;
        s.fastDriftAwarded = false;
        if (banked >= 250) {
          audioRef.current?.playBonus(banked >= 1200);
          if (s.bannerT <= 0) banner(`+${banked}`, banked >= 1500 ? "Efsane Drift!" : undefined);
        }
      } else if (s.chain <= 0) {
        s.driftTime = 0;
        s.mult = 1;
        s.fastDriftAwarded = false;
      }
    }

    // smooth chicane transition bonus (detected by driftPhysics)
    if (s.body.transition) {
      s.body.transition = 0;
      if (s.transCd <= 0 && s.chain > 60) {
        s.transCd = 1.6;
        s.chain += 200;
        s.bankTimer = 0;
        s.nitro = Math.min(1, s.nitro + 0.1);
        audioRef.current?.playBonus(false);
        banner("Ters Geçiş!", "+200 · +N2O");
      }
    }

    // ---- HUD 10Hz ----
    s.hudT += dt;
    if (s.hudT > 0.09) {
      s.hudT = 0;
      const gate = track.gates[nextGate.current];
      const toX = gate.x - rp.x;
      const toZ = gate.z - rp.z;
      const yawTo = Math.atan2(toX, toZ);
      const viewYaw = isHood ? rh : s.camYaw;
      const rel = Math.atan2(Math.sin(yawTo - viewYaw), Math.cos(yawTo - viewYaw));
      const nh: Hud = {
        speed: Math.round(speed * 3.6),
        rpm: Math.round(s.engine.rpm / 50) * 50,
        gear: s.engine.gear,
        boost: Math.round(s.engine.boost * 20) / 20,
        nitro: Math.round(s.nitro * 50) / 50,
        nitroOn,
        drifting,
        chain: Math.round(s.chain),
        grace: drifting ? 1 : s.chain > 0 ? Math.max(0, 1 - s.bankTimer / BANK_GRACE) : 0,
        mult: s.mult,
        total: s.total,
        angle: Math.round(slip / DEG),
        bannerId: s.bannerT > 0 ? s.bannerId : 0,
        bannerText: s.bannerText,
        bannerSub: s.bannerSub,
        gate: nextGate.current,
        gates: track.gates.length,
        lap: s.lap,
        lapTime: Math.floor(s.lapT * 10) / 10,
        best: s.best,
        navDeg: Math.round(-rel / DEG / 3) * 3,
        navDist: Math.round(Math.hypot(toX, toZ) / 5) * 5,
        mapX: Math.round(rp.x),
        mapZ: Math.round(rp.z),
        mapH: Math.round(rh * 20) / 20,
        camMode: s.camMode,
        styleIdx: s.styleIdx,
        muted: s.muted,
        edge: s.edge,
        tip: s.playT < 14,
        idle: speed < 2,
      };
      const l = s.lastHud;
      if (!l || (Object.keys(nh) as (keyof Hud)[]).some((key) => l[key] !== nh[key])) {
        s.lastHud = nh;
        onHud(nh);
      }
    }

    function respawn() {
      const stt = st.current;
      const gi = stt.lastGate;
      const gg = gi >= 0 ? track.gates[gi] : null;
      if (gg) {
        stt.pos.set(gg.x + gg.dx * 2, 0, gg.z + gg.dz * 2);
        stt.heading = Math.atan2(gg.dx, gg.dz);
      } else {
        stt.pos.set(track.start.x, 0, track.start.z);
        stt.heading = track.start.heading;
      }
      stt.prevPos.copy(stt.pos);
      stt.stepPrev.copy(stt.pos);
      stt.prevHeading = stt.heading;
      stt.vel.set(0, 0, 0);
      stt.yawRate = 0;
      stt.steer = 0;
      stt.body = { vF: 0, vR: 0, yawRate: 0, steer: 0, aLong: 0 };
      stt.engine = makeEngineState();
      stt.chain = 0;
      stt.driftTime = 0;
      stt.mult = 1;
      stt.zone = -1;
      stt.preDrift = 0;
      stt.camInit = false;
      trail.current.reset++;
    }

    function step(h: number, nitro: boolean) {
      const stt = st.current;
      const b = stt.body;
      const fwdX = Math.sin(stt.heading);
      const fwdZ = Math.cos(stt.heading);
      const rgtX = fwdZ;
      const rgtZ = -fwdX;
      let bvF = stt.vel.x * fwdX + stt.vel.z * fwdZ;
      let bvR = stt.vel.x * rgtX + stt.vel.z * rgtZ;

      const handbrake = k.has("Space");
      const brake = k.has("KeyS") || k.has("ArrowDown");
      const gas = k.has("KeyW") || k.has("ArrowUp") || (autoGas && !brake);
      const sv = virtualSteer.value;
      const steerIn = virtualSteer.active
        ? -Math.sign(sv) * Math.pow(Math.abs(sv), WHEEL_EXPO)
        : (k.has("KeyA") || k.has("ArrowLeft") ? 1 : 0) - (k.has("KeyD") || k.has("ArrowRight") ? 1 : 0);

      b.vF = bvF;
      b.vR = bvR;
      b.yawRate = stt.yawRate;
      b.steer = stt.steer;
      b.aLong = stt.aLong;
      stepDrift(b, gas, brake, handbrake, steerIn, h, nitro);
      bvF = b.vF;
      bvR = b.vR;
      stt.yawRate = b.yawRate;
      stt.steer = b.steer;
      stt.heading += stt.yawRate * h;

      const aLong = (bvF - stt.vFPrev) / h;
      stt.vFPrev = bvF;
      stt.aLong += (aLong - stt.aLong) * Math.min(1, 10 * h);
      stt.aLat += (stt.yawRate * bvF - stt.aLat) * Math.min(1, 10 * h);

      const nfX = Math.sin(stt.heading);
      const nfZ = Math.cos(stt.heading);
      stt.vel.set(nfX * bvF + nfZ * bvR, 0, nfZ * bvF - nfX * bvR);
      stt.stepPrev.copy(stt.pos);
      stt.pos.addScaledVector(stt.vel, h);

      let worst = 0;
      for (let oi = 0; oi < 2; oi++) {
        const off = oi === 0 ? AXLE : -AXLE;
        const cx = stt.pos.x + nfX * off;
        const cz = stt.pos.z + nfZ * off;
        _push.x = _push.z = _push.depth = 0;
        collideBlocks(cx, cz, CAR_R, _push);
        obstacles.collide(cx, cz, CAR_R, _push);
        if (_push.depth <= 0) continue;
        stt.pos.x += _push.x;
        stt.pos.z += _push.z;
        _tmp.set(_push.x, 0, _push.z).normalize();
        worst = Math.max(worst, hitWall(_tmp, cx, cz));
      }
      const wall = clampToPlayArea(stt.pos, city, 2.3);
      if (wall) {
        _tmp.set(-wall.nx, 0, -wall.nz);
        worst = Math.max(worst, hitWall(_tmp, stt.pos.x + wall.nx * 2.3, stt.pos.z + wall.nz * 2.3));
      }
      stt.edge = distanceToEdge(stt.pos.x, stt.pos.z, city) < BOUNDARY_WARN;
      if (worst > 8.5 && stt.chain > 0) {
        stt.chain = 0;
        stt.driftTime = 0;
        stt.mult = 1;
        banner("Zincir koptu!", "Duvara sert çarptın");
      }

      // ---- gates ----
      const gi = nextGate.current;
      const gt = track.gates[gi];
      const before = (stt.stepPrev.x - gt.x) * gt.dx + (stt.stepPrev.z - gt.z) * gt.dz;
      const after = (stt.pos.x - gt.x) * gt.dx + (stt.pos.z - gt.z) * gt.dz;
      const lat = Math.abs((stt.pos.x - gt.x) * -gt.dz + (stt.pos.z - gt.z) * gt.dx);
      const isDrift = !!b.drift && stt.slip > 9.5 * DEG;
      if (gt.turn !== 0 && Math.hypot(stt.pos.x - gt.cx, stt.pos.z - gt.cz) < CORNER_ZONE && isDrift) stt.preDrift += h;
      if (before < 0 && after >= 0 && lat < gt.half + 2) {
        stt.lastGate = gi;
        audioRef.current?.playGate();
        if (gi === 0) {
          if (stt.lapOn) {
            stt.lap++;
            const lt = stt.lapT;
            const best = !stt.best || lt < stt.best;
            if (best) stt.best = lt;
            stt.total += LAP_BONUS;
            stt.nitro = Math.min(1, stt.nitro + 0.3);
            audioRef.current?.playBonus(true);
            banner(`Tur ${stt.lap}: ${fmtTime(lt)}`, best ? `En iyi tur! +${LAP_BONUS}` : `+${LAP_BONUS}`);
            conesReset.current++;
          }
          stt.lapOn = true;
          stt.lapT = 0;
        } else {
          stt.zone = gi;
          stt.zoneDrift = stt.preDrift;
          stt.zoneAngle = 0;
        }
        stt.preDrift = 0;
        nextGate.current = (gi + 1) % track.gates.length;
      }
      if (stt.zone >= 0) {
        const zg = track.gates[stt.zone];
        const d = Math.hypot(stt.pos.x - zg.cx, stt.pos.z - zg.cz);
        if (isDrift && d < CORNER_ZONE) {
          stt.zoneDrift += h;
          stt.zoneAngle = Math.max(stt.zoneAngle, stt.slip);
        }
        if (d > CORNER_ZONE) {
          if (stt.zoneDrift >= CORNER_MIN) {
            const bonus = Math.round((180 + stt.zoneDrift * 240 + (stt.zoneAngle / DEG) * 4.5) / 10) * 10;
            stt.total += bonus;
            stt.nitro = Math.min(1, stt.nitro + 0.14);
            audioRef.current?.playBonus(false);
            banner(`Köşe drifti! +${bonus}`, `${Math.round(stt.zoneAngle / DEG)}° açı · +N2O`);
          }
          stt.zone = -1;
        }
      }
    }

    function hitWall(n: THREE.Vector3, cx: number, cz: number) {
      const stt = st.current;
      const vn = stt.vel.dot(n);
      if (vn >= 0) return 0;
      const impact = -vn;
      stt.vel.addScaledVector(n, -vn * 1.15);
      const scrub = 1 - Math.min(0.28, impact * 0.018);
      const vn2 = stt.vel.dot(n);
      _tmp2.copy(stt.vel).addScaledVector(n, -vn2).multiplyScalar(scrub);
      stt.vel.copy(_tmp2).addScaledVector(n, vn2);
      if (impact > 2) stt.yawRate *= 1 - Math.min(0.45, impact * 0.038);
      if (impact > 4) {
        stt.shake = Math.min(1, impact / 18);
        audioRef.current?.playImpact(impact);
        for (let i = 0; i < Math.min(28, impact * 2.2); i++) {
          _tmp2.set((Math.random() - 0.5) * 10, Math.random() * 6, (Math.random() - 0.5) * 10).addScaledVector(n, 4);
          sparks.current?.emit(_camPos.set(cx - n.x * CAR_R, 0.5, cz - n.z * CAR_R), _tmp2, { life: 0.5, size: 0.5, color: "#ffb347", grow: 0.2 });
        }
      }
      return impact;
    }
  });

  return (
    <>
      <color attach="background" args={["#080c1c"]} />
      <WorldAtmosphere preset={PRESET} focus={focus} />
      <City city={city} night={PRESETS[PRESET].night} wetRoad />
      <Plaza half={plazaHalf} />
      <TrackProps track={track} nextGate={nextGate} car={probe} resetCones={conesReset} onConeHit={handleConeHit} />
      <TrafficFleet cars={parked} dynamic={false} flares={false} beams={false} lights={false} shadows={false} />
      <Car ref={car} color={CAR_STYLES[0].paint} glow={CAR_STYLES[0].glow} />
      <SkidMarks emitRef={skid} />
      <LightTrails emitRef={trail} />
      <SpeedLines stateRef={speedLines} />
      <TireSmoke ref={smoke} count={480} color="#9aa0b0" fogColor={PRESETS[PRESET].fog} fogDensity={PRESETS[PRESET].fogDensity} />
      <Particles ref={sparks} count={160} gravity={-12} drag={1} blending={THREE.AdditiveBlending} />
      {mapRibbon?.map((g, i) => (
        <mesh key={i} geometry={g}>
          <meshBasicMaterial color="#ffd400" toneMapped={false} />
        </mesh>
      ))}
      <WorldEffects preset={PRESET} ao={false} started={started} />
    </>
  );
}

function NavArrow({ deg, label }: { deg: number; label: string }) {
  return (
    <div className="hud-avoid-song pointer-events-none absolute inset-x-0 top-4 flex justify-center short:top-3 narrow:top-[13.5rem]">
      <div className="flex items-center gap-2.5 rounded-full bg-[#090c18]/90 py-1.5 pl-1.5 pr-4 text-white ring-1 ring-white/15">
        <span className="grid size-8 place-items-center rounded-full bg-red text-white">
          <svg
            viewBox="0 0 24 24"
            className="size-5 transition-transform duration-100"
            style={{ transform: `rotate(${deg}deg)` }}
            aria-hidden
          >
            <path d="M12 3 L20 19 L12 15 L4 19 Z" fill="currentColor" />
          </svg>
        </span>
        <span className="text-[14px] font-semibold tabular-nums">{label}</span>
      </div>
    </div>
  );
}

export default function Drift({ started }: { started: boolean }) {
  const [hud, setHud] = useState<Hud>(HUD0);
  const track = useMemo(() => buildTrack(), []);
  const actionsRef = useRef<SceneActions | null>(null);
  const gateLabel = hud.gate === 0 ? (hud.lap === 0 && hud.lapTime === 0 ? "Başlangıç" : "Bitiş") : `Kapı ${hud.gate}/${hud.gates - 1}`;

  // the 3D tree must not re-render with every HUD update (≈10×/s)
  const dpr = useCanvasDpr();
  const frameloop = useSceneFrameloop();
  // leaderboard: points earned this visit (lib/sessionScore.ts)
  useEffect(() => trackScore(hud.total), [hud.total]);
  const scene = useMemo(
    () => <DriftScene started={started} track={track} onHud={setHud} actionsRef={actionsRef} />,
    [started, track]
  );
  const style = CAR_STYLES[hud.styleIdx] ?? CAR_STYLES[0];

  return (
    <div className="absolute inset-0">
      <Canvas shadows="percentage" frameloop={frameloop} dpr={dpr} gl={CANVAS_GL} resize={CANVAS_RESIZE} camera={{ fov: 62, near: 0.2, far: 3000, position: [-68, 3, 0] }}>
        {scene}
      </Canvas>
      {started && <NavArrow deg={hud.navDeg} label={`${gateLabel} · ${hud.navDist} m`} />}
      <HudStack>
        <HudStat label="Toplam" value={`${hud.total}`} accent={ACCENT} />
        <HudStat
          label="Drift Zinciri"
          value={`${hud.chain}`}
          accent="#f97316"
          sub={hud.mult > 1 ? `×${hud.mult.toFixed(1)} çarpan` : hud.drifting ? `${hud.angle}° açı` : "—"}
        />
        <HudStat
          label={hud.lap > 0 ? `Tur ${hud.lap + 1}` : "Tur"}
          value={fmtTime(hud.lapTime)}
          accent="#0284c7"
          sub={hud.best ? `En iyi ${fmtTime(hud.best)}` : undefined}
        />
        <HudStat label="Hız" value={`${hud.speed} km/h`} accent={hud.nitroOn ? "#00f0ff" : "#14141f"} />
      </HudStack>

      {started && (
        <>
          <DriftComboOverlay
            drifting={hud.drifting}
            chain={hud.chain}
            mult={hud.mult}
            angle={hud.angle}
            grace={hud.grace}
            accent={style.glow}
          />
          <TachCluster
            speed={hud.speed}
            rpm={hud.rpm}
            gear={hud.gear}
            nitro={hud.nitro}
            nitroOn={hud.nitroOn}
            boost={hud.boost}
          />
          <MiniMap track={track} x={hud.mapX} z={hud.mapZ} heading={hud.mapH} nextGate={hud.gate} />
          <QuickToolbar
            styleName={style.name}
            styleGlow={style.glow}
            camName={CAM_LABELS[hud.camMode] ?? "Takip"}
            muted={hud.muted}
            onCycleStyle={() => actionsRef.current?.cycleStyle()}
            onToggleMute={() => actionsRef.current?.toggleMute()}
          />
        </>
      )}

      {hud.bannerId > 0 && <HudBanner keyId={hud.bannerId} text={hud.bannerText} sub={hud.bannerSub || undefined} accent="#f97316" />}
      <HudEdge show={started && hud.edge} />
      {started && hud.idle && hud.lap === 0 && hud.chain === 0 && (
        <HudCenter
          className="top-[6.75rem] short:top-[5.75rem] narrow:top-28"
          text="Drift yap, N2O doldur · Shift ile nitro bas · V ile renk/neon değiştir"
          touchText="Drift yap, N2O doldur · Nitro düğmesiyle virajdan fırlayıp çık"
        />
      )}
      {started && hud.tip && !hud.idle && (
        <HudHint
          text="Space: el freni · Shift: Nitro (driftle dolar) · C: 3 kamera · V: araç stili · M: ses · R: son kapı"
          touchText="El freni + direksiyon: drift · Nitro: driftle dolar, viraj çıkışında bas"
        />
      )}
    </div>
  );
}
