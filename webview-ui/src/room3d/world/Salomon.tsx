import { ink } from '../palette';
import { EDGE } from '../player/motion';

// A balanced scale, not a verdict. Only confirmed requests light the desk in amber.
export function Salomon({ pending, open }: { pending: boolean; open: (key: string) => void }) {
  const accent = pending ? ink.gold : ink.ice;
  return (
    <>
      <color attach="background" args={[ink.midnight]} />
      <mesh position-y={-0.16}>
        <boxGeometry args={[EDGE * 2, 0.32, EDGE * 2]} />
        <meshStandardMaterial color={ink.deck} />
      </mesh>
      <group
        position={[0, 0, -EDGE - 0.85]}
        onClick={(e) => {
          e.stopPropagation();
          if (e.delta < 5) open('salomon');
        }}
      >
        <mesh position-y={0.55}>
          <boxGeometry args={[7, 1.1, 1.4]} />
          <meshStandardMaterial color={ink.spire} />
        </mesh>
        <mesh position-y={1.13}>
          <boxGeometry args={[7.4, 0.12, 1.7]} />
          <meshBasicMaterial color={accent} />
        </mesh>
        <mesh position-y={2.25}>
          <cylinderGeometry args={[0.08, 0.28, 2.1, 8]} />
          <meshStandardMaterial color={ink.stone} />
        </mesh>
        <mesh position-y={3.25}>
          <boxGeometry args={[4.7, 0.1, 0.12]} />
          <meshBasicMaterial color={ink.sole} />
        </mesh>
        <mesh position-y={3.36}>
          <octahedronGeometry args={[0.32]} />
          <meshBasicMaterial color={accent} />
        </mesh>
        {[-1, 1].map((side) => (
          <group key={side} position-x={side * 2.15}>
            <mesh position-y={2.13}>
              <cylinderGeometry args={[0.78, 0.36, 0.29, 10]} />
              <meshStandardMaterial color={ink.gold} />
            </mesh>
            {[-1, 1].map((sign) => (
              <mesh key={sign} position={[sign * 0.33, 2.76, 0]} rotation-z={sign * 0.58}>
                <boxGeometry args={[0.035, 1.2, 0.035]} />
                <meshBasicMaterial color={ink.sole} />
              </mesh>
            ))}
            <mesh position={[side * 1.95, 2, -1]}>
              <boxGeometry args={[0.3, 6, 0.4]} />
              <meshStandardMaterial color={ink.spire} />
            </mesh>
            <mesh position={[side * 1.95, 4.7, -0.75]}>
              <boxGeometry args={[0.15, 0.5, 0.07]} />
              <meshBasicMaterial color={accent} />
            </mesh>
            <mesh position={[side * 1.6, 0.01, 7.85]}>
              <boxGeometry args={[0.045, 0.012, 14]} />
              <meshBasicMaterial color={ink.radar} />
            </mesh>
          </group>
        ))}
      </group>
    </>
  );
}
