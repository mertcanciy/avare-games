import { mulberry32 } from "../shared/cityGen";
import type { FlightCityData } from "./city";

type Chunk = FlightCityData["chunks"][number];
type Detail = { x: number; y: number; z: number; w: number; h: number; d: number; color: string };

export function chunkDetails(chunk: Chunk, halfBlock: number, canal: FlightCityData["canal"]) {
  const props: Detail[] = [];
  const random = mulberry32(Math.round(chunk.x * 17 + chunk.z * 311));
  const cars = ["#ad6a58", "#d4c7a6", "#557785", "#474d4d", "#bac2c3"];
  function add(x: number, y: number, z: number, w: number, h: number, d: number, color: string) {
    props.push({ x, y, z, w, h, d, color });
  }

  for (const tile of chunk.tiles) {
    const x = tile.x - halfBlock + 2.5;
    const z = tile.z - halfBlock + 6;
    add(x, 2.2, z, 0.19, 4.4, 0.19, "#5f6a66");
    add(x - 0.52, 4.42, z, 1.2, 0.16, 0.31, "#635f4c");
    add(x - 0.91, 4.32, z, 0.40, 0.08, 0.26, "#e4d7aa");
    if (random() < 0.54 && Math.abs(tile.x - canal.x) > canal.width * 0.5 + halfBlock + 8) {
      const carX = x - 4.2;
      const carZ = z + 7 + random() * 43;
      const color = cars[Math.floor(random() * cars.length)];
      add(carX, 0.58, carZ, 1.9, 0.64, 4.4, color);
      add(carX, 1.05, carZ - 0.22, 1.52, 0.37, 2.55, "#344a53");
      add(carX, 1.27, carZ - 0.22, 1.42, 0.10, 1.56, color);
      for (const dx of [-0.83, 0.83]) {
        add(carX + dx, 0.30, carZ - 1.31, 0.36, 0.58, 0.67, "#303330");
        add(carX + dx, 0.30, carZ + 1.31, 0.36, 0.58, 0.67, "#303330");
      }
    }
  }
  for (const t of chunk.trees) add(t.x, t.s, t.z, t.s * 0.35, t.s * 2, t.s * 0.35, "#74644e");
  for (const p of chunk.greens) {
    for (const side of [-1, 1]) {
      add(p.x + side * 5, 0.75, p.z - p.d * 0.26, 1, 0.65, 3.5, "#a3855b");
      add(p.x + side * 5, 1.10, p.z - p.d * 0.26, 0.22, 0.47, 3.5, "#7e674d");
    }
  }

  const roof = chunk.roofs.map(p => ({ ...p, y: p.y + p.h / 2, color: "#969a93" }));
  for (const b of chunk.buildings) {
    if (!b.top || b.w < 12 || b.d < 11 || b.seed < 0.44 || b.solid) continue;
    const x = b.x + b.w * 0.24;
    const z = b.z - b.d * 0.22;
    roof.push({ x, y: b.h + 0.55, z, w: 3.7, h: 1.1, d: 2.9, color: "#aba89a" });
    if (b.h > 35 && b.seed > 0.83) {
      roof.push({ x, y: b.h + 1.5, z, w: 0.17, h: 3, d: 0.17, color: "#696e6a" });
      roof.push({ x, y: b.h + 2.58, z, w: 2, h: 0.12, d: 0.12, color: "#696e6a" });
    } else {
      roof.push({ x: x - 3.5, y: b.h + 0.25, z, w: 2.6, h: 0.5, d: 1.9, color: "#777e78" });
    }
  }
  return { street: props, roof };
}

export function avenueTraffic(city: FlightCityData) {
  const random = mulberry32(328);
  const spacing = city.blockSize + city.roadWidth;
  const edge = city.half - city.roadWidth / 2;
  const palette = ["#d3c3aa", "#a45439", "#3e6870", "#9dafa8", "#30414c", "#cfa64e"];
  const cars: { x: number; phase: number; velocity: number; color: string; length: number }[] = [];
  for (let x = -edge + 2 * spacing; x < edge; x += 4 * spacing) {
    if (Math.abs(x - city.canal.x) < city.canal.width / 2 + 90) continue;
    for (const direction of [-1, 1]) for (let i = 0; i < 15; i++) {
      cars.push({ x: x + direction * 4.2, phase: (i + random() * 0.65) / 15,
        velocity: direction * (11 + random() * 3), color: palette[Math.floor(random() * palette.length)],
        length: 4.4 + random() * 1.6 });
    }
  }
  return cars;
}
