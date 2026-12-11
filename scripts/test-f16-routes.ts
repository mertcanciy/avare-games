import { strict as assert } from "node:assert";
import { test } from "node:test";
import { CatmullRomCurve3, Vector3 } from "three";
import { createFlightCity } from "../src/components/games/f16/city";
import bridgeSpan from "../src/components/games/f16/bridgeSpan.json";
import { FLIGHT_STEP, MAX_FLIGHT_SPEED, NO_HIT, sweepBuildings, sweepGround } from "../src/components/games/f16/collision";
import { getReturnAltitude, getReturnClimbRun, getTargetSpeed, RETURN_MARGIN, RETURN_TURN_RATE, shouldStartReturn } from "../src/components/games/f16/edgeReturn";
import { advanceRoute, advanceRouteFlight, FLIGHT_ROUTES, newRouteFlight, newRouteRun, routeMedal, toggleRoute, type Gate } from "../src/components/games/f16/routes";

const city = createFlightCity();
const [canyon, canal] = FLIGHT_ROUTES;

function pass(gate: Gate, offset = 0) {
  const { x, y, z, nx, nz } = gate;
  return [{ x: x - nx * 4, y: y + offset, z: z - nz * 4 }, { x: x + nx * 4, y: y + offset, z: z + nz * 4 }] as const;
}

test("free flight starts a route only through its first ring and returns to free flight at the finish", () => {
  const flight = newRouteFlight();
  const first = canyon.gates[0];
  const [before, after] = pass(first);
  assert.equal(advanceRouteFlight(flight, after, before, 1), null, "wrong-way marker crossing");
  assert.equal(advanceRouteFlight(flight, ...pass(first, first.radius + 1), 1), null);
  assert.equal(advanceRouteFlight(flight, ...pass(canyon.gates[1]), 1), null);
  assert.equal(flight.active === null, true);
  assert.equal(advanceRouteFlight(flight, before, after, 1)?.points, 100);
  assert.deepEqual(flight.active?.run, { ...newRouteRun(), next: 1, hits: 1, combo: 1, bestCombo: 1, elapsed: 0.5 });
  canyon.gates.slice(1).forEach((gate) => advanceRouteFlight(flight, ...pass(gate), 1));
  assert.equal(flight.active === null, true);
  const result = flight.result;
  assert.equal(result?.kind, "finish");
  assert.ok(result?.run);
  assert.equal(routeMedal(canyon, result.run), "altın");
  assert.equal(advanceRouteFlight(flight, ...pass(canal.gates[0]), 1)?.points, 100);
  assert.equal(flight.active?.route, canal);
});

test("the route key arms the nearest start without running the clock and can cancel before or after entry", () => {
  const flight = newRouteFlight();
  const first = canal.gates[0];
  const [before] = pass(first);
  toggleRoute(flight, before);
  assert.deepEqual(flight.active, { route: canal, run: null });
  assert.equal(advanceRouteFlight(flight, ...pass(canyon.gates[0]), 4), null);
  toggleRoute(flight, before);
  assert.equal(flight.active, null);
  assert.equal(flight.result?.kind, "cancel");
  toggleRoute(flight, before);
  advanceRouteFlight(flight, ...pass(first), 1);
  toggleRoute(flight, before);
  assert.equal(flight.active, null);
  assert.equal(flight.result?.run?.elapsed, 0.5);
  assert.equal(flight.result?.kind, "cancel");
});

test("an unsuccessful finish clears the active route and keeps the no-medal result", () => {
  const flight = newRouteFlight();
  canyon.gates.forEach((gate, i) => advanceRouteFlight(flight, ...pass(gate, i === 2 ? gate.radius + 1 : 0), 1));
  assert.equal(flight.active, null);
  assert.equal(flight.result?.kind, "finish");
  assert.ok(flight.result?.run);
  assert.equal(flight.result.run.hits, canyon.gates.length - 1);
  assert.equal(routeMedal(canyon, flight.result.run), null);
});

test("swept ordered gates score once, cap the combo and stop at the route length", () => {
  const run = newRouteRun();
  const [from, to] = pass(canal.gates[0]);
  assert.equal(advanceRoute(canal, run, to, from, 1), 0, "backwards crossing");
  canal.gates.forEach((gate, index) => {
    assert.equal(advanceRoute(canal, run, ...pass(gate), 1), Math.min(index + 1, 10) * 100);
    assert.equal(advanceRoute(canal, run, ...pass(gate), 0), 0);
  });
  assert.equal(run.hits, canal.gates.length);
  assert.equal(run.combo, 10);
  assert.equal(run.elapsed, canal.gates.length + 0.5);
  assert.equal(routeMedal(canal, run), "altın");
});

test("outside crossings and skipped gates break the chain", () => {
  const run = newRouteRun();
  assert.equal(advanceRoute(canyon, run, ...pass(canyon.gates[0]), 1), 100);
  assert.equal(advanceRoute(canyon, run, ...pass(canyon.gates[1]), 1), 200);
  assert.equal(advanceRoute(canyon, run, ...pass(canyon.gates[2], 20), 1), 0);
  assert.equal(run.combo, 0);
  assert.equal(advanceRoute(canyon, run, ...pass(canyon.gates[3]), 1), 100);
  assert.equal(advanceRoute(canyon, run, ...pass(canyon.gates[4]), 1), 200);
  assert.equal(advanceRoute(canyon, run, ...pass(canyon.gates[8]), 1), 100);
  assert.equal(run.hits, 5);
  assert.equal(run.bestCombo, 2);
  assert.equal(run.finished, true);
  assert.equal(routeMedal(canyon, run), null);
});

test("only a clean finish within the medal targets awards a medal", () => {
  const run = { ...newRouteRun(), finished: true, hits: canyon.gates.length };
  const [gold, silver, bronze] = canyon.targets;
  assert.equal(routeMedal(canyon, { ...run, elapsed: gold }), "altın");
  assert.equal(routeMedal(canyon, { ...run, elapsed: gold + 0.001 }), "gümüş");
  assert.equal(routeMedal(canyon, { ...run, elapsed: silver + 0.001 }), "bronz");
  assert.equal(routeMedal(canyon, { ...run, elapsed: bronze + 0.001 }), null);
});

const buildings = city.chunks.flatMap((chunk) => chunk.buildings);
test("outer residential districts have collision-backed inset crowns", () => {
  const crowns = buildings.filter((b) => b.x < -768 && b.top && b.y0 > 0);
  assert.ok(crowns.length > 100);
  for (const crown of crowns) {
    const base = buildings.find((b) => b.x === crown.x && b.h === crown.y0 && b.seed === crown.seed);
    assert.ok(base && base.w > crown.w && Math.abs(base.z - crown.z) + crown.d / 2 < base.d / 2);
    const nearby: typeof buildings = [];
    city.nearbyBuildings(crown.x, crown.h, crown.z, nearby);
    assert.ok(nearby.includes(crown));
  }
});

test("roof and skyline details share the indexed volumes used for turn-back clearance", () => {
  const beacons = buildings.filter((b) => b.beacon && b.y0 > 45);
  const ridges = buildings.filter((b) => b.solid && b.roof === "clay" && b.y0 > 1);
  assert.ok(beacons.length > 20 && ridges.length > 100);
  for (const b of [...beacons, ...ridges]) {
    const nearby: typeof buildings = [];
    city.nearbyBuildings(b.x, b.h, b.z, nearby);
    assert.ok(nearby.includes(b));
  }
  assert.equal(getReturnAltitude(city), Math.max(...buildings.map((b) => b.h)) + 12);
  assert.equal(getReturnAltitude(city), 257);
});

function checkClear(p: Vector3, radius: number, name: string) {
  const label = `${name} at ${p.toArray().map((axis) => axis.toFixed(1)).join(", ")}`;
  assert.ok(p.y > radius && Math.abs(p.x) <= city.half && Math.abs(p.z) <= city.half, label);
  assert.equal(city.hitsBridge(p.x, p.y, p.z, radius), false, `bridge collision: ${label}`);
  for (const b of buildings) {
    const dx = Math.max(0, Math.abs(p.x - b.x) - b.w / 2);
    const dy = Math.max(0, b.y0 - p.y, p.y - b.h);
    const dz = Math.max(0, Math.abs(p.z - b.z) - b.d / 2);
    assert.ok(dx * dx + dy * dy + dz * dz > radius * radius, `building collision: ${label}`);
  }
}

test("waterfront tower tiers are indexed and leave a flight corridor between the tall blocks", () => {
  const summits = buildings.filter(b => b.top && b.h >= 206);
  assert.deepEqual(summits.map(b => b.h).sort((a, b) => a - b), [206, 218, 224, 229, 237, 245]);
  for (const b of summits) {
    const nearby: typeof buildings = [];
    city.nearbyBuildings(b.x, b.h - 1, b.z, nearby);
    assert.ok(nearby.includes(b));
  }
  for (const height of [30, 120, 200]) {
    for (let z = 120; z <= 552; z += 4) {
      checkClear(new Vector3(1152, height, z), 9, "waterfront tower avenue");
    }
  }
});

for (const route of FLIGHT_ROUTES) {
  test(`${route.name}: visible rings and sampled flight line clear the city and bridges`, () => {
    const path = new CatmullRomCurve3([route.spawn, ...route.gates.map(({ x, y, z }) => new Vector3(x, y, z))]);
    for (const gate of route.gates) {
      for (let i = 0; i < 48; i++) {
        const a = i * Math.PI / 24;
        const side = Math.cos(a) * gate.radius * 1.12;
        const y = gate.y + Math.sin(a) * gate.radius * 1.12;
        checkClear(new Vector3(gate.x + gate.nz * side, y, gate.z - gate.nx * side), 0.5, route.name);
      }
    }
    const steps = 480;
    let lastPoint = path.getPoint(0);
    let lastTangent = path.getTangent(0);
    const start = new Vector3();
    const end = new Vector3();
    for (let i = 1; i <= steps; i++) {
      const point = path.getPoint(i / steps);
      const tangent = path.getTangent(i / steps);
      checkClear(point, 7, route.name);
      const turn = tangent.angleTo(lastTangent);
      assert.ok(point.distanceTo(lastPoint) >= turn * 220, `turn radius: ${route.name} at t=${i / steps}`);
      const ticks = Math.ceil(lastPoint.distanceTo(point) / (MAX_FLIGHT_SPEED * FLIGHT_STEP));
      for (let tick = 0; tick < ticks; tick++) {
        start.lerpVectors(lastPoint, point, tick / ticks);
        end.lerpVectors(lastPoint, point, (tick + 1) / ticks);
        assert.equal(sweepBuildings(start, end, 7, buildings), NO_HIT, `swept building: ${route.name} at t=${i / steps}`);
        assert.equal(city.sweepBridge(start.x, start.y, start.z, end.x - start.x, end.y - start.y, end.z - start.z, 7),
          NO_HIT, `swept bridge: ${route.name} at t=${i / steps}`);
        assert.equal(sweepGround(start.y, end.y), NO_HIT);
      }
      lastPoint = point;
      lastTangent = tangent;
    }
  });
}

test("every route ring stays inside the turn-back margin on a level full-afterburner approach", () => {
  const boundary = city.half + RETURN_MARGIN;
  const altitude = getReturnAltitude(city);
  const speed = getTargetSpeed(1, true);
  for (const route of FLIGHT_ROUTES) {
    route.gates.forEach((gate, index) => {
      for (let i = 0; i < 48; i++) {
        const angle = i * Math.PI / 24;
        const side = Math.cos(angle) * gate.radius;
        const x = gate.x + gate.nz * side;
        const y = gate.y + Math.sin(angle) * gate.radius;
        const z = gate.z - gate.nx * side;
        const error = Math.atan2(-x, -z) - gate.yaw;
        const turn = Math.sign(Math.atan2(Math.sin(error), Math.cos(error)));
        const climbRun = getReturnClimbRun(Math.max(0, altitude - y), speed);
        assert.equal(
          shouldStartReturn(x, z, boundary - Math.abs(x), boundary - Math.abs(z), gate.yaw, turn,
            speed / RETURN_TURN_RATE, speed * 0.6 + climbRun),
          false,
          `${route.id} gate ${index + 1} triggers turn-back`,
        );
      }
    });
  }
});

test("the canal gates fly below three solid bridge decks", () => {
  const under = canal.gates.filter((gate) => city.bridges.some((bridge) =>
    gate.x === bridge.x && gate.z === bridge.z && city.hitsBridge(gate.x, gate.y + 16, gate.z, 0)));
  assert.equal(under.length, 3);
});

test("bridge girders, lamps and pylons collide without blocking the underpass or crossing decorative stays", () => {
  for (const { x, z } of city.bridges) {
    assert.equal(city.hitsBridge(x, 13, z, 9), false);
    assert.equal(city.hitsBridge(x, 27, z + 10.9, 0), true);
    assert.equal(city.hitsBridge(x, 27, z, 0), false);
    assert.equal(city.hitsBridge(x, 34, z + 12.5, 0), true);
    assert.equal(city.hitsBridge(x, 34, z, 0), false);
    assert.equal(city.hitsBridge(x + 0.6, 34, z + 12.5, 0), false);
    assert.equal(city.hitsBridge(x + 0.6, 35.4, z + 12.5, 0), true);
    for (const side of [-1, 1]) {
      assert.equal(city.hitsBridge(x + side * bridgeSpan.pylonX, 56, z + bridgeSpan.pylonZ, 0), true);
      assert.equal(city.hitsBridge(x + side * (bridgeSpan.pylonX + 1.5), 67, z + bridgeSpan.pylonZ, 0), false);
      assert.equal(city.hitsBridge(x + side * (bridgeSpan.pylonX + 3.4), 27.5, z + bridgeSpan.pylonZ, 0), true);
      assert.equal(city.hitsBridge(x + side * bridgeSpan.pylonX, bridgeSpan.crossY, z, 0), true);
      const [height, anchor] = bridgeSpan.stays[0];
      const spanX = x + side * (bridgeSpan.pylonX + anchor) / 2;
      assert.equal(city.hitsBridge(spanX, (height + 30.6) / 2, z + bridgeSpan.pylonZ, 0.8), false);
      assert.equal(city.hitsBridge(spanX, (height + 30.6) / 2, z, 0), false);
    }
  }
});

test("bridge probes can clear pylon tips and crossbeam corners diagonally", () => {
  const { pylonX, pylonZ, legLevels, crossY, crossHeight, crossWidth } = bridgeSpan;
  const [top, topWidth] = legLevels[legLevels.length - 1];
  for (const { x, z } of city.bridges) {
    assert.equal(city.hitsBridge(x + pylonX + topWidth / 2 + 0.75, top + 0.75, z + pylonZ, 1), false);
    assert.equal(city.hitsBridge(x + pylonX + topWidth / 2 + 0.6, top + 0.6, z + pylonZ, 1), true);
    assert.equal(city.hitsBridge(x + pylonX + crossWidth / 2 + 0.75, crossY + crossHeight / 2 + 0.75, z, 1), false);
    assert.equal(city.hitsBridge(x + pylonX + crossWidth / 2 + 0.6, crossY + crossHeight / 2 + 0.6, z, 1), true);
  }
});

test("bridge probes hit the visible rails and posts but clear their edges and gaps", () => {
  const radius = 0.1;
  for (const { x, z } of city.bridges) {
    for (const side of [-1, 1]) {
      const railZ = z + side * 12.5;
      const outerEdge = 12.71;
      assert.equal(city.hitsBridge(x + 2.5, 31.82, z + side * (outerEdge + radius + 0.01), radius), false);
      assert.equal(city.hitsBridge(x + 2.5, 31.82, z + side * (outerEdge + radius - 0.01), radius), true);
      assert.equal(city.hitsBridge(x + 2.5, 32.01, railZ, radius), false);
      assert.equal(city.hitsBridge(x + 2.5, 31.1, railZ, radius), true);
      assert.equal(city.hitsBridge(x + 2.5, 31.45, railZ, radius), false);
      assert.equal(city.hitsBridge(x + 5, 31.45, railZ, radius), true);
    }
  }
});

test("one physics tick cannot tunnel through either rail or a post at afterburner speeds", () => {
  for (const speed of [200, MAX_FLIGHT_SPEED]) {
    const travel = speed * FLIGHT_STEP;
    for (const { x, z } of city.bridges) {
      const railZ = z + 12.5;
      for (const [y, depth, radius] of [[31.82, 0.42, 0.6], [31.10, 0.19, 0.42]]) {
        const startZ = railZ - travel / 2;
        assert.equal(city.hitsBridge(x + 2.5, y, startZ, radius), false, `start at rail height ${y}`);
        assert.equal(city.hitsBridge(x + 2.5, y, startZ + travel, radius), false, `end at rail height ${y}`);
        const t = city.sweepBridge(x + 2.5, y, startZ, 0, 0, travel, radius);
        assert.ok(Math.abs(t - (travel / 2 - depth / 2 - radius) / travel) < 1e-6);
      }
      const postStart = x + 5 - travel / 2;
      const postHeight = 31.45;
      // A smaller probe isolates the post between the two horizontal rails.
      assert.equal(city.hitsBridge(postStart, postHeight, railZ, 0.25), false);
      assert.equal(city.hitsBridge(postStart + travel, postHeight, railZ, 0.25), false);
      const t = city.sweepBridge(postStart, postHeight, railZ, travel, 0, 0, 0.25);
      assert.ok(Math.abs(t - (travel / 2 - 0.10 - 0.25) / travel) < 1e-6);
      assert.equal(city.sweepBridge(postStart, postHeight, railZ + 0.40, travel, 0, 0, 0.25), NO_HIT);
      assert.equal(city.sweepBridge(x + 2, 31.82, railZ + 0.82, travel, 0, 0, 0.6), NO_HIT);
    }
  }
});

test("a shallow sweep catches the rounded edge between clear endpoints without filling the corner", () => {
  const { x, z } = city.bridges[0];
  const railZ = z + 12.5;
  const radius = 0.6;
  const fromY = 32.62;
  const fromZ = railZ + 0.22;
  assert.equal(city.hitsBridge(x + 2.5, fromY, fromZ, radius), false);
  assert.equal(city.hitsBridge(x + 2.5, fromY - 0.72, fromZ + 0.72, radius), false);
  const t = city.sweepBridge(x + 2.5, fromY, fromZ, 0, -0.72, 0.72, radius);
  assert.ok(t > 0 && t < 0.5);
  assert.equal(city.sweepBridge(x + 2.5, fromY + 0.15, fromZ, 0, -0.72, 0.72, radius), NO_HIT);
});

test("building and ground sweeps return first contact and preserve overhead clearance", () => {
  const b = buildings[0];
  const from = new Vector3(b.x - b.w / 2 - 2, b.h, b.z);
  const to = from.clone().add(new Vector3(3, 0, 0));
  assert.ok(Math.abs(sweepBuildings(from, to, 0.5, [b]) - 0.5) < 1e-9);
  assert.equal(sweepBuildings(from.setY(b.h + 0.81), to.setY(b.h + 0.81), 0.5, [b]), NO_HIT);
  assert.ok(Math.abs(sweepGround(1.3, -0.5) - 0.5) < 1e-9);
  assert.equal(sweepGround(0.41, 0.42), NO_HIT);
});
