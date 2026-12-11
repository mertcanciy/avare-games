import { FACADE_STYLES as STYLE, generateCity, mulberry32, type Building } from "../shared/cityGen";
import bridgeSpan from "./bridgeSpan.json";
import { NO_HIT, sweepSphere } from "./collision";

export const COURSE_GRID = { blocks: 16, blockSize: 70, roadWidth: 26 };
const BLOCKS = 32;
const { blockSize, roadWidth } = COURSE_GRID;
const CELL = blockSize + roadWidth;
const HALF = (BLOCKS * CELL + roadWidth) / 2;
const CENTER = (BLOCKS - COURSE_GRID.blocks) / 2;
const CHUNK = CELL * 4;
const CHUNKS = BLOCKS / 4;
const CANAL_FIRST = 25;
const CANAL_LAST = 26;
const WATERFRONT_TOWERS = [
  { column: 27, row: 17, side: 1, height: 218 },
  { column: 28, row: 17, side: -1, height: 237 },
  { column: 27, row: 19, side: 1, height: 229 },
  { column: 27, row: 21, side: 1, height: 206 },
  { column: 28, row: 21, side: -1, height: 224 },
] as const;
const block = (i: number) => -HALF + roadWidth + blockSize / 2 + i * CELL;
const road = (i: number) => block(i) - CELL / 2;
const isBridge = (roadIndex: number) => roadIndex % 4 === 2;

export type CityTile = { x: number; z: number; w: number; d: number; color: string };
export type CityTree = { x: number; z: number; s: number; r: number };
export type CityVolume = Building & { solid?: boolean; roof?: "clay" | "slate" | "garden"; beacon?: boolean };

function buildTier(b: CityVolume, y0: number, h: number, w: number, d: number, x = b.x, z = b.z): CityVolume {
  return { ...b, x, z, w, d, y0, h, top: false };
}

function shapeTower(b: CityVolume, pieces: CityVolume[]) {
  const { x, z, w, d, h, y0, seed } = b;
  const span = h - y0;
  if (!b.top || h < 61 || span < 13) {
    pieces.push(b);
    return;
  }
  const turn = seed < 0.5;
  const shift = seed > 0.5 ? 1 : -1;
  const shoulder = y0 + span * (0.60 + 0.18 * seed);
  const podium = y0 === 0 ? Math.min(12, span * 0.2) : y0;
  if (podium > 0 && y0 === 0) {
    pieces.push({ ...buildTier(b, y0, podium, w, d), style: STYLE.stone, roof: "garden" });
  }
  const stem = { ...b, style: seed < 0.72 ? STYLE.glass : b.style };
  if (seed < 0.30 && Math.min(w, d) > 8) {
    pieces.push(buildTier(stem, podium, shoulder, w * 0.57, d, x - w * 0.215, z));
    pieces.push(buildTier(stem, podium, shoulder, w * 0.43, d * 0.58, x + w * 0.285, z + d * 0.21));
  } else {
    pieces.push(buildTier(stem, podium, shoulder, w * (turn ? 0.77 : 0.96), d * (turn ? 0.96 : 0.73)));
  }
  const cap = h - Math.min(span * 0.17, 9);
  const capX = x + shift * w * 0.09;
  const capZ = z - shift * d * 0.10;
  pieces.push(buildTier(stem, shoulder, cap, w * (turn ? 0.50 : 0.66), d * (turn ? 0.68 : 0.46), capX, capZ));
  if (seed > 0.70 && Math.min(w, d) > 9) {
    const crown = cap + (h - cap) * 0.44;
    pieces.push({ ...buildTier(stem, cap, crown, w * 0.45, d * 0.48, capX, capZ), style: STYLE.panel, beacon: true });
    pieces.push({ ...buildTier(stem, crown, h, w * 0.14, d * 0.15, capX, capZ), style: STYLE.panel, solid: true, top: true, beacon: true });
  } else {
    pieces.push({ ...buildTier(stem, cap, h, w * (turn ? 0.31 : 0.52), d * (turn ? 0.57 : 0.28), capX, capZ),
      style: seed < 0.42 ? STYLE.glass : STYLE.panel, top: true, beacon: seed < 0.42 });
  }
}

function gardenCourt(x: number, z: number, seed: number, buildings: CityVolume[]) {
  const h = 14 + seed * 13;
  const base: CityVolume = {
    x, z, w: 54, d: 54, h, y0: 0, style: STYLE.stone, seed, kind: 1, colorIdx: STYLE.stone, top: false,
    roof: seed > 0.57 ? "garden" : "clay",
  };
  for (const side of [-1, 1]) {
    buildings.push({ ...buildTier(base, 0, h, 54, 12, x, z + side * 21), top: true });
    buildings.push({ ...buildTier(base, 0, h - 3, 11, 30, x + side * 21.5, z), top: true });
  }
}

function ridge(b: CityVolume, parts: CityVolume[]) {
  const rise = Math.min((b.h - b.y0) * 0.20, 4.8);
  const start = b.h - rise;
  const acrossX = b.w <= b.d;
  const roof = b.seed < 0.54 ? "clay" : "slate";
  parts.push(buildTier(b, b.y0, start, b.w, b.d));
  for (let i = 0; i < 3; i++) {
    const cross = [0.90, 0.63, 0.34][i];
    const length = 0.96 - i * 0.05;
    parts.push({ ...buildTier(b, start + rise * i / 3, start + rise * (i + 1) / 3,
      b.w * (acrossX ? cross : length), b.d * (acrossX ? length : cross)),
    solid: true, roof, top: i === 2 });
  }
}

function serviceYard(b: CityVolume, parts: CityVolume[]) {
  for (const side of [-1, 1]) {
    const x = b.x + side * b.w * 0.25;
    const z = b.z - side * 4;
    const d = b.d * 0.40;
    const w = b.w * 0.37;
    for (let i = -2; i <= 2; i++) {
      parts.push({ ...buildTier(b, 0, b.h * (side > 0 ? 0.76 : 0.90),
        w * 0.2, d * (1 - 0.15 * Math.abs(i)), x + i * w * 0.2, z), roof: "slate" });
    }
  }
  if (b.seed > 0.85) {
    const h = b.h * 1.22;
    const x = b.x - b.w * 0.31;
    const z = b.z + b.d * 0.31;
    const crane = { ...b, style: STYLE.panel, roof: "clay" as const };
    parts.push(buildTier(crane, 0, h, 2.1, 2.1, x, z));
    parts.push({ ...buildTier(crane, h, h + 1.4, b.w * 0.69, 1.5, b.x - b.w * 0.07, z), beacon: true });
  }
}

const BRIDGE_CLEARANCE = 28;
const BRIDGE_THICKNESS = 2.6;
const BRIDGE_APPROACH = 77;
const BRIDGE_LAMP_TOP = 35.6;
const BRIDGE_PYLON_TOP = bridgeSpan.legLevels[bridgeSpan.legLevels.length - 1][0];
const BRIDGE_PIER_HALF_WIDTH = Math.max(...bridgeSpan.pierLevels.map(level => level[1])) / 2;
const BRIDGE_PIER_HALF_DEPTH = Math.max(...bridgeSpan.pierLevels.map(level => level[2])) / 2;

function bridgeParts(bridge: CityTile) {
  const { x, z, w, d } = bridge;
  const top = BRIDGE_CLEARANCE + BRIDGE_THICKNESS;
  const slope = Math.atan2(top, BRIDGE_APPROACH);
  const { halfLength, pylonX, pylonZ, crossY, crossHeight, crossWidth, railings } = bridgeSpan;
  const { posts } = railings;
  return [
    { x, y: BRIDGE_CLEARANCE + BRIDGE_THICKNESS / 2, z, w, h: BRIDGE_THICKNESS, d, roll: 0, color: "#777d85", span: true },
    ...[-1, 1].flatMap((side) => [
      { x: x + side * (w / 2 + BRIDGE_APPROACH / 2), y: top / 2 - BRIDGE_THICKNESS / 2, z,
        w: Math.hypot(BRIDGE_APPROACH, top), h: BRIDGE_THICKNESS, d, roll: -side * slope, color: "#777d85", span: false },
      ...railings.rails.map(rail => ({
        ...rail, x, z: z + side * railings.offset, w: 2 * halfLength, roll: 0, color: "#acb5bf", span: true,
      })),
      ...Array.from({ length: Math.floor(2 * posts.halfRun / posts.spacing) + 1 }, (_, i) => ({
        x: x - posts.halfRun + i * posts.spacing, y: (posts.base + posts.top) / 2, z: z + side * railings.offset,
        w: posts.w, h: posts.top - posts.base, d: posts.d, roll: 0, color: "#4e6368", span: true,
      })),
      ...[5.8, 10.9].map(offset => ({
        x, y: 27.13, z: z + side * offset, w, h: 1.74, d: 0.92, roll: 0, color: "#4e6368", span: true,
      })),
      ...Array.from({ length: 11 }, (_, i) => {
        const postX = x + (i - 5) * 15;
        const postZ = z + side * 12.5;
        return [
          { x: postX, y: (top + BRIDGE_LAMP_TOP) / 2, z: postZ,
            w: 0.26, h: BRIDGE_LAMP_TOP - top, d: 0.39, roll: 0, color: "#4e6368", span: true },
          { x: postX + 0.36, y: 35.4, z: postZ,
            w: 0.72, h: 0.20, d: 0.52, roll: 0, color: "#4e6368", span: true },
        ];
      }).flat(),
      { x: x + side * pylonX, y: crossY, z, w: crossWidth, h: crossHeight, d: 2 * pylonZ, roll: 0, color: "#4e6368", span: true },
    ]),
  ].map(part => ({ ...part, cos: Math.cos(part.roll), sin: Math.sin(part.roll) }));
}

export function createFlightCity() {
  const core = generateCity({ ...COURSE_GRID, seed: 11, maxHeight: 175, towerChance: 0.2, skyline: false });
  const buildings: CityVolume[] = [];
  for (const b of core.buildings) {
    if (b.kind === 2 || b.h > 61) shapeTower(b, buildings);
    else if (b.top && b.y0 === 0 && b.h < 45 && Math.min(b.w, b.d) > 9 && b.x < -40 && b.seed > 0.49) ridge(b, buildings);
    else buildings.push(b.top && b.seed < 0.25 ? { ...b, roof: "garden" } : b);
  }
  const tiles: CityTile[] = core.blockCenters.map(({ x, z }) => ({ x, z, w: blockSize, d: blockSize, color: "#a6a49a" }));
  const greens: CityTile[] = core.parks.map(p => ({ ...p, color: "#677147" }));
  const trees: CityTree[] = core.trees.filter((_, i) => i % 2 === 0);
  const roofs: typeof core.hvac = [];
  const rand = mulberry32(74);

  function add(x: number, z: number, w: number, d: number, h: number, style: number, y0 = 0, solid = false) {
    const volume: CityVolume = { x, z, w, d, h, y0, style, seed: rand(), kind: h > 55 ? 2 : h > 20 ? 1 : 0, colorIdx: style, top: true, solid };
    buildings.push(volume);
    return volume;
  }

  function setback(base: CityVolume, rise: number, width: number, depth: number, style = base.style, offset = 0) {
    const crown = { ...base, z: base.z + offset, y0: base.h - rise, w: base.w * width, d: base.d * depth, style };
    base.h = crown.y0;
    base.top = false;
    buildings.push(crown);
  }

  for (let ix = 0; ix < BLOCKS; ix++) {
    for (let iz = 0; iz < BLOCKS; iz++) {
      if (ix >= CENTER && ix < BLOCKS - CENTER && iz >= CENTER && iz < BLOCKS - CENTER) continue;
      if (ix >= CANAL_FIRST && ix <= CANAL_LAST) continue;
      const x = block(ix);
      const z = block(iz);
      const waterfront = ix === CANAL_FIRST - 1 || ix === CANAL_LAST + 1;
      const industrial = iz < 8 && ix > 11;
      const towers = 1 - Math.hypot((ix - 28) / 4, (iz - 19) / 6);
      tiles.push({ x, z, w: blockSize, d: blockSize, color: industrial ? "#a29b8b" : "#aba999" });

      if ((waterfront && iz % 3 !== 0 && towers <= 0.2) || (!industrial && towers < 0 && rand() < 0.16)) {
        greens.push({ x, z, w: 62, d: 62, color: waterfront ? "#68794a" : "#767c50" });
        for (let i = 0; i < 8; i++) {
          const side = i < 4 ? -1 : 1;
          trees.push({ x: x + side * (16 + rand() * 10), z: z + ((i % 4) - 1.5) * 15, s: 1 + rand() * 0.7, r: rand() * 6 });
        }
      } else if (ix === 28 && iz === 19) {
        // Stepped waterfront landmark; each visible tier also participates in collisions.
        add(x, z, 56, 54, 15, STYLE.stone).top = false;
        add(x, z, 36, 32, 151, STYLE.glass, 15).top = false;
        add(x, z, 24, 22, 204, STYLE.glass, 151).top = false;
        add(x, z, 12, 13, 223, STYLE.panel, 204).top = false;
        add(x, z, 2.5, 2.5, 245, STYLE.stone, 223, true).beacon = true;
      } else if (towers > 0) {
        for (const side of [-1, 1]) {
          const h = 41 + towers * 85 + rand() * 25;
          const bx = x + side * 15;
          const style = rand() < 0.7 ? STYLE.glass : STYLE.panel;
          add(bx, z, 27, 43, 9, STYLE.stone).top = false;
          const tower = add(bx, z, 23, 35, h, style, 9);
          const crown = add(bx, z, 15, 24, h + 8 + rand() * 18, style, h);
          const tall = WATERFRONT_TOWERS.find(t => t.column === ix && t.row === iz && t.side === side);
          if (crown.h > 61) {
            buildings.length -= 2;
            shapeTower({ ...tower, h: tall?.height ?? crown.h }, buildings);
          } else {
            tower.top = false;
            setback(crown, 4, 0.56, 0.65, STYLE.panel, -2);
          }
        }
      } else if (industrial) {
        const h = 8 + rand() * 8;
        const warehouse = add(x, z, 47 + rand() * 12, 44 + rand() * 14, h, rand() < 0.5 ? STYLE.panel : STYLE.stone, 0, true);
        if (warehouse.seed > 0.71 && (ix + iz) % 2 === 0) {
          buildings.pop();
          serviceYard(warehouse, buildings);
        } else if (warehouse.seed > 0.30) {
          setback(warehouse, 2.4, 0.84, 0.34, STYLE.office, -5);
          roofs.push({ x, z: z + 12, y: warehouse.h, w: 24, h: 0.9, d: 4 });
        } else {
          roofs.push({ x, z, y: h, w: 24, h: 0.9, d: 4 });
        }
      } else {
        const first = buildings.length;
        const courtyard = ix < 8 && (ix + iz * 3) % 7 === 1;
        for (const dx of [-16, 16]) {
          for (const dz of [-16, 16]) {
            const h = 9 + rand() * 18;
            const style = rand() < 0.55 ? STYLE.stucco : STYLE.brick;
            const home = add(x + dx, z + dz, 17 + rand() * 10, 15 + rand() * 10, h, style);
            if (!courtyard && h > 12 && home.seed < 0.38 && ix < 17) {
              buildings.pop();
              ridge(home, buildings);
            } else if (!courtyard && h > 15 && home.seed > 0.38) {
              setback(home, home.seed > 0.72 ? 5.6 : 3.05, 0.73, 0.72, style, -0.08 * home.d);
            }
          }
        }
        if (courtyard) {
          const seed = buildings[first].seed;
          buildings.length = first;
          gardenCourt(x, z, seed, buildings);
          greens.push({ x, z, w: 31, d: 28, color: "#667345" });
          for (const dx of [-10, 10]) for (const dz of [-9, 9]) {
            trees.push({ x: x + dx, z: z + dz, s: 1.35, r: seed * 6 + Math.abs(dx + dz) });
          }
        }
        if (rand() < 0.7) trees.push({ x: x + 30, z: z - 25 + rand() * 50, s: 1.15, r: rand() * 6 });
      }
    }
  }

  const canalMin = block(CANAL_FIRST) - blockSize / 2;
  const canalMax = block(CANAL_LAST) + blockSize / 2;
  const canal = { x: (canalMin + canalMax) / 2, width: canalMax - canalMin };
  const landscape = mulberry32(902);
  for (const tile of tiles) {
    const ix = Math.round((tile.x - block(0)) / CELL);
    const iz = Math.round((tile.z - block(0)) / CELL);
    if (iz < 8 && ix > 11 || ix >= CENTER && ix < BLOCKS - CENTER && iz >= CENTER && iz < BLOCKS - CENTER) continue;
    const boulevard = iz % 4 === 0;
    const promenade = ix === CANAL_FIRST - 1 || ix === CANAL_LAST + 1;
    if (!(boulevard || promenade)) continue;
    for (let i = -2; i <= 2; i++) {
      const along = i * 12;
      const x = promenade ? tile.x + Math.sign(canal.x - tile.x) * 32 : tile.x + along;
      const z = promenade ? tile.z + along : tile.z - 32;
      trees.push({ x, z, s: 1.2 + landscape() * 0.55, r: landscape() * 6 });
    }
  }
  for (const park of greens) {
    if (park.w < 40 || park.d < 40) continue;
    for (const side of [-1, 1]) for (let i = 0; i < 4; i++) {
      trees.push({ x: park.x + side * park.w * (0.2 + landscape() * 0.16),
        z: park.z + (i - 1.5) * park.d * 0.19, s: 1.23 + landscape() * 0.53, r: landscape() * 6 });
    }
  }
  const bridges: CityTile[] = [];
  const marks: { x: number; z: number; turn: boolean }[] = [];
  for (let i = 0; i <= BLOCKS; i++) {
    if (isBridge(i)) bridges.push({ x: canal.x, z: road(i), w: canal.width, d: roadWidth, color: "#716c65" });
    for (let j = 0; j < BLOCKS; j++) {
      if (j < CANAL_FIRST || j > CANAL_LAST) marks.push({ x: block(j), z: road(i), turn: false });
      if (i <= CANAL_FIRST || i > CANAL_LAST) marks.push({ x: road(i), z: block(j), turn: true });
    }
  }

  const chunkIndex = (v: number) => Math.floor((v + HALF) / CHUNK);
  const chunks = Array.from({ length: CHUNKS * CHUNKS }, (_, i) => ({
    x: -HALF + (Math.floor(i / CHUNKS) + 0.5) * CHUNK,
    z: -HALF + (i % CHUNKS + 0.5) * CHUNK,
    buildings: [] as CityVolume[],
    tiles: [] as CityTile[],
    greens: [] as CityTile[],
    trees: [] as CityTree[],
    roofs: [] as typeof roofs,
    marks: [] as typeof marks,
  }));
  function distribute<T extends { x: number; z: number }>(items: T[], bucket: (chunk: (typeof chunks)[number]) => T[]) {
    for (const item of items) {
      const ix = Math.min(CHUNKS - 1, chunkIndex(item.x));
      const iz = Math.min(CHUNKS - 1, chunkIndex(item.z));
      bucket(chunks[ix * CHUNKS + iz]).push(item);
    }
  }
  distribute(buildings, c => c.buildings);
  distribute(tiles, c => c.tiles);
  distribute(greens, c => c.greens);
  distribute(trees, c => c.trees);
  distribute(roofs, c => c.roofs);
  distribute(marks, c => c.marks);

  function nearbyBuildings(x: number, y: number, z: number, out: Building[]) {
    out.length = 0;
    const range = 80;
    // All footprints fit within one block, so a half-block pad covers boxes crossing a chunk seam.
    const pad = range + blockSize / 2;
    for (let ix = Math.max(0, chunkIndex(x - pad)); ix <= Math.min(CHUNKS - 1, chunkIndex(x + pad)); ix++) {
      for (let iz = Math.max(0, chunkIndex(z - pad)); iz <= Math.min(CHUNKS - 1, chunkIndex(z + pad)); iz++) {
        for (const b of chunks[ix * CHUNKS + iz].buildings) {
          if (b.h < y - 40 || b.y0 > y + 40) continue;
          if (Math.abs(b.x - x) > b.w / 2 + range || Math.abs(b.z - z) > b.d / 2 + range) continue;
          out.push(b);
        }
      }
    }
  }

  const spans = bridges.map(bridgeParts);
  const pylonSections = [bridgeSpan.pierLevels, bridgeSpan.legLevels].flatMap(levels =>
    levels.slice(1).map(([top, topW, topD], i) => {
      const [base, baseW, baseD] = levels[i];
      return { base, top, halfW: baseW / 2, halfD: baseD / 2,
        slopeW: (topW - baseW) / (2 * (top - base)), slopeD: (topD - baseD) / (2 * (top - base)) };
    }));
  const spanShapes = spans.map(parts => parts.map(part => ({
    ...part, base: -part.h / 2, top: part.h / 2, halfW: part.w / 2, halfD: part.d / 2,
  })));
  const pylonOffsets = [-bridgeSpan.pylonX, bridgeSpan.pylonX];
  const legOffsets = [-bridgeSpan.pylonZ, bridgeSpan.pylonZ];
  function sweepBridge(x: number, y: number, z: number, dx: number, dy: number, dz: number, radius: number, limit = 1) {
    const minX = Math.min(x, x + dx);
    const maxX = Math.max(x, x + dx);
    const reach = canal.width / 2 + BRIDGE_APPROACH + BRIDGE_THICKNESS + radius;
    if (minX > canal.x + reach || maxX < canal.x - reach ||
        Math.min(y, y + dy) > BRIDGE_PYLON_TOP + radius) return NO_HIT;
    const minZ = Math.min(z, z + dz);
    const maxZ = Math.max(z, z + dz);
    const halfBridge = Math.max(roadWidth / 2, bridgeSpan.pylonZ + BRIDGE_PIER_HALF_DEPTH) + radius;
    let hit = NO_HIT;
    for (let i = 0; i < bridges.length; i++) {
      const bridgeZ = bridges[i].z;
      if (minZ > bridgeZ + halfBridge || maxZ < bridgeZ - halfBridge) continue;
      for (const offsetX of pylonOffsets) {
        const pylonX = canal.x + offsetX;
        if (minX > pylonX + BRIDGE_PIER_HALF_WIDTH + radius || maxX < pylonX - BRIDGE_PIER_HALF_WIDTH - radius) continue;
        for (const offsetZ of legOffsets) {
          const pylonZ = bridgeZ + offsetZ;
          if (minZ > pylonZ + BRIDGE_PIER_HALF_DEPTH + radius || maxZ < pylonZ - BRIDGE_PIER_HALF_DEPTH - radius) continue;
          for (const shape of pylonSections) {
            hit = Math.min(hit, sweepSphere(x - pylonX, y, z - pylonZ, dx, dy, dz, radius, shape, Math.min(hit, limit)));
          }
        }
      }
      for (const part of spanShapes[i]) {
        if (minZ > part.z + part.halfD + radius || maxZ < part.z - part.halfD - radius) continue;
        const px = x - part.x;
        const py = y - part.y;
        hit = Math.min(hit, sweepSphere(
          px * part.cos + py * part.sin, py * part.cos - px * part.sin, z - part.z,
          dx * part.cos + dy * part.sin, dy * part.cos - dx * part.sin, dz,
          radius, part, Math.min(hit, limit),
        ));
      }
    }
    return hit;
  }

  function hitsBridge(x: number, y: number, z: number, radius: number) {
    return sweepBridge(x, y, z, 0, 0, 0, radius, 0) !== NO_HIT;
  }

  return { half: HALF, chunkSize: CHUNK, blockSize, roadWidth, chunks, bridges, bridgeParts: spans.flat(), canal, nearbyBuildings, hitsBridge, sweepBridge };
}

export type FlightCityData = ReturnType<typeof createFlightCity>;
