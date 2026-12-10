import { MathUtils } from "three";
import type { FlightCityData } from "./city";

export const RETURN_MARGIN = 260;
export const RETURN_BUFFER = 25;
export const RETURN_TURN_RATE = 0.65;
export const RETURN_CLIMB_PITCH = 0.72;
const RETURN_ROOF_MARGIN = 12;

export function getTargetSpeed(throttle: number, afterburner: boolean) {
  return (32 + throttle * 108) * (afterburner ? 1.45 : 1);
}

export function getReturnAltitude(city: FlightCityData) {
  let roof = 0;
  for (const chunk of city.chunks) {
    for (const building of chunk.buildings) roof = Math.max(roof, building.h);
  }
  return roof + RETURN_ROOF_MARGIN;
}

export function getReturnClimbRun(climbHeight: number, turnSpeed: number) {
  return climbHeight / Math.tan(RETURN_CLIMB_PITCH) +
    MathUtils.smoothstep(climbHeight, 0, 40) * turnSpeed * 0.8;
}

export function shouldStartReturn(
  x: number, z: number, clearX: number, clearZ: number,
  heading: number, turn: number, turnRadius: number, straightRun: number,
) {
  const sin = Math.sin(heading);
  const cos = Math.cos(heading);
  const signX = Math.sign(x);
  const signZ = Math.sign(z);
  const outX = sin * signX;
  const outZ = cos * signZ;
  return (outX > 0 && clearX < RETURN_BUFFER + straightRun * outX + turnRadius * (1 + turn * cos * signX)) ||
    (outZ > 0 && clearZ < RETURN_BUFFER + straightRun * outZ + turnRadius * (1 - turn * sin * signZ));
}
