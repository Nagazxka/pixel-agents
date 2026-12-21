import { useFrame } from '@react-three/fiber';
import { type RefObject, useRef, useState } from 'react';
import { type Mesh, Vector3 } from 'three';

import { ink } from '../palette';
import { type Profile, seats, signals } from '../state/agentProjection';
import { EFFECT_MS } from '../state/eventDiff';
import { lift } from './volley';

const boardZ = -7.35;
// One DOM tree for keyboard, focus and modal inertness. Only move labels each frame.
export function StationLabels({ layer }: { layer: RefObject<HTMLDivElement | null> }) {
  const [point] = useState(() => new Vector3());
  useFrame(({ camera, size }) => {
    if (!layer.current) return;
    camera.updateMatrixWorld();
    for (const node of layer.current.children) {
      if (!(node instanceof HTMLButtonElement)) continue;
      const seat = seats[Number(node.dataset.seat)];
      if (seat) point.set(seat.x, 2.48, seat.z);
      else point.set(0, 2.8, boardZ);
      point.project(camera);
      const x = ((1 + point.x) * size.width) / 2,
        y = ((1 - point.y) * size.height) / 2;
      node.hidden =
        Math.abs(point.z) > 1 || x < 65 || x > size.width - 65 || y < 86 || y > size.height - 68;
      if (!node.hidden)
        node.style.transform = `translate(${Math.round(x)}px,${Math.round(y)}px) translate(-50%,-50%)`;
    }
  });
  return null;
}
type Strike = { key: string; side: number };
function VolleyHand({ side, color }: { side: number; color: string }) {
  const hand = useRef<Mesh>(null);
  const start = useRef<number | null>(null);
  useFrame(() => {
    if (!hand.current) return;
    const now = performance.now();
    start.current ??= now;
    const reach = lift((now - start.current) / EFFECT_MS);
    hand.current.position.set(
      side * (0.46 + 0.32 * Math.sin(reach * Math.PI)),
      0.5 + 1.5 * reach,
      0.1 + 0.76 * reach,
    );
    hand.current.scale.setScalar(1 + reach);
  });
  return (
    <mesh ref={hand}>
      <icosahedronGeometry args={[0.16, 0]} />
      <meshStandardMaterial color={color} emissive={ink.pack} />
    </mesh>
  );
}
function AgentAvatar({ color, strike }: { color: string; strike?: Strike }) {
  return (
    <group position-y={0.25}>
      <mesh position-y={0.43}>
        <cylinderGeometry args={[0.41, 0.24, 0.68, 8]} />
        <meshStandardMaterial color={ink.sole} />
      </mesh>
      <mesh position-y={1.16}>
        <icosahedronGeometry args={[0.59, 1]} />
        <meshStandardMaterial flatShading color={color} />
      </mesh>
      <mesh position={[0, 1.15, 0.42]} scale={[1, 0.62, 0.54]}>
        <sphereGeometry args={[0.49, 12, 8]} />
        <meshStandardMaterial color={ink.visor} />
      </mesh>
      {[-1, 1].map((s) => (
        <group key={s}>
          <mesh position={[s * 0.16, 1.16, 0.67]}>
            <boxGeometry args={[0.08, 0.14, 0.04]} />
            <meshBasicMaterial color={color} />
          </mesh>
          {strike?.side === s ? (
            <VolleyHand key={strike.key} side={s} color={color} />
          ) : (
            <mesh position={[s * 0.46, 0.5, 0.1]}>
              <icosahedronGeometry args={[0.16, 0]} />
              <meshStandardMaterial color={color} />
            </mesh>
          )}
        </group>
      ))}
    </group>
  );
}

export function AgentStation({
  index,
  agent,
  strike,
  open,
}: {
  index: number;
  agent?: Profile;
  strike?: Strike;
  open: (key: string) => void;
}) {
  const { x, z } = seats[index];
  const [, color] = signals[agent?.state ?? 'idle'];
  return (
    <group
      position={[x, 0, z]}
      rotation-y={-Math.sign(x) * 0.32}
      onClick={(e) => {
        if (agent && e.delta < 5) {
          e.stopPropagation();
          open(agent.key);
        }
      }}
    >
      <mesh position-y={0.11}>
        <cylinderGeometry args={[0.65, 0.71, 0.22, 12]} />
        <meshStandardMaterial color={ink.rail} />
      </mesh>
      <mesh position-y={0.23}>
        <cylinderGeometry args={[0.61, 0.64, 0.04, 12]} />
        <meshBasicMaterial color={agent ? color : ink.tile} />
      </mesh>
      {agent && <AgentAvatar color={color} strike={strike} />}
    </group>
  );
}

export function KanbanBoard({ open }: { open: (key: string) => void }) {
  return (
    <group
      position={[0, 2.7, boardZ]}
      onClick={(e) => {
        if (e.delta < 5) {
          e.stopPropagation();
          open('kanban');
        }
      }}
    >
      <mesh>
        <boxGeometry args={[3.5, 1.65, 0.18]} />
        <meshStandardMaterial color={ink.rail} />
      </mesh>
      {[-1, 0, 1].map((i) => (
        <mesh key={i} position={[i * 1.08, -0.52, 0.11]}>
          <boxGeometry args={[0.94, 0.09, 0.04]} />
          <meshBasicMaterial color={ink.gold} />
        </mesh>
      ))}
      {[-1, 1].map((i) => (
        <mesh key={i} position={[i * 1.38, -1.55, 0]}>
          <boxGeometry args={[0.11, 2, 0.11]} />
          <meshStandardMaterial color={ink.rail} />
        </mesh>
      ))}
    </group>
  );
}
