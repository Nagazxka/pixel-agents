import { ink } from '../palette';
import { EDGE } from '../player/motion';
import { signals } from '../state/agentProjection';
import { channels, type WorkshopView } from '../state/pingouin';

// Search beacon. The four lanterns mirror the summary left to right, never progress.
export function Ruel({
  counts,
  open,
}: {
  counts: WorkshopView['counts'];
  open: (key: string) => void;
}) {
  return (
    <>
      <color attach="background" args={[ink.midnight]} />
      <mesh position-y={-0.15}>
        <boxGeometry args={[EDGE * 2, 0.3, EDGE * 2]} />
        <meshStandardMaterial color={ink.deck} />
      </mesh>
      <group
        position-z={-EDGE - 1.6}
        onClick={(event) => {
          event.stopPropagation();
          if (event.delta < 5) open('ruel');
        }}
      >
        <mesh position={[0, 0, -3]}>
          <circleGeometry args={[7.6, 40]} />
          <meshBasicMaterial color={ink.pack} />
        </mesh>
        <mesh position-y={1.6}>
          <cylinderGeometry args={[0.74, 1.25, 3.2, 8]} />
          <meshStandardMaterial color={ink.stone} flatShading />
        </mesh>
        {[0.3, 2.95, 3.25].map((y) => (
          <mesh key={y} position-y={y}>
            <cylinderGeometry args={[1.3, 1.35, 0.19, 8]} />
            <meshStandardMaterial color={ink.edge} />
          </mesh>
        ))}
        <group position-y={4.33} rotation-z={Math.PI / 4}>
          <mesh>
            <torusGeometry args={[0.85, 0.13, 6, 16]} />
            <meshBasicMaterial color={ink.lime} />
          </mesh>
          <mesh position-y={-1.28}>
            <cylinderGeometry args={[0.12, 0.18, 0.94, 8]} />
            <meshStandardMaterial color={ink.stone} />
          </mesh>
          <mesh position-z={-0.04}>
            <circleGeometry args={[0.76, 16]} />
            <meshBasicMaterial color={ink.radar} />
          </mesh>
        </group>
        {channels.map((kind, i) => {
          const tint = signals[kind === 'unknown' ? 'unconfirmed' : kind][1];
          const side = i < 2 ? -1 : 1;
          return (
            <group key={kind} position-x={(i - 1.5) * 1.65 + side * 0.95}>
              <mesh position-y={0.85}>
                <cylinderGeometry args={[0.5, 0.72, 1.7, 6]} />
                <meshStandardMaterial color={ink.headset} flatShading />
              </mesh>
              <mesh position-y={2.25}>
                <cylinderGeometry args={[0.47, 0.47, 1.1, 6]} />
                <meshBasicMaterial color={counts[kind] ? tint : ink.rail} />
              </mesh>
              <mesh position-y={3.04}>
                <coneGeometry args={[0.72, 0.52, 6]} />
                <meshStandardMaterial color={ink.stone} flatShading />
              </mesh>
            </group>
          );
        })}
      </group>
    </>
  );
}
