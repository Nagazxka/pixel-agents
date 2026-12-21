import { Canvas } from '@react-three/fiber';
import { useState } from 'react';

import { WebGLFallback } from './ui/WebGLFallback';
import { AgentRoomScene } from './world/AgentRoomScene';

function available() {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return !!gl;
  } catch {
    return false;
  }
}

export function Room3DApp() {
  const [ready, setReady] = useState(available);
  if (!ready) return <WebGLFallback />;
  return (
    <main onContextMenu={(e) => e.preventDefault()}>
      <Canvas
        dpr={[1, 1.5]}
        camera={{ fov: 54, near: 0.1, far: 150 }}
        fallback={<WebGLFallback />}
        onCreated={({ gl }) =>
          gl.domElement.addEventListener('webglcontextlost', () => setReady(false), { once: true })
        }
      >
        <AgentRoomScene />
      </Canvas>
      <header>
        <i /> SOLISTERN <span>/</span> Belvédère
      </header>
      <aside>
        <b>W</b>
        <b>A</b>
        <b>S</b>
        <b>D</b> Marcher <span>·</span> Glisser pour tourner
      </aside>
      <footer>Exploration limitée · Clavier physique requis</footer>
    </main>
  );
}
