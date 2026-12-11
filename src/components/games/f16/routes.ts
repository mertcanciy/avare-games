import { CatmullRomCurve3, Vector3 } from "three";

const ROAD_SPACING = 96;
const road = (i: number) => (i - 16) * ROAD_SPACING;
const CANAL_X = (road(25) + road(27)) / 2;
const POINTS_PER_GATE = 100;
const MAX_COMBO = 10;

type Waypoint = [x: number, y: number, z: number, radius?: number];
type Position = { x: number; y: number; z: number };
export type Gate = Position & { radius: number; yaw: number; nx: number; nz: number };
export type Medal = "altın" | "gümüş" | "bronz";

const courses = [
  {
    id: "canyon",
    name: "Şehir Kanyonu",
    targets: [12, 17, 24],
    start: [road(11), 23, -1100],
    gates: [
      [road(11), 23, -960], [road(11), 30, -760], [road(11), 36, -560],
      [road(11), 31, -370], [road(11), 23, -180], [road(11), 23, 20],
      [road(11), 34, 230], [road(11), 49, 450], [road(11), 62, 670],
    ],
  },
  {
    id: "canal",
    name: "Kanal Geçişi",
    targets: [14, 20, 29],
    start: [CANAL_X, 13, -1485],
    gates: [
      [CANAL_X, 13, road(2), 9], [CANAL_X, 13, -1152],
      [CANAL_X, 13, road(6), 9], [CANAL_X, 13, -768],
      [CANAL_X, 13, road(10), 9], [947, 33, -430],
      [874, 50, -255], [795, 43, -55], [road(24), 26, 130],
      [road(24), 26, 340], [road(24), 37, 550],
    ],
  },
  {
    id: "waterfront",
    name: "Sahil Turu",
    targets: [14, 20, 29],
    start: [road(29), 26, 1170],
    gates: [
      [road(29), 26, 1035], [road(29), 34, 810], [road(29), 43, 590],
      [road(29), 70, 365], [1254, 106, 140], [1281, 120, -85],
      [1350, 100, -310], [1441, 65, -530], [1460, 80, -755],
      [1440, 75, -995],
    ],
  },
] as const satisfies ReadonlyArray<{
  id: string;
  name: string;
  targets: readonly [gold: number, silver: number, bronze: number];
  start: Waypoint;
  gates: ReadonlyArray<Waypoint>;
}>;

export const FLIGHT_ROUTES = courses.map(({ start, gates, ...info }) => {
  const spawn = new Vector3(...start);
  const path = new CatmullRomCurve3([spawn, ...gates.map(([x, y, z]) => new Vector3(x, y, z))]);
  const yawAt = (t: number) => {
    const { x, z } = path.getTangent(t);
    return Math.atan2(x, z);
  };
  return {
    ...info,
    spawn,
    yaw: yawAt(0),
    gates: gates.map(([x, y, z, radius = 10], i): Gate => {
      const yaw = yawAt((i + 1) / gates.length);
      return { x, y, z, yaw, radius, nx: Math.sin(yaw), nz: Math.cos(yaw) };
    }),
  };
});

export type FlightRoute = (typeof FLIGHT_ROUTES)[number];

export type RouteRun = ReturnType<typeof newRouteRun>;

export function newRouteRun() {
  return { next: 0, hits: 0, combo: 0, bestCombo: 0, elapsed: 0, finished: false };
}

export function routeMedal(route: FlightRoute, run: RouteRun): Medal | null {
  if (!run.finished || run.hits !== route.gates.length) return null;
  const [gold, silver, bronze] = route.targets;
  return run.elapsed <= gold ? "altın" : run.elapsed <= silver ? "gümüş" : run.elapsed <= bronze ? "bronz" : null;
}

function crossing(gate: Gate, from: Position, to: Position) {
  const before = (from.x - gate.x) * gate.nx + (from.z - gate.z) * gate.nz;
  const after = (to.x - gate.x) * gate.nx + (to.z - gate.z) * gate.nz;
  if (before >= 0 || after < 0) return 0;
  const t = before / (before - after);
  const x = from.x + (to.x - from.x) * t - gate.x;
  const y = from.y + (to.y - from.y) * t - gate.y;
  const z = from.z + (to.z - from.z) * t - gate.z;
  return x * x + y * y + z * z <= gate.radius * gate.radius ? t : -t;
}

export function advanceRoute(route: FlightRoute, run: RouteRun, from: Position, to: Position, seconds: number) {
  if (run.finished) return 0;
  let index = run.next;
  let pass = crossing(route.gates[index], from, to);
  // Future gate planes may extend across a different leg. Only going through
  // the disc of a different gate is evidence that the player skipped ahead.
  while (pass <= 0 && index + 1 < route.gates.length) {
    const later = ++index;
    const hit = crossing(route.gates[later], from, to);
    if (hit > 0) {
      pass = hit;
      break;
    }
  }
  const hit = pass > 0;
  if (!hit) index = run.next;
  run.finished = pass !== 0 && index + 1 === route.gates.length;
  run.elapsed += run.finished ? seconds * Math.abs(pass) : seconds;
  if (pass === 0) return 0;
  if (index !== run.next || !hit) run.combo = 0;
  run.next = index + 1;
  if (!hit) return 0;
  run.hits++;
  run.combo = Math.min(MAX_COMBO, run.combo + 1);
  run.bestCombo = Math.max(run.bestCombo, run.combo);
  return POINTS_PER_GATE * run.combo;
}

export type RouteActivity = { route: FlightRoute; run: RouteRun | null };
export type RouteResult = {
  route: FlightRoute;
  run: RouteRun | null;
  kind: "finish" | "cancel" | "crash";
};

export function newRouteFlight() {
  return { active: null as RouteActivity | null, result: null as RouteResult | null, toastTime: 0 };
}

export type RouteFlight = ReturnType<typeof newRouteFlight>;

export function endRoute(flight: RouteFlight, kind: RouteResult["kind"]) {
  if (!flight.active) return;
  flight.result = { ...flight.active, kind };
  flight.toastTime = 4;
  flight.active = null;
}

export function toggleRoute(flight: RouteFlight, pos: Position) {
  if (flight.active) {
    endRoute(flight, "cancel");
    return;
  }
  let route = FLIGHT_ROUTES[0];
  let closest = Infinity;
  for (const candidate of FLIGHT_ROUTES) {
    const gate = candidate.gates[0];
    const distance = (pos.x - gate.x) ** 2 + (pos.y - gate.y) ** 2 + (pos.z - gate.z) ** 2;
    if (distance < closest) {
      closest = distance;
      route = candidate;
    }
  }
  flight.active = { route, run: null };
  flight.result = null;
}

export function advanceRouteFlight(flight: RouteFlight, from: Position, to: Position, seconds: number) {
  const active = flight.active;
  if (!active?.run) {
    for (const route of FLIGHT_ROUTES) {
      if (active && active.route !== route) continue;
      const gate = route.gates[0];
      const entry = crossing(gate, from, to);
      if (entry <= 0) continue;
      const run = newRouteRun();
      const points = advanceRoute(route, run, from, to, seconds * (1 - entry));
      flight.active = { route, run };
      flight.result = null;
      return { gate, points, combo: run.combo, skipped: false };
    }
    return null;
  }
  const { route, run } = active;
  const previous = run.next;
  const points = advanceRoute(route, run, from, to, seconds);
  if (run.finished) endRoute(flight, "finish");
  if (run.next === previous) return null;
  return { gate: route.gates[run.next - 1], points, combo: run.combo, skipped: run.next > previous + 1 };
}
