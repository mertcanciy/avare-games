"use client";

import { Component, Suspense, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import type { ReactNode, RefObject } from "react";
import { useGLTF } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { AdditiveBlending, Color, Group, Mesh, MeshBasicMaterial } from "three";
import Jet, { type JetControls } from "./Jet";
import { makeFlameGeometry, makeFlameMaterial } from "./flame";
import { PLANES, type PlaneId } from "./planes";
import { glowTexture } from "./textures";

type Controls = RefObject<JetControls>;

class ModelFallback extends Component<{ children: ReactNode; fallback: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

const DRY = new Color("#8e4427");
const HOT = new Color(4, 1.7, 0.6);
const NAV_LIGHTS = [
  ["Port red", new Color("#ff2a1a").multiplyScalar(3)],
  ["Starboard green", new Color("#20ff60").multiplyScalar(3)],
  ["Tail white", new Color("#ffffff").multiplyScalar(3)],
] as const;

function Exhaust({ nozzles, controls }: { nozzles: (typeof PLANES)[PlaneId]["nozzles"]; controls: Controls }) {
  const plumes = useRef<Group>(null);
  const { geometry, flame, glow } = useMemo(() => ({
    geometry: makeFlameGeometry(1, 0.16),
    flame: makeFlameMaterial("#d6e4ff", "#ff8136", 4.5),
    glow: new MeshBasicMaterial({ toneMapped: false }),
  }), []);
  const materials = useRef({ flame, glow });

  useEffect(() => () => {
    geometry.dispose();
    flame.dispose();
    glow.dispose();
  }, [geometry, flame, glow]);

  useFrame(({ clock }) => {
    const { ab, throttle } = controls.current;
    const { flame, glow } = materials.current;
    flame.uniforms.uTime.value = clock.elapsedTime;
    flame.uniforms.uPower.value = 0.17 * throttle + 1.4 * ab;
    glow.color.copy(DRY).lerp(HOT, ab).multiplyScalar(0.18 + throttle * 0.3 + ab);
    if (!plumes.current) return;
    plumes.current.visible = throttle > 0.05 || ab > 0.01;
    for (const plume of plumes.current.children) {
      plume.children[1].scale.z = 1 + throttle * 0.5 + ab * 4;
    }
  });

  return (
    <group ref={plumes} visible={false}>
      {nozzles.map(({ position, radius }) => (
        <group key={position[0]} position={position}>
          <mesh material={glow} position-z={-0.013} rotation-y={Math.PI}>
            <circleGeometry args={[radius * 0.84, 16]} />
          </mesh>
          <mesh geometry={geometry} material={flame} scale={[radius, radius, 1]} />
        </group>
      ))}
    </group>
  );
}

function ImportedAircraft({ url, planeId, controls }: { url: string; planeId: PlaneId; controls: Controls }) {
  const { scene } = useGLTF(url, false, false);
  const { model, cockpitObstructions, navLights } = useMemo(() => {
    const model = scene.clone(true);
    model.traverse((object) => {
      if (object instanceof Mesh) {
        object.castShadow = !Array.isArray(object.material) && !object.material.transparent;
        object.receiveShadow = true;
      }
    });
    return {
      model,
      cockpitObstructions: [model.getObjectByName("Canopy"), model.getObjectByName("Pilot")],
      navLights: NAV_LIGHTS.flatMap(([name, color]) => {
        const marker = model.getObjectByName(name.replaceAll(" ", "_"));
        return marker ? [{ name, color, position: marker.position }] : [];
      }),
    };
  }, [scene]);
  const cockpitObstructionsRef = useRef(cockpitObstructions);

  useFrame(() => {
    for (const object of cockpitObstructionsRef.current) {
      if (object) object.visible = !controls.current.cockpit;
    }
  });

  return (
    <>
      {/* The clone owns its transforms; useGLTF's cache owns the shared geometry and materials. */}
      <primitive object={model} dispose={null} />
      {navLights.map(({ name, color, position }) => (
        <sprite key={name} position={position} scale={0.82}>
          <spriteMaterial map={glowTexture()} color={color} blending={AdditiveBlending}
            depthWrite={false} transparent toneMapped={false} fog={false} />
        </sprite>
      ))}
      <Exhaust nozzles={PLANES[planeId].nozzles} controls={controls} />
    </>
  );
}

function ActiveModel({ activePlaneRef, planeId, children }: {
  activePlaneRef: RefObject<PlaneId>;
  planeId: PlaneId;
  children: ReactNode;
}) {
  useLayoutEffect(() => {
    activePlaneRef.current = planeId;
  }, [activePlaneRef, planeId]);
  return children;
}

export default function Aircraft({ planeId, controls, activePlane }: {
  planeId: PlaneId;
  controls: Controls;
  activePlane: RefObject<PlaneId>;
}) {
  const url = PLANES[planeId].modelUrl;
  const fallback = <ActiveModel planeId="f16" activePlaneRef={activePlane}><Jet controls={controls} /></ActiveModel>;
  if (!url) return fallback;
  return (
    <ModelFallback key={planeId} fallback={fallback}>
      <Suspense fallback={fallback}>
        <ActiveModel planeId={planeId} activePlaneRef={activePlane}>
          <ImportedAircraft url={url} planeId={planeId} controls={controls} />
        </ActiveModel>
      </Suspense>
    </ModelFallback>
  );
}
