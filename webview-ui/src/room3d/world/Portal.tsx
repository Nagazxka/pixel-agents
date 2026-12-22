import { useFrame } from '@react-three/fiber';
import { useState } from 'react';
import { DoubleSide } from 'three';

import { ink } from '../palette';
import { portals } from '../state/navigation';

const [mint, amber] = ink.orbits;
// A permeable light field, not a solid doorway or a pointer target over the agents.
export function Portal({ destination }: { destination: keyof typeof portals }) {
  const portal = portals[destination];
  const diamond = destination === 'salomon';
  const hex = destination === 'pingouin';
  const studio = destination === 'toufiq';
  const tower = destination === 'ruel';
  const line = destination === 'sourcing';
  const color = line
    ? 'plum'
    : tower
      ? ink.lime
      : studio
        ? 'hotpink'
        : hex
          ? 'deepskyblue'
          : diamond
            ? ink.gold
            : mint;
  const sides = line ? 8 : tower ? 5 : studio ? 3 : hex ? 6 : diamond ? 4 : 12;
  return (
    <group
      position={[portal.x, 0, portal.z]}
      rotation-y={hex || studio || tower ? 0 : diamond || line ? -0.45 : 0.45}
      scale={0.8}
    >
      <mesh position-y={0.025} rotation-x={-Math.PI / 2}>
        <ringGeometry args={[0.95, 1.02, 32]} />
        <meshBasicMaterial color={color} />
      </mesh>
      {[0, 1, 2].map((i) => (
        <mesh
          key={i}
          position={[0, 1.23, -i * 0.16]}
          scale-y={1.24}
          rotation-z={studio ? Math.PI / 2 : 0}
        >
          <torusGeometry args={[0.98 - i * 0.13, i === 0 ? 0.035 : 0.014, 6, sides]} />
          <meshBasicMaterial color={i === 1 ? amber : color} />
        </mesh>
      ))}
      <mesh position-y={1.23} scale-y={1.24} rotation-z={studio ? Math.PI / 2 : 0}>
        <circleGeometry args={[0.96, sides]} />
        <meshBasicMaterial
          color={diamond ? ink.spire : ink.field}
          transparent
          opacity={0.35}
          side={DoubleSide}
          depthWrite={false}
        />
      </mesh>
      <mesh position-y={1.23}>
        <octahedronGeometry args={[0.25]} />
        <meshBasicMaterial color={diamond ? ink.gold : amber} wireframe={!diamond} />
      </mesh>
    </group>
  );
}

// Full-screen clip-space pass in the existing renderer. No texture, target or secondary loop.
const corridor = `
 varying vec2 coord;
 uniform float aspect;
 uniform float time;
 void main(){
   vec2 p = coord * vec2(aspect,1.);
   float r=max(length(p),.001);
   float a=atan(p.y,p.x+.00001);
   float depth=-log(r);
   float spoke=a*6.+depth*.95+time*.42;
   float band=fract(depth*2.7+time*1.65+.08*cos(spoke));
   float line=abs(band-.5);
   vec3 tint=mix(vec3(.12,.86,.89), vec3(1.,.51,.21),smoothstep(.2,.9,sin(spoke)));
   vec3 col=vec3(.035,.047,.16)+vec3(.13,.075,.22)*band;
   col+=tint*(.85*exp(-line*90.)+.24*exp(-line*11.)+.35*pow(abs(cos(spoke)),48.));
   gl_FragColor=vec4(mix(vec3(.036,.037,.13),col,smoothstep(.04,.42,r)),1.);
 }`;
export function Tunnel() {
  const [uniforms] = useState(() => ({ time: { value: 0 }, aspect: { value: 1 } }));
  useFrame(({ size }, dt) => {
    uniforms.time.value += dt;
    uniforms.aspect.value = size.width / size.height;
  });
  return (
    <mesh frustumCulled={false} renderOrder={10000}>
      <planeGeometry args={[2, 2]} />
      <shaderMaterial
        transparent
        depthTest={false}
        depthWrite={false}
        uniforms={uniforms}
        vertexShader="varying vec2 coord;void main(){coord=position.xy;gl_Position=vec4(coord,0.,1.);}"
        fragmentShader={corridor}
      />
    </mesh>
  );
}
