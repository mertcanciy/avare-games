import { FACADE_STYLES as STYLE, generateCity, mulberry32, type Building } from "../shared/cityGen";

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
const block = (i: number) => -HALF + roadWidth + blockSize / 2 + i * CELL;
const road = (i: number) => block(i) - CELL / 2;
const isBridge = (roadIndex: number) => roadIndex % 4 === 2;

export type CityTile = { x: number; z: number; w: number; d: number; color: string };
export type CityTree = { x: number; z: number; s: number; r: number };
export type CityVolume = Building & { solid?: boolean };

const BRIDGE_CLEARANCE = 28;
const BRIDGE_THICKNESS = 2.6;
const BRIDGE_APPROACH = 77;

function bridgeParts(bridge: CityTile) {
  const { x, z, w, d } = bridge;
  const top = BRIDGE_CLEARANCE + BRIDGE_THICKNESS;
  const slope = Math.atan2(top, BRIDGE_APPROACH);
  return [
    { x, y: BRIDGE_CLEARANCE + BRIDGE_THICKNESS / 2, z, w, h: BRIDGE_THICKNESS, d, roll: 0, color: "#777d85" },
    ...[-1, 1].flatMap((side) => [
      { x: x + side * (w / 2 - 7), y: BRIDGE_CLEARANCE / 2, z, w: 5, h: BRIDGE_CLEARANCE, d: d - 3, roll: 0, color: "#8f8a80" },
      { x: x + side * (w / 2 + BRIDGE_APPROACH / 2), y: top / 2 - BRIDGE_THICKNESS / 2, z,
        w: Math.hypot(BRIDGE_APPROACH, top), h: BRIDGE_THICKNESS, d, roll: -side * slope, color: "#777d85" },
      { x, y: top + 0.65, z: z + side * (d / 2 - 0.5), w, h: 1.3, d: 0.8, roll: 0, color: "#acb5bf" },
    ]),
  ].map(part => ({ ...part, cos: Math.cos(part.roll), sin: Math.sin(part.roll) }));
}

export function createFlightCity() {
  // Preserve the original city center.
  const core = generateCity({ ...COURSE_GRID, seed: 11, maxHeight: 175, towerChance: 0.2, skyline: false });
  const buildings: CityVolume[] = [...core.buildings];
  const tiles: CityTile[] = core.blockCenters.map(({ x, z }) => ({ x, z, w: blockSize, d: blockSize, color: "#a6a49a" }));
  const greens: CityTile[] = core.parks.map(p => ({ ...p, color: "#677147" }));
  const trees: CityTree[] = core.trees.filter((_, i) => i % 5 === 0);
  const roofs = core.hvac.filter((_, i) => i % 3 === 0);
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
        add(x, z, 36, 32, 126, STYLE.glass, 15).top = false;
        add(x, z, 24, 22, 183, STYLE.glass, 126).top = false;
        add(x, z, 12, 13, 204, STYLE.panel, 183).top = false;
        add(x, z, 2.5, 2.5, 226, STYLE.stone, 204, true);
      } else if (towers > 0) {
        for (const side of [-1, 1]) {
          const h = 41 + towers * 85 + rand() * 25;
          const bx = x + side * 15;
          const style = rand() < 0.7 ? STYLE.glass : STYLE.panel;
          add(bx, z, 27, 43, 9, STYLE.stone).top = false;
          add(bx, z, 23, 35, h, style, 9).top = false;
          const crown = add(bx, z, 15, 24, h + 8 + rand() * 18, style, h);
          setback(crown, 4, 0.56, 0.65, STYLE.panel, -2);
        }
      } else if (industrial) {
        const h = 8 + rand() * 8;
        const warehouse = add(x, z, 47 + rand() * 12, 44 + rand() * 14, h, rand() < 0.5 ? STYLE.panel : STYLE.stone, 0, true);
        if (warehouse.seed > 0.30) {
          setback(warehouse, 2.4, 0.84, 0.34, STYLE.office, -5);
          roofs.push({ x, z: z + 12, y: warehouse.h, w: 24, h: 0.9, d: 4 });
        } else {
          roofs.push({ x, z, y: h, w: 24, h: 0.9, d: 4 });
        }
      } else {
        for (const dx of [-16, 16]) {
          for (const dz of [-16, 16]) {
            const h = 9 + rand() * 18;
            const style = rand() < 0.55 ? STYLE.stucco : STYLE.brick;
            const home = add(x + dx, z + dz, 17 + rand() * 10, 15 + rand() * 10, h, style);
            if (h > 15 && home.seed > 0.38) {
              setback(home, home.seed > 0.72 ? 5.6 : 3.05, 0.73, 0.72, style, -0.08 * home.d);
            }
          }
        }
        if (rand() < 0.7) trees.push({ x: x + 30, z: z - 25 + rand() * 50, s: 1.15, r: rand() * 6 });
      }
    }
  }

  const canalMin = block(CANAL_FIRST) - blockSize / 2;
  const canalMax = block(CANAL_LAST) + blockSize / 2;
  const canal = { x: (canalMin + canalMax) / 2, width: canalMax - canalMin };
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
  function hitsBridge(x: number, y: number, z: number, radius: number) {
    if (Math.abs(x - canal.x) > canal.width / 2 + BRIDGE_APPROACH + BRIDGE_THICKNESS + radius ||
        y > BRIDGE_CLEARANCE + BRIDGE_THICKNESS + 1.3 + radius) return false;
    for (let i = 0; i < bridges.length; i++) {
      if (Math.abs(z - bridges[i].z) > roadWidth / 2 + radius) continue;
      for (const part of spans[i]) {
        if (Math.abs(z - part.z) > part.d / 2 + radius) continue;
        const dx = x - part.x;
        const dy = y - part.y;
        if (Math.abs(dx * part.cos + dy * part.sin) <= part.w / 2 + radius &&
            Math.abs(dy * part.cos - dx * part.sin) <= part.h / 2 + radius) return true;
      }
    }
    return false;
  }

  return { half: HALF, chunkSize: CHUNK, blockSize, roadWidth, chunks, bridges, bridgeParts: spans.flat(), canal, nearbyBuildings, hitsBridge };
}

export type FlightCityData = ReturnType<typeof createFlightCity>;
