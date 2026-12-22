import { ink } from '../palette';
import { EDGE } from '../player/motion';
import { signals } from '../state/agentProjection';
import { channels, type WorkshopView } from '../state/pingouin';

// Four parallel roller beds, not successive steps. A lit tray means presence only.
export function Sourcing({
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
        position-z={-EDGE}
        onClick={(event) => {
          event.stopPropagation();
          if (event.delta < 5) open('sourcing');
        }}
      >
        <mesh position={[0, 1.8, -4]}>
          <boxGeometry args={[13, 6, 0.4]} />
          <meshStandardMaterial color={ink.spire} />
        </mesh>
        <mesh position={[0, 4.5, -3.76]}>
          <boxGeometry args={[12.5, 0.08, 0.08]} />
          <meshBasicMaterial color="plum" />
        </mesh>
        {channels.map((kind, i) => {
          const tint = signals[kind === 'unknown' ? 'unconfirmed' : kind][1];
          return (
            <group key={kind} position-x={(i - 1.5) * 2.8}>
              <mesh position={[0, 0.6, -1.8]}>
                <boxGeometry args={[2.3, 1.2, 3.6]} />
                <meshStandardMaterial color={ink.headset} />
              </mesh>
              {[-1, 1].map((x) => (
                <mesh key={x} position={[x, 2.1, -3]}>
                  <boxGeometry args={[0.24, 3, 0.48]} />
                  <meshStandardMaterial color={ink.stone} />
                </mesh>
              ))}
              <mesh position={[0, 3.5, -3]}>
                <boxGeometry args={[2.35, 0.55, 0.65]} />
                <meshBasicMaterial color={counts[kind] ? tint : ink.rail} />
              </mesh>
              {[0, 1, 2, 3, 4, 5, 6].map((roller) => (
                <mesh
                  key={roller}
                  position={[0, 1.22, -0.25 - roller * 0.45]}
                  rotation-z={Math.PI / 2}
                >
                  <cylinderGeometry args={[0.2, 0.2, 2, 8]} />
                  <meshStandardMaterial color={ink.line} flatShading />
                </mesh>
              ))}
              {counts[kind] > 0 && (
                <group position={[0, 1.8, -1.65]}>
                  <mesh>
                    <boxGeometry args={[1.45, 0.76, 1.25]} />
                    <meshStandardMaterial color={ink.rail} />
                  </mesh>
                  <mesh position-y={0.29}>
                    <boxGeometry args={[1.54, 0.21, 1.32]} />
                    <meshBasicMaterial color={tint} />
                  </mesh>
                </group>
              )}
            </group>
          );
        })}
      </group>
    </>
  );
}
