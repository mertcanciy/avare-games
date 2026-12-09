"use client";

import { useLayoutEffect, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { getFacadeMaterial, makeFacadeAttributes } from "../shared/facade";
import { asphaltTexture, roadMarkingTexture } from "../shared/streetAssets";
import { mulberry32 } from "../shared/cityGen";
import type { CityTile, FlightCityData } from "./city";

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
  const edges = [-city.half];
  for (const bridge of city.bridges) edges.push(bridge.z - bridge.d / 2, bridge.z + bridge.d / 2);
  edges.push(city.half);
  const geometry = new THREE.PlaneGeometry(city.canal.width, city.half * 2, 1, edges.length - 1);
  const position = geometry.attributes.position;
  for (let i = 0; i < edges.length; i++) {
    position.setY(2 * i, -edges[i]);
    position.setY(2 * i + 1, -edges[i]);
  }
  // Keep the spans between bridge decks, with no depth overlap beneath a deck.
  geometry.setIndex(Array.from(geometry.index!.array).filter((_, i) => Math.floor(i / 6) % 2 === 0));
  geometry.rotateX(groundNormal);
  geometry.translate(city.canal.x, 0, 0);
  return geometry;
}

function makeCityMeshes(city: FlightCityData, night: number) {
  const { half, canal, chunks, blockSize, roadWidth } = city;
  const root = new THREE.Group();
  const batches: Batch[] = [];
  const box = new THREE.BoxGeometry();
  const plane = new THREE.PlaneGeometry();
  const crown = new THREE.IcosahedronGeometry(1);
  const asphalt = asphaltTexture().clone();
  const fields = fieldTexture();
  asphalt.repeat.set(1 / 8, 1 / 8);
  asphalt.needsUpdate = true;

  const facade = getFacadeMaterial();
  facade.uniforms.uNight.value = night;
  const hardscape = new THREE.MeshStandardMaterial({ roughness: 0.94 });
  const greenery = new THREE.MeshStandardMaterial({ roughness: 1 });
  const roof = new THREE.MeshStandardMaterial({ color: "#84847e", roughness: 0.8 });
  const roads = new THREE.MeshStandardMaterial({ map: asphalt, color: "#c2bcb4", roughness: 0.95 });
  const water = new THREE.MeshStandardMaterial({ color: "#365e64", roughness: 0.3, metalness: 0.35 });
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
  root.add(new THREE.Mesh(fieldGeo, outside), new THREE.Mesh(waterGeo, water));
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

  function slabs(tiles: CityTile[], height: number, bottom: number) {
    return batch("City blocks", box, hardscape, tiles, (t, o) => {
      o.position.set(t.x, bottom + height / 2, t.z);
      o.scale.set(t.w, height, t.d);
    }, (t, c) => c.set(t.color));
  }

  append(root, slabs(city.bridges, 0.45, -0.44));
  const surfaces = chunks.flatMap(chunk => [
    ...chunk.tiles.map(t => ({ ...t, height: 0.18 })),
    ...chunk.greens.map(t => ({ ...t, height: 0.26 })),
  ]);
  append(root, batch("City parcels", plane, hardscape, surfaces, (t, o) => {
    o.position.set(t.x, t.height, t.z);
    o.rotation.x = groundNormal;
    o.scale.set(t.w, t.d, 1);
  }, (t, c) => c.set(t.color)));

  const nearDetails: { x: number; z: number; meshes: THREE.InstancedMesh[] }[] = [];
  for (const chunk of chunks) {
    const group = new THREE.Group();
    root.add(group);

    if (chunk.buildings.length) {
      const geometry = box.clone();
      const { aBox, aParams } = makeFacadeAttributes(chunk.buildings);
      geometry.setAttribute("aBox", aBox);
      geometry.setAttribute("aParams", aParams);
      const entry = batch("City buildings", geometry, facade.material, chunk.buildings, (b, o) => {
        o.position.set(b.x, (b.y0 + b.h) / 2, b.z);
        o.scale.set(b.w, b.h - b.y0, b.d);
      });
      entry.disposeGeometry = true;
      append(group, entry, true);
    }

    const details: THREE.InstancedMesh[] = [];
    if (chunk.marks.length) details.push(append(group, batch("City road markings", plane, marking, chunk.marks, (m, o) => {
      o.position.set(m.x, 0.025, m.z);
      o.rotation.set(groundNormal, 0, m.turn ? Math.PI / 2 : 0);
      o.scale.set(blockSize, roadWidth, 1);
    }), false, false));

    if (chunk.trees.length) append(group, batch("City trees", crown, greenery, chunk.trees, (t, o) => {
      o.position.set(t.x, 2.8 * t.s, t.z);
      o.rotation.y = t.r;
      o.scale.set(2.3 * t.s, 3.15 * t.s, 2.3 * t.s);
    }, (t, c) => c.setHSL(0.22 + 0.045 * (t.r % 1), 0.30, 0.23 + 0.09 * (t.r % 1))));

    if (chunk.roofs.length) details.push(append(group, batch("City roof details", box, roof, chunk.roofs, (p, o) => {
      o.position.set(p.x, p.y + p.h / 2, p.z);
      o.scale.set(p.w, p.h, p.d);
    }), false));

    nearDetails.push({ x: chunk.x, z: chunk.z, meshes: details });
  }

  function dispose() {
    for (const { mesh, disposeGeometry } of batches) {
      mesh.dispose();
      if (disposeGeometry) mesh.geometry.dispose();
    }
    for (const geo of [...groundGeos, box, plane, crown]) geo.dispose();
    for (const material of [hardscape, greenery, roof, roads, water, outside, marking]) material.dispose();
    asphalt.dispose();
    fields.dispose();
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
      for (const mesh of chunk.meshes) mesh.visible = d2 < (mesh.visible ? 910 ** 2 : 850 ** 2);
    }
  }

  return { root, updateDetails, dispose };
}

export default function FlightCity({ city, night }: { city: FlightCityData; night: number }) {
  const group = useRef<THREE.Group>(null);
  const updateLod = useRef<((position: THREE.Vector3) => void) | null>(null);
  useLayoutEffect(() => {
    const parent = group.current!;
    const { root, updateDetails, dispose } = makeCityMeshes(city, night);
    parent.add(root);
    updateLod.current = updateDetails;
    return () => {
      parent.remove(root);
      updateLod.current = null;
      dispose();
    };
  }, [city, night]);

  useFrame(({ camera }) => updateLod.current?.(camera.position));

  return <group ref={group} />;
}
