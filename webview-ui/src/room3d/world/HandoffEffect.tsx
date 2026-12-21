import { useFrame } from '@react-three/fiber';
import { useRef } from 'react';
import type { Group } from 'three';

import { ink } from '../palette';
import { EFFECT_MS, type stations } from '../state/eventDiff';
import { clamp, CONTACT, LAND } from './volley';

const { light: CYAN, gold: SUN, visor: DARK } = ink;
const TAIL = 14,
  RAYS = 10;
type Route = NonNullable<ReturnType<typeof stations>>;

// One local clock for the card, delayed trail samples and shock wave. R3F owns disposal.
export function HandoffEffect({ from, to }: Route) {
  const flight = useRef<Group>(null),
    burst = useRef<Group>(null);
  const start = useRef<number | null>(null);
  useFrame(({ camera }) => {
    if (!flight.current || !burst.current) return;
    const now = performance.now();
    start.current ??= now;
    const t = clamp((now - start.current) / EFFECT_MS);
    flight.current.children.forEach((node, i) => {
      const u = t - i * 0.016;
      const arc = clamp(u / CONTACT),
        spike = clamp((u - CONTACT) / (LAND - CONTACT));
      const x = arc * (0.84 + 0.16 * spike);
      node.position.set(
        from.x + (to.x - from.x) * x,
        1.58 + 2.04 * Math.sin(Math.PI * arc) + 0.58 * arc - 1.76 * spike * spike,
        from.z + (to.z - from.z) * x + 0.94,
      );
      node.quaternion.copy(camera.quaternion);
      node.rotateZ(0.35 - 0.7 * arc - 1.1 * spike);
      node.visible = u >= 0 && u < LAND && (i === 0 || i > 3);
    });
    const impact = clamp((t - LAND) / (1 - LAND));
    burst.current.visible = t >= LAND;
    burst.current.scale.setScalar(0.28 + Math.sqrt(impact));
    burst.current.quaternion.copy(camera.quaternion);
    burst.current.children.forEach((child) => child.scale.setScalar(1 - impact));
  });
  return (
    <>
      <group ref={flight}>
        <group>
          <mesh>
            <boxGeometry args={[0.94, 0.64, 0.05]} />
            <meshBasicMaterial color={CYAN} />
          </mesh>
          <mesh position-z={0.04}>
            <boxGeometry args={[0.86, 0.56, 0.04]} />
            <meshBasicMaterial color={DARK} />
          </mesh>
          {[0, 1, 2].map((i) => (
            <mesh key={i} position={[-0.06 * i, 0.14 - i * 0.14, 0.08]}>
              <boxGeometry args={[0.63 - i * 0.12, 0.055, 0.02]} />
              <meshBasicMaterial color={i ? CYAN : SUN} />
            </mesh>
          ))}
        </group>
        {Array.from({ length: TAIL }, (_, i) => (
          <mesh key={i} scale={1 - i / TAIL}>
            <octahedronGeometry args={[0.13]} />
            <meshBasicMaterial color={i % 3 ? CYAN : SUN} />
          </mesh>
        ))}
      </group>
      <group ref={burst} visible={false} position={[to.x, 0.4, to.z + 0.94]}>
        {Array.from({ length: RAYS }, (_, i) => {
          const angle = (i * Math.PI * 2) / RAYS;
          return (
            <mesh key={i} position={[Math.cos(angle), Math.sin(angle), 0]} rotation-z={angle}>
              <boxGeometry args={[0.82, 0.09, 0.05]} />
              <meshBasicMaterial color={i % 2 ? CYAN : SUN} />
            </mesh>
          );
        })}
        <mesh>
          <ringGeometry args={[0.6, 0.75, 24]} />
          <meshBasicMaterial color={CYAN} />
        </mesh>
      </group>
    </>
  );
}
