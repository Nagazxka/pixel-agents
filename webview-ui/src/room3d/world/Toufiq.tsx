import { ink } from '../palette';
import { EDGE } from '../player/motion';
import { signals } from '../state/agentProjection';
import { channels, type WorkshopView } from '../state/pingouin';

const { plum, paper, lacquer, trim, floor, backdrop } = ink.studio;

// A pin-up rail with four phone wireframes. Empty clips stay bare. Each print
// represents presence in one channel, not a deliverable or a progress meter.
export function Toufiq({
  counts,
  open,
}: {
  counts: WorkshopView['counts'];
  open: (key: string) => void;
}) {
  return (
    <>
      <color attach="background" args={[plum]} />
      <mesh position-y={-0.15}>
        <boxGeometry args={[EDGE * 2, 0.3, EDGE * 2]} />
        <meshStandardMaterial color={floor} />
      </mesh>
      <group
        position-z={-EDGE - 1}
        onClick={(e) => {
          e.stopPropagation();
          if (e.delta < 5) open('toufiq');
        }}
      >
        <mesh position={[0, 2.1, -1]}>
          <circleGeometry args={[6.3, 32]} />
          <meshBasicMaterial color={backdrop} />
        </mesh>
        <mesh position-y={4.65}>
          <boxGeometry args={[11, 0.09, 0.1]} />
          <meshBasicMaterial color={trim} />
        </mesh>
        {channels.map((kind, i) => {
          const tint = signals[kind === 'unknown' ? 'unconfirmed' : kind][1];
          return (
            <group key={kind} position-x={(i - 1.5) * 2.65}>
              <mesh position-y={2.68}>
                <boxGeometry args={[2.22, 3.54, 0.13]} />
                <meshStandardMaterial color={plum} />
              </mesh>
              <mesh position={[0, 4.43, 0.14]}>
                <boxGeometry args={[0.64, 0.44, 0.18]} />
                <meshBasicMaterial color={counts[kind] ? tint : lacquer} />
              </mesh>
              {counts[kind] > 0 && (
                <group position={[0, 2.66, 0.1]}>
                  <mesh>
                    <boxGeometry args={[1.92, 3.22, 0.05]} />
                    <meshBasicMaterial color={paper} />
                  </mesh>
                  <mesh position={[0, 0.64, 0.04]}>
                    <planeGeometry args={[1.65, 1.58]} />
                    <meshBasicMaterial color={tint} />
                  </mesh>
                  <mesh position={[0, 0.64, 0.06]} rotation-z={(i * Math.PI) / 4}>
                    <circleGeometry args={[0.56, [3, 24, 8, 4][i]]} />
                    <meshBasicMaterial color={plum} />
                  </mesh>
                  {[1.4, 1.08, 0.76].map((w, j) => (
                    <mesh key={w} position={[(w - 1.64) / 2, -0.4 - j * 0.23, 0.04]}>
                      <planeGeometry args={[w, 0.09]} />
                      <meshBasicMaterial color={plum} />
                    </mesh>
                  ))}
                  <mesh position={[0, -1.23, 0.04]}>
                    <planeGeometry args={[1.65, 0.34]} />
                    <meshBasicMaterial color={tint} />
                  </mesh>
                </group>
              )}
            </group>
          );
        })}
        <mesh position-y={0.45}>
          <boxGeometry args={[11.6, 0.9, 1.84]} />
          <meshStandardMaterial color={lacquer} />
        </mesh>
        {[-1, 1].map((side) => (
          <group key={side} position={[side * 5.45, 0.9, 0.3]}>
            {[-1, 0, 1].map((n) => (
              <group key={n} rotation-z={n * 0.21}>
                <mesh position-y={1.35}>
                  <cylinderGeometry args={[0.105, 0.105, 2.7, 6]} />
                  <meshStandardMaterial color={[trim, paper, lacquer][n + 1]} />
                </mesh>
                <mesh position-y={2.89}>
                  <coneGeometry args={[0.105, 0.38, 6]} />
                  <meshBasicMaterial color={paper} />
                </mesh>
              </group>
            ))}
            <mesh position-y={0.73}>
              <cylinderGeometry args={[0.5, 0.34, 1.46, 8]} />
              <meshStandardMaterial color={trim} />
            </mesh>
          </group>
        ))}
      </group>
    </>
  );
}
