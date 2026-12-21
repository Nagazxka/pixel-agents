import { Instance, Instances } from '@react-three/drei';

import { ink } from '../palette';
import { EDGE, HALF_DEPTH, HALF_WIDTH, PLANTERS } from '../player/motion';

const range = (n: number) => Array.from({ length: n }, (_, i) => i);
const TILE = 2;
const SIZE = EDGE * 2;
const COUNT = SIZE / TILE;
const skyline = range(78).map((i) => {
  const angle = (i * 2 * Math.PI) / 39;
  const r = i < 39 ? 24 : 36;
  const top = Math.sin(i * 4.31) * 2.1 + (i < 39 ? -1 : 1);
  return { x: r * Math.sin(angle), z: r * Math.cos(angle), angle, top };
});

export function RoomShell() {
  return (
    <>
      <Instances frames={1} limit={250}>
        <boxGeometry />
        <meshStandardMaterial />
        {skyline.map(({ x, z, angle, top }, i) => (
          <Instance
            key={i}
            position={[x, top - 9, z]}
            rotation-y={angle}
            scale={[3, 18, 3]}
            color={i % 2 ? ink.tower : ink.spire}
          />
        ))}
        <Instance scale={[SIZE, 0.54, SIZE]} position-y={-0.31} color={ink.base} />
        {range(COUNT * COUNT).map((i) => (
          <Instance
            key={i}
            scale={[TILE - 0.028, 0.1, TILE - 0.028]}
            position={[
              (i % COUNT) * TILE - EDGE + 1,
              -0.05,
              Math.floor(i / COUNT) * TILE - EDGE + 1,
            ]}
            color={i % 2 ? ink.tile : ink.alternate}
          />
        ))}
        {range(4).map((i) => (
          <group key={i} rotation-y={(i * Math.PI) / 2}>
            <Instance
              position={[0, 0.16, -EDGE - 0.1]}
              scale={[SIZE + 0.4, 0.35, 0.24]}
              color={ink.rail}
            />
            <Instance
              position={[0, 0.35, -EDGE - 0.1]}
              scale={[SIZE + 0.4, 0.05, 0.27]}
              color={ink.edge}
            />
            {range(7).map((j) => (
              <Instance
                key={j}
                position={[j * 2 - 6, 0.43, -EDGE - 0.1]}
                scale={[0.19, 0.25, 0.22]}
                color={ink.rail}
              />
            ))}
            <Instance
              position={[0, 0.005, -EDGE + 0.55]}
              scale={[SIZE - 1, 0.01, 0.038]}
              color={ink.line}
            />
          </group>
        ))}
        {PLANTERS.map((x) => (
          <group key={x} position-x={x}>
            <Instance
              scale={[HALF_WIDTH * 2, 0.7, HALF_DEPTH * 2]}
              position-y={0.35}
              color={ink.stone}
            />
            <Instance scale={[3.24, 0.1, 1.74]} position-y={0.61} color={ink.trim} />
            <Instance scale={[2.98, 0.04, 1.48]} position-y={0.7} color={ink.soil} />
            <Instance scale={[3.38, 0.02, 1.86]} position-y={0.01} color={ink.rail} />
          </group>
        ))}
      </Instances>
      <Instances frames={1} limit={120}>
        <icosahedronGeometry args={[1, 0]} />
        <meshStandardMaterial flatShading />
        {PLANTERS.map((x) =>
          range(45).map((i) => (
            <Instance
              key={`${x}:${i}`}
              position={[x + ((i % 9) - 4) * 0.3, 0.8, Math.floor(i / 9) * 0.26 - 0.52]}
              scale={[0.26, 0.32 + Math.cos(i * 5) * 0.26, 0.24]}
              rotation={[Math.sin(i), i, Math.cos(i)]}
              color={ink.leaves[i % ink.leaves.length]}
            />
          )),
        )}
      </Instances>
      <Instances frames={1} limit={400}>
        <boxGeometry />
        <meshBasicMaterial />
        {skyline.map(({ x, z, angle, top }, i) => (
          <group key={i} position={[x, top, z]} rotation-y={angle}>
            {range(4).map((j) => (
              <Instance
                key={j}
                position={[0, -0.42 - j * 0.45, -1.51]}
                scale={[i % 3 ? 1.8 : 0.62, 0.09, 0.02]}
                color={i % 2 ? ink.window : ink.ice}
              />
            ))}
          </group>
        ))}
        {range(32).map((i) => (
          <group key={i} rotation-y={(i * Math.PI) / 16}>
            <Instance
              position={[0, 0.013, 1.65]}
              scale={[0.045, 0.01, i % 4 ? 0.12 : 0.32]}
              color={ink.gold}
            />
          </group>
        ))}
      </Instances>
      {[1.37, 1.93].map((r) => (
        <mesh key={r} rotation-x={-Math.PI / 2} position-y={0.01}>
          <ringGeometry args={[r, r + 0.03, 64]} />
          <meshBasicMaterial color={ink.gold} />
        </mesh>
      ))}
    </>
  );
}
