import { BackSide } from 'three';

import { ink } from '../palette';
import type { InputGate } from '../player/motion';
import { PlayerController } from '../player/PlayerController';
import { type Profile, seats } from '../state/agentProjection';
import { AgentStation, KanbanBoard } from './AgentStation';
import { RoomShell } from './RoomShell';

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

export function AgentRoomScene({
  agents,
  receiver,
  open,
  gate,
}: {
  agents: Profile[];
  receiver?: { seat: (typeof seats)[number]; side: number; key: string };
  open: (key: string) => void;
  gate: InputGate;
}) {
  return (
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
      <hemisphereLight args={[ink.sky, ink.bounce, 1.65]} />
      <directionalLight position={[5, 6, -5]} color={ink.sun} intensity={2.5} />
      <PlayerController gate={gate} />
      {seats.map((seat, index) => (
        <AgentStation
          key={index}
          index={index}
          agent={agents[index]}
          open={open}
          strike={receiver?.seat === seat ? receiver : undefined}
        />
      ))}
      <KanbanBoard open={open} />
      <RoomShell />
    </>
  );
}
