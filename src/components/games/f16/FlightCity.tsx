"use client";

import { Suspense, useLayoutEffect, useRef } from "react";
import { useGLTF } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { makeFacadeAttributes } from "../shared/facade";
import { asphaltTexture, roadMarkingTexture } from "../shared/streetAssets";
import { mulberry32 } from "../shared/cityGen";
import type { FlightCityData } from "./city";
import { avenueTraffic, chunkDetails } from "./cityDetails";
import { applyGroundOcclusion, cityGroundOcclusion, flightFacade, flightPaving, flightWater } from "./cityMaterials";

type Batch = {
  mesh: THREE.InstancedMesh;
  disposeGeometry?: boolean;
};

const transform = new THREE.Object3D();
const tint = new THREE.Color();
const groundNormal = -Math.PI / 2;

function batch<T>(
  name: string,
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  items: T[],
  place: (item: T, o: THREE.Object3D) => void,
  color?: (item: T, c: THREE.Color) => void,
): Batch {
  const mesh = new THREE.InstancedMesh(geometry, material, items.length);
  mesh.name = name;
  items.forEach((item, i) => {
    transform.position.set(0, 0, 0);
    transform.rotation.set(0, 0, 0);
    transform.scale.set(1, 1, 1);
    place(item, transform);
    transform.updateMatrix();
    mesh.setMatrixAt(i, transform.matrix);
    if (color) {
      color(item, tint);
      mesh.setColorAt(i, tint);
    }
  });
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.computeBoundingSphere();
  return { mesh };
}

function fieldTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext("2d")!;
  const rand = mulberry32(91);
  for (let i = 0; i < 8; i++) {
    for (let j = 0; j < 8; j++) {
      ctx.fillStyle = ["#777654", "#747957", "#84805e", "#938362"][Math.floor(rand() * 4)];
      ctx.fillRect(i * 32, j * 32, 32, 32);
      ctx.fillStyle = "#53593f";
      ctx.fillRect(i * 32, j * 32, 32, 1);
      ctx.fillRect(i * 32, j * 32, 1, 32);
    }
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(12, 12);
  map.anisotropy = 4;
  return map;
}

function fieldGeometry(half: number) {
  const extent = 6000;
  const positions: number[] = [];
  const uvs: number[] = [];
  // Outer and inner quads share the city edge without putting fields beneath the water.
  for (const r of [extent, half]) {
    for (const [x, z] of [[-r, -r], [r, -r], [r, r], [-r, r]]) {
      positions.push(x, 0, z);
      uvs.push(x / (extent * 2) + 0.5, 0.5 - z / (extent * 2));
    }
  }
  const indices: number[] = [];
  for (let i = 0; i < 4; i++) {
    const next = (i + 1) % 4;
    indices.push(i, i + 4, next, next, i + 4, next + 4);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function canalGeometry(city: FlightCityData) {
  const geometry = new THREE.PlaneGeometry(city.canal.width, city.half * 2);
  geometry.rotateX(groundNormal);
  geometry.translate(city.canal.x, 0, 0);
  return geometry;
}

function treeCrown(geometry: THREE.BufferGeometry, round: boolean) {
  const position = geometry.getAttribute("position");
  const colors = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i);
    const y = position.getY(i);
    const z = position.getZ(i);
    if (round) {
      const lobes = 1 + 0.19 * Math.sin(Math.atan2(z, x) * 3 + y * 2) * (1 - y * y);
      position.setXYZ(i, x * lobes, y + 0.12 * x, z * lobes);
    }
    const shade = THREE.MathUtils.lerp(0.55, 1, THREE.MathUtils.clamp(0.5 + y * (round ? 0.5 : 1), 0, 1));
    colors.fill(shade, i * 3, i * 3 + 3);
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  return geometry;
}

const bridgeAsset = "/models/f16-canal-bridge.glb";

function BridgeSpans({ bridges }: { bridges: FlightCityData["bridges"] }) {
  const { scene } = useGLTF(bridgeAsset, false, false);
  const bridge = scene.getObjectByName("Canal_span") as THREE.Mesh<THREE.BufferGeometry, THREE.Material>;
  const group = useRef<THREE.Group>(null);
  useLayoutEffect(() => {
    const parent = group.current!;
    const { mesh } = batch("Bridge decks and steelwork", bridge.geometry, bridge.material, bridges, (p, o) => {
      o.position.set(p.x, 0, p.z);
    });
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return () => {
      parent.remove(mesh);
      mesh.dispose();
    };
  }, [bridge, bridges]);
  return <group ref={group} />;
}

function makeCityMeshes(city: FlightCityData, night: number) {
  const { half, canal, chunks, blockSize, roadWidth } = city;
  const root = new THREE.Group();
  const batches: Batch[] = [];
  const box = new THREE.BoxGeometry();
  const plane = new THREE.PlaneGeometry();
  const crown = treeCrown(new THREE.SphereGeometry(1, 9, 5), true);
  const distantCrown = treeCrown(new THREE.SphereGeometry(1, 5, 3), true);
  const conifer = treeCrown(new THREE.ConeGeometry(1, 1, 8), false);
  const asphalt = asphaltTexture().clone();
  const fields = fieldTexture();
  asphalt.repeat.set(1 / 8, 1 / 8);
  asphalt.needsUpdate = true;

  const facade = flightFacade(night);
  const hardscape = new THREE.MeshStandardMaterial({ roughness: 0.94 });
  const paving = flightPaving();
  const greenery = new THREE.MeshStandardMaterial({ roughness: 1, vertexColors: true });
  const roads = new THREE.MeshStandardMaterial({ map: asphalt, color: "#d1c7b9", roughness: 0.95 });
  const occlusion = cityGroundOcclusion(city);
  applyGroundOcclusion(paving, occlusion, half);
  applyGroundOcclusion(roads, occlusion, half);
  const { material: water, time: waterTime, slopeTexture } = flightWater(night, canal);
  const outside = new THREE.MeshStandardMaterial({ map: fields, roughness: 1 });
  const marking = new THREE.MeshBasicMaterial({
    map: roadMarkingTexture(blockSize, roadWidth),
    opacity: 0.76,
    transparent: true,
    depthWrite: false,
  });

  function ground(x: number, w: number) {
    const d = half * 2;
    const geo = plane.clone();
    const uv = geo.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, x + (uv.getX(i) - 0.5) * w, uv.getY(i) * d);
    const mesh = new THREE.Mesh(geo, roads);
    mesh.position.x = x;
    mesh.rotation.x = groundNormal;
    mesh.scale.set(w, d, 1);
    mesh.receiveShadow = true;
    root.add(mesh);
    return geo;
  }

  const left = canal.x - canal.width / 2;
  const right = canal.x + canal.width / 2;
  const fieldGeo = fieldGeometry(half);
  const waterGeo = canalGeometry(city);
  const canalSurface = new THREE.Mesh(waterGeo, water);
  canalSurface.receiveShadow = true;
  root.add(new THREE.Mesh(fieldGeo, outside), canalSurface);
  const groundGeos = [
    fieldGeo,
    waterGeo,
    ground((left - half) / 2, left + half),
    ground((right + half) / 2, half - right),
  ];

  function append(group: THREE.Group, entry: Batch, casts = false, receives = true) {
    entry.mesh.castShadow = casts;
    entry.mesh.receiveShadow = receives;
    batches.push(entry);
    group.add(entry.mesh);
    return entry.mesh;
  }

  append(root, batch("Bridge ramps", box, hardscape, city.bridgeParts.filter(p => !p.span), (p, o) => {
    o.position.set(p.x, p.y, p.z);
    o.scale.set(p.w, p.h, p.d);
    o.rotation.z = p.roll;
  }, (p, c) => c.set(p.color)), true);
  const surfaces = chunks.flatMap(chunk => [
    ...chunk.tiles.map(t => ({ ...t, height: 0.18 })),
    ...chunk.greens.flatMap(t => [
      { ...t, height: 0.26 },
      { ...t, w: t.w * 0.11, height: 0.28, color: "#b1a48b" },
      { ...t, d: t.d * 0.08, height: 0.29, color: "#b1a48b" },
      { ...t, w: t.w * 0.27, d: t.d * 0.24, height: 0.31, color: "#c5b69c" },
    ]),
  ]);
  for (const side of [-1, 1]) {
    const x = canal.x + side * canal.width / 2;
    surfaces.push({ x: x + side * 0.45, z: 0, w: 0.9, d: half * 2, height: 0.23, color: "#777f78" });
    surfaces.push({ x: x + side * 1.95, z: 0, w: 2.1, d: half * 2, height: 0.23, color: "#b3a795" });
  }
  for (const { x, y, z, w, h, d } of city.bridgeParts.filter(p => p.x === canal.x && p.d === roadWidth)) {
    for (const side of [-1, 1]) {
      const height = y + h / 2 + 0.04;
      surfaces.push({ x, w, z: z + side * d * 0.39, d: 2.4, height, color: "#b0aaa1" });
      surfaces.push({ x, w, z: z + side * 0.17, d: 0.12, height, color: "#d8b47b" });
    }
  }
  append(root, batch("City parcels", plane, paving, surfaces, (t, o) => {
    o.position.set(t.x, t.height, t.z);
    o.rotation.x = groundNormal;
    o.scale.set(t.w, t.d, 1);
  }, (t, c) => c.set(t.color)));

  const cars = avenueTraffic(city);
  const trafficParts = cars.flatMap(car => [{ ...car, cabin: false }, { ...car, cabin: true }]);
  const traffic = append(root, batch("Avenue traffic", box, hardscape, trafficParts, (car, o) => {
    o.scale.set(car.cabin ? 1.55 : 2.10, car.cabin ? 0.50 : 0.68, car.length * (car.cabin ? 0.60 : 1));
  }, (car, c) => c.set(car.cabin ? "#344954" : car.color)), false, false);
  traffic.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  traffic.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Math.SQRT2 * half + 3);
  const travel = half * 2 - roadWidth;
  let trafficAt = -1;
  function updateTraffic(time: number) {
    if (time - trafficAt < 1 / 30) return;
    trafficAt = time;
    const { matrix, rotation, position, scale } = transform;
    rotation.set(0, 0, 0);
    for (let i = 0; i < trafficParts.length; i++) {
      const car = trafficParts[i];
      const z = THREE.MathUtils.euclideanModulo(car.phase * travel + car.velocity * time, travel) - travel * 0.5;
      position.set(car.x, car.cabin ? 1.03 : 0.47, z);
      scale.set(car.cabin ? 1.55 : 2.10, car.cabin ? 0.50 : 0.68, car.length * (car.cabin ? 0.60 : 1));
      transform.updateMatrix();
      traffic.setMatrixAt(i, matrix);
    }
    traffic.instanceMatrix.needsUpdate = true;
  }
  updateTraffic(0);

  const nearDetails: { x: number; z: number; mesh: THREE.InstancedMesh; range: number }[] = [];
  const treeLods: { x: number; z: number; mesh: THREE.InstancedMesh }[] = [];
  for (const chunk of chunks) {
    const group = new THREE.Group();
    root.add(group);

    if (chunk.buildings.length) {
      const geometry = box.clone();
      const { aBox, aParams } = makeFacadeAttributes(chunk.buildings);
      geometry.setAttribute("aBox", aBox);
      geometry.setAttribute("aParams", aParams);
      const trims = new Float32Array(chunk.buildings.length * 2);
      chunk.buildings.forEach((b, i) => {
        trims[i * 2] = b.roof === "clay" ? 10 : b.roof === "slate" ? 12 : b.roof === "garden" ? 15 : 0;
        trims[i * 2 + 1] = b.beacon ? 1 : 0;
      });
      geometry.setAttribute("aTrim", new THREE.InstancedBufferAttribute(trims, 2));
      const entry = batch("City buildings", geometry, facade.material, chunk.buildings, (b, o) => {
        o.position.set(b.x, (b.y0 + b.h) / 2, b.z);
        o.scale.set(b.w, b.h - b.y0, b.d);
      });
      entry.disposeGeometry = true;
      append(group, entry, true);
    }

    function detail(mesh: THREE.InstancedMesh, range: number) {
      nearDetails.push({ x: chunk.x, z: chunk.z, mesh, range });
    }

    if (chunk.marks.length) detail(append(group, batch("City road markings", plane, marking, chunk.marks, (m, o) => {
      o.position.set(m.x, 0.025, m.z);
      o.rotation.set(groundNormal, 0, m.turn ? Math.PI / 2 : 0);
      o.scale.set(blockSize, roadWidth, 1);
    }), false, false), 850);

    const deciduous = chunk.trees.filter(t => t.r % 1 < 0.78);
    if (deciduous.length) {
      const mesh = append(group, batch("Deciduous trees", crown, greenery, deciduous, (t, o) => {
        o.position.set(t.x, 2.4 * t.s, t.z);
        o.rotation.y = t.r;
        o.scale.set((1.38 + t.r % 0.55) * t.s, (1.12 + t.r % 0.55) * t.s, (1.29 + t.r % 0.45) * t.s);
      }, (t, c) => c.setHSL(0.20 + 0.13 * (t.r % 1), 0.29 + 0.16 * (t.r % 1), 0.18 + 0.11 * (t.r % 1))));
      treeLods.push({ x: chunk.x, z: chunk.z, mesh });
    }
    const evergreen = chunk.trees.filter(t => t.r % 1 >= 0.78);
    if (evergreen.length) append(group, batch("Evergreen trees", conifer, greenery, evergreen, (t, o) => {
      o.position.set(t.x, 2.6 * t.s, t.z);
      o.rotation.y = t.r;
      o.scale.set((0.93 + t.r % 0.36) * t.s, (2.95 + t.r % 0.7) * t.s, (0.93 + t.r % 0.36) * t.s);
    }, (t, c) => c.setHSL(0.28 + 0.08 * (t.r % 1), 0.32, 0.15 + 0.09 * (t.r % 0.65))));

    const { roof, street } = chunkDetails(chunk, blockSize / 2, canal);
    const smallProps = [...roof, ...street];
    if (smallProps.length) detail(append(group, batch("City furniture and roof details", box, hardscape, smallProps, (p, o) => {
      o.position.set(p.x, p.y, p.z);
      o.scale.set(p.w, p.h, p.d);
    }, (p, c) => c.set(p.color)), false), 460);
  }

  function dispose() {
    for (const { mesh, disposeGeometry } of batches) {
      mesh.dispose();
      if (disposeGeometry) mesh.geometry.dispose();
    }
    for (const geo of [...groundGeos, box, plane, crown, distantCrown, conifer]) geo.dispose();
    for (const material of [hardscape, paving, greenery, roads, water, outside, marking]) material.dispose();
    facade.dispose();
    asphalt.dispose();
    fields.dispose();
    occlusion.dispose();
    slopeTexture.dispose();
  }

  const last = new THREE.Vector3(Infinity, Infinity, Infinity);
  function updateDetails(position: THREE.Vector3) {
    const { x, y, z } = position;
    if (Math.abs(x - last.x) + Math.abs(y - last.y) + Math.abs(z - last.z) < 24) return;
    last.copy(position);
    for (const chunk of nearDetails) {
      const dx = Math.max(0, Math.abs(chunk.x - x) - city.chunkSize / 2);
      const dz = Math.max(0, Math.abs(chunk.z - z) - city.chunkSize / 2);
      const d2 = dx * dx + dz * dz + y * y;
      chunk.mesh.visible = d2 < (chunk.range + (chunk.mesh.visible ? 60 : 0)) ** 2;
    }
    for (const { x: cx, z: cz, mesh } of treeLods) {
      const dx = Math.max(0, Math.abs(cx - x) - city.chunkSize / 2);
      const dz = Math.max(0, Math.abs(cz - z) - city.chunkSize / 2);
      mesh.geometry = dx * dx + dz * dz + y * y < (mesh.geometry === crown ? 330 : 280) ** 2 ? crown : distantCrown;
    }
  }

  return { root, updateDetails, updateTraffic, waterTime, dispose };
}

export default function FlightCity({ city, night }: { city: FlightCityData; night: number }) {
  const group = useRef<THREE.Group>(null);
  const updateCity = useRef<((position: THREE.Vector3, time: number) => void) | null>(null);
  useLayoutEffect(() => {
    const parent = group.current!;
    const { root, updateDetails, updateTraffic, waterTime, dispose } = makeCityMeshes(city, night);
    parent.add(root);
    updateCity.current = (position, time) => {
      updateDetails(position);
      updateTraffic(time);
      waterTime.value = time;
    };
    return () => {
      parent.remove(root);
      updateCity.current = null;
      dispose();
    };
  }, [city, night]);

  useFrame(({ camera, clock }) => updateCity.current?.(camera.position, clock.elapsedTime));

  return <group ref={group}>
    <Suspense fallback={null}><BridgeSpans bridges={city.bridges} /></Suspense>
  </group>;
}
