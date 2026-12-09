"use client";

// Radial speed-warp streaks around the camera during N2O boost or high speed
// (> 155 km/h). Instanced quads attached to the camera transform each frame.

import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";

const N = 44;

export interface SpeedLineState {
  /** 0..1 intensity (0 = hidden, 1 = full N2O warp) */
  intensity: number;
  nitro: boolean;
}

const _o = new THREE.Object3D();

export default function SpeedLines({ stateRef }: { stateRef: React.RefObject<SpeedLineState> }) {
  const groupRef = useRef<THREE.Group>(null);
  const meshRef = useRef<THREE.InstancedMesh>(null);

  const seeds = useMemo(() => {
    const out: { angle: number; rad: number; z0: number; speed: number; len: number }[] = [];
    let s = 9001;
    const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < N; i++) {
      out.push({
        angle: (i / N) * Math.PI * 2 + (rnd() - 0.5) * 0.18,
        rad: 2.3 + rnd() * 2.2,
        z0: -2 - rnd() * 14,
        speed: 24 + rnd() * 20,
        len: 1.6 + rnd() * 2.2,
      });
    }
    return out;
  }, []);

  const zBuf = useRef<Float32Array | null>(null);

  const geo = useMemo(() => new THREE.PlaneGeometry(0.028, 1), []);
  const mat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: "#7dd3fc",
        transparent: true,
        opacity: 0,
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

  useFrame(({ camera }, rawDt) => {
    const g = groupRef.current;
    const im = meshRef.current;
    if (!g || !im) return;
    const st = stateRef.current;
    if (st.intensity <= 0.02) {
      if (g.visible) g.visible = false;
      return;
    }
    g.visible = true;
    g.position.copy(camera.position);
    g.quaternion.copy(camera.quaternion);

    if (!zBuf.current) {
      const a = new Float32Array(N);
      for (let i = 0; i < N; i++) a[i] = seeds[i].z0;
      zBuf.current = a;
    }
    const zs = zBuf.current;
    const dt = Math.min(rawDt, 1 / 30);
    const m = im.material as THREE.MeshBasicMaterial;
    m.opacity = st.intensity * (st.nitro ? 0.58 : 0.32);
    m.color.set(st.nitro ? "#38bdf8" : "#e2e8f0");

    for (let i = 0; i < N; i++) {
      const p = seeds[i];
      let z = zs[i] + p.speed * (0.7 + st.intensity * 1.1) * dt;
      if (z > -1.2) z = -15 - (i % 5) * 0.7;
      zs[i] = z;
      _o.position.set(Math.cos(p.angle) * p.rad, Math.sin(p.angle) * p.rad, z);
      _o.rotation.set(Math.PI / 2, 0, p.angle + Math.PI / 2);
      _o.scale.set(1, p.len * (0.6 + st.intensity * 0.9), 1);
      _o.updateMatrix();
      im.setMatrixAt(i, _o.matrix);
    }
    im.instanceMatrix.needsUpdate = true;
  });

  return (
    <group ref={groupRef} visible={false}>
      <instancedMesh ref={meshRef} args={[geo, mat, N]} frustumCulled={false} renderOrder={7} />
    </group>
  );
}
