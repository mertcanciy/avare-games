type Point = [number, number, number];
type CollisionProbe = [number, number, number, number];

interface Plane {
  name: string;
  role: string;
  stats: [number, number, number];
  modelUrl: string | null;
  nozzles: { position: Point; radius: number }[];
  wingtips: [Point, Point];
  vapour: [Point, Point] | null;
  cockpitOffset: Point;
  collision: CollisionProbe[];
}

export const PLANE_IDS = ["f16", "f22", "su57", "a10"] as const;
export type PlaneId = (typeof PLANE_IDS)[number];
export const DEFAULT_PLANE: PlaneId = "f16";
export const PLANE_STORAGE_KEY = "saygimdan-f16-plane";

export function isPlaneId(value: string | null): value is PlaneId {
  return PLANE_IDS.some((id) => id === value);
}

export const PREVIEW_CAMERAS = [
  { id: "orbit", label: "Yörünge" },
  { id: "front", label: "Ön" },
  { id: "wing", label: "Kanat" },
  { id: "side", label: "Yan" },
] as const;
export type PreviewCamera = (typeof PREVIEW_CAMERAS)[number]["id"];

export const PLANES: Record<PlaneId, Plane> = {
  f16: {
    name: "F-16 Savaşan Şahin",
    role: "Çok rollü avcı",
    stats: [4, 4, 4],
    modelUrl: null,
    nozzles: [{ position: [0, 0.02, -7.85], radius: 0.43 }],
    wingtips: [[4.86, -0.08, -5.2], [-4.86, -0.08, -5.2]],
    vapour: [[0.95, 0.15, -0.1], [-0.95, 0.15, -0.1]],
    cockpitOffset: [0, 0.98, 2.25],
    collision: [[0, 0, 6.8, 0.8], [4.7, -0.1, -4, 0.6], [-4.7, -0.1, -4, 0.6], [0, 3.1, -6.2, 0.6], [0, -1.1, 2, 0.6]],
  },
  f22: {
    name: "F-22 Raptor",
    role: "Hayalet avcı",
    stats: [5, 4, 3],
    modelUrl: "/models/planes/f22.glb",
    nozzles: [{ position: [0.77, -0.15, -7.3], radius: 0.27 }, { position: [-0.77, -0.15, -7.3], radius: 0.27 }],
    wingtips: [[5.35, 0.02, -2.4], [-5.35, 0.02, -2.4]],
    vapour: [[1.2, 0.18, 2.2], [-1.2, 0.18, 2.2]],
    cockpitOffset: [0, 1.04, 2.85],
    collision: [[0, 0.07, 6.9, 0.65], [5.02, 0.02, -2.35, 0.42], [-5.02, 0.02, -2.35, 0.42], [2.05, 2.3, -5.42, 0.37], [-2.05, 2.3, -5.42, 0.37], [0, -0.62, 1.2, 0.4]],
  },
  su57: {
    name: "Su-57 Felon",
    role: "Çevik avcı",
    stats: [4, 5, 3],
    modelUrl: "/models/planes/su57.glb",
    nozzles: [{ position: [1.13, -0.34, -7.14], radius: 0.42 }, { position: [-1.13, -0.34, -7.14], radius: 0.42 }],
    wingtips: [[5.78, 0.05, -2.24], [-5.78, 0.05, -2.24]],
    vapour: [[2.05, 0.2, 2.35], [-2.05, 0.2, 2.35]],
    cockpitOffset: [0, 1.00, 2.98],
    collision: [[0, 0.05, 6.96, 0.66], [5.42, 0.06, -2.21, 0.42], [-5.42, 0.06, -2.21, 0.42], [2.4, 2.1, -5.59, 0.36], [-2.4, 2.1, -5.59, 0.36], [0, -0.7, 1, 0.4]],
  },
  a10: {
    name: "A-10 Thunderbolt II",
    role: "Yakın hava desteği",
    stats: [2, 3, 5],
    modelUrl: "/models/planes/a10.glb",
    nozzles: [{ position: [1.56, 1.03, -5.09], radius: 0.42 }, { position: [-1.56, 1.03, -5.09], radius: 0.42 }],
    wingtips: [[6.31, 0.05, 0.14], [-6.31, 0.05, 0.14]],
    vapour: null,
    cockpitOffset: [0, 1.10, 2.94],
    collision: [[0, 0, 6.73, 0.65], [5.96, 0.03, 0.15, 0.45], [-5.96, 0.03, 0.15, 0.45], [2.36, 1.43, -6, 0.36], [-2.36, 1.43, -6, 0.36], [0, -0.62, 0.8, 0.4]],
  },
};
