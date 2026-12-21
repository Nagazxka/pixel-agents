import { ink } from '../palette';
import { EDGE } from '../player/motion';
import { signals } from '../state/agentProjection';
import { channels, type WorkshopView } from '../state/pingouin';

// Four static test benches. A lit symbol means presence, never progress or rate.
const glyphs = {
  active: ['#    ', '###  ', '#####', '###  ', '#    '],
  review: [' ### ', '#   #', '# # #', '#   #', ' ### '],
  blocked: ['#   #', ' # # ', '  #  ', ' # # ', '#   #'],
  unknown: [' ### ', '    #', '  ## ', '     ', '  #  '],
};

export function Pingouin({
  counts,
  open,
}: {
  counts: WorkshopView['counts'];
  open: (key: string) => void;
}) {
  return (
    <>
      <color attach="background" args={[ink.midnight]} />
      <mesh position-y={-0.16}>
        <boxGeometry args={[EDGE * 2, 0.32, EDGE * 2]} />
        <meshStandardMaterial color={ink.deck} />
      </mesh>
      <group
        position-z={-EDGE - 0.8}
        onClick={(e) => {
          e.stopPropagation();
          if (e.delta < 5) open('pingouin');
        }}
      >
        {channels.map((kind, index) => {
          const color = counts[kind]
            ? signals[kind === 'unknown' ? 'unconfirmed' : kind][1]
            : ink.navy;
          const x = (index - 1.5) * 2.7;
          return (
            <group key={kind} position-x={x}>
              <mesh position-y={2.15}>
                <boxGeometry args={[2.52, 4.3, 1.15]} />
                <meshStandardMaterial color={ink.radar} />
              </mesh>
              <mesh position={[0, 2.95, 0.6]}>
                <boxGeometry args={[2.22, 2.1, 0.12]} />
                <meshStandardMaterial color={ink.base} />
              </mesh>
              {glyphs[kind].map((line, y) =>
                line.split('').map(
                  (bit, i) =>
                    bit === '#' && (
                      <mesh
                        key={`${i}:${y}`}
                        position={[(i - 2) * 0.3, 2.95 + (2 - y) * 0.3, 0.69]}
                      >
                        <boxGeometry args={[0.29, 0.29, 0.05]} />
                        <meshBasicMaterial color={color} />
                      </mesh>
                    ),
                ),
              )}
              <mesh position={[0, 1.55, 0.74]} rotation-x={-0.25}>
                <boxGeometry args={[2.56, 0.22, 0.9]} />
                <meshStandardMaterial color={ink.stone} />
              </mesh>
              {[0.35, 0.75, 1.15].map((y) => (
                <mesh key={y} position={[0, y, 0.61]}>
                  <boxGeometry args={[2.18, 0.31, 0.16]} />
                  <meshStandardMaterial color={ink.visor} />
                </mesh>
              ))}
              <mesh position={[0, 4.32, 0]}>
                <boxGeometry args={[2.52, 0.08, 1.15]} />
                <meshBasicMaterial color={color} />
              </mesh>
            </group>
          );
        })}
      </group>
    </>
  );
}
