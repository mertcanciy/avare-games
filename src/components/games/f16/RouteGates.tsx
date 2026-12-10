import { useRef, type RefObject } from "react";
import { useFrame } from "@react-three/fiber";
import type { Group } from "three";
import type { FlightRoute, RouteRun } from "./routes";

export default function RouteGates({ route, run, visible }: { route: FlightRoute; run: RefObject<RouteRun>; visible: boolean }) {
  const active = useRef<Group>(null);
  const upcoming = useRef<Group>(null);

  useFrame(() => {
    const index = run.current.next;
    for (let i = 0; i < 2; i++) {
      const portal = i === 0 ? active.current : upcoming.current;
      const gate = route.gates[index + i];
      if (!portal) continue;
      portal.visible = visible && !!gate;
      if (!gate) continue;
      portal.position.set(gate.x, gate.y, gate.z);
      portal.rotation.y = gate.yaw;
      portal.scale.setScalar(gate.radius);
    }
  });

  return (
    <>
      <group ref={active} visible={false}>
        <mesh>
          <torusGeometry args={[1, 0.042, 8, 48]} />
          <meshBasicMaterial color={[0.18, 1.4, 2.6]} toneMapped={false} />
        </mesh>
        <mesh>
          <torusGeometry args={[1.095, 0.012, 6, 48]} />
          <meshBasicMaterial color="#bae6fd" transparent opacity={0.55} depthWrite={false} />
        </mesh>
      </group>
      <group ref={upcoming} visible={false}>
        <mesh>
          <torusGeometry args={[1, 0.024, 8, 40]} />
          <meshBasicMaterial color="#7dd3fc" transparent opacity={0.45} depthWrite={false} />
        </mesh>
      </group>
    </>
  );
}
