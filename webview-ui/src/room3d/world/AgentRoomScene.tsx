import { BackSide } from 'three';

import { ink } from '../palette';
import { EDGE } from '../player/motion';
import { type Profile, seats, signals } from '../state/agentProjection';
import type { Zone } from '../state/navigation';
import type { WorkshopView } from '../state/pingouin';
import { AgentStation, KanbanBoard } from './AgentStation';
import { Pingouin } from './Pingouin';
import { Portal } from './Portal';
import { RoomShell } from './RoomShell';
import { Ruel } from './Ruel';
import { Salomon } from './Salomon';
import { Sourcing } from './Sourcing';
import { Toufiq } from './Toufiq';

// A direction-only sunset: the horizon stays at infinity during traversal.
const sky = `
  varying vec3 ray;
  void main(){
    vec3 n=normalize(ray);
    float d=distance(n,normalize(vec3(.29,.065,-1.)));
    vec3 c=mix(vec3(1.,.32,.19),vec3(.16,.09,.38),smoothstep(-.04,.26,n.y));
    c=mix(c,vec3(.035,.035,.15),smoothstep(.2,.6,n.y));
    c+=vec3(.9,.38,.09)*exp(-9.*d);
    c=mix(c,vec3(1.,.9,.51),1.-smoothstep(.066,.067,d));
    gl_FragColor=vec4(c,1.);
    #include <colorspace_fragment>
  }`;

function Observatory({ agents }: { agents: Profile[] }) {
  return (
    <>
      <color attach="background" args={[ink.midnight]} />
      <mesh position-y={-0.16}>
        <boxGeometry args={[EDGE * 2, 0.32, EDGE * 2]} />
        <meshStandardMaterial color={ink.deck} />
      </mesh>
      {[1, 2, 3, 4, 5, 6].map((r) => (
        <mesh key={r} rotation-x={-Math.PI / 2} position-y={0.01}>
          <ringGeometry args={[r, r + 0.023, 48]} />
          <meshBasicMaterial color={r === 6 ? ink.light : ink.radar} />
        </mesh>
      ))}
      <group position={[0, 2.7, -9]}>
        {[0, 1, 2].map((i) => (
          <mesh key={i} rotation-z={i} scale-y={0.55 + i * 0.18}>
            <torusGeometry args={[4 + i * 0.65, 0.035, 5, 48]} />
            <meshBasicMaterial color={ink.orbits[i]} />
          </mesh>
        ))}
        {agents.slice(0, 12).map((agent, i) => {
          const angle = (i * Math.PI) / 6;
          return (
            <mesh key={agent.key} position={[5.3 * Math.cos(angle), 5.3 * Math.sin(angle), 0]}>
              <octahedronGeometry args={[0.26]} />
              <meshBasicMaterial color={signals[agent.state][1]} />
            </mesh>
          );
        })}
      </group>
    </>
  );
}

export function AgentRoomScene({
  workshop,
  decisions,
  agents,
  receiver,
  open,
  zone,
}: {
  agents: Profile[];
  decisions: number;
  workshop?: WorkshopView;
  receiver?: { seat: (typeof seats)[number]; side: number; key: string };
  open: (key: string) => void;
  zone: Zone;
}) {
  return (
    <>
      <hemisphereLight args={[ink.sky, ink.bounce, 1.65]} />
      <directionalLight position={[5, 6, -5]} color={ink.sun} intensity={2.5} />
      {zone !== 'salomon' && !workshop && <KanbanBoard open={open} />}
      {workshop?.zone === 'sourcing' ? (
        <Sourcing counts={workshop.counts} open={open} />
      ) : workshop?.zone === 'ruel' ? (
        <Ruel counts={workshop.counts} open={open} />
      ) : workshop?.zone === 'toufiq' ? (
        <Toufiq counts={workshop.counts} open={open} />
      ) : workshop ? (
        <Pingouin counts={workshop.counts} open={open} />
      ) : zone === 'salomon' ? (
        <Salomon pending={decisions > 0} open={open} />
      ) : zone === 'observatoire' ? (
        <Observatory agents={agents} />
      ) : (
        <>
          <mesh>
            <sphereGeometry args={[100, 32, 16]} />
            <shaderMaterial
              side={BackSide}
              vertexShader={`varying vec3 ray; void main(){ray=position-cameraPosition;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`}
              fragmentShader={sky}
            />
          </mesh>
          <fog attach="fog" args={[ink.haze, 13, 45]} />
          <Portal destination="observatoire" />
          <Portal destination="salomon" />
          <Portal destination="pingouin" />
          <Portal destination="toufiq" />
          <Portal destination="ruel" />
          <Portal destination="sourcing" />
          {seats.map((seat, index) => (
            <AgentStation
              key={index}
              index={index}
              agent={agents[index]}
              open={open}
              strike={receiver?.seat === seat ? receiver : undefined}
            />
          ))}
          <RoomShell />
        </>
      )}
    </>
  );
}
