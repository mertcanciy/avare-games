import type { Vector3 } from "three";
import type { Building } from "../shared/cityGen";

export const FLIGHT_STEP = 1 / 120;
export const MAX_FLIGHT_SPEED = 230;
export const NO_HIT = Infinity;

export interface SweepShape {
  base: number;
  top: number;
  halfW: number;
  halfD: number;
  slopeW?: number;
  slopeD?: number;
}

function near(p: number, d: number, low: number, high: number) {
  return d > 0 ? (low - p) / d : d < 0 ? (high - p) / d : p >= low && p <= high ? -Infinity : Infinity;
}

function far(p: number, d: number, low: number, high: number) {
  return d > 0 ? (high - p) / d : d < 0 ? (low - p) / d : p >= low && p <= high ? Infinity : -Infinity;
}

function squaredDistance(x: number, y: number, z: number, shape: SweepShape) {
  const { base, top, halfW, halfD, slopeW = 0, slopeD = 0 } = shape;
  const rise = y - base;
  const height = top - base;
  const xGap = Math.abs(x) - halfW;
  const zGap = Math.abs(z) - halfD;
  if (slopeW === 0 && slopeD === 0) {
    const dx = Math.max(0, xGap);
    const dy = Math.max(0, -rise, rise - height);
    const dz = Math.max(0, zGap);
    return dx * dx + dy * dy + dz * dz;
  }
  let best = Infinity;
  // The closest height minimizes a quadratic for each set of active tapered faces.
  for (let mask = 0; mask < 4; mask++) {
    const sx = mask & 1 ? slopeW : 0;
    const sz = mask & 2 ? slopeD : 0;
    const t = Math.max(0, Math.min(height, (rise + sx * xGap + sz * zGap) / (1 + sx * sx + sz * sz)));
    const dx = Math.max(0, xGap - t * slopeW);
    const dy = rise - t;
    const dz = Math.max(0, zGap - t * slopeD);
    best = Math.min(best, dx * dx + dy * dy + dz * dz);
  }
  return best;
}

export function sweepSphere(
  x: number, y: number, z: number, dx: number, dy: number, dz: number,
  radius: number, shape: SweepShape, limit: number,
) {
  const hw = shape.halfW + Math.max(0, (shape.slopeW ?? 0) * (shape.top - shape.base)) + radius;
  const hd = shape.halfD + Math.max(0, (shape.slopeD ?? 0) * (shape.top - shape.base)) + radius;
  // The expanded slabs only reject candidates. The narrow phase keeps rounded probe clearance.
  const entry = Math.max(0, near(x, dx, -hw, hw), near(y, dy, shape.base - radius, shape.top + radius), near(z, dz, -hd, hd));
  const exit = Math.min(limit, far(x, dx, -hw, hw), far(y, dy, shape.base - radius, shape.top + radius), far(z, dz, -hd, hd));
  if (entry > exit) return NO_HIT;
  const r2 = radius * radius;
  if (squaredDistance(x + dx * entry, y + dy * entry, z + dz * entry, shape) <= r2) return entry;
  if ((dx === 0 && dy === 0 && dz === 0) || entry === exit) return NO_HIT;

  let first = entry;
  let hit = exit;
  if (squaredDistance(x + dx * exit, y + dy * exit, z + dz * exit, shape) > r2) {
    // Squared distance to a convex solid is convex along a line. Find its
    // minimum even when both endpoints clear the solid, then bracket contact.
    let lo = entry;
    let hi = exit;
    for (let i = 0; i < 48; i++) {
      const a = lo + (hi - lo) / 3;
      const b = hi - (hi - lo) / 3;
      const da = squaredDistance(x + dx * a, y + dy * a, z + dz * a, shape);
      const db = squaredDistance(x + dx * b, y + dy * b, z + dz * b, shape);
      if (da <= db) hi = b;
      if (db <= da) lo = a;
    }
    hit = (lo + hi) / 2;
    if (squaredDistance(x + dx * hit, y + dy * hit, z + dz * hit, shape) > r2) return NO_HIT;
  }
  for (let i = 0; i < 24; i++) {
    const t = (first + hit) / 2;
    if (squaredDistance(x + dx * t, y + dy * t, z + dz * t, shape) <= r2) hit = t;
    else first = t;
  }
  return hit;
}

export function sweepGround(fromY: number, toY: number) {
  if (fromY < 0.4) return 0;
  return toY < 0.4 ? (fromY - 0.4) / (fromY - toY) : NO_HIT;
}

export function sweepBuildings(from: Vector3, to: Vector3, radius: number, buildings: readonly Building[], limit = 1) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dz = to.z - from.z;
  let hit = NO_HIT;
  for (const b of buildings) {
    const x = from.x - b.x;
    const z = from.z - b.z;
    const hw = b.w / 2 + radius;
    const hd = b.d / 2 + radius;
    // Match aabbCollide's existing horizontal pad and +/- 0.8 m height band.
    const low = b.y0 - 0.8;
    const high = b.h + 0.8;
    if ((!dx && Math.abs(x) >= hw) || (!dz && Math.abs(z) >= hd) || (!dy && from.y >= high)) continue;
    const entry = Math.max(0, near(x, dx, -hw, hw), near(from.y, dy, low, high), near(z, dz, -hd, hd));
    const exit = Math.min(far(x, dx, -hw, hw), far(from.y, dy, low, high), far(z, dz, -hd, hd));
    if (entry < exit && entry < Math.min(hit, limit)) hit = entry;
  }
  return hit;
}
