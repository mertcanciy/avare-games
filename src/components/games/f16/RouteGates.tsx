import { useRef, type RefObject } from "react";
import { useFrame } from "@react-three/fiber";
import type { Group } from "three";
import { FLIGHT_ROUTES, type RouteFlight } from "./routes";

export default function RouteGates({ flight, visible }: { flight: RefObject<RouteFlight>; visible: boolean }) {
  const active = useRef<Group>(null);
  const upcoming = useRef<Group>(null);
  const markers = useRef<Group>(null);

  useFrame(() => {
    const activity = flight.current.active;
    const index = activity?.run?.next;
    if (markers.current) {
      for (let i = 0; i < FLIGHT_ROUTES.length; i++) {
        markers.current.children[i].visible = visible && (!activity || (!activity.run && activity.route === FLIGHT_ROUTES[i]));
      }
    }
    for (let i = 0; i < 2; i++) {
      const portal = i === 0 ? active.current : upcoming.current;
      const gate = index === undefined ? undefined : activity?.route.gates[index + i];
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
      <group ref={markers}>
        {FLIGHT_ROUTES.map(({ id, gates: [gate] }) => (
          <group key={id} visible={false} position={[gate.x, gate.y, gate.z]} rotation-y={gate.yaw} scale={gate.radius}>
            <mesh>
              <torusGeometry args={[1, 0.05, 8, 48]} />
              <meshBasicMaterial color={[2.5, 1.45, 0.2]} toneMapped={false} />
            </mesh>
            <mesh>
              <torusGeometry args={[1.095, 0.015, 6, 48]} />
              <meshBasicMaterial color="#fde68a" />
            </mesh>
          </group>
        ))}
      </group>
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
