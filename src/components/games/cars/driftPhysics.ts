// Drift car dynamics: a bicycle model with saturating (Pacejka-style) tyre
// forces, weight transfer and a rear friction circle, plus arcade assists:
//  - traction control: while not drifting, drive force is capped so drive +
//    cornering force stay inside ~88% of the rear friction circle (no wheel-
//    spin slides on launch or in slow corners)
//  - stability assist: outside drift mode a yaw controller pulls the body slip
//    back to zero (planted grip driving, slides die out quickly)
//  - drift mode: entered deliberately (handbrake at speed, or throttle + a
//    steering flick / full lock above ~55 km/h); a PD controller then holds a
//    moderate slip angle chosen by the steering input.
// Pure functions, so it can be unit-tested outside the renderer.

import * as THREE from "three";

export const WHEELBASE = 2.66;
/** safety cap only; real top speed (~225 km/h normal, ~265 km/h N2O) comes from drag */
export const MAX_VF = 86;

const deg = THREE.MathUtils.degToRad;
const smooth = THREE.MathUtils.smoothstep;
const clamp = THREE.MathUtils.clamp;

export const TYRE = {
  mass: 1320,
  inertia: 2050,
  a: 1.22, // CG -> front axle
  b: 1.44, // CG -> rear axle
  cgH: 0.4,
  // rear >= front so a normal corner understeers slightly instead of spinning
  muFront: 1.05,
  muRear: 1.24,
  stiffB: 7.8,
  shapeC: 1.25,
  power: 390000, // W (~520 hp tuned street car)
  maxDrive: 13800, // N
  nitroForce: 6800, // N extra thrust when N2O fires
  nitroPower: 145000, // W extra high-speed power with N2O
  brake: 16500,
  rollRes: 170,
  // drag balances normal full power at ~62 m/s (~223 km/h)
  aero: 1.75,
  maxSteer: 0.64,
  minSteer: 0.055,
  /** full keyboard steer asks for this fraction of the front grip */
  steerLimit: 1.05,
  counterSteer: 0.44,
  handbrakeLat: 0.26,
  /** traction control: share of the rear friction circle usable while gripping */
  tcLimit: 0.88,
  /** power-oversteer: speed window (m/s) where throttle can break the rear loose */
  powerV0: 13.5, // ~49 km/h
  powerV1: 16.5, // ~59 km/h
  /** how much full drive force eats into rear lateral grip once unlocked (0..1) */
  powerOversteer: 0.65,
  /** drift mode needs at least this speed (m/s) */
  driftMinV: 10.5, // ~38 km/h
  maxSlide: deg(54),
  spinDamp: 32,
  /** drift-angle controller: target slide while steering into / neutral / against the drift (rad) */
  driftInto: deg(36),
  driftNeutral: deg(22),
  driftCounter: deg(3),
  /** target scale when off the throttle (lift = straighten up) */
  driftLift: 0.32,
  driftGain: 36,
  driftDamp: 12,
  /** lateral g the path can pull while drifting: steering into / neutral / against */
  driftGripInto: 1.55,
  driftGripNeutral: 1.05,
  driftGripCounter: 0.42,
  /** drive force cap in drift mode (g) */
  driftDrive: 0.62,
  /** on the throttle a drift settles around ~88 km/h (and ~126 km/h on N2O), carrying real street-drift pace */
  driftCruise: 24.5,
  driftBleed: 2.2,
  /** stability assist outside drift mode */
  stabGain: 15,
  stabDamp: 6.5,
  /** a slide above this angle with power or handbrake starts drift mode */
  driftEnter: deg(8.5),
  driftExit: deg(4),
};

/** Body-frame state. x = forward (vF), y = "rgt" (vR); yawRate turns forward towards rgt. */
export interface DriftBody {
  vF: number;
  vR: number;
  yawRate: number;
  /** smoothed steering input, -1..1 */
  steer: number;
  /** smoothed longitudinal acceleration (for weight transfer) */
  aLong: number;
  /** drift mode latch (0/1): set by handbrake or power slides, cleared when straight */
  drift?: number;
  betaPrev?: number;
  /** seconds left in which a steering flick (direction change) can break traction */
  flick?: number;
  /** last non-zero steering direction (-1 / 1) */
  lastDir?: number;
  /** seconds since the drift was caught / lifted (fast recovery window) */
  recover?: number;
  /** seconds since drift mode latched */
  driftAge?: number;
  /** seconds off the throttle while drifting */
  lift?: number;
  /** last established drift direction (-1 or +1) for transition detection */
  lastDriftSide?: number;
  /** seconds since last established drift ended */
  sinceDrift?: number;
  /** set to 1 on the step a clean left↔right transition completes (caller resets to 0) */
  transition?: number;
}

/** Advance the car by `h` seconds. Mutates `b`. */
export function stepDrift(
  b: DriftBody,
  throttle: boolean,
  brake: boolean,
  handbrake: boolean,
  steerIn: number,
  h: number,
  nitro = false
): void {
  let vF = b.vF;
  let vR = b.vR;
  const T = TYRE;
  const speedAbs = Math.hypot(vF, vR);
  const dir = vF >= 0 ? 1 : -1;

  // ---- steering: rate-limited, speed-sensitive lock, full lock for counter-steer
  const rate = steerIn !== 0 ? 5.2 : 7.5;
  b.steer += clamp(steerIn - b.steer, -rate * h, rate * h);
  if (steerIn !== 0) {
    const sgn = Math.sign(steerIn);
    if (b.lastDir !== undefined && sgn !== b.lastDir) b.flick = 0.75; // left-right flick
    b.lastDir = sgn;
  }
  b.flick = Math.max(0, (b.flick ?? 0) - h);

  const beta = Math.atan2(vR, Math.abs(vF) + 1); // body slip (+ = sliding towards rgt)
  const slideAbs = Math.abs(beta);
  const gripLock = Math.atan((WHEELBASE * T.muFront * 9.81 * T.steerLimit) / Math.max(1, speedAbs * speedAbs)) + 0.035;
  const speedLock = clamp(gripLock, T.minSteer, T.maxSteer);
  const counter = b.steer * b.yawRate * dir < 0 && slideAbs > 0.08;
  // counter-steer gets extra lock in proportion to the slide, so catching a
  // slide doesn't over-correct into a tank-slapper
  const lock = counter ? clamp(speedLock + slideAbs * 1.25, speedLock, T.maxSteer) : speedLock;
  // arcade assist: the front wheels partly follow the slide (auto counter-steer)
  const assist = T.counterSteer * clamp(speedAbs / 8, 0, 1);
  const delta = clamp(b.steer * lock + beta * assist * dir, -T.maxSteer, T.maxSteer);

  // ---- longitudinal: engine on the rear axle, brakes on both, optional N2O boost
  let drive = 0;
  let fxFront = 0;
  const power = T.power + (nitro ? T.nitroPower : 0);
  const maxDrive = T.maxDrive + (nitro ? T.nitroForce : 0);
  if (throttle || nitro) {
    drive = Math.min(maxDrive, power / Math.max(4, Math.abs(vF)));
    if (vF < -0.5) drive = T.maxDrive; // throttle while rolling back = brake
  } else if (brake) {
    if (vF > 0.5) {
      drive = -T.brake * 0.4;
      fxFront = -T.brake * 0.6;
    } else drive = -T.maxDrive * 0.45; // reverse
  }
  const resist = -Math.sign(vF) * (T.rollRes + T.aero * vF * vF);

  // weight transfer (braking loads the nose, throttle squats the rear)
  const shift = clamp((b.aLong * T.mass * T.cgH) / WHEELBASE, -T.mass * 9.81 * 0.16, T.mass * 9.81 * 0.16);
  const fzF = (T.mass * 9.81 * T.b) / WHEELBASE - shift;
  const fzR = (T.mass * 9.81 * T.a) / WHEELBASE + shift;

  // slip angles (low-speed safe)
  const vx = Math.abs(vF) + 1.5;
  const alphaF = Math.atan2(vR + T.a * b.yawRate * dir, vx) - delta * dir;
  const alphaR = Math.atan2(vR - T.b * b.yawRate * dir, vx);

  const muR = T.muRear;
  const maxR = muR * fzR;
  const fyR0 = -maxR * Math.sin(T.shapeC * Math.atan(T.stiffB * alphaR));

  // power-oversteer is only possible at speed with real steering input, or
  // right after a flick; in drift mode the throttle always feeds the slide
  const flickBoost = (b.flick ?? 0) > 0 ? 1 : 0;
  const vUnlock = smooth(speedAbs, T.powerV0 - flickBoost * 2.5, T.powerV1 - flickBoost * 2.5);
  const steerUnlock = smooth(Math.abs(b.steer), 0.5, 0.92);
  const fresh = (b.recover ?? 10) > 0.38 ? 1 : 0;
  const unlock = b.drift ? 1 : (throttle || nitro) && vF > 0 ? vUnlock * steerUnlock * fresh : 0;

  let fxRear = drive;
  let rearLatScale = 1;
  if (handbrake && Math.abs(vF) > 1) {
    fxRear = -Math.sign(vF) * maxR * 0.65;
    rearLatScale = T.handbrakeLat;
  } else if (drive > 0 && vF > -0.5) {
    // traction control: keep drive + cornering inside the friction circle
    const cap = T.tcLimit * maxR;
    const avail = Math.sqrt(Math.max(0, cap * cap - fyR0 * fyR0));
    const floor = cap * THREE.MathUtils.lerp(1, 0.18, smooth(speedAbs, 3, 8));
    const tcDrive = Math.min(drive, Math.max(avail, floor));
    const maxCap = nitro ? maxR * 1.45 : maxR;
    fxRear = THREE.MathUtils.lerp(tcDrive, Math.min(drive, maxCap), nitro ? 1 : unlock);
    // while drifting the throttle holds the slide rather than running away uncontrolled
    if (b.drift) fxRear = Math.min(fxRear, (T.driftDrive + (nitro ? 0.38 : 0)) * T.mass * 9.81);
  }
  fxRear += resist;
  fxRear = clamp(fxRear, -maxR, nitro ? maxR * 1.48 : maxR);
  if (!handbrake && unlock > 0) {
    const u = Math.min(1, fxRear / maxR);
    rearLatScale = THREE.MathUtils.lerp(1, 1 - T.powerOversteer * u * u, unlock);
  }

  const fyF = -T.muFront * fzF * Math.sin(T.shapeC * Math.atan(T.stiffB * alphaF));
  const fyR = fyR0 * rearLatScale;

  // ---- equations of motion
  const cosD = Math.cos(delta);
  const sinD = Math.sin(delta);
  let ax = (fxRear + fxFront * cosD - fyF * sinD) / T.mass;
  let ay = (fyR + fyF * cosD + fxFront * sinD) / T.mass;
  let rDot = ((T.a * (fyF * cosD + fxFront * sinD) - T.b * fyR) / T.inertia) * dir;

  // ---- drift mode latch
  const fast = vF > T.driftMinV;
  const settled = (b.recover ?? 10) > 0.38;
  const hbEntry = handbrake && fast && Math.abs(b.steer) > 0.25;
  const flickEntry =
    (throttle || nitro) && fast && (b.flick ?? 0) > 0 && speedAbs > T.powerV0 - 2.5 && Math.abs(b.steer) > 0.55 && settled;
  const powerEntry = (throttle || nitro) && fast && slideAbs > T.driftEnter && unlock > 0.45 && settled;
  if (!b.drift && (hbEntry || flickEntry || powerEntry)) {
    b.drift = 1;
    b.driftAge = 0;
  }
  b.driftAge = (b.driftAge ?? 0) + h;
  const side =
    slideAbs > 0.06 ? (beta < 0 ? 1 : -1) : Math.abs(b.yawRate) > 0.15 ? Math.sign(b.yawRate * dir) : b.steer >= 0 ? 1 : -1;

  // detect clean S-drift / chicane transition (left ↔ right within 1.4s)
  if (b.drift && slideAbs > deg(11)) {
    if (b.lastDriftSide && b.lastDriftSide !== side && (b.sinceDrift ?? 99) < 1.4) {
      b.transition = 1;
    }
    b.lastDriftSide = side;
    b.sinceDrift = 0;
  } else {
    b.sinceDrift = (b.sinceDrift ?? 99) + h;
  }

  const into = b.steer * side; // + = steering into the drift
  const caught = into < -0.3 && slideAbs < deg(13);
  b.lift = b.drift && !throttle && !nitro && !handbrake ? (b.lift ?? 0) + h : 0;
  if (b.drift && ((slideAbs < T.driftExit && b.driftAge > 0.5) || vF < T.driftMinV * 0.7 || brake || caught || b.lift > 0.32)) {
    b.drift = 0;
    b.recover = 0;
  }

  const betaRate = b.betaPrev === undefined ? 0 : (beta - b.betaPrev) / h;
  const auth = Math.min(1, speedAbs / 9);
  if (b.drift) {
    const target =
      into > 0.1
        ? THREE.MathUtils.lerp(T.driftNeutral, T.driftInto, into)
        : into < -0.1
          ? THREE.MathUtils.lerp(T.driftNeutral, T.driftCounter, -into)
          : T.driftNeutral;
    const powered = throttle || nitro || handbrake;
    const targetBeta = -side * (powered ? target : target * T.driftLift);
    const gain = powered ? T.driftGain : T.driftGain * 1.4;
    rDot += ((beta - targetBeta) * gain + betaRate * T.driftDamp) * auth;

    if (speedAbs > 3 && vF > 0) {
      const g =
        into > 0.1
          ? THREE.MathUtils.lerp(T.driftGripNeutral, T.driftGripInto, into)
          : into < -0.1
            ? THREE.MathUtils.lerp(T.driftGripNeutral, T.driftGripCounter, -into)
            : T.driftGripNeutral;
      const cap = g * 9.81 * (powered ? 1 : 0.8);
      const nx = (-vR / speedAbs) * side;
      const ny = (vF / speedAbs) * side;
      const established = cap * clamp(slideAbs / (target * 0.7), 0, 1);
      const want = Math.max(Math.min(speedAbs * Math.abs(b.yawRate), cap), established);
      const extra = Math.max(0, want - (ax * nx + ay * ny));
      ax += nx * extra;
      ay += ny * extra;
      if ((throttle || nitro) && !handbrake) {
        const ux = vF / speedAbs;
        const uy = vR / speedAbs;
        const along = ax * ux + ay * uy;
        const cruise = T.driftCruise + (nitro ? 11 : 0);
        const maxAccel = nitro ? 5.8 : 2.1;
        const wantAlong = clamp((cruise - speedAbs) * 1.35, -T.driftBleed, maxAccel);
        ax += (wantAlong - along) * ux;
        ay += (wantAlong - along) * uy;
      }
    }
  } else {
    b.recover = (b.recover ?? 10) + h;
    const provoking = handbrake ? (fast ? 1 : 0.6) : throttle || nitro ? unlock : 0;
    const k = (1 - provoking) * auth;
    const boost = b.recover < 0.7 ? 1.5 : 1;
    rDot += (beta * T.stabGain * boost + betaRate * T.stabDamp) * k;
  }
  b.betaPrev = beta;

  const excess = Math.max(0, slideAbs - T.maxSlide * 0.85);
  rDot -= b.yawRate * excess * T.spinDamp;
  const slow = clamp(1 - speedAbs / 3, 0, 1);

  vF += (ax + vR * b.yawRate) * h;
  vR += (ay - vF * b.yawRate) * h;
  b.yawRate += rDot * h;
  if (slow > 0) {
    const kin = (vF / WHEELBASE) * Math.tan(delta);
    b.yawRate += (kin - b.yawRate) * slow;
    vR *= 1 - slow * 0.5;
  }
  if (!throttle && !nitro && !brake && Math.abs(vF) < 0.3 && speedAbs < 0.5) {
    vF = 0;
    vR = 0;
  }
  vF = clamp(vF, -14, MAX_VF);

  b.vF = vF;
  b.vR = vR;
}

/* ---------------- 6-speed gearbox & turbo engine telemetry ---------------- */

/** Top speed (m/s) of gears 1..6. */
const GEAR_TOP = [16.5, 27.5, 39.5, 52.0, 64.5, 80.0];
const IDLE_RPM = 1150;
const REDLINE_RPM = 8200;

export interface EngineState {
  /** -1 = R, 1..6 = forward gears */
  gear: number;
  /** 1150 .. 8400 */
  rpm: number;
  /** 0..1 turbo boost pressure */
  boost: number;
  /** > 0 while an exhaust backfire pop is flashing (s) */
  backfire: number;
  /** set to true on frames a gear upshift or high-boost lift triggers BOV */
  bovEvent: boolean;
  /** set to true on frames an exhaust backfire pops */
  popEvent: boolean;
  prevThrottle: boolean;
}

export function makeEngineState(): EngineState {
  return { gear: 1, rpm: IDLE_RPM, boost: 0, backfire: 0, bovEvent: false, popEvent: false, prevThrottle: false };
}

/** Step gearbox, RPM, turbo boost, and exhaust backfire events. Mutates `e`. */
export function stepEngine(
  e: EngineState,
  vF: number,
  throttle: boolean,
  drifting: boolean,
  nitro: boolean,
  dt: number
): void {
  e.bovEvent = false;
  e.popEvent = false;
  e.backfire = Math.max(0, e.backfire - dt);

  const kmhAbs = Math.abs(vF);
  let targetGear = e.gear;
  if (vF < -0.5) {
    targetGear = -1;
  } else {
    if (targetGear < 1) targetGear = 1;
    // upshift with hysteresis
    while (targetGear < 6 && kmhAbs > GEAR_TOP[targetGear - 1] * 0.96) targetGear++;
    // downshift with hysteresis
    while (targetGear > 1 && kmhAbs < GEAR_TOP[targetGear - 2] * 0.74) targetGear--;
  }

  if (targetGear !== e.gear) {
    const upshift = targetGear > e.gear && e.gear >= 1;
    e.gear = targetGear;
    if (upshift && e.boost > 0.35) {
      e.bovEvent = true;
      e.popEvent = true;
      e.backfire = 0.16;
    }
  }

  // compute target RPM from wheel speed + slip surge
  const gIdx = Math.max(0, Math.min(5, (e.gear < 1 ? 1 : e.gear) - 1));
  const lo = gIdx === 0 ? 0 : GEAR_TOP[gIdx - 1] * 0.52;
  const hi = GEAR_TOP[gIdx];
  const frac = clamp((kmhAbs - lo) / Math.max(4, hi - lo), 0, 1.05);
  let targetRpm = IDLE_RPM + frac * (REDLINE_RPM - IDLE_RPM);
  if (drifting && (throttle || nitro)) targetRpm = Math.min(REDLINE_RPM + 150, targetRpm + 950);
  if (nitro) targetRpm = Math.min(REDLINE_RPM + 220, targetRpm + 600);
  if ((throttle || nitro) && kmhAbs < 1) targetRpm = Math.max(targetRpm, 3400);

  // rev-limiter bounce at top of 6th or redline
  if (targetRpm > REDLINE_RPM) {
    targetRpm = REDLINE_RPM - 180 + Math.sin(performance.now() * 0.09) * 180;
  }

  e.rpm += (targetRpm - e.rpm) * Math.min(1, dt * 14);

  // turbo spool & blow-off valve on sudden lift-off
  const boostTarget = nitro ? 1 : throttle ? clamp((e.rpm - 2600) / 4800, 0, 0.92) : 0;
  const boostRate = boostTarget > e.boost ? 4.5 : 8.0;
  if (e.prevThrottle && !throttle && !nitro && e.boost > 0.48) {
    e.bovEvent = true;
    if (e.rpm > 5200) {
      e.popEvent = true;
      e.backfire = 0.14;
    }
  }
  e.boost += (boostTarget - e.boost) * Math.min(1, dt * boostRate);
  e.prevThrottle = throttle || nitro;
}
