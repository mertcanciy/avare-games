"use client";

// Iconic NFSU2 glowing taillight light-trails: two additive ribbon strips
// streaming behind the car's left and right taillights at night. Zero per-frame
// allocations (fixed ring buffer of world-space samples).

import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";

const SAMPLES = 28;
const WIDTH = 0.085;

export interface TrailEmit {
  active: boolean;
  pts: [THREE.Vector3, THREE.Vector3];
  /** 0..1 intensity (ramps up on speed, braking, drifting, N2O) */
  intensity: number;
  /** true during N2O: adds an electric cyan shimmer to the core */
  nitro: boolean;
  /** bump to clear trails on respawn */
  reset: number;
}

function makeRibbonGeo() {
  // 2 ribbons × (SAMPLES - 1) quads × 2 triangles
  const verts = 2 * SAMPLES * 2;
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(verts * 3), 3));
  g.setAttribute("color", new THREE.BufferAttribute(new Float32Array(verts * 4), 4));
  const idx = new Uint16Array(2 * (SAMPLES - 1) * 6);
  let k = 0;
  for (let r = 0; r < 2; r++) {
    const base = r * SAMPLES * 2;
    for (let i = 0; i < SAMPLES - 1; i++) {
      const a = base + i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      idx[k++] = a;
      idx[k++] = c;
      idx[k++] = b;
      idx[k++] = b;
      idx[k++] = c;
      idx[k++] = d;
    }
  }
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
  return g;
}

export default function LightTrails({ emitRef }: { emitRef: React.RefObject<TrailEmit> }) {
  const geo = useMemo(() => makeRibbonGeo(), []);
  const mat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        vertexColors: true,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      }),
    []
  );
  useEffect(
    () => () => {
      geo.dispose();
      mat.dispose();
    },
    [geo, mat]
  );

  // ring buffers: 2 ribbons × SAMPLES × 3
  const st = useRef({
    buf: [new Float32Array(SAMPLES * 3), new Float32Array(SAMPLES * 3)],
    str: new Float32Array(SAMPLES),
    head: 0,
    filled: 0,
    reset: -1,
  });

  useFrame(() => {
    const e = emitRef.current;
    const s = st.current;
    if (e.reset !== s.reset) {
      s.reset = e.reset;
      s.filled = 0;
      s.head = 0;
    }
    const pos = geo.getAttribute("position") as THREE.BufferAttribute;
    const col = geo.getAttribute("color") as THREE.BufferAttribute;
    const pa = pos.array as Float32Array;
    const ca = col.array as Float32Array;

    if (!e.active || e.intensity < 0.04) {
      if (s.filled > 0) {
        s.filled = 0;
        ca.fill(0);
        col.needsUpdate = true;
      }
      return;
    }

    s.head = (s.head + 1) % SAMPLES;
    s.filled = Math.min(SAMPLES, s.filled + 1);
    for (let r = 0; r < 2; r++) {
      const p = e.pts[r];
      s.buf[r][s.head * 3] = p.x;
      s.buf[r][s.head * 3 + 1] = p.y;
      s.buf[r][s.head * 3 + 2] = p.z;
    }
    s.str[s.head] = e.intensity;

    const rCol = e.nitro ? 0.45 : 1.8;
    const gCol = e.nitro ? 1.15 : 0.08;
    const bCol = e.nitro ? 2.1 : 0.14;

    for (let r = 0; r < 2; r++) {
      const b = s.buf[r];
      const vBase = r * SAMPLES * 2;
      for (let i = 0; i < SAMPLES; i++) {
        const age = i < s.filled ? i : s.filled - 1;
        const idx = (s.head - age + SAMPLES) % SAMPLES;
        const x = b[idx * 3];
        const y = b[idx * 3 + 1];
        const z = b[idx * 3 + 2];
        const fade = i < s.filled ? Math.pow(1 - i / SAMPLES, 1.8) * s.str[idx] : 0;
        const w = WIDTH * (0.45 + 0.55 * (1 - i / SAMPLES));
        const vi = (vBase + i * 2) * 3;
        pa[vi] = x;
        pa[vi + 1] = y + w;
        pa[vi + 2] = z;
        pa[vi + 3] = x;
        pa[vi + 4] = y - w;
        pa[vi + 5] = z;

        const ci = (vBase + i * 2) * 4;
        ca[ci] = rCol;
        ca[ci + 1] = gCol;
        ca[ci + 2] = bCol;
        ca[ci + 3] = fade * 0.72;
        ca[ci + 4] = rCol;
        ca[ci + 5] = gCol;
        ca[ci + 6] = bCol;
        ca[ci + 7] = fade * 0.72;
      }
    }
    pos.needsUpdate = true;
    col.needsUpdate = true;
  });

  return <mesh geometry={geo} material={mat} frustumCulled={false} renderOrder={6} />;
}
